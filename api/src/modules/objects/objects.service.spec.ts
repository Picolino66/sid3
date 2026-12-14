import { BadGatewayException, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProviderIntegrationStatus, OperationStatus, OperationType, Prisma, Provider, Sid3RootFolderStatus, StorageObjectStatus } from '@prisma/client';
import { Readable } from 'stream';
import { ApiKeyAuthContext } from '../../common/auth/api-key-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { PoolRoutingFactory } from '../storage-pools/pool-routing/pool-routing.factory';
import { StorageProviderRegistry } from '../storage-providers/storage-provider.registry';
import { ObjectsService } from './objects.service';

const createdAt = new Date('2026-05-24T14:20:00.000Z');

describe(ObjectsService.name, () => {
  const apiKey: ApiKeyAuthContext = {
    apiKeyId: 'api-key-id',
    projectId: 'project-id'
  };
  const bucketId = 'bucket-id';
  const integrationId = 'integration-id';
  const bucket = {
    id: bucketId,
    projectId: apiKey.projectId,
    name: 'fotos',
    providerIntegrationId: integrationId,
    storagePoolId: null,
    providerRootRef: null,
    providerIntegration: {
      id: integrationId,
      status: ProviderIntegrationStatus.CONNECTED,
      displayName: null,
      provider: Provider.GOOGLE_DRIVE,
      encryptedAccessToken: 'encrypted-access',
      encryptedRefreshToken: 'encrypted-refresh',
      tokenExpiresAt: null
    },
    storagePool: null
  };

  let prisma: {
    bucket: { findFirst: jest.Mock; update: jest.Mock };
    bucketFolderRef: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; create: jest.Mock; deleteMany: jest.Mock };
    providerIntegration: { findUniqueOrThrow: jest.Mock; updateMany: jest.Mock };
    project: { findUnique: jest.Mock };
    storageObject: { create: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock };
    operationLog: { create: jest.Mock };
  };
  let provider: {
    uploadObject: jest.Mock;
    downloadObject: jest.Mock;
    deleteObject: jest.Mock;
    findOrCreateFolder: jest.Mock;
    findFolderByName: jest.Mock;
    createFolder: jest.Mock;
    isFolderUsable: jest.Mock;
    getAccountIdentity: jest.Mock;
    convergeOnOldestFolder: jest.Mock;
  };
  let service: ObjectsService;

  beforeEach(() => {
    prisma = {
      bucket: {
        findFirst: jest.fn().mockResolvedValue(bucket),
        update: jest.fn().mockResolvedValue({ id: bucketId })
      },
      bucketFolderRef: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'ref-id' }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      providerIntegration: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          sid3RootFolderRef: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      project: { findUnique: jest.fn().mockResolvedValue({ ownerUserId: 'owner-id' }) },
      storageObject: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn()
      },
      operationLog: { create: jest.fn().mockResolvedValue({ id: 'log-id' }) }
    };
    provider = {
      uploadObject: jest.fn(),
      downloadObject: jest.fn(),
      deleteObject: jest.fn(),
      findOrCreateFolder: jest.fn().mockResolvedValue('drive-folder-id'),
      findFolderByName: jest.fn().mockResolvedValue(null),
      createFolder: jest.fn().mockResolvedValue('sid3-root-folder-id'),
      isFolderUsable: jest.fn().mockResolvedValue(true),
      getAccountIdentity: jest.fn().mockResolvedValue({ accountId: 'google-account', email: 'owner@example.com' }),
      convergeOnOldestFolder: jest.fn((_name: string, createdId: string) => Promise.resolve(createdId))
    };
    const registry = {
      getProvider: jest.fn().mockReturnValue(provider)
    } as unknown as StorageProviderRegistry;
    const poolRoutingFactory = {
      getStrategy: jest.fn().mockReturnValue({ selectMember: jest.fn() })
    } as unknown as PoolRoutingFactory;
    service = new ObjectsService(prisma as unknown as PrismaService, registry, poolRoutingFactory);
  });

  it('lists objects for an API key project and logs the operation', async () => {
    prisma.storageObject.findMany.mockResolvedValue([
      persistedObject({
        id: 'object-id',
        key: 'avatars/user.png'
      })
    ]);

    const response = await service.listObjects(apiKey, bucketId, {
      prefix: 'avatars/',
      limit: '10'
    });

    expect(prisma.bucket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: bucketId, projectId: apiKey.projectId }
    }));
    expect(response.items).toHaveLength(1);
    expect(response.items[0]?.key).toBe('avatars/user.png');
    expect(prisma.operationLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        operation: OperationType.LIST,
        status: OperationStatus.SUCCESS
      })
    }));
  });

  it('uploads a file, marks metadata available, and returns object metadata', async () => {
    prisma.storageObject.create.mockResolvedValue({ id: 'object-id' });
    provider.uploadObject.mockResolvedValue({
      providerFileId: 'google-file-id',
      fileName: 'user.png',
      contentType: 'image/png',
      sizeBytes: 4
    });
    prisma.storageObject.update.mockResolvedValue(
      persistedObject({
        id: 'object-id',
        key: 'avatars/user.png',
        providerFileId: 'google-file-id'
      })
    );

    const response = await service.uploadObject(
      apiKey,
      bucketId,
      { key: 'avatars/user.png' },
      {
        originalname: 'user.png',
        mimetype: 'image/png',
        size: 4,
        buffer: Buffer.from('file')
      } as Express.Multer.File
    );

    expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
      fileName: 'user.png',
      contentType: 'image/png',
      createReadStream: expect.any(Function),
      sizeBytes: 4
    }));
    expect(response.status).toBe(StorageObjectStatus.AVAILABLE);
  });

  it('rejects uploads without a file', async () => {
    await expect(service.uploadObject(apiKey, bucketId, { key: 'file.txt' }, undefined)).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it('rejects uploads when an active object already uses the same key', async () => {
    prisma.storageObject.findFirst.mockResolvedValue({ id: 'existing-object-id' });

    await expect(
      service.uploadObject(
        apiKey,
        bucketId,
        { key: 'avatars/user.png' },
        {
          originalname: 'user.png',
          mimetype: 'image/png',
          size: 4,
          buffer: Buffer.from('file')
        } as Express.Multer.File
      )
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.storageObject.create).not.toHaveBeenCalled();
    expect(provider.uploadObject).not.toHaveBeenCalled();
    expect(prisma.operationLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        objectId: null,
        operation: OperationType.UPLOAD,
        status: OperationStatus.FAILED,
        provider: Provider.GOOGLE_DRIVE,
        errorCode: 'OBJECT_KEY_ALREADY_EXISTS'
      })
    }));
  });

  it('marks object metadata failed when provider upload fails', async () => {
    const providerError = new Error('provider unavailable');
    prisma.storageObject.create.mockResolvedValue({ id: 'object-id' });
    provider.uploadObject.mockRejectedValue(providerError);
    prisma.storageObject.update.mockResolvedValue({ id: 'object-id' });

    await expect(
      service.uploadObject(
        apiKey,
        bucketId,
        { key: 'avatars/user.png' },
        {
          originalname: 'user.png',
          mimetype: 'image/png',
          size: 4,
          buffer: Buffer.from('file')
        } as Express.Multer.File
      )
    ).rejects.toBe(providerError);

    expect(prisma.storageObject.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: StorageObjectStatus.FAILED }
    }));
    expect(prisma.operationLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        operation: OperationType.UPLOAD,
        status: OperationStatus.FAILED
      })
    }));
  });

  it('downloads an available object through the storage provider and logs success', async () => {
    const stream = Readable.from(['file']);
    prisma.storageObject.findFirst.mockResolvedValue({
      provider: Provider.GOOGLE_DRIVE,
      providerFileId: 'provider-file-id',
      resolvedIntegrationId: null
    });
    provider.downloadObject.mockResolvedValue({
      stream,
      fileName: 'file.txt',
      contentType: 'text/plain',
      sizeBytes: 4
    });

    const response = await service.downloadObject(apiKey, bucketId, 'object-id');

    expect(provider.downloadObject).toHaveBeenCalledWith(expect.objectContaining({
      providerFileId: 'provider-file-id'
    }));
    expect(response.stream).toBe(stream);
    expect(prisma.operationLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        operation: OperationType.DOWNLOAD,
        status: OperationStatus.SUCCESS
      })
    }));
  });

  it('rejects downloads when the object is not available', async () => {
    prisma.storageObject.findFirst.mockResolvedValue(null);

    await expect(service.downloadObject(apiKey, bucketId, 'missing-object')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes an object through the storage provider and marks metadata deleted', async () => {
    prisma.storageObject.findFirst.mockResolvedValue({
      provider: Provider.GOOGLE_DRIVE,
      providerFileId: 'provider-file-id',
      resolvedIntegrationId: null,
      status: StorageObjectStatus.AVAILABLE
    });
    provider.deleteObject.mockResolvedValue(undefined);
    prisma.storageObject.update.mockResolvedValue({ id: 'object-id' });

    await expect(service.deleteObject(apiKey, bucketId, 'object-id')).resolves.toBeUndefined();

    expect(provider.deleteObject).toHaveBeenCalledWith(expect.objectContaining({
      providerFileId: 'provider-file-id'
    }));
    expect(prisma.storageObject.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { status: StorageObjectStatus.DELETING }
    }));
    expect(prisma.storageObject.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: StorageObjectStatus.DELETED })
    }));
    expect(prisma.operationLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        operation: OperationType.DELETE,
        status: OperationStatus.SUCCESS
      })
    }));
  });

  it('keeps delete idempotent when object is already deleted', async () => {
    prisma.storageObject.findFirst.mockResolvedValue({
      provider: Provider.GOOGLE_DRIVE,
      providerFileId: 'provider-file-id',
      resolvedIntegrationId: null,
      status: StorageObjectStatus.DELETED
    });

    await expect(service.deleteObject(apiKey, bucketId, 'object-id')).resolves.toBeUndefined();

    expect(provider.deleteObject).not.toHaveBeenCalled();
    expect(prisma.storageObject.update).not.toHaveBeenCalled();
  });

  it('rejects operations for buckets outside the API key project', async () => {
    prisma.bucket.findFirst.mockResolvedValue(null);

    await expect(service.listObjects(apiKey, bucketId, {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects invalid list limits', async () => {
    await expect(service.listObjects(apiKey, bucketId, { limit: '0' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects uploads when the project owner cannot be resolved', async () => {
    prisma.project.findUnique.mockResolvedValue(null);

    await expect(
      service.uploadObject(
        apiKey,
        bucketId,
        { key: 'file.txt' },
        {
          originalname: 'file.txt',
          mimetype: 'text/plain',
          size: 4,
          buffer: Buffer.from('file')
        } as Express.Multer.File
      )
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('bucket folder resolution on upload', () => {
    const uploadFile = {
      originalname: 'user.png',
      mimetype: 'image/png',
      size: 4,
      buffer: Buffer.from('file')
    } as Express.Multer.File;

    beforeEach(() => {
      prisma.storageObject.create.mockResolvedValue({ id: 'object-id' });
      provider.uploadObject.mockResolvedValue({
        providerFileId: 'google-file-id',
        fileName: 'user.png',
        contentType: 'image/png',
        sizeBytes: 4
      });
      prisma.storageObject.update.mockResolvedValue(persistedObject({ id: 'object-id', key: 'photo.png' }));
    });

    it('cria o bucket dentro da pasta raiz sid3 e persiste o id da pasta do bucket', async () => {
      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(prisma.providerIntegration.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: integrationId },
        select: { sid3RootFolderRef: true, sid3RootFolderStatus: true }
      });
      expect(provider.findFolderByName).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(provider.createFolder).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(prisma.providerIntegration.updateMany).toHaveBeenCalledWith({
        where: { id: integrationId, sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED },
        data: { sid3RootFolderRef: 'sid3-root-folder-id', sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED }
      });
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'sid3-root-folder-id');
      expect(prisma.bucket.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: bucketId, providerRootRef: null },
        data: { providerRootRef: 'drive-folder-id' }
      }));
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'drive-folder-id'
      }));
    });

    it('reuses cached providerRootRef for direct bucket without calling the Drive API', async () => {
      prisma.bucket.findFirst.mockResolvedValue({ ...bucket, providerRootRef: 'cached-folder-id' });

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(provider.isFolderUsable).toHaveBeenCalledWith('cached-folder-id', expect.any(Object));
      expect(provider.findOrCreateFolder).not.toHaveBeenCalled();
      expect(prisma.providerIntegration.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'cached-folder-id'
      }));
    });

    it('recria a pasta do bucket quando o providerRootRef em cache aponta para uma pasta na lixeira', async () => {
      prisma.bucket.findFirst.mockResolvedValue({ ...bucket, providerRootRef: 'trashed-folder-id' });
      provider.isFolderUsable.mockResolvedValue(false);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(provider.isFolderUsable).toHaveBeenCalledWith('trashed-folder-id', expect.any(Object));
      expect(prisma.bucket.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: bucketId, providerRootRef: 'trashed-folder-id' },
        data: { providerRootRef: null }
      }));
      expect(provider.createFolder).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'sid3-root-folder-id');
      expect(prisma.bucket.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: bucketId, providerRootRef: null },
        data: { providerRootRef: 'drive-folder-id' }
      }));
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'drive-folder-id'
      }));
    });

    it('reutiliza a pasta raiz sid3 já confirmada sem chamar o Drive novamente', async () => {
      prisma.providerIntegration.findUniqueOrThrow.mockResolvedValue({
        sid3RootFolderRef: 'confirmed-sid3-id',
        sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
      });

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(provider.isFolderUsable).toHaveBeenCalledWith('confirmed-sid3-id', expect.any(Object));
      expect(provider.findFolderByName).not.toHaveBeenCalled();
      expect(provider.createFolder).not.toHaveBeenCalled();
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'confirmed-sid3-id');
    });

    it('recria a pasta raiz sid3 quando a confirmada em cache foi apagada no Drive', async () => {
      prisma.providerIntegration.findUniqueOrThrow
        .mockResolvedValueOnce({
          sid3RootFolderRef: 'trashed-sid3-id',
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
        })
        .mockResolvedValueOnce({
          sid3RootFolderRef: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED
        });
      provider.isFolderUsable.mockResolvedValue(false);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(prisma.providerIntegration.updateMany).toHaveBeenCalledWith({
        where: { id: integrationId, sid3RootFolderRef: 'trashed-sid3-id' },
        data: { sid3RootFolderRef: null, sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED }
      });
      expect(provider.createFolder).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'sid3-root-folder-id');
    });

    it('bloqueia o upload quando encontra uma pasta "sid3" pré-existente e pede confirmação do usuário', async () => {
      provider.findFolderByName.mockResolvedValue('pre-existing-sid3-id');

      await expect(
        service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile)
      ).rejects.toBeInstanceOf(ConflictException);

      expect(prisma.providerIntegration.updateMany).toHaveBeenCalledWith({
        where: { id: integrationId, sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED },
        data: { sid3RootFolderRef: 'pre-existing-sid3-id', sid3RootFolderStatus: Sid3RootFolderStatus.PENDING_CONFIRMATION }
      });
      expect(provider.createFolder).not.toHaveBeenCalled();
      expect(prisma.storageObject.create).not.toHaveBeenCalled();
    });

    it('bloqueia o upload quando a pasta "sid3" já está aguardando confirmação', async () => {
      prisma.providerIntegration.findUniqueOrThrow.mockResolvedValue({
        sid3RootFolderRef: 'pre-existing-sid3-id',
        sid3RootFolderStatus: Sid3RootFolderStatus.PENDING_CONFIRMATION
      });

      await expect(
        service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile)
      ).rejects.toBeInstanceOf(ConflictException);

      expect(provider.findFolderByName).not.toHaveBeenCalled();
      expect(provider.createFolder).not.toHaveBeenCalled();
      expect(prisma.storageObject.create).not.toHaveBeenCalled();
    });

    it('relê o estado da pasta raiz sid3 quando perde a corrida de criação para outra requisição', async () => {
      prisma.providerIntegration.findUniqueOrThrow
        .mockResolvedValueOnce({
          sid3RootFolderRef: null,
          sid3RootFolderStatus: Sid3RootFolderStatus.NOT_RESOLVED
        })
        .mockResolvedValueOnce({
          sid3RootFolderRef: 'winner-sid3-id',
          sid3RootFolderStatus: Sid3RootFolderStatus.CONFIRMED
        });
      prisma.providerIntegration.updateMany.mockResolvedValueOnce({ count: 0 });

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(prisma.providerIntegration.findUniqueOrThrow).toHaveBeenCalledTimes(2);
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'winner-sid3-id');
    });

    it('cria o bucket de pool dentro da pasta raiz sid3 da integração selecionada', async () => {
      const poolBucket = {
        ...bucket,
        providerIntegrationId: null,
        providerIntegration: null,
        storagePoolId: 'pool-id',
        storagePool: {
          strategy: 'ROUND_ROBIN',
          members: [{
            id: 'member-id',
            providerIntegrationId: 'pool-integration-id',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: {
              id: 'pool-integration',
              status: ProviderIntegrationStatus.CONNECTED,
              displayName: null,
              provider: Provider.GOOGLE_DRIVE,
              encryptedAccessToken: 'encrypted-access',
              encryptedRefreshToken: null,
              tokenExpiresAt: null
            }
          }]
        }
      };
      prisma.bucket.findFirst.mockResolvedValue(poolBucket);
      const selectMember = jest.fn().mockResolvedValue({
        memberId: 'member-id',
        providerIntegrationId: 'pool-integration-id',
        encryptedAccessToken: 'encrypted-access',
        encryptedRefreshToken: null,
        tokenExpiresAt: null
      });
      const registry = { getProvider: jest.fn().mockReturnValue(provider) } as unknown as StorageProviderRegistry;
      const poolRoutingFactory = { getStrategy: jest.fn().mockReturnValue({ selectMember }) } as unknown as PoolRoutingFactory;
      service = new ObjectsService(prisma as unknown as PrismaService, registry, poolRoutingFactory);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(prisma.providerIntegration.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'pool-integration-id' },
        select: { sid3RootFolderRef: true, sid3RootFolderStatus: true }
      });
      expect(provider.findFolderByName).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(provider.createFolder).toHaveBeenCalledWith('sid3', expect.any(Object));
      expect(provider.findOrCreateFolder).toHaveBeenCalledWith('fotos', expect.any(Object), 'sid3-root-folder-id');
      expect(prisma.bucketFolderRef.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          bucketId,
          providerIntegrationId: 'pool-integration-id',
          folderId: 'drive-folder-id'
        })
      }));
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'drive-folder-id'
      }));
    });

    it('reuses BucketFolderRef cache for pool bucket without calling the Drive API', async () => {
      const poolBucket = {
        ...bucket,
        providerIntegrationId: null,
        providerIntegration: null,
        storagePoolId: 'pool-id',
        storagePool: {
          strategy: 'ROUND_ROBIN',
          members: [{
            id: 'member-id',
            providerIntegrationId: 'pool-integration-id',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: {
              id: 'pool-integration',
              status: ProviderIntegrationStatus.CONNECTED,
              displayName: null,
              provider: Provider.GOOGLE_DRIVE,
              encryptedAccessToken: 'encrypted-access',
              encryptedRefreshToken: null,
              tokenExpiresAt: null
            }
          }]
        }
      };
      prisma.bucket.findFirst.mockResolvedValue(poolBucket);
      prisma.bucketFolderRef.findUnique.mockResolvedValue({ folderId: 'cached-pool-folder-id' });
      const selectMember = jest.fn().mockResolvedValue({
        memberId: 'member-id',
        providerIntegrationId: 'pool-integration-id',
        encryptedAccessToken: 'encrypted-access',
        encryptedRefreshToken: null,
        tokenExpiresAt: null
      });
      const registry = { getProvider: jest.fn().mockReturnValue(provider) } as unknown as StorageProviderRegistry;
      const poolRoutingFactory = { getStrategy: jest.fn().mockReturnValue({ selectMember }) } as unknown as PoolRoutingFactory;
      service = new ObjectsService(prisma as unknown as PrismaService, registry, poolRoutingFactory);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(provider.isFolderUsable).toHaveBeenCalledWith('cached-pool-folder-id', expect.any(Object));
      expect(provider.findOrCreateFolder).not.toHaveBeenCalled();
      expect(prisma.providerIntegration.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'cached-pool-folder-id'
      }));
    });

    it('recria o BucketFolderRef de pool quando a pasta em cache foi apagada no Drive', async () => {
      const poolBucket = {
        ...bucket,
        providerIntegrationId: null,
        providerIntegration: null,
        storagePoolId: 'pool-id',
        storagePool: {
          strategy: 'ROUND_ROBIN',
          members: [{
            id: 'member-id',
            providerIntegrationId: 'pool-integration-id',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: {
              id: 'pool-integration',
              status: ProviderIntegrationStatus.CONNECTED,
              displayName: null,
              provider: Provider.GOOGLE_DRIVE,
              encryptedAccessToken: 'encrypted-access',
              encryptedRefreshToken: null,
              tokenExpiresAt: null
            }
          }]
        }
      };
      prisma.bucket.findFirst.mockResolvedValue(poolBucket);
      prisma.bucketFolderRef.findUnique.mockResolvedValue({ folderId: 'trashed-pool-folder-id' });
      provider.isFolderUsable.mockResolvedValue(false);
      const selectMember = jest.fn().mockResolvedValue({
        memberId: 'member-id',
        providerIntegrationId: 'pool-integration-id',
        encryptedAccessToken: 'encrypted-access',
        encryptedRefreshToken: null,
        tokenExpiresAt: null
      });
      const registry = { getProvider: jest.fn().mockReturnValue(provider) } as unknown as StorageProviderRegistry;
      const poolRoutingFactory = { getStrategy: jest.fn().mockReturnValue({ selectMember }) } as unknown as PoolRoutingFactory;
      service = new ObjectsService(prisma as unknown as PrismaService, registry, poolRoutingFactory);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(provider.isFolderUsable).toHaveBeenCalledWith('trashed-pool-folder-id', expect.any(Object));
      expect(prisma.bucketFolderRef.deleteMany).toHaveBeenCalledWith({
        where: { bucketId, providerIntegrationId: 'pool-integration-id', folderId: 'trashed-pool-folder-id' }
      });
      expect(prisma.bucketFolderRef.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          bucketId,
          providerIntegrationId: 'pool-integration-id',
          folderId: 'drive-folder-id'
        })
      }));
    });

    it('handles race condition on BucketFolderRef create by falling back to findUniqueOrThrow', async () => {
      const poolBucket = {
        ...bucket,
        providerIntegrationId: null,
        providerIntegration: null,
        storagePoolId: 'pool-id',
        storagePool: {
          strategy: 'ROUND_ROBIN',
          members: [{
            id: 'member-id',
            providerIntegrationId: 'pool-integration-id',
            weight: 1,
            roundRobinIndex: 0,
            providerIntegration: {
              id: 'pool-integration',
              status: ProviderIntegrationStatus.CONNECTED,
              displayName: null,
              provider: Provider.GOOGLE_DRIVE,
              encryptedAccessToken: 'encrypted-access',
              encryptedRefreshToken: null,
              tokenExpiresAt: null
            }
          }]
        }
      };
      prisma.bucket.findFirst.mockResolvedValue(poolBucket);

      const p2002Error = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.0.0',
        meta: { target: ['bucket_id', 'provider_integration_id'] }
      });
      prisma.bucketFolderRef.create.mockRejectedValue(p2002Error);
      prisma.bucketFolderRef.findUniqueOrThrow.mockResolvedValue({ folderId: 'race-folder-id' });

      const selectMember = jest.fn().mockResolvedValue({
        memberId: 'member-id',
        providerIntegrationId: 'pool-integration-id',
        encryptedAccessToken: 'encrypted-access',
        encryptedRefreshToken: null,
        tokenExpiresAt: null
      });
      const registry = { getProvider: jest.fn().mockReturnValue(provider) } as unknown as StorageProviderRegistry;
      const poolRoutingFactory = { getStrategy: jest.fn().mockReturnValue({ selectMember }) } as unknown as PoolRoutingFactory;
      service = new ObjectsService(prisma as unknown as PrismaService, registry, poolRoutingFactory);

      await service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile);

      expect(prisma.bucketFolderRef.findUniqueOrThrow).toHaveBeenCalled();
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({
        parentFolderId: 'race-folder-id'
      }));
    });

    it('does not create StorageObject when Drive folder resolution fails', async () => {
      provider.findOrCreateFolder.mockRejectedValue(new BadGatewayException('Drive error'));

      await expect(
        service.uploadObject(apiKey, bucketId, { key: 'photo.png' }, uploadFile)
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(prisma.storageObject.create).not.toHaveBeenCalled();
    });
  });

  describe('listagem paginada e por pastas', () => {
    it('devolve nextCursor quando há mais itens e aceita o cursor na página seguinte', async () => {
      prisma.storageObject.findMany.mockResolvedValue([
        persistedObject({ id: 'b', key: 'b.jpg' }),
        persistedObject({ id: 'a', key: 'a.jpg' })
      ]);

      const first = await service.listObjects(apiKey, bucketId, { limit: '1' });

      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).not.toBeNull();

      prisma.storageObject.findMany.mockResolvedValue([persistedObject({ id: 'a', key: 'a.jpg' })]);
      const second = await service.listObjects(apiKey, bucketId, { limit: '1', cursor: first.nextCursor! });

      expect(prisma.storageObject.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: 'b' } }] })
        })
      );
      expect(second.nextCursor).toBeNull();
    });

    it('lista subpastas e arquivos diretos do prefixo com delimiter=/', async () => {
      const queryRaw = jest
        .fn()
        .mockResolvedValueOnce([{ name: '2026' }, { name: '2025' }])
        .mockResolvedValueOnce([{ id: 'object-id' }]);
      (prisma as unknown as { $queryRaw: jest.Mock }).$queryRaw = queryRaw;
      prisma.storageObject.findMany.mockResolvedValue([persistedObject({ key: 'images/capa.jpg' })]);

      const response = await service.listObjects(apiKey, bucketId, { prefix: 'images/', delimiter: '/' });

      expect(response.folders).toEqual(['images/2026/', 'images/2025/']);
      expect(response.items.map((item) => item.key)).toEqual(['images/capa.jpg']);
      expect(response.nextCursor).toBeNull();
    });

    it('rejeita cursor inválido e delimitador diferente de /', async () => {
      await expect(service.listObjects(apiKey, bucketId, { cursor: '%%%' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.listObjects(apiKey, bucketId, { delimiter: '|' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('inclui URL assinada por item na listagem do painel', async () => {
      prisma.storageObject.findMany.mockResolvedValue([persistedObject({ id: 'object-id' })]);

      const response = await service.listObjects(
        { projectId: 'project-id', apiKeyId: null, userId: 'owner-id' },
        bucketId,
        {},
        { includeDownloadUrls: true }
      );

      expect(response.items[0]?.downloadUrl).toMatch(/^\/buckets\/bucket-id\/objects\/object-id\/download\?token=/);
      expect(prisma.operationLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ apiKeyId: null, userId: 'owner-id' }) })
      );
    });
  });

  describe('proteções da conexão', () => {
    const uploadFile = { originalname: 'a.png', mimetype: 'image/png', size: 4, buffer: Buffer.from('file') } as Express.Multer.File;

    it('registra em todo objeto a conexão onde ele foi gravado', async () => {
      prisma.storageObject.findFirst.mockResolvedValue(null);
      prisma.storageObject.create.mockResolvedValue({ id: 'object-id' });
      provider.uploadObject.mockResolvedValue({ providerFileId: 'f', fileName: 'a.png', contentType: 'image/png', sizeBytes: 4 });
      prisma.storageObject.update.mockResolvedValue(persistedObject({}));
      prisma.bucket.findFirst.mockResolvedValue({ ...bucket, providerRootRef: 'cached-folder-id' });

      await service.uploadObject(apiKey, bucketId, { key: 'a.png' }, uploadFile);

      expect(prisma.storageObject.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ resolvedIntegrationId: integrationId }) })
      );
    });

    it('bloqueia o envio quando a conexão do bucket está revogada', async () => {
      prisma.bucket.findFirst.mockResolvedValue({
        ...bucket,
        providerIntegration: { ...bucket.providerIntegration, status: ProviderIntegrationStatus.REVOKED }
      });

      await expect(service.uploadObject(apiKey, bucketId, { key: 'a.png' }, uploadFile)).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(provider.uploadObject).not.toHaveBeenCalled();
    });

    it('bloqueia o download de arquivo guardado numa conexão com erro', async () => {
      prisma.storageObject.findFirst.mockResolvedValue({
        provider: Provider.GOOGLE_DRIVE,
        providerFileId: 'file-id',
        resolvedIntegrationId: 'old-integration'
      });
      prisma.providerIntegration.findUniqueOrThrow.mockResolvedValue({
        ...bucket.providerIntegration,
        id: 'old-integration',
        status: ProviderIntegrationStatus.ERROR
      });

      await expect(service.downloadObject(apiKey, bucketId, 'object-id')).rejects.toBeInstanceOf(ConflictException);
      expect(provider.downloadObject).not.toHaveBeenCalled();
    });

    it('não recria pastas quando os tokens passaram a ser de outra conta Google', async () => {
      prisma.storageObject.findFirst.mockResolvedValue(null);
      prisma.bucket.findFirst.mockResolvedValue({ ...bucket, providerRootRef: 'pasta-original' });
      provider.isFolderUsable.mockResolvedValue(false);
      prisma.providerIntegration.findUniqueOrThrow.mockResolvedValue({ providerAccountId: 'conta-original' });
      provider.getAccountIdentity.mockResolvedValue({ accountId: 'conta-da-namorada', email: 'outra@example.com' });

      await expect(service.uploadObject(apiKey, bucketId, { key: 'a.png' }, uploadFile)).rejects.toBeInstanceOf(
        ConflictException
      );
      expect(provider.findOrCreateFolder).not.toHaveBeenCalled();
      expect(provider.createFolder).not.toHaveBeenCalled();
      expect(prisma.storageObject.create).not.toHaveBeenCalled();
    });
  });

  describe('envios simultâneos', () => {
    it('criam a pasta do bucket uma única vez e reaproveitam a mesma pasta', async () => {
      let storedRef: string | null = null;
      prisma.bucket.findFirst.mockImplementation(async () => ({ ...bucket, providerRootRef: storedRef }));
      prisma.bucket.update.mockImplementation(async ({ data }: { data: { providerRootRef?: string | null } }) => {
        if ('providerRootRef' in data) storedRef = data.providerRootRef ?? null;
        return { id: bucketId };
      });
      provider.findOrCreateFolder.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve('drive-folder-id'), 20))
      );
      prisma.storageObject.findFirst.mockResolvedValue(null);
      prisma.storageObject.create.mockResolvedValue({ id: 'object-id' });
      provider.uploadObject.mockResolvedValue({ providerFileId: 'f', fileName: 'a.png', contentType: 'image/png', sizeBytes: 4 });
      prisma.storageObject.update.mockResolvedValue(persistedObject({}));
      const file = { originalname: 'a.png', mimetype: 'image/png', size: 4, buffer: Buffer.from('file') } as Express.Multer.File;

      await Promise.all([
        service.uploadObject(apiKey, bucketId, { key: 'a.png' }, file),
        service.uploadObject(apiKey, bucketId, { key: 'b.png' }, file),
        service.uploadObject(apiKey, bucketId, { key: 'c.png' }, file)
      ]);

      expect(provider.findOrCreateFolder).toHaveBeenCalledTimes(1);
      expect(provider.createFolder).toHaveBeenCalledTimes(1);
      expect(provider.uploadObject).toHaveBeenCalledTimes(3);
      for (const call of provider.uploadObject.mock.calls) {
        expect(call[0]).toEqual(expect.objectContaining({ parentFolderId: 'drive-folder-id' }));
      }
    });
  });

  describe('signDownloadUrl', () => {
    it('generates a signed download URL for an available object', async () => {
      prisma.storageObject.findFirst.mockResolvedValue(persistedObject({ id: 'obj-123' }));

      const result = await service.signDownloadUrl(apiKey, bucketId, 'obj-123', 900);

      expect(result.token).toBeDefined();
      expect(result.url).toContain(`/buckets/${bucketId}/objects/obj-123/download?token=`);
      expect(result.expiresInSeconds).toBe(900);
    });

    it('rejects signDownloadUrl when object is not found', async () => {
      prisma.storageObject.findFirst.mockResolvedValue(null);

      await expect(service.signDownloadUrl(apiKey, bucketId, 'missing-obj')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('horizon filters, connection info, and batchDeleteObjects', () => {
    it('filters by query and contentType and includes resolved connection info when requested', async () => {
      prisma.storageObject.findMany.mockResolvedValue([
        {
          ...persistedObject({ id: 'img-1', key: 'fotos/sol.png' }),
          resolvedIntegration: {
            id: integrationId,
            displayName: 'Drive Principal',
            providerAccountEmail: 'owner@example.com'
          }
        }
      ]);

      const result = await service.listObjects(
        apiKey,
        bucketId,
        { q: 'sol', contentType: 'image/', delimiter: '/' },
        { includeDownloadUrls: true, includeConnectionInfo: true }
      );

      expect(prisma.storageObject.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            contentType: { startsWith: 'image/' },
            OR: expect.any(Array)
          })
        })
      );
      expect(result.items[0]).toMatchObject({
        id: 'img-1',
        resolvedConnectionId: integrationId,
        resolvedConnectionName: 'Drive Principal',
        resolvedConnectionEmail: 'owner@example.com'
      });
    });

    it('deletes multiple objects and reports partial failures cleanly', async () => {
      prisma.storageObject.findFirst
        .mockResolvedValueOnce({
          provider: Provider.GOOGLE_DRIVE,
          providerFileId: 'pf-1',
          resolvedIntegrationId: null,
          status: StorageObjectStatus.AVAILABLE
        })
        .mockResolvedValueOnce(null);
      prisma.storageObject.update.mockResolvedValue({ id: 'obj-1' });
      provider.deleteObject.mockResolvedValue(undefined);

      const res = await service.batchDeleteObjects(apiKey, bucketId, ['obj-1', 'obj-missing']);

      expect(res.deletedIds).toEqual(['obj-1']);
      expect(res.failed).toHaveLength(1);
      expect(res.failed[0]!.id).toBe('obj-missing');
    });
  });

  describe('keyed operations (S3 interface)', () => {
    const access = { projectId: apiKey.projectId, apiKeyId: apiKey.apiKeyId, userId: null };
    const keyed = {
      id: 'new-object-id',
      key: 'backups/db.sql.gz',
      sizeBytes: BigInt(5),
      etag: 'md5hex',
      checksumSha256: 'sha',
      contentType: 'application/gzip',
      userMetadata: { mtime: '1' },
      createdAt,
      updatedAt: createdAt
    };
    const input = {
      key: 'backups/db.sql.gz',
      fileName: 'db.sql.gz',
      contentType: 'application/gzip',
      sizeBytes: 5,
      createReadStream: () => Readable.from([Buffer.from('hello')]),
      checksumSha256: 'sha',
      etag: 'md5hex',
      userMetadata: { mtime: '1' }
    };

    it('stores from a source, then removes older versions of the same key', async () => {
      prisma.storageObject.create.mockResolvedValue({ id: 'new-object-id' });
      provider.uploadObject.mockResolvedValue({ providerFileId: 'drive-file', fileName: 'db.sql.gz', contentType: 'application/gzip', sizeBytes: 5 });
      prisma.storageObject.update.mockResolvedValue(keyed);
      prisma.storageObject.findMany.mockResolvedValue([
        { id: 'old-object-id', providerFileId: 'old-drive-file' },
        { id: 'failed-object-id', providerFileId: null }
      ]);
      prisma.storageObject.findFirst.mockResolvedValue({
        provider: Provider.GOOGLE_DRIVE,
        providerFileId: 'old-drive-file',
        resolvedIntegrationId: null,
        status: StorageObjectStatus.AVAILABLE
      });

      const stored = await service.storeObjectFromSource(access, bucketId, input);

      expect(stored).toBe(keyed);
      expect(prisma.storageObject.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ key: input.key, etag: 'md5hex', userMetadata: { mtime: '1' }, status: StorageObjectStatus.PENDING })
        })
      );
      expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({ parentFolderId: 'drive-folder-id', sizeBytes: 5 }));
      expect(prisma.storageObject.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ key: input.key, id: { not: 'new-object-id' } }) })
      );
      expect(provider.deleteObject).toHaveBeenCalledWith(expect.objectContaining({ providerFileId: 'old-drive-file' }));
      expect(prisma.storageObject.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'failed-object-id' }, data: expect.objectContaining({ status: StorageObjectStatus.DELETED }) })
      );
    });

    it('hides an old version even when deleting it on Drive fails', async () => {
      prisma.storageObject.findMany.mockResolvedValue([{ id: 'old-object-id', providerFileId: 'old-drive-file' }]);
      prisma.storageObject.findFirst.mockResolvedValue({
        provider: Provider.GOOGLE_DRIVE,
        providerFileId: 'old-drive-file',
        resolvedIntegrationId: null,
        status: StorageObjectStatus.AVAILABLE
      });
      provider.deleteObject.mockRejectedValue(new BadGatewayException('drive down'));

      await service.deleteObjectsByKey(access, bucketId, input.key);

      expect(prisma.storageObject.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { id: 'old-object-id' }, data: expect.objectContaining({ status: StorageObjectStatus.DELETED }) })
      );
    });

    it('marks the new version failed and keeps older ones when the Drive upload fails', async () => {
      prisma.storageObject.create.mockResolvedValue({ id: 'new-object-id' });
      provider.uploadObject.mockRejectedValue(new BadGatewayException('quota'));

      await expect(service.storeObjectFromSource(access, bucketId, { ...input, userMetadata: null })).rejects.toThrow(BadGatewayException);

      expect(prisma.storageObject.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'new-object-id' }, data: { status: StorageObjectStatus.FAILED } })
      );
      expect(prisma.storageObject.findMany).not.toHaveBeenCalled();
      expect(prisma.operationLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ operation: OperationType.UPLOAD, status: OperationStatus.FAILED }) })
      );
    });

    describe('Drive subfolders from the key prefix', () => {
      const storeWithKey = (key: string) =>
        service.storeObjectFromSource(access, bucketId, { ...input, key, fileName: key.split('/').at(-1)! });

      beforeEach(() => {
        prisma.storageObject.create.mockResolvedValue({ id: 'new-object-id' });
        provider.uploadObject.mockResolvedValue({ providerFileId: 'drive-file', fileName: 'db.sql.gz', contentType: 'application/gzip', sizeBytes: 5 });
        prisma.storageObject.update.mockResolvedValue(keyed);
        prisma.storageObject.findMany.mockResolvedValue([]);
        provider.findOrCreateFolder.mockImplementation((name: string, _creds: unknown, parent?: string) =>
          Promise.resolve(`${parent}>${name}`)
        );
      });

      const uploadedParent = () => (provider.uploadObject.mock.calls.at(-1)![0] as { parentFolderId: string }).parentFolderId;

      it('creates each level of the prefix inside the bucket folder and uploads into the deepest one', async () => {
        await storeWithKey('bolao/production/db.sql.gz');

        const bucketFolder = uploadedParent().replace(/>bolao>production$/, '');
        expect(uploadedParent()).toBe(`${bucketFolder}>bolao>production`);
        expect(provider.findOrCreateFolder).toHaveBeenCalledWith('bolao', expect.any(Object), bucketFolder);
        expect(provider.findOrCreateFolder).toHaveBeenCalledWith('production', expect.any(Object), `${bucketFolder}>bolao`);
        expect(provider.uploadObject).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'db.sql.gz' }));
      });

      it('keeps a key without "/" directly in the bucket folder', async () => {
        await storeWithKey('db.sql.gz');

        expect(provider.findOrCreateFolder).not.toHaveBeenCalledWith('db.sql.gz', expect.anything(), expect.anything());
        expect(uploadedParent()).not.toContain('>db.sql.gz');
      });

      it('ignores empty segments such as a leading or doubled "/"', async () => {
        await storeWithKey('/bolao//db.sql.gz');

        expect(uploadedParent()).toMatch(/>bolao$/);
        expect(provider.findOrCreateFolder).not.toHaveBeenCalledWith('', expect.anything(), expect.anything());
      });

      it('reuses the cached folder after checking it is still usable', async () => {
        await storeWithKey('bolao/production/a.sql.gz');
        const first = uploadedParent();
        provider.findOrCreateFolder.mockClear();
        provider.isFolderUsable.mockClear();

        await storeWithKey('bolao/production/b.sql.gz');

        expect(uploadedParent()).toBe(first);
        expect(provider.isFolderUsable).toHaveBeenCalledWith(first, expect.any(Object));
        expect(provider.findOrCreateFolder).not.toHaveBeenCalledWith('production', expect.anything(), expect.anything());
      });

      it('resolves the path again when the cached folder was trashed', async () => {
        await storeWithKey('bolao/production/a.sql.gz');
        const first = uploadedParent();
        provider.isFolderUsable.mockImplementation((id: string) => Promise.resolve(id !== first));
        provider.findOrCreateFolder.mockImplementation((name: string, _creds: unknown, parent?: string) =>
          Promise.resolve(name === 'production' ? `${parent}>production-new` : `${parent}>${name}`)
        );

        await storeWithKey('bolao/production/b.sql.gz');

        expect(uploadedParent()).toMatch(/>bolao>production-new$/);
      });

      it('resolves a shared level for simultaneous uploads with different prefixes', async () => {
        await Promise.all([storeWithKey('bolao/production/a.sql.gz'), storeWithKey('bolao/hml/b.sql.gz')]);

        const bolaoCalls = provider.findOrCreateFolder.mock.calls.filter(([name]) => name === 'bolao');
        expect(bolaoCalls).toHaveLength(2);
        const parents = provider.uploadObject.mock.calls.map(([arg]) => (arg as { parentFolderId: string }).parentFolderId);
        expect(parents.some((p) => p.endsWith('>bolao>production'))).toBe(true);
        expect(parents.some((p) => p.endsWith('>bolao>hml'))).toBe(true);
      });
    });

    it('finds buckets and the newest available version by key', async () => {
      Object.assign(prisma.bucket, {
        findMany: jest.fn().mockResolvedValue([{ id: bucketId, name: 'dokploy', createdAt }])
      });
      prisma.bucket.findFirst.mockResolvedValueOnce({ id: bucketId, name: 'dokploy', createdAt });
      prisma.storageObject.findFirst.mockResolvedValue(keyed);

      await expect(service.findBucketByName(apiKey.projectId, 'dokploy')).resolves.toEqual({ id: bucketId, name: 'dokploy', createdAt });
      await expect(service.listProjectBuckets(apiKey.projectId)).resolves.toHaveLength(1);
      await expect(service.findAvailableObjectByKey(apiKey.projectId, bucketId, keyed.key)).resolves.toBe(keyed);
      expect(prisma.storageObject.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ key: keyed.key, status: StorageObjectStatus.AVAILABLE }), orderBy: { createdAt: 'desc' } })
      );
    });

    it('lists available objects in binary key order and maps raw rows', async () => {
      const queryRaw = jest.fn().mockResolvedValue([
        {
          id: 'a',
          key: 'backups/a',
          size_bytes: BigInt(3),
          etag: null,
          checksum_sha256: null,
          content_type: 'text/plain',
          user_metadata: null,
          created_at: createdAt,
          updated_at: createdAt
        }
      ]);
      Object.assign(prisma, { $queryRaw: queryRaw });

      const rows = await service.listAvailableObjectsByKey(apiKey.projectId, bucketId, { prefix: 'backups/', startAfter: 'backups/0', limit: 10 });
      await service.listAvailableObjectsByKey(apiKey.projectId, bucketId, { prefix: '', startAfter: null, limit: 10 });

      expect(rows).toEqual([expect.objectContaining({ id: 'a', key: 'backups/a', sizeBytes: BigInt(3), contentType: 'text/plain' })]);
      expect((queryRaw.mock.calls[0]![0] as Prisma.Sql).sql).toContain('COLLATE "C"');
      await service.recordListOperation(access, bucketId);
      expect(prisma.operationLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ operation: OperationType.LIST }) })
      );
    });

    it('opens object content with a byte range and logs the download', async () => {
      const driveProvider = provider as unknown as Record<string, jest.Mock>;
      driveProvider.downloadDriveFile = jest.fn().mockResolvedValue({
        stream: Readable.from([Buffer.from('ell')]),
        contentType: 'text/plain',
        fileName: 'x',
        sizeBytes: 5,
        partial: { contentRange: 'bytes 1-3/5', contentLength: 3 }
      });
      prisma.storageObject.findFirst.mockResolvedValue({
        provider: Provider.GOOGLE_DRIVE,
        providerFileId: 'drive-file',
        resolvedIntegrationId: null
      });

      const content = await service.openObjectContent(access, bucketId, keyed, 'bytes=1-3');

      expect(content.partial).toEqual({ contentRange: 'bytes 1-3/5', contentLength: 3 });
      expect(driveProvider.downloadDriveFile).toHaveBeenCalledWith(
        expect.objectContaining({ provider: Provider.GOOGLE_DRIVE }),
        expect.objectContaining({ providerFileId: 'drive-file', sizeBytes: 5 }),
        { range: 'bytes=1-3' }
      );

      driveProvider.downloadDriveFile.mockResolvedValueOnce({ stream: Readable.from([]), contentType: 'text/plain', fileName: 'x', sizeBytes: 5 });
      await expect(service.openObjectContent(access, bucketId, keyed)).resolves.toEqual({ stream: expect.any(Readable) });
    });
  });
});

function persistedObject(overrides: Partial<{ id: string; key: string; providerFileId: string }>) {
  return {
    id: overrides.id ?? 'object-id',
    projectId: 'project-id',
    bucketId: 'bucket-id',
    key: overrides.key ?? 'file.txt',
    providerFileId: overrides.providerFileId ?? 'provider-file-id',
    fileName: 'user.png',
    contentType: 'image/png',
    sizeBytes: BigInt(4),
    checksumSha256: 'checksum',
    status: StorageObjectStatus.AVAILABLE,
    createdAt,
    updatedAt: createdAt
  };
}
