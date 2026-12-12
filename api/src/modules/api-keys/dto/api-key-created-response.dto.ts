import { ApiProperty } from '@nestjs/swagger';
import { ApiKeyResponseDto } from './api-key-response.dto';

export class ApiKeyCreatedResponseDto {
  @ApiProperty({ type: ApiKeyResponseDto })
  apiKey!: ApiKeyResponseDto;

  @ApiProperty({
    description:
      'API key secret returned once. Store it securely. SID3 stores its hash and, only for S3-enabled keys, an encrypted copy.',
    example: 'sid3_live_<prefix>_<secret>'
  })
  secret!: string;
}
