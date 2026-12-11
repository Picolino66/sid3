import { HttpEvent, HttpEventType } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import { ObjectsService } from '../../features/files/objects.service';
import { StorageObject } from '../../features/files/storage-object.models';
import { toApiErrorMessage } from '../api/api-error';
import { NotificationService } from '../notifications/notification.service';

export type TransferStatus = 'queued' | 'active' | 'completed' | 'failed' | 'cancelled';

export interface TransferItem {
  id: string;
  kind: 'upload' | 'download';
  projectId: string;
  bucketId: string;
  bucketName: string;
  key: string;
  fileName: string;
  sizeBytes: number;
  loadedBytes: number;
  /** Nulo indica progresso indeterminado honesto (ex.: streaming sem Content-Length). */
  percent: number | null;
  status: TransferStatus;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
  fileRef?: File;
}

export interface TransferUploadInput {
  projectId: string;
  bucketId: string;
  bucketName: string;
  prefix: string;
  files: File[];
}

export interface TransferAdapter {
  uploadObjectWithProgress(
    projectId: string,
    bucketId: string,
    key: string,
    file: File
  ): { subscribe: (observer: { next?: (e: HttpEvent<StorageObject>) => void; error?: (e: unknown) => void }) => Subscription };
}

/**
 * Central global e persistente de transferências da sessão.
 * Permite navegar pelo SID3 sem perder acompanhamento, cancelamento ou nova tentativa de envios.
 */
@Injectable({ providedIn: 'root' })
export class TransferCenterService {
  private readonly objectsService = inject(ObjectsService, { optional: true });
  private readonly notifications = inject(NotificationService, { optional: true });
  private adapterOverride: TransferAdapter | null = null;

  readonly items = signal<TransferItem[]>([]);
  readonly drawerOpen = signal(false);

  private readonly activeSubscriptions = new Map<string, Subscription>();
  private readonly completedSubject = new Subject<TransferItem>();
  readonly completed$ = this.completedSubject.asObservable();

  readonly activeItems = computed(() =>
    this.items().filter((item) => item.status === 'queued' || item.status === 'active')
  );
  readonly activeCount = computed(() => this.activeItems().length);
  readonly hasFailures = computed(() => this.items().some((item) => item.status === 'failed'));
  readonly aggregatePercent = computed<number | null>(() => {
    const active = this.activeItems();
    if (active.length === 0) return null;
    const total = active.reduce((sum, item) => sum + item.sizeBytes, 0);
    if (total <= 0) return null;
    const loaded = active.reduce((sum, item) => sum + item.loadedBytes, 0);
    return Math.min(100, Math.round((loaded / total) * 100));
  });

  setAdapterForTesting(adapter: TransferAdapter): void {
    this.adapterOverride = adapter;
  }

  enqueueUploads(input: TransferUploadInput): void {
    const cleanPrefix = input.prefix.replace(/^\/+/, '');
    const normalizedPrefix = cleanPrefix && !cleanPrefix.endsWith('/') ? `${cleanPrefix}/` : cleanPrefix;

    const created: TransferItem[] = input.files.map((file) => ({
      id: createTransferId(),
      kind: 'upload',
      projectId: input.projectId,
      bucketId: input.bucketId,
      bucketName: input.bucketName,
      key: `${normalizedPrefix}${file.name}`,
      fileName: file.name,
      sizeBytes: file.size,
      loadedBytes: 0,
      percent: 0,
      status: 'queued',
      errorMessage: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      fileRef: file
    }));

    if (created.length === 0) return;

    this.items.update((list) => [...created, ...list]);
    this.drawerOpen.set(true);
    this.pumpQueue();
  }

