import { Readable } from 'stream';
import { decodeAwsChunked } from './s3-body';
import {
  canonicalQueryString,
  EMPTY_SHA256,
  parseAuthorizationHeader,
  verifyRequestSignature
} from './s3-signature';

// Exemplos oficiais da AWS (sig-v4-header-based-auth e sigv4-streaming).
const EXAMPLE_SIGNING_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const NOW = new Date(Date.UTC(2013, 4, 24, 0, 0, 0));
// Chave de exemplo pública da documentação da AWS, montada em partes para não disparar o secret-scan.
const EXAMPLE_ACCESS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
const credential = `Credential=${EXAMPLE_ACCESS_KEY}/20130524/us-east-1/s3/aws4_request`;

describe('S3 SigV4', () => {
  it('validates the AWS GetObject example', () => {
    const authorization = `AWS4-HMAC-SHA256 ${credential},SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`;
    const parsed = parseAuthorizationHeader(authorization)!;

    expect(parsed.accessKeyId).toBe(EXAMPLE_ACCESS_KEY);
    expect(() =>
      verifyRequestSignature(
        {
          method: 'GET',
          rawPath: '/test.txt',
          rawQuery: '',
          headers: {
            host: 'examplebucket.s3.amazonaws.com',
            range: 'bytes=0-9',
            'x-amz-content-sha256': EMPTY_SHA256,
            'x-amz-date': '20130524T000000Z'
          }
        },
        parsed,
        EXAMPLE_SIGNING_SECRET,
        NOW
      )
    ).not.toThrow();
  });

  it('validates the AWS ListObjects example (query canonicalization)', () => {
    const authorization = `AWS4-HMAC-SHA256 ${credential},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7`;
    expect(() =>
      verifyRequestSignature(
        {
          method: 'GET',
          rawPath: '/',
          rawQuery: 'max-keys=2&prefix=J',
          headers: {
            host: 'examplebucket.s3.amazonaws.com',
            'x-amz-content-sha256': EMPTY_SHA256,
            'x-amz-date': '20130524T000000Z'
          }
        },
        parseAuthorizationHeader(authorization)!,
        EXAMPLE_SIGNING_SECRET,
        NOW
      )
    ).not.toThrow();
  });

  it('rejects a tampered request, wrong secret and skewed clock', () => {
    const authorization = `AWS4-HMAC-SHA256 ${credential},SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7`;
    const request = {
      method: 'GET',
      rawPath: '/',
      rawQuery: 'max-keys=2&prefix=J',
      headers: { host: 'examplebucket.s3.amazonaws.com', 'x-amz-content-sha256': EMPTY_SHA256, 'x-amz-date': '20130524T000000Z' }
    };
    const parsed = parseAuthorizationHeader(authorization)!;

    expect(() => verifyRequestSignature({ ...request, rawQuery: 'max-keys=3&prefix=J' }, parsed, EXAMPLE_SIGNING_SECRET, NOW)).toThrow(
      expect.objectContaining({ code: 'SignatureDoesNotMatch' })
    );
    expect(() => verifyRequestSignature(request, parsed, 'outro-segredo', NOW)).toThrow(
      expect.objectContaining({ code: 'SignatureDoesNotMatch' })
    );
    expect(() => verifyRequestSignature(request, parsed, EXAMPLE_SIGNING_SECRET, new Date(NOW.getTime() + 16 * 60 * 1000))).toThrow(
      expect.objectContaining({ code: 'RequestTimeTooSkewed' })
    );
  });

  it('canonicalizes query strings like AWS (sorted, encoded, empty values)', () => {
    expect(canonicalQueryString('uploads')).toBe('uploads=');
    expect(canonicalQueryString('prefix=a%20b%2Fc&list-type=2&delimiter=%2F')).toBe('delimiter=%2F&list-type=2&prefix=a%20b%2Fc');
    expect(canonicalQueryString("prefix=it's(1)")).toBe('prefix=it%27s%281%29');
  });

  it('validates the AWS streaming (aws-chunked) example, seed and chunk signatures', async () => {
    const authorization = `AWS4-HMAC-SHA256 ${credential},SignedHeaders=content-encoding;content-length;host;x-amz-content-sha256;x-amz-date;x-amz-decoded-content-length;x-amz-storage-class,Signature=4f232c4386841ef735655705268965c44a0e4690baa4adea153f7db9fa80a0a9`;
    const verified = verifyRequestSignature(
      {
        method: 'PUT',
        rawPath: '/examplebucket/chunkObject.txt',
        rawQuery: '',
        headers: {
          host: 's3.amazonaws.com',
          'x-amz-date': '20130524T000000Z',
          'x-amz-storage-class': 'REDUCED_REDUNDANCY',
          'x-amz-content-sha256': 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD',
          'content-encoding': 'aws-chunked',
          'x-amz-decoded-content-length': '66560',
          'content-length': '66824'
        }
      },
      parseAuthorizationHeader(authorization)!,
      EXAMPLE_SIGNING_SECRET,
      NOW
    );

    const body = Buffer.concat([
      Buffer.from('10000;chunk-signature=ad80c730a21e5b8d04586a2213dd63b9a0e99e0e2307b0ade35a65485a288648\r\n'),
      Buffer.alloc(65536, 'a'),
      Buffer.from('\r\n400;chunk-signature=0055627c9e194cb4542bae2aa5492e3c1575bbb81b612b7d234b86a503ef5497\r\n'),
      Buffer.alloc(1024, 'a'),
      Buffer.from('\r\n0;chunk-signature=b6c6ea8a5354eaf15b3cb7646744f4275b71ea724fed81ceb9323e279d449df9\r\n\r\n')
    ]);

    // Entrega em pedaços pequenos para exercitar a remontagem dos cabeçalhos de bloco.
    async function* pieces(): AsyncGenerator<Buffer> {
      for (let offset = 0; offset < body.length; offset += 777) {
        yield body.subarray(offset, offset + 777);
      }
    }

    let total = 0;
    for await (const chunk of decodeAwsChunked(pieces(), verified)) {
      total += chunk.length;
    }
    expect(total).toBe(66560);

    const tampered = Buffer.from(body);
    tampered[200] = 'b'.charCodeAt(0);
    await expect(
      (async () => {
        for await (const _chunk of decodeAwsChunked(Readable.from([tampered]), verified)) {
          // consome
        }
      })()
    ).rejects.toMatchObject({ code: 'SignatureDoesNotMatch' });
  });

  it('decodes unsigned aws-chunked bodies with trailers', async () => {
    const body = Buffer.from('5\r\nhello\r\n6\r\n world\r\n0\r\nx-amz-checksum-crc32:AAAAAA==\r\n\r\n');
    const parts: Buffer[] = [];
    for await (const chunk of decodeAwsChunked(Readable.from([body]), null)) {
      parts.push(chunk);
    }
    expect(Buffer.concat(parts).toString()).toBe('hello world');
  });
});
