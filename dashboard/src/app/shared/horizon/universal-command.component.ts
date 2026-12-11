import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, of, Subject, switchMap } from 'rxjs';
import { CommandEntry, UniversalCommandService, UniversalSearchResult } from '../../core/command/universal-command.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ThemeService } from '../../core/theme/theme.service';
import { WorkspacePreferencesService } from '../../core/workspace/workspace-preferences.service';
import { formatBytes } from '../ui/format';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sid3-universal-command',
  imports: [IconComponent],
  template: `
    @if (cmd.isOpen()) {
      <div class="overlay hz-cmd-overlay" (click)="close()" (keydown)="onKeydown($event)">
        <div class="modal hz-cmd" role="dialog" aria-modal="true" aria-label="Central universal de comandos e busca" (click)="$event.stopPropagation()">
          <div class="hz-cmd__input-row">
            <sid3-icon name="search" />
            <input
              #searchInput
              class="hz-cmd__input"
              type="search"
              placeholder="Buscar arquivos, buckets, pools, drives ou executar ação..."
              aria-label="Buscar ou executar comando"
              [value]="query()"
              (input)="onQueryInput($any($event.target).value)"
            />
            @if (isSearching()) {
              <sid3-icon name="loader" [spin]="true" />
            }
            <button class="kbd" type="button" (click)="close()">Esc</button>
          </div>

          <div class="hz-cmd__body" role="listbox" aria-label="Resultados e comandos">
            @for (group of groupedEntries(); track group.name) {
              <div class="hz-cmd__group">
                <div class="hz-cmd__group-label">{{ group.name }}</div>
                @for (entry of group.items; track entry.id) {
                  <button
                    type="button"
                    role="option"
                    class="hz-cmd__item"
                    [class.is-selected]="selectedIndex() === entry.flatIndex"
                    [attr.aria-selected]="selectedIndex() === entry.flatIndex"
                    (mouseenter)="selectedIndex.set(entry.flatIndex)"
                    (click)="execute(entry)"
                  >
                    <sid3-icon [name]="entry.icon" />
                    <span class="hz-cmd__item-main">
                      <span class="hz-cmd__item-title truncate">{{ entry.title }}</span>
                      @if (entry.subtitle) {
                        <span class="hz-cmd__item-sub truncate">{{ entry.subtitle }}</span>
                      }
                    </span>
                    @if (entry.shortcut) {
                      <span class="kbd">{{ entry.shortcut }}</span>
                    }
                  </button>
                }
              </div>
            } @empty {
              <div class="state state--compact">
                <p class="state__text">Nenhum recurso ou comando encontrado para “{{ query() }}”.</p>
              </div>
            }
          </div>

          <footer class="hz-cmd__foot">
            <span>Navegar <span class="kbd">↑</span> <span class="kbd">↓</span> · Abrir <span class="kbd">Enter</span></span>
            <span>Busca determinística no projeto e na conta</span>
          </footer>
        </div>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class UniversalCommandComponent {
  protected readonly cmd = inject(UniversalCommandService);
  private readonly router = inject(Router);
  private readonly projectContext = inject(ProjectContextService);
  private readonly theme = inject(ThemeService);
  private readonly prefs = inject(WorkspacePreferencesService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly query = signal('');
  protected readonly isSearching = signal(false);
  protected readonly remoteResults = signal<UniversalSearchResult | null>(null);
  protected readonly selectedIndex = signal(0);

  private readonly searchStream = new Subject<string>();

  constructor() {
    effect(() => {
      if (this.cmd.isOpen()) {
        const seed = this.cmd.initialQuery();
        this.query.set(seed);
        this.selectedIndex.set(0);
        this.searchStream.next(seed);
        queueMicrotask(() => {
          const input = document.querySelector<HTMLInputElement>('.hz-cmd__input');
          input?.focus();
        });
      }
    });

    this.searchStream
      .pipe(
        debounceTime(200),
        distinctUntilChanged(),
        switchMap((term) => {
          if (!term.trim()) {
            this.isSearching.set(false);
            return of(null);
          }
          this.isSearching.set(true);
          return this.cmd.searchRemote(term, this.projectContext.currentProjectId()).pipe(
            catchError(() => of(null))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((result) => {
        this.isSearching.set(false);
        this.remoteResults.set(result);
        this.selectedIndex.set(0);
      });
  }

  private readonly staticCommands = computed<CommandEntry[]>(() => {
    const project = this.projectContext.currentProject();
    const list: CommandEntry[] = [
      { id: 'nav-overview', group: 'Navegação', title: 'Centro Operacional', subtitle: project ? `Visão do projeto ${project.name}` : 'Resumo operacional', icon: 'home', keywords: 'inicio overview dashboard', action: () => void this.router.navigateByUrl('/overview') },
      { id: 'nav-files', group: 'Navegação', title: 'Arquivos & Objetos', subtitle: 'Explorar buckets e enviar arquivos', icon: 'folder', keywords: 'upload arquivos objetos buckets', action: () => void this.router.navigateByUrl('/files') },
      { id: 'nav-storage', group: 'Navegação', title: 'Topologia & Storage Canvas', subtitle: 'Drives, pools de roteamento e buckets', icon: 'topology', keywords: 'canvas pool bucket storage', action: () => void this.router.navigateByUrl('/storage') },
      { id: 'nav-stats', group: 'Navegação', title: 'Telemetria de Capacidade', subtitle: 'Uso por conta Google Drive e bucket', icon: 'chart', keywords: 'estatisticas cota quota', action: () => void this.router.navigateByUrl('/stats') },
      { id: 'nav-drive', group: 'Navegação', title: 'Meu Drive (Índice)', subtitle: 'Navegar e compartilhar itens do Drive', icon: 'drive', keywords: 'google drive compartilhados zip', action: () => void this.router.navigateByUrl('/drive') },
      { id: 'nav-share', group: 'Navegação', title: 'Links Públicos Controlados', subtitle: 'Gerenciar e revogar links compartilhados', icon: 'link', keywords: 'compartilhamento publico', action: () => void this.router.navigateByUrl('/share-links') },
      { id: 'nav-keys', group: 'Engenharia & API', title: 'Chaves de API', subtitle: 'Criar, regenerar ou revogar segredos', icon: 'key', keywords: 'api key secret credencial', action: () => void this.router.navigateByUrl('/api-keys') },
      { id: 'nav-docs', group: 'Engenharia & API', title: 'Docs & API Playground', subtitle: 'Snippets contextuais e testes ao vivo', icon: 'terminal', keywords: 'documentacao curl sdk playground', action: () => void this.router.navigateByUrl('/docs') },
      { id: 'nav-logs', group: 'Engenharia & API', title: 'Live Operations (Logs)', subtitle: 'Timeline de auditoria e diagnóstico', icon: 'activity', keywords: 'logs auditoria erros requestid', action: () => void this.router.navigateByUrl('/logs') },
      { id: 'nav-conn', group: 'Infraestrutura', title: 'Contas Google Drive', subtitle: 'Conectar, reconectar ou resolver pasta sid3', icon: 'plug', keywords: 'oauth conexoes google', action: () => void this.router.navigateByUrl('/connections') },
      { id: 'nav-proj', group: 'Infraestrutura', title: 'Projetos', subtitle: 'Gerenciar workspaces isolados', icon: 'layers', keywords: 'projetos workspace', action: () => void this.router.navigateByUrl('/projects') },
      { id: 'act-theme', group: 'Preferências', title: this.theme.isDark() ? 'Alternar para Mineral Daylight (Claro)' : 'Alternar para Obsidian Telemetry (Escuro)', icon: this.theme.isDark() ? 'sun' : 'moon', keywords: 'tema theme dark light', action: () => this.theme.toggle() },
      { id: 'act-density', group: 'Preferências', title: `Ciclar densidade da interface (atual: ${this.prefs.density()})`, icon: 'sliders', keywords: 'densidade compacta confortavel', action: () => this.prefs.cycleDensity() }
    ];

    for (const proj of this.projectContext.projects()) {
      if (proj.id !== this.projectContext.currentProjectId()) {
        list.push({
          id: `switch-proj-${proj.id}`,
          group: 'Trocar projeto ativo',
          title: proj.name,
          subtitle: `${proj.slug} · ${proj.bucketCount} bucket(s)`,
          icon: 'layers',
          keywords: `projeto ${proj.slug}`,
          action: () => {
            this.projectContext.select(proj.id);
          }
        });
      }
    }

    return list;
  });

  protected readonly flatEntries = computed(() => {
    const q = this.query();
    const entries: CommandEntry[] = [...this.cmd.filterCommands(this.staticCommands(), q)];
    const remote = this.remoteResults();

    if (remote && q.trim()) {
      for (const bucket of remote.buckets) {
        entries.push({
          id: `res-bucket-${bucket.id}`,
          group: 'Buckets',
          title: bucket.name,
          subtitle: `${bucket.projectName} · ${bucket.objectCount} arquivo(s)`,
          icon: 'folder',
          action: () => {
            this.projectContext.select(bucket.projectId);
            void this.router.navigate(['/files'], { queryParams: { bucketId: bucket.id } });
          }
        });
      }
      for (const obj of remote.objects) {
        entries.push({
          id: `res-obj-${obj.id}`,
          group: 'Arquivos SID3',
          title: obj.fileName,
          subtitle: `${obj.bucketName} · ${obj.key} · ${formatBytes(obj.sizeBytes)}`,
          icon: 'file',
          action: () => {
            this.projectContext.select(obj.projectId);
            void this.router.navigate(['/files'], { queryParams: { bucketId: obj.bucketId, q: obj.fileName } });
          }
        });
      }
      for (const pool of remote.pools) {
        entries.push({
          id: `res-pool-${pool.id}`,
          group: 'Storage Pools',
          title: pool.name,
          subtitle: `${pool.projectName} · ${pool.strategy} · ${pool.memberCount} drive(s)`,
          icon: 'topology',
          action: () => {
            this.projectContext.select(pool.projectId);
            void this.router.navigateByUrl('/storage');
          }
        });
      }
      for (const conn of remote.connections) {
        entries.push({
          id: `res-conn-${conn.id}`,
          group: 'Contas Google Drive',
          title: conn.displayName ?? 'Google Drive',
          subtitle: `${conn.providerAccountEmail ?? 'Sem e-mail'} · ${conn.status}`,
          icon: 'plug',
          action: () => void this.router.navigateByUrl('/connections')
        });
      }
      for (const drive of remote.driveFiles) {
        entries.push({
          id: `res-drive-${drive.connectionId}-${drive.providerFileId}`,
          group: 'Meu Drive (Índice)',
          title: drive.name,
          subtitle: `${drive.connectionName}${drive.isFolder ? ' · Pasta' : ''}`,
          icon: drive.isFolder ? 'folder' : 'drive',
          action: () => void this.router.navigateByUrl('/drive')
        });
      }
      for (const key of remote.apiKeys) {
        entries.push({
          id: `res-key-${key.id}`,
          group: 'Chaves de API',
          title: key.name,
          subtitle: `${key.projectName} · ${key.prefix}`,
          icon: 'key',
          action: () => {
            this.projectContext.select(key.projectId);
            void this.router.navigateByUrl('/api-keys');
          }
        });
      }
    }

    return entries;
  });

  protected readonly groupedEntries = computed(() => {
    const groups = new Map<string, Array<CommandEntry & { flatIndex: number }>>();
    this.flatEntries().forEach((entry, index) => {
      const list = groups.get(entry.group) ?? [];
      list.push({ ...entry, flatIndex: index });
      groups.set(entry.group, list);
    });
    return [...groups.entries()].map(([name, items]) => ({ name, items }));
  });

  protected onQueryInput(value: string): void {
    this.query.set(value);
    this.searchStream.next(value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const total = this.flatEntries().length;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    } else if (event.key === 'ArrowDown' && total > 0) {
      event.preventDefault();
      this.selectedIndex.update((i) => (i + 1) % total);
    } else if (event.key === 'ArrowUp' && total > 0) {
      event.preventDefault();
      this.selectedIndex.update((i) => (i - 1 + total) % total);
    } else if (event.key === 'Enter' && total > 0) {
      event.preventDefault();
      const target = this.flatEntries()[this.selectedIndex()];
      if (target) this.execute(target);
    }
  }

  protected execute(entry: CommandEntry): void {
    this.close();
    entry.action();
  }

  protected close(): void {
    this.cmd.close();
  }
}
