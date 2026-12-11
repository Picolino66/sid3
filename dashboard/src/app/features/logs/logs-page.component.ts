import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ResourceInspectorComponent } from '../../shared/horizon/resource-inspector.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { formatCount, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { OperationLog, OperationStatus, OperationType } from './operation-log.models';
import { OperationLogsService } from './operation-logs.service';

const OPERATION_LABELS: Record<OperationType, string> = {
  UPLOAD: 'Envio de objeto',
  DOWNLOAD: 'Download',
  LIST: 'Listagem',
  DELETE: 'Exclusão de objeto',
  OAUTH_CONNECT: 'Conexão OAuth',
  OAUTH_REVOKE: 'Revogação OAuth',
  API_KEY_CREATE: 'Criação de API Key',
  API_KEY_REVOKE: 'Revogação de API Key'
};

const ALL_OPERATIONS = Object.keys(OPERATION_LABELS) as OperationType[];

/**
 * Live Operations & Auditoria Contextual:
 * Correlação por requestId, resolução humana de bucket/objeto/ator (API Key vs Painel)
 * e Resource Inspector diagnóstico com orientação corretiva determinística.
 */
@Component({
  selector: 'sid3-logs-page',
  imports: [
    DatePipe,
    RouterLink,
    RouterLinkActive,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    NoProjectStateComponent,
    PageHeaderComponent,
    SkeletonComponent,
    ResourceInspectorComponent
  ],
  template: `
    <sid3-page-header
      title="Live Operations"
      description="Auditoria e rastreabilidade de uploads, downloads, exclusões e credenciais deste projeto."
    >
      @if (selectedProjectId()) {
        <label class="cluster" style="gap: var(--space-2)">
          <span class="muted text-xs">Janela</span>
          <select
            class="select select--sm"
            style="width: auto"
            [value]="limit()"
            (change)="setLimit($any($event.target).value)"
            aria-label="Quantidade de registros"
          >
            @for (option of limitOptions; track option) {
              <option [value]="option" [selected]="option === limit()">{{ option }} últimos</option>
            }
          </select>
        </label>
        <button class="btn btn--primary" type="button" [disabled]="isLoading()" (click)="loadLogs()">
          <sid3-icon name="refresh" [spin]="isLoading()" />{{ isLoading() ? 'Atualizando...' : 'Atualizar logs' }}
        </button>
      }
    </sid3-page-header>

    <nav class="hz-subnav" aria-label="Área do desenvolvedor">
      <a class="hz-subnav__link" routerLink="/api-keys" routerLinkActive="is-active">Chaves de API</a>
      <a class="hz-subnav__link" routerLink="/docs" routerLinkActive="is-active">Docs &amp; Playground</a>
      <a class="hz-subnav__link" routerLink="/logs" routerLinkActive="is-active">Live Operations</a>
    </nav>

    @if (projectContext.loaded() && !selectedProjectId()) {
      <sid3-no-project-state />
    } @else {
      @if (logs().length > 0) {
        <section class="hz-ribbon" aria-label="Resumo dos registros carregados">
          <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
            <span class="hz-ribbon__label">Eventos listados</span>
            <span class="hz-ribbon__value">{{ count(logs().length) }}</span>
            <span class="hz-ribbon__sub">consulta sob demanda ao servidor</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Falhas</span>
            <span class="hz-ribbon__value" [class.text-danger]="failedCount() > 0">{{ count(failedCount()) }}</span>
            <span class="hz-ribbon__sub">clique em uma linha para diagnóstico</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Origem das chamadas</span>
            <span class="hz-ribbon__value">{{ count(apiCallCount()) }} API</span>
            <span class="hz-ribbon__sub">{{ count(logs().length - apiCallCount()) }} via painel ou sistema</span>
          </article>
        </section>
      }

      <div class="hz-split" [class.hz-split--with-inspector]="!!selectedLog()">
        <section class="card" style="padding: var(--space-4)">
          <div class="toolbar">
            <div class="toolbar__group">
              <label class="input-icon toolbar__search">
                <span class="sr-only">Buscar nos logs</span>
                <sid3-icon name="search" />
                <input
                  class="input input--sm"
                  type="search"
                  placeholder="Buscar por bucket, key, errorCode, requestId..."
                  [value]="query()"
                  (input)="onSearchInput($any($event.target).value)"
                />
              </label>

              <div class="segmented" role="group" aria-label="Filtrar por status">
                <button type="button" [attr.aria-selected]="statusFilter() === ''" (click)="setStatusFilter('')">Todos</button>
                <button type="button" [attr.aria-selected]="statusFilter() === 'FAILED'" (click)="setStatusFilter('FAILED')">Falhas</button>
                <button type="button" [attr.aria-selected]="statusFilter() === 'SUCCESS'" (click)="setStatusFilter('SUCCESS')">Sucesso</button>
              </div>

              <select
                class="select select--sm"
                style="width: auto"
                aria-label="Filtrar por operação"
                [value]="operationFilter()"
                (change)="setOperationFilter($any($event.target).value)"
              >
                <option value="">Todas operações</option>
                @for (op of allOperations; track op) {
                  <option [value]="op" [selected]="op === operationFilter()">{{ operationLabel(op) }}</option>
                }
              </select>

              @if (requestIdFilter()) {
                <button class="filter-chip" type="button" [attr.aria-pressed]="true" (click)="setRequestIdFilter('')">
                  <sid3-icon name="x" size="sm" />Request: {{ shortId(requestIdFilter()) }}
                </button>
              }
            </div>
          </div>

          @if (isLoading() && logs().length === 0) {
            <sid3-skeleton [count]="6" label="Carregando registros operacionais" />
          } @else if (loadError(); as failure) {
            <sid3-error-state
              title="Não foi possível carregar os logs"
              [message]="failure.message"
              [details]="failure.details"
              [busy]="isLoading()"
              (retry)="loadLogs()"
            />
          } @else if (logs().length === 0) {
            <sid3-empty-state
              icon="activity"
              title="Nenhum evento encontrado"
              [description]="
                hasActiveFilters()
                  ? 'Nenhum registro corresponde aos filtros aplicados.'
                  : 'Envios, downloads, chaves de API e auditorias aparecem aqui assim que ocorrerem.'
              "
              [compact]="true"
            >
              @if (hasActiveFilters()) {
                <button class="btn btn--sm" type="button" (click)="clearFilters()">Limpar filtros</button>
              }
            </sid3-empty-state>
          } @else {
            <div class="table-wrap" style="margin-top: var(--space-3)" [style.opacity]="isLoading() ? 0.65 : 1">
              <table class="table table--responsive">
                <thead>
                  <tr>
                    <th>Operação</th>
                    <th>Recurso</th>
                    <th>Ator</th>
                    <th>Resultado</th>
                    <th>Request ID</th>
                    <th>Quando</th>
                  </tr>
                </thead>
                <tbody>
                  @for (log of logs(); track log.id) {
                    <tr
                      class="row-clickable"
                      [class.is-row-selected]="selectedLog()?.id === log.id"
                      (click)="selectedLog.set(log)"
                    >
                      <td class="cell-primary">
                        <strong>{{ operationLabel(log.operation) }}</strong>
                      </td>
                      <td data-label="Recurso">
                        <div class="cell-main" style="max-width: 240px">
                          @if (log.bucketName && log.bucketId) {
                            <a
                              class="mono text-xs truncate"
                              routerLink="/files"
                              [queryParams]="{ bucketId: log.bucketId }"
                              (click)="$event.stopPropagation()"
                            >
                              {{ log.bucketName }}
                            </a>
                          } @else if (log.bucketId) {
                            <span class="mono text-xs muted">{{ shortId(log.bucketId) }}</span>
                          } @else {
                            <span class="text-xs muted">Projeto</span>
                          }
                          @if (log.objectKey || log.objectFileName) {
                            <span class="mono text-xs muted truncate">{{ log.objectKey || log.objectFileName }}</span>
                          }
                        </div>
                      </td>
                      <td data-label="Ator">
                        @if (log.actorType === 'API_KEY') {
                          <span class="chip chip--neutral">
                            <sid3-icon name="key" size="sm" />{{ log.apiKeyName || 'API' }} ({{ log.apiKeyPrefix || '—' }})
                          </span>
                        } @else {
                          <span class="text-xs muted">Painel</span>
                        }
                      </td>
                      <td data-label="Resultado">
                        <div class="cluster" style="gap: 6px">
                          <span [class]="log.status === 'SUCCESS' ? 'chip chip--ok' : 'chip chip--danger'">
                            {{ log.status === 'SUCCESS' ? 'Sucesso' : 'Falha' }}
                          </span>
                          @if (log.errorCode) {
                            <code class="code-inline text-xs">{{ log.errorCode }}</code>
                          }
                        </div>
                      </td>
                      <td data-label="Request ID" (click)="$event.stopPropagation()">
                        <button
                          class="btn btn--ghost btn--sm mono text-xs"
                          type="button"
                          title="Filtrar por este Request ID"
                          (click)="setRequestIdFilter(log.requestId)"
                        >
                          {{ shortId(log.requestId) }}
                        </button>
                      </td>
                      <td class="col-date mono text-xs" data-label="Quando">
                        {{ log.createdAt | date: 'dd/MM HH:mm:ss' }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="table-footer">{{ plural(logs().length, 'registro exibido', 'registros exibidos') }}</div>
          }
        </section>

        @if (selectedLog(); as log) {
          <sid3-resource-inspector
            eyebrow="Diagnóstico Operacional"
            [title]="operationLabel(log.operation)"
            [subtitle]="(log.createdAt | date: 'dd/MM/yyyy HH:mm:ss') ?? ''"
            (closed)="selectedLog.set(null)"
          >
            <div class="stack-sm">
              <div class="cluster" style="gap: var(--space-2)">
                <span [class]="log.status === 'SUCCESS' ? 'chip chip--ok' : 'chip chip--danger'">
                  {{ log.status === 'SUCCESS' ? 'Operação concluída' : 'Falha registrada' }}
                </span>
                @if (log.errorCode) {
                  <code class="code-inline text-xs">{{ log.errorCode }}</code>
                }
              </div>

              @if (log.status === 'FAILED') {
                <div class="callout callout--danger">
                  <sid3-icon name="alert" />
                  <div class="callout__text stack-sm" style="gap: 6px">
                    <strong class="text-xs">{{ diagnosticGuidance(log).title }}</strong>
                    <span class="text-xs">{{ diagnosticGuidance(log).actionText }}</span>
                    <a class="btn btn--sm" [routerLink]="diagnosticGuidance(log).route" style="width: fit-content">
                      {{ diagnosticGuidance(log).routeLabel }}
                    </a>
                  </div>
                </div>
              }

              <dl class="meta-list">
                <dt>Ator</dt>
                <dd>
                  @if (log.actorType === 'API_KEY') {
                    Chave de API: <strong>{{ log.apiKeyName ?? '—' }}</strong>
                    <span class="mono text-xs muted" style="display: block">prefixo {{ log.apiKeyPrefix ?? '—' }}</span>
                  } @else {
                    Usuário autenticado no painel
                  }
                </dd>
                <dt>Bucket</dt>
                <dd>
                  @if (log.bucketName && log.bucketId) {
                    <a class="mono text-xs" routerLink="/files" [queryParams]="{ bucketId: log.bucketId }">
                      {{ log.bucketName }} ({{ shortId(log.bucketId) }})
                    </a>
                  } @else {
                    <span class="mono text-xs">{{ log.bucketId || '—' }}</span>
                  }
                </dd>
                <dt>Objeto</dt>
                <dd class="mono text-xs">{{ log.objectKey || log.objectFileName || log.objectId || '—' }}</dd>
                <dt>Request ID</dt>
                <dd>
                  <div class="cluster" style="gap: var(--space-1)">
                    <span class="mono text-xs">{{ log.requestId }}</span>
                    <button class="btn btn--ghost btn--sm" type="button" (click)="copyId(log.requestId)">
                      <sid3-icon name="copy" size="sm" />
                    </button>
                  </div>
                </dd>
              </dl>
            </div>

            <footer inspector-footer class="hz-inspector__foot">
              <button class="btn btn--sm" type="button" (click)="setRequestIdFilter(log.requestId)">
                Correlacionar Request ID
              </button>
              @if (log.bucketId) {
                <a class="btn btn--sm btn--primary" routerLink="/files" [queryParams]="{ bucketId: log.bucketId }">
                  Abrir bucket
                </a>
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
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LogsPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  private readonly operationLogsService = inject(OperationLogsService);
  private readonly notifications = inject(NotificationService);

  protected readonly logs = signal<OperationLog[]>([]);
  protected readonly selectedLog = signal<OperationLog | null>(null);
  protected readonly selectedProjectId = computed(() => this.projectContext.currentProjectId() ?? '');
  protected readonly limit = signal(50);
  protected readonly limitOptions = [25, 50, 100, 200];
  protected readonly isLoading = signal(true);
  protected readonly loadError = signal<{ message: string; details: string | null } | null>(null);
  protected readonly query = signal('');
  protected readonly statusFilter = signal<OperationStatus | ''>('');
  protected readonly operationFilter = signal<OperationType | ''>('');
  protected readonly requestIdFilter = signal('');
  protected readonly allOperations = ALL_OPERATIONS;
  protected readonly plural = plural;

  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly failedCount = computed(() => this.logs().filter((log) => log.status === 'FAILED').length);
  protected readonly apiCallCount = computed(() => this.logs().filter((log) => log.actorType === 'API_KEY').length);
  protected readonly hasActiveFilters = computed(
    () => Boolean(this.query().trim() || this.statusFilter() || this.operationFilter() || this.requestIdFilter())
  );

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(takeUntilDestroyed())
      .subscribe((projectId) => {
        if (projectId) {
          this.selectedLog.set(null);
          this.loadLogs();
        } else {
          this.isLoading.set(false);
        }
      });
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  protected setLimit(value: string): void {
    const parsed = Number(value);
    this.limit.set(Number.isInteger(parsed) ? Math.min(Math.max(parsed, 1), 200) : 50);
    this.loadLogs();
  }

  protected onSearchInput(value: string): void {
    this.query.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.loadLogs(), 250);
  }

  protected setStatusFilter(status: OperationStatus | ''): void {
    this.statusFilter.set(status);
    this.loadLogs();
  }

  protected setOperationFilter(op: string): void {
    this.operationFilter.set((op as OperationType) || '');
    this.loadLogs();
  }

  protected setRequestIdFilter(requestId: string): void {
    this.requestIdFilter.set(requestId);
    this.loadLogs();
  }

  clearFilters(): void {
    this.query.set('');
    this.statusFilter.set('');
    this.operationFilter.set('');
    this.requestIdFilter.set('');
    this.loadLogs();
  }

  loadLogs(): void {
    const projectId = this.selectedProjectId();
    if (!projectId) return;

    this.loadError.set(null);
    this.isLoading.set(true);
    this.operationLogsService
      .listLogs(projectId, {
        limit: this.limit(),
        status: this.statusFilter() || undefined,
        operation: this.operationFilter() || undefined,
        requestId: this.requestIdFilter() || undefined,
        q: this.query().trim() || undefined
      })
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (logs) => this.logs.set(logs),
        error: (error: unknown) => this.loadError.set({ message: toApiErrorMessage(error), details: toApiErrorDetails(error) })
      });
  }

  protected diagnosticGuidance(log: OperationLog): { title: string; actionText: string; route: string; routeLabel: string } {
    const code = (log.errorCode ?? '').toUpperCase();
    if (code.includes('OAUTH') || code.includes('DRIVE') || code.includes('TOKEN') || code.includes('REAUTH') || code.includes('SID3_ROOT')) {
      return {
        title: 'Falha de autorização ou provedor Google Drive',
        actionText: 'Verifique se a conta Google Drive precisa de reconexão OAuth ou confirmação da pasta sid3.',
        route: '/connections',
        routeLabel: 'Verificar Conexões'
      };
    }
    if (code.includes('API_KEY') || code.includes('UNAUTHORIZED') || code.includes('FORBIDDEN')) {
      return {
        title: 'Credencial de API inválida ou revogada',
        actionText: 'Confirme se a chave informada pertence a este projeto e não foi revogada.',
        route: '/api-keys',
        routeLabel: 'Gerenciar API Keys'
      };
    }
    return {
      title: 'Falha operacional no bucket ou roteamento',
      actionText: 'Inspecione o destino do bucket e a saúde dos membros no Storage Canvas.',
      route: '/storage',
      routeLabel: 'Abrir Storage Canvas'
    };
  }

  protected copyId(value: string): void {
    void navigator.clipboard.writeText(value).then(() => this.notifications.success('Request ID copiado.', 2000));
  }

  protected operationLabel(operation: string): string {
    return OPERATION_LABELS[operation as OperationType] ?? operation;
  }

  protected shortId(value: string): string {
    return value.length > 12 ? `${value.slice(0, 8)}…` : value;
  }
}
