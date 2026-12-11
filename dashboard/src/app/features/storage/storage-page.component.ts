import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { catchError, combineLatest, filter, finalize, forkJoin, of, switchMap, tap } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { WorkspacePreferencesService } from '../../core/workspace/workspace-preferences.service';
import { ApiSnippetComponent } from '../../shared/horizon/api-snippet.component';
import { ResourceInspectorComponent } from '../../shared/horizon/resource-inspector.component';
import { RoutingStrategyVisualizerComponent } from '../../shared/horizon/routing-strategy-visualizer.component';
import { StorageCapacityMeterComponent } from '../../shared/horizon/storage-capacity-meter.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { connectionStatusLabel, connectionStatusTone, formatBytes, formatCount, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { Bucket } from '../buckets/bucket.models';
import { BucketsService } from '../buckets/buckets.service';
import { Connection } from '../connections/connection.models';
import { ConnectionsService } from '../connections/connections.service';
import {
  ProjectConnection,
  ProjectTopology,
  TopologyBucket,
  TopologyConnection,
  TopologyPool
} from '../projects/project.models';
import { ProjectsService } from '../projects/projects.service';
import { PoolRoutingStrategy, StoragePool } from '../storage-pools/storage-pool.models';
import { StoragePoolsService } from '../storage-pools/storage-pools.service';
import { BucketsSectionComponent } from './buckets-section.component';
import { PoolsSectionComponent } from './pools-section.component';
import { ProjectConnectionsSectionComponent } from './project-connections-section.component';

type SelectedNode =
  | { kind: 'connection'; id: string }
  | { kind: 'pool'; id: string }
  | { kind: 'bucket'; id: string };

/**
 * Storage Studio Horizon 2027:
 * Combina Storage Canvas interativo (Contas Google -> Pools -> Buckets) com matriz estruturada
 * e Resource Inspector acoplado para inspecionar dependências, estratégias e snippets.
 */
