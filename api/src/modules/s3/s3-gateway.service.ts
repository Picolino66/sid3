import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { createReadStream } from 'fs';
import { mkdir, readdir, rename, rm, stat, unlink } from 'fs/promises';
import { join } from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { PrismaService } from '../prisma/prisma.service';
import { KeyedObjectSummary, ObjectsService } from '../objects/objects.service';
import { S3AuthService, S3Principal } from './s3-auth.service';
import { bodySource, readSmallBody, spoolBody } from './s3-body';
import { S3Error } from './s3-errors';
import { getS3MaxPartBytes, getS3MultipartTtlMs, getS3SpoolDirectory, S3_BASE_PATH } from './s3.config';
import { STREAMING_SIGNED_PAYLOAD, STREAMING_UNSIGNED_TRAILER } from './s3-signature';
import { xmlDocument, xmlValues } from './s3-xml';

type S3Bucket = { id: string; name: string; createdAt: Date };

type RouteContext = {
  req: Request;
  res: Response;
  principal: S3Principal;
  query: URLSearchParams;
  bucketName: string | null;
  key: string | null;
};

type ListEntry = { kind: 'object'; object: KeyedObjectSummary } | { kind: 'prefix'; prefix: string };

const MAX_KEYS = 1000;
const MAX_XML_BODY_BYTES = 2 * 1024 * 1024;
const KEEPALIVE_INTERVAL_MS = 15 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
/** Maior caractere possível: "depois de todas as chaves que começam com X" = X + este caractere. */
const AFTER_ALL = '\u{10FFFF}';

/**
 * Interface compatível com S3 (subconjunto usado por rclone/Dokploy e SDKs AWS), em path-style:
 * /s3/<bucket>/<chave>. O bucket é o bucket SID3 de mesmo nome no projeto da chave de API.
 */
