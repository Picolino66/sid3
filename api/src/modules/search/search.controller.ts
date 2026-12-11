import { Controller, Get, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiQuery, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentUserContext } from '../../common/auth/current-user.decorator';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { CurrentUser } from '../../common/auth/types';
import { UniversalSearchResponseDto } from './dto/universal-search-response.dto';
import { SearchService } from './search.service';

@ApiTags('Search')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @ApiQuery({ name: 'q', required: false, description: 'Termo de busca determinística' })
  @ApiQuery({ name: 'projectId', required: false, description: 'Escopo opcional de projeto (UUID)' })
  @ApiQuery({ name: 'limit', required: false, description: 'Itens por grupo (1 a 10, padrão 5)' })
  @ApiOkResponse({ type: UniversalSearchResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid or missing bearer token' })
  search(
    @CurrentUserContext() user: CurrentUser,
    @Query('q') q = '',
    @Query('projectId', new ParseUUIDPipe({ optional: true })) projectId?: string,
    @Query('limit') limit?: string
  ): Promise<UniversalSearchResponseDto> {
    return this.searchService.search(user.id, q, projectId, limit);
  }
}
