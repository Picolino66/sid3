import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateApiKeyRequestDto {
  @ApiProperty({ minLength: 2, example: 'Production integration' })
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Permite usar a chave na interface compatível com S3 (/s3). Access Key ID = prefix, Secret = a chave inteira. ' +
      'Exige guardar o segredo cifrado no servidor (a assinatura SigV4 depende dele).'
  })
  @IsOptional()
  @IsBoolean()
  s3Enabled?: boolean;
}
