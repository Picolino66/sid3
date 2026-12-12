import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TokenEncryptionService } from '../../common/security/token-encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApiKeySecretService } from './api-key-secret.service';
import { ApiKeyCreatedResponseDto } from './dto/api-key-created-response.dto';
import { ApiKeyResponseDto } from './dto/api-key-response.dto';
import { CreateApiKeyRequestDto } from './dto/create-api-key-request.dto';

type PersistedApiKey = {
  id: string;
  name: string;
  prefix: string;
  s3Enabled: boolean;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly apiKeySecretService: ApiKeySecretService,
    private readonly tokenEncryptionService: TokenEncryptionService
  ) {}

  async listApiKeys(ownerUserId: string, projectId: string): Promise<ApiKeyResponseDto[]> {
    await this.ensureProjectOwner(ownerUserId, projectId);

    const apiKeys = await this.prisma.apiKey.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
      select: this.apiKeySelect()
    });

    return apiKeys.map((apiKey) => this.toApiKeyResponse(apiKey));
  }

  async createApiKey(
    ownerUserId: string,
    projectId: string,
    request: CreateApiKeyRequestDto
  ): Promise<ApiKeyCreatedResponseDto> {
    await this.ensureProjectOwner(ownerUserId, projectId);

    const generatedApiKey = this.apiKeySecretService.generate();
    const s3Enabled = request.s3Enabled === true;
    const apiKey = await this.prisma.apiKey.create({
      data: {
        projectId,
        name: request.name.trim(),
        prefix: generatedApiKey.prefix,
        secretHash: generatedApiKey.secretHash,
        s3Enabled,
        encryptedSecret: s3Enabled ? this.tokenEncryptionService.encrypt(generatedApiKey.secret) : null
      },
      select: this.apiKeySelect()
    });

    return {
      apiKey: this.toApiKeyResponse(apiKey),
      secret: generatedApiKey.secret
    };
  }

  async regenerateApiKey(
    ownerUserId: string,
    projectId: string,
    apiKeyId: string
  ): Promise<ApiKeyCreatedResponseDto> {
    await this.ensureProjectOwner(ownerUserId, projectId);

    const apiKey = await this.prisma.apiKey.findFirst({
      where: { id: apiKeyId, projectId },
      select: { id: true, s3Enabled: true }
    });

    if (!apiKey) {
      throw new NotFoundException('Chave de API não encontrada');
    }

    const generated = this.apiKeySecretService.generate();
    const updated = await this.prisma.apiKey.update({
      where: { id: apiKeyId },
      data: {
        prefix: generated.prefix,
        secretHash: generated.secretHash,
        encryptedSecret: apiKey.s3Enabled ? this.tokenEncryptionService.encrypt(generated.secret) : null
      },
      select: this.apiKeySelect()
    });

    return { apiKey: this.toApiKeyResponse(updated), secret: generated.secret };
  }

  async revokeApiKey(ownerUserId: string, projectId: string, apiKeyId: string): Promise<void> {
    await this.ensureProjectOwner(ownerUserId, projectId);

    const apiKey = await this.prisma.apiKey.findFirst({
      where: {
        id: apiKeyId,
        projectId
      },
      select: { id: true }
    });

    if (!apiKey) {
      throw new NotFoundException('Chave de API não encontrada');
    }

    await this.prisma.apiKey.update({
      where: { id: apiKey.id },
      data: { revokedAt: new Date(), encryptedSecret: null },
      select: { id: true }
    });
  }

  private async ensureProjectOwner(ownerUserId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        ownerUserId
      },
      select: { id: true }
    });

    if (!project) {
      throw new UnauthorizedException('Projeto não encontrado para o usuário atual');
    }
  }

  private toApiKeyResponse(apiKey: PersistedApiKey): ApiKeyResponseDto {
    return {
      id: apiKey.id,
      name: apiKey.name,
      prefix: apiKey.prefix,
      s3Enabled: apiKey.s3Enabled,
      lastUsedAt: apiKey.lastUsedAt?.toISOString() ?? null,
      revokedAt: apiKey.revokedAt?.toISOString() ?? null,
      createdAt: apiKey.createdAt.toISOString()
    };
  }

  private apiKeySelect(): Prisma.ApiKeySelect {
    return {
      id: true,
      name: true,
      prefix: true,
      s3Enabled: true,
      lastUsedAt: true,
      revokedAt: true,
      createdAt: true
    };
  }
}
