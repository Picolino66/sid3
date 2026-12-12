import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { ObjectsModule } from '../objects/objects.module';
import { S3AuthService } from './s3-auth.service';
import { S3GatewayService } from './s3-gateway.service';

@Module({
  imports: [ApiKeysModule, ObjectsModule],
  providers: [S3AuthService, S3GatewayService],
  exports: [S3GatewayService]
})
export class S3Module {}
