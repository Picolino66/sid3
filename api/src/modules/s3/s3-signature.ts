import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { S3Error } from './s3-errors';

/**
 * AWS Signature Version 4 (só o que clientes S3 usam: header Authorization).
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
 */

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
export const STREAMING_SIGNED_PAYLOAD = 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD';
export const STREAMING_UNSIGNED_TRAILER = 'STREAMING-UNSIGNED-PAYLOAD-TRAILER';

const MAX_CLOCK_SKEW_MS = 15 * 60 * 1000;

export type ParsedAuthorization = {
  accessKeyId: string;
  date: string;
  region: string;
  service: string;
  signedHeaders: string[];
  signature: string;
};

export type SignableRequest = {
  method: string;
  /** Caminho exatamente como chegou, ainda codificado (o SDK do S3 não recodifica o path ao assinar). */
  rawPath: string;
  /** Query string como chegou, sem o "?". */
  rawQuery: string;
  headers: Record<string, string | string[] | undefined>;
};

export type VerifiedSignature = {
  parsed: ParsedAuthorization;
  amzDate: string;
  scope: string;
  signingKey: Buffer;
  signature: string;
  payloadHash: string;
};

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

export function parseAuthorizationHeader(header: string | undefined): ParsedAuthorization | null {
  if (!header?.startsWith('AWS4-HMAC-SHA256 ')) {
    return null;
  }

  const fields = new Map<string, string>();
  for (const part of header.slice('AWS4-HMAC-SHA256 '.length).split(',')) {
    const index = part.indexOf('=');
    if (index > 0) {
      fields.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
    }
  }

  const credential = fields.get('Credential')?.split('/');
  const signedHeaders = fields.get('SignedHeaders');
  const signature = fields.get('Signature');
  if (!credential || credential.length !== 5 || credential[4] !== 'aws4_request' || !signedHeaders || !signature) {
    return null;
  }

  const [accessKeyId, date, region, service] = credential as [string, string, string, string, string];
  return {
    accessKeyId,
    date,
    region,
    service,
    signedHeaders: signedHeaders.split(';').map((name) => name.trim().toLowerCase()),
    signature: signature.toLowerCase()
  };
}

/** Codificação de URI da AWS: tudo menos A-Z a-z 0-9 - _ . ~ vira %XX em maiúsculas. */
export function awsUriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function canonicalQueryString(rawQuery: string): string {
  if (!rawQuery) {
    return '';
  }

  return rawQuery
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const index = pair.indexOf('=');
      const name = index === -1 ? pair : pair.slice(0, index);
      const value = index === -1 ? '' : pair.slice(index + 1);
      return [awsUriEncode(safeDecode(name)), awsUriEncode(safeDecode(value))] as const;
    })
    .sort(([nameA, valueA], [nameB, valueB]) =>
      nameA < nameB ? -1 : nameA > nameB ? 1 : valueA < valueB ? -1 : valueA > valueB ? 1 : 0
    )
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function headerValue(headers: SignableRequest['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(',') : value;
}

export function buildCanonicalRequest(request: SignableRequest, signedHeaders: string[], payloadHash: string): string {
  const canonicalHeaders = signedHeaders
    .map((name) => {
      const value = headerValue(request.headers, name);
      if (value === undefined) {
        throw S3Error.accessDenied(`Header assinado ausente: ${name}`);
      }
      return `${name}:${value.trim().replace(/\s+/g, ' ')}\n`;
    })
    .join('');

  return [
    request.method.toUpperCase(),
    request.rawPath || '/',
    canonicalQueryString(request.rawQuery),
    canonicalHeaders,
    signedHeaders.join(';'),
    payloadHash
  ].join('\n');
}

export function deriveSigningKey(secret: string, date: string, region: string, service: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, service);
  return hmac(serviceKey, 'aws4_request');
}

export function signString(signingKey: Buffer, stringToSign: string): string {
  return createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
}

export function signaturesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Converte "20130524T000000Z" em Date. */
export function parseAmzDate(value: string | undefined): Date | null {
  const match = value?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) {
    return null;
  }
  const [, year, month, day, hour, minute, second] = match;
  return new Date(Date.UTC(+year!, +month! - 1, +day!, +hour!, +minute!, +second!));
}

/**
 * Confere a assinatura do header Authorization. Lança S3Error em qualquer divergência.
 * O hash do corpo (quando é um hex) é conferido depois, ao ler o corpo.
 */
export function verifyRequestSignature(
  request: SignableRequest,
  parsed: ParsedAuthorization,
  secret: string,
  now: Date = new Date()
): VerifiedSignature {
  if (parsed.service !== 's3') {
    throw S3Error.accessDenied('Escopo da credencial deve ser do serviço s3');
  }
  if (!parsed.signedHeaders.includes('host')) {
    throw S3Error.accessDenied('O header host precisa estar assinado');
  }

  const amzDate = headerValue(request.headers, 'x-amz-date');
  const requestDate = parseAmzDate(amzDate);
  if (!amzDate || !requestDate || amzDate.slice(0, 8) !== parsed.date) {
    throw S3Error.accessDenied('x-amz-date ausente ou fora do escopo da credencial');
  }
  if (Math.abs(now.getTime() - requestDate.getTime()) > MAX_CLOCK_SKEW_MS) {
    throw new S3Error('RequestTimeTooSkewed', 403, 'A diferença entre o relógio do cliente e o do servidor é grande demais');
  }

  const payloadHash = headerValue(request.headers, 'x-amz-content-sha256');
  if (!payloadHash) {
    throw S3Error.invalidRequest('Header x-amz-content-sha256 ausente');
  }

  const scope = `${parsed.date}/${parsed.region}/${parsed.service}/aws4_request`;
  const canonicalRequest = buildCanonicalRequest(request, parsed.signedHeaders, payloadHash);
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(secret, parsed.date, parsed.region, parsed.service);
  const signature = signString(signingKey, stringToSign);

  if (!signaturesMatch(signature, parsed.signature)) {
    throw new S3Error('SignatureDoesNotMatch', 403, 'A assinatura calculada não confere com a enviada');
  }

  return { parsed, amzDate, scope, signingKey, signature, payloadHash };
}

/** Assinatura esperada de um bloco em STREAMING-AWS4-HMAC-SHA256-PAYLOAD. */
export function chunkSignature(
  verified: Pick<VerifiedSignature, 'amzDate' | 'scope' | 'signingKey'>,
  previousSignature: string,
  chunk: Buffer
): string {
  const stringToSign = [
    'AWS4-HMAC-SHA256-PAYLOAD',
    verified.amzDate,
    verified.scope,
    previousSignature,
    EMPTY_SHA256,
    sha256Hex(chunk)
  ].join('\n');
  return signString(verified.signingKey, stringToSign);
}
