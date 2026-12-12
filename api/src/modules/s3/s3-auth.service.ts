import { Injectable, Logger } from '@nestjs/common';
import { TokenEncryptionService } from '../../common/security/token-encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ObjectAccessContext } from '../objects/objects.service';
import { S3Error } from './s3-errors';
import { parseAuthorizationHeader, SignableRequest, VerifiedSignature, verifyRequestSignature } from './s3-signature';

const LAST_USED_WRITE_INTERVAL_MS = 60 * 1000;

export type S3Principal = {
  access: ObjectAccessContext;
  verified: VerifiedSignature;
};

/**
 * Autentica requisições S3: Access Key ID = prefix de uma chave de API com s3Enabled,
 * Secret Access Key = a chave inteira (sid3_live_…), guardada cifrada para conferir o HMAC.
 */
@Injectable()
export class S3AuthService {
  private readonly logger = new Logger(S3AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenEncryptionService: TokenEncryptionService
  ) {}

  async authenticate(request: SignableRequest): Promise<S3Principal> {
    const authorization = request.headers.authorization;
    if (typeof authorization !== 'string' || authorization === '') {
      throw S3Error.accessDenied('Requisição sem assinatura. Use uma chave de API com acesso S3.');
    }
    if (authorization.startsWith('AWS ')) {
      throw S3Error.notImplemented('Assinatura AWS V2');
    }

    const parsed = parseAuthorizationHeader(authorization);
    if (!parsed) {
      throw new S3Error('AuthorizationHeaderMalformed', 400, 'Header Authorization malformado');
    }

    const apiKey = /^[a-f0-9]{12}$/.test(parsed.accessKeyId)
      ? await this.prisma.apiKey.findFirst({
          where: { prefix: parsed.accessKeyId, revokedAt: null, s3Enabled: true },
          select: { id: true, projectId: true, encryptedSecret: true, lastUsedAt: true }
        })
      : null;

    if (!apiKey?.encryptedSecret) {
      throw new S3Error('InvalidAccessKeyId', 403, 'Access Key ID inexistente, revogado ou sem acesso S3');
    }

    const verified = verifyRequestSignature(request, parsed, this.tokenEncryptionService.decrypt(apiKey.encryptedSecret));

    if (!apiKey.lastUsedAt || Date.now() - apiKey.lastUsedAt.getTime() > LAST_USED_WRITE_INTERVAL_MS) {
      await this.prisma.apiKey
        .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() }, select: { id: true } })
        .catch((error: unknown) => this.logger.warn(`Could not update lastUsedAt: ${String(error)}`));
    }

    return {
      access: { projectId: apiKey.projectId, apiKeyId: apiKey.id, userId: null },
      verified
    };
  }
}
