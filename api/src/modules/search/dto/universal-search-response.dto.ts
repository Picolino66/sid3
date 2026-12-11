import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PoolRoutingStrategy, ProviderIntegrationStatus, StorageObjectStatus } from '@prisma/client';

export class SearchProjectItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;
}

export class SearchConnectionItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ nullable: true })
  displayName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerAccountEmail!: string | null;

  @ApiProperty({ enum: ProviderIntegrationStatus })
  status!: ProviderIntegrationStatus;
}

export class SearchBucketItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty()
  projectName!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  objectCount!: number;
}

export class SearchPoolItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty()
  projectName!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: PoolRoutingStrategy })
  strategy!: PoolRoutingStrategy;

  @ApiProperty()
  memberCount!: number;
}

export class SearchObjectItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty({ format: 'uuid' })
  bucketId!: string;

  @ApiProperty()
  bucketName!: string;

  @ApiProperty()
  key!: string;

  @ApiProperty()
  fileName!: string;

  @ApiProperty()
  contentType!: string;

  @ApiProperty()
  sizeBytes!: number;

  @ApiProperty({ enum: StorageObjectStatus })
  status!: StorageObjectStatus;
}

export class SearchDriveFileItemDto {
  @ApiProperty()
  providerFileId!: string;

  @ApiProperty({ format: 'uuid' })
  connectionId!: string;

  @ApiProperty()
  connectionName!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  isFolder!: boolean;

  @ApiPropertyOptional({ nullable: true })
  parentFileId!: string | null;
}

export class SearchApiKeyItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  projectId!: string;

  @ApiProperty()
  projectName!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  prefix!: string;

  @ApiProperty()
  isRevoked!: boolean;
}

export class SearchShareLinkItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ nullable: true })
  name!: string | null;

  @ApiProperty()
  accessCount!: number;

  @ApiProperty()
  isActive!: boolean;
}

export class UniversalSearchResponseDto {
  @ApiProperty()
  query!: string;

  @ApiProperty({ type: SearchProjectItemDto, isArray: true })
  projects!: SearchProjectItemDto[];

  @ApiProperty({ type: SearchConnectionItemDto, isArray: true })
  connections!: SearchConnectionItemDto[];

  @ApiProperty({ type: SearchBucketItemDto, isArray: true })
  buckets!: SearchBucketItemDto[];

  @ApiProperty({ type: SearchPoolItemDto, isArray: true })
  pools!: SearchPoolItemDto[];

  @ApiProperty({ type: SearchObjectItemDto, isArray: true })
  objects!: SearchObjectItemDto[];

  @ApiProperty({ type: SearchDriveFileItemDto, isArray: true })
  driveFiles!: SearchDriveFileItemDto[];

  @ApiProperty({ type: SearchApiKeyItemDto, isArray: true })
  apiKeys!: SearchApiKeyItemDto[];

  @ApiProperty({ type: SearchShareLinkItemDto, isArray: true })
  shareLinks!: SearchShareLinkItemDto[];
}
