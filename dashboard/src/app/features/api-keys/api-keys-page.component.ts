import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { SID3_API_BASE_URL } from '../../core/api/api.config';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { formatCount, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { matchesQuery, TableSort } from '../../shared/ui/table-sort';
import { ApiKey, ApiKeyCreated } from './api-key.models';
import { ApiKeysService } from './api-keys.service';

type ApiKeySortKey = 'name' | 'lastUsedAt' | 'createdAt';

@Component({
  selector: 'sid3-api-keys-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    RouterLinkActive,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldErrorComponent,
    IconComponent,
    MenuComponent,
    ModalComponent,
    NoProjectStateComponent,
    PageHeaderComponent,
    SkeletonComponent
  ],
  template: `
    <sid3-page-header
      title="Chaves de API"
      description="Credenciais programáticas com hash SHA-256 para autenticar SDKs, automações e scripts neste projeto."
    >
      <a class="btn" routerLink="/docs">
        <sid3-icon name="terminal" size="sm" />Docs &amp; Playground
      </a>
      @if (selectedProjectId()) {
        <button class="btn btn--primary" type="button" (click)="openCreate()">
          <sid3-icon name="plus" />Nova chave de API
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
      @if (apiKeys().length > 0) {
        <section class="hz-ribbon" aria-label="Resumo das credenciais">
          <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
            <span class="hz-ribbon__label">Chaves ativas</span>
            <span class="hz-ribbon__value">{{ count(activeCount()) }}</span>
            <span class="hz-ribbon__sub">no projeto {{ selectedProject()?.name ?? '' }}</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Revogadas</span>
            <span class="hz-ribbon__value">{{ count(apiKeys().length - activeCount()) }}</span>
            <span class="hz-ribbon__sub">histórico auditável preservado</span>
          </article>
          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Armazenamento</span>
            <span class="hz-ribbon__value" style="font-size: var(--text-md)">Zero-Knowledge (SHA-256)</span>
            <span class="hz-ribbon__sub">segredo exibido apenas na criação</span>
          </article>
        </section>
      }

      <section class="card" style="padding: var(--space-4)">
        @if (isLoading() && apiKeys().length === 0) {
          <sid3-skeleton [count]="3" label="Carregando chaves de API" />
        } @else if (loadError(); as failure) {
          <sid3-error-state
            title="Não foi possível carregar as chaves"
            [message]="failure.message"
            [details]="failure.details"
            [busy]="isLoading()"
            (retry)="reload()"
          />
        } @else if (apiKeys().length === 0) {
          <sid3-empty-state
            icon="key"
            title="Nenhuma chave de API neste projeto"
            description="Crie uma chave para autenticar requisições via cabeçalho X-SID3-API-Key sem depender de sessão de usuário."
          >
            <button class="btn btn--primary" type="button" (click)="openCreate()">
              <sid3-icon name="plus" />Criar primeira chave
            </button>
          </sid3-empty-state>
        } @else {
          <div class="toolbar">
            <div class="toolbar__group">
              <label class="input-icon toolbar__search">
                <span class="sr-only">Buscar chave</span>
                <sid3-icon name="search" />
                <input
                  class="input input--sm"
                  type="search"
                  placeholder="Buscar por nome ou prefixo"
                  [value]="query()"
                  (input)="query.set($any($event.target).value)"
                />
              </label>
              <div class="segmented" role="group" aria-label="Filtrar por status">
                <button type="button" [attr.aria-selected]="statusFilter() === 'active'" (click)="statusFilter.set('active')">
                  Ativas ({{ activeCount() }})
                </button>
                <button type="button" [attr.aria-selected]="statusFilter() === 'all'" (click)="statusFilter.set('all')">
                  Todas ({{ apiKeys().length }})
                </button>
              </div>
            </div>
            <span class="muted text-xs">
              <sid3-icon name="shield" size="sm" /> Apenas o prefixo identificador fica visível após a criação.
            </span>
          </div>

          <div class="table-wrap" style="margin-top: var(--space-3)">
            <table class="table table--responsive">
              <thead>
                <tr>
                  <th [attr.aria-sort]="sort.aria('name')">
                    <button class="sort-btn" type="button" (click)="sort.toggle('name')">
                      Identificação <sid3-icon [name]="sort.icon('name')" size="sm" />
                    </button>
                  </th>
                  <th>Prefixo</th>
                  <th [attr.aria-sort]="sort.aria('lastUsedAt')">
                    <button class="sort-btn" type="button" (click)="sort.toggle('lastUsedAt')">
                      Último uso <sid3-icon [name]="sort.icon('lastUsedAt')" size="sm" />
                    </button>
                  </th>
                  <th>Status</th>
                  <th class="col-actions"><span class="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                @for (apiKey of visibleKeys(); track apiKey.id) {
                  <tr>
                    <td class="cell-primary">
                      <div class="cell-main">
                        <strong>
                          {{ apiKey.name }}
                          @if (apiKey.s3Enabled) {
                            <span class="chip chip--neutral" title="Também aceita como credencial S3">S3</span>
                          }
                        </strong>
                        <span class="text-xs muted">Criada em {{ apiKey.createdAt | date: 'dd/MM/yyyy' }}</span>
                      </div>
                    </td>
                    <td data-label="Prefixo">
                      <code class="code-inline">{{ apiKey.prefix }}...</code>
                    </td>
                    <td class="col-date mono text-xs" data-label="Último uso">
                      {{ apiKey.lastUsedAt ? (apiKey.lastUsedAt | date: 'dd/MM/yyyy HH:mm') : 'Nunca utilizada' }}
                    </td>
                    <td data-label="Status">
                      <span [class]="apiKey.revokedAt ? 'chip chip--neutral' : 'chip chip--ok'">
                        {{ apiKey.revokedAt ? 'Revogada' : 'Ativa' }}
                      </span>
                    </td>
                    <td class="col-actions col-actions--corner">
                      <sid3-menu [label]="'Ações da chave ' + apiKey.name">
                        <button class="menu-item" type="button" role="menuitem" (click)="renew(apiKey)">
                          <sid3-icon name="rotate" />Regenerar segredo
                        </button>
                        <hr class="menu-sep" />
                        <button
                          class="menu-item menu-item--danger"
                          type="button"
                          role="menuitem"
                          [disabled]="!!apiKey.revokedAt"
                          (click)="revoke(apiKey)"
                        >
                          <sid3-icon name="ban" />Revogar chave
                        </button>
                      </sid3-menu>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="5">
                      <sid3-empty-state icon="search" title="Nenhuma chave encontrada" [compact]="true">
                        <button class="btn btn--sm" type="button" (click)="query.set(''); statusFilter.set('all')">Limpar filtros</button>
                      </sid3-empty-state>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="table-footer">{{ plural(visibleKeys().length, 'chave', 'chaves') }}</div>
        }
      </section>
    }

    @if (dialog(); as mode) {
      <sid3-modal
        [title]="createdSecret() ? 'Copie sua chave secreta agora' : 'Nova chave de API'"
        [subtitle]="createdSecret() ? null : 'Projeto: ' + (selectedProject()?.name ?? '')"
        [icon]="createdSecret() ? 'key' : null"
        [dismissable]="!isSubmitting() && !createdSecret()"
        (closed)="closeDialog()"
      >
        @if (createdSecret(); as secret) {
          <div class="callout callout--warn" role="alert">
            <sid3-icon name="alert" />
            <span class="callout__text">
              @if (createdKey()?.s3Enabled) {
                Este segredo não poderá ser exibido novamente após fechar esta janela. Como a chave tem acesso S3, o SID3 guarda
                além do hash uma cópia cifrada (AES-256-GCM), necessária para conferir as assinaturas S3.
              } @else {
                Por segurança, o SID3 armazena apenas o hash SHA-256 desta chave. Este segredo não poderá ser exibido novamente após fechar esta janela.
              }
            </span>
          </div>
          <div class="field">
            <span class="field__label">Segredo {{ mode === 'renew' ? 'regenerado' : 'gerado' }}</span>
            <div class="input-group">
              <input class="input mono" readonly [value]="secret" aria-label="Segredo da chave" (focus)="$any($event.target).select()" />
              <button class="btn" type="button" data-autofocus (click)="copy(secret, 'secret')">
                <sid3-icon [name]="copied() === 'secret' ? 'check' : 'copy'" />{{ copied() === 'secret' ? 'Copiado' : 'Copiar' }}
              </button>
            </div>
            <span class="field__hint">
              Envie no cabeçalho HTTP <code class="code-inline">X-SID3-API-Key</code>.
              @if (createdKey()?.s3Enabled) {
                Na interface S3, este mesmo valor é o Secret Access Key.
              }
            </span>
          </div>
          @if (createdKey()?.s3Enabled) {
            <div class="field">
              <span class="field__label">Acesso S3 (rclone, Dokploy, SDKs AWS)</span>
              <div class="input-group">
                <input class="input mono" readonly [value]="s3Endpoint" aria-label="Endpoint S3" (focus)="$any($event.target).select()" />
                <button class="btn" type="button" (click)="copy(s3Endpoint, 'endpoint')">
                  <sid3-icon [name]="copied() === 'endpoint' ? 'check' : 'copy'" />Endpoint
                </button>
              </div>
              <div class="input-group">
                <input class="input mono" readonly [value]="createdKey()?.prefix ?? ''" aria-label="Access Key ID" (focus)="$any($event.target).select()" />
                <button class="btn" type="button" (click)="copy(createdKey()?.prefix ?? '', 'access')">
                  <sid3-icon [name]="copied() === 'access' ? 'check' : 'copy'" />Access Key ID
                </button>
              </div>
              <span class="field__hint">
                Secret Access Key: o segredo acima. Região: <code class="code-inline">us-east-1</code>. Provider:
                <code class="code-inline">Other</code>, com path-style. O bucket S3 é o nome de um bucket deste projeto.
              </span>
            </div>
          }
        } @else {
          <form id="api-key-form" class="field" [formGroup]="form" (ngSubmit)="createApiKey()">
            <label class="field__label" for="api-key-name">
              Nome identificador<span class="field__req" aria-hidden="true">*</span>
            </label>
            <input
              id="api-key-name"
              class="input"
              type="text"
              formControlName="name"
              placeholder="Ex.: Backend Produção, Worker Sync"
              data-autofocus
              aria-describedby="api-key-name-error api-key-name-hint"
            />
            <sid3-field-error
              id="api-key-name-error"
              [control]="form.controls.name"
              [messages]="{ required: 'Dê um nome para identificar a chave.', minlength: 'Use pelo menos 2 caracteres.' }"
            />
            <span class="field__hint" id="api-key-name-hint">Ajuda a identificar qual sistema utiliza esta credencial nos logs de auditoria.</span>
            <label class="check" style="margin-top: var(--space-3)">
              <input type="checkbox" formControlName="s3Enabled" aria-describedby="api-key-s3-hint" />
              Permitir acesso S3 (rclone, Dokploy, SDKs AWS)
            </label>
            <span class="field__hint" id="api-key-s3-hint">
              A assinatura S3 exige que o SID3 guarde uma cópia cifrada do segredo. Deixe desmarcado se a chave só usa a API REST.
            </span>
          </form>
        }
        <footer modal-footer class="modal__footer">
          @if (createdSecret()) {
            <a class="btn" routerLink="/docs" (click)="closeDialog()">
              <sid3-icon name="terminal" size="sm" />Ir para Docs &amp; Playground
            </a>
            <button class="btn btn--primary" type="button" (click)="closeDialog()">Já salvei, concluir</button>
          } @else {
            <button class="btn" type="button" [disabled]="isSubmitting()" (click)="closeDialog()">Cancelar</button>
            <button class="btn btn--primary" type="submit" form="api-key-form" [disabled]="isSubmitting()">
              @if (isSubmitting()) {
                <sid3-icon name="loader" [spin]="true" />Criando...
              } @else {
                Gerar chave
              }
            </button>
          }
        </footer>
      </sid3-modal>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ApiKeysPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  private readonly apiKeysService = inject(ApiKeysService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);
  protected readonly s3Endpoint = `${new URL(inject(SID3_API_BASE_URL)).origin}/s3`;

  protected readonly projects = this.projectContext.projects;
  protected readonly apiKeys = signal<ApiKey[]>([]);
  protected readonly selectedProjectId = computed(() => this.projectContext.currentProjectId() ?? '');
  protected readonly selectedProject = computed(() => this.projects().find((project) => project.id === this.selectedProjectId()));
  protected readonly createdSecret = signal<string | null>(null);
  protected readonly createdKey = signal<ApiKeyCreated['apiKey'] | null>(null);
  protected readonly copied = signal<'secret' | 'endpoint' | 'access' | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly isSubmitting = signal(false);
  protected readonly loadError = signal<{ message: string; details: string | null } | null>(null);
  protected readonly dialog = signal<'create' | 'renew' | null>(null);
  protected readonly query = signal('');
  protected readonly statusFilter = signal<'active' | 'all'>('active');
  protected readonly sort = new TableSort<ApiKeySortKey>('name');
  protected readonly plural = plural;
  protected readonly form = this.formBuilder.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    s3Enabled: [false]
  });

  protected readonly activeCount = computed(() => this.apiKeys().filter((apiKey) => !apiKey.revokedAt).length);

  protected readonly visibleKeys = computed(() => {
    const query = this.query();
    const onlyActive = this.statusFilter() === 'active';
    const rows = this.apiKeys().filter(
      (apiKey) => (!onlyActive || !apiKey.revokedAt) && matchesQuery(query, apiKey.name, apiKey.prefix)
    );
    return this.sort.apply(rows, {
      name: (apiKey) => apiKey.name,
      lastUsedAt: (apiKey) => apiKey.lastUsedAt,
      createdAt: (apiKey) => apiKey.createdAt
    });
  });

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(takeUntilDestroyed())
      .subscribe((projectId) => {
        if (projectId) {
          this.loadApiKeys(projectId);
        } else {
          this.isLoading.set(false);
        }
      });
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  openCreate(): void {
    this.form.reset();
    this.createdSecret.set(null);
    this.copied.set(null);
    this.dialog.set('create');
  }

  closeDialog(): void {
    if (this.isSubmitting()) return;
    this.dialog.set(null);
    this.createdSecret.set(null);
    this.createdKey.set(null);
  }

  reload(): void {
    const projectId = this.selectedProjectId();
    if (projectId) this.loadApiKeys(projectId);
  }

  copy(value: string, what: 'secret' | 'endpoint' | 'access'): void {
    if (!value) return;
    void navigator.clipboard.writeText(value).then(() => {
      this.copied.set(what);
      setTimeout(() => this.copied.set(null), 2000);
    });
  }

  private showCreated(created: ApiKeyCreated): void {
    this.createdKey.set(created.apiKey);
    this.createdSecret.set(created.secret);
  }

  createApiKey(): void {
    const projectId = this.selectedProjectId();
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (!projectId || this.isSubmitting()) return;

    this.createdSecret.set(null);
    this.copied.set(null);
    this.isSubmitting.set(true);
    this.apiKeysService
      .createApiKey(projectId, this.form.getRawValue())
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (created) => {
          this.apiKeys.update((apiKeys) => [...apiKeys, created.apiKey]);
          this.showCreated(created);
          this.form.reset();
          this.notifications.success(`Chave "${created.apiKey.name}" gerada.`);
        },
        error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
      });
  }

  async renew(apiKey: ApiKey): Promise<void> {
    const projectId = this.selectedProjectId();
    if (!projectId) return;

    const confirmed = await this.confirm.ask({
      title: `Regenerar o segredo de "${apiKey.name}"?`,
      message:
        'Atenção: o segredo anterior será invalidado imediatamente. Qualquer servidor ou automação usando a chave antiga perderá acesso até ser atualizado.',
      confirmLabel: 'Invalidar antigo e gerar novo'
    });
    if (!confirmed) return;

    this.createdSecret.set(null);
    this.copied.set(null);

    this.apiKeysService.regenerateApiKey(projectId, apiKey.id).subscribe({
      next: (created) => {
        this.apiKeys.update((keys) => keys.map((k) => (k.id === apiKey.id ? created.apiKey : k)));
        this.showCreated(created);
        this.dialog.set('renew');
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }

  async revoke(apiKey: ApiKey): Promise<void> {
    const projectId = this.selectedProjectId();
    if (!projectId) return;

    const confirmed = await this.confirm.ask({
      title: `Revogar permanentemente "${apiKey.name}"?`,
      message: 'Requisições com este segredo serão bloqueadas imediatamente. Esta ação não pode ser desfeita.',
      confirmLabel: 'Revogar chave'
    });
    if (!confirmed) return;

    this.apiKeysService.revokeApiKey(projectId, apiKey.id).subscribe({
      next: () => {
        this.apiKeys.update((apiKeys) =>
          apiKeys.map((item) => (item.id === apiKey.id ? { ...item, revokedAt: new Date().toISOString() } : item))
        );
        this.notifications.success(`Chave "${apiKey.name}" revogada.`);
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }

  private loadApiKeys(projectId: string): void {
    this.isLoading.set(true);
    this.loadError.set(null);
    this.apiKeysService
      .listApiKeys(projectId)
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (apiKeys) => this.apiKeys.set(apiKeys),
        error: (error: unknown) => this.loadError.set({ message: toApiErrorMessage(error), details: toApiErrorDetails(error) })
      });
  }
}