  trackIndeterminateDownload(meta: {
    projectId: string;
    bucketId: string;
    bucketName: string;
    fileName: string;
    sizeBytes?: number;
  }): string {
    const id = createTransferId();
    const item: TransferItem = {
      id,
      kind: 'download',
      projectId: meta.projectId,
      bucketId: meta.bucketId,
      bucketName: meta.bucketName,
      key: meta.fileName,
      fileName: meta.fileName,
      sizeBytes: meta.sizeBytes ?? 0,
      loadedBytes: 0,
      percent: null,
      status: 'active',
      errorMessage: null,
      startedAt: new Date().toISOString(),
      completedAt: null
    };
    this.items.update((list) => [item, ...list]);
    return id;
  }

  finishTrackedDownload(id: string, errorMessage?: string): void {
    this.patchItem(id, {
      status: errorMessage ? 'failed' : 'completed',
      percent: errorMessage ? null : 100,
      errorMessage: errorMessage ?? null,
      completedAt: new Date().toISOString()
    });
  }

  cancel(id: string): void {
    const sub = this.activeSubscriptions.get(id);
    if (sub) {
      sub.unsubscribe();
      this.activeSubscriptions.delete(id);
    }
    this.patchItem(id, {
      status: 'cancelled',
      errorMessage: 'Cancelado pelo usuário',
      completedAt: new Date().toISOString()
    });
    this.pumpQueue();
  }

  retry(id: string): void {
    const item = this.items().find((entry) => entry.id === id);
    if (!item || !item.fileRef) return;
    this.patchItem(id, {
      status: 'queued',
      loadedBytes: 0,
      percent: 0,
      errorMessage: null,
      completedAt: null
    });
    this.pumpQueue();
  }

  clearFinished(): void {
    this.items.update((list) => list.filter((item) => item.status === 'queued' || item.status === 'active'));
  }

  toggleDrawer(): void {
    this.drawerOpen.update((open) => !open);
  }

  private pumpQueue(): void {
    const adapter = this.adapterOverride ?? this.objectsService;
    if (!adapter) return;

    const current = this.items();
    const activeUploads = current.filter((item) => item.kind === 'upload' && item.status === 'active').length;
    if (activeUploads >= 2) return;

    const nextQueued = current
      .slice()
      .reverse()
      .find((item) => item.kind === 'upload' && item.status === 'queued' && item.fileRef);
    if (!nextQueued || !nextQueued.fileRef) return;

    this.patchItem(nextQueued.id, { status: 'active', percent: 0 });

    const sub = adapter
      .uploadObjectWithProgress(nextQueued.projectId, nextQueued.bucketId, nextQueued.key, nextQueued.fileRef)
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress) {
            const loaded = event.loaded;
            const total = event.total ?? nextQueued.sizeBytes;
            const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : null;
            this.patchItem(nextQueued.id, { loadedBytes: loaded, percent });
          } else if (event.type === HttpEventType.Response) {
            this.activeSubscriptions.delete(nextQueued.id);
            const completedAt = new Date().toISOString();
            this.patchItem(nextQueued.id, {
              status: 'completed',
              loadedBytes: nextQueued.sizeBytes,
              percent: 100,
              completedAt,
              fileRef: undefined
            });
            const doneItem = this.items().find((entry) => entry.id === nextQueued.id);
            if (doneItem) this.completedSubject.next(doneItem);
            this.notifications?.success(`"${nextQueued.fileName}" enviado para ${nextQueued.bucketName}.`, 3500);
            this.pumpQueue();
          }
        },
        error: (error: unknown) => {
          this.activeSubscriptions.delete(nextQueued.id);
          const message = toApiErrorMessage(error);
          this.patchItem(nextQueued.id, {
            status: 'failed',
            errorMessage: message,
            completedAt: new Date().toISOString()
          });
          this.notifications?.error(`Falha ao enviar "${nextQueued.fileName}": ${message}`, 8000);
          this.pumpQueue();
        }
      });

    this.activeSubscriptions.set(nextQueued.id, sub);
    this.pumpQueue();
  }

  private patchItem(id: string, patch: Partial<TransferItem>): void {
    this.items.update((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }
}

function createTransferId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
