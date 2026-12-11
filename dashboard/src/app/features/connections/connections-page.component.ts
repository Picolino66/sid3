import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ResourceInspectorComponent } from '../../shared/horizon/resource-inspector.component';
import { StorageCapacityMeterComponent } from '../../shared/horizon/storage-capacity-meter.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { connectionStatusLabel, connectionStatusTone, formatCount, initials, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { matchesQuery, TableSort } from '../../shared/ui/table-sort';
import { ConnectionStorageSummary } from '../stats/stats.models';
import { StatsService } from '../stats/stats.service';
import { Connection, DEFAULT_CONNECTION_DISPLAY_NAME, Sid3RootFolderDecision } from './connection.models';
import { ConnectionsService } from './connections.service';

type ConnectionSortKey = 'name' | 'status' | 'createdAt';

/**
 * Estúdio de Contas Google Drive:
 * Autorização OAuth, escopos concedidos, confirmação da pasta `sid3`,
 * cota física e análise de impacto nos projetos vinculados.
 */
@Component({
  selector: 'sid3-connections-page',
  imports: [
    DatePipe,
    RouterLink,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    MenuComponent,
    ModalComponent,
    PageHeaderComponent,
    SkeletonComponent,
    ResourceInspectorComponent,
    StorageCapacityMeterComponent
  ],
  template: `
    <sid3-page-header
      title="Conexões Google Drive"
      description="Contas Google autorizadas com criptografia AES-256-GCM. Vincule uma ou mais contas a cada projeto no Storage Canvas."
    >
      <button class="btn" type="button" [disabled]="isLoading()" (click)="loadConnections()">
        <sid3-icon name="refresh" [spin]="isLoading()" />Atualizar
      </button>
      <button class="btn btn--primary" type="button" [disabled]="isConnecting()" (click)="openConnectDialog()">
        <sid3-icon name="plus" />Conectar Google Drive
      </button>
    </sid3-page-header>

    @if (connections().length > 0) {
      <section class="hz-ribbon" aria-label="Resumo das conexões">
        <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
          <span class="hz-ribbon__label">Contas conectadas</span>
          <span class="hz-ribbon__value">{{ count(connectedCount()) }} / {{ count(connections().length) }}</span>
          <span class="hz-ribbon__sub">autorizações OAuth ativas</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Precisam de atenção</span>
          <span class="hz-ribbon__value" [class.text-danger]="attentionCount() > 0">{{ count(attentionCount()) }}</span>
          <span class="hz-ribbon__sub">reconexão ou pasta sid3 pendente</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Segurança dos tokens</span>
          <span class="hz-ribbon__value" style="font-size: var(--text-md)">AES-256-GCM</span>
          <span class="hz-ribbon__sub">credenciais nunca expostas ao navegador</span>
        </article>
      </section>
    }

    <div class="hz-split" [class.hz-split--with-inspector]="!!selectedConnection()">
      <section class="card" style="padding: var(--space-4)">
        @if (isLoading() && connections().length === 0) {
          <sid3-skeleton [count]="3" label="Carregando conexões" />
        } @else if (loadError(); as failure) {
          <sid3-error-state
            title="Não foi possível carregar as conexões"
            [message]="failure.message"
            [details]="failure.details"
            [busy]="isLoading()"
            (retry)="loadConnections()"
          />
        } @else if (connections().length === 0) {
          <sid3-empty-state
            icon="plug"
            title="Nenhuma conta Google Drive conectada"
            description="Conecte uma conta Google para habilitar buckets virtuais, Storage Pools e leitura segura do Meu Drive."
          >
            <button class="btn btn--primary" type="button" (click)="openConnectDialog()">
              <sid3-icon name="plus" />Conectar Google Drive
            </button>
          </sid3-empty-state>
        } @else {
          <div class="toolbar">
            <div class="toolbar__group">
              <label class="input-icon toolbar__search">
                <span class="sr-only">Buscar conexão</span>
                <sid3-icon name="search" />
                <input
                  class="input input--sm"
                  type="search"
                  placeholder="Buscar por nome, e-mail ou projeto"
                  [value]="query()"
                  (input)="query.set($any($event.target).value)"
                />
              </label>
              @if (attentionCount() > 0) {
                <button
                  class="filter-chip"
                  type="button"
                  [attr.aria-pressed]="onlyAttention()"
                  (click)="onlyAttention.set(!onlyAttention())"
                >
                  <sid3-icon name="alert" size="sm" />Atenção ({{ attentionCount() }})
                </button>
              }
            </div>
            <span class="muted text-sm">{{ plural(connections().length, 'conta', 'contas') }}</span>
          </div>

          <div class="table-wrap" style="margin-top: var(--space-3)">
            <table class="table table--responsive">
              <thead>
                <tr>
                  <th [attr.aria-sort]="sort.aria('name')">
                    <button class="sort-btn" type="button" (click)="sort.toggle('name')">
                      Conta <sid3-icon [name]="sort.icon('name')" size="sm" />
                    </button>
                  </th>
                  <th>Projetos</th>
                  <th>Permissões</th>
                  <th [attr.aria-sort]="sort.aria('status')">
                    <button class="sort-btn" type="button" (click)="sort.toggle('status')">
                      Status <sid3-icon [name]="sort.icon('status')" size="sm" />
                    </button>
                  </th>
                  <th [attr.aria-sort]="sort.aria('createdAt')">
                    <button class="sort-btn" type="button" (click)="sort.toggle('createdAt')">
                      Conectada em <sid3-icon [name]="sort.icon('createdAt')" size="sm" />
                    </button>
                  </th>
                  <th class="col-actions"><span class="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                @for (connection of visibleConnections(); track connection.id) {
                  <tr
                    class="row-clickable"
                    [class.is-row-selected]="selectedConnection()?.id === connection.id"
                    (click)="inspectConnection(connection)"
                  >
                    <td class="cell-primary">
                      <div class="cluster" style="flex-wrap: nowrap">
                        <span class="row-item__avatar" aria-hidden="true">
                          {{ initials(connection.displayName ?? connection.providerAccountEmail) }}
                        </span>
                        @if (editingId() === connection.id) {
                          <form
                            class="input-group"
                            style="max-width: 260px"
                            (click)="$event.stopPropagation()"
                            (submit)="$event.preventDefault(); saveDisplayName(connection)"
                          >
                            <input
                              class="input input--sm"
                              type="text"
                              maxlength="100"
                              aria-label="Novo nome da conexão"
                              [value]="editingName()"
                              (input)="editingName.set($any($event.target).value)"
                              (keydown.escape)="cancelEdit()"
                            />
                            <button class="btn btn--sm btn--icon" type="submit" aria-label="Salvar nome">
                              <sid3-icon name="check" />
                            </button>
                            <button class="btn btn--sm btn--icon" type="button" aria-label="Cancelar" (click)="cancelEdit()">
                              <sid3-icon name="x" />
                            </button>
                          </form>
                        } @else {
                          <div class="cell-main">
                            <strong class="truncate">{{ connection.displayName ?? 'Google Drive' }}</strong>
                            <span class="truncate">{{ connection.providerAccountEmail ?? 'Conta ainda não identificada' }}</span>
                          </div>
                        }
                      </div>
                    </td>
                    <td data-label="Projetos">
                      @if (connection.projects.length === 0) {
                        <span class="muted text-xs">Não vinculada</span>
                      } @else {
                        <span class="text-xs" [title]="projectNames(connection)">{{ projectNames(connection) }}</span>
                      }
                    </td>
                    <td data-label="Permissões">
                      <div class="cluster" style="gap: 4px">
                        <span class="tag">Pasta sid3/</span>
                        @if (hasReadonlyScope(connection)) {
                          <span class="tag">Meu Drive</span>
                        }
                      </div>
                    </td>
                    <td data-label="Status">
                      <div class="stack-sm" style="gap: 4px; justify-items: start">
                        <div class="cluster" style="gap: 4px">
                          <span [class]="'chip chip--' + statusTone(connection.status)">{{ statusLabel(connection.status) }}</span>
                          @if (connection.sid3RootFolderStatus === 'PENDING_CONFIRMATION') {
                            <span class="chip chip--warn">Confirmar sid3</span>
                          }
                        </div>
                        @if (connection.status === 'ERROR' && connection.lastError) {
                          <span class="text-xs text-danger">{{ errorLabel(connection.lastError) }}</span>
                        }
                      </div>
                    </td>
                    <td class="col-date mono text-xs" data-label="Conectada em">{{ connection.createdAt | date: 'dd/MM/yyyy' }}</td>
                    <td class="col-actions" (click)="$event.stopPropagation()">
                      <div class="cell-actions">
                        @if (connection.sid3RootFolderStatus === 'PENDING_CONFIRMATION') {
                          <button class="btn btn--sm btn--primary" type="button" (click)="openSid3RootDialog(connection)">
                            Resolver pasta
                          </button>
                        } @else if (connection.status !== 'CONNECTED') {
                          <button
                            class="btn btn--sm"
                            type="button"
                            [disabled]="reauthorizingId() === connection.id"
                            (click)="reauthorize(connection)"
                          >
                            <sid3-icon name="refresh" [spin]="reauthorizingId() === connection.id" />Reconectar
                          </button>
                        }
                        <sid3-menu [label]="'Ações de ' + (connection.displayName ?? 'Google Drive')">
                          <button class="menu-item" type="button" role="menuitem" (click)="startEdit(connection)">
                            <sid3-icon name="pencil" />Renomear
                          </button>
                          @if (connection.status === 'CONNECTED') {
                            <button class="menu-item" type="button" role="menuitem" (click)="reauthorize(connection)">
                              <sid3-icon name="refresh" />Reconectar OAuth
                            </button>
                          }
                          @if (connection.status !== 'REVOKED') {
                            <button class="menu-item" type="button" role="menuitem" (click)="revoke(connection)">
                              <sid3-icon name="ban" />Revogar acesso
                            </button>
                          }
                          <hr class="menu-sep" />
                          <button class="menu-item menu-item--danger" type="button" role="menuitem" (click)="deleteConnection(connection)">
                            <sid3-icon name="trash" />Excluir conexão
                          </button>
                        </sid3-menu>
                      </div>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="6">
                      <sid3-empty-state icon="search" title="Nenhuma conexão encontrada" [compact]="true">
                        <button class="btn btn--sm" type="button" (click)="query.set(''); onlyAttention.set(false)">Limpar filtros</button>
                      </sid3-empty-state>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      @if (selectedConnection(); as conn) {
        <sid3-resource-inspector
          eyebrow="Detalhes da Conexão"
          [title]="conn.displayName ?? 'Google Drive'"
          [subtitle]="conn.providerAccountEmail"
          (closed)="selectedConnection.set(null)"
        >
          <div class="stack-sm">
            <div class="cluster" style="gap: var(--space-2)">
              <span [class]="'chip chip--' + statusTone(conn.status)">{{ statusLabel(conn.status) }}</span>
              <span class="chip chip--neutral">
                {{
                  conn.sid3RootFolderStatus === 'CONFIRMED'
                    ? 'Pasta sid3 confirmada'
                    : conn.sid3RootFolderStatus === 'PENDING_CONFIRMATION'
                      ? 'Pasta sid3 pendente'
                      : 'Aguardando primeiro envio'
                }}
              </span>
            </div>

            @if (loadingQuota()) {
              <p class="text-xs muted">Consultando cota física no Google Drive...</p>
            } @else if (connectionQuota(); as q) {
              <sid3-storage-capacity-meter
                label="Cota física da conta"
                [sid3Bytes]="q.sizeBytes"
                [driveUsageBytes]="q.driveQuotaUsageBytes"
                [driveLimitBytes]="q.driveQuotaLimitBytes"
              />
            } @else {
              <p class="text-xs muted">Cota física indisponível ou conexão não ativa no momento.</p>
            }

            <div class="stack-sm">
              <span class="hz-inspector__eyebrow">Projetos vinculados ({{ conn.projects.length }})</span>
              @if (conn.projects.length === 0) {
                <p class="text-xs muted">Ainda não vinculada a nenhum projeto. Acesse Armazenamento no projeto desejado para vincular.</p>
              } @else {
                <div class="cluster" style="gap: var(--space-1)">
                  @for (proj of conn.projects; track proj.id) {
                    <a class="chip" routerLink="/storage">{{ proj.name }}</a>
                  }
                </div>
              }
            </div>

            <div class="callout callout--info">
              <sid3-icon name="shield" />
              <span class="callout__text text-xs">
                <strong>Reconectar</strong> renova tokens OAuth sem apagar objetos. <strong>Revogar</strong> interrompe leitura/escrita desta conta imediatamente em todos os projetos vinculados.
              </span>
            </div>
          </div>

          <footer inspector-footer class="hz-inspector__foot">
            <button class="btn btn--sm" type="button" (click)="reauthorize(conn)">Reconectar</button>
            <button class="btn btn--sm btn--danger" type="button" (click)="deleteConnection(conn)">Excluir</button>
          </footer>
        </sid3-resource-inspector>
      }
    </div>

    @if (isConnectDialogOpen()) {
      <sid3-modal
        title="Conectar Google Drive"
        subtitle="Você será redirecionado ao Google para autorizar a conta escolhida."
        icon="plug"
        [dismissable]="!isConnecting()"
        (closed)="closeConnectDialog()"
      >
        <form id="connect-form" class="field" (submit)="$event.preventDefault(); connectGoogle()">
          <label class="field__label" for="connect-name">Nome identificador</label>
          <input
            id="connect-name"
            class="input"
            type="text"
            maxlength="100"
            autocomplete="off"
            data-autofocus
            [value]="connectName()"
            [placeholder]="defaultConnectionName"
            (input)="connectName.set($any($event.target).value)"
            aria-describedby="connect-name-hint"
          />
          <span class="field__hint" id="connect-name-hint">
            Ex.: "Drive Pessoal", "Workspace Mídia". Em branco, usa {{ defaultConnectionName }}.
          </span>
        </form>
        <footer modal-footer class="modal__footer">
          <button class="btn" type="button" [disabled]="isConnecting()" (click)="closeConnectDialog()">Cancelar</button>
          <button class="btn btn--primary" type="submit" form="connect-form" [disabled]="isConnecting()">
            @if (isConnecting()) {
              <sid3-icon name="loader" [spin]="true" />Redirecionando...
            } @else {
              Continuar no Google<sid3-icon name="external" />
            }
          </button>
        </footer>
      </sid3-modal>
    }

    @if (sid3RootDialogConnection(); as connection) {
      <sid3-modal
        role="alertdialog"
        title='Pasta "sid3" já existe neste Drive'
        icon="folder"
        [dismissable]="!isResolvingSid3Root()"
        (closed)="closeSid3RootDialog()"
      >
        <p>
          Encontramos uma pasta <strong>sid3</strong> na raiz de
          <strong>{{ connection.providerAccountEmail ?? connection.displayName ?? 'sua conta' }}</strong> que não foi criada pelo SID3.
          Escolha reutilizá-la para os envios ou pedir ao SID3 para criar uma pasta dedicada.
        </p>
        @if (sid3RootDialogError()) {
          <div class="callout callout--danger" role="alert">
            <sid3-icon name="alert" />
            <span class="callout__text">{{ sid3RootDialogError() }}</span>
          </div>
        }
        <footer modal-footer class="modal__footer">
          <button class="btn" type="button" [disabled]="isResolvingSid3Root()" (click)="closeSid3RootDialog()">Cancelar</button>
          <button class="btn" type="button" [disabled]="isResolvingSid3Root()" (click)="resolveSid3Root(connection, 'DECLINE')">
            Criar pasta nova
          </button>
          <button class="btn btn--primary" type="button" [disabled]="isResolvingSid3Root()" (click)="resolveSid3Root(connection, 'CONFIRM')">
            @if (isResolvingSid3Root()) {
              <sid3-icon name="loader" [spin]="true" />
            }
            Usar esta pasta
          </button>
        </footer>
      </sid3-modal>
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
export class ConnectionsPageComponent {
  private readonly connectionsService = inject(ConnectionsService);
  private readonly statsService = inject(StatsService);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected readonly initials = initials;
  protected readonly plural = plural;
  protected readonly statusLabel = connectionStatusLabel;
  protected readonly statusTone = connectionStatusTone;
  protected readonly sort = new TableSort<ConnectionSortKey>('name');
  protected readonly query = signal('');
  protected readonly onlyAttention = signal(false);
  protected readonly loadError = signal<{ message: string; details: string | null } | null>(null);

  protected readonly connections = signal<Connection[]>([]);
  protected readonly selectedConnection = signal<Connection | null>(null);
  protected readonly connectionQuota = signal<ConnectionStorageSummary | null>(null);
  protected readonly loadingQuota = signal(false);
  protected readonly isLoading = signal(true);
  protected readonly isConnecting = signal(false);
  protected readonly isConnectDialogOpen = signal(false);
  protected readonly connectName = signal(DEFAULT_CONNECTION_DISPLAY_NAME);
  protected readonly defaultConnectionName = DEFAULT_CONNECTION_DISPLAY_NAME;
  protected readonly reauthorizingId = signal<string | null>(null);
  protected readonly editingId = signal<string | null>(null);
  protected readonly editingName = signal('');
  protected readonly sid3RootDialogConnection = signal<Connection | null>(null);
  protected readonly isResolvingSid3Root = signal(false);
  protected readonly sid3RootDialogError = signal<string | null>(null);

  private readonly needsAttention = (connection: Connection): boolean =>
    connection.status !== 'CONNECTED' || connection.sid3RootFolderStatus === 'PENDING_CONFIRMATION';

  protected readonly connectedCount = computed(() => this.connections().filter((c) => c.status === 'CONNECTED').length);
  protected readonly attentionCount = computed(() => this.connections().filter(this.needsAttention).length);

  protected readonly visibleConnections = computed(() => {
    const query = this.query();
    const onlyAttention = this.onlyAttention();
    const rows = this.connections().filter(
      (connection) =>
        (!onlyAttention || this.needsAttention(connection)) &&
        matchesQuery(query, connection.displayName, connection.providerAccountEmail, this.projectNames(connection))
    );
    return this.sort.apply(rows, {
      name: (connection) => connection.displayName ?? connection.providerAccountEmail,
      status: (connection) => connectionStatusLabel(connection.status),
      createdAt: (connection) => connection.createdAt
    });
  });

  constructor() {
    this.loadConnections();
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  protected hasReadonlyScope(connection: Connection): boolean {
    return connection.scopes.some((s) => s.includes('drive.readonly'));
  }

  protected inspectConnection(connection: Connection): void {
    this.selectedConnection.set(connection);
    this.connectionQuota.set(null);
    if (connection.status !== 'CONNECTED') return;

    this.loadingQuota.set(true);
    this.statsService
      .getConnectionStats(connection.id)
      .pipe(finalize(() => this.loadingQuota.set(false)))
      .subscribe({
        next: (summary) => {
          if (this.selectedConnection()?.id === connection.id) {
            this.connectionQuota.set(summary);
          }
        },
        error: () => this.connectionQuota.set(null)
      });
  }

  openConnectDialog(): void {
    this.connectName.set(DEFAULT_CONNECTION_DISPLAY_NAME);
    this.isConnectDialogOpen.set(true);
  }

  closeConnectDialog(): void {
    if (this.isConnecting()) return;
    this.isConnectDialogOpen.set(false);
  }

  connectGoogle(): void {
    const displayName = this.connectName().trim() || DEFAULT_CONNECTION_DISPLAY_NAME;
    this.isConnecting.set(true);
    this.connectionsService
      .createGoogleAuthorizationUrl({ displayName })
      .pipe(finalize(() => this.isConnecting.set(false)))
      .subscribe({
        next: (response) => window.location.assign(response.authorizationUrl),
        error: (error: unknown) => {
          this.isConnectDialogOpen.set(false);
          this.notifications.error(toApiErrorMessage(error));
        }
      });
  }

  startEdit(connection: Connection): void {
    this.editingId.set(connection.id);
    this.editingName.set(connection.displayName ?? '');
  }

  cancelEdit(): void {
    this.editingId.set(null);
    this.editingName.set('');
  }

  saveDisplayName(connection: Connection): void {
    const name = this.editingName().trim() || null;
    this.editingId.set(null);
    this.editingName.set('');
    if (name === connection.displayName) return;

    this.connectionsService.updateConnection(connection.id, { displayName: name }).subscribe({
      next: (updated) => {
        this.connections.update((items) => items.map((item) => (item.id === updated.id ? updated : item)));
        if (this.selectedConnection()?.id === updated.id) this.selectedConnection.set(updated);
        this.notifications.success('Nome da conexão atualizado.');
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }

  reauthorize(connection: Connection): void {
    this.reauthorizingId.set(connection.id);
    this.connectionsService
      .reauthorizeConnection(connection.id)
      .pipe(finalize(() => this.reauthorizingId.set(null)))
      .subscribe({
        next: (response) => window.location.assign(response.authorizationUrl),
        error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
      });
  }

  async revoke(connection: Connection): Promise<void> {
    const name = connection.displayName ?? connection.provider;
    const impact =
      connection.projects.length > 0
        ? ` Projetos afetados: ${this.projectNames(connection)}.`
        : '';
    const confirmed = await this.confirm.ask({
      title: `Revogar o acesso de "${name}"?`,
      message: `O acesso do SID3 é cancelado no Google e os buckets desta conta param de gravar/ler até reconexão.${impact}`,
      confirmLabel: 'Revogar acesso'
    });
    if (!confirmed) return;

    this.connectionsService.revokeConnection(connection.id).subscribe({
      next: (updated) => {
        this.connections.update((items) => items.map((item) => (item.id === updated.id ? updated : item)));
        if (this.selectedConnection()?.id === updated.id) this.selectedConnection.set(updated);
        this.notifications.success(`Acesso de "${name}" revogado.`);
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }

  protected projectNames(connection: Connection): string {
    return connection.projects.map((project) => project.name).join(', ');
  }

  protected errorLabel(code: string): string {
    if (code === 'ACCOUNT_MISMATCH') return 'Tokens de outra conta Google: reconecte com a conta original.';
    if (code === 'AUTHORIZATION_FAILED') return 'O Google recusou a autorização: reconecte.';
    return code;
  }

  async deleteConnection(connection: Connection): Promise<void> {
    const name = connection.displayName ?? connection.provider;
    const confirmed = await this.confirm.ask({
      title: `Excluir a conexão "${name}"?`,
      message: 'Só é possível quando nenhum bucket, pool ou arquivo depende dela. Essa ação não pode ser desfeita.',
      confirmLabel: 'Excluir conexão'
    });
    if (!confirmed) return;

    this.connectionsService.deleteConnection(connection.id).subscribe({
      next: () => {
        this.connections.update((items) => items.filter((item) => item.id !== connection.id));
        if (this.selectedConnection()?.id === connection.id) this.selectedConnection.set(null);
        this.notifications.success(`Conexão "${name}" excluída.`);
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }

  openSid3RootDialog(connection: Connection): void {
    this.sid3RootDialogError.set(null);
    this.sid3RootDialogConnection.set(connection);
  }

  closeSid3RootDialog(): void {
    if (this.isResolvingSid3Root()) return;
    this.sid3RootDialogConnection.set(null);
    this.sid3RootDialogError.set(null);
  }

  resolveSid3Root(connection: Connection, decision: Sid3RootFolderDecision): void {
    this.sid3RootDialogError.set(null);
    this.isResolvingSid3Root.set(true);
    this.connectionsService
      .confirmSid3RootFolder(connection.id, { decision })
      .pipe(finalize(() => this.isResolvingSid3Root.set(false)))
      .subscribe({
        next: (updated) => {
          this.connections.update((items) => items.map((item) => (item.id === updated.id ? updated : item)));
          if (this.selectedConnection()?.id === updated.id) this.selectedConnection.set(updated);
          this.sid3RootDialogConnection.set(null);
          this.notifications.success(decision === 'CONFIRM' ? 'Pasta sid3 confirmada.' : 'O SID3 vai criar uma pasta sid3 nova.');
        },
        error: (error: unknown) => this.sid3RootDialogError.set(toApiErrorMessage(error))
      });
  }

  loadConnections(): void {
    this.isLoading.set(true);
    this.loadError.set(null);
    this.connectionsService
      .listConnections()
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (connections) => this.connections.set(connections),
        error: (error: unknown) => this.loadError.set({ message: toApiErrorMessage(error), details: toApiErrorDetails(error) })
      });
  }
}
