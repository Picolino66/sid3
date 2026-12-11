import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, combineLatest, filter, finalize, forkJoin, of, switchMap, tap } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { TransferCenterService } from '../../core/transfers/transfer-center.service';
import { FilesViewMode, WorkspacePreferencesService } from '../../core/workspace/workspace-preferences.service';
import { ApiSnippetComponent, SnippetAction } from '../../shared/horizon/api-snippet.component';
import { ResourceInspectorComponent } from '../../shared/horizon/resource-inspector.component';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { formatBytes, formatCount, plural, Tone } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { Bucket } from '../buckets/bucket.models';
import { BucketsService } from '../buckets/buckets.service';
import { ProjectConnection } from '../projects/project.models';
import { ProjectsService } from '../projects/projects.service';
import { ObjectsService } from './objects.service';
import { SignedDownloadUrl, StorageObject, StorageObjectStatus } from './storage-object.models';

type FileKind = 'image' | 'video' | 'audio' | 'other';
type InspectorTab = 'inspect' | 'api';

const STATUS_LABELS: Record<StorageObjectStatus, { label: string; tone: Tone }> = {
  PENDING: { label: 'Processando', tone: 'info' },
  AVAILABLE: { label: 'Disponível', tone: 'success' },
  DELETING: { label: 'Excluindo', tone: 'warn' },
  DELETED: { label: 'Excluído', tone: 'neutral' },
  FAILED: { label: 'Falhou', tone: 'danger' }
};

const MIME_CHIPS: Array<{ id: string; label: string; prefix: string }> = [
  { id: 'all', label: 'Todos', prefix: '' },
  { id: 'image', label: 'Imagens', prefix: 'image/' },
  { id: 'video', label: 'Vídeos', prefix: 'video/' },
  { id: 'audio', label: 'Áudio', prefix: 'audio/' },
  { id: 'pdf', label: 'PDF', prefix: 'application/pdf' },
  { id: 'text', label: 'Texto', prefix: 'text/' }
];

/**
 * File Workspace Horizon 2027:
 * Explorador profissional para objetos gerenciados pelo SID3 (`sid3/<bucket>`),
 * com modos Lista / Grade / Compacta, seleção em lote, dropzone ligado à Central de Transferências
 * e Resource Inspector acoplado com preview de mídia, origem física, URL assinada e snippets.
 */
