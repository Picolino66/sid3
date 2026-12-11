import { OperationStatus, OperationType, Provider, ProviderIntegrationStatus, Sid3RootFolderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectOverviewService } from './project-overview.service';
import { ProjectsService } from './projects.service';

describe(ProjectOverviewService.name, () => {
  const ownerUserId = 'user-1';
  const projectId = 'proj-1';
  const now = new Date('2026-07-01T12:00:00.000Z');

  let prisma: {
    projectConnection: { findMany: jest.Mock };
    bucket: { findMany: jest.Mock };
    storagePool: { count: jest.Mock };
    storageObject: { aggregate: jest.Mock; groupBy: jest.Mock };
    apiKey: { count: jest.Mock };
    operationLog: { count: jest.Mock; groupBy: jest.Mock; findMany: jest.Mock };
    shareLink: { count: jest.Mock };
    providerIntegration: { findMany: jest.Mock };
  };
  let projectsService: { findOwnedProject: jest.Mock };
  let service: ProjectOverviewService;

  beforeEach(() => {
    prisma = {
      projectConnection: { findMany: jest.fn().mockResolvedValue([]) },
      bucket: { findMany: jest.fn().mockResolvedValue([]) },
      storagePool: { count: jest.fn().mockResolvedValue(0) },
      storageObject: {
        aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { sizeBytes: null } }),
        groupBy: jest.fn().mockResolvedValue([])
      },
      apiKey: { count: jest.fn().mockResolvedValue(0) },
      operationLog: {
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([])
      },
      shareLink: { count: jest.fn().mockResolvedValue(0) },
      providerIntegration: { findMany: jest.fn().mockResolvedValue([]) }
    };
    projectsService = {
      findOwnedProject: jest.fn().mockResolvedValue({ id: projectId, name: 'Horizon' })
    };
    service = new ProjectOverviewService(
      prisma as unknown as PrismaService,
      projectsService as unknown as ProjectsService
    );
  });

  it('returns clean empty overview and skips shareLink query when project has no linked connections', async () => {
    const res = await service.getOverview(ownerUserId, projectId);

    expect(res).toMatchObject({
      projectId,
      projectName: 'Horizon',
      totals: {
        objectCount: 0,
        totalBytes: 0,
        bucketCount: 0,
        connectionCount: 0,
        poolCount: 0,
        shareLinkCount: 0,
        activeApiKeyCount: 0,
        failedUploads24h: 0,
        uploads24h: 0
      },
      setup: { hasConnection: false, hasBucket: false, hasApiKey: false, hasObject: false },
      alerts: [],
      operations24h: { uploads: 0, downloads: 0, deletes: 0, lists: 0, failures: 0 },
      recentBuckets: [],
      recentLogs: []
    });
    expect(prisma.shareLink.count).not.toHaveBeenCalled();
  });

  it('aggregates healthy telemetry, recent buckets, and recent logs across actors', async () => {
    prisma.projectConnection.findMany.mockResolvedValue([
      {
        providerIntegration: {
          id: 'conn-1',
          displayName: 'Drive A',
          status: ProviderIntegrationStatus.CONNECTED,
          lastError: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
        }
      }
    ]);
    prisma.bucket.findMany.mockResolvedValue([
      {
        id: 'b-pool',
        name: 'media',
        providerIntegrationId: null,
        storagePoolId: 'pool-1',
        updatedAt: now,
        providerIntegration: null,
        storagePool: { id: 'pool-1', name: 'Pool 1' }
      },
      {
        id: 'b-direct',
        name: 'docs',
        providerIntegrationId: 'conn-1',
        storagePoolId: null,
        updatedAt: now,
        providerIntegration: { id: 'conn-1', displayName: null, status: ProviderIntegrationStatus.CONNECTED },
        storagePool: null
      }
    ]);
    prisma.storageObject.aggregate.mockResolvedValue({ _count: { _all: 4 }, _sum: { sizeBytes: 4096n } });
    prisma.apiKey.count.mockResolvedValue(2);
    prisma.storagePool.count.mockResolvedValue(1);
    prisma.operationLog.count.mockResolvedValueOnce(0).mockResolvedValueOnce(5);
    prisma.storageObject.groupBy
      .mockResolvedValueOnce([{ resolvedIntegrationId: 'conn-1', _count: { _all: 4 } }])
      .mockResolvedValueOnce([{ bucketId: 'b-pool', _count: { _all: 4 }, _sum: { sizeBytes: 4096n } }]);
    prisma.operationLog.groupBy.mockResolvedValue([
      { operation: OperationType.UPLOAD, status: OperationStatus.SUCCESS, _count: { _all: 3 } },
      { operation: OperationType.DOWNLOAD, status: OperationStatus.SUCCESS, _count: { _all: 2 } },
      { operation: OperationType.DELETE, status: OperationStatus.SUCCESS, _count: { _all: 1 } },
      { operation: OperationType.LIST, status: OperationStatus.FAILED, _count: { _all: 1 } }
    ]);
    prisma.operationLog.findMany.mockResolvedValue([
      {
        id: 'log-1',
        projectId,
        userId: null,
        apiKeyId: 'key-1',
        bucketId: 'b-pool',
        objectId: 'obj-1',
        bucket: { name: 'media' },
        object: { key: 'a/b.png', fileName: 'b.png' },
        apiKey: { name: 'CI', prefix: 'sid3_ci' },
        operation: OperationType.UPLOAD,
        status: OperationStatus.SUCCESS,
        provider: Provider.GOOGLE_DRIVE,
        errorCode: null,
        requestId: 'req-1',
        createdAt: now
      },
      {
        id: 'log-2',
        projectId,
        userId: ownerUserId,
        apiKeyId: null,
        bucketId: null,
        objectId: null,
        bucket: null,
        object: null,
        apiKey: null,
        operation: OperationType.LIST,
        status: OperationStatus.SUCCESS,
        provider: null,
        errorCode: null,
        requestId: 'req-2',
        createdAt: now
      },
      {
        id: 'log-3',
        projectId,
        userId: null,
        apiKeyId: null,
        bucketId: null,
        objectId: null,
        bucket: null,
        object: null,
        apiKey: null,
        operation: OperationType.DOWNLOAD,
        status: OperationStatus.FAILED,
        provider: null,
        errorCode: 'NOT_FOUND',
        requestId: 'req-3',
        createdAt: now
      }
    ]);
    prisma.shareLink.count.mockResolvedValue(3);
    prisma.providerIntegration.findMany.mockResolvedValue([
      { id: 'conn-1', status: ProviderIntegrationStatus.CONNECTED, displayName: 'Drive A' }
    ]);

    const res = await service.getOverview(ownerUserId, projectId);

    expect(res.totals.poolCount).toBe(1);
    expect(res.totals.shareLinkCount).toBe(3);
    expect(res.operations24h).toEqual({ uploads: 3, downloads: 2, deletes: 1, lists: 1, failures: 1 });
    expect(res.recentBuckets?.[0]).toMatchObject({ name: 'media', destinationLabel: 'Pool: Pool 1', objectCount: 4, sizeBytes: 4096 });
    expect(res.recentBuckets?.[1]).toMatchObject({ name: 'docs', destinationLabel: 'Google Drive', objectCount: 0 });
    expect(res.recentLogs?.map((l) => l.actorType)).toEqual(['API_KEY', 'USER', 'SYSTEM']);
    expect(res.alerts).toEqual([]);
  });

  it('produces prioritized alerts for revoked, mismatched, pending, unlinked, and unreachable resources', async () => {
    prisma.projectConnection.findMany.mockResolvedValue([
      {
        providerIntegration: {
          id: 'c-revoked',
          displayName: null,
          status: ProviderIntegrationStatus.REVOKED,
          lastError: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.PENDING_CONFIRMATION
        }
      },
      {
        providerIntegration: {
          id: 'c-mismatch',
          displayName: 'Drive Mismatch',
          status: ProviderIntegrationStatus.ERROR,
          lastError: 'ACCOUNT_MISMATCH',
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
        }
      },
      {
        providerIntegration: {
          id: 'c-err',
          displayName: 'Drive Auth',
          status: ProviderIntegrationStatus.ERROR,
          lastError: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
        }
      }
    ]);
    prisma.bucket.findMany.mockResolvedValue([
      {
        id: 'b-unlinked',
        name: 'externo',
        providerIntegrationId: 'c-external',
        storagePoolId: null,
        updatedAt: now,
        providerIntegration: { id: 'c-external', displayName: null, status: ProviderIntegrationStatus.ERROR },
        storagePool: null
      }
    ]);
    prisma.operationLog.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    prisma.storageObject.groupBy
      .mockResolvedValueOnce([{ resolvedIntegrationId: 'c-revoked', _count: { _all: 3 } }])
      .mockResolvedValueOnce([]);
    prisma.providerIntegration.findMany.mockResolvedValue([
      { id: 'c-revoked', status: ProviderIntegrationStatus.REVOKED, displayName: null }
    ]);

    const res = await service.getOverview(ownerUserId, projectId);
    const codes = res.alerts.map((a) => a.code);

    expect(codes).toContain('CONNECTION_REVOKED');
    expect(codes).toContain('ACCOUNT_MISMATCH');
    expect(codes).toContain('CONNECTION_ERROR');
    expect(codes).toContain('SID3_FOLDER_PENDING');
    expect(codes).toContain('BUCKET_DESTINATION_INACTIVE');
    expect(codes).toContain('BUCKET_CONNECTION_NOT_LINKED');
    expect(codes).toContain('OBJECTS_UNREACHABLE');
    expect(codes).toContain('UPLOAD_FAILURES');
    expect(res.alerts[0]!.severity).toBe('critical');
  });
});
