import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';

export class BatchDeleteObjectsRequestDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  objectIds!: string[];
}

export class BatchDeleteFailureDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  reason!: string;
}

export class BatchDeleteObjectsResponseDto {
  @ApiProperty({ type: [String] })
  deletedIds!: string[];

  @ApiProperty({ type: [BatchDeleteFailureDto] })
  failed!: BatchDeleteFailureDto[];
}
