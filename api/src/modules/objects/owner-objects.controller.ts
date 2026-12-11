import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse
} from '@nestjs/swagger';
import { StorageObjectStatus } from '@prisma/client';
import { CurrentUserContext } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/types';
import { PrismaService } from '../prisma/prisma.service';
import {
  BatchDeleteObjectsRequestDto,
  BatchDeleteObjectsResponseDto
} from './dto/batch-delete-objects-request.dto';
import { ObjectListResponseDto } from './dto/object-list-response.dto';
import { SignedDownloadUrlResponseDto } from './dto/signed-download-url-response.dto';
import { StorageObjectResponseDto } from './dto/storage-object-response.dto';
import { UploadObjectRequestDto } from './dto/upload-object-request.dto';
import { ObjectAccessContext, ObjectsService } from './objects.service';
import { UploadCleanupInterceptor } from './upload-cleanup.interceptor';
import { UploadProblemDetailsFilter } from './upload-problem-details.filter';

/**
 * Arquivos dos buckets para o dono do projeto, autenticado no painel (JWT) — sem precisar de chave de API.
 */
@ApiTags('Objects (painel)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/buckets/:bucketId/objects')
export class OwnerObjectsController {
  constructor(
    private readonly objectsService: ObjectsService,
    private readonly prisma: PrismaService
  ) {}

  @Get()
  @ApiQuery({ name: 'prefix', required: false, description: 'Pasta atual, ex.: "images/2026/"' })
  @ApiQuery({ name: 'delimiter', required: false, description: 'Use "/" para navegar por pastas' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: '1 a 200 (padrão 50)' })
  @ApiQuery({ name: 'q', required: false, description: 'Busca por chave ou nome de arquivo' })
  @ApiQuery({ name: 'contentType', required: false, description: 'Filtro por tipo MIME ou prefixo (ex.: image/)' })
  @ApiQuery({ name: 'status', required: false, enum: StorageObjectStatus })
  @ApiOkResponse({ type: ObjectListResponseDto, description: 'Itens trazem downloadUrl relativo à base da API.' })
  @ApiUnauthorizedResponse({ description: 'Invalid or missing bearer token' })
  async listObjects(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bucketId', ParseUUIDPipe) bucketId: string,
    @Query('prefix') prefix?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
    @Query('delimiter') delimiter?: string,
    @Query('q') q?: string,
    @Query('contentType') contentType?: string,
    @Query('status') status?: StorageObjectStatus
  ): Promise<ObjectListResponseDto> {
    const access = await this.ownerAccess(user, projectId);
    return this.objectsService.listObjects(
      access,
      bucketId,
      { prefix, limit, cursor, delimiter, q, contentType, status },
      { includeDownloadUrls: true, includeConnectionInfo: true }
    );
  }

  @Post('batch-delete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BatchDeleteObjectsResponseDto })
  async batchDeleteObjects(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bucketId', ParseUUIDPipe) bucketId: string,
    @Body() body: BatchDeleteObjectsRequestDto
  ): Promise<BatchDeleteObjectsResponseDto> {
    const access = await this.ownerAccess(user, projectId);
    return this.objectsService.batchDeleteObjects(access, bucketId, body.objectIds);
  }

  @Post(':objectId/sign-download')
  @ApiQuery({ name: 'expiresIn', required: false, description: 'Segundos até expirar (60 a 86400)' })
  @ApiOkResponse({ type: SignedDownloadUrlResponseDto })
  async signDownloadUrl(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bucketId', ParseUUIDPipe) bucketId: string,
    @Param('objectId', ParseUUIDPipe) objectId: string,
    @Query('expiresIn') expiresIn?: string
  ): Promise<SignedDownloadUrlResponseDto> {
    const access = await this.ownerAccess(user, projectId);
    const parsedExpiresIn = expiresIn ? parseInt(expiresIn, 10) : undefined;
    return this.objectsService.signDownloadUrl(access, bucketId, objectId, parsedExpiresIn);
  }

  @Post()
  @UseInterceptors(UploadCleanupInterceptor, FileInterceptor('file'))
  @UseFilters(UploadProblemDetailsFilter)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['key', 'file'],
      properties: { key: { type: 'string' }, file: { type: 'string', format: 'binary' } }
    }
  })
  @ApiCreatedResponse({ type: StorageObjectResponseDto })
  async uploadObject(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bucketId', ParseUUIDPipe) bucketId: string,
    @Body() request: UploadObjectRequestDto,
    @UploadedFile() file: Express.Multer.File
  ): Promise<StorageObjectResponseDto> {
    const access = await this.ownerAccess(user, projectId);
    return this.objectsService.uploadObject(access, bucketId, request, file);
  }

  @Delete(':objectId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Arquivo excluído do Drive e marcado como removido' })
  async deleteObject(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('bucketId', ParseUUIDPipe) bucketId: string,
    @Param('objectId', ParseUUIDPipe) objectId: string
  ): Promise<void> {
    const access = await this.ownerAccess(user, projectId);
    await this.objectsService.deleteObject(access, bucketId, objectId);
  }

  private async ownerAccess(user: CurrentUser, projectId: string): Promise<ObjectAccessContext> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerUserId: user.id },
      select: { id: true }
    });

    if (!project) {
      throw new NotFoundException('Projeto não encontrado');
    }

    return { projectId: project.id, apiKeyId: null, userId: user.id };
  }
}
