import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DriveIndexStatus,
  PoolRoutingStrategy,
  ProviderIntegrationStatus,
  Sid3RootFolderStatus
} from '@prisma/client';

export class TopologyProjectDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class TopologyConnectionDto {
  @ApiProperty({ format: 'uuid' })
  connectionId!: string;

  @ApiPropertyOptional({ nullable: true })
  displayName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerAccountEmail!: string | null;

  @ApiProperty({ enum: ProviderIntegrationStatus })
  status!: ProviderIntegrationStatus;

  @ApiProperty({ enum: Sid3RootFolderStatus })
  sid3RootFolderStatus!: Sid3RootFolderStatus;

  @ApiPropertyOptional({ nullable: true })
  lastError!: string | null;

  @ApiProperty()
  canBrowseDrive!: boolean;

  @ApiProperty({ enum: DriveIndexStatus })
  driveIndexStatus!: DriveIndexStatus;

  @ApiProperty()
  driveIndexItemCount!: number;

  @ApiProperty({ description: 'Bytes armazenados via SID3 neste projeto nesta conexão' })
  projectStoredBytes!: string;

  @ApiProperty()
  projectObjectCount!: number;

  @ApiProperty()
  dependentBucketCount!: number;

  @ApiProperty()
  dependentPoolCount!: number;

  @ApiPropertyOptional({ nullable: true })
  driveQuotaLimitBytes!: string | null;

  @ApiPropertyOptional({ nullable: true })
  driveQuotaUsageBytes!: string | null;
}

export class TopologyPoolMemberDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  connectionId!: string;

  @ApiPropertyOptional({ nullable: true })
  displayName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerAccountEmail!: string | null;

  @ApiProperty({ enum: ProviderIntegrationStatus })
  connectionStatus!: ProviderIntegrationStatus;

  @ApiProperty()
  weight!: number;

  @ApiProperty()
  roundRobinIndex!: number;

  @ApiProperty()
  storedBytes!: string;

  @ApiProperty()
  objectCount!: number;

  @ApiProperty()
  estimatedSharePercent!: number;

  @ApiProperty()
  isNextTarget!: boolean;
}

export class TopologyPoolDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: PoolRoutingStrategy })
  strategy!: PoolRoutingStrategy;

  @ApiProperty()
  dependentBucketCount!: number;

  @ApiProperty()
  totalStoredBytes!: string;

  @ApiProperty()
  totalObjectCount!: number;

  @ApiProperty({ type: TopologyPoolMemberDto, isArray: true })
  members!: TopologyPoolMemberDto[];
}

export class TopologyBucketDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ['CONNECTION', 'POOL'] })
  destinationKind!: 'CONNECTION' | 'POOL';

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  providerIntegrationId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  storagePoolId!: string | null;

  @ApiProperty()
  destinationName!: string;

  @ApiProperty()
  objectCount!: number;

  @ApiProperty()
  sizeBytes!: string;

  @ApiProperty({ enum: ['HEALTHY', 'WARNING', 'BLOCKED'] })
  health!: 'HEALTHY' | 'WARNING' | 'BLOCKED';

  @ApiPropertyOptional({ nullable: true })
  healthReason!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class TopologyApiAccessDto {
  @ApiProperty()
  activeApiKeyCount!: number;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  lastApiKeyUsedAt!: string | null;

  @ApiProperty()
  totalOperations24h!: number;

  @ApiProperty()
  failedOperations24h!: number;
}

export class TopologyEdgeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['CONNECTION', 'POOL', 'BUCKET'] })
  fromKind!: 'CONNECTION' | 'POOL' | 'BUCKET';

  @ApiProperty()
  fromId!: string;

  @ApiProperty({ enum: ['POOL', 'BUCKET', 'API'] })
  toKind!: 'POOL' | 'BUCKET' | 'API';

  @ApiProperty()
  toId!: string;

  @ApiProperty({ enum: ['ACTIVE', 'DEGRADED', 'BLOCKED'] })
  status!: 'ACTIVE' | 'DEGRADED' | 'BLOCKED';
}

export class ProjectTopologyResponseDto {
  @ApiProperty({ type: TopologyProjectDto })
  project!: TopologyProjectDto;

  @ApiProperty({ type: TopologyConnectionDto, isArray: true })
  connections!: TopologyConnectionDto[];

  @ApiProperty({ type: TopologyPoolDto, isArray: true })
  pools!: TopologyPoolDto[];

  @ApiProperty({ type: TopologyBucketDto, isArray: true })
  buckets!: TopologyBucketDto[];

  @ApiProperty({ type: TopologyApiAccessDto })
  apiAccess!: TopologyApiAccessDto;

  @ApiProperty({ type: TopologyEdgeDto, isArray: true })
  edges!: TopologyEdgeDto[];
}
