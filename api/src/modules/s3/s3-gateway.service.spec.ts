import { ConflictException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import type { Request, Response } from 'express';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync } from 'fs';
import { AddressInfo } from 'net';
import { createServer, IncomingMessage, request as httpRequest, Server, ServerResponse } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { Readable } from 'stream';
import { TokenEncryptionService } from '../../common/security/token-encryption.service';
import { KeyedObjectSummary, ObjectsService, StoreObjectInput } from '../objects/objects.service';
import { PrismaService } from '../prisma/prisma.service';
import { S3AuthService } from './s3-auth.service';
import { S3GatewayService } from './s3-gateway.service';
import { buildCanonicalRequest, deriveSigningKey, EMPTY_SHA256, sha256Hex, signString, UNSIGNED_PAYLOAD } from './s3-signature';

const ACCESS = 'a1b2c3d4e5f6';
const SIGNING_VALUE = ['sid3', 'test', ACCESS, 'value-for-signing-only'].join('_');
const HOST = 's3.test';
const PROJECT = 'project-id';
const BUCKET = { id: 'bucket-id', name: 'dokploy', createdAt: new Date('2026-12-01T00:00:00Z') };

function amzDateOf(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Assina como um cliente S3 (SigV4, header Authorization). */
function signedHeaders(
  method: string,
  pathWithQuery: string,
  payloadHash: string,
  extra: Record<string, string> = {},
  secret = SIGNING_VALUE
): Record<string, string> {
  const [rawPath = '', rawQuery = ''] = pathWithQuery.split('?');
  const amzDate = amzDateOf(new Date());
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = { host: HOST, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash, ...extra };
  const names = Object.keys(headers).map((name) => name.toLowerCase()).sort();
  const canonical = buildCanonicalRequest({ method, rawPath, rawQuery, headers }, names, payloadHash);
  const scope = `${date}/us-east-1/s3/aws4_request`;
  const signature = signString(
    deriveSigningKey(secret, date, 'us-east-1', 's3'),
    ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n')
  );
  return {
    ...headers,
    Host: HOST,
    Authorization: `AWS4-HMAC-SHA256 Credential=${ACCESS}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}`
  };
}

function summary(key: string, overrides: Partial<KeyedObjectSummary> = {}): KeyedObjectSummary {
  return {
    id: `id-${key}`,
    key,
    sizeBytes: BigInt(5),
    etag: 'etag-' + key.length,
    checksumSha256: null,
    contentType: 'application/gzip',
    userMetadata: { mtime: '123' },
    createdAt: new Date('2026-12-10T10:00:00Z'),
    updatedAt: new Date('2026-12-10T10:00:00Z'),
    ...overrides
  };
}

type TestResponse = { status: number; headers: Record<string, string | undefined>; body: Buffer; text: string };

/** Cliente HTTP mínimo (permite definir o header Host, que entra na assinatura). */
class TestRequest implements PromiseLike<TestResponse> {
  private readonly headers: Record<string, string> = {};
  private body: Buffer | null = null;

  constructor(
    private readonly server: Server,
    private readonly method: string,
    private readonly path: string
  ) {}

  set(nameOrHeaders: string | Record<string, string>, value?: string): this {
    if (typeof nameOrHeaders === 'string') {
      this.headers[nameOrHeaders] = value ?? '';
    } else {
      Object.assign(this.headers, nameOrHeaders);
    }
    return this;
  }

  send(body: Buffer | string): this {
    this.body = Buffer.isBuffer(body) ? body : Buffer.from(body);
    return this;
  }

  then<R1 = TestResponse, R2 = never>(
    onFulfilled?: ((value: TestResponse) => R1 | PromiseLike<R1>) | null,
    onRejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onFulfilled, onRejected);
  }

  private execute(): Promise<TestResponse> {
    const listening = this.server.listening
      ? Promise.resolve()
      : new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', () => resolve()));
    return listening.then(
      () =>
        new Promise<TestResponse>((resolve, reject) => {
          const { port } = this.server.address() as AddressInfo;
          const headers = { ...this.headers, 'content-length': String(this.body?.length ?? 0) };
          const req = httpRequest({ host: '127.0.0.1', port, method: this.method, path: this.path, headers }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
              const body = Buffer.concat(chunks);
              resolve({
                status: res.statusCode ?? 0,
                headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])),
                body,
                text: body.toString('utf8')
              });
            });
          });
          req.on('error', reject);
          req.end(this.body ?? undefined);
        })
    );
  }
}

