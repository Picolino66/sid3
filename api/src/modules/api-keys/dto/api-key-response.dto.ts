import { ApiProperty } from '@nestjs/swagger';

export class ApiKeyResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Production integration' })
  name!: string;

  @ApiProperty({ example: '4f6a8c2b9e10' })
  prefix!: string;

  @ApiProperty({ description: 'Chave aceita na interface compatível com S3 (Access Key ID = prefix)' })
  s3Enabled!: boolean;

  @ApiProperty({ format: 'date-time', nullable: true })
  lastUsedAt!: string | null;

  @ApiProperty({ format: 'date-time', nullable: true })
  revokedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