@Component({
  selector: 'sid3-files-page',
  imports: [
    DatePipe,
    RouterLink,
    NoProjectStateComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    ModalComponent,
    PageHeaderComponent,
    SkeletonComponent,
    ResourceInspectorComponent,
    ApiSnippetComponent
  ],
  template: `
    <sid3-page-header
      title="Arquivos &amp; Objetos"
      description="Objetos armazenados via API ou painel SID3 dentro dos buckets virtuais deste projeto."
    >
      <a class="btn" routerLink="/drive">
        <sid3-icon name="drive" size="sm" />Explorar Meu Drive (somente leitura)
      </a>
      @if (selectedBucket(); as bucket) {
        <label class="btn btn--primary" [attr.aria-disabled]="!canUpload()">
          <sid3-icon name="upload" />
          {{ prefix() ? 'Enviar para ' + prefix() : 'Enviar arquivos' }}
          <input type="file" multiple class="sr-only" [disabled]="!canUpload()" (change)="enqueueFilesFromInput($any($event.target))" />
        </label>
      }
    </sid3-page-header>

    @if (projectContext.loaded() && !projectContext.currentProjectId()) {
      <sid3-no-project-state />
    } @else {
      @if (bucketWarning(); as warning) {
        <div class="callout callout--warn" role="alert">
          <sid3-icon name="alert" />
          <span class="callout__text">{{ warning }}</span>
          <a class="btn btn--sm" routerLink="/connections">Ir para Conexões</a>
        </div>
      }

      @if (isLoadingBuckets() && buckets().length === 0) {
        <section class="card card__body"><sid3-skeleton variant="grid" [count]="6" /></section>
      } @else if (bucketsError(); as failure) {
        <section class="card">
          <sid3-error-state
            title="Não foi possível carregar os buckets"
            [message]="failure.message"
            [details]="failure.details"
            (retry)="reloadProject()"
          />
        </section>
      } @else if (buckets().length === 0) {
        <section class="card">
          <sid3-empty-state
            icon="folder"
            title="Este projeto ainda não tem buckets"
            description="Crie seu primeiro bucket virtual no Storage Studio para organizar e enviar objetos."
          >
            <a class="btn btn--primary" routerLink="/storage">Criar bucket em Armazenamento</a>
          </sid3-empty-state>
        </section>
      } @else {
        <!-- Provenance & Workspace Toolbar -->
        <section class="card" style="padding: var(--space-4)">
          <div class="toolbar">
            <div class="toolbar__group">
              <span class="chip chip--accent" title="Estes objetos são gerenciados pelo SID3 dentro de sid3/&lt;bucket&gt;">
                <sid3-icon name="db" size="sm" />Objetos SID3
              </span>
              <label class="cluster" style="gap: var(--space-2)">
                <span class="muted text-xs">Bucket</span>
                <select
                  class="select select--sm"
                  style="width: auto; max-width: 240px"
                  [value]="selectedBucketId()"
                  (change)="selectBucket($any($event.target).value)"
                >
                  @for (bucket of buckets(); track bucket.id) {
                    <option [value]="bucket.id" [selected]="bucket.id === selectedBucketId()">
                      {{ bucket.name }} ({{ count(bucket.objectCount) }})
                    </option>
                  }
                </select>
              </label>

              <label class="input-icon toolbar__search">
                <span class="sr-only">Buscar por chave ou nome de arquivo</span>
                <sid3-icon name="search" />
                <input
                  class="input input--sm"
                  type="search"
                  placeholder="Buscar por nome ou key..."
                  [value]="searchQuery()"
                  (input)="onSearchInput($any($event.target).value)"
                />
              </label>
            </div>

            <div class="toolbar__group">
              <div class="segmented" role="group" aria-label="Modo de visualização dos objetos">
                <button
                  type="button"
                  [attr.aria-selected]="preferences.filesViewMode() === 'list'"
                  (click)="setFilesViewMode('list')"
                  title="Visualização em lista"
                >
                  <sid3-icon name="list" size="sm" />Lista
                </button>
                <button
                  type="button"
                  [attr.aria-selected]="preferences.filesViewMode() === 'grid'"
                  (click)="setFilesViewMode('grid')"
                  title="Visualização em grade"
                >
                  <sid3-icon name="grid" size="sm" />Grade
                </button>
                <button
                  type="button"
                  [attr.aria-selected]="preferences.filesViewMode() === 'compact'"
                  (click)="setFilesViewMode('compact')"
                  title="Visualização compacta"
                >
                  <sid3-icon name="rows" size="sm" />Compacta
                </button>
              </div>
              <button class="btn btn--sm" type="button" (click)="showDropzone.set(!showDropzone())">
                <sid3-icon name="upload" size="sm" />{{ showDropzone() ? 'Ocultar dropzone' : 'Dropzone' }}
              </button>
            </div>
          </div>

          <div class="cluster" style="justify-content: space-between; margin-top: var(--space-3)">
            <div class="cluster" style="gap: var(--space-1)">
              @for (chip of mimeChips; track chip.id) {
                <button
                  class="filter-chip"
                  type="button"
                  [attr.aria-pressed]="contentTypeFilter() === chip.prefix"
                  (click)="setMimeFilter(chip.prefix)"
                >
                  {{ chip.label }}
                </button>
              }
            </div>

            <nav class="crumbs" aria-label="Caminho lógico do bucket">
              <button class="crumbs__item mono" type="button" [attr.aria-current]="breadcrumbs().length === 0 ? 'page' : null" (click)="openFolder('')">
                sid3/{{ selectedBucket()?.name ?? 'bucket' }}
              </button>
              @for (crumb of breadcrumbs(); track crumb.prefix; let last = $last) {
                <sid3-icon class="crumbs__sep" name="chev" size="sm" />
                <button class="crumbs__item mono" type="button" [attr.aria-current]="last ? 'page' : null" (click)="openFolder(crumb.prefix)">
                  {{ crumb.label }}
                </button>
              }
            </nav>
          </div>

          @if (showDropzone() && canUpload()) {
            <div
              class="hz-dropzone"
              [class.is-dragover]="isDragOver()"
              style="margin-top: var(--space-3); padding: var(--space-4)"
              (dragover)="onDragOver($event)"
              (dragleave)="isDragOver.set(false)"
              (drop)="onDropFiles($event)"
            >
              <div class="cluster" style="gap: var(--space-3)">
                <sid3-icon name="upload" size="md" class="muted" />
                <span class="text-sm">
                  Solte arquivos aqui para enviar ao destino
                  <strong class="mono">{{ selectedBucket()?.name }}/{{ prefix() }}</strong>
                </span>
                <label class="cluster text-xs muted" style="gap: 6px">
                  <span>Subpasta opcional:</span>
                  <input
                    class="input input--sm mono"
                    style="width: 170px"
                    type="text"
                    placeholder="ex.: faturas/2027"
                    [value]="customPrefix()"
                    (input)="customPrefix.set($any($event.target).value)"
                  />
                </label>
              </div>
            </div>
          }
        </section>

        <!-- Batch Selection Contextual Bar -->
        @if (selectedCount() > 0) {
          <div class="bulk-bar" role="region" aria-label="Ações em lote">
            <span class="bulk-bar__count">
              <strong class="tabular">{{ selectedCount() }}</strong> {{ selectedCount() === 1 ? 'objeto selecionado' : 'objetos selecionados' }}
            </span>
            <div class="cluster" style="gap: var(--space-2)">
              <button class="btn btn--sm btn--danger" type="button" [disabled]="isBatchDeleting()" (click)="batchDeleteSelected()">
                <sid3-icon [name]="isBatchDeleting() ? 'loader' : 'trash'" [spin]="isBatchDeleting()" size="sm" />
                Excluir selecionados
              </button>
              <button class="btn btn--sm btn--ghost" type="button" (click)="clearSelection()">Limpar seleção</button>
            </div>
          </div>
        }

        <!-- Workspace Split: Listing + Resource Inspector -->
        <div class="hz-split" [class.hz-split--with-inspector]="!!inspectedObject()">
          <section class="card" style="padding: var(--space-4)" [attr.aria-busy]="isLoading()">
            @if (errorMessage()) {
              <sid3-error-state
                title="Não foi possível listar os arquivos"
                [message]="errorMessage()!"
                [compact]="true"
                (retry)="reloadObjects()"
              />
            } @else {
              @if (folders().length > 0 && !isFilteringFlat()) {
                <div class="folder-grid">
                  @for (folder of folders(); track folder) {
                    <button type="button" class="folder-tile" (click)="openFolder(folder)">
                      <sid3-icon name="folder" />
                      <span class="truncate mono text-sm">{{ folderName(folder) }}</span>
                    </button>
                  }
                </div>
              }

              @if (objects().length > 0) {
                @switch (preferences.filesViewMode()) {
                  @case ('grid') {
                    <div class="media-grid">
                      @for (object of objects(); track object.id) {
                        <div class="media-tile" [class.is-selected]="inspectedObject()?.id === object.id">
                          <label class="tile-check" (click)="$event.stopPropagation()">
                            <input
                              type="checkbox"
                              [checked]="isChecked(object.id)"
                              (change)="toggleCheck(object.id)"
                              [attr.aria-label]="'Selecionar ' + object.fileName"
                            />
                          </label>
                          <button type="button" class="media-tile__btn" (click)="inspect(object)">
                            @switch (kindOf(object)) {
                              @case ('image') {
                                @if (url(object); as src) {
                                  <img [src]="src" [alt]="object.fileName" loading="lazy" decoding="async" />
                                } @else {
                                  <span class="media-tile__ph"><sid3-icon name="image" size="lg" /></span>
                                }
                              }
                              @case ('video') {
                                <span class="media-tile__ph"><sid3-icon name="video" size="lg" /></span>
                              }
                              @case ('audio') {
                                <span class="media-tile__ph"><sid3-icon name="music" size="lg" /></span>
                              }
                              @default {
                                <span class="media-tile__ph"><sid3-icon name="file" size="lg" /></span>
                              }
                            }
                            <span class="media-tile__caption">
                              <span class="truncate">{{ object.fileName }}</span>
                              <span class="mono text-xs muted">{{ bytes(object.sizeBytes) }}</span>
                            </span>
                          </button>
                        </div>
                      }
                    </div>
                  }
                  @default {
                    <div class="table-wrap">
                      <table class="table table--responsive" [class.table--compact]="preferences.filesViewMode() === 'compact'">
                        <thead>
                          <tr>
                            <th style="width: 36px">
                              <input
                                type="checkbox"
                                [checked]="allChecked()"
                                (change)="toggleCheckAll()"
                                aria-label="Selecionar todos os arquivos visíveis"
                              />
                            </th>
                            <th>Objeto / Chave</th>
                            <th>Tipo</th>
                            <th class="num">Tamanho</th>
                            <th>Drive físico</th>
                            <th>Status</th>
                            <th>Enviado em</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (object of objects(); track object.id) {
                            <tr
                              class="row-clickable"
                              [class.is-row-selected]="inspectedObject()?.id === object.id"
                              (click)="inspect(object)"
                            >
                              <td (click)="$event.stopPropagation()">
                                <input
                                  type="checkbox"
                                  [checked]="isChecked(object.id)"
                                  (change)="toggleCheck(object.id)"
                                  [attr.aria-label]="'Selecionar ' + object.fileName"
                                />
                              </td>
                              <td class="cell-primary">
                                <div class="cluster" style="gap: var(--space-2); min-width: 0">
                                  <sid3-icon [name]="iconFor(object)" size="sm" class="muted" />
                                  <div class="cell-main">
                                    <strong class="truncate">{{ object.fileName }}</strong>
                                    <span class="mono text-xs muted truncate">{{ object.key }}</span>
                                  </div>
                                </div>
                              </td>
                              <td class="mono text-xs muted" data-label="Tipo">{{ object.contentType }}</td>
                              <td class="num mono" data-label="Tamanho">{{ bytes(object.sizeBytes) }}</td>
                              <td class="text-xs muted" data-label="Drive físico">
                                {{ object.resolvedConnectionName || 'Drive padrão' }}
                              </td>
                              <td data-label="Status">
                                <span [class]="'chip chip--' + statusTone(object.status)">{{ statusLabel(object.status) }}</span>
                              </td>
                              <td class="col-date mono text-xs" data-label="Enviado em">
                                {{ object.createdAt | date: 'dd/MM/yyyy HH:mm' }}
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  }
                }
              } @else if (!isLoading() && (folders().length === 0 || isFilteringFlat())) {
                <sid3-empty-state
                  icon="upload"
                  [title]="searchQuery() || contentTypeFilter() ? 'Nenhum objeto corresponde aos filtros' : prefix() ? 'Esta pasta está vazia' : 'Nenhum arquivo neste bucket'"
                  [description]="
                    searchQuery() || contentTypeFilter()
                      ? 'Limpe os filtros ativos para voltar à navegação completa.'
                      : 'Arraste arquivos para a dropzone acima ou envie via API.'
                  "
                  [compact]="true"
                >
                  @if (searchQuery() || contentTypeFilter()) {
                    <button class="btn btn--sm" type="button" (click)="clearFilters()">Limpar filtros</button>
                  }
                </sid3-empty-state>
              }

              @if (isLoading()) {
                <sid3-skeleton variant="grid" [count]="objects().length > 0 ? 4 : 6" label="Carregando objetos" />
              } @else if (nextCursor()) {
                <div class="cluster" style="justify-content: center; margin-top: var(--space-4)">
                  <button type="button" class="btn" (click)="loadMore()">
                    <sid3-icon name="chev-down" />Carregar mais objetos
                  </button>
                </div>
              }
            }
          </section>

          @if (inspectedObject(); as object) {
            <sid3-resource-inspector
              eyebrow="Objeto SID3"
              [title]="object.fileName"
              [subtitle]="bytes(object.sizeBytes) + ' · ' + object.contentType"
              (closed)="closeInspector()"
            >
              <div class="segmented" role="tablist" aria-label="Abas de inspeção do arquivo" style="width: 100%">
                <button
                  type="button"
                  role="tab"
                  style="flex: 1"
                  [attr.aria-selected]="inspectorTab() === 'inspect'"
                  (click)="inspectorTab.set('inspect')"
                >
                  Detalhes &amp; Mídia
                </button>
                <button
                  type="button"
                  role="tab"
                  style="flex: 1"
                  [attr.aria-selected]="inspectorTab() === 'api'"
                  (click)="inspectorTab.set('api')"
                >
                  URL Assinada &amp; API
                </button>
              </div>

              @if (inspectorTab() === 'inspect') {
                <div class="inspector-preview">
                  @switch (kindOf(object)) {
                    @case ('image') {
                      @if (url(object); as src) {
                        <img [src]="src" [alt]="object.fileName" (click)="lightboxOpen.set(true)" style="cursor: zoom-in" />
                      }
                    }
                    @case ('video') {
                      @if (url(object); as src) {
                        <video [src]="src" controls preload="metadata" style="width: 100%; border-radius: var(--radius-md)"></video>
                      }
                    }
                    @case ('audio') {
                      @if (url(object); as src) {
                        <audio [src]="src" controls preload="metadata" style="width: 100%"></audio>
                      }
                    }
                    @default {
                      <div class="inspector-file-badge">
                        <sid3-icon [name]="iconFor(object)" size="lg" />
                        <span class="mono text-xs muted">{{ object.contentType }}</span>
                        @if (url(object); as href) {
                          <a class="btn btn--sm" [href]="href" target="_blank" rel="noopener noreferrer">
                            <sid3-icon name="external" size="sm" />Abrir em nova aba
                          </a>
                        }
                      </div>
                    }
                  }
                </div>

                <dl class="meta-list">
                  <dt>Chave lógica (key)</dt>
                  <dd class="mono">{{ object.key }}</dd>
                  <dt>Drive físico de origem</dt>
                  <dd>
                    {{ object.resolvedConnectionName || 'Drive padrão' }}
                    @if (object.resolvedConnectionEmail) {
                      <span class="text-xs muted" style="display: block">{{ object.resolvedConnectionEmail }}</span>
                    }
                  </dd>
                  <dt>Status</dt>
                  <dd><span [class]="'chip chip--' + statusTone(object.status)">{{ statusLabel(object.status) }}</span></dd>
                  @if (object.checksumSha256) {
                    <dt>SHA-256</dt>
                    <dd>
                      <div class="cluster" style="gap: var(--space-2)">
                        <span class="mono text-xs truncate" style="max-width: 180px">{{ object.checksumSha256 }}</span>
                        <button class="btn btn--ghost btn--sm" type="button" (click)="copyText(object.checksumSha256!, 'Hash SHA-256 copiado.')">
                          <sid3-icon name="copy" size="sm" />
                        </button>
                      </div>
                    </dd>
                  }
                  <dt>Criado em</dt>
                  <dd class="mono text-xs">{{ object.createdAt | date: 'dd/MM/yyyy HH:mm:ss' }}</dd>
                </dl>
              } @else {
                <div class="stack-sm">
                  <div>
                    <span class="hz-inspector__eyebrow">Link de download assinado (temporário)</span>
                    <p class="text-xs muted" style="margin-top: 2px">
                      Gere uma URL assinada com validade limitada sem expor sua <span class="mono">X-SID3-API-Key</span> no cliente final.
                    </p>
                  </div>

                  <div class="cluster" style="gap: var(--space-2)">
                    <button class="btn btn--sm" type="button" [disabled]="isSigningUrl()" (click)="generateSignedUrl(object, 900)">15 min</button>
                    <button class="btn btn--sm" type="button" [disabled]="isSigningUrl()" (click)="generateSignedUrl(object, 3600)">1 hora</button>
                    <button class="btn btn--sm" type="button" [disabled]="isSigningUrl()" (click)="generateSignedUrl(object, 86400)">24 horas</button>
                  </div>

                  @if (signedUrl(); as signed) {
                    <div class="callout callout--ok" style="display: grid; gap: var(--space-2)">
                      <div class="cluster" style="justify-content: space-between">
                        <strong class="text-xs">Expira em {{ signed.expiresAt | date: 'dd/MM HH:mm' }}</strong>
                        <button class="btn btn--sm" type="button" (click)="copyText(signed.url, 'URL assinada copiada.')">
                          <sid3-icon name="copy" size="sm" />Copiar URL
                        </button>
                      </div>
                      <code class="mono text-xs" style="word-break: break-all">{{ signed.url }}</code>
                    </div>
                  }

                  <hr style="border: 0; border-top: 1px solid var(--color-line); margin: var(--space-1) 0" />

                  <div class="field">
                    <label class="field__label" for="obj-snippet-action">Snippet de integração</label>
                    <select
                      id="obj-snippet-action"
                      class="select select--sm"
                      [value]="snippetAction()"
                      (change)="snippetAction.set($any($event.target).value)"
                    >
                      <option value="download">Download direto (GET)</option>
                      <option value="sign-download">Gerar URL assinada (POST)</option>
                      <option value="delete">Excluir objeto (DELETE)</option>
                    </select>
                  </div>

                  <sid3-api-snippet
                    [action]="snippetAction()"
                    [bucketId]="object.bucketId"
                    [objectId]="object.id"
                    [objectKey]="object.key"
                  />
                </div>
              }

              <footer inspector-footer class="hz-inspector__foot">
                <button type="button" class="btn btn--sm btn--danger-ghost" [disabled]="isDeleting()" (click)="deleteObject(object)">
                  <sid3-icon [name]="isDeleting() ? 'loader' : 'trash'" [spin]="isDeleting()" size="sm" />
                  {{ isDeleting() ? 'Excluindo...' : 'Excluir' }}
                </button>
                <div class="cluster" style="gap: var(--space-2)">
                  @if (kindOf(object) === 'image' && url(object)) {
                    <button type="button" class="btn btn--sm" (click)="lightboxOpen.set(true)">
                      <sid3-icon name="maximize" size="sm" />Ampliar
                    </button>
                  }
                  @if (url(object); as href) {
                    <a class="btn btn--sm btn--primary" [href]="href" [attr.download]="object.fileName">
                      <sid3-icon name="download" size="sm" />Baixar
                    </a>
                  }
                </div>
              </footer>
            </sid3-resource-inspector>
          }
        </div>
      }
    }

    @if (lightboxOpen() && inspectedObject(); as object) {
      <sid3-modal size="lg" [title]="object.fileName" [subtitle]="bytes(object.sizeBytes) + ' · ' + object.key" (closed)="lightboxOpen.set(false)">
        <div class="media-stage">
          @if (url(object); as src) {
            <img [src]="src" [alt]="object.fileName" />
          }
        </div>
      </sid3-modal>
    }
  `,
  styles: [
    `
      label.btn { cursor: pointer; }
      label.btn[aria-disabled='true'] { cursor: not-allowed; opacity: 0.5; }
      .folder-grid { display: grid; gap: var(--space-2); grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); margin-bottom: var(--space-4); }
      .folder-tile {
        align-items: center;
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        color: var(--color-ink);
        cursor: pointer;
        display: flex;
        gap: var(--space-2);
        height: 40px;
        padding: 0 var(--space-3);
        text-align: left;
      }
      .folder-tile sid3-icon { color: var(--color-accent-text); }
      .folder-tile:hover { border-color: var(--color-accent); }
      .media-grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); }
      .media-tile {
        background: var(--color-card);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        overflow: hidden;
        position: relative;
        transition: border-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out);
      }
      .media-tile.is-selected {
        border-color: var(--color-accent);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-accent) 26%, transparent);
      }
      .tile-check {
        background: var(--color-card);
        border: 1px solid var(--color-line-strong);
        border-radius: var(--radius-xs);
        display: inline-flex;
        left: 8px;
        padding: 2px;
        position: absolute;
        top: 8px;
        z-index: 2;
      }
      .media-tile__btn {
        background: transparent;
        border: 0;
        color: var(--color-ink);
        cursor: pointer;
        display: flex;
        flex-direction: column;
        padding: 0;
        text-align: left;
        width: 100%;
      }
      .media-tile__btn img, .media-tile__ph {
        aspect-ratio: 1;
        background: var(--color-soft);
        display: block;
        object-fit: cover;
        width: 100%;
      }
      .media-tile__ph { align-items: center; color: var(--color-muted); display: flex; justify-content: center; }
      .media-tile__caption {
        align-items: center;
        display: flex;
        font-size: var(--text-xs);
        gap: 6px;
        justify-content: space-between;
        min-width: 0;
        padding: var(--space-2) var(--space-3);
        width: 100%;
      }
      .row-clickable { cursor: pointer; }
      .row-clickable.is-row-selected { background: color-mix(in srgb, var(--color-accent) 9%, transparent); }
      .inspector-preview img {
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        max-height: 220px;
        object-fit: contain;
        width: 100%;
      }
      .inspector-file-badge {
        align-items: center;
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        display: grid;
        gap: var(--space-2);
        justify-items: center;
        padding: var(--space-5);
      }
      @media (max-width: 640px) {
        .media-grid { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--space-2); }
        .folder-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class FilesPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  protected readonly preferences = inject(WorkspacePreferencesService);
  private readonly route = inject(ActivatedRoute);
  private readonly bucketsService = inject(BucketsService);
  private readonly projectsService = inject(ProjectsService);
  private readonly objectsService = inject(ObjectsService);
  private readonly transfers = inject(TransferCenterService);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected readonly mimeChips = MIME_CHIPS;
  protected readonly buckets = signal<Bucket[]>([]);
  protected readonly projectConnections = signal<ProjectConnection[]>([]);
  protected readonly selectedBucketId = signal('');
  protected readonly prefix = signal('');
  protected readonly customPrefix = signal('');
  protected readonly searchQuery = signal('');
  protected readonly contentTypeFilter = signal('');
  protected readonly folders = signal<string[]>([]);
  protected readonly objects = signal<StorageObject[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly isLoadingBuckets = signal(false);
  protected readonly isLoading = signal(false);
  protected readonly isDeleting = signal(false);
  protected readonly isBatchDeleting = signal(false);
  protected readonly isSigningUrl = signal(false);
  protected readonly isDragOver = signal(false);
  protected readonly showDropzone = signal(true);
  protected readonly lightboxOpen = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly bucketsError = signal<{ message: string; details: string | null } | null>(null);
  protected readonly inspectedObject = signal<StorageObject | null>(null);
  protected readonly inspectorTab = signal<InspectorTab>('inspect');
  protected readonly snippetAction = signal<SnippetAction>('download');
  protected readonly signedUrl = signal<SignedDownloadUrl | null>(null);
  protected readonly selectedIds = signal<Set<string>>(new Set());

  private readonly projectReload = signal(0);
  private queryBucketId: string | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly selectedBucket = computed(() => this.buckets().find((b) => b.id === this.selectedBucketId()) ?? null);
  protected readonly selectedCount = computed(() => this.selectedIds().size);
  protected readonly allChecked = computed(
    () => this.objects().length > 0 && this.objects().every((o) => this.selectedIds().has(o.id))
  );
  protected readonly isFilteringFlat = computed(() => Boolean(this.searchQuery().trim() || this.contentTypeFilter()));

  protected readonly bucketConnection = computed(() => {
    const bucket = this.selectedBucket();
    return bucket?.providerIntegrationId
      ? this.projectConnections().find((c) => c.connectionId === bucket.providerIntegrationId) ?? null
      : null;
  });

  protected readonly bucketWarning = computed(() => {
    const connection = this.bucketConnection();
    if (!connection) return null;
    const name = connection.displayName ?? 'Google Drive';
    if (connection.status !== 'CONNECTED') return `A conta "${name}" deste bucket não está ativa: envios bloqueados até reconectar.`;
    if (connection.sid3RootFolderStatus === 'PENDING_CONFIRMATION') {
      return `A conta "${name}" tem uma pasta "sid3" aguardando confirmação. Resolva em Conexões para liberar os envios.`;
    }
    return null;
  });

  protected readonly canUpload = computed(() => Boolean(this.selectedBucket()) && !this.bucketWarning());
  protected readonly breadcrumbs = computed(() => {
    const parts = this.prefix().split('/').filter(Boolean);
    return parts.map((label, index) => ({ label, prefix: `${parts.slice(0, index + 1).join('/')}/` }));
  });

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const bucketId = params.get('bucketId');
      const q = params.get('q');
      let changed = false;
      if (bucketId && bucketId !== this.selectedBucketId()) {
        this.queryBucketId = bucketId;
        if (this.buckets().some((b) => b.id === bucketId)) {
          this.selectedBucketId.set(bucketId);
          this.prefix.set('');
          changed = true;
        }
      }
      if (q !== null && q !== this.searchQuery()) {
        this.searchQuery.set(q);
        changed = true;
      }
      if (changed && this.selectedBucketId()) {
        this.reloadObjects();
      }
    });

    combineLatest([toObservable(this.projectContext.currentProjectId), toObservable(this.projectReload)])
      .pipe(
        filter(([projectId]) => Boolean(projectId)),
        switchMap(([projectId]) => this.loadProject(projectId!)),
        takeUntilDestroyed()
      )
      .subscribe();

    this.transfers.completed$
      .pipe(
        filter((done) => done.bucketId === this.selectedBucketId()),
        takeUntilDestroyed()
      )
      .subscribe(() => this.reloadObjects());
  }

  reloadProject(): void {
    this.projectReload.update((tick) => tick + 1);
  }

  protected setFilesViewMode(mode: FilesViewMode): void {
    this.preferences.setFilesViewMode(mode);
  }

  protected selectBucket(bucketId: string): void {
    this.selectedBucketId.set(bucketId);
    this.prefix.set('');
    this.clearSelection();
    this.closeInspector();
    const bucket = this.buckets().find((b) => b.id === bucketId);
    if (bucket) {
      this.preferences.recordRecent({
        kind: 'bucket',
        id: bucket.id,
        label: `Bucket ${bucket.name}`,
        route: '/files',
        queryParams: { bucketId: bucket.id }
      });
    }
    this.reloadObjects();
  }

  protected openFolder(prefix: string): void {
    this.prefix.set(prefix);
    this.clearSelection();
    this.reloadObjects();
  }

  protected onSearchInput(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.reloadObjects(), 250);
  }

  protected setMimeFilter(prefix: string): void {
    this.contentTypeFilter.set(prefix);
    this.reloadObjects();
  }

  protected clearFilters(): void {
    this.searchQuery.set('');
    this.contentTypeFilter.set('');
    this.reloadObjects();
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  protected onDropFiles(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const files = Array.from(event.dataTransfer?.files ?? []);
    this.enqueueUploads(files);
  }

  protected enqueueFilesFromInput(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = '';
    this.enqueueUploads(files);
  }

  private enqueueUploads(files: File[]): void {
    const projectId = this.projectContext.currentProjectId();
    const bucket = this.selectedBucket();
    if (!projectId || !bucket || files.length === 0) return;
    const rawPrefix = this.customPrefix().trim() || this.prefix();
    this.transfers.enqueueUploads({
      projectId,
      bucketId: bucket.id,
      bucketName: bucket.name,
      prefix: rawPrefix,
      files
    });
  }

  protected inspect(object: StorageObject): void {
    this.inspectedObject.set(object);
    this.signedUrl.set(null);
  }

  protected closeInspector(): void {
    this.inspectedObject.set(null);
    this.signedUrl.set(null);
    this.lightboxOpen.set(false);
  }

  protected isChecked(id: string): boolean {
    return this.selectedIds().has(id);
  }

  protected toggleCheck(id: string): void {
    this.selectedIds.update((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected toggleCheckAll(): void {
    if (this.allChecked()) {
      this.clearSelection();
      return;
    }
    this.selectedIds.set(new Set(this.objects().map((o) => o.id)));
  }

  protected clearSelection(): void {
    this.selectedIds.set(new Set());
  }

  protected async batchDeleteSelected(): Promise<void> {
    const projectId = this.projectContext.currentProjectId();
    const bucketId = this.selectedBucketId();
    const ids = Array.from(this.selectedIds());
    if (!projectId || !bucketId || ids.length === 0) return;

    const confirmed = await this.confirm.ask({
      title: `Excluir ${ids.length} ${ids.length === 1 ? 'objeto' : 'objetos'}?`,
      message: 'Os arquivos também serão apagados do Google Drive. Esta operação não pode ser desfeita.',
      confirmLabel: 'Excluir selecionados'
    });
    if (!confirmed) return;

    this.isBatchDeleting.set(true);
    this.objectsService
      .batchDeleteObjects(projectId, bucketId, ids)
      .pipe(finalize(() => this.isBatchDeleting.set(false)))
      .subscribe({
        next: (res) => {
          const deletedSet = new Set(res.deletedIds);
          this.objects.update((items) => items.filter((item) => !deletedSet.has(item.id)));
          if (this.inspectedObject() && deletedSet.has(this.inspectedObject()!.id)) {
            this.closeInspector();
          }
          this.clearSelection();
          if (res.failed.length > 0) {
            this.notifications.error(
              `${res.deletedIds.length} excluídos, ${res.failed.length} falharam.`,
              7000
            );
          } else {
            this.notifications.success(`${res.deletedIds.length} objetos excluídos.`);
          }
        },
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
      });
  }

  protected async deleteObject(object: StorageObject): Promise<void> {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId) return;
    const confirmed = await this.confirm.ask({
      title: `Excluir "${object.fileName}"?`,
      message: 'O arquivo também será apagado do Google Drive. Essa ação não pode ser desfeita.',
      confirmLabel: 'Excluir arquivo'
    });
    if (!confirmed) return;

    this.isDeleting.set(true);
    this.objectsService
      .deleteObject(projectId, object.bucketId, object.id)
      .pipe(finalize(() => this.isDeleting.set(false)))
      .subscribe({
        next: () => {
          this.closeInspector();
          this.objects.update((items) => items.filter((item) => item.id !== object.id));
          this.notifications.success(`"${object.fileName}" excluído.`);
        },
        error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
      });
  }

  protected generateSignedUrl(object: StorageObject, expiresInSeconds: number): void {
    const projectId = this.projectContext.currentProjectId();
    if (!projectId || this.isSigningUrl()) return;
    this.isSigningUrl.set(true);
    this.objectsService
      .signDownloadUrl(projectId, object.bucketId, object.id, expiresInSeconds)
      .pipe(finalize(() => this.isSigningUrl.set(false)))
      .subscribe({
        next: (res) => this.signedUrl.set({ ...res, url: this.objectsService.absoluteUrl(res.url) ?? res.url }),
        error: (err: unknown) => this.notifications.error(toApiErrorMessage(err))
      });
  }

  protected copyText(text: string, message: string): void {
    void navigator.clipboard.writeText(text).then(() => this.notifications.success(message, 2500));
  }

  protected loadMore(): void {
    this.fetchPage(this.nextCursor());
  }

  protected reloadObjects(): void {
    this.objects.set([]);
    this.folders.set([]);
    this.nextCursor.set(null);
    this.fetchPage(null);
  }

  protected statusLabel(status: StorageObjectStatus): string {
    return STATUS_LABELS[status]?.label ?? status;
  }

  protected statusTone(status: StorageObjectStatus): Tone {
    return STATUS_LABELS[status]?.tone ?? 'neutral';
  }

  protected url(object: StorageObject): string | null {
    return this.objectsService.absoluteUrl(object.downloadUrl);
  }

  protected kindOf(object: StorageObject): FileKind {
    if (object.contentType.startsWith('image/')) return 'image';
    if (object.contentType.startsWith('video/')) return 'video';
    if (object.contentType.startsWith('audio/')) return 'audio';
    return 'other';
  }

  protected iconFor(object: StorageObject): string {
    const kind = this.kindOf(object);
    if (kind === 'image') return 'image';
    if (kind === 'video') return 'video';
    if (kind === 'audio') return 'music';
    return 'file';
  }

  protected folderName(folder: string): string {
    return folder.slice(this.prefix().length).replace(/\/$/, '');
  }

  protected bytes(value: number): string {
    return formatBytes(value);
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  private loadProject(projectId: string) {
    if (!projectId) return of(null);
    this.isLoadingBuckets.set(true);
    this.bucketsError.set(null);
    return forkJoin({
      buckets: this.bucketsService.listBuckets(projectId),
      connections: this.projectsService.listProjectConnections(projectId)
    }).pipe(
      tap(({ buckets, connections }) => {
        this.buckets.set(buckets);
        this.projectConnections.set(connections);
        const preferred =
          (this.queryBucketId && buckets.some((b) => b.id === this.queryBucketId) ? this.queryBucketId : null) ??
          (buckets.some((b) => b.id === this.selectedBucketId()) ? this.selectedBucketId() : null) ??
          buckets[0]?.id ??
          '';
        this.selectedBucketId.set(preferred);
        this.prefix.set('');
        this.clearSelection();
        this.closeInspector();
        const active = buckets.find((b) => b.id === preferred);
        if (active) {
          this.preferences.recordRecent({
            kind: 'bucket',
            id: active.id,
            label: `Bucket ${active.name}`,
            route: '/files',
            queryParams: { bucketId: active.id }
          });
        }
        this.reloadObjects();
      }),
      catchError((error: unknown) => {
        this.bucketsError.set({ message: toApiErrorMessage(error), details: toApiErrorDetails(error) });
        return of(null);
      }),
      finalize(() => this.isLoadingBuckets.set(false))
    );
  }

  private fetchPage(cursor: string | null): void {
    const projectId = this.projectContext.currentProjectId();
    const bucketId = this.selectedBucketId();
    if (!projectId || !bucketId) return;

    const flat = this.isFilteringFlat();
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.objectsService
      .listObjects(projectId, bucketId, {
        prefix: flat ? undefined : this.prefix(),
        delimiter: flat ? '' : '/',
        q: this.searchQuery().trim() || undefined,
        contentType: this.contentTypeFilter() || undefined,
        cursor,
        limit: 60
      })
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (page) => {
          if (!cursor) this.folders.set(page.folders);
          this.objects.update((items) => (cursor ? [...items, ...page.items] : page.items));
          this.nextCursor.set(page.nextCursor);
        },
        error: (error: unknown) => this.errorMessage.set(toApiErrorMessage(error))
      });
  }
}
