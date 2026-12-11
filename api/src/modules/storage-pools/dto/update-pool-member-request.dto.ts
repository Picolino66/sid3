import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

export class UpdatePoolMemberRequestDto {
  @ApiProperty({ minimum: 1, maximum: 100, description: 'Peso de roteamento para estratégia WEIGHTED' })
  @IsInt()
  @Min(1)
  @Max(100)
  weight!: number;
}
