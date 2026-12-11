import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { OperationStatus, OperationType, Provider } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OperationLogsService } from './operation-logs.service';

describe(OperationLogsService.name, () => {
  const ownerUserId = '43d53e3f-84a8-4936-acdc-4d89d28a9367';
  const projectId = '5a25fdf3-2141-413b-970e-e008e314fe93';
  const createdAt = new Date('2026-05-24T15:00:00.000Z');

  let prisma: {
    project: { findFirst: jest.Mock };
    operationLog: { findMany: jest.Mock };
  };
  let service: OperationLogsService;

  beforeEach(() => {
    prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: projectId })
      },
      operationLog: {
        findMany: jest.fn()
      }
    };
    service = new OperationLogsService(prisma as unknown as PrismaService);
  });

  it('lists logs for an owned project with joined names', async () => {
    prisma.operationLog.findMany.mockResolvedValue([
      {
        id: 'log-id',
        projectId,
        userId: null,
        apiKeyId: 'api-key-id',
        bucketId: 'bucket-id',
        objectId: 'object-id',
        bucket: { name: 'fotos' },
        object: { key: 'viagem/a.jpg', fileName: 'a.jpg' },
        apiKey: { name: 'App prod', prefix: 'sid3_prod' },
        operation: OperationType.UPLOAD,
        status: OperationStatus.SUCCESS,
        provider: Provider.GOOGLE_DRIVE,
        errorCode: null,
        requestId: 'request-id',
        createdAt
      }
    ]);

    const response = await service.listLogs(ownerUserId, projectId, {
      limit: '25',
      status: 'SUCCESS',
      operation: 'UPLOAD',
      q: 'fotos'
    });

    expect(prisma.project.findFirst).toHaveBeenCalledWith({
      where: { id: projectId, ownerUserId },
      select: { id: true }
    });
    expect(prisma.operationLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          projectId,
          status: OperationStatus.SUCCESS,
          operation: OperationType.UPLOAD,
          OR: expect.any(Array)
        }),
        take: 25
      })
    );
    expect(response).toEqual([
      {
        id: 'log-id',
        projectId,
        apiKeyId: 'api-key-id',
        bucketId: 'bucket-id',
        objectId: 'object-id',
        bucketName: 'fotos',
        objectKey: 'viagem/a.jpg',
        objectFileName: 'a.jpg',
        apiKeyName: 'App prod',
        apiKeyPrefix: 'sid3_prod',
        actorType: 'API_KEY',
        operation: OperationType.UPLOAD,
        status: OperationStatus.SUCCESS,
        provider: Provider.GOOGLE_DRIVE,
        errorCode: null,
        requestId: 'request-id',
        createdAt: createdAt.toISOString()
      }
    ]);
  });

  it('rejects logs for projects outside the current user', async () => {
    prisma.project.findFirst.mockResolvedValue(null);

    await expect(service.listLogs(ownerUserId, projectId, {})).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects invalid limits', async () => {
    await expect(service.listLogs(ownerUserId, projectId, { limit: '500' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invalid status or operation filters', async () => {
    await expect(service.listLogs(ownerUserId, projectId, { status: 'BOGUS' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.listLogs(ownerUserId, projectId, { operation: 'BOGUS' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('supports bucketId, requestId, FAILED status, default limit, and USER/SYSTEM actors with null relations', async () => {
    prisma.operationLog.findMany.mockResolvedValue([
      {
        id: 'log-user',
        projectId,
        userId: ownerUserId,
        apiKeyId: null,
        bucketId: null,
        objectId: null,
        bucket: null,
        object: null,
        apiKey: null,
        operation: OperationType.DELETE,
        status: OperationStatus.FAILED,
        provider: null,
        errorCode: 'ERR_DEL',
        requestId: 'req-abc',
        createdAt
      },
      {
        id: 'log-sys',
        projectId,
        userId: null,
        apiKeyId: null,
        bucketId: null,
        objectId: null,
        bucket: null,
        object: null,
        apiKey: null,
        operation: OperationType.LIST,
        status: OperationStatus.FAILED,
        provider: null,
        errorCode: null,
        requestId: 'req-abc',
        createdAt
      }
    ]);

    const response = await service.listLogs(ownerUserId, projectId, {
      status: 'FAILED',
      bucketId: 'b-1',
      requestId: ' req-abc '
    });

    expect(prisma.operationLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          projectId,
          status: OperationStatus.FAILED,
          bucketId: 'b-1',
          requestId: 'req-abc'
        }),
        take: 50
      })
    );
    expect(response.map((r) => r.actorType)).toEqual(['USER', 'SYSTEM']);
    expect(response[0]).toMatchObject({ bucketName: null, objectKey: null, apiKeyName: null });
  });
});
