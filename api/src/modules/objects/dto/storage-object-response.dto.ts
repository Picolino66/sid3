import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StorageObjectStatus } from '@prisma/client';

export class StorageObjectResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bucketId!: string;

  @ApiProperty({ example: 'avatars/user-1.png' })
  key!: string;

  @ApiProperty({ example: 'user-1.png' })
  fileName!: string;

  @ApiProperty({ example: 'image/png' })
  contentType!: string;

  @ApiProperty({ example: 1024 })
  sizeBytes!: number;

  @ApiProperty({ nullable: true })
  checksumSha256!: string | null;

  @ApiProperty({ enum: StorageObjectStatus })
  status!: StorageObjectStatus;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'URL assinada (1h) para visualizar/baixar. Só presente na listagem do painel (JWT).'
  })
  downloadUrl?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'Conexão onde os bytes do arquivo residem (painel).' })
  resolvedConnectionId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Nome da conexão onde o arquivo reside (painel).' })
  resolvedConnectionName?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'E-mail da conta Google onde o arquivo reside (painel).' })
  resolvedConnectionEmail?: string | null;
}
