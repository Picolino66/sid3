/**
 * Sobe a API com um Google Drive falso (em memória) para testar a interface S3 com clientes reais
 * (rclone, como o Dokploy usa). Não toca em nenhum Google Drive.
 *
 * Uso: DATABASE_URL=postgresql://... npx ts-node --transpile-only scripts/s3-rclone-smoke.ts
 * Imprime ACCESS_KEY/SECRET e fica ouvindo em PORT (padrão 3999).
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { randomBytes, randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { Readable } from 'stream';
import { AppModule } from '../src/modules/app.module';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { S3GatewayService } from '../src/modules/s3/s3-gateway.service';
import { S3_BASE_PATH } from '../src/modules/s3/s3.config';
import { GoogleDriveStorageProvider } from '../src/modules/storage-providers/google-drive-storage.provider';
import { ApiKeySecretService } from '../src/modules/api-keys/api-key-secret.service';
import { TokenEncryptionService } from '../src/common/security/token-encryption.service';

process.env.TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
process.env.JWT_SECRET ??= randomBytes(16).toString('hex');

const files = new Map<string, { name: string; parent: string | null; data: Buffer; folder: boolean }>();

function installFakeDrive(drive: GoogleDriveStorageProvider): void {
  const fake = {
    async uploadObject(input: { fileName: string; createReadStream: () => Readable; parentFolderId?: string | null; contentType: string; sizeBytes: number }) {
      const chunks: Buffer[] = [];
      for await (const chunk of input.createReadStream()) chunks.push(Buffer.from(chunk as Buffer));
      const data = Buffer.concat(chunks);
      const delayMs = Number(process.env.FAKE_UPLOAD_DELAY_MS ?? 0);
      if (delayMs && data.length > 100 * 1024 * 1024) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (data.length !== input.sizeBytes) throw new Error(`size mismatch ${data.length} != ${input.sizeBytes}`);
      const id = randomUUID();
      files.set(id, { name: input.fileName, parent: input.parentFolderId ?? null, data, folder: false });
      return { providerFileId: id, fileName: input.fileName, contentType: input.contentType, sizeBytes: data.length };
    },
    async downloadDriveFile(_integration: unknown, file: { providerFileId: string; name: string; mimeType: string; sizeBytes: number | null }, options: { range?: string } = {}) {
      const stored = files.get(file.providerFileId);
      if (!stored) throw new Error('not found');
      const match = options.range?.match(/^bytes=(\d+)-(\d+)$/);
      if (match) {
        const start = Number(match[1]);
        const end = Math.min(Number(match[2]), stored.data.length - 1);
        return {
          stream: Readable.from([stored.data.subarray(start, end + 1)]),
          contentType: file.mimeType,
          fileName: file.name,
          sizeBytes: stored.data.length,
          partial: { contentRange: `bytes ${start}-${end}/${stored.data.length}`, contentLength: end - start + 1 }
        };
      }
      return { stream: Readable.from([stored.data]), contentType: file.mimeType, fileName: file.name, sizeBytes: stored.data.length };
    },
    async deleteObject(input: { providerFileId: string }) {
      files.delete(input.providerFileId);
    },
    async findFolderByName(name: string, _i: unknown, parent?: string) {
      for (const [id, f] of files) if (f.folder && f.name === name && f.parent === (parent ?? 'root')) return id;
      return null;
    },
    async createFolder(name: string, _i: unknown, parent?: string) {
      const id = randomUUID();
      files.set(id, { name, parent: parent ?? 'root', data: Buffer.alloc(0), folder: true });
      return id;
    },
    async convergeOnOldestFolder(_name: string, created: string) {
      return created;
    },
    async findOrCreateFolder(name: string, i: unknown, parent?: string) {
      return (await fake.findFolderByName(name, i, parent)) ?? fake.createFolder(name, i, parent);
    },
    async isFolderUsable(id: string) {
      return files.has(id);
    }
  };
  Object.assign(drive, fake);
}

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  const s3Gateway = app.get(S3GatewayService);
  app.use(S3_BASE_PATH, (request: Request, response: Response, next: NextFunction) => {
    s3Gateway.handle(request, response).catch(next);
  });
  // Caminho de cada arquivo no Drive falso (pastas incluídas), para conferir onde o upload foi parar.
  app.use('/__fake-drive', (_request: Request, response: Response) => {
    const pathOf = (id: string): string => {
      const file = files.get(id);
      return !file ? '' : file.parent && file.parent !== 'root' ? `${pathOf(file.parent)}/${file.name}` : file.name;
    };
    response.json([...files].filter(([, f]) => !f.folder).map(([id]) => pathOf(id)).sort());
  });
  app.setGlobalPrefix('api/v1');
  app.enableCors();
  installFakeDrive(app.get(GoogleDriveStorageProvider));

  const prisma = app.get(PrismaService);
  const encryption = app.get(TokenEncryptionService);
  const suffix = randomBytes(4).toString('hex');
  const user = await prisma.user.create({ data: { email: `s3-smoke-${suffix}@example.test`, passwordHash: 'x' } });
  const project = await prisma.project.create({ data: { ownerUserId: user.id, name: 'Servidor', slug: `servidor-${suffix}` } });
  const integration = await prisma.providerIntegration.create({
    data: { userId: user.id, provider: 'GOOGLE_DRIVE', encryptedAccessToken: encryption.encrypt('fake'), scopes: [] }
  });
  await prisma.bucket.create({ data: { projectId: project.id, name: 'dokploy', providerIntegrationId: integration.id } });

  const generated = new ApiKeySecretService().generate();
  await prisma.apiKey.create({
    data: {
      projectId: project.id,
      name: 'rclone',
      prefix: generated.prefix,
      secretHash: generated.secretHash,
      s3Enabled: true,
      encryptedSecret: encryption.encrypt(generated.secret)
    }
  });

  const port = Number(process.env.PORT ?? 3999);
  await app.listen(port);
  console.log(`READY port=${port}`);
  console.log(`ACCESS_KEY=${generated.prefix}`);
  console.log(`SECRET=${generated.secret}`);
}

void main();
