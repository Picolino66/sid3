import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { SID3_API_BASE_URL } from '../../core/api/api.config';
import { OperationLog, OperationStatus, OperationType } from './operation-log.models';

export type ListLogsParams = {
  limit?: number;
  status?: OperationStatus | '';
  operation?: OperationType | '';
  bucketId?: string;
  requestId?: string;
  q?: string;
};

@Injectable({ providedIn: 'root' })
export class OperationLogsService {
  private readonly http = inject(HttpClient);
  private readonly apiBaseUrl = inject(SID3_API_BASE_URL);

  listLogs(projectId: string, params: number | ListLogsParams = 50): Observable<OperationLog[]> {
    const opts: ListLogsParams = typeof params === 'number' ? { limit: params } : params;
    let httpParams = new HttpParams().set('limit', String(opts.limit ?? 50));
    if (opts.status) httpParams = httpParams.set('status', opts.status);
    if (opts.operation) httpParams = httpParams.set('operation', opts.operation);
    if (opts.bucketId) httpParams = httpParams.set('bucketId', opts.bucketId);
    if (opts.requestId) httpParams = httpParams.set('requestId', opts.requestId);
    if (opts.q) httpParams = httpParams.set('q', opts.q);

    return this.http.get<OperationLog[]>(`${this.apiBaseUrl}/projects/${projectId}/logs`, {
      params: httpParams
    });
  }
}
