import { Injectable, signal } from '@angular/core';

export type WorkspaceDensity = 'compact' | 'default' | 'comfortable';
export type FilesViewMode = 'grid' | 'list' | 'compact';
export type StorageViewMode = 'canvas' | 'matrix';

export interface RecentResource {
  kind: 'bucket' | 'pool' | 'connection' | 'docs' | 'drive';
  id: string;
  label: string;
  route: string;
  queryParams?: Record<string, string>;
  visitedAt: string;
}

interface StoredPreferences {
  density: WorkspaceDensity;
  railCollapsed: boolean;
  filesViewMode: FilesViewMode;
  storageViewMode: StorageViewMode;
  recentResources: RecentResource[];
}

const PREFS_KEY = 'sid3.preferences';

const DEFAULT_PREFS: StoredPreferences = {
  density: 'default',
  railCollapsed: false,
  filesViewMode: 'list',
  storageViewMode: 'canvas',
  recentResources: []
};

/**
 * Preferências persistentes do ambiente de trabalho Horizon 2027:
 * densidade, estado da barra lateral, modos de visualização e recursos recentes.
 */
@Injectable({ providedIn: 'root' })
export class WorkspacePreferencesService {
  private readonly initial = readStoredPreferences();

  readonly density = signal<WorkspaceDensity>(this.initial.density);
  readonly railCollapsed = signal<boolean>(this.initial.railCollapsed);
  readonly filesViewMode = signal<FilesViewMode>(this.initial.filesViewMode);
  readonly storageViewMode = signal<StorageViewMode>(this.initial.storageViewMode);
  readonly recentResources = signal<RecentResource[]>(this.initial.recentResources);

  constructor() {
    this.applyDensity(this.density());
  }

  setDensity(density: WorkspaceDensity): void {
    this.density.set(density);
    this.applyDensity(density);
    this.persist();
  }

  cycleDensity(): WorkspaceDensity {
    const order: WorkspaceDensity[] = ['compact', 'default', 'comfortable'];
    const next = order[(order.indexOf(this.density()) + 1) % order.length] ?? 'default';
    this.setDensity(next);
    return next;
  }

  toggleRail(): void {
    this.railCollapsed.update((value) => !value);
    this.persist();
  }

  setFilesViewMode(mode: FilesViewMode): void {
    this.filesViewMode.set(mode);
    this.persist();
  }

  setStorageViewMode(mode: StorageViewMode): void {
    this.storageViewMode.set(mode);
    this.persist();
  }

  recordRecent(resource: Omit<RecentResource, 'visitedAt'>): void {
    const entry: RecentResource = { ...resource, visitedAt: new Date().toISOString() };
    this.recentResources.update((items) => {
      const filtered = items.filter((item) => !(item.kind === entry.kind && item.id === entry.id));
      return [entry, ...filtered].slice(0, 8);
    });
    this.persist();
  }

  private applyDensity(density: WorkspaceDensity): void {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-density', density);
    }
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: StoredPreferences = {
        density: this.density(),
        railCollapsed: this.railCollapsed(),
        filesViewMode: this.filesViewMode(),
        storageViewMode: this.storageViewMode(),
        recentResources: this.recentResources()
      };
      localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      /* armazenamento indisponível: vale apenas na sessão */
    }
  }
}

function readStoredPreferences(): StoredPreferences {
  if (typeof localStorage === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    return {
      density:
        parsed.density === 'compact' || parsed.density === 'default' || parsed.density === 'comfortable'
          ? parsed.density
          : DEFAULT_PREFS.density,
      railCollapsed: Boolean(parsed.railCollapsed),
      filesViewMode:
        parsed.filesViewMode === 'grid' || parsed.filesViewMode === 'list' || parsed.filesViewMode === 'compact'
          ? parsed.filesViewMode
          : DEFAULT_PREFS.filesViewMode,
      storageViewMode:
        parsed.storageViewMode === 'canvas' || parsed.storageViewMode === 'matrix'
          ? parsed.storageViewMode
          : DEFAULT_PREFS.storageViewMode,
      recentResources: Array.isArray(parsed.recentResources) ? parsed.recentResources.slice(0, 8) : []
    };
  } catch {
    return DEFAULT_PREFS;
  }
}
