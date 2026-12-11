import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { finalize, of, switchMap } from 'rxjs';
import { toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ResourceInspectorComponent } from '../../shared/horizon/resource-inspector.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { formatCount, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { matchesQuery, TableSort } from '../../shared/ui/table-sort';
import { ProjectsService } from '../projects/projects.service';
import { ShareLink, ShareLinkStatus, shareLinkUrl } from './share-link.models';
import { ShareLinksService } from './share-links.service';

const STATUS_LABELS: Record<ShareLinkStatus, { label: string; tone: string }> = {
  ACTIVE: { label: 'Ativo', tone: 'ok' },
  EXPIRED: { label: 'Expirado', tone: 'warn' },
  REVOKED: { label: 'Desativado', tone: 'neutral' }
};

type ShareSortKey = 'name' | 'accessCount' | 'createdAt';

@Component({
  selector: 'sid3-share-links-page',
  imports: [
    DatePipe,
    RouterLink,
    RouterLinkActive,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    MenuComponent,
    NoProjectStateComponent,
    PageHeaderComponent,
    SkeletonComponent,
    ResourceInspectorComponent
  ],
  template: `
    <sid3-page-header
      title="Links Públicos Controlados"
      description="Gerencie portais públicos temporários ou revogáveis gerados a partir do Meu Drive."
    >
      <a class="btn btn--primary" routerLink="/drive">
        <sid3-icon name="plus" />Compartilhar do Meu Drive
      </a>
    </sid3-page-header>

    <nav class="hz-subnav" aria-label="Navegação Drive e compartilhamentos">
      <a class="hz-subnav__link" routerLink="/drive" routerLinkActive="is-active">Explorador Meu Drive</a>
      <a class="hz-subnav__link" routerLink="/share-links" routerLinkActive="is-active">Links Públicos Controlados</a>
    </nav>

    @if (projectContext.loaded() && !projectContext.currentProjectId()) {
      <sid3-no-project-state />
    } @else {
      @if (projectLinks().length > 0) {
        <section class="hz-ribbon" aria-label="Resumo dos compartilhamentos">
          <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
            <span class="hz-ribbon__label">Links ativos</span>
            <span class="hz-ribbon__value">{{ count(activeCount()) }}</span>
            <span class="hz-ribbon__sub">acessíveis via portal público</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Total gerados</span>
            <span class="hz-ribbon__value">{{ count(projectLinks().length) }}</span>
            <span class="hz-ribbon__sub">incluindo expirados e revogados</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Acessos públicos</span>
            <span class="hz-ribbon__value">{{ count(totalAccesses()) }}</span>
            <span class="hz-ribbon__sub">visualizações acumuladas</span>
          </article>
        </section>
      }

      <div class="hz-split" [class.hz-split--with-inspector]="!!selectedLink()">
        <section class="card" style="padding: var(--space-4)">
          @if (isLoading() && links().length === 0) {
            <sid3-skeleton [count]="4" label="Carregando links" />
          } @else if (errorMessage()) {
            <sid3-error-state title="Não foi possível carregar os links" [message]="errorMessage()!" (retry)="reload()" />
          } @else if (projectLinks().length === 0) {
            <sid3-empty-state
              icon="link"
              title="Nenhum link público criado neste projeto"
              description="Selecione arquivos ou pastas no Meu Drive e gere um portal de compartilhamento controlado."
            >
              <a class="btn btn--primary" routerLink="/drive">Ir para o Meu Drive</a>
            </sid3-empty-state>
          } @else {
            <div class="toolbar">
              <div class="toolbar__group">
                <label class="input-icon toolbar__search">
                  <span class="sr-only">Buscar link</span>
                  <sid3-icon name="search" />
                  <input
                    class="input input--sm"
                    type="search"
                    placeholder="Buscar por nome ou item"
                    [value]="query()"
                    (input)="query.set($any($event.target).value)"
                  />
                </label>
                <div class="segmented" role="group" aria-label="Filtrar por status">
                  <button type="button" [attr.aria-selected]="!showInactive()" (click)="showInactive.set(false)">
                    Ativos ({{ activeCount() }})
                  </button>
                  <button type="button" [attr.aria-selected]="showInactive()" (click)="showInactive.set(true)">
                    Todos ({{ projectLinks().length }})
                  </button>
                </div>
              </div>
            </div>

            <div class="table-wrap" style="margin-top: var(--space-3)">
              <table class="table table--responsive">
                <thead>
                  <tr>
                    <th [attr.aria-sort]="sort.aria('name')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('name')">
                        Link <sid3-icon [name]="sort.icon('name')" size="sm" />
                      </button>
                    </th>
                    <th>Itens</th>
                    <th>Status</th>
                    <th class="num" [attr.aria-sort]="sort.aria('accessCount')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('accessCount')">
                        Acessos <sid3-icon [name]="sort.icon('accessCount')" size="sm" />
                      </button>
                    </th>
                    <th [attr.aria-sort]="sort.aria('createdAt')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('createdAt')">
                        Validade <sid3-icon [name]="sort.icon('createdAt')" size="sm" />
                      </button>
                    </th>
                    <th class="col-actions"><span class="sr-only">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (link of visibleLinks(); track link.id) {
                    <tr
                      class="row-clickable"
                      [class.is-row-selected]="selectedLink()?.id === link.id"
                      (click)="selectedLink.set(link)"
                    >
                      <td class="cell-primary">
                        <div class="cell-main" style="max-width: 300px">
                          <strong class="truncate">{{ link.name ?? 'Compartilhamento sem nome' }}</strong>
                          <span class="truncate mono text-xs muted" [title]="url(link)">{{ url(link) }}</span>
                        </div>
                      </td>
                      <td data-label="Itens">
                        <div class="cell-main" style="max-width: 240px">
                          <span class="truncate text-sm" [title]="itemNames(link)">
                            {{ plural(link.items.length, 'item', 'itens') }} · {{ itemNames(link) }}
                          </span>
                          @if (unavailableCount(link) > 0) {
                            <span class="text-xs text-danger">{{ unavailableCount(link) }} indisponível(is) no Drive</span>
                          }
                        </div>
                      </td>
                      <td data-label="Status">
                        <span [class]="'chip chip--' + statusTone(link)">{{ statusLabel(link) }}</span>
                      </td>
                      <td data-label="Acessos" class="num">
                        <div class="cell-main" style="justify-items: end">
                          <span class="mono text-sm">{{ link.accessCount }}</span>
                          @if (link.lastAccessedAt) {
                            <span class="text-xs muted">{{ link.lastAccessedAt | date: 'dd/MM HH:mm' }}</span>
                          }
                        </div>
                      </td>
                      <td data-label="Validade">
                        <div class="cell-main">
                          <span class="text-xs">{{ link.expiresAt ? 'Até ' + (link.expiresAt | date: 'dd/MM/yyyy HH:mm') : 'Sem expiração' }}</span>
                          <span class="text-xs muted">Criado {{ link.createdAt | date: 'dd/MM/yyyy' }}</span>
                        </div>
                      </td>
                      <td class="col-actions" (click)="$event.stopPropagation()">
                        @if (link.status === 'ACTIVE') {
                          <div class="cell-actions">
                            <button
                              class="btn btn--ghost btn--icon btn--sm"
                              type="button"
                              [attr.aria-label]="'Copiar ' + (link.name ?? 'link')"
                              (click)="copy(link)"
                            >
                              <sid3-icon name="copy" />
                            </button>
                            <sid3-menu [label]="'Ações de ' + (link.name ?? 'link')">
                              <a class="menu-item" role="menuitem" [href]="url(link)" target="_blank" rel="noopener">
                                <sid3-icon name="external" />Abrir portal público
                              </a>
                              <button class="menu-item" type="button" role="menuitem" (click)="copy(link)">
                                <sid3-icon name="copy" />Copiar endereço
                              </button>
                              <hr class="menu-sep" />
                              <button
                                class="menu-item menu-item--danger"
                                type="button"
                                role="menuitem"
                                [disabled]="revokingId() === link.id"
                                (click)="revoke(link)"
                              >
                                <sid3-icon name="ban" />Revogar link
                              </button>
                            </sid3-menu>
                          </div>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6">
                        <sid3-empty-state icon="search" title="Nenhum link com esses filtros" [compact]="true">
                          <button class="btn btn--sm" type="button" (click)="query.set(''); showInactive.set(true)">Mostrar todos</button>
                        </sid3-empty-state>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>

        @if (selectedLink(); as link) {
          <sid3-resource-inspector
            eyebrow="Portal Público Controlado"
            [title]="link.name ?? 'Compartilhamento sem nome'"
            [subtitle]="plural(link.items.length, 'item incluído', 'itens incluídos') + ' · ' + link.accessCount + ' acessos'"
            (closed)="selectedLink.set(null)"
          >
            <div class="stack-sm">
              <div class="cluster" style="justify-content: space-between">
                <span [class]="'chip chip--' + statusTone(link)">{{ statusLabel(link) }}</span>
                <span class="mono text-xs muted">
                  {{ link.expiresAt ? 'Expira ' + (link.expiresAt | date: 'dd/MM HH:mm') : 'Sem expiração definida' }}
                </span>
              </div>

              <div class="callout callout--info" style="display: grid; gap: 6px">
                <div class="cluster" style="justify-content: space-between">
                  <span class="text-xs muted">Endereço público</span>
                  <button class="btn btn--sm" type="button" (click)="copy(link)">
                    <sid3-icon name="copy" size="sm" />Copiar
                  </button>
                </div>
                <code class="mono text-xs" style="word-break: break-all">{{ url(link) }}</code>
              </div>

              <div class="stack-sm">
                <span class="hz-inspector__eyebrow">Itens compartilhados</span>
                @for (item of link.items; track item.id) {
                  <div class="share-item-row">
                    <sid3-icon [name]="item.isFolder ? 'folder' : 'file'" size="sm" />
                    <span class="truncate text-sm" style="flex: 1">{{ item.name }}</span>
                    @if (!item.available) {
                      <span class="chip chip--danger">Indisponível</span>
                    }
                  </div>
                }
              </div>
            </div>

            <footer inspector-footer class="hz-inspector__foot">
              @if (link.status === 'ACTIVE') {
                <a class="btn btn--sm" [href]="url(link)" target="_blank" rel="noopener">
                  <sid3-icon name="external" size="sm" />Abrir portal
                </a>
                <button
                  class="btn btn--sm btn--danger"
                  type="button"
                  [disabled]="revokingId() === link.id"
                  (click)="revoke(link)"
                >
                  <sid3-icon name="ban" size="sm" />Revogar
                </button>
              } @else {
                <span class="text-xs muted">Link inativo — acesso externo bloqueado.</span>
              }
            </footer>
          </sid3-resource-inspector>
        }
      </div>
    }
  `,
  styles: [
    `
      .row-clickable { cursor: pointer; }
      .row-clickable.is-row-selected { background: color-mix(in srgb, var(--color-accent) 9%, transparent); }
      .share-item-row {
        align-items: center;
        border: 1px solid var(--color-line);
        border-radius: var(--radius-sm);
        display: flex;
        gap: var(--space-2);
        padding: var(--space-2);
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShareLinksPageComponent {
  private readonly shareLinksService = inject(ShareLinksService);
  private readonly notificationService = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly confirm = inject(ConfirmService);
  protected readonly projectContext = inject(ProjectContextService);
  private readonly projectsService = inject(ProjectsService);

  protected readonly plural = plural;
  protected readonly query = signal('');
  protected readonly sort = new TableSort<ShareSortKey>('createdAt', 'desc');
  protected readonly links = signal<ShareLink[]>([]);
  protected readonly selectedLink = signal<ShareLink | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly revokingId = signal<string | null>(null);
  protected readonly showInactive = signal(false);

  private readonly projectConnectionIds = signal<Set<string> | null>(null);

  protected readonly projectLinks = computed(() => {
    const allowed = this.projectConnectionIds();
    return allowed ? this.links().filter((link) => allowed.has(link.connectionId)) : [];
  });

  protected readonly activeCount = computed(() => this.projectLinks().filter((link) => link.status === 'ACTIVE').length);
  protected readonly totalAccesses = computed(() =>
    this.projectLinks().reduce((sum, link) => sum + link.accessCount, 0)
  );

  protected readonly visibleLinks = computed(() => {
    const inProject = this.projectLinks();
    const query = this.query();
    const rows = (this.showInactive() ? inProject : inProject.filter((link) => link.status === 'ACTIVE')).filter((link) =>
      matchesQuery(query, link.name, ...link.items.map((item) => item.name))
    );
    return this.sort.apply(rows, {
      name: (link) => link.name,
      accessCount: (link) => link.accessCount,
      createdAt: (link) => link.createdAt
    });
  });

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(
        switchMap((projectId) => (projectId ? this.projectsService.listProjectConnections(projectId) : of([]))),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (connections) => this.projectConnectionIds.set(new Set(connections.map((c) => c.connectionId))),
        error: (error: unknown) => this.errorMessage.set(toApiErrorMessage(error))
      });

    this.reload();
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  reload(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.shareLinksService
      .listShareLinks()
      .pipe(
        finalize(() => this.isLoading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (links) => this.links.set(links),
        error: (error: unknown) => this.errorMessage.set(toApiErrorMessage(error))
      });
  }

  protected url(link: ShareLink): string {
    return shareLinkUrl(link);
  }

  protected statusLabel(link: ShareLink): string {
    return STATUS_LABELS[link.status].label;
  }

  protected statusTone(link: ShareLink): string {
    return STATUS_LABELS[link.status].tone;
  }

  protected itemNames(link: ShareLink): string {
    const names = link.items.filter((item) => item.available).map((item) => item.name);
    return names.length > 3 ? `${names.slice(0, 3).join(', ')}...` : names.join(', ');
  }

  protected unavailableCount(link: ShareLink): number {
    return link.items.filter((item) => !item.available).length;
  }

  protected copy(link: ShareLink): void {
    navigator.clipboard.writeText(this.url(link)).then(
      () => this.notificationService.success('Link público copiado!'),
      () => this.notificationService.error('Não foi possível copiar o link.')
    );
  }

  protected async revoke(link: ShareLink): Promise<void> {
    const label = link.name ? `"${link.name}"` : 'este link';
    const confirmed = await this.confirm.ask({
      title: `Revogar ${label}?`,
      message: 'Quem tiver o link perderá o acesso imediatamente. Seus arquivos no Google Drive permanecem intactos.',
      confirmLabel: 'Revogar link'
    });
    if (!confirmed) return;

    this.revokingId.set(link.id);
    this.shareLinksService
      .revokeShareLink(link.id)
      .pipe(finalize(() => this.revokingId.set(null)))
      .subscribe({
        next: (revoked) => {
          this.links.update((links) => links.map((item) => (item.id === revoked.id ? revoked : item)));
          if (this.selectedLink()?.id === revoked.id) this.selectedLink.set(revoked);
          this.notificationService.success('Link público revogado.');
        },
        error: (error: unknown) => this.notificationService.error(toApiErrorMessage(error))
      });
  }
}