@Injectable()
export class S3GatewayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(S3GatewayService.name);
  private readonly spoolDirectory = getS3SpoolDirectory();
  private readonly maxPartBytes = getS3MaxPartBytes();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly objectsService: ObjectsService,
    private readonly s3AuthService: S3AuthService
  ) {}

  onModuleInit(): void {
    this.cleanupTimer = setInterval(() => void this.cleanupStaleMultipartUploads(), CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref();
    void this.cleanupStaleMultipartUploads();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }
  }

  async handle(req: Request, res: Response): Promise<void> {
    const requestId = randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
    res.setHeader('x-amz-request-id', requestId);
    res.setHeader('Server', 'SID3');

    const url = req.originalUrl ?? req.url;
    const queryIndex = url.indexOf('?');
    const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);
    const rawQuery = queryIndex === -1 ? '' : url.slice(queryIndex + 1);

    try {
      const principal = await this.s3AuthService.authenticate({
        method: req.method,
        rawPath,
        rawQuery,
        headers: req.headers
      });

      const routePath = rawPath.startsWith(S3_BASE_PATH) ? rawPath.slice(S3_BASE_PATH.length) : rawPath;
      const [, bucketSegment = '', ...keySegments] = routePath.split('/');
      const bucketName = bucketSegment ? this.decodeSegment(bucketSegment) : null;
      const key = keySegments.length && keySegments.join('/') !== '' ? keySegments.map((s) => this.decodeSegment(s)).join('/') : null;

      await this.route({ req, res, principal, query: new URLSearchParams(rawQuery), bucketName, key });
    } catch (error) {
      this.sendError(req, res, error, rawPath, requestId);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Roteamento
  // ------------------------------------------------------------------------------------------------

  private async route(ctx: RouteContext): Promise<void> {
    const { req, query, bucketName, key } = ctx;
    const method = req.method.toUpperCase();

    if (!bucketName) {
      if (method === 'GET') {
        return this.listBuckets(ctx);
      }
      throw new S3Error('MethodNotAllowed', 405, 'Método não suportado na raiz');
    }

    if (key === null) {
      if (method === 'GET' && query.has('location')) {
        await this.requireBucket(ctx);
        return this.sendXml(ctx.res, 200, xmlDocument('LocationConstraint', ''));
      }
      if (method === 'GET' && query.has('uploads')) {
        throw S3Error.notImplemented('ListMultipartUploads');
      }
      if (method === 'GET' && query.has('versions')) {
        throw S3Error.notImplemented('ListObjectVersions');
      }
      if (method === 'GET') {
        return this.listObjects(ctx, query.get('list-type') === '2');
      }
      if (method === 'HEAD') {
        await this.requireBucket(ctx);
        ctx.res.status(200).end();
        return;
      }
      if (method === 'PUT' && [...query.keys()].length === 0) {
        await this.requireBucket(ctx).catch(() => {
          throw S3Error.accessDenied('Buckets são criados no painel do SID3 (é lá que se escolhe a conta do Drive)');
        });
        ctx.res.status(200).end();
        return;
      }
      if (method === 'POST' && query.has('delete')) {
        return this.deleteObjects(ctx);
      }
      throw S3Error.notImplemented(`${method} em bucket com ${[...query.keys()].join(',') || 'sem parâmetros'}`);
    }

    const uploadId = query.get('uploadId');
    switch (method) {
      case 'GET':
        if (uploadId) {
          throw S3Error.notImplemented('ListParts');
        }
        return this.getObject(ctx, false);
      case 'HEAD':
        return this.getObject(ctx, true);
      case 'PUT':
        if (req.headers['x-amz-copy-source']) {
          throw S3Error.notImplemented(uploadId ? 'UploadPartCopy' : 'CopyObject');
        }
        return uploadId ? this.uploadPart(ctx, uploadId) : this.putObject(ctx);
      case 'DELETE':
        return uploadId ? this.abortMultipartUpload(ctx, uploadId) : this.deleteObject(ctx);
      case 'POST':
        if (query.has('uploads')) {
          return this.createMultipartUpload(ctx);
        }
        if (uploadId) {
          return this.completeMultipartUpload(ctx, uploadId);
        }
        throw S3Error.notImplemented('POST em objeto');
      default:
        throw new S3Error('MethodNotAllowed', 405, `Método ${method} não suportado`);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Buckets e listagem
  // ------------------------------------------------------------------------------------------------

  private async listBuckets(ctx: RouteContext): Promise<void> {
    const buckets = await this.objectsService.listProjectBuckets(ctx.principal.access.projectId);
    this.sendXml(
      ctx.res,
      200,
      xmlDocument('ListAllMyBucketsResult', {
        Owner: { ID: ctx.principal.access.projectId, DisplayName: 'sid3' },
        Buckets: { Bucket: buckets.map((bucket) => ({ Name: bucket.name, CreationDate: bucket.createdAt.toISOString() })) }
      })
    );
  }

  private async listObjects(ctx: RouteContext, v2: boolean): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    const { query } = ctx;
    const prefix = query.get('prefix') ?? '';
    const delimiter = query.get('delimiter') ?? '';
    const urlEncode = query.get('encoding-type') === 'url';
    const maxKeysParam = query.get('max-keys');
    const maxKeys = maxKeysParam === null ? MAX_KEYS : Number.parseInt(maxKeysParam, 10);
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 0) {
      throw new S3Error('InvalidArgument', 400, 'max-keys inválido');
    }
    const limit = Math.min(maxKeys, MAX_KEYS);

    const continuationToken = v2 ? query.get('continuation-token') : null;
    const startAfterParam = v2 ? query.get('start-after') : query.get('marker');
    let cursor: string | null = null;
    if (continuationToken) {
      cursor = this.decodeContinuationToken(continuationToken);
    } else if (startAfterParam) {
      cursor = startAfterParam;
      if (delimiter && cursor.startsWith(prefix) && cursor.endsWith(delimiter) && cursor.indexOf(delimiter, prefix.length) === cursor.length - delimiter.length) {
        cursor += AFTER_ALL;
      }
    }

    const entries: ListEntry[] = [];
    let resumeAfter: string | null = null;
    let truncated = false;

    if (limit > 0) {
      outer: for (;;) {
        const rows = await this.objectsService.listAvailableObjectsByKey(ctx.principal.access.projectId, bucket.id, {
          prefix,
          startAfter: cursor,
          limit: MAX_KEYS
        });
        if (rows.length === 0) {
          break;
        }

        for (const row of rows) {
          if (entries.length === limit) {
            truncated = true;
            break outer;
          }

          const delimiterIndex = delimiter ? row.key.indexOf(delimiter, prefix.length) : -1;
          if (delimiterIndex !== -1) {
            const commonPrefix = row.key.slice(0, delimiterIndex + delimiter.length);
            entries.push({ kind: 'prefix', prefix: commonPrefix });
            cursor = commonPrefix + AFTER_ALL;
            resumeAfter = cursor;
            continue outer;
          }

          entries.push({ kind: 'object', object: row });
          cursor = row.key;
          resumeAfter = row.key;
        }

        if (rows.length < MAX_KEYS) {
          break;
        }
      }
    }

    await this.objectsService.recordListOperation(ctx.principal.access, bucket.id);

    const encode = (value: string): string => (urlEncode ? encodeURIComponent(value).replace(/%2F/g, '/') : value);
    const contents = entries
      .filter((entry): entry is Extract<ListEntry, { kind: 'object' }> => entry.kind === 'object')
      .map(({ object }) => ({
        Key: encode(object.key),
        LastModified: object.updatedAt.toISOString(),
        ETag: `"${this.etagOf(object)}"`,
        Size: object.sizeBytes.toString(),
        StorageClass: 'STANDARD'
      }));
    const commonPrefixes = entries
      .filter((entry): entry is Extract<ListEntry, { kind: 'prefix' }> => entry.kind === 'prefix')
      .map((entry) => ({ Prefix: encode(entry.prefix) }));

    const lastEntry = entries.at(-1);
    const body = v2
      ? {
          Name: bucket.name,
          Prefix: encode(prefix),
          ...(query.has('start-after') ? { StartAfter: encode(query.get('start-after') ?? '') } : {}),
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
          ...(truncated && resumeAfter ? { NextContinuationToken: this.encodeContinuationToken(resumeAfter) } : {}),
          KeyCount: entries.length,
          MaxKeys: maxKeys,
          ...(delimiter ? { Delimiter: encode(delimiter) } : {}),
          ...(urlEncode ? { EncodingType: 'url' } : {}),
          IsTruncated: truncated,
          Contents: contents,
          CommonPrefixes: commonPrefixes
        }
      : {
          Name: bucket.name,
          Prefix: encode(prefix),
          Marker: encode(query.get('marker') ?? ''),
          ...(truncated && delimiter && lastEntry
            ? { NextMarker: encode(lastEntry.kind === 'object' ? lastEntry.object.key : lastEntry.prefix) }
            : {}),
          MaxKeys: maxKeys,
          ...(delimiter ? { Delimiter: encode(delimiter) } : {}),
          ...(urlEncode ? { EncodingType: 'url' } : {}),
          IsTruncated: truncated,
          Contents: contents,
          CommonPrefixes: commonPrefixes
        };

    this.sendXml(ctx.res, 200, xmlDocument('ListBucketResult', body));
  }

  // ------------------------------------------------------------------------------------------------
  // Objetos
  // ------------------------------------------------------------------------------------------------

  private async getObject(ctx: RouteContext, headOnly: boolean): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    const object = await this.objectsService.findAvailableObjectByKey(ctx.principal.access.projectId, bucket.id, ctx.key!);
    if (!object) {
      throw new S3Error('NoSuchKey', 404, 'A chave não existe');
    }

    const size = Number(object.sizeBytes);
    const range = this.parseRange(ctx.req.headers.range, size);
    const { res } = ctx;

    res.setHeader('Content-Type', object.contentType || 'application/octet-stream');
    res.setHeader('ETag', `"${this.etagOf(object)}"`);
    res.setHeader('Last-Modified', object.updatedAt.toUTCString());
    res.setHeader('Accept-Ranges', 'bytes');
    for (const [name, value] of Object.entries(this.metadataOf(object))) {
      res.setHeader(`x-amz-meta-${name}`, value);
    }

    if (range) {
      res.status(206);
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      res.setHeader('Content-Length', String(range.end - range.start + 1));
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(size));
    }

    if (headOnly || size === 0) {
      res.end();
      return;
    }

    const content = await this.objectsService.openObjectContent(
      ctx.principal.access,
      bucket.id,
      object,
      range ? `bytes=${range.start}-${range.end}` : undefined
    );
    if (range && !content.partial) {
      content.stream.destroy();
      throw new S3Error('InternalError', 500, 'O Drive não devolveu o intervalo pedido');
    }

    await pipeline(content.stream, res);
  }

  private async putObject(ctx: RouteContext): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    const spoolPath = join(this.spoolDirectory, `put-${randomUUID()}`);

    try {
      const body = await this.spoolRequestBody(ctx, spoolPath);
      const object = await this.objectsService.storeObjectFromSource(ctx.principal.access, bucket.id, {
        key: ctx.key!,
        fileName: this.fileNameOf(ctx.key!),
        contentType: this.contentTypeOf(ctx.req),
        sizeBytes: body.sizeBytes,
        createReadStream: () => createReadStream(spoolPath, { highWaterMark: 8 * 1024 * 1024 }),
        checksumSha256: body.sha256Hex,
        etag: body.md5Hex,
        userMetadata: this.userMetadataOf(ctx.req)
      });

      ctx.res.setHeader('ETag', `"${this.etagOf(object)}"`);
      ctx.res.status(200).end();
    } finally {
      await unlink(spoolPath).catch(() => undefined);
    }
  }

  private async deleteObject(ctx: RouteContext): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    await this.objectsService.deleteObjectsByKey(ctx.principal.access, bucket.id, ctx.key!);
    ctx.res.status(204).end();
  }

  private async deleteObjects(ctx: RouteContext): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    const xml = await readSmallBody(bodySource(ctx.req, ctx.principal.verified), MAX_XML_BODY_BYTES);
    const quiet = xmlValues(xml, 'Quiet')[0]?.trim() === 'true';
    const keys = xmlValues(xml, 'Object').map((objectXml) => xmlValues(objectXml, 'Key')[0] ?? '');
    if (keys.length === 0 || keys.length > 1000 || keys.some((key) => key === '')) {
      throw new S3Error('MalformedXML', 400, 'Lista de objetos para excluir inválida');
    }

    const deleted: { Key: string }[] = [];
    const errors: { Key: string; Code: string; Message: string }[] = [];
    for (const key of keys) {
      try {
        await this.objectsService.deleteObjectsByKey(ctx.principal.access, bucket.id, key);
        deleted.push({ Key: key });
      } catch (error) {
        errors.push({ Key: key, Code: 'InternalError', Message: error instanceof Error ? error.message : 'Falha ao excluir' });
      }
    }

    this.sendXml(ctx.res, 200, xmlDocument('DeleteResult', { Deleted: quiet ? [] : deleted, Error: errors }));
  }

  // ------------------------------------------------------------------------------------------------
  // Multipart
  // ------------------------------------------------------------------------------------------------

  private async createMultipartUpload(ctx: RouteContext): Promise<void> {
    const bucket = await this.requireBucket(ctx);
    const metadata = this.userMetadataOf(ctx.req);
    const upload = await this.prisma.s3MultipartUpload.create({
      data: {
        projectId: ctx.principal.access.projectId,
        bucketId: bucket.id,
        apiKeyId: ctx.principal.access.apiKeyId,
        key: ctx.key!,
        contentType: this.contentTypeOf(ctx.req),
        userMetadata: metadata ?? Prisma.DbNull
      },
      select: { id: true }
    });
    await mkdir(this.uploadDirectory(upload.id), { recursive: true, mode: 0o700 });

    this.sendXml(
      ctx.res,
      200,
      xmlDocument('InitiateMultipartUploadResult', { Bucket: bucket.name, Key: ctx.key!, UploadId: upload.id })
    );
  }

  private async uploadPart(ctx: RouteContext, uploadId: string): Promise<void> {
    const upload = await this.requireUpload(ctx, uploadId);
    const partNumber = Number(ctx.query.get('partNumber'));
    if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      throw new S3Error('InvalidArgument', 400, 'partNumber deve estar entre 1 e 10000');
    }

    const finalPath = this.partPath(upload.id, partNumber);
    const temporaryPath = `${finalPath}.${randomUUID()}.tmp`;
    try {
      const body = await this.spoolRequestBody(ctx, temporaryPath);
      await rm(finalPath, { force: true });
      await rename(temporaryPath, finalPath);
      await this.prisma.s3MultipartPart.upsert({
        where: { uploadId_partNumber: { uploadId: upload.id, partNumber } },
        create: { uploadId: upload.id, partNumber, sizeBytes: BigInt(body.sizeBytes), etag: body.md5Hex },
        update: { sizeBytes: BigInt(body.sizeBytes), etag: body.md5Hex, createdAt: new Date() }
      });
      ctx.res.setHeader('ETag', `"${body.md5Hex}"`);
      ctx.res.status(200).end();
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }

  private async abortMultipartUpload(ctx: RouteContext, uploadId: string): Promise<void> {
    const upload = await this.requireUpload(ctx, uploadId);
    await this.discardUpload(upload.id);
    ctx.res.status(204).end();
  }

  private async completeMultipartUpload(ctx: RouteContext, uploadId: string): Promise<void> {
    const upload = await this.requireUpload(ctx, uploadId);
    const xml = await readSmallBody(bodySource(ctx.req, ctx.principal.verified), MAX_XML_BODY_BYTES);
    const requested = xmlValues(xml, 'Part').map((partXml) => ({
      partNumber: Number(xmlValues(partXml, 'PartNumber')[0]),
      etag: (xmlValues(partXml, 'ETag')[0] ?? '').trim().replace(/^"|"$/g, '').toLowerCase()
    }));

    if (requested.length === 0) {
      throw new S3Error('MalformedXML', 400, 'CompleteMultipartUpload sem partes');
    }
    for (let index = 0; index < requested.length; index += 1) {
      const part = requested[index]!;
      if (!Number.isSafeInteger(part.partNumber) || (index > 0 && part.partNumber <= requested[index - 1]!.partNumber)) {
        throw new S3Error('InvalidPartOrder', 400, 'As partes precisam vir em ordem crescente');
      }
    }

    const stored = await this.prisma.s3MultipartPart.findMany({
      where: { uploadId: upload.id, partNumber: { in: requested.map((part) => part.partNumber) } },
      select: { partNumber: true, sizeBytes: true, etag: true }
    });
    const storedByNumber = new Map(stored.map((part) => [part.partNumber, part]));
    for (const part of requested) {
      const match = storedByNumber.get(part.partNumber);
      if (!match || match.etag !== part.etag) {
        throw new S3Error('InvalidPart', 400, `Parte ${part.partNumber} não encontrada ou com ETag diferente`);
      }
    }

    const paths = requested.map((part) => this.partPath(upload.id, part.partNumber));
    const sizeBytes = requested.reduce((total, part) => total + Number(storedByNumber.get(part.partNumber)!.sizeBytes), 0);
    const etag = `${createHash('md5')
      .update(Buffer.concat(requested.map((part) => Buffer.from(part.etag, 'hex'))))
      .digest('hex')}-${requested.length}`;
    const bucketName = ctx.bucketName!;

    // A gravação no Drive pode levar minutos. Como o S3, responde 200 logo e manda espaços até o
    // resultado; um erro nessa fase vai no corpo (<Error>), que os SDKs tratam como falha.
    const { res } = ctx;
    res.status(200);
    res.setHeader('Content-Type', 'application/xml');
    res.write('<?xml version="1.0" encoding="UTF-8"?>\n');
    const keepAlive = setInterval(() => res.write(' '), KEEPALIVE_INTERVAL_MS);

    try {
      const object = await this.objectsService.storeObjectFromSource(ctx.principal.access, upload.bucketId, {
        key: upload.key,
        fileName: this.fileNameOf(upload.key),
        contentType: upload.contentType,
        sizeBytes,
        createReadStream: () => Readable.from(this.concatFiles(paths)),
        checksumSha256: null,
        etag,
        userMetadata: (upload.userMetadata as Record<string, string> | null) ?? null
      });
      clearInterval(keepAlive);
      await this.discardUpload(upload.id);
      res.end(
        xmlDocument('CompleteMultipartUploadResult', {
          Location: `${S3_BASE_PATH}/${bucketName}/${upload.key}`,
          Bucket: bucketName,
          Key: upload.key,
          ETag: `"${this.etagOf(object)}"`
        }).replace(/^<\?xml[^>]*>\n/, '')
      );
    } catch (error) {
      clearInterval(keepAlive);
      const s3Error = this.toS3Error(error);
      this.logger.error(`CompleteMultipartUpload failed upload=${upload.id}: ${s3Error.message}`);
      res.end(
        xmlDocument('Error', { Code: s3Error.code, Message: s3Error.message, Resource: upload.key }, false).replace(
          /^<\?xml[^>]*>\n/,
          ''
        )
      );
    }
  }

  private async *concatFiles(paths: string[]): AsyncGenerator<Buffer> {
    for (const path of paths) {
      for await (const chunk of createReadStream(path, { highWaterMark: 8 * 1024 * 1024 })) {
        yield chunk as Buffer;
      }
    }
  }

  private async requireUpload(ctx: RouteContext, uploadId: string) {
    const bucket = await this.requireBucket(ctx);
    const upload = /^[0-9a-f-]{36}$/i.test(uploadId)
      ? await this.prisma.s3MultipartUpload.findFirst({
          where: { id: uploadId, projectId: ctx.principal.access.projectId, bucketId: bucket.id, key: ctx.key! },
          select: { id: true, bucketId: true, key: true, contentType: true, userMetadata: true }
        })
      : null;
    if (!upload) {
      throw new S3Error('NoSuchUpload', 404, 'Upload multipart inexistente, concluído ou cancelado');
    }
    return upload;
  }

  private async discardUpload(uploadId: string): Promise<void> {
    await this.prisma.s3MultipartUpload.deleteMany({ where: { id: uploadId } });
    await rm(this.uploadDirectory(uploadId), { recursive: true, force: true });
  }

  async cleanupStaleMultipartUploads(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - getS3MultipartTtlMs());
      const stale = await this.prisma.s3MultipartUpload.findMany({
        where: { createdAt: { lt: cutoff } },
        select: { id: true }
      });
      for (const upload of stale) {
        await this.discardUpload(upload.id);
      }

      // Diretórios sem registro (ex.: banco restaurado) e PUTs interrompidos por queda do processo.
      const known = new Set((await this.prisma.s3MultipartUpload.findMany({ select: { id: true } })).map((u) => u.id));
      for (const entry of await readdir(this.spoolDirectory)) {
        const path = join(this.spoolDirectory, entry);
        const info = await stat(path).catch(() => null);
        if (!info || info.mtime >= cutoff) {
          continue;
        }
        if (entry.startsWith('upload-') ? !known.has(entry.slice('upload-'.length)) : entry.startsWith('put-')) {
          await rm(path, { recursive: true, force: true });
        }
      }

      if (stale.length) {
        this.logger.log(`Discarded ${stale.length} stale S3 multipart upload(s)`);
      }
    } catch (error) {
      this.logger.warn(`S3 multipart cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ------------------------------------------------------------------------------------------------
  // Auxiliares
  // ------------------------------------------------------------------------------------------------

  private async requireBucket(ctx: RouteContext): Promise<S3Bucket> {
    const bucket = await this.objectsService.findBucketByName(ctx.principal.access.projectId, ctx.bucketName!);
    if (!bucket) {
      throw new S3Error('NoSuchBucket', 404, 'O bucket não existe neste projeto');
    }
    return bucket;
  }

  private async spoolRequestBody(ctx: RouteContext, path: string) {
    const { req, principal } = ctx;
    const streaming = [STREAMING_SIGNED_PAYLOAD, STREAMING_UNSIGNED_TRAILER].includes(principal.verified.payloadHash);
    const declared = streaming ? req.headers['x-amz-decoded-content-length'] : req.headers['content-length'];
    const expectedLength = typeof declared === 'string' && declared !== '' ? Number(declared) : null;
    if (expectedLength === null && !streaming) {
      throw new S3Error('MissingContentLength', 411, 'Content-Length é obrigatório');
    }
    if (expectedLength !== null && expectedLength > this.maxPartBytes) {
      throw new S3Error('EntityTooLarge', 400, 'O envio excede o tamanho máximo permitido');
    }

    const contentMd5 = req.headers['content-md5'];
    return spoolBody(bodySource(req, principal.verified), path, {
      maxBytes: this.maxPartBytes,
      expectedSha256: principal.verified.payloadHash,
      contentMd5: typeof contentMd5 === 'string' ? contentMd5 : null,
      expectedLength
    });
  }

  private parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
    if (!header) {
      return null;
    }
    const match = header.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (match[1] === '' && match[2] === '')) {
      return null; // Formato não suportado (ex.: vários intervalos): devolve o objeto inteiro, como o S3.
    }

    let start: number;
    let end: number;
    if (match[1] === '') {
      const suffix = Number(match[2]);
      start = Math.max(size - suffix, 0);
      end = size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
    }

    if (size === 0 || start >= size || start > end) {
      throw new S3Error('InvalidRange', 416, 'O intervalo pedido não existe no objeto');
    }
    return { start, end };
  }

  private etagOf(object: KeyedObjectSummary): string {
    return object.etag ?? object.checksumSha256?.slice(0, 32) ?? createHash('md5').update(object.id).digest('hex');
  }

  private metadataOf(object: KeyedObjectSummary): Record<string, string> {
    const metadata = object.userMetadata;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(metadata).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    );
  }

  private userMetadataOf(req: Request): Record<string, string> | null {
    const entries = Object.entries(req.headers)
      .filter(([name, value]) => name.startsWith('x-amz-meta-') && typeof value === 'string')
      .map(([name, value]) => [name.slice('x-amz-meta-'.length), value as string] as const);
    return entries.length ? Object.fromEntries(entries) : null;
  }

  private contentTypeOf(req: Request): string {
    const value = req.headers['content-type'];
    return typeof value === 'string' && value.trim() !== '' ? value : 'application/octet-stream';
  }

  private fileNameOf(key: string): string {
    const name = key.split('/').filter(Boolean).at(-1);
    return name ?? key;
  }

  private uploadDirectory(uploadId: string): string {
    return join(this.spoolDirectory, `upload-${uploadId}`);
  }

  private partPath(uploadId: string, partNumber: number): string {
    return join(this.uploadDirectory(uploadId), String(partNumber).padStart(5, '0'));
  }

  private decodeSegment(segment: string): string {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw S3Error.invalidRequest('Caminho com codificação inválida');
    }
  }

  private encodeContinuationToken(after: string): string {
    return Buffer.from(after, 'utf8').toString('base64url');
  }

  private decodeContinuationToken(token: string): string {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    if (!decoded) {
      throw new S3Error('InvalidArgument', 400, 'continuation-token inválido');
    }
    return decoded;
  }

  private sendXml(res: Response, status: number, body: string): void {
    res.status(status);
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Length', String(Buffer.byteLength(body)));
    res.end(body);
  }

  private toS3Error(error: unknown): S3Error {
    if (error instanceof S3Error) {
      return error;
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code =
        status === 404 ? 'NoSuchKey' : status === 409 ? 'OperationAborted' : status === 403 ? 'AccessDenied' : status >= 500 ? 'InternalError' : 'InvalidRequest';
      return new S3Error(code, status, error.message);
    }
    return new S3Error('InternalError', 500, 'Erro interno no SID3');
  }

  private sendError(req: Request, res: Response, error: unknown, resource: string, requestId: string): void {
    const s3Error = this.toS3Error(error);
    if (s3Error.status >= 500 && s3Error.code !== 'NotImplemented') {
      this.logger.error(
        `S3 ${req.method} ${resource} failed: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined
      );
    }

    if (res.headersSent) {
      res.destroy();
      return;
    }

    // Corpo não lido (erro antes de consumir um PUT): descarta para a conexão não travar.
    req.resume();
    res.removeHeader('Content-Range');
    res.removeHeader('Content-Length');
    if (req.method.toUpperCase() === 'HEAD') {
      res.status(s3Error.status).end();
      return;
    }
    this.sendXml(
      res,
      s3Error.status,
      xmlDocument('Error', { Code: s3Error.code, Message: s3Error.message, Resource: resource, RequestId: requestId }, false)
    );
  }
}

