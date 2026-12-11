import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiQuery, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUserContext } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/types';
import { OperationLogResponseDto } from './dto/operation-log-response.dto';
import { OperationLogsService } from './operation-logs.service';

@ApiTags('Operation Logs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/logs')
export class OperationLogsController {
  constructor(private readonly operationLogsService: OperationLogsService) {}

  @Get()
  @ApiQuery({ name: 'limit', required: false, description: '1 a 200 (padrão 50)' })
  @ApiQuery({ name: 'status', required: false, enum: ['SUCCESS', 'FAILED'] })
  @ApiQuery({ name: 'operation', required: false })
  @ApiQuery({ name: 'bucketId', required: false })
  @ApiQuery({ name: 'requestId', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiOkResponse({ type: OperationLogResponseDto, isArray: true })
  @ApiUnauthorizedResponse({ description: 'Invalid or missing bearer token' })
  listLogs(
    @CurrentUserContext() user: CurrentUser,
    @Param('projectId') projectId: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('operation') operation?: string,
    @Query('bucketId') bucketId?: string,
    @Query('requestId') requestId?: string,
    @Query('q') q?: string
  ): Promise<OperationLogResponseDto[]> {
    return this.operationLogsService.listLogs(user.id, projectId, {
      limit,
      status,
      operation,
      bucketId,
      requestId,
      q
    });
  }
}
