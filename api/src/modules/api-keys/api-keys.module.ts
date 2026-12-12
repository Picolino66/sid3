import { Module } from '@nestjs/common';
import { TokenEncryptionService } from '../../common/security/token-encryption.service';
import { ApiKeySecretService } from './api-key-secret.service';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';

@Module({
  controllers: [ApiKeysController],
  providers: [ApiKeySecretService, ApiKeysService, TokenEncryptionService],
  exports: [ApiKeysService, ApiKeySecretService, TokenEncryptionService]
})
export class ApiKeysModule {}
