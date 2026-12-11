import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { SID3_API_BASE_URL } from '../../core/api/api.config';
import { ConnectionStorageSummary, ProjectStorageStats } from './stats.models';

@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly http = inject(HttpClient);
  private readonly apiBaseUrl = inject(SID3_API_BASE_URL);

  getProjectStorageStats(projectId: string, force = false): Observable<ProjectStorageStats> {
    return this.http.get<ProjectStorageStats>(`${this.apiBaseUrl}/projects/${projectId}/stats/storage`, {
      params: force ? { force: 'true' } : undefined
    });
  }

  getProjectConnectionsStats(projectId: string, force = false): Observable<ConnectionStorageSummary[]> {
    return this.http.get<ConnectionStorageSummary[]>(`${this.apiBaseUrl}/projects/${projectId}/stats/connections`, {
      params: force ? { force: 'true' } : undefined
    });
  }

  getConnectionStats(connectionId: string, force = false): Observable<ConnectionStorageSummary> {
    return this.http.get<ConnectionStorageSummary>(`${this.apiBaseUrl}/connections/${connectionId}/stats`, {
      params: force ? { force: 'true' } : undefined
    });
  }
}
