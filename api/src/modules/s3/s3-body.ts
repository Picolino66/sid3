import { createHash } from 'crypto';
import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { S3Error } from './s3-errors';
import {
  chunkSignature,
  signaturesMatch,
  STREAMING_SIGNED_PAYLOAD,
  STREAMING_UNSIGNED_TRAILER,
  UNSIGNED_PAYLOAD,
  VerifiedSignature
} from './s3-signature';

export type SpooledBody = {
  sizeBytes: number;
  md5Hex: string;
  md5Base64: string;
  sha256Hex: string;
};

const MAX_CHUNK_HEADER_BYTES = 4096;

/**
 * Decodifica o corpo "aws-chunked": blocos "<tamanho hex>[;chunk-signature=<sig>]\r\n<dados>\r\n",
 * terminando num bloco de tamanho 0 e, nas variantes com trailer, linhas de trailer até uma linha vazia.
 * Em STREAMING-AWS4-HMAC-SHA256-PAYLOAD confere a assinatura encadeada de cada bloco.
 */
export async function* decodeAwsChunked(
  source: AsyncIterable<Buffer | string>,
  verified: Pick<VerifiedSignature, 'amzDate' | 'scope' | 'signingKey' | 'signature'> | null
): AsyncGenerator<Buffer> {
  let buffer: Buffer = Buffer.alloc(0);
  let previousSignature = verified?.signature ?? '';
  const iterator = source[Symbol.asyncIterator]();
  let sourceDone = false;

  const fill = async (): Promise<boolean> => {
    if (sourceDone) {
      return false;
    }
    const next = await iterator.next();
    if (next.done) {
      sourceDone = true;
      return false;
    }
    const chunk = typeof next.value === 'string' ? Buffer.from(next.value) : next.value;
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    return true;
  };

  const readLine = async (): Promise<string> => {
    for (;;) {
      const end = buffer.indexOf('\r\n');
      if (end !== -1) {
        const line = buffer.subarray(0, end).toString('latin1');
        buffer = buffer.subarray(end + 2);
        return line;
      }
      if (buffer.length > MAX_CHUNK_HEADER_BYTES || !(await fill())) {
        throw new S3Error('IncompleteBody', 400, 'Corpo aws-chunked malformado');
      }
    }
  };

  const readBytes = async (length: number): Promise<Buffer> => {
    while (buffer.length < length) {
      if (!(await fill())) {
        throw new S3Error('IncompleteBody', 400, 'O corpo terminou antes do esperado');
      }
    }
    const data = buffer.subarray(0, length);
    buffer = buffer.subarray(length);
    return data;
  };

  for (;;) {
    const header = await readLine();
    const [sizeHex, ...extensions] = header.split(';');
    const size = Number.parseInt(sizeHex ?? '', 16);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new S3Error('IncompleteBody', 400, 'Tamanho de bloco aws-chunked inválido');
    }

    const data = size > 0 ? Buffer.from(await readBytes(size)) : Buffer.alloc(0);

    if (verified) {
      const sent = extensions
        .map((extension) => extension.trim())
        .find((extension) => extension.startsWith('chunk-signature='))
        ?.slice('chunk-signature='.length);
      const expected = chunkSignature(verified, previousSignature, data);
      if (!sent || !signaturesMatch(expected, sent.toLowerCase())) {
        throw new S3Error('SignatureDoesNotMatch', 403, 'Assinatura de bloco aws-chunked inválida');
      }
      previousSignature = expected;
    }

    if (size === 0) {
      // Trailers opcionais (ex.: x-amz-checksum-crc32:...) até a linha vazia final. O checksum do
      // trailer não é conferido: o MD5/ETag calculado aqui é o que o cliente confere na resposta.
      while (!sourceDone || buffer.length > 0) {
        const line = await readLine().catch(() => '');
        if (line === '') {
          break;
        }
      }
      return;
    }

    if (data.length) {
      yield data;
    }
    const terminator = await readBytes(2);
    if (terminator.toString('latin1') !== '\r\n') {
      throw new S3Error('IncompleteBody', 400, 'Bloco aws-chunked sem terminador');
    }
  }
}

/** Escolhe como ler o corpo conforme o x-amz-content-sha256 assinado. */
export function bodySource(
  request: AsyncIterable<Buffer | string>,
  verified: VerifiedSignature
): AsyncIterable<Buffer | string> {
  switch (verified.payloadHash) {
    case STREAMING_SIGNED_PAYLOAD:
      return decodeAwsChunked(request, verified);
    case STREAMING_UNSIGNED_TRAILER:
      return decodeAwsChunked(request, null);
    case UNSIGNED_PAYLOAD:
      return request;
    default:
      if (/^[0-9a-f]{64}$/.test(verified.payloadHash)) {
        return request;
      }
      throw S3Error.notImplemented(`x-amz-content-sha256 "${verified.payloadHash}"`);
  }
}

/**
 * Grava o corpo em disco calculando MD5 e SHA-256. Confere o SHA-256 assinado (quando o cliente o
 * enviou), o Content-MD5 e o tamanho declarado.
 */
export async function spoolBody(
  source: AsyncIterable<Buffer | string>,
  path: string,
  options: { maxBytes: number; expectedSha256?: string | null; contentMd5?: string | null; expectedLength?: number | null }
): Promise<SpooledBody> {
  const md5 = createHash('md5');
  const sha256 = createHash('sha256');
  let sizeBytes = 0;

  async function* measure(input: AsyncIterable<Buffer | string>): AsyncGenerator<Buffer> {
    for await (const piece of input) {
      const chunk = typeof piece === 'string' ? Buffer.from(piece) : piece;
      sizeBytes += chunk.length;
      if (sizeBytes > options.maxBytes) {
        throw new S3Error('EntityTooLarge', 400, 'O envio excede o tamanho máximo permitido');
      }
      md5.update(chunk);
      sha256.update(chunk);
      yield chunk;
    }
  }

  await pipeline(measure(source), createWriteStream(path, { mode: 0o600 }));

  const md5Digest = md5.digest();
  const result: SpooledBody = {
    sizeBytes,
    md5Hex: md5Digest.toString('hex'),
    md5Base64: md5Digest.toString('base64'),
    sha256Hex: sha256.digest('hex')
  };

  if (options.expectedSha256 && /^[0-9a-f]{64}$/.test(options.expectedSha256) && options.expectedSha256 !== result.sha256Hex) {
    throw new S3Error('XAmzContentSHA256Mismatch', 400, 'O SHA-256 do corpo não confere com x-amz-content-sha256');
  }
  if (options.contentMd5 && options.contentMd5 !== result.md5Base64) {
    throw new S3Error('BadDigest', 400, 'O Content-MD5 não confere com o corpo recebido');
  }
  if (options.expectedLength !== null && options.expectedLength !== undefined && options.expectedLength !== sizeBytes) {
    throw new S3Error('IncompleteBody', 400, 'O corpo recebido não tem o tamanho declarado');
  }

  return result;
}

/** Lê um corpo pequeno (XML de Complete/Delete) para a memória. */
export async function readSmallBody(source: AsyncIterable<Buffer | string>, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const piece of source) {
    const chunk = typeof piece === 'string' ? Buffer.from(piece) : piece;
    total += chunk.length;
    if (total > maxBytes) {
      throw new S3Error('MaxMessageLengthExceeded', 400, 'Corpo da requisição grande demais');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