function request(server: Server) {
  return {
    get: (path: string) => new TestRequest(server, 'GET', path),
    head: (path: string) => new TestRequest(server, 'HEAD', path),
    put: (path: string) => new TestRequest(server, 'PUT', path),
    post: (path: string) => new TestRequest(server, 'POST', path),
    delete: (path: string) => new TestRequest(server, 'DELETE', path)
  };
}

describe(S3GatewayService.name, () => {
  let spoolDir: string;
  let server: Server;
  let gateway: S3GatewayService;
  let objects: {
    findBucketByName: jest.Mock;
    listProjectBuckets: jest.Mock;
    listAvailableObjectsByKey: jest.Mock;
    recordListOperation: jest.Mock;
    findAvailableObjectByKey: jest.Mock;
    openObjectContent: jest.Mock;
    deleteObjectsByKey: jest.Mock;
    storeObjectFromSource: jest.Mock;
  };
  let prisma: {
    apiKey: { findFirst: jest.Mock; update: jest.Mock };
    s3MultipartUpload: { create: jest.Mock; findFirst: jest.Mock; deleteMany: jest.Mock; findMany: jest.Mock };
    s3MultipartPart: { upsert: jest.Mock; findMany: jest.Mock };
  };
  let stored: { input: StoreObjectInput; content: Buffer }[];

  beforeEach(() => {
    spoolDir = mkdtempSync(join(tmpdir(), 'sid3-s3-spec-'));
    process.env.SID3_S3_SPOOL_DIR = spoolDir;
    stored = [];

    prisma = {
      apiKey: {
        findFirst: jest.fn().mockResolvedValue({ id: 'key-id', projectId: PROJECT, encryptedSecret: 'enc', lastUsedAt: null }),
        update: jest.fn().mockResolvedValue({ id: 'key-id' })
      },
      s3MultipartUpload: {
        create: jest.fn().mockResolvedValue({ id: '11111111-2222-3333-4444-555555555555' }),
        findFirst: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([])
      },
      s3MultipartPart: { upsert: jest.fn().mockResolvedValue({}), findMany: jest.fn() }
    };

    objects = {
      findBucketByName: jest.fn(async (_project: string, name: string) => (name === BUCKET.name ? BUCKET : null)),
      listProjectBuckets: jest.fn().mockResolvedValue([BUCKET]),
      listAvailableObjectsByKey: jest.fn().mockResolvedValue([]),
      recordListOperation: jest.fn().mockResolvedValue(undefined),
      findAvailableObjectByKey: jest.fn().mockResolvedValue(null),
      openObjectContent: jest.fn(),
      deleteObjectsByKey: jest.fn().mockResolvedValue(undefined),
      storeObjectFromSource: jest.fn(async (_access: unknown, _bucketId: string, input: StoreObjectInput) => {
        const chunks: Buffer[] = [];
        for await (const chunk of input.createReadStream()) {
          chunks.push(Buffer.from(chunk as Buffer));
        }
        stored.push({ input, content: Buffer.concat(chunks) });
        return summary(input.key, { etag: input.etag, sizeBytes: BigInt(input.sizeBytes) });
      })
    };

    const encryption = { decrypt: jest.fn().mockReturnValue(SIGNING_VALUE) } as unknown as TokenEncryptionService;
    const auth = new S3AuthService(prisma as unknown as PrismaService, encryption);
    gateway = new S3GatewayService(prisma as unknown as PrismaService, objects as unknown as ObjectsService, auth);

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const expressRequest = Object.assign(req, { originalUrl: req.url }) as unknown as Request;
      const expressResponse = Object.assign(res, {
        status(code: number) {
          res.statusCode = code;
          return expressResponse;
        }
      }) as unknown as Response;
      void gateway.handle(expressRequest, expressResponse);
    });
  });

  afterEach(() => {
    server.close();
    rmSync(spoolDir, { recursive: true, force: true });
    delete process.env.SID3_S3_SPOOL_DIR;
  });

  describe('authentication', () => {
    it('rejects unsigned requests and unknown keys', async () => {
      const unsigned = await request(server).get('/s3/dokploy').set('Host', HOST);
      expect(unsigned.status).toBe(403);
      expect(unsigned.text).toContain('<Code>AccessDenied</Code>');

      prisma.apiKey.findFirst.mockResolvedValueOnce(null);
      const unknown = await request(server).get('/s3/dokploy').set(signedHeaders('GET', '/s3/dokploy', EMPTY_SHA256));
      expect(unknown.status).toBe(403);
      expect(unknown.text).toContain('InvalidAccessKeyId');
    });

    it('rejects a wrong secret, V2 signatures and malformed headers', async () => {
      const wrong = await request(server)
        .get('/s3/dokploy')
        .set(signedHeaders('GET', '/s3/dokploy', EMPTY_SHA256, {}, 'another-secret'));
      expect(wrong.status).toBe(403);
      expect(wrong.text).toContain('SignatureDoesNotMatch');

      const v2 = await request(server).get('/s3/dokploy').set('Host', HOST).set('Authorization', 'AWS abc:def');
      expect(v2.status).toBe(501);

      const malformed = await request(server).get('/s3/dokploy').set('Host', HOST).set('Authorization', 'AWS4-HMAC-SHA256 nonsense');
      expect(malformed.status).toBe(400);
      expect(malformed.text).toContain('AuthorizationHeaderMalformed');
    });

    it('records last use at most once a minute', async () => {
      await request(server).get('/s3/').set(signedHeaders('GET', '/s3/', EMPTY_SHA256));
      prisma.apiKey.findFirst.mockResolvedValueOnce({ id: 'key-id', projectId: PROJECT, encryptedSecret: 'enc', lastUsedAt: new Date() });
      await request(server).get('/s3/').set(signedHeaders('GET', '/s3/', EMPTY_SHA256));
      expect(prisma.apiKey.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('buckets and listing', () => {
    it('lists buckets, heads and locates a bucket, and accepts PUT only for existing buckets', async () => {
      const list = await request(server).get('/s3/').set(signedHeaders('GET', '/s3/', EMPTY_SHA256));
      expect(list.status).toBe(200);
      expect(list.text).toContain('<Name>dokploy</Name>');

      const head = await request(server).head('/s3/dokploy').set(signedHeaders('HEAD', '/s3/dokploy', EMPTY_SHA256));
      expect(head.status).toBe(200);
      const missing = await request(server).head('/s3/nope').set(signedHeaders('HEAD', '/s3/nope', EMPTY_SHA256));
      expect(missing.status).toBe(404);

      const location = await request(server).get('/s3/dokploy?location').set(signedHeaders('GET', '/s3/dokploy?location', EMPTY_SHA256));
      expect(location.text).toContain('<LocationConstraint');

      const create = await request(server).put('/s3/dokploy').set(signedHeaders('PUT', '/s3/dokploy', EMPTY_SHA256));
      expect(create.status).toBe(200);
      const createOther = await request(server).put('/s3/other').set(signedHeaders('PUT', '/s3/other', EMPTY_SHA256));
      expect(createOther.status).toBe(403);
    });

    it('lists V2 with delimiter, common prefixes, truncation and continuation token', async () => {
      objects.listAvailableObjectsByKey.mockImplementation(
        async (_p: string, _b: string, options: { startAfter: string | null }) => {
          const all = ['a.txt', 'dir/1', 'dir/2', 'z.txt'];
          return all.filter((key) => options.startAfter === null || key > options.startAfter).map((key) => summary(key));
        }
      );

      const first = await request(server)
        .get('/s3/dokploy?list-type=2&delimiter=%2F&max-keys=2')
        .set(signedHeaders('GET', '/s3/dokploy?list-type=2&delimiter=%2F&max-keys=2', EMPTY_SHA256));
      expect(first.status).toBe(200);
      expect(first.text).toContain('<Key>a.txt</Key>');
      expect(first.text).toContain('<CommonPrefixes><Prefix>dir/</Prefix></CommonPrefixes>');
      expect(first.text).toContain('<IsTruncated>true</IsTruncated>');
      const token = /<NextContinuationToken>([^<]+)</.exec(first.text)![1]!;

      const path = `/s3/dokploy?list-type=2&delimiter=%2F&max-keys=2&continuation-token=${token}`;
      const second = await request(server).get(path).set(signedHeaders('GET', path, EMPTY_SHA256));
      expect(second.text).toContain('<Key>z.txt</Key>');
      expect(second.text).not.toContain('dir/');
      expect(second.text).toContain('<IsTruncated>false</IsTruncated>');
      expect(objects.recordListOperation).toHaveBeenCalled();
    });

    it('lists V1 with marker, url encoding and rejects bad max-keys', async () => {
      objects.listAvailableObjectsByKey.mockResolvedValueOnce([summary('pasta com espaço/x')]).mockResolvedValue([]);
      const path = '/s3/dokploy?prefix=pasta&marker=a&encoding-type=url';
      const listing = await request(server).get(path).set(signedHeaders('GET', path, EMPTY_SHA256));
      expect(listing.text).toContain('<Key>pasta%20com%20espa%C3%A7o/x</Key>');
      expect(listing.text).toContain('<Marker>a</Marker>');
      expect(objects.listAvailableObjectsByKey).toHaveBeenCalledWith(PROJECT, BUCKET.id, expect.objectContaining({ prefix: 'pasta', startAfter: 'a' }));

      const zero = await request(server).get('/s3/dokploy?max-keys=0').set(signedHeaders('GET', '/s3/dokploy?max-keys=0', EMPTY_SHA256));
      expect(zero.text).toContain('<IsTruncated>false</IsTruncated>');

      const bad = await request(server).get('/s3/dokploy?max-keys=-1').set(signedHeaders('GET', '/s3/dokploy?max-keys=-1', EMPTY_SHA256));
      expect(bad.status).toBe(400);
    });

    it('answers NotImplemented for unsupported bucket operations', async () => {
      const uploads = await request(server).get('/s3/dokploy?uploads').set(signedHeaders('GET', '/s3/dokploy?uploads', EMPTY_SHA256));
      expect(uploads.status).toBe(501);
      const versions = await request(server).get('/s3/dokploy?versions').set(signedHeaders('GET', '/s3/dokploy?versions', EMPTY_SHA256));
      expect(versions.status).toBe(501);
      const rootPut = await request(server).put('/s3/').set(signedHeaders('PUT', '/s3/', EMPTY_SHA256));
      expect(rootPut.status).toBe(405);
    });
  });

  describe('objects', () => {
    it('puts an object, verifying the signed SHA-256, and returns the MD5 ETag', async () => {
      const body = Buffer.from('backup-content');
      const response = await request(server)
        .put('/s3/dokploy/pg/db.sql.gz')
        .set(signedHeaders('PUT', '/s3/dokploy/pg/db.sql.gz', sha256Hex(body), { 'x-amz-meta-mtime': '1700000000' }))
        .set('Content-Type', 'application/gzip')
        .send(body);

      expect(response.status).toBe(200);
      const md5 = createHash('md5').update(body).digest('hex');
      expect(response.headers.etag).toBe(`"${md5}"`);
      expect(stored[0]!.content.equals(body)).toBe(true);
      expect(stored[0]!.input).toEqual(
        expect.objectContaining({ key: 'pg/db.sql.gz', fileName: 'db.sql.gz', contentType: 'application/gzip', etag: md5, userMetadata: { mtime: '1700000000' } })
      );
    });

    it('rejects a body that does not match the signed hash or the declared MD5', async () => {
      const mismatch = await request(server)
        .put('/s3/dokploy/x')
        .set(signedHeaders('PUT', '/s3/dokploy/x', sha256Hex('other')))
        .send(Buffer.from('content'));
      expect(mismatch.status).toBe(400);
      expect(mismatch.text).toContain('XAmzContentSHA256Mismatch');

      const badMd5 = await request(server)
        .put('/s3/dokploy/x')
        .set(signedHeaders('PUT', '/s3/dokploy/x', UNSIGNED_PAYLOAD, { 'content-md5': 'AAAAAAAAAAAAAAAAAAAAAA==' }))
        .send(Buffer.from('content'));
      expect(badMd5.status).toBe(400);
      expect(badMd5.text).toContain('BadDigest');
      expect(objects.storeObjectFromSource).not.toHaveBeenCalled();
    });

    it('accepts unsigned aws-chunked bodies with trailers', async () => {
      const chunked = Buffer.from('5\r\nhello\r\n0\r\nx-amz-checksum-crc32:AAAAAA==\r\n\r\n');
      const response = await request(server)
        .put('/s3/dokploy/chunked.txt')
        .set(
          signedHeaders('PUT', '/s3/dokploy/chunked.txt', 'STREAMING-UNSIGNED-PAYLOAD-TRAILER', {
            'x-amz-decoded-content-length': '5',
            'content-encoding': 'aws-chunked'
          })
        )
        .send(chunked);
      expect(response.status).toBe(200);
      expect(stored[0]!.content.toString()).toBe('hello');
    });

    it('gets an object whole and by range, and heads it with metadata', async () => {
      objects.findAvailableObjectByKey.mockResolvedValue(summary('db.sql.gz'));
      objects.openObjectContent.mockImplementation(async (_a: unknown, _b: string, _o: unknown, range?: string) =>
        range
          ? { stream: Readable.from([Buffer.from('ell')]), partial: { contentRange: 'bytes 1-3/5', contentLength: 3 } }
          : { stream: Readable.from([Buffer.from('hello')]) }
      );

      const whole = await request(server).get('/s3/dokploy/db.sql.gz').set(signedHeaders('GET', '/s3/dokploy/db.sql.gz', EMPTY_SHA256));
      expect(whole.status).toBe(200);
      expect(whole.text).toBe('hello');
      expect(whole.headers['x-amz-meta-mtime']).toBe('123');

      const ranged = await request(server)
        .get('/s3/dokploy/db.sql.gz')
        .set(signedHeaders('GET', '/s3/dokploy/db.sql.gz', EMPTY_SHA256, { range: 'bytes=1-3' }));
      expect(ranged.status).toBe(206);
      expect(ranged.headers['content-range']).toBe('bytes 1-3/5');
      expect(ranged.text).toBe('ell');

      const suffix = await request(server)
        .head('/s3/dokploy/db.sql.gz')
        .set(signedHeaders('HEAD', '/s3/dokploy/db.sql.gz', EMPTY_SHA256, { range: 'bytes=-2' }));
      expect(suffix.headers['content-range']).toBe('bytes 3-4/5');

      const invalid = await request(server)
        .get('/s3/dokploy/db.sql.gz')
        .set(signedHeaders('GET', '/s3/dokploy/db.sql.gz', EMPTY_SHA256, { range: 'bytes=9-' }));
      expect(invalid.status).toBe(416);

      const head = await request(server).head('/s3/dokploy/db.sql.gz').set(signedHeaders('HEAD', '/s3/dokploy/db.sql.gz', EMPTY_SHA256));
      expect(head.status).toBe(200);
      expect(head.headers['content-length']).toBe('5');
      expect(head.headers.etag).toBe('"etag-9"');
    });

    it('returns NoSuchKey, NoSuchBucket and maps Nest errors to S3 codes', async () => {
      const missing = await request(server).get('/s3/dokploy/nope').set(signedHeaders('GET', '/s3/dokploy/nope', EMPTY_SHA256));
      expect(missing.status).toBe(404);
      expect(missing.text).toContain('NoSuchKey');

      const noBucket = await request(server).get('/s3/nope/key').set(signedHeaders('GET', '/s3/nope/key', EMPTY_SHA256));
      expect(noBucket.text).toContain('NoSuchBucket');

      objects.deleteObjectsByKey.mockRejectedValueOnce(new ConflictException('conexão revogada'));
      const conflict = await request(server).delete('/s3/dokploy/x').set(signedHeaders('DELETE', '/s3/dokploy/x', EMPTY_SHA256));
      expect(conflict.status).toBe(409);
      expect(conflict.text).toContain('OperationAborted');

      objects.deleteObjectsByKey.mockRejectedValueOnce(new Error('boom'));
      const internal = await request(server).delete('/s3/dokploy/x').set(signedHeaders('DELETE', '/s3/dokploy/x', EMPTY_SHA256));
      expect(internal.status).toBe(500);
    });

    it('deletes one or many keys', async () => {
      const single = await request(server).delete('/s3/dokploy/a').set(signedHeaders('DELETE', '/s3/dokploy/a', EMPTY_SHA256));
      expect(single.status).toBe(204);

      objects.deleteObjectsByKey.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('drive down'));
      const xml = '<Delete><Object><Key>a</Key></Object><Object><Key>b&amp;c</Key></Object></Delete>';
      const many = await request(server)
        .post('/s3/dokploy?delete')
        .set(signedHeaders('POST', '/s3/dokploy?delete', sha256Hex(xml)))
        .send(xml);
      expect(many.status).toBe(200);
      expect(many.text).toContain('<Deleted><Key>a</Key></Deleted>');
      expect(many.text).toContain('<Error><Key>b&amp;c</Key>');

      const empty = await request(server).post('/s3/dokploy?delete').set(signedHeaders('POST', '/s3/dokploy?delete', sha256Hex('<Delete/>'))).send('<Delete/>');
      expect(empty.status).toBe(400);
    });

    it('answers NotImplemented for copy and other unsupported object calls', async () => {
      const copy = await request(server)
        .put('/s3/dokploy/b')
        .set(signedHeaders('PUT', '/s3/dokploy/b', EMPTY_SHA256, { 'x-amz-copy-source': '/dokploy/a' }));
      expect(copy.status).toBe(501);
      const listParts = await request(server).get('/s3/dokploy/b?uploadId=x').set(signedHeaders('GET', '/s3/dokploy/b?uploadId=x', EMPTY_SHA256));
      expect(listParts.status).toBe(501);
      const post = await request(server).post('/s3/dokploy/b').set(signedHeaders('POST', '/s3/dokploy/b', EMPTY_SHA256));
      expect(post.status).toBe(501);
    });
  });

  describe('multipart', () => {
    const uploadId = '11111111-2222-3333-4444-555555555555';
    const upload = { id: uploadId, bucketId: BUCKET.id, key: 'big.bin', contentType: 'application/octet-stream', userMetadata: { mtime: '9' } };

    it('creates, uploads parts, and completes into a single object', async () => {
      const created = await request(server).post('/s3/dokploy/big.bin?uploads').set(signedHeaders('POST', '/s3/dokploy/big.bin?uploads', EMPTY_SHA256));
      expect(created.text).toContain(`<UploadId>${uploadId}</UploadId>`);

      prisma.s3MultipartUpload.findFirst.mockResolvedValue(upload);
      const parts = [randomBytes(1000), randomBytes(500)];
      const etags: string[] = [];
      for (const [index, part] of parts.entries()) {
        const path = `/s3/dokploy/big.bin?partNumber=${index + 1}&uploadId=${uploadId}`;
        const response = await request(server).put(path).set(signedHeaders('PUT', path, sha256Hex(part))).send(part);
        expect(response.status).toBe(200);
        etags.push(String(response.headers.etag).replace(/"/g, ''));
      }

      prisma.s3MultipartPart.findMany.mockResolvedValue(
        parts.map((part, index) => ({ partNumber: index + 1, sizeBytes: BigInt(part.length), etag: etags[index] }))
      );
      const xml = `<CompleteMultipartUpload>${etags
        .map((etag, index) => `<Part><PartNumber>${index + 1}</PartNumber><ETag>"${etag}"</ETag></Part>`)
        .join('')}</CompleteMultipartUpload>`;
      const path = `/s3/dokploy/big.bin?uploadId=${uploadId}`;
      const complete = await request(server).post(path).set(signedHeaders('POST', path, sha256Hex(xml))).send(xml);

      expect(complete.status).toBe(200);
      expect(complete.text).toContain('<CompleteMultipartUploadResult');
      const expectedEtag = `${createHash('md5').update(Buffer.concat(etags.map((e) => Buffer.from(e, 'hex')))).digest('hex')}-2`;
      expect(complete.text).toContain(expectedEtag);
      expect(stored[0]!.content.equals(Buffer.concat(parts))).toBe(true);
      expect(stored[0]!.input.userMetadata).toEqual({ mtime: '9' });
      expect(prisma.s3MultipartUpload.deleteMany).toHaveBeenCalledWith({ where: { id: uploadId } });
    });

    it('rejects bad part numbers, unknown uploads, wrong ETags and out-of-order parts', async () => {
      const unknown = await request(server)
        .put(`/s3/dokploy/big.bin?partNumber=1&uploadId=${uploadId}`)
        .set(signedHeaders('PUT', `/s3/dokploy/big.bin?partNumber=1&uploadId=${uploadId}`, sha256Hex('x')))
        .send('x');
      expect(unknown.status).toBe(404);
      expect(unknown.text).toContain('NoSuchUpload');

      prisma.s3MultipartUpload.findFirst.mockResolvedValue(upload);
      const badNumber = `/s3/dokploy/big.bin?partNumber=0&uploadId=${uploadId}`;
      expect((await request(server).put(badNumber).set(signedHeaders('PUT', badNumber, sha256Hex('x'))).send('x')).status).toBe(400);

      prisma.s3MultipartPart.findMany.mockResolvedValue([{ partNumber: 1, sizeBytes: BigInt(1), etag: 'aaaa' }]);
      const path = `/s3/dokploy/big.bin?uploadId=${uploadId}`;
      const wrongXml = '<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>"bbbb"</ETag></Part></CompleteMultipartUpload>';
      const wrong = await request(server).post(path).set(signedHeaders('POST', path, sha256Hex(wrongXml))).send(wrongXml);
      expect(wrong.text).toContain('InvalidPart');

      const orderXml =
        '<CompleteMultipartUpload><Part><PartNumber>2</PartNumber><ETag>a</ETag></Part><Part><PartNumber>1</PartNumber><ETag>a</ETag></Part></CompleteMultipartUpload>';
      const order = await request(server).post(path).set(signedHeaders('POST', path, sha256Hex(orderXml))).send(orderXml);
      expect(order.text).toContain('InvalidPartOrder');

      const none = await request(server).post(path).set(signedHeaders('POST', path, sha256Hex('<x/>'))).send('<x/>');
      expect(none.text).toContain('MalformedXML');
    });

    it('reports a Drive failure inside the 200 body of Complete, and aborts uploads', async () => {
      prisma.s3MultipartUpload.findFirst.mockResolvedValue(upload);
      mkdirSync(join(spoolDir, `upload-${uploadId}`), { recursive: true });
      writeFileSync(join(spoolDir, `upload-${uploadId}`, '00001'), 'x');
      prisma.s3MultipartPart.findMany.mockResolvedValue([{ partNumber: 1, sizeBytes: BigInt(1), etag: 'aaaa' }]);
      objects.storeObjectFromSource.mockRejectedValueOnce(new Error('drive quota'));

      const path = `/s3/dokploy/big.bin?uploadId=${uploadId}`;
      const xml = '<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>aaaa</ETag></Part></CompleteMultipartUpload>';
      const failed = await request(server).post(path).set(signedHeaders('POST', path, sha256Hex(xml))).send(xml);
      expect(failed.status).toBe(200);
      expect(failed.text).toContain('<Error><Code>InternalError</Code>');

      const aborted = await request(server).delete(path).set(signedHeaders('DELETE', path, EMPTY_SHA256));
      expect(aborted.status).toBe(204);
      expect(existsSync(join(spoolDir, `upload-${uploadId}`))).toBe(false);
    });

    it('cleans up stale uploads and orphan spool files', async () => {
      prisma.s3MultipartUpload.findMany.mockResolvedValueOnce([{ id: 'stale-id' }]).mockResolvedValueOnce([]);
      const orphanDir = join(spoolDir, 'upload-orphan');
      const orphanPut = join(spoolDir, 'put-old');
      mkdirSync(orphanDir);
      writeFileSync(orphanPut, 'x');
      const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
      utimesSync(orphanDir, old, old);
      utimesSync(orphanPut, old, old);

      await gateway.cleanupStaleMultipartUploads();

      expect(prisma.s3MultipartUpload.deleteMany).toHaveBeenCalledWith({ where: { id: 'stale-id' } });
      expect(existsSync(orphanDir)).toBe(false);
      expect(existsSync(orphanPut)).toBe(false);

      prisma.s3MultipartUpload.findMany.mockRejectedValueOnce(new Error('db down'));
      await expect(gateway.cleanupStaleMultipartUploads()).resolves.toBeUndefined();

      gateway.onModuleInit();
      gateway.onModuleDestroy();
    });
  });
});
