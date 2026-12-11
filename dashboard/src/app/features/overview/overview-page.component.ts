import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, filter, finalize, forkJoin, of, switchMap, tap } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { TransferCenterService } from '../../core/transfers/transfer-center.service';
import { WorkspacePreferencesService } from '../../core/workspace/workspace-preferences.service';
import { ApiSnippetComponent } from '../../shared/horizon/api-snippet.component';
import { StorageCapacityMeterComponent } from '../../shared/horizon/storage-capacity-meter.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { formatBytes, formatCount, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { BucketsService } from '../buckets/buckets.service';
import { Connection, DEFAULT_CONNECTION_DISPLAY_NAME } from '../connections/connection.models';
import { ConnectionsService } from '../connections/connections.service';
import { OperationLog, OperationType } from '../logs/operation-log.models';
import { ProjectAlert, ProjectOverview, ProjectTopology } from '../projects/project.models';
import { ProjectsService } from '../projects/projects.service';

@Component({
  selector: 'sid3-overview-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    PageHeaderComponent,
    IconComponent,
    SkeletonComponent,
    ErrorStateComponent,
    FieldErrorComponent,
    StorageCapacityMeterComponent,
    ApiSnippetComponent
  ],
  template: `
    @if (projectContext.loaded() && !projectContext.currentProject()) {
      <sid3-page-header
        title="Centro Operacional SID3"
        description="Crie seu primeiro projeto para organizar buckets virtuais, pools multi-Drive e chaves de API."
      />

      <section class="card launchpad-hero" aria-labelledby="first-project-title">
        <div class="launchpad-hero__grid">
          <div class="stack-sm">
            <span class="chip chip--accent" style="width: fit-content">
              <sid3-icon name="zap" size="sm" />Primeiro sucesso
            </span>
            <h2 id="first-project-title" style="font-size: var(--text-xl)">Comece criando um projeto</h2>
            <p class="muted" style="max-width: 52ch">
              Um projeto funciona como um ambiente isolado (produção, staging ou app específico) que agrupa conexões do Google Drive,
              buckets e credenciais de integração.
            </p>
            <div class="cluster text-xs muted" style="gap: var(--space-4); margin-top: var(--space-2)">
              <span class="cluster" style="gap: 6px"><sid3-icon name="check" size="sm" />Isolamento por projeto</span>
              <span class="cluster" style="gap: 6px"><sid3-icon name="check" size="sm" />API REST dedicada</span>
              <span class="cluster" style="gap: 6px"><sid3-icon name="check" size="sm" />Sem lock-in dos seus arquivos</span>
            </div>
          </div>

          <form class="stack-sm" [formGroup]="createProjectForm" (ngSubmit)="createFirstProject()" novalidate>
            <div class="field">
              <label class="field__label" for="first-project-name">Nome do projeto</label>
              <input
                id="first-project-name"
                class="input"
                type="text"
                formControlName="name"
                placeholder="Ex.: Produção, App Mobile, Mídia"
                aria-describedby="first-project-error"
              />
              <sid3-field-error
                id="first-project-error"
                [control]="createProjectForm.controls.name"
                [messages]="{ required: 'Informe o nome do projeto.', minlength: 'Use pelo menos 2 caracteres.' }"
              />
            </div>
            <button class="btn btn--primary btn--lg" type="submit" [disabled]="isCreatingProject()">
              @if (isCreatingProject()) {
                <sid3-icon name="loader" [spin]="true" />Criando projeto...
              } @else {
                <sid3-icon name="plus" />Criar projeto e iniciar configuração
              }
            </button>
          </form>
        </div>
      </section>
    } @else {
      <sid3-page-header
        [title]="projectContext.currentProject()?.name ?? 'Início'"
        description="Resumo operacional, saúde da topologia e ações rápidas do projeto ativo."
      >
        <a class="btn" routerLink="/storage">
          <sid3-icon name="topology" size="sm" />Abrir Storage Canvas
        </a>
        <button class="btn" type="button" [disabled]="isLoading()" (click)="reload()">
          <sid3-icon name="refresh" [spin]="isLoading()" />{{ isLoading() ? 'Atualizando...' : 'Atualizar' }}
        </button>
        <a class="btn btn--primary" routerLink="/files">
          <sid3-icon name="upload" />Enviar arquivos
        </a>
      </sid3-page-header>

      @if (overview(); as data) {
        @if (errorMessage()) {
          <div class="callout callout--danger" role="alert">
            <sid3-icon name="alert" />
            <span class="callout__text">Não foi possível atualizar. Estes são os últimos dados carregados.</span>
            <button class="btn btn--sm" type="button" (click)="reload()">Tentar novamente</button>
          </div>
        }

        @if (data.alerts.length > 0) {
          <section class="stack-sm" aria-label="Pendências de atenção">
            @for (alert of data.alerts; track $index) {
              <div [class]="'callout callout--' + alertTone(alert)" role="alert">
                <sid3-icon [name]="alert.severity === 'info' ? 'info' : 'alert'" />
                <span class="callout__text">{{ alert.message }}</span>
                <a class="btn btn--sm" [routerLink]="alertLink(alert)">{{ alertAction(alert) }}</a>
              </div>
            }
          </section>
        }

        <!-- Editorial Telemetry Ribbon -->
        <section class="hz-ribbon" [style.opacity]="isLoading() ? 0.65 : 1" aria-label="Resumo operacional do projeto">
          <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
            <span class="hz-ribbon__label">Volume gerenciado SID3</span>
            <span class="hz-ribbon__value">{{ bytes(data.totals.totalBytes) }}</span>
            <span class="hz-ribbon__sub">{{ count(data.totals.objectCount) }} {{ data.totals.objectCount === 1 ? 'objeto ativo' : 'objetos ativos' }}</span>
          </article>

          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Operações (24h)</span>
            <span class="hz-ribbon__value">{{ count(opsTotal(data)) }}</span>
            <span class="hz-ribbon__sub">
              @if (data.operations24h; as ops) {
                {{ ops.uploads }} envios · {{ ops.downloads }} leituras ·
                <span [class.text-danger]="ops.failures > 0">{{ ops.failures }} falhas</span>
              } @else {
                {{ count(data.totals.uploads24h) }} envios · {{ count(data.totals.failedUploads24h) }} falhas
              }
            </span>
          </article>

          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Topologia ativa</span>
            <span class="hz-ribbon__value">{{ count(data.totals.bucketCount) }} {{ data.totals.bucketCount === 1 ? 'bucket' : 'buckets' }}</span>
            <span class="hz-ribbon__sub">
              {{ count(data.totals.connectionCount) }} drives · {{ count(data.totals.poolCount ?? topology()?.pools?.length ?? 0) }} pools
            </span>
          </article>

          <article class="hz-ribbon__cell">
            <span class="hz-ribbon__label">Acesso programável</span>
            <span class="hz-ribbon__value">{{ count(data.totals.activeApiKeyCount) }} {{ data.totals.activeApiKeyCount === 1 ? 'chave' : 'chaves' }}</span>
            <span class="hz-ribbon__sub">
              {{ count(data.totals.shareLinkCount ?? 0) }} links públicos ativos
            </span>
          </article>
        </section>

        <!-- Interactive Launchpad (shown while setup is incomplete) -->
        @if (!isSetupComplete(data)) {
          <section class="card" aria-labelledby="launchpad-heading">
            <header class="card__head">
              <div>
                <div class="hz-inspector__eyebrow">Jornada até o primeiro arquivo</div>
                <h2 id="launchpad-heading" class="card__title" style="margin-top: 4px">
                  Configurar infraestrutura ({{ setupDoneCount(data) }} de 4 concluídos)
                </h2>
              </div>
              <div class="cluster" style="gap: var(--space-3)">
                <div class="meter" style="width: 140px" aria-hidden="true">
                  <span [style.width.%]="setupDoneCount(data) * 25"></span>
                </div>
                <span class="mono text-xs muted">{{ setupDoneCount(data) * 25 }}%</span>
              </div>
            </header>

            <div class="launchpad-steps">
              <!-- Passo 1: Google Drive -->
              <article class="launchpad-step" [class.is-done]="data.setup.hasConnection">
                <div class="launchpad-step__head">
                  <span class="launchpad-step__num">{{ data.setup.hasConnection ? '✓' : '1' }}</span>
                  <div style="flex: 1; min-width: 0">
                    <strong>Conectar conta Google Drive</strong>
                    <p class="text-xs muted">
                      @if (data.setup.hasConnection) {
                        Conta vinculada ao projeto. Gerencie em Conexões ou adicione mais drives para formar um Storage Pool.
                      } @else {
                        Autorize uma conta Google Drive ou vincule uma conta já conectada na sua conta SID3.
                      }
                    </p>
                  </div>
                  @if (!data.setup.hasConnection) {
                    <div class="cluster" style="gap: var(--space-2)">
                      @if (unlinkedConnections().length > 0) {
                        <button class="btn btn--sm btn--primary" type="button" [disabled]="isActionBusy()" (click)="linkFirstExistingConnection()">
                          <sid3-icon name="link" size="sm" />Vincular "{{ unlinkedConnections()[0]?.displayName ?? 'Google Drive' }}"
                        </button>
                      }
                      <button class="btn btn--sm" type="button" [disabled]="isActionBusy()" (click)="startGoogleConnect()">
                        <sid3-icon name="plug" size="sm" />Conectar novo Google Drive
                      </button>
                    </div>
                  }
                </div>
              </article>

              <!-- Passo 2: Bucket Virtual -->
              <article class="launchpad-step" [class.is-done]="data.setup.hasBucket">
                <div class="launchpad-step__head">
                  <span class="launchpad-step__num">{{ data.setup.hasBucket ? '✓' : '2' }}</span>
                  <div style="flex: 1; min-width: 0">
                    <strong>Criar primeiro bucket virtual</strong>
                    <p class="text-xs muted">
                      Buckets expõem uma pasta lógica na API (<span class="mono">sid3/&lt;nome&gt;</span>) sobre um Drive ou Pool.
                    </p>
                  </div>
                </div>
                @if (!data.setup.hasBucket && canQuickCreateBucket()) {
                  <form class="launchpad-inline" [formGroup]="quickBucketForm" (ngSubmit)="createQuickBucket()">
                    <input
                      class="input"
                      style="max-width: 240px"
                      type="text"
                      formControlName="name"
                      placeholder="Ex.: midia-app"
                      aria-label="Nome do primeiro bucket"
                    />
                    <button class="btn btn--sm btn--primary" type="submit" [disabled]="isActionBusy() || quickBucketForm.invalid">
                      <sid3-icon name="plus" size="sm" />Criar bucket agora
                    </button>
                  </form>
                } @else if (!data.setup.hasBucket) {
                  <p class="text-xs muted">Conclua o passo 1 ou resolva a pasta <span class="mono">sid3</span> em Conexões para criar o bucket.</p>
                }
              </article>

              <!-- Passo 3: Primeiro Upload -->
              <article class="launchpad-step" [class.is-done]="data.setup.hasObject">
                <div class="launchpad-step__head">
                  <span class="launchpad-step__num">{{ data.setup.hasObject ? '✓' : '3' }}</span>
                  <div style="flex: 1; min-width: 0">
                    <strong>Enviar primeiro arquivo</strong>
                    <p class="text-xs muted">Teste o armazenamento diretamente pelo navegador com acompanhamento na Central de Transferências.</p>
                  </div>
                  @if (!data.setup.hasObject && firstBucket(); as bucket) {
                    <label class="btn btn--sm btn--primary" style="cursor: pointer">
                      <sid3-icon name="upload" size="sm" />Escolher arquivo para "{{ bucket.name }}"
                      <input type="file" multiple hidden (change)="onQuickFilePicked($event, bucket.id, bucket.name)" />
                    </label>
                  } @else if (!data.setup.hasObject) {
                    <a class="btn btn--sm" routerLink="/files">Abrir Arquivos</a>
                  }
                </div>
              </article>

              <!-- Passo 4: Chave de API e Snippet -->
              <article class="launchpad-step" [class.is-done]="data.setup.hasApiKey">
                <div class="launchpad-step__head">
                  <span class="launchpad-step__num">{{ data.setup.hasApiKey ? '✓' : '4' }}</span>
                  <div style="flex: 1; min-width: 0">
                    <strong>Integrar aplicação externa via API</strong>
                    <p class="text-xs muted">Gere uma chave <span class="mono">X-SID3-API-Key</span> e envie ou baixe objetos via REST.</p>
                  </div>
                  <div class="cluster" style="gap: var(--space-2)">
                    <button class="btn btn--sm" type="button" (click)="showQuickSnippet.set(!showQuickSnippet())">
                      <sid3-icon name="terminal" size="sm" />{{ showQuickSnippet() ? 'Ocultar código' : 'Ver código' }}
                    </button>
                    @if (!data.setup.hasApiKey) {
                      <a class="btn btn--sm btn--primary" routerLink="/api-keys">Gerar API Key</a>
                    } @else {
                      <a class="btn btn--sm" routerLink="/docs">Abrir Docs & Playground</a>
                    }
                  </div>
                </div>
                @if (showQuickSnippet()) {
                  <div style="margin-top: var(--space-3)">
                    <sid3-api-snippet action="upload" [bucketId]="firstBucket()?.id ?? null" />
                  </div>
                }
              </article>
            </div>
          </section>
        }

        <!-- Active 2-Column Operational Studio -->
        <div class="ov-grid">
          <div class="stack">
            <!-- Mini Topology Pipeline -->
            <section class="card" aria-labelledby="pipeline-heading">
              <header class="card__head">
                <div>
                  <h2 id="pipeline-heading" class="card__title">Fluxo da infraestrutura</h2>
                  <p class="card__desc">Relação entre contas Google Drive, Storage Pools e buckets virtuais deste projeto.</p>
                </div>
                <a class="btn btn--sm" routerLink="/storage">Editar topologia</a>
              </header>

              @if (topology(); as topo) {
                <div class="pipeline-strip">
                  <a class="pipeline-node" routerLink="/connections">
                    <span class="pipeline-node__eyebrow">Contas Google</span>
                    <strong class="pipeline-node__val">{{ count(topo.connections.length) }}</strong>
                    <span class="text-xs muted">{{ healthyConnectionsCount(topo) }} conectadas</span>
                  </a>
                  <sid3-icon name="arrow-right" class="muted" size="sm" />
                  <a class="pipeline-node" routerLink="/storage">
                    <span class="pipeline-node__eyebrow">Storage Pools</span>
                    <strong class="pipeline-node__val">{{ count(topo.pools.length) }}</strong>
                    <span class="text-xs muted">Roteamento multi-drive</span>
                  </a>
                  <sid3-icon name="arrow-right" class="muted" size="sm" />
                  <a class="pipeline-node" routerLink="/files">
                    <span class="pipeline-node__eyebrow">Buckets Virtuais</span>
                    <strong class="pipeline-node__val">{{ count(topo.buckets.length) }}</strong>
                    <span class="text-xs muted">{{ count(data.totals.objectCount) }} objetos</span>
                  </a>
                </div>

                @if (data.recentBuckets?.length) {
                  <div class="stack-sm" style="margin-top: var(--space-4)">
                    <span class="hz-inspector__eyebrow">Buckets ativos</span>
                    <div class="bucket-pills">
                      @for (bucket of data.recentBuckets ?? []; track bucket.id) {
                        <a class="bucket-pill" routerLink="/files" [queryParams]="{ bucketId: bucket.id }">
                          <span class="cluster" style="gap: 6px; min-width: 0">
                            <sid3-icon name="db" size="sm" />
                            <strong class="truncate">{{ bucket.name }}</strong>
                          </span>
                          <span class="mono text-xs muted">{{ count(bucket.objectCount) }} · {{ bytes(bucket.sizeBytes) }}</span>
                        </a>
                      }
                    </div>
                  </div>
                }

                @if (preferences.recentResources().length > 0) {
                  <div class="stack-sm" style="margin-top: var(--space-4)">
                    <span class="hz-inspector__eyebrow">Retomar trabalho</span>
                    <div class="cluster" style="gap: var(--space-2)">
                      @for (recent of preferences.recentResources().slice(0, 4); track recent.id) {
                        <a class="chip" [routerLink]="recent.route" [queryParams]="recent.queryParams ?? {}">
                          <sid3-icon name="clock" size="sm" />
                          {{ recent.label }}
                        </a>
                      }
                    </div>
                  </div>
                }
              } @else {
                <p class="muted text-sm">Carregando mapa de relações...</p>
              }
            </section>

            <!-- Physical Google Drive Capacity Meters -->
            <section class="card" aria-labelledby="capacity-heading">
              <header class="card__head">
                <div>
                  <h2 id="capacity-heading" class="card__title">Capacidade física por conta</h2>
                  <p class="card__desc">Distinção visual entre arquivos do SID3 (sólido) e outros arquivos do seu Google Drive (hachurado).</p>
                </div>
                <a class="btn btn--sm" routerLink="/stats">Ver telemetria</a>
              </header>

              @if (topology()?.connections?.length) {
                <div class="stack-sm">
                  @for (conn of topology()!.connections; track conn.connectionId) {
                    <div class="cap-row">
                      <div class="cluster" style="justify-content: space-between; margin-bottom: 6px">
                        <div class="cluster" style="gap: var(--space-2); min-width: 0">
                          <strong class="text-sm truncate">{{ conn.displayName ?? 'Google Drive' }}</strong>
                          @if (conn.providerAccountEmail) {
                            <span class="text-xs muted truncate">{{ conn.providerAccountEmail }}</span>
                          }
                        </div>
                        <span class="chip" [class.chip--ok]="conn.status === 'CONNECTED'" [class.chip--danger]="conn.status !== 'CONNECTED'">
                          {{ conn.status === 'CONNECTED' ? 'Conectado' : conn.status }}
                        </span>
                      </div>
                      <sid3-storage-capacity-meter
                        [label]="conn.displayName ?? 'Google Drive'"
                        [sid3Bytes]="conn.projectStoredBytes"
                        [driveUsageBytes]="conn.driveQuotaUsageBytes"
                        [driveLimitBytes]="conn.driveQuotaLimitBytes"
                      />
                    </div>
                  }
                </div>
              } @else {
                <p class="muted text-sm">Nenhuma conta Google Drive vinculada a este projeto ainda.</p>
              }
            </section>
          </div>

          <div class="stack">
            <!-- Quick Upload Dropzone -->
            <section class="card" aria-labelledby="quick-upload-heading">
              <header class="card__head">
                <div>
                  <h2 id="quick-upload-heading" class="card__title">Envio rápido</h2>
                  <p class="card__desc">Arraste arquivos para iniciar um envio em segundo plano sem bloquear a navegação.</p>
                </div>
              </header>

              @if (topology()?.buckets?.length) {
                <div class="stack-sm">
                  <div class="field">
                    <label class="field__label" for="ov-bucket-select">Bucket de destino</label>
                    <select
                      id="ov-bucket-select"
                      class="input"
                      [value]="selectedUploadBucketId() ?? ''"
                      (change)="selectedUploadBucketId.set($any($event.target).value)"
                    >
                      @for (bucket of topology()!.buckets; track bucket.id) {
                        <option [value]="bucket.id">{{ bucket.name }} ({{ bucket.destinationName }})</option>
                      }
                    </select>
                  </div>

                  <div
                    class="hz-dropzone"
                    [class.is-dragover]="isDragOver()"
                    (dragover)="onDragOver($event)"
                    (dragleave)="isDragOver.set(false)"
                    (drop)="onDropFiles($event)"
                  >
                    <sid3-icon name="upload" size="lg" class="muted" />
                    <strong class="text-sm">Arraste e solte arquivos aqui</strong>
                    <span class="text-xs muted">Ou escolha do computador — o progresso aparece na Central de Transferências.</span>
                    <label class="btn btn--sm btn--primary" style="cursor: pointer; margin-top: 4px">
                      Selecionar arquivos
                      <input type="file" multiple hidden (change)="onDropzonePicked($event)" />
                    </label>
                  </div>
                </div>
              } @else {
                <div class="callout callout--info">
                  <sid3-icon name="info" />
                  <span class="callout__text">Crie um bucket primeiro para habilitar o envio rápido de arquivos.</span>
                  <a class="btn btn--sm" routerLink="/storage">Criar bucket</a>
                </div>
              }
            </section>

            <!-- Recent Operational Activity -->
            <section class="card" aria-labelledby="activity-heading">
              <header class="card__head">
                <div>
                  <h2 id="activity-heading" class="card__title">Atividade recente</h2>
                  <p class="card__desc">Últimas operações registradas no projeto.</p>
                </div>
                <a class="btn btn--sm" routerLink="/logs">Live Operations</a>
              </header>

              @if (data.recentLogs?.length) {
                <div class="activity-list">
                  @for (log of data.recentLogs ?? []; track log.id) {
                    <div class="activity-item">
                      <div class="cluster" style="gap: var(--space-2); min-width: 0">
                        <span class="chip" [class.chip--ok]="log.status === 'SUCCESS'" [class.chip--danger]="log.status === 'FAILED'">
                          {{ opLabel(log.operation) }}
                        </span>
                        <div style="min-width: 0">
                          <div class="text-sm truncate" [title]="log.objectKey || log.objectFileName || log.bucketName || 'Operação de projeto'">
                            {{ log.objectKey || log.objectFileName || log.bucketName || 'Operação de projeto' }}
                          </div>
                          <div class="text-xs muted truncate">
                            @if (log.bucketName) {
                              <span class="mono">{{ log.bucketName }}</span> ·
                            }
                            {{ log.actorType === 'API_KEY' ? ('API ' + (log.apiKeyPrefix ?? '')) : 'Painel' }}
                          </div>
                        </div>
                      </div>
                      <span class="mono text-xs muted" style="flex-shrink: 0">
                        {{ log.createdAt | date: 'dd/MM HH:mm' }}
                      </span>
                    </div>
                  }
                </div>
              } @else {
                <p class="muted text-sm">Nenhuma operação registrada ainda neste projeto.</p>
              }
            </section>
          </div>
        </div>
      } @else if (errorMessage()) {
        <section class="card">
          <sid3-error-state
            title="Não foi possível carregar o centro operacional"
            [message]="errorMessage()!"
            [details]="errorDetails()"
            [busy]="isLoading()"
            (retry)="reload()"
          />
        </section>
      } @else {
        <sid3-skeleton variant="kpis" [count]="4" label="Carregando centro operacional do projeto" />
      }
    }
  `,
  styles: [
    `
      .card { padding: var(--space-5); }
      .card__head {
        align-items: flex-start;
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
        justify-content: space-between;
        margin-bottom: var(--space-4);
      }
      .card__head > div:first-child { min-width: 0; }
      .launchpad-hero__grid {
        align-items: center;
        display: grid;
        gap: var(--space-6);
        grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr);
      }
      @media (max-width: 820px) {
        .launchpad-hero__grid { grid-template-columns: minmax(0, 1fr); }
      }
      .launchpad-steps { display: grid; gap: var(--space-2); }
      .launchpad-step {
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        padding: var(--space-3);
      }
      .launchpad-step.is-done {
        background: var(--color-soft);
        opacity: 0.78;
      }
      .launchpad-step__head {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
      }
      .launchpad-step__num {
        align-items: center;
        background: var(--color-soft);
        border: 1px solid var(--color-line-strong);
        border-radius: 50%;
        display: inline-flex;
        flex-shrink: 0;
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        font-weight: var(--weight-semibold);
        height: 26px;
        justify-content: center;
        width: 26px;
      }
      .launchpad-step.is-done .launchpad-step__num {
        background: var(--color-accent);
        border-color: var(--color-accent);
        color: var(--color-on-accent);
      }
      .launchpad-inline {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        margin-left: 38px;
        margin-top: var(--space-2);
      }
      .ov-grid {
        align-items: start;
        display: grid;
        gap: var(--space-5);
        grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
      }
      @media (max-width: 1040px) {
        .ov-grid { grid-template-columns: minmax(0, 1fr); }
      }
      .pipeline-strip {
        align-items: center;
        display: grid;
        gap: var(--space-2);
        grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr);
      }
      @media (max-width: 640px) {
        .pipeline-strip { grid-template-columns: minmax(0, 1fr); }
        .pipeline-strip sid3-icon { display: none; }
      }
      .pipeline-node {
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        color: var(--color-ink);
        display: grid;
        gap: 2px;
        padding: var(--space-3);
        text-decoration: none;
        transition: border-color var(--dur-fast) var(--ease-out);
      }
      .pipeline-node:hover { border-color: var(--color-accent); text-decoration: none; }
      .pipeline-node__eyebrow {
        color: var(--color-muted);
        font-family: var(--font-mono);
        font-size: 10px;
        text-transform: uppercase;
      }
      .pipeline-node__val {
        font-family: var(--font-display);
        font-size: var(--text-lg);
        font-variant-numeric: tabular-nums;
      }
      .bucket-pills {
        display: grid;
        gap: var(--space-2);
        grid-template-columns: repeat(auto-fill, minmax(min(100%, 210px), 1fr));
      }
      .bucket-pill {
        align-items: center;
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        color: var(--color-ink);
        display: flex;
        gap: var(--space-2);
        justify-content: space-between;
        padding: var(--space-2) var(--space-3);
        text-decoration: none;
      }
      .bucket-pill:hover { border-color: var(--color-accent); text-decoration: none; }
      .cap-row {
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        padding: var(--space-3);
      }
      .activity-list { display: grid; gap: var(--space-2); grid-template-columns: minmax(0, 1fr); }
      .activity-item {
        align-items: center;
        border-bottom: 1px solid var(--color-line);
        display: grid;
        gap: var(--space-3);
        grid-template-columns: minmax(0, 1fr) auto;
        min-width: 0;
        padding-bottom: var(--space-2);
      }
      .activity-item > .cluster { min-width: 0; flex-wrap: nowrap; }
      .activity-item > .cluster > div { flex: 1; min-width: 0; }
      @media (max-width: 480px) {
        .activity-item { gap: var(--space-1); grid-template-columns: minmax(0, 1fr); }
        .activity-item > .mono { padding-left: var(--space-1); }
      }
      .activity-item:last-child { border-bottom: 0; padding-bottom: 0; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OverviewPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  protected readonly preferences = inject(WorkspacePreferencesService);
  private readonly projectsService = inject(ProjectsService);
  private readonly connectionsService = inject(ConnectionsService);
  private readonly bucketsService = inject(BucketsService);
  private readonly transfers = inject(TransferCenterService);
  private readonly notifications = inject(NotificationService);
  private readonly fb = inject(FormBuilder);

  protected readonly overview = signal<ProjectOverview | null>(null);
  protected readonly topology = signal<ProjectTopology | null>(null);
  protected readonly allConnections = signal<Connection[]>([]);
  protected readonly isLoading = signal(false);
  protected readonly isCreatingProject = signal(false);
  protected readonly isActionBusy = signal(false);
  protected readonly isDragOver = signal(false);
  protected readonly showQuickSnippet = signal(false);
  protected readonly selectedUploadBucketId = signal<string | null>(null);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly errorDetails = signal<string | null>(null);
  protected readonly plural = plural;
  private readonly reloadTick = signal(0);

  protected readonly createProjectForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]]
  });
  protected readonly quickBucketForm = this.fb.nonNullable.group({
    name: ['arquivos', [Validators.required, Validators.minLength(2), Validators.maxLength(64)]]
  });

  protected readonly unlinkedConnections = computed(() => {
    const linkedIds = new Set((this.topology()?.connections ?? []).map((c) => c.connectionId));
    return this.allConnections().filter((c) => c.status === 'CONNECTED' && !linkedIds.has(c.id));
  });

  protected readonly firstBucket = computed(() => this.topology()?.buckets[0] ?? null);

  protected readonly canQuickCreateBucket = computed(() => {
    const topo = this.topology();
    if (!topo) return false;
    return topo.connections.some((c) => c.status === 'CONNECTED' && c.sid3RootFolderStatus === 'CONFIRMED') || topo.pools.length > 0;
  });

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(
        filter((projectId): projectId is string => Boolean(projectId)),
        switchMap((projectId) => this.load(projectId)),
        takeUntilDestroyed()
      )
      .subscribe();

    toObservable(this.reloadTick)
      .pipe(
        filter((tick) => tick > 0),
        switchMap(() => this.load(this.projectContext.currentProjectId())),
        takeUntilDestroyed()
      )
      .subscribe();

    this.transfers.completed$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.reload());
  }

  reload(): void {
    this.reloadTick.update((tick) => tick + 1);
  }

  protected createFirstProject(): void {
    if (this.createProjectForm.invalid || this.isCreatingProject()) {
      this.createProjectForm.markAllAsTouched();
      return;
    }
    this.isCreatingProject.set(true);
    this.projectsService
      .createProject({ name: this.createProjectForm.controls.name.getRawValue().trim() })
      .pipe(finalize(() => this.isCreatingProject.set(false)))
      .subscribe({
        next: (project) => {
          this.projectContext.upsert(project);
          this.projectContext.select(project.id);
          this.createProjectForm.reset({ name: '' });
          this.notifications.success(`Projeto "${project.name}" criado e ativado.`, 3500);
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err), 7000)
      });
  }

  protected linkFirstExistingConnection(): void {
    const projectId = this.projectContext.currentProjectId();
    const conn = this.unlinkedConnections()[0];
    if (!projectId || !conn || this.isActionBusy()) return;

    this.isActionBusy.set(true);
    this.projectsService
      .linkConnection(projectId, conn.id)
      .pipe(finalize(() => this.isActionBusy.set(false)))
      .subscribe({
        next: () => {
          this.notifications.success('Conta Google Drive vinculada ao projeto.', 3500);
          this.reload();
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err), 7000)
      });
  }

  protected startGoogleConnect(): void {
    if (this.isActionBusy()) return;
    this.isActionBusy.set(true);
    this.connectionsService
      .createGoogleAuthorizationUrl({ displayName: DEFAULT_CONNECTION_DISPLAY_NAME })
      .pipe(finalize(() => this.isActionBusy.set(false)))
      .subscribe({
        next: (res) => {
          window.location.href = res.authorizationUrl;
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err), 7000)
      });
  }

  protected createQuickBucket(): void {
    const projectId = this.projectContext.currentProjectId();
    const topo = this.topology();
    if (!projectId || !topo || this.quickBucketForm.invalid || this.isActionBusy()) return;

    const pool = topo.pools[0];
    const conn = topo.connections.find((c) => c.status === 'CONNECTED' && c.sid3RootFolderStatus === 'CONFIRMED');
    if (!pool && !conn) return;

    this.isActionBusy.set(true);
    this.bucketsService
      .createBucket(projectId, {
        name: this.quickBucketForm.controls.name.getRawValue().trim(),
        ...(pool ? { storagePoolId: pool.id } : { providerIntegrationId: conn!.connectionId })
      })
      .pipe(finalize(() => this.isActionBusy.set(false)))
      .subscribe({
        next: (bucket) => {
          this.notifications.success(`Bucket "${bucket.name}" criado.`, 3500);
          this.reload();
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err), 7000)
      });
  }

  protected onQuickFilePicked(event: Event, bucketId: string, bucketName: string): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    const projectId = this.projectContext.currentProjectId();
    if (files.length === 0 || !projectId) return;
    this.transfers.enqueueUploads({ projectId, bucketId, bucketName, prefix: '', files });
    input.value = '';
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  protected onDropFiles(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    this.enqueueQuickFiles(files);
  }

  protected onDropzonePicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    this.enqueueQuickFiles(files);
    input.value = '';
  }

  private enqueueQuickFiles(files: File[]): void {
    const projectId = this.projectContext.currentProjectId();
    const bucketId = this.selectedUploadBucketId() ?? this.firstBucket()?.id;
    const bucket = this.topology()?.buckets.find((b) => b.id === bucketId);
    if (!projectId || !bucket || files.length === 0) return;
    this.transfers.enqueueUploads({ projectId, bucketId: bucket.id, bucketName: bucket.name, prefix: '', files });
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  protected bytes(value: number): string {
    return formatBytes(value);
  }

  protected opsTotal(data: ProjectOverview): number {
    if (!data.operations24h) return data.totals.uploads24h;
    const ops = data.operations24h;
    return ops.uploads + ops.downloads + ops.deletes + ops.lists;
  }

  protected healthyConnectionsCount(topo: ProjectTopology): number {
    return topo.connections.filter((c) => c.status === 'CONNECTED').length;
  }

  protected isSetupComplete(data: ProjectOverview): boolean {
    return data.setup.hasConnection && data.setup.hasBucket && data.setup.hasObject;
  }

  protected setupDoneCount(data: ProjectOverview): number {
    return [data.setup.hasConnection, data.setup.hasBucket, data.setup.hasObject, data.setup.hasApiKey].filter(Boolean).length;
  }

  protected opLabel(op: OperationType): string {
    switch (op) {
      case 'UPLOAD':
        return 'Envio';
      case 'DOWNLOAD':
        return 'Leitura';
      case 'LIST':
        return 'Listagem';
      case 'DELETE':
        return 'Exclusão';
      case 'API_KEY_CREATE':
        return 'Nova chave';
      case 'API_KEY_REVOKE':
        return 'Chave revogada';
      case 'OAUTH_CONNECT':
        return 'Drive conectado';
      case 'OAUTH_REVOKE':
        return 'Drive revogado';
    }
  }

  protected alertTone(alert: ProjectAlert): string {
    return alert.severity === 'critical' ? 'danger' : alert.severity === 'warning' ? 'warn' : 'info';
  }

  protected alertLink(alert: ProjectAlert): string {
    if (alert.code === 'UPLOAD_FAILURES') return '/logs';
    if (alert.code === 'BUCKET_CONNECTION_NOT_LINKED') return '/storage';
    return '/connections';
  }

  protected alertAction(alert: ProjectAlert): string {
    if (alert.code === 'UPLOAD_FAILURES') return 'Ver Live Operations';
    if (alert.code === 'BUCKET_CONNECTION_NOT_LINKED') return 'Abrir Storage';
    if (alert.code === 'SID3_FOLDER_PENDING') return 'Resolver pasta';
    return 'Reconectar';
  }

  private load(projectId: string | null) {
    if (!projectId) return of(null);
    this.isLoading.set(true);
    this.errorMessage.set(null);
    return forkJoin({
      overview: this.projectsService.getOverview(projectId),
      topology: this.projectsService.getTopology(projectId),
      connections: this.connectionsService.listConnections().pipe(catchError(() => of([] as Connection[])))
    }).pipe(
      tap(({ overview, topology, connections }) => {
        this.overview.set(overview);
        this.topology.set(topology);
        this.allConnections.set(connections);
        const currentSelected = this.selectedUploadBucketId();
        if (!currentSelected || !topology.buckets.some((b) => b.id === currentSelected)) {
          this.selectedUploadBucketId.set(topology.buckets[0]?.id ?? null);
        }
      }),
      catchError((error: unknown) => {
        this.errorMessage.set(toApiErrorMessage(error));
        this.errorDetails.set(toApiErrorDetails(error));
        return of(null);
      }),
      finalize(() => this.isLoading.set(false))
    );
  }
}
