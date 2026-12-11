import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { OperationStatus, OperationType, Prisma, Provider } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OperationLogResponseDto } from './dto/operation-log-response.dto';

type ListLogsQuery = {
  limit?: string;
  status?: string;
  operation?: string;
  bucketId?: string;
  requestId?: string;
  q?: string;
};

type PersistedOperationLog = {
  id: string;
  projectId: string;
  userId?: string | null;
  apiKeyId: string | null;
  bucketId: string | null;
  objectId: string | null;
  bucket?: { name: string } | null;
  object?: { key: string; fileName: string } | null;
  apiKey?: { name: string; prefix: string } | null;
  operation: OperationType;
  status: OperationStatus;
  provider: Provider | null;
  errorCode: string | null;
  requestId: string;
  createdAt: Date;
};

@Injectable()
export class OperationLogsService {
  constructor(private readonly prisma: PrismaService) {}

  async listLogs(ownerUserId: string, projectId: string, query: ListLogsQuery): Promise<OperationLogResponseDto[]> {
    await this.ensureProjectOwner(ownerUserId, projectId);
    const limit = this.parseLimit(query.limit);
    const where: Prisma.OperationLogWhereInput = { projectId };

    if (query.status) {
      if (query.status !== OperationStatus.SUCCESS && query.status !== OperationStatus.FAILED) {
        throw new BadRequestException('Status inválido para filtro de logs');
      }
      where.status = query.status;
    }

    if (query.operation) {
      if (!Object.values(OperationType).includes(query.operation as OperationType)) {
        throw new BadRequestException('Operação inválida para filtro de logs');
      }
      where.operation = query.operation as OperationType;
    }

    if (query.bucketId) {
      where.bucketId = query.bucketId;
    }

    if (query.requestId) {
      where.requestId = query.requestId.trim();
    }

    const searchTerm = query.q?.trim();
    if (searchTerm) {
      where.OR = [
        { requestId: { contains: searchTerm, mode: 'insensitive' } },
        { errorCode: { contains: searchTerm, mode: 'insensitive' } },
        { bucket: { name: { contains: searchTerm, mode: 'insensitive' } } },
        { object: { key: { contains: searchTerm, mode: 'insensitive' } } },
        { object: { fileName: { contains: searchTerm, mode: 'insensitive' } } },
        { apiKey: { name: { contains: searchTerm, mode: 'insensitive' } } },
        { apiKey: { prefix: { contains: searchTerm, mode: 'insensitive' } } }
      ];
    }

    const logs = await this.prisma.operationLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: this.operationLogSelect()
    });

    return logs.map((log) => this.toResponse(log));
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

  private parseLimit(limit: string | undefined): number {
    if (!limit) {
      return 50;
    }

    const parsedLimit = Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
      throw new BadRequestException('O limite deve ser um inteiro entre 1 e 200');
    }

    return parsedLimit;
  }

  private toResponse(log: PersistedOperationLog): OperationLogResponseDto {
    const actorType: OperationLogResponseDto['actorType'] = log.apiKeyId
      ? 'API_KEY'
      : log.userId
        ? 'USER'
        : 'SYSTEM';

    return {
      id: log.id,
      projectId: log.projectId,
      apiKeyId: log.apiKeyId,
      bucketId: log.bucketId,
      objectId: log.objectId,
      bucketName: log.bucket?.name ?? null,
      objectKey: log.object?.key ?? null,
      objectFileName: log.object?.fileName ?? null,
      apiKeyName: log.apiKey?.name ?? null,
      apiKeyPrefix: log.apiKey?.prefix ?? null,
      actorType,
      operation: log.operation,
      status: log.status,
      provider: log.provider,
      errorCode: log.errorCode,
      requestId: log.requestId,
      createdAt: log.createdAt.toISOString()
    };
  }

  private operationLogSelect(): Prisma.OperationLogSelect {
    return {
      id: true,
      projectId: true,
      userId: true,
      apiKeyId: true,
      bucketId: true,
      objectId: true,
      bucket: { select: { name: true } },
      object: { select: { key: true, fileName: true } },
      apiKey: { select: { name: true, prefix: true } },
      operation: true,
      status: true,
      provider: true,
      errorCode: true,
      requestId: true,
      createdAt: true
    };
  }
}
