import { BadRequestException, Injectable } from '@nestjs/common';
import { StorageObjectStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UniversalSearchResponseDto } from './dto/universal-search-response.dto';

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(
    userId: string,
    rawQuery: string,
    projectId?: string,
    rawLimit?: string
  ): Promise<UniversalSearchResponseDto> {
    const query = rawQuery.trim();
    const limit = this.parseLimit(rawLimit);

    if (!query) {
      return {
        query: '',
        projects: [],
        connections: [],
        buckets: [],
        pools: [],
        objects: [],
        driveFiles: [],
        apiKeys: [],
        shareLinks: []
      };
    }

    const now = new Date();

    const [projects, connections, buckets, pools, objects, driveFiles, apiKeys, shareLinks] =
      await Promise.all([
        this.prisma.project.findMany({
          where: {
            ownerUserId: userId,
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { slug: { contains: query, mode: 'insensitive' } }
            ]
          },
          orderBy: { updatedAt: 'desc' },
          take: limit,
          select: { id: true, name: true, slug: true }
        }),
        this.prisma.providerIntegration.findMany({
          where: {
            userId,
            OR: [
              { displayName: { contains: query, mode: 'insensitive' } },
              { providerAccountEmail: { contains: query, mode: 'insensitive' } }
            ]
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: { id: true, displayName: true, providerAccountEmail: true, status: true }
        }),
        this.prisma.bucket.findMany({
          where: {
            project: { ownerUserId: userId },
            ...(projectId ? { projectId } : {}),
            name: { contains: query, mode: 'insensitive' }
          },
          orderBy: { updatedAt: 'desc' },
          take: limit,
          select: {
            id: true,
            projectId: true,
            name: true,
            project: { select: { name: true } },
            _count: {
              select: {
                storageObjects: {
                  where: { deletedAt: null, status: { not: StorageObjectStatus.DELETED } }
                }
              }
            }
          }
        }),
        this.prisma.storagePool.findMany({
          where: {
            project: { ownerUserId: userId },
            ...(projectId ? { projectId } : {}),
            name: { contains: query, mode: 'insensitive' }
          },
          orderBy: { updatedAt: 'desc' },
          take: limit,
          select: {
            id: true,
            projectId: true,
            name: true,
            strategy: true,
            project: { select: { name: true } },
            _count: { select: { members: true } }
          }
        }),
        this.prisma.storageObject.findMany({
          where: {
            ownerUserId: userId,
            deletedAt: null,
            status: { not: StorageObjectStatus.DELETED },
            ...(projectId ? { projectId } : {}),
            OR: [
              { key: { contains: query, mode: 'insensitive' } },
              { fileName: { contains: query, mode: 'insensitive' } }
            ]
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: {
            id: true,
            projectId: true,
            bucketId: true,
            key: true,
            fileName: true,
            contentType: true,
            sizeBytes: true,
            status: true,
            bucket: { select: { name: true } }
          }
        }),
        this.prisma.driveIndexEntry.findMany({
          where: {
            providerIntegration: { userId },
            name: { contains: query, mode: 'insensitive' }
          },
          orderBy: { indexedAt: 'desc' },
          take: limit,
          select: {
            providerFileId: true,
            providerIntegrationId: true,
            name: true,
            mimeType: true,
            isFolder: true,
            parentFileId: true,
            providerIntegration: { select: { displayName: true, providerAccountEmail: true } }
          }
        }),
        this.prisma.apiKey.findMany({
          where: {
            project: { ownerUserId: userId },
            ...(projectId ? { projectId } : {}),
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { prefix: { contains: query, mode: 'insensitive' } }
            ]
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: {
            id: true,
            projectId: true,
            name: true,
            prefix: true,
            revokedAt: true,
            project: { select: { name: true } }
          }
        }),
        this.prisma.shareLink.findMany({
          where: {
            ownerUserId: userId,
            name: { contains: query, mode: 'insensitive' }
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
          select: {
            id: true,
            name: true,
            accessCount: true,
            revokedAt: true,
            expiresAt: true
          }
        })
      ]);

    return {
      query,
      projects,
      connections,
      buckets: buckets.map((bucket) => ({
        id: bucket.id,
        projectId: bucket.projectId,
        projectName: bucket.project.name,
        name: bucket.name,
        objectCount: bucket._count.storageObjects
      })),
      pools: pools.map((pool) => ({
        id: pool.id,
        projectId: pool.projectId,
        projectName: pool.project.name,
        name: pool.name,
        strategy: pool.strategy,
        memberCount: pool._count.members
      })),
      objects: objects.map((obj) => ({
        id: obj.id,
        projectId: obj.projectId,
        bucketId: obj.bucketId,
        bucketName: obj.bucket.name,
        key: obj.key,
        fileName: obj.fileName,
        contentType: obj.contentType,
        sizeBytes: Number(obj.sizeBytes),
        status: obj.status
      })),
      driveFiles: driveFiles.map((entry) => ({
        providerFileId: entry.providerFileId,
        connectionId: entry.providerIntegrationId,
        connectionName:
          entry.providerIntegration.displayName ?? entry.providerIntegration.providerAccountEmail ?? 'Google Drive',
        name: entry.name,
        mimeType: entry.mimeType,
        isFolder: entry.isFolder,
        parentFileId: entry.parentFileId
      })),
      apiKeys: apiKeys.map((key) => ({
        id: key.id,
        projectId: key.projectId,
        projectName: key.project.name,
        name: key.name,
        prefix: key.prefix,
        isRevoked: Boolean(key.revokedAt)
      })),
      shareLinks: shareLinks.map((link) => ({
        id: link.id,
        name: link.name,
        accessCount: link.accessCount,
        isActive: !link.revokedAt && (!link.expiresAt || link.expiresAt > now)
      }))
    };
  }

  private parseLimit(rawLimit?: string): number {
    if (!rawLimit) {
      return 5;
    }
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
      throw new BadRequestException('O limite de busca deve ser entre 1 e 10 por grupo');
    }
    return parsed;
  }
}
