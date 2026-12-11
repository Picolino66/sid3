import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { Observable, of } from 'rxjs';
import { SID3_API_BASE_URL } from '../api/api.config';

export interface UniversalSearchResult {
  query: string;
  projects: Array<{ id: string; name: string; slug: string }>;
  connections: Array<{ id: string; displayName: string | null; providerAccountEmail: string | null; status: string }>;
  buckets: Array<{ id: string; projectId: string; projectName: string; name: string; objectCount: number }>;
  pools: Array<{ id: string; projectId: string; projectName: string; name: string; strategy: string; memberCount: number }>;
  objects: Array<{
    id: string;
    projectId: string;
    bucketId: string;
    bucketName: string;
    key: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    status: string;
  }>;
  driveFiles: Array<{
    providerFileId: string;
    connectionId: string;
    connectionName: string;
    name: string;
    mimeType: string;
    isFolder: boolean;
    parentFileId: string | null;
  }>;
  apiKeys: Array<{ id: string; projectId: string; projectName: string; name: string; prefix: string; isRevoked: boolean }>;
  shareLinks: Array<{ id: string; name: string | null; accessCount: number; isActive: boolean }>;
}

export interface CommandEntry {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: string;
  keywords?: string;
  shortcut?: string;
  action: () => void;
}

@Injectable({ providedIn: 'root' })
export class UniversalCommandService {
  private readonly http = inject(HttpClient, { optional: true });
  private readonly apiBaseUrl = inject(SID3_API_BASE_URL, { optional: true }) ?? 'http://localhost:3000/api/v1';

  readonly isOpen = signal(false);
  readonly initialQuery = signal('');

  open(seedQuery = ''): void {
    this.initialQuery.set(seedQuery);
    this.isOpen.set(true);
  }

  close(): void {
    this.isOpen.set(false);
  }

  toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  searchRemote(query: string, projectId?: string | null): Observable<UniversalSearchResult> {
    const trimmed = query.trim();
    if (!trimmed || !this.http) {
      return of({
        query: trimmed,
        projects: [],
        connections: [],
        buckets: [],
        pools: [],
        objects: [],
        driveFiles: [],
        apiKeys: [],
        shareLinks: []
      });
    }
    let params = new HttpParams().set('q', trimmed).set('limit', '5');
    if (projectId) params = params.set('projectId', projectId);
    return this.http.get<UniversalSearchResult>(`${this.apiBaseUrl}/search`, { params });
  }

  filterCommands(commands: CommandEntry[], rawQuery: string): CommandEntry[] {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((cmd) => {
      const haystack = `${cmd.title} ${cmd.subtitle ?? ''} ${cmd.group} ${cmd.keywords ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }
}
