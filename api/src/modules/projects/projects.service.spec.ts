import { ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from './projects.service';

type UserDelegateMock = {
  findUnique: jest.Mock;
};

type ProjectDelegateMock = {
  create: jest.Mock;
  findMany: jest.Mock;
  findFirst: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
};

type StorageObjectDelegateMock = {
  count: jest.Mock;
};

describe(ProjectsService.name, () => {
  const ownerUserId = 'b760ab0c-3e82-46f4-b508-54f0b0f15cd0';
  const projectId = '937d53d7-13d5-4f3d-96e0-7e8fef3717ad';
  const createdAt = new Date('2026-05-24T12:30:00.000Z');

  let userDelegate: UserDelegateMock;
  let projectDelegate: ProjectDelegateMock;
  let storageObjectDelegate: StorageObjectDelegateMock;
  let service: ProjectsService;

  beforeEach(() => {
    userDelegate = { findUnique: jest.fn().mockResolvedValue({ id: ownerUserId }) };
    projectDelegate = {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn().mockResolvedValue({ id: projectId, name: 'Mídia Storage' }),
      update: jest.fn(),
      delete: jest.fn().mockResolvedValue({ id: projectId })
    };
    storageObjectDelegate = { count: jest.fn().mockResolvedValue(0) };

    const prisma = {
      user: userDelegate,
      project: projectDelegate,
      storageObject: storageObjectDelegate
    } as unknown as PrismaService;

    service = new ProjectsService(prisma);
  });

  it('creates a project for the authenticated owner with a normalized slug', async () => {
    projectDelegate.create.mockResolvedValue({
      id: projectId,
      name: 'Mídia Storage',
      slug: 'midia-storage',
      createdAt,
      _count: { connections: 0, buckets: 0 }
    });

    const response = await service.createProject(ownerUserId, { name: ' Mídia Storage ' });

    expect(projectDelegate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { ownerUserId, name: 'Mídia Storage', slug: 'midia-storage' }
      })
    );
    expect(response.slug).toBe('midia-storage');
  });

  it('falls back to "project" slug when name contains no ASCII alphanumerics', async () => {
    projectDelegate.create.mockResolvedValue({
      id: projectId,
      name: '---',
      slug: 'project',
      createdAt,
      _count: { connections: 0, buckets: 0 }
    });

    await service.createProject(ownerUserId, { name: '---' });
    expect(projectDelegate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ownerUserId, name: '---', slug: 'project' } })
    );
  });

  it('lists only projects owned by the authenticated user', async () => {
    projectDelegate.findMany.mockResolvedValue([
      { id: projectId, name: 'Image Storage', slug: 'image-storage', createdAt, _count: { connections: 1, buckets: 2 } }
    ]);

    const response = await service.listProjects(ownerUserId);

    expect(response).toEqual([
      { id: projectId, name: 'Image Storage', slug: 'image-storage', connectionCount: 1, bucketCount: 2, createdAt: createdAt.toISOString() }
    ]);
  });

  it('updates a project name and slug or throws ConflictException on duplicate', async () => {
    projectDelegate.update.mockResolvedValueOnce({
      id: projectId,
      name: 'Novo Nome',
      slug: 'novo-nome',
      createdAt,
      _count: { connections: 0, buckets: 0 }
    });

    const updated = await service.updateProject(ownerUserId, projectId, { name: 'Novo Nome' });
    expect(updated.slug).toBe('novo-nome');

    projectDelegate.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: 'test' })
    );
    await expect(service.updateProject(ownerUserId, projectId, { name: 'Duplicado' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes an empty project or blocks deletion when live objects exist', async () => {
    await service.deleteProject(ownerUserId, projectId);
    expect(projectDelegate.delete).toHaveBeenCalledWith({ where: { id: projectId } });

    storageObjectDelegate.count.mockResolvedValueOnce(2);
    await expect(service.deleteProject(ownerUserId, projectId)).rejects.toBeInstanceOf(ConflictException);
  });

  it('throws NotFoundException when project is not found', async () => {
    projectDelegate.findFirst.mockResolvedValue(null);
    await expect(service.findOwnedProject(ownerUserId, projectId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects duplicate slug on create and stale owner tokens', async () => {
    projectDelegate.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique', { code: 'P2002', clientVersion: 'test' })
    );
    await expect(service.createProject(ownerUserId, { name: 'Image Storage' })).rejects.toBeInstanceOf(ConflictException);

    userDelegate.findUnique.mockResolvedValueOnce(null);
    await expect(service.createProject(ownerUserId, { name: 'Image Storage' })).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
