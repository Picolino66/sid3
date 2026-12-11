import { Module } from '@nestjs/common';
import { StatsModule } from '../stats/stats.module';
import { ProjectConnectionsService } from './project-connections.service';
import { ProjectOverviewService } from './project-overview.service';
import { ProjectTopologyService } from './project-topology.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [StatsModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectConnectionsService, ProjectOverviewService, ProjectTopologyService],
  exports: [ProjectsService, ProjectConnectionsService]
})
export class ProjectsModule {}
