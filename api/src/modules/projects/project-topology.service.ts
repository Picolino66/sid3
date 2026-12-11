import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  OperationStatus,
  PoolRoutingStrategy,
  ProviderIntegrationStatus,
  Sid3RootFolderStatus,
  StorageObjectStatus
} from '@prisma/client';
import { hasDriveFullReadScope } from '../drive-index/drive-index-scopes';
import { PrismaService } from '../prisma/prisma.service';
import { StatsService } from '../stats/stats.service';
import {
  ProjectTopologyResponseDto,
  TopologyBucketDto,
  TopologyConnectionDto,
  TopologyEdgeDto,
  TopologyPoolDto,
  TopologyPoolMemberDto
} from './dto/project-topology-response.dto';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ProjectTopologyService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly statsService?: StatsService
  ) {}

  async getTopology(ownerUserId: string, projectId: string): Promise<ProjectTopologyResponseDto> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerUserId },
      select: { id: true, name: true, slug: true, createdAt: true }
    });

    if (!project) {
      throw new NotFoundException('Projeto não encontrado');
    }

    const since = new Date(Date.now() - DAY_MS);
    const liveWhere = {
      projectId,
      deletedAt: null,
      status: { notIn: [StorageObjectStatus.DELETED, StorageObjectStatus.FAILED] }
    };

    const [
      links,
      pools,
      buckets,
      byConnectionRaw,
      byBucketRaw,
      activeKeys,
      totalOperations24h,
      failedOperations24h
    ] = await Promise.all([
      this.prisma.projectConnection.findMany({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
        select: {
          providerIntegration: {
            select: {
              id: true,
              provider: true,
              displayName: true,
              providerAccountEmail: true,
              status: true,
              sid3RootFolderStatus: true,
              lastError: true,
              scopes: true,
              driveIndexStatus: true,
              driveIndexItemCount: true,
              encryptedAccessToken: true,
              encryptedRefreshToken: true,
              tokenExpiresAt: true
            }
          }
        }
      }),
      this.prisma.storagePool.findMany({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          strategy: true,
          members: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              providerIntegrationId: true,
              weight: true,
              roundRobinIndex: true,
              providerIntegration: {
                select: {
                  id: true,
                  displayName: true,
                  providerAccountEmail: true,
                  status: true,
                  sid3RootFolderStatus: true
                }
              }
            }
          }
        }
      }),
      this.prisma.bucket.findMany({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          providerIntegrationId: true,
          storagePoolId: true,
          createdAt: true,
          providerIntegration: {
            select: { id: true, displayName: true, status: true, sid3RootFolderStatus: true }
          },
          storagePool: {
            select: { id: true, name: true }
          }
        }
      }),
      this.prisma.storageObject.groupBy({
        by: ['resolvedIntegrationId'],
        where: { ...liveWhere, resolvedIntegrationId: { not: null } },
        _sum: { sizeBytes: true },
        _count: { _all: true }
      }),
      this.prisma.storageObject.groupBy({
        by: ['bucketId'],
        where: liveWhere,
        _sum: { sizeBytes: true },
        _count: { _all: true }
      }),
      this.prisma.apiKey.findMany({
        where: { projectId, revokedAt: null },
        select: { lastUsedAt: true }
      }),
      this.prisma.operationLog.count({ where: { projectId, createdAt: { gte: since } } }),
      this.prisma.operationLog.count({
        where: { projectId, status: OperationStatus.FAILED, createdAt: { gte: since } }
      })
    ]);

    const connectionStats = new Map<string, { bytes: bigint; count: number }>();
    for (const row of byConnectionRaw) {
      if (row.resolvedIntegrationId) {
        connectionStats.set(row.resolvedIntegrationId, {
          bytes: row._sum.sizeBytes ?? 0n,
          count: row._count._all
        });
      }
    }

    const bucketStats = new Map<string, { bytes: bigint; count: number }>();
    for (const row of byBucketRaw) {
      bucketStats.set(row.bucketId, {
        bytes: row._sum.sizeBytes ?? 0n,
        count: row._count._all
      });
    }

    const linkedConnectionIds = new Set(links.map((link) => link.providerIntegration.id));

    const quotaMap = new Map<string, { limitBytes: string | null; usageBytes: string } | null>();
    if (this.statsService) {
      const settled = await Promise.allSettled(
        links.map(async ({ providerIntegration: conn }) => {
          if (conn.status !== ProviderIntegrationStatus.CONNECTED) {
            return { id: conn.id, quota: null };
          }
          const quota = await this.statsService!.getQuotaSnapshot(conn.id, {
            provider: conn.provider,
            encryptedAccessToken: conn.encryptedAccessToken,
            encryptedRefreshToken: conn.encryptedRefreshToken,
            tokenExpiresAt: conn.tokenExpiresAt
          });
          return { id: conn.id, quota };
        })
      );
      for (const entry of settled) {
        if (entry.status === 'fulfilled') {
          quotaMap.set(entry.value.id, entry.value.quota);
        }
      }
    }

    const connections: TopologyConnectionDto[] = links.map(({ providerIntegration: conn }) => {
      const usage = connectionStats.get(conn.id);
      const quota = quotaMap.get(conn.id) ?? null;
      return {
        connectionId: conn.id,
        displayName: conn.displayName,
        providerAccountEmail: conn.providerAccountEmail,
        status: conn.status,
        sid3RootFolderStatus: conn.sid3RootFolderStatus,
        lastError: conn.lastError,
        canBrowseDrive: hasDriveFullReadScope(conn.scopes),
        driveIndexStatus: conn.driveIndexStatus,
        driveIndexItemCount: conn.driveIndexItemCount,
        projectStoredBytes: String(usage?.bytes ?? 0n),
        projectObjectCount: usage?.count ?? 0,
        dependentBucketCount: buckets.filter((b) => b.providerIntegrationId === conn.id).length,
        dependentPoolCount: pools.filter((p) => p.members.some((m) => m.providerIntegrationId === conn.id)).length,
        driveQuotaLimitBytes: quota?.limitBytes ?? null,
        driveQuotaUsageBytes: quota?.usageBytes ?? null
      };
    });

    const poolDtoList: TopologyPoolDto[] = pools.map((pool) => {
      const members = this.buildPoolMembers(pool.strategy, pool.members, connectionStats);
      const totalBytes = members.reduce((sum, m) => sum + BigInt(m.storedBytes), 0n);
      const totalCount = members.reduce((sum, m) => sum + m.objectCount, 0);
      return {
        id: pool.id,
        name: pool.name,
        strategy: pool.strategy,
        dependentBucketCount: buckets.filter((b) => b.storagePoolId === pool.id).length,
        totalStoredBytes: String(totalBytes),
        totalObjectCount: totalCount,
        members
      };
    });

    const poolMap = new Map(poolDtoList.map((pool) => [pool.id, pool]));
    const connectionMap = new Map(connections.map((conn) => [conn.connectionId, conn]));

    const bucketDtoList: TopologyBucketDto[] = buckets.map((bucket) => {
      const usage = bucketStats.get(bucket.id);
      const { health, reason } = this.evaluateBucketHealth(bucket, linkedConnectionIds, poolMap);
      return {
        id: bucket.id,
        name: bucket.name,
        destinationKind: bucket.storagePoolId ? 'POOL' : 'CONNECTION',
        providerIntegrationId: bucket.providerIntegrationId,
        storagePoolId: bucket.storagePoolId,
        destinationName: bucket.storagePool
          ? `Pool: ${bucket.storagePool.name}`
          : bucket.providerIntegration?.displayName ?? 'Google Drive',
        objectCount: usage?.count ?? 0,
        sizeBytes: String(usage?.bytes ?? 0n),
        health,
        healthReason: reason,
        createdAt: bucket.createdAt.toISOString()
      };
    });

    const edges: TopologyEdgeDto[] = [];
    for (const pool of poolDtoList) {
      for (const member of pool.members) {
        const conn = connectionMap.get(member.connectionId);
        const status: TopologyEdgeDto['status'] =
          member.connectionStatus !== ProviderIntegrationStatus.CONNECTED
            ? 'BLOCKED'
            : conn?.sid3RootFolderStatus === Sid3RootFolderStatus.PENDING_CONFIRMATION
              ? 'DEGRADED'
              : 'ACTIVE';
        edges.push({
          id: `conn:${member.connectionId}->pool:${pool.id}`,
          fromKind: 'CONNECTION',
          fromId: member.connectionId,
          toKind: 'POOL',
          toId: pool.id,
          status
        });
      }
    }

    for (const bucket of bucketDtoList) {
      const edgeStatus: TopologyEdgeDto['status'] =
        bucket.health === 'BLOCKED' ? 'BLOCKED' : bucket.health === 'WARNING' ? 'DEGRADED' : 'ACTIVE';
      if (bucket.storagePoolId) {
        edges.push({
          id: `pool:${bucket.storagePoolId}->bucket:${bucket.id}`,
          fromKind: 'POOL',
          fromId: bucket.storagePoolId,
          toKind: 'BUCKET',
          toId: bucket.id,
          status: edgeStatus
        });
      } else if (bucket.providerIntegrationId) {
        edges.push({
          id: `conn:${bucket.providerIntegrationId}->bucket:${bucket.id}`,
          fromKind: 'CONNECTION',
          fromId: bucket.providerIntegrationId,
          toKind: 'BUCKET',
          toId: bucket.id,
          status: edgeStatus
        });
      }
      if (activeKeys.length > 0) {
        edges.push({
          id: `bucket:${bucket.id}->api:${project.id}`,
          fromKind: 'BUCKET',
          fromId: bucket.id,
          toKind: 'API',
          toId: project.id,
          status: edgeStatus
        });
      }
    }

    const lastApiKeyUsedAt = activeKeys.reduce<Date | null>(
      (latest, key) => (key.lastUsedAt && (!latest || key.lastUsedAt > latest) ? key.lastUsedAt : latest),
      null
    );

    return {
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        createdAt: project.createdAt.toISOString()
      },
      connections,
      pools: poolDtoList,
      buckets: bucketDtoList,
      apiAccess: {
        activeApiKeyCount: activeKeys.length,
        lastApiKeyUsedAt: lastApiKeyUsedAt ? lastApiKeyUsedAt.toISOString() : null,
        totalOperations24h,
        failedOperations24h
      },
      edges
    };
  }

  private buildPoolMembers(
    strategy: PoolRoutingStrategy,
    rawMembers: Array<{
      id: string;
      providerIntegrationId: string;
      weight: number;
      roundRobinIndex: number;
      providerIntegration: {
        id: string;
        displayName: string | null;
        providerAccountEmail: string | null;
        status: ProviderIntegrationStatus;
        sid3RootFolderStatus: Sid3RootFolderStatus;
      };
    }>,
    connectionStats: Map<string, { bytes: bigint; count: number }>
  ): TopologyPoolMemberDto[] {
    const activeMembers = rawMembers.filter(
      (m) => m.providerIntegration.status === ProviderIntegrationStatus.CONNECTED
    );
    const totalWeight = activeMembers.reduce((sum, m) => sum + Math.max(1, m.weight), 0);

    let nextTargetId: string | null = null;
    if (activeMembers.length > 0) {
      if (strategy === PoolRoutingStrategy.FILL_FIRST) {
        nextTargetId = [...activeMembers].sort((a, b) => {
          const aBytes = connectionStats.get(a.providerIntegrationId)?.bytes ?? 0n;
          const bBytes = connectionStats.get(b.providerIntegrationId)?.bytes ?? 0n;
          return aBytes < bBytes ? -1 : aBytes > bBytes ? 1 : 0;
        })[0]?.id ?? null;
      } else if (strategy === PoolRoutingStrategy.ROUND_ROBIN) {
        nextTargetId = [...activeMembers].sort((a, b) => a.roundRobinIndex - b.roundRobinIndex)[0]?.id ?? null;
      } else {
        nextTargetId = [...activeMembers].sort((a, b) => b.weight - a.weight)[0]?.id ?? null;
      }
    }

    return rawMembers.map((member) => {
      const usage = connectionStats.get(member.providerIntegrationId);
      const isActive = member.providerIntegration.status === ProviderIntegrationStatus.CONNECTED;
      let share = 0;
      if (isActive && activeMembers.length > 0) {
        if (strategy === PoolRoutingStrategy.WEIGHTED) {
          share = totalWeight > 0 ? Math.round((Math.max(1, member.weight) / totalWeight) * 100) : 0;
        } else if (strategy === PoolRoutingStrategy.FILL_FIRST) {
          share = member.id === nextTargetId ? 100 : 0;
        } else {
          share = Math.round(100 / activeMembers.length);
        }
      }

      return {
        id: member.id,
        connectionId: member.providerIntegrationId,
        displayName: member.providerIntegration.displayName,
        providerAccountEmail: member.providerIntegration.providerAccountEmail,
        connectionStatus: member.providerIntegration.status,
        weight: member.weight,
        roundRobinIndex: member.roundRobinIndex,
        storedBytes: String(usage?.bytes ?? 0n),
        objectCount: usage?.count ?? 0,
        estimatedSharePercent: share,
        isNextTarget: member.id === nextTargetId
      };
    });
  }

  private evaluateBucketHealth(
    bucket: {
      providerIntegrationId: string | null;
      storagePoolId: string | null;
      providerIntegration: {
        id: string;
        displayName: string | null;
        status: ProviderIntegrationStatus;
        sid3RootFolderStatus: Sid3RootFolderStatus;
      } | null;
    },
    linkedConnectionIds: Set<string>,
    poolMap: Map<string, TopologyPoolDto>
  ): { health: TopologyBucketDto['health']; reason: string | null } {
    if (bucket.storagePoolId) {
      const pool = poolMap.get(bucket.storagePoolId);
      if (!pool || pool.members.length === 0) {
        return { health: 'BLOCKED', reason: 'Pool sem contas configuradas' };
      }
      const activeCount = pool.members.filter(
        (m) => m.connectionStatus === ProviderIntegrationStatus.CONNECTED
      ).length;
      if (activeCount === 0) {
        return { health: 'BLOCKED', reason: 'Nenhuma conta ativa no pool' };
      }
      if (activeCount < pool.members.length) {
        return { health: 'WARNING', reason: 'Uma ou mais contas do pool precisam de atenção' };
      }
      return { health: 'HEALTHY', reason: null };
    }

    const conn = bucket.providerIntegration;
    if (!conn) {
      return { health: 'BLOCKED', reason: 'Destino não configurado' };
    }
    if (conn.status !== ProviderIntegrationStatus.CONNECTED) {
      return { health: 'BLOCKED', reason: `Conexão "${conn.displayName ?? 'Google Drive'}" inativa` };
    }
    if (conn.sid3RootFolderStatus === Sid3RootFolderStatus.PENDING_CONFIRMATION) {
      return { health: 'WARNING', reason: 'Pasta "sid3" aguardando confirmação' };
    }
    if (!linkedConnectionIds.has(conn.id)) {
      return { health: 'WARNING', reason: 'Conexão fora do projeto' };
    }
    return { health: 'HEALTHY', reason: null };
  }
}
