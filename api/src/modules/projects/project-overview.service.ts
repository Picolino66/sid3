import { Injectable } from '@nestjs/common';
import { OperationStatus, OperationType, ProviderIntegrationStatus, Sid3RootFolderStatus, StorageObjectStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAlertDto, ProjectOverviewResponseDto } from './dto/project-overview-response.dto';
import { ProjectsService } from './projects.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Resumo do projeto para a tela Início: totais, checklist de configuração e problemas que pedem ação. */
@Injectable()
export class ProjectOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService
  ) {}

  async getOverview(ownerUserId: string, projectId: string): Promise<ProjectOverviewResponseDto> {
    const project = await this.projectsService.findOwnedProject(ownerUserId, projectId);
    const since = new Date(Date.now() - DAY_MS);
    const liveObjects = { projectId, deletedAt: null, status: { not: StorageObjectStatus.DELETED } };

    const [
      links,
      buckets,
      objectAggregate,
      activeApiKeyCount,
      failedUploads24h,
      uploads24h,
      objectsByConnection,
      poolCount,
      bucketObjectAgg,
      ops24hRows,
      recentLogRows
    ] = await Promise.all([
      this.prisma.projectConnection.findMany({
        where: { projectId },
        select: {
          providerIntegration: {
            select: { id: true, displayName: true, status: true, lastError: true, sid3RootFolderStatus: true }
          }
        }
      }),
      this.prisma.bucket.findMany({
        where: { projectId },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          name: true,
          providerIntegrationId: true,
          storagePoolId: true,
          updatedAt: true,
          providerIntegration: { select: { id: true, displayName: true, status: true } },
          storagePool: { select: { id: true, name: true } }
        }
      }),
      this.prisma.storageObject.aggregate({ where: liveObjects, _count: { _all: true }, _sum: { sizeBytes: true } }),
      this.prisma.apiKey.count({ where: { projectId, revokedAt: null } }),
      this.prisma.operationLog.count({
        where: { projectId, operation: OperationType.UPLOAD, status: OperationStatus.FAILED, createdAt: { gte: since } }
      }),
      this.prisma.operationLog.count({
        where: { projectId, operation: OperationType.UPLOAD, status: OperationStatus.SUCCESS, createdAt: { gte: since } }
      }),
      this.prisma.storageObject.groupBy({
        by: ['resolvedIntegrationId'],
        where: { ...liveObjects, status: StorageObjectStatus.AVAILABLE },
        _count: { _all: true }
      }),
      this.prisma.storagePool.count({ where: { projectId } }),
      this.prisma.storageObject.groupBy({
        by: ['bucketId'],
        where: liveObjects,
        _count: { _all: true },
        _sum: { sizeBytes: true }
      }),
      this.prisma.operationLog.groupBy({
        by: ['operation', 'status'],
        where: { projectId, createdAt: { gte: since } },
        _count: { _all: true }
      }),
      this.prisma.operationLog.findMany({
        where: { projectId },
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          projectId: true,
          userId: true,
          apiKeyId: true,
          bucketId: true,
          objectId: true,
          bucket: { select: { name: true } },
          object: { select: { key: true, fileName: true } },
          apiKey: { select: { name: true, prefix: true } },
          operation: true,
          status: true,
          provider: true,
          errorCode: true,
          requestId: true,
          createdAt: true
        }
      })
    ]);

    const linkedConnectionIds = links.map((link) => link.providerIntegration.id);
    const shareLinkCount = linkedConnectionIds.length
      ? await this.prisma.shareLink.count({
          where: {
            ownerUserId,
            providerIntegrationId: { in: linkedConnectionIds },
            revokedAt: null
          }
        })
      : 0;

    const linkedIds = new Set(links.map((link) => link.providerIntegration.id));
    const alerts: ProjectAlertDto[] = [];
    const alert = (entry: Omit<ProjectAlertDto, 'connectionId' | 'bucketId'> & Partial<ProjectAlertDto>) =>
      alerts.push({ connectionId: null, bucketId: null, ...entry });

    for (const { providerIntegration: connection } of links) {
      const name = connection.displayName ?? 'GOOGLE_DRIVE';
      if (connection.status === ProviderIntegrationStatus.REVOKED) {
        alert({ severity: 'critical', code: 'CONNECTION_REVOKED', connectionId: connection.id,
          message: `A conexão "${name}" está revogada. Reconecte-a em Conexões.` });
      } else if (connection.status === ProviderIntegrationStatus.ERROR) {
        alert({ severity: 'critical', code: connection.lastError ?? 'CONNECTION_ERROR', connectionId: connection.id,
          message: connection.lastError === 'ACCOUNT_MISMATCH'
            ? `A conexão "${name}" está com tokens de outra conta Google. Envios bloqueados; reconecte com a conta original.`
            : `O Google recusou a autorização da conexão "${name}". Reconecte-a em Conexões.` });
      }
      if (connection.sid3RootFolderStatus === Sid3RootFolderStatus.PENDING_CONFIRMATION) {
        alert({ severity: 'warning', code: 'SID3_FOLDER_PENDING', connectionId: connection.id,
          message: `A conexão "${name}" encontrou uma pasta "sid3" existente. Confirme em Conexões para liberar os envios.` });
      }
    }

    for (const bucket of buckets) {
      const connection = bucket.providerIntegration;
      if (!connection) continue;
      const name = connection.displayName ?? 'GOOGLE_DRIVE';
      if (connection.status !== ProviderIntegrationStatus.CONNECTED) {
        alert({ severity: 'critical', code: 'BUCKET_DESTINATION_INACTIVE', bucketId: bucket.id, connectionId: connection.id,
          message: `O bucket "${bucket.name}" não recebe arquivos: a conexão "${name}" não está ativa.` });
      }
      if (!linkedIds.has(connection.id)) {
        alert({ severity: 'warning', code: 'BUCKET_CONNECTION_NOT_LINKED', bucketId: bucket.id, connectionId: connection.id,
          message: `O bucket "${bucket.name}" usa a conexão "${name}", que não está adicionada a este projeto.` });
      }
    }

    const connectionStatus = await this.connectionStatuses(objectsByConnection.map((row) => row.resolvedIntegrationId));
    for (const row of objectsByConnection) {
      const status = row.resolvedIntegrationId ? connectionStatus.get(row.resolvedIntegrationId) : undefined;
      if (status && status.status !== ProviderIntegrationStatus.CONNECTED) {
        alert({ severity: 'critical', code: 'OBJECTS_UNREACHABLE', connectionId: row.resolvedIntegrationId,
          message: `${row._count._all} arquivo(s) estão guardados na conexão "${status.displayName ?? 'GOOGLE_DRIVE'}", que não está ativa. Reconecte-a para voltar a acessá-los.` });
      }
    }

    if (failedUploads24h > 0) {
      alert({ severity: 'warning', code: 'UPLOAD_FAILURES',
        message: `${failedUploads24h} envio(s) falharam nas últimas 24h. Veja os detalhes em Logs.` });
    }

    const bucketAggMap = new Map(
      bucketObjectAgg.map((row) => [
        row.bucketId,
        { count: row._count._all, bytes: Number(row._sum.sizeBytes ?? 0n) }
      ])
    );

    const operations24h = { uploads: 0, downloads: 0, deletes: 0, lists: 0, failures: 0 };
    for (const row of ops24hRows) {
      if (row.status === OperationStatus.FAILED) {
        operations24h.failures += row._count._all;
      }
      if (row.operation === OperationType.UPLOAD) operations24h.uploads += row._count._all;
      else if (row.operation === OperationType.DOWNLOAD) operations24h.downloads += row._count._all;
      else if (row.operation === OperationType.DELETE) operations24h.deletes += row._count._all;
      else if (row.operation === OperationType.LIST) operations24h.lists += row._count._all;
    }

    const recentBuckets = buckets.slice(0, 4).map((bucket) => {
      const stats = bucketAggMap.get(bucket.id);
      return {
        id: bucket.id,
        name: bucket.name,
        objectCount: stats?.count ?? 0,
        sizeBytes: stats?.bytes ?? 0,
        destinationLabel: bucket.storagePool
          ? `Pool: ${bucket.storagePool.name}`
          : bucket.providerIntegration?.displayName ?? 'Google Drive',
        updatedAt: bucket.updatedAt.toISOString()
      };
    });

    const recentLogs = recentLogRows.map((log) => ({
      id: log.id,
      projectId: log.projectId,
      apiKeyId: log.apiKeyId,
      bucketId: log.bucketId,
      objectId: log.objectId,
      bucketName: log.bucket?.name ?? null,
      objectKey: log.object?.key ?? null,
      objectFileName: log.object?.fileName ?? null,
      apiKeyName: log.apiKey?.name ?? null,
      apiKeyPrefix: log.apiKey?.prefix ?? null,
      actorType: (log.apiKeyId ? 'API_KEY' : log.userId ? 'USER' : 'SYSTEM') as 'API_KEY' | 'USER' | 'SYSTEM',
      operation: log.operation,
      status: log.status,
      provider: log.provider,
      errorCode: log.errorCode,
      requestId: log.requestId,
      createdAt: log.createdAt.toISOString()
    }));

    const objectCount = objectAggregate._count._all;
    return {
      projectId: project.id,
      projectName: project.name,
      totals: {
        objectCount,
        totalBytes: Number(objectAggregate._sum.sizeBytes ?? 0n),
        bucketCount: buckets.length,
        connectionCount: links.length,
        poolCount,
        shareLinkCount,
        activeApiKeyCount,
        failedUploads24h,
        uploads24h
      },
      setup: {
        hasConnection: links.length > 0,
        hasBucket: buckets.length > 0,
        hasApiKey: activeApiKeyCount > 0,
        hasObject: objectCount > 0
      },
      alerts: alerts.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
      operations24h,
      recentBuckets,
      recentLogs
    };
  }

  private async connectionStatuses(ids: (string | null)[]) {
    const connectionIds = ids.filter((id): id is string => Boolean(id));
    const rows = connectionIds.length
      ? await this.prisma.providerIntegration.findMany({
          where: { id: { in: connectionIds } },
          select: { id: true, status: true, displayName: true }
        })
      : [];
    return new Map(rows.map((row) => [row.id, row]));
  }
}

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const;