@Component({
  selector: 'sid3-storage-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    RouterLinkActive,
    NoProjectStateComponent,
    ProjectConnectionsSectionComponent,
    BucketsSectionComponent,
    PoolsSectionComponent,
    ResourceInspectorComponent,
    StorageCapacityMeterComponent,
    RoutingStrategyVisualizerComponent,
    ApiSnippetComponent,
    ErrorStateComponent,
    FieldErrorComponent,
    IconComponent,
    ModalComponent,
    PageHeaderComponent,
    SkeletonComponent
  ],
  template: `
    <sid3-page-header
      title="Armazenamento & Topologia"
      description="Visualize e configure como contas Google Drive, Storage Pools e buckets virtuais se conectam neste projeto."
    >
      <div class="segmented" role="group" aria-label="Modo de visualização">
        <button
          type="button"
          [attr.aria-selected]="preferences.storageViewMode() === 'canvas'"
          (click)="preferences.setStorageViewMode('canvas')"
        >
          <sid3-icon name="topology" size="sm" />Canvas
        </button>
        <button
          type="button"
          [attr.aria-selected]="preferences.storageViewMode() === 'matrix'"
          (click)="preferences.setStorageViewMode('matrix')"
        >
          <sid3-icon name="table" size="sm" />Matriz
        </button>
      </div>

      @if (projectContext.currentProjectId()) {
        <button class="btn" type="button" [disabled]="isLoading()" (click)="reload()">
          <sid3-icon name="refresh" [spin]="isLoading()" />Atualizar
        </button>
        <button class="btn btn--primary" type="button" [disabled]="destinations().length === 0" (click)="openCreateBucket()">
          <sid3-icon name="plus" />Novo bucket
        </button>
      }
    </sid3-page-header>

    <nav class="hz-subnav" aria-label="Seções de armazenamento">
      <a class="hz-subnav__link" routerLink="/storage" routerLinkActive="is-active">Topologia &amp; Storage</a>
      <a class="hz-subnav__link" routerLink="/stats" routerLinkActive="is-active">Telemetria de Capacidade</a>
    </nav>

    @if (projectContext.loaded() && !projectContext.currentProjectId()) {
      <sid3-no-project-state />
    } @else if (projectContext.currentProjectId(); as projectId) {
      @if (isLoading() && !loadedOnce()) {
        <div class="stack">
          <section class="card"><sid3-skeleton [count]="3" /></section>
        </div>
      } @else if (errorMessage() && !loadedOnce()) {
        <section class="card">
          <sid3-error-state
            title="Não foi possível carregar o armazenamento"
            [message]="errorMessage()!"
            [details]="errorDetails()"
            [busy]="isLoading()"
            (retry)="reload()"
          />
        </section>
      } @else {
        @if (errorMessage()) {
          <div class="callout callout--danger" role="alert">
            <sid3-icon name="alert" />
            <span class="callout__text">Não foi possível atualizar. Estes são os últimos dados carregados.</span>
            <button class="btn btn--sm" type="button" (click)="reload()">Tentar novamente</button>
          </div>
        }

        <div class="hz-split" [class.hz-split--with-inspector]="!!selectedNode()">
          <div class="stack" [style.opacity]="isLoading() ? 0.72 : 1">
            @if (preferences.storageViewMode() === 'canvas' && topology(); as topo) {
              <!-- Interactive Storage Canvas -->
              <section class="hz-canvas-wrap" aria-label="Canvas de topologia de armazenamento">
                <div class="cluster" style="justify-content: space-between; margin-bottom: var(--space-4)">
                  <div class="cluster text-xs muted" style="gap: var(--space-3)">
                    <span>Passe o cursor ou selecione um nó para destacar dependências diretas e indiretas.</span>
                  </div>
                  <div class="cluster" style="gap: var(--space-2)">
                    @if (availableConnectionsToLink().length > 0) {
                      <button class="btn btn--sm" type="button" (click)="linkDialogOpen.set(true)">
                        <sid3-icon name="link" size="sm" />Vincular Drive ({{ availableConnectionsToLink().length }})
                      </button>
                    } @else {
                      <a class="btn btn--sm" routerLink="/connections"><sid3-icon name="plug" size="sm" />Contas Google</a>
                    }
                    <button class="btn btn--sm" type="button" (click)="openCreatePool()">
                      <sid3-icon name="layers" size="sm" />Novo pool
                    </button>
                  </div>
                </div>

                <div class="hz-canvas-grid">
                  <!-- Column 1: Google Drive Connections -->
                  <div class="hz-canvas-col">
                    <div class="hz-canvas-col__head">
                      <span class="hz-canvas-col__title">1 · Contas Google Drive</span>
                      <span class="mono text-xs muted">{{ topo.connections.length }}</span>
                    </div>
                    @if (topo.connections.length === 0) {
                      <div class="card" style="padding: var(--space-4)">
                        <p class="text-sm muted">Nenhuma conta Google Drive vinculada a este projeto.</p>
                        <div class="cluster" style="margin-top: var(--space-3)">
                          @if (availableConnectionsToLink().length > 0) {
                            <button class="btn btn--sm btn--primary" type="button" (click)="linkDialogOpen.set(true)">Vincular conta</button>
                          } @else {
                            <a class="btn btn--sm btn--primary" routerLink="/connections">Conectar Google Drive</a>
                          }
                        </div>
                      </div>
                    } @else {
                      @for (conn of topo.connections; track conn.connectionId) {
                        <button
                          type="button"
                          class="hz-node"
                          [class.is-selected]="isSelected('connection', conn.connectionId)"
                          [class.is-dimmed]="isDimmed('connection', conn.connectionId)"
                          (mouseenter)="hoveredNode.set({ kind: 'connection', id: conn.connectionId })"
                          (mouseleave)="hoveredNode.set(null)"
                          (click)="selectNode('connection', conn.connectionId)"
                        >
                          <div class="hz-node__top">
                            <span class="cluster" style="gap: 6px; min-width: 0">
                              <sid3-icon name="drive" size="sm" />
                              <strong class="hz-node__title truncate">{{ conn.displayName ?? 'Google Drive' }}</strong>
                            </span>
                            <span [class]="'chip chip--' + statusTone(conn.status)">
                              {{ conn.sid3RootFolderStatus === 'PENDING_CONFIRMATION' ? 'Confirmar sid3' : statusLabel(conn.status) }}
                            </span>
                          </div>
                          <span class="hz-node__meta truncate">{{ conn.providerAccountEmail ?? 'Conta sem e-mail identificado' }}</span>
                          <sid3-storage-capacity-meter
                            [sid3Bytes]="conn.projectStoredBytes"
                            [driveUsageBytes]="conn.driveQuotaUsageBytes"
                            [driveLimitBytes]="conn.driveQuotaLimitBytes"
                          />
                          <div class="cluster text-xs muted" style="justify-content: space-between">
                            <span>{{ plural(conn.projectObjectCount, 'objeto', 'objetos') }}</span>
                            <span>{{ conn.dependentPoolCount }} pools · {{ conn.dependentBucketCount }} buckets</span>
                          </div>
                        </button>
                      }
                    }
                  </div>

                  <!-- Column 2: Storage Pools -->
                  <div class="hz-canvas-col">
                    <div class="hz-canvas-col__head">
                      <span class="hz-canvas-col__title">2 · Storage Pools</span>
                      <span class="mono text-xs muted">{{ topo.pools.length }}</span>
                    </div>
                    @if (topo.pools.length === 0) {
                      <div class="card" style="padding: var(--space-4)">
                        <p class="text-sm muted">
                          Pools combinam múltiplas contas Google Drive com roteamento automático (<span class="mono">Round Robin</span>, <span class="mono">Fill First</span> ou <span class="mono">Weighted</span>).
                        </p>
                        <button class="btn btn--sm" style="margin-top: var(--space-3)" type="button" (click)="openCreatePool()">
                          <sid3-icon name="plus" size="sm" />Criar Storage Pool
                        </button>
                      </div>
                    } @else {
                      @for (pool of topo.pools; track pool.id) {
                        <button
                          type="button"
                          class="hz-node"
                          [class.is-selected]="isSelected('pool', pool.id)"
                          [class.is-dimmed]="isDimmed('pool', pool.id)"
                          (mouseenter)="hoveredNode.set({ kind: 'pool', id: pool.id })"
                          (mouseleave)="hoveredNode.set(null)"
                          (click)="selectNode('pool', pool.id)"
                        >
                          <div class="hz-node__top">
                            <span class="cluster" style="gap: 6px; min-width: 0">
                              <sid3-icon name="layers" size="sm" />
                              <strong class="hz-node__title truncate">{{ pool.name }}</strong>
                            </span>
                            <span class="chip chip--accent">{{ shortStrategy(pool.strategy) }}</span>
                          </div>
                          <span class="hz-node__meta">
                            {{ plural(pool.members.length, 'conta membro', 'contas membro') }} · {{ plural(pool.dependentBucketCount, 'bucket', 'buckets') }}
                          </span>
                          <div class="cluster" style="gap: 4px">
                            @for (member of pool.members; track member.id) {
                              <span class="tag">{{ member.displayName ?? 'Drive' }} ({{ member.estimatedSharePercent }}%)</span>
                            }
                          </div>
                          <span class="mono text-xs muted">{{ bytes(pool.totalStoredBytes) }} · {{ count(pool.totalObjectCount) }} objetos</span>
                        </button>
                      }
                    }
                  </div>

                  <!-- Column 3: Virtual Buckets -->
                  <div class="hz-canvas-col">
                    <div class="hz-canvas-col__head">
                      <span class="hz-canvas-col__title">3 · Buckets Virtuais</span>
                      <span class="mono text-xs muted">{{ topo.buckets.length }}</span>
                    </div>
                    @if (topo.buckets.length === 0) {
                      <div class="card" style="padding: var(--space-4)">
                        <p class="text-sm muted">Nenhum bucket criado ainda neste projeto.</p>
                        <button
                          class="btn btn--sm btn--primary"
                          style="margin-top: var(--space-3)"
                          type="button"
                          [disabled]="destinations().length === 0"
                          (click)="openCreateBucket()"
                        >
                          <sid3-icon name="plus" size="sm" />Criar primeiro bucket
                        </button>
                      </div>
                    } @else {
                      @for (bucket of topo.buckets; track bucket.id) {
                        <button
                          type="button"
                          class="hz-node"
                          [class.is-selected]="isSelected('bucket', bucket.id)"
                          [class.is-dimmed]="isDimmed('bucket', bucket.id)"
                          (mouseenter)="hoveredNode.set({ kind: 'bucket', id: bucket.id })"
                          (mouseleave)="hoveredNode.set(null)"
                          (click)="selectNode('bucket', bucket.id)"
                        >
                          <div class="hz-node__top">
                            <span class="cluster" style="gap: 6px; min-width: 0">
                              <sid3-icon name="db" size="sm" />
                              <strong class="hz-node__title mono truncate">{{ bucket.name }}</strong>
                            </span>
                            <span
                              class="chip"
                              [class.chip--ok]="bucket.health === 'HEALTHY'"
                              [class.chip--warn]="bucket.health === 'WARNING'"
                              [class.chip--danger]="bucket.health === 'BLOCKED'"
                            >
                              {{ bucket.health === 'HEALTHY' ? 'Saudável' : bucket.health === 'WARNING' ? 'Atenção' : 'Bloqueado' }}
                            </span>
                          </div>
                          <span class="hz-node__meta truncate">
                            Destino: {{ bucket.destinationKind === 'POOL' ? 'Pool ' : 'Drive ' }}{{ bucket.destinationName }}
                          </span>
                          <div class="cluster text-xs muted" style="justify-content: space-between">
                            <span class="mono">{{ bytes(bucket.sizeBytes) }}</span>
                            <span>{{ plural(bucket.objectCount, 'objeto', 'objetos') }}</span>
                          </div>
                        </button>
                      }
                    }
                  </div>
                </div>
              </section>
            } @else {
              <!-- Structured Matrix View -->
              <sid3-project-connections-section
                [projectId]="projectId"
                [linked]="projectConnections()"
                [allConnections]="allConnections()"
                (changed)="reload()"
              />
              <sid3-buckets-section
                [projectId]="projectId"
                [buckets]="buckets()"
                [connections]="projectConnections()"
                [pools]="pools()"
                (changed)="reload()"
              />
              <sid3-pools-section
                [projectId]="projectId"
                [pools]="pools()"
                [connections]="projectConnections()"
                (changed)="reload()"
              />
            }
          </div>

          <!-- Contextual Resource Inspector -->
          @if (selectedConnection(); as conn) {
            <sid3-resource-inspector
              eyebrow="Conta Google Drive"
              [title]="conn.displayName ?? 'Google Drive'"
              [subtitle]="conn.providerAccountEmail"
              (closed)="selectedNode.set(null)"
            >
              <div class="stack-sm">
                <div class="cluster" style="gap: var(--space-2)">
                  <span [class]="'chip chip--' + statusTone(conn.status)">{{ statusLabel(conn.status) }}</span>
                  <span class="chip chip--neutral">
                    {{ conn.sid3RootFolderStatus === 'CONFIRMED' ? 'Pasta sid3 confirmada' : 'Pasta sid3 pendente' }}
                  </span>
                </div>

                <sid3-storage-capacity-meter
                  label="Uso no projeto"
                  [sid3Bytes]="conn.projectStoredBytes"
                  [driveUsageBytes]="conn.driveQuotaUsageBytes"
                  [driveLimitBytes]="conn.driveQuotaLimitBytes"
                />

                <div class="callout callout--info">
                  <sid3-icon name="info" />
                  <div class="callout__text text-xs">
                    Impacto neste projeto: <strong>{{ conn.dependentPoolCount }}</strong> pools,
                    <strong>{{ conn.dependentBucketCount }}</strong> buckets diretos e
                    <strong>{{ count(conn.projectObjectCount) }}</strong> objetos armazenados.
                  </div>
                </div>

                @if (conn.lastError) {
                  <div class="callout callout--danger">
                    <sid3-icon name="alert" />
                    <span class="callout__text text-xs">{{ conn.lastError }}</span>
                  </div>
                }
              </div>

              <footer inspector-footer class="hz-inspector__foot">
                <a class="btn btn--sm" routerLink="/connections">Gerenciar OAuth &amp; Pasta</a>
                <button class="btn btn--sm btn--danger" type="button" (click)="unlinkConnection(conn)">
                  <sid3-icon name="unlink" size="sm" />Desvincular
                </button>
              </footer>
            </sid3-resource-inspector>
          } @else if (selectedPool(); as pool) {
            <sid3-resource-inspector
              eyebrow="Storage Pool"
              [title]="pool.name"
              [subtitle]="plural(pool.dependentBucketCount, 'bucket associado', 'buckets associados')"
              (closed)="selectedNode.set(null)"
            >
              <div class="stack-sm">
                <div class="field">
                  <label class="field__label" for="insp-pool-strategy">Estratégia de roteamento</label>
                  <select
                    id="insp-pool-strategy"
                    class="select select--sm"
                    [value]="pool.strategy"
                    (change)="updatePoolStrategy(pool, $any($event.target).value)"
                  >
                    <option value="ROUND_ROBIN">Alternância cíclica (Round Robin)</option>
                    <option value="FILL_FIRST">Menor carga primeiro (Fill First)</option>
                    <option value="WEIGHTED">Proporcional ao peso (Weighted)</option>
                  </select>
                </div>

                <sid3-routing-strategy-visualizer [strategy]="pool.strategy" [members]="pool.members" />

                <div class="stack-sm">
                  <span class="hz-inspector__eyebrow">Membros no pool ({{ pool.members.length }})</span>
                  @for (member of pool.members; track member.id) {
                    <div class="pool-member-row">
                      <div style="min-width: 0; flex: 1">
                        <strong class="text-sm truncate" style="display: block">{{ member.displayName ?? 'Google Drive' }}</strong>
                        <span class="text-xs muted truncate">{{ member.providerAccountEmail ?? '—' }}</span>
                      </div>
                      @if (pool.strategy === 'WEIGHTED') {
                        <label class="cluster text-xs" style="gap: 4px">
                          Peso
                          <input
                            class="input input--sm mono"
                            style="width: 62px"
                            type="number"
                            min="1"
                            max="100"
                            [value]="member.weight"
                            (change)="updateMemberWeight(pool, member.id, $any($event.target).value)"
                          />
                        </label>
                      }
                      <button
                        class="btn btn--ghost btn--icon btn--sm"
                        type="button"
                        aria-label="Remover membro"
                        (click)="removePoolMember(pool, member.id)"
                      >
                        <sid3-icon name="x" />
                      </button>
                    </div>
                  }

                  @if (availableConnectionsForPool(pool).length > 0) {
                    <div class="cluster" style="gap: var(--space-2)">
                      <select
                        class="select select--sm"
                        style="flex: 1"
                        #addPoolSelect
                        aria-label="Selecionar conta para adicionar ao pool"
                      >
                        @for (conn of availableConnectionsForPool(pool); track conn.connectionId) {
                          <option [value]="conn.connectionId">{{ conn.displayName ?? 'Google Drive' }}</option>
                        }
                      </select>
                      <button class="btn btn--sm" type="button" (click)="addPoolMember(pool, addPoolSelect.value)">
                        <sid3-icon name="plus" size="sm" />Incluir
                      </button>
                    </div>
                  }
                </div>
              </div>

              <footer inspector-footer class="hz-inspector__foot">
                <span class="mono text-xs muted">{{ bytes(pool.totalStoredBytes) }} totais</span>
                <button class="btn btn--sm btn--danger" type="button" (click)="deletePool(pool)">
                  <sid3-icon name="trash" size="sm" />Excluir pool
                </button>
              </footer>
            </sid3-resource-inspector>
          } @else if (selectedBucket(); as bucket) {
            <sid3-resource-inspector
              eyebrow="Bucket Virtual"
              [title]="bucket.name"
              [subtitle]="plural(bucket.objectCount, 'objeto', 'objetos') + ' · ' + bytes(bucket.sizeBytes)"
              (closed)="selectedNode.set(null)"
            >
              <div class="stack-sm">
                @if (bucket.healthReason) {
                  <div class="callout" [class.callout--warn]="bucket.health === 'WARNING'" [class.callout--danger]="bucket.health === 'BLOCKED'">
                    <sid3-icon name="alert" />
                    <span class="callout__text text-xs">{{ bucket.healthReason }}</span>
                  </div>
                }

                <a class="btn btn--primary btn--sm" routerLink="/files" [queryParams]="{ bucketId: bucket.id }">
                  <sid3-icon name="folder" size="sm" />Explorar arquivos deste bucket
                </a>

                <div class="field">
                  <label class="field__label" for="insp-bucket-dest">Destino de novas gravações</label>
                  <select
                    id="insp-bucket-dest"
                    class="select select--sm"
                    [value]="bucketDestinationValue(bucket)"
                    (change)="changeBucketDestination(bucket, $any($event.target))"
                  >
                    @for (option of destinations(); track option.value) {
                      <option [value]="option.value" [selected]="option.value === bucketDestinationValue(bucket)">{{ option.label }}</option>
                    }
                  </select>
                  <span class="field__hint">Objetos já gravados permanecem em sua conta Google Drive original.</span>
                </div>

                <div class="stack-sm">
                  <span class="hz-inspector__eyebrow">Snippet contextual (Upload)</span>
                  <sid3-api-snippet action="upload" [bucketId]="bucket.id" />
                </div>
              </div>

              <footer inspector-footer class="hz-inspector__foot">
                <a class="btn btn--sm" routerLink="/docs">Docs &amp; Playground</a>
                <button
                  class="btn btn--sm btn--danger"
                  type="button"
                  [disabled]="bucket.objectCount > 0"
                  (click)="deleteBucket(bucket)"
                >
                  <sid3-icon name="trash" size="sm" />{{ bucket.objectCount > 0 ? 'Vazio p/ excluir' : 'Excluir' }}
                </button>
              </footer>
            </sid3-resource-inspector>
          }
        </div>
      }
    }

    <!-- Modal: Vincular Drive ao Projeto -->
    @if (linkDialogOpen()) {
      <sid3-modal title="Vincular conta Google Drive ao projeto" (closed)="linkDialogOpen.set(false)">
        <div class="stack-sm">
          @for (conn of availableConnectionsToLink(); track conn.id) {
            <div class="pool-member-row">
              <div style="flex: 1; min-width: 0">
                <strong class="text-sm">{{ conn.displayName ?? 'Google Drive' }}</strong>
                <div class="text-xs muted">{{ conn.providerAccountEmail ?? 'Sem e-mail identificado' }}</div>
              </div>
              <button class="btn btn--sm btn--primary" type="button" (click)="linkConnection(conn.id)">Vincular</button>
            </div>
          }
        </div>
        <footer modal-footer class="modal__footer">
          <a class="btn btn--ghost btn--sm" routerLink="/connections">Conectar nova conta Google</a>
          <button class="btn" type="button" (click)="linkDialogOpen.set(false)">Fechar</button>
        </footer>
      </sid3-modal>
    }

    <!-- Modal: Criar Bucket -->
    @if (bucketDialogOpen()) {
      <sid3-modal title="Novo bucket virtual" [dismissable]="!isSavingModal()" (closed)="bucketDialogOpen.set(false)">
        <form id="canvas-bucket-form" class="stack-sm" [formGroup]="bucketForm" (ngSubmit)="submitCreateBucket()">
          <div class="field">
            <label class="field__label" for="cv-bucket-name">Nome do bucket</label>
            <input id="cv-bucket-name" class="input mono" formControlName="name" placeholder="midia-app" autocomplete="off" />
            <sid3-field-error
              [control]="bucketForm.controls.name"
              [messages]="{
                required: 'Informe o nome do bucket.',
                pattern: 'Use 3–63 caracteres: letras minúsculas, números e hífen.'
              }"
            />
          </div>
          <div class="field">
            <label class="field__label" for="cv-bucket-dest">Destino inicial</label>
            <select id="cv-bucket-dest" class="select" formControlName="destination">
              @for (option of destinations(); track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </div>
        </form>
        <footer modal-footer class="modal__footer">
          <button class="btn" type="button" [disabled]="isSavingModal()" (click)="bucketDialogOpen.set(false)">Cancelar</button>
          <button class="btn btn--primary" type="submit" form="canvas-bucket-form" [disabled]="isSavingModal()">Criar bucket</button>
        </footer>
      </sid3-modal>
    }

    <!-- Modal: Criar Pool -->
    @if (poolDialogOpen()) {
      <sid3-modal title="Novo Storage Pool" [dismissable]="!isSavingModal()" (closed)="poolDialogOpen.set(false)">
        <form id="canvas-pool-form" class="stack-sm" [formGroup]="poolForm" (ngSubmit)="submitCreatePool()">
          <div class="field">
            <label class="field__label" for="cv-pool-name">Nome do pool</label>
            <input id="cv-pool-name" class="input" formControlName="name" placeholder="Ex.: pool-principal" />
            <sid3-field-error [control]="poolForm.controls.name" [messages]="{ required: 'Informe um nome.', minlength: 'Use pelo menos 2 caracteres.' }" />
          </div>
          <div class="field">
            <label class="field__label" for="cv-pool-strategy">Estratégia de roteamento</label>
            <select id="cv-pool-strategy" class="select" formControlName="strategy">
              <option value="ROUND_ROBIN">Alternância cíclica (Round Robin)</option>
              <option value="FILL_FIRST">Menor carga primeiro (Fill First)</option>
              <option value="WEIGHTED">Proporcional ao peso (Weighted)</option>
            </select>
          </div>
        </form>
        <footer modal-footer class="modal__footer">
          <button class="btn" type="button" [disabled]="isSavingModal()" (click)="poolDialogOpen.set(false)">Cancelar</button>
          <button class="btn btn--primary" type="submit" form="canvas-pool-form" [disabled]="isSavingModal()">Criar pool</button>
        </footer>
      </sid3-modal>
    }
  `,
  styles: [
    `
      .pool-member-row {
        align-items: center;
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        display: flex;
        gap: var(--space-2);
        justify-content: space-between;
        padding: var(--space-2) var(--space-3);
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StoragePageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  protected readonly preferences = inject(WorkspacePreferencesService);
  private readonly projectsService = inject(ProjectsService);
  private readonly connectionsService = inject(ConnectionsService);
  private readonly bucketsService = inject(BucketsService);
  private readonly storagePoolsService = inject(StoragePoolsService);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);

  protected readonly topology = signal<ProjectTopology | null>(null);
  protected readonly projectConnections = signal<ProjectConnection[]>([]);
  protected readonly allConnections = signal<Connection[]>([]);
  protected readonly buckets = signal<Bucket[]>([]);
  protected readonly pools = signal<StoragePool[]>([]);
  protected readonly isLoading = signal(false);
  protected readonly isSavingModal = signal(false);
  protected readonly loadedOnce = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly errorDetails = signal<string | null>(null);
  protected readonly selectedNode = signal<SelectedNode | null>(null);
  protected readonly hoveredNode = signal<SelectedNode | null>(null);
  protected readonly linkDialogOpen = signal(false);
  protected readonly bucketDialogOpen = signal(false);
  protected readonly poolDialogOpen = signal(false);
  private readonly reloadTick = signal(0);

  protected readonly statusTone = connectionStatusTone;
  protected readonly statusLabel = connectionStatusLabel;
  protected readonly plural = plural;

  protected readonly bucketForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/^[a-z0-9][a-z0-9-]{2,62}$/)]],
    destination: ['', Validators.required]
  });
  protected readonly poolForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    strategy: ['ROUND_ROBIN' as PoolRoutingStrategy, Validators.required]
  });

  protected readonly availableConnectionsToLink = computed(() => {
    const linkedIds = new Set(this.projectConnections().map((c) => c.connectionId));
    return this.allConnections().filter((c) => !linkedIds.has(c.id) && c.status !== 'REVOKED');
  });

  protected readonly destinations = computed(() => [
    ...this.projectConnections()
      .filter((c) => c.status === 'CONNECTED')
      .map((c) => ({
        value: `conn:${c.connectionId}`,
        label: `${c.displayName ?? 'Google Drive'}${c.providerAccountEmail ? ' — ' + c.providerAccountEmail : ''}`
      })),
    ...this.pools()
      .filter((p) => p.members.length > 0)
      .map((p) => ({ value: `pool:${p.id}`, label: `Pool: ${p.name}` }))
  ]);

  protected readonly selectedConnection = computed<TopologyConnection | null>(() => {
    const sel = this.selectedNode();
    if (!sel || sel.kind !== 'connection') return null;
    return this.topology()?.connections.find((c) => c.connectionId === sel.id) ?? null;
  });

  protected readonly selectedPool = computed<TopologyPool | null>(() => {
    const sel = this.selectedNode();
    if (!sel || sel.kind !== 'pool') return null;
    return this.topology()?.pools.find((p) => p.id === sel.id) ?? null;
  });

  protected readonly selectedBucket = computed<TopologyBucket | null>(() => {
    const sel = this.selectedNode();
    if (!sel || sel.kind !== 'bucket') return null;
    return this.topology()?.buckets.find((b) => b.id === sel.id) ?? null;
  });

  private readonly highlightedSet = computed<Set<string> | null>(() => {
    const active = this.hoveredNode() ?? this.selectedNode();
    const topo = this.topology();
    if (!active || !topo) return null;

    const toKey = (kind: string, id: string) => `${kind.toLowerCase()}:${id}`;
    const activeKey = toKey(active.kind, active.id);
    const set = new Set<string>([activeKey]);

    // BFS 2 passos ao longo das arestas (diretas e indiretas)
    for (let pass = 0; pass < 2; pass++) {
      for (const edge of topo.edges) {
        const from = toKey(edge.fromKind, edge.fromId);
        const to = toKey(edge.toKind, edge.toId);
        if (set.has(from)) set.add(to);
        if (set.has(to)) set.add(from);
      }
    }
    return set;
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const nodeKind = params.get('nodeKind');
      const focusId = params.get('focus');
      if (focusId && (nodeKind === 'connection' || nodeKind === 'pool' || nodeKind === 'bucket')) {
        this.selectedNode.set({ kind: nodeKind, id: focusId });
      }
    });

    combineLatest([toObservable(this.projectContext.currentProjectId), toObservable(this.reloadTick)])
      .pipe(
        filter(([projectId]) => Boolean(projectId)),
        switchMap(([projectId]) => this.load(projectId!)),
        takeUntilDestroyed()
      )
      .subscribe();
  }

  reload(): void {
    this.reloadTick.update((tick) => tick + 1);
  }

  protected isSelected(kind: SelectedNode['kind'], id: string): boolean {
    const sel = this.selectedNode();
    return Boolean(sel && sel.kind === kind && sel.id === id);
  }

  protected isDimmed(kind: SelectedNode['kind'], id: string): boolean {
    const set = this.highlightedSet();
    if (!set) return false;
    return !set.has(`${kind}:${id}`);
  }

  protected selectNode(kind: SelectedNode['kind'], id: string): void {
    const current = this.selectedNode();
    if (current?.kind === kind && current.id === id) {
      this.selectedNode.set(null);
      return;
    }
    this.selectedNode.set({ kind, id });
  }

  protected shortStrategy(strategy: PoolRoutingStrategy): string {
    if (strategy === 'ROUND_ROBIN') return 'Round Robin';
    if (strategy === 'FILL_FIRST') return 'Fill First';
    return 'Weighted';
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  protected bytes(value: string | number): string {
    return formatBytes(Number(value));
  }

  protected availableConnectionsForPool(pool: TopologyPool): ProjectConnection[] {
    const existing = new Set(pool.members.map((m) => m.connectionId));
    return this.projectConnections().filter((c) => c.status === 'CONNECTED' && !existing.has(c.connectionId));
  }

  protected bucketDestinationValue(bucket: TopologyBucket): string {
    return bucket.storagePoolId ? `pool:${bucket.storagePoolId}` : `conn:${bucket.providerIntegrationId}`;
  }

  protected linkConnection(connectionId: string): void {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId) return;
    this.projectsService.linkConnection(projectId, connectionId).subscribe({
      next: () => {
        this.linkDialogOpen.set(false);
        this.notifications.success('Conta vinculada ao projeto.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected async unlinkConnection(conn: TopologyConnection): Promise<void> {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId) return;
    const confirmed = await this.confirm.ask({
      title: `Desvincular "${conn.displayName ?? 'Google Drive'}"?`,
      message: `Este projeto deixará de gravar nela (${conn.dependentBucketCount} buckets e ${conn.dependentPoolCount} pools relacionados). A conexão permanece salva em Conexões.`,
      confirmLabel: 'Desvincular'
    });
    if (!confirmed) return;
    this.projectsService.unlinkConnection(projectId, conn.connectionId).subscribe({
      next: () => {
        this.selectedNode.set(null);
        this.notifications.success('Conta removida do projeto.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected openCreateBucket(): void {
    this.bucketForm.reset({ name: '', destination: this.destinations()[0]?.value ?? '' });
    this.bucketDialogOpen.set(true);
  }

  protected submitCreateBucket(): void {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId || this.bucketForm.invalid || this.isSavingModal()) {
      this.bucketForm.markAllAsTouched();
      return;
    }
    const { name, destination } = this.bucketForm.getRawValue();
    const [kind, id] = destination.split(':');
    this.isSavingModal.set(true);
    this.bucketsService
      .createBucket(projectId, {
        name: name.trim(),
        ...(kind === 'pool' ? { storagePoolId: id } : { providerIntegrationId: id })
      })
      .pipe(finalize(() => this.isSavingModal.set(false)))
      .subscribe({
        next: (created) => {
          this.bucketDialogOpen.set(false);
          this.notifications.success(`Bucket "${created.name}" criado.`);
          this.selectedNode.set({ kind: 'bucket', id: created.id });
          this.reload();
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
      });
  }

  protected openCreatePool(): void {
    this.poolForm.reset({ name: '', strategy: 'ROUND_ROBIN' });
    this.poolDialogOpen.set(true);
  }

  protected submitCreatePool(): void {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId || this.poolForm.invalid || this.isSavingModal()) {
      this.poolForm.markAllAsTouched();
      return;
    }
    const { name, strategy } = this.poolForm.getRawValue();
    this.isSavingModal.set(true);
    this.storagePoolsService
      .createPool(projectId, { name: name.trim(), strategy })
      .pipe(finalize(() => this.isSavingModal.set(false)))
      .subscribe({
        next: (created) => {
          this.poolDialogOpen.set(false);
          this.notifications.success(`Pool "${created.name}" criado.`);
          this.selectedNode.set({ kind: 'pool', id: created.id });
          this.reload();
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
      });
  }

  protected updatePoolStrategy(pool: TopologyPool, strategy: string): void {
    if (strategy === pool.strategy) return;
    this.storagePoolsService.updatePool(pool.id, { strategy: strategy as PoolRoutingStrategy }).subscribe({
      next: () => {
        this.notifications.success('Estratégia do pool atualizada.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected addPoolMember(pool: TopologyPool, connectionId: string): void {
    if (!connectionId) return;
    this.storagePoolsService.addMember(pool.id, { connectionId }).subscribe({
      next: () => {
        this.notifications.success('Conta incluída no pool.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected updateMemberWeight(pool: TopologyPool, memberId: string, rawWeight: string): void {
    const weight = Math.max(1, Math.min(100, Math.round(Number(rawWeight) || 1)));
    this.storagePoolsService.updateMember(pool.id, memberId, { weight }).subscribe({
      next: () => {
        this.notifications.success(`Peso atualizado para ${weight}.`);
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected removePoolMember(pool: TopologyPool, memberId: string): void {
    this.storagePoolsService.removeMember(pool.id, memberId).subscribe({
      next: () => {
        this.notifications.success('Conta removida do pool.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected async deletePool(pool: TopologyPool): Promise<void> {
    const confirmed = await this.confirm.ask({
      title: `Excluir pool "${pool.name}"?`,
      message: 'Buckets associados precisarão apontar para outro destino antes de receber novos arquivos.',
      confirmLabel: 'Excluir pool'
    });
    if (!confirmed) return;
    this.storagePoolsService.deletePool(pool.id).subscribe({
      next: () => {
        this.selectedNode.set(null);
        this.notifications.success('Pool excluído.');
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  protected async changeBucketDestination(bucket: TopologyBucket, select: HTMLSelectElement): Promise<void> {
    const projectId = this.projectContext.currentProjectId();
    const nextVal = select.value;
    if (!projectId || nextVal === this.bucketDestinationValue(bucket)) return;
    const label = this.destinations().find((d) => d.value === nextVal)?.label ?? 'novo destino';
    const confirmed = await this.confirm.ask({
      title: `Alterar destino de "${bucket.name}"?`,
      message: `Novos arquivos serão gravados em ${label}. Objetos já enviados permanecem intactos na conta atual.`,
      confirmLabel: 'Alterar destino',
      tone: 'default'
    });
    if (!confirmed) {
      select.value = this.bucketDestinationValue(bucket);
      return;
    }
    const [kind, id] = nextVal.split(':');
    this.bucketsService
      .updateBucket(projectId, bucket.id, kind === 'pool' ? { storagePoolId: id } : { providerIntegrationId: id })
      .subscribe({
        next: () => {
          this.notifications.success('Destino do bucket atualizado.');
          this.reload();
        },
        error: (err: unknown) => {
          select.value = this.bucketDestinationValue(bucket);
          this.notifications.error(toApiErrorMessage(err));
        }
      });
  }

  protected async deleteBucket(bucket: TopologyBucket): Promise<void> {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId) return;
    const confirmed = await this.confirm.ask({
      title: `Excluir o bucket "${bucket.name}"?`,
      message: 'Esta operação remove o bucket vazio do projeto.',
      confirmLabel: 'Excluir bucket'
    });
    if (!confirmed) return;
    this.bucketsService.deleteBucket(projectId, bucket.id).subscribe({
      next: () => {
        this.selectedNode.set(null);
        this.notifications.success(`Bucket "${bucket.name}" excluído.`);
        this.reload();
      },
      error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
    });
  }

  private load(projectId: string) {
    this.isLoading.set(true);
    return forkJoin({
      topology: this.projectsService.getTopology(projectId),
      projectConnections: this.projectsService.listProjectConnections(projectId),
      allConnections: this.connectionsService.listConnections(),
      buckets: this.bucketsService.listBuckets(projectId),
      pools: this.storagePoolsService.listPools(projectId)
    }).pipe(
      tap((result) => {
        this.topology.set(result.topology);
        this.projectConnections.set(result.projectConnections);
        this.allConnections.set(result.allConnections);
        this.buckets.set(result.buckets);
        this.pools.set(result.pools);
        this.errorMessage.set(null);
        this.loadedOnce.set(true);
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
