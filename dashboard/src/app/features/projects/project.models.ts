import { ConnectionStatus, Sid3RootFolderStatus } from '../connections/connection.models';
import { OperationLog } from '../logs/operation-log.models';
import { PoolRoutingStrategy } from '../storage-pools/storage-pool.models';

export type Project = {
  id: string;
  name: string;
  slug: string;
  connectionCount: number;
  bucketCount: number;
  createdAt: string;
};

export type CreateProjectRequest = {
  name: string;
};

export type UpdateProjectRequest = {
  name: string;
};

/** Conexão disponível num projeto (vínculo projeto ↔ conexão). */
export type ProjectConnection = {
  connectionId: string;
  displayName: string | null;
  providerAccountEmail: string | null;
  status: ConnectionStatus;
  sid3RootFolderStatus: Sid3RootFolderStatus;
  lastError: string | null;
  canBrowseDrive: boolean;
  bucketCount: number;
  linkedAt: string;
};

export type ProjectAlertSeverity = 'critical' | 'warning' | 'info';

export type ProjectAlert = {
  severity: ProjectAlertSeverity;
  code: string;
  message: string;
  connectionId: string | null;
  bucketId: string | null;
};

export type ProjectRecentBucket = {
  id: string;
  name: string;
  objectCount: number;
  sizeBytes: number;
  destinationLabel: string;
  updatedAt: string;
};

export type ProjectOverview = {
  projectId: string;
  projectName: string;
  totals: {
    objectCount: number;
    totalBytes: number;
    bucketCount: number;
    connectionCount: number;
    poolCount?: number;
    shareLinkCount?: number;
    activeApiKeyCount: number;
    failedUploads24h: number;
    uploads24h: number;
  };
  setup: {
    hasConnection: boolean;
    hasBucket: boolean;
    hasApiKey: boolean;
    hasObject: boolean;
  };
  alerts: ProjectAlert[];
  operations24h?: {
    uploads: number;
    downloads: number;
    deletes: number;
    lists: number;
    failures: number;
  };
  recentBuckets?: ProjectRecentBucket[];
  recentLogs?: OperationLog[];
};

export type TopologyConnection = {
  connectionId: string;
  displayName: string | null;
  providerAccountEmail: string | null;
  status: ConnectionStatus;
  sid3RootFolderStatus: Sid3RootFolderStatus;
  lastError: string | null;
  canBrowseDrive: boolean;
  driveIndexStatus: string;
  driveIndexItemCount: number;
  projectStoredBytes: string;
  projectObjectCount: number;
  dependentBucketCount: number;
  dependentPoolCount: number;
  driveQuotaLimitBytes: string | null;
  driveQuotaUsageBytes: string | null;
};

export type TopologyPoolMember = {
  id: string;
  connectionId: string;
  displayName: string | null;
  providerAccountEmail: string | null;
  connectionStatus: ConnectionStatus;
  weight: number;
  roundRobinIndex: number;
  storedBytes: string;
  objectCount: number;
  estimatedSharePercent: number;
  isNextTarget: boolean;
};

export type TopologyPool = {
  id: string;
  name: string;
  strategy: PoolRoutingStrategy;
  dependentBucketCount: number;
  totalStoredBytes: string;
  totalObjectCount: number;
  members: TopologyPoolMember[];
};

export type TopologyBucket = {
  id: string;
  name: string;
  destinationKind: 'CONNECTION' | 'POOL';
  providerIntegrationId: string | null;
  storagePoolId: string | null;
  destinationName: string;
  objectCount: number;
  sizeBytes: string;
  health: 'HEALTHY' | 'WARNING' | 'BLOCKED';
  healthReason: string | null;
  createdAt: string;
};

export type TopologyEdge = {
  id: string;
  fromKind: 'CONNECTION' | 'POOL' | 'BUCKET';
  fromId: string;
  toKind: 'POOL' | 'BUCKET' | 'API';
  toId: string;
  status: 'ACTIVE' | 'DEGRADED' | 'BLOCKED';
};

export type ProjectTopology = {
  project: {
    id: string;
    name: string;
    slug: string;
    createdAt: string;
  };
  connections: TopologyConnection[];
  pools: TopologyPool[];
  buckets: TopologyBucket[];
  apiAccess: {
    activeApiKeyCount: number;
    lastApiKeyUsedAt: string | null;
    totalOperations24h: number;
    failedOperations24h: number;
  };
  edges: TopologyEdge[];
};
