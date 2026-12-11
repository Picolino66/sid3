import { NotFoundException } from '@nestjs/common';
import {
  DriveIndexStatus,
  PoolRoutingStrategy,
  Provider,
  ProviderIntegrationStatus,
  Sid3RootFolderStatus
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StatsService } from '../stats/stats.service';
import { ProjectTopologyService } from './project-topology.service';

describe(ProjectTopologyService.name, () => {
  const ownerUserId = 'user-1';
  const projectId = 'proj-1';
  const createdAt = new Date('2026-06-01T12:00:00.000Z');
  const laterDate = new Date('2026-06-05T12:00:00.000Z');

  let prisma: {
    project: { findFirst: jest.Mock };
    projectConnection: { findMany: jest.Mock };
    storagePool: { findMany: jest.Mock };
    bucket: { findMany: jest.Mock };
    storageObject: { groupBy: jest.Mock };
    apiKey: { findMany: jest.Mock };
    operationLog: { count: jest.Mock };
  };
  let statsService: { getQuotaSnapshot: jest.Mock };
  let service: ProjectTopologyService;

  beforeEach(() => {
    prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({
          id: projectId,
          name: 'Workspace Alpha',
          slug: 'workspace-alpha',
          createdAt
        })
      },
      projectConnection: {
        findMany: jest.fn().mockResolvedValue([
          {
            providerIntegration: {
              id: 'conn-1',
              provider: Provider.GOOGLE_DRIVE,
              displayName: 'Drive Principal',
              providerAccountEmail: 'a@example.com',
              status: ProviderIntegrationStatus.CONNECTED,
              sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED,
              lastError: null,
              scopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive.readonly'],
              driveIndexStatus: DriveIndexStatus.READY,
              driveIndexItemCount: 120,
              encryptedAccessToken: 'enc',
              encryptedRefreshToken: 'ref',
              tokenExpiresAt: null
            }
          },
          {
            providerIntegration: {
              id: 'conn-2',
              provider: Provider.GOOGLE_DRIVE,
              displayName: 'Drive Backup',
              providerAccountEmail: 'b@example.com',
              status: ProviderIntegrationStatus.REVOKED,
              sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED,
              lastError: null,
              scopes: ['https://www.googleapis.com/auth/drive.file'],
              driveIndexStatus: DriveIndexStatus.NEVER_INDEXED,
              driveIndexItemCount: 0,
              encryptedAccessToken: 'enc',
              encryptedRefreshToken: null,
              tokenExpiresAt: null
            }
          }
        ])
      },
      storagePool: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'pool-1',
            name: 'Pool Misto',
            strategy: PoolRoutingStrategy.WEIGHTED,
            members: [
              {
                id: 'mem-1',
                providerIntegrationId: 'conn-1',
                weight: 3,
                roundRobinIndex: 0,
                providerIntegration: {
                  id: 'conn-1',
                  displayName: 'Drive Principal',
                  providerAccountEmail: 'a@example.com',
                  status: ProviderIntegrationStatus.CONNECTED,
                  sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
                }
              },
              {
                id: 'mem-2',
                providerIntegrationId: 'conn-2',
                weight: 1,
                roundRobinIndex: 1,
                providerIntegration: {
                  id: 'conn-2',
                  displayName: 'Drive Backup',
                  providerAccountEmail: 'b@example.com',
                  status: ProviderIntegrationStatus.REVOKED,
                  sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED
                }
              }
            ]
          }
        ])
      },
      bucket: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'bucket-1',
            name: 'media',
            providerIntegrationId: null,
            storagePoolId: 'pool-1',
            createdAt,
            providerIntegration: null,
            storagePool: { id: 'pool-1', name: 'Pool Misto' }
          },
          {
            id: 'bucket-2',
            name: 'direct',
            providerIntegrationId: 'conn-1',
            storagePoolId: null,
            createdAt,
            providerIntegration: {
              id: 'conn-1',
              displayName: 'Drive Principal',
              status: ProviderIntegrationStatus.CONNECTED,
              sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
            },
            storagePool: null
          }
        ])
      },
      storageObject: {
        groupBy: jest
          .fn()
          .mockResolvedValueOnce([{ resolvedIntegrationId: 'conn-1', _sum: { sizeBytes: 1024n }, _count: { _all: 2 } }])
          .mockResolvedValueOnce([
            { bucketId: 'bucket-1', _sum: { sizeBytes: 512n }, _count: { _all: 1 } },
            { bucketId: 'bucket-2', _sum: { sizeBytes: 512n }, _count: { _all: 1 } }
          ])
      },
      apiKey: {
        findMany: jest.fn().mockResolvedValue([{ lastUsedAt: createdAt }])
      },
      operationLog: {
        count: jest.fn().mockResolvedValueOnce(10).mockResolvedValueOnce(1)
      }
    };
    statsService = {
      getQuotaSnapshot: jest.fn().mockResolvedValue({
        limitBytes: '16106127360',
        usageBytes: '4096',
        usageInDriveBytes: '2048'
      })
    };
    service = new ProjectTopologyService(prisma as unknown as PrismaService, statsService as unknown as StatsService);
  });

  it('builds project topology with connections, pools, buckets, quotas, and edges', async () => {
    const result = await service.getTopology(ownerUserId, projectId);

    expect(result.project.slug).toBe('workspace-alpha');
    expect(result.connections).toHaveLength(2);
    expect(result.connections[0]).toMatchObject({
      connectionId: 'conn-1',
      projectStoredBytes: '1024',
      projectObjectCount: 2,
      dependentBucketCount: 1,
      dependentPoolCount: 1,
      driveQuotaLimitBytes: '16106127360',
      canBrowseDrive: true
    });
    expect(result.connections[1]!.driveQuotaLimitBytes).toBeNull();
    expect(result.pools[0]!.members[0]).toMatchObject({ estimatedSharePercent: 100, isNextTarget: true });
    expect(result.pools[0]!.members[1]).toMatchObject({ estimatedSharePercent: 0, isNextTarget: false });
    expect(result.buckets[0]).toMatchObject({ name: 'media', health: 'WARNING', destinationKind: 'POOL' });
    expect(result.buckets[1]).toMatchObject({ name: 'direct', health: 'HEALTHY', destinationKind: 'CONNECTION' });
    expect(result.edges.length).toBe(6);
  });

  it('handles ROUND_ROBIN, FILL_FIRST, empty/blocked pools, bucket health states, and quota fallback', async () => {
    statsService.getQuotaSnapshot.mockRejectedValue(new Error('quota fail'));
    prisma.projectConnection.findMany.mockResolvedValue([
      {
        providerIntegration: {
          id: 'conn-1',
          provider: Provider.GOOGLE_DRIVE,
          displayName: null,
          providerAccountEmail: null,
          status: ProviderIntegrationStatus.CONNECTED,
          sid3RootFolderStatus: Sid3RootFolderStatus.PENDING_CONFIRMATION,
          lastError: null,
          scopes: [],
          driveIndexStatus: DriveIndexStatus.READY,
          driveIndexItemCount: 0,
          encryptedAccessToken: 'enc',
          encryptedRefreshToken: null,
          tokenExpiresAt: null
        }
      },
      {
        providerIntegration: {
          id: 'conn-2',
          provider: Provider.GOOGLE_DRIVE,
          displayName: 'Drive 2',
          providerAccountEmail: 'c2@example.com',
          status: ProviderIntegrationStatus.CONNECTED,
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED,
          lastError: null,
          scopes: [],
          driveIndexStatus: DriveIndexStatus.READY,
          driveIndexItemCount: 0,
          encryptedAccessToken: 'enc',
          encryptedRefreshToken: null,
          tokenExpiresAt: null
        }
      }
    ]);
    prisma.storagePool.findMany.mockResolvedValue([
      {
        id: 'p-rr',
        name: 'RR',
        strategy: PoolRoutingStrategy.ROUND_ROBIN,
        members: [
          {
            id: 'm1',
            providerIntegrationId: 'conn-1',
            weight: 1,
            roundRobinIndex: 2,
            providerIntegration: { id: 'conn-1', displayName: 'D1', providerAccountEmail: null, status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED }
          },
          {
            id: 'm2',
            providerIntegrationId: 'conn-2',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: { id: 'conn-2', displayName: 'D2', providerAccountEmail: null, status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED }
          }
        ]
      },
      {
        id: 'p-ff',
        name: 'FF',
        strategy: PoolRoutingStrategy.FILL_FIRST,
        members: [
          {
            id: 'm3',
            providerIntegrationId: 'conn-1',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: { id: 'conn-1', displayName: 'D1', providerAccountEmail: null, status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED }
          },
          {
            id: 'm4',
            providerIntegrationId: 'conn-2',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: { id: 'conn-2', displayName: 'D2', providerAccountEmail: null, status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED }
          }
        ]
      },
      { id: 'p-empty', name: 'Empty', strategy: PoolRoutingStrategy.ROUND_ROBIN, members: [] },
      {
        id: 'p-inactive',
        name: 'Inactive',
        strategy: PoolRoutingStrategy.ROUND_ROBIN,
        members: [
          {
            id: 'm5',
            providerIntegrationId: 'conn-x',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: { id: 'conn-x', displayName: 'DX', providerAccountEmail: null, status: ProviderIntegrationStatus.REVOKED, sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED }
          }
        ]
      }
    ]);
    prisma.bucket.findMany.mockResolvedValue([
      { id: 'b-rr', name: 'b-rr', providerIntegrationId: null, storagePoolId: 'p-rr', createdAt, providerIntegration: null, storagePool: { id: 'p-rr', name: 'RR' } },
      { id: 'b-empty', name: 'b-empty', providerIntegrationId: null, storagePoolId: 'p-empty', createdAt, providerIntegration: null, storagePool: { id: 'p-empty', name: 'Empty' } },
      { id: 'b-inact', name: 'b-inact', providerIntegrationId: null, storagePoolId: 'p-inactive', createdAt, providerIntegration: null, storagePool: { id: 'p-inactive', name: 'Inactive' } },
      { id: 'b-none', name: 'b-none', providerIntegrationId: null, storagePoolId: null, createdAt, providerIntegration: null, storagePool: null },
      {
        id: 'b-blk-conn',
        name: 'b-blk-conn',
        providerIntegrationId: 'conn-rev',
        storagePoolId: null,
        createdAt,
        providerIntegration: { id: 'conn-rev', displayName: null, status: ProviderIntegrationStatus.ERROR, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED },
        storagePool: null
      },
      {
        id: 'b-pend',
        name: 'b-pend',
        providerIntegrationId: 'conn-1',
        storagePoolId: null,
        createdAt,
        providerIntegration: { id: 'conn-1', displayName: 'D1', status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.PENDING_CONFIRMATION },
        storagePool: null
      },
      {
        id: 'b-unlinked',
        name: 'b-unlinked',
        providerIntegrationId: 'conn-ext',
        storagePoolId: null,
        createdAt,
        providerIntegration: { id: 'conn-ext', displayName: 'Ext', status: ProviderIntegrationStatus.CONNECTED, sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED },
        storagePool: null
      }
    ]);
    prisma.storageObject.groupBy = jest
      .fn()
      .mockResolvedValueOnce([
        { resolvedIntegrationId: 'conn-1', _sum: { sizeBytes: 500n }, _count: { _all: 1 } },
        { resolvedIntegrationId: 'conn-2', _sum: { sizeBytes: 100n }, _count: { _all: 1 } }
      ])
      .mockResolvedValueOnce([]);
    prisma.apiKey.findMany.mockResolvedValue([{ lastUsedAt: createdAt }, { lastUsedAt: laterDate }]);
    prisma.operationLog.count = jest.fn().mockResolvedValueOnce(5).mockResolvedValueOnce(0);

    const result = await service.getTopology(ownerUserId, projectId);

    expect(result.connections[0]!.driveQuotaLimitBytes).toBeNull();
    expect(result.pools.find((p) => p.id === 'p-rr')!.members.find((m) => m.id === 'm2')!.isNextTarget).toBe(true);
    expect(result.pools.find((p) => p.id === 'p-ff')!.members.find((m) => m.id === 'm4')!.isNextTarget).toBe(true);
    expect(result.buckets.find((b) => b.id === 'b-rr')!.health).toBe('HEALTHY');
    expect(result.buckets.find((b) => b.id === 'b-empty')!.health).toBe('BLOCKED');
    expect(result.buckets.find((b) => b.id === 'b-inact')!.health).toBe('BLOCKED');
    expect(result.buckets.find((b) => b.id === 'b-none')!.health).toBe('BLOCKED');
    expect(result.buckets.find((b) => b.id === 'b-blk-conn')!.health).toBe('BLOCKED');
    expect(result.buckets.find((b) => b.id === 'b-pend')!.health).toBe('WARNING');
    expect(result.buckets.find((b) => b.id === 'b-unlinked')!.health).toBe('WARNING');
    expect(result.apiAccess.lastApiKeyUsedAt).toBe(laterDate.toISOString());
  });

  it('throws NotFoundException when project is not owned by user', async () => {
    prisma.project.findFirst.mockResolvedValue(null);
    await expect(service.getTopology(ownerUserId, projectId)).rejects.toBeInstanceOf(NotFoundException);
  });
});
