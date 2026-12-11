import { BadRequestException } from '@nestjs/common';
import { PoolRoutingStrategy, ProviderIntegrationStatus, StorageObjectStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SearchService } from './search.service';

describe(SearchService.name, () => {
  const userId = 'user-1';
  let prisma: {
    project: { findMany: jest.Mock };
    providerIntegration: { findMany: jest.Mock };
    bucket: { findMany: jest.Mock };
    storagePool: { findMany: jest.Mock };
    storageObject: { findMany: jest.Mock };
    driveIndexEntry: { findMany: jest.Mock };
    apiKey: { findMany: jest.Mock };
    shareLink: { findMany: jest.Mock };
  };
  let service: SearchService;

  beforeEach(() => {
    prisma = {
      project: { findMany: jest.fn().mockResolvedValue([]) },
      providerIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      bucket: { findMany: jest.fn().mockResolvedValue([]) },
      storagePool: { findMany: jest.fn().mockResolvedValue([]) },
      storageObject: { findMany: jest.fn().mockResolvedValue([]) },
      driveIndexEntry: { findMany: jest.fn().mockResolvedValue([]) },
      apiKey: { findMany: jest.fn().mockResolvedValue([]) },
      shareLink: { findMany: jest.fn().mockResolvedValue([]) }
    };
    service = new SearchService(prisma as unknown as PrismaService);
  });

  it('returns empty groups when query is blank without querying delegates', async () => {
    const res = await service.search(userId, '   ');

    expect(res.query).toBe('');
    expect(res.projects).toEqual([]);
    expect(prisma.project.findMany).not.toHaveBeenCalled();
  });

  it('searches across all user-scoped resources without leaking secrets', async () => {
    prisma.project.findMany.mockResolvedValue([{ id: 'p1', name: 'Fotos', slug: 'fotos' }]);
    prisma.providerIntegration.findMany.mockResolvedValue([
      { id: 'c1', displayName: 'Drive Fotos', providerAccountEmail: 'f@example.com', status: ProviderIntegrationStatus.CONNECTED }
    ]);
    prisma.bucket.findMany.mockResolvedValue([
      { id: 'b1', projectId: 'p1', name: 'fotos-2026', project: { name: 'Fotos' }, _count: { storageObjects: 12 } }
    ]);
    prisma.storagePool.findMany.mockResolvedValue([
      { id: 'pool1', projectId: 'p1', name: 'pool-fotos', strategy: PoolRoutingStrategy.ROUND_ROBIN, project: { name: 'Fotos' }, _count: { members: 2 } }
    ]);
    prisma.storageObject.findMany.mockResolvedValue([
      {
        id: 'obj1',
        projectId: 'p1',
        bucketId: 'b1',
        key: 'fotos/sol.png',
        fileName: 'sol.png',
        contentType: 'image/png',
        sizeBytes: 2048n,
        status: StorageObjectStatus.AVAILABLE,
        bucket: { name: 'fotos-2026' }
      }
    ]);
    prisma.driveIndexEntry.findMany.mockResolvedValue([
      {
        providerFileId: 'df1',
        providerIntegrationId: 'c1',
        name: 'fotos.zip',
        mimeType: 'application/zip',
        isFolder: false,
        parentFileId: null,
        providerIntegration: { displayName: null, providerAccountEmail: 'f@example.com' }
      },
      {
        providerFileId: 'df2',
        providerIntegrationId: 'c2',
        name: 'fotos-2.zip',
        mimeType: 'application/zip',
        isFolder: true,
        parentFileId: 'root',
        providerIntegration: { displayName: null, providerAccountEmail: null }
      }
    ]);
    prisma.apiKey.findMany.mockResolvedValue([
      { id: 'k1', projectId: 'p1', name: 'Fotos Bot', prefix: 'sid3_fot', revokedAt: null, project: { name: 'Fotos' } }
    ]);
    prisma.shareLink.findMany.mockResolvedValue([
      { id: 's1', name: 'Álbum Fotos', accessCount: 4, revokedAt: null, expiresAt: null },
      { id: 's2', name: 'Expirado', accessCount: 1, revokedAt: null, expiresAt: new Date('2020-01-01T00:00:00Z') },
      { id: 's3', name: 'Revogado', accessCount: 2, revokedAt: new Date(), expiresAt: null }
    ]);

    const res = await service.search(userId, 'fotos', 'p1', '4');

    expect(res.projects).toHaveLength(1);
    expect(res.buckets[0]).toMatchObject({ name: 'fotos-2026', objectCount: 12 });
    expect(res.objects[0]).toMatchObject({ sizeBytes: 2048, bucketName: 'fotos-2026' });
    expect(res.driveFiles[0]!.connectionName).toBe('f@example.com');
    expect(res.driveFiles[1]!.connectionName).toBe('Google Drive');
    expect(res.apiKeys[0]).toMatchObject({ prefix: 'sid3_fot', isRevoked: false });
    expect((res.apiKeys[0] as unknown as Record<string, unknown>)['secretHash']).toBeUndefined();
    expect(res.shareLinks.map((s) => s.isActive)).toEqual([true, false, false]);
  });

  it('supports search without projectId or limit (defaults to 5)', async () => {
    const res = await service.search(userId, 'backup');
    expect(res.query).toBe('backup');
    expect(prisma.bucket.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5 }));
  });

  it('rejects out-of-range or non-integer search limits', async () => {
    await expect(service.search(userId, 'abc', undefined, '0')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.search(userId, 'abc', undefined, '99')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.search(userId, 'abc', undefined, 'xyz')).rejects.toBeInstanceOf(BadRequestException);
  });
});
