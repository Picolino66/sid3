import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { StorageCapacityMeterComponent } from '../../shared/horizon/storage-capacity-meter.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { connectionStatusLabel, connectionStatusTone, formatBytes, formatCount, initials, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { NoProjectStateComponent } from '../../shared/ui/no-project-state.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { TableSort } from '../../shared/ui/table-sort';
import { ProjectStorageStats } from './stats.models';
import { StatsService } from './stats.service';

type BucketSortKey = 'name' | 'size' | 'count';

@Component({
  selector: 'sid3-stats-page',
  imports: [
    RouterLink,
    RouterLinkActive,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    NoProjectStateComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StorageCapacityMeterComponent
  ],
  template: `
    <sid3-page-header
      title="Telemetria de Capacidade"
      description="Distribuição de bytes entre contas Google Drive físicas e buckets virtuais do projeto."
    >
      @if (selectedProjectId()) {
        <button class="btn" type="button" [disabled]="isLoading()" (click)="reload(false)">
          <sid3-icon name="refresh" [spin]="isLoading()" />Atualizar
        </button>
        <button class="btn btn--primary" type="button" [disabled]="isLoading()" (click)="reload(true)">
          <sid3-icon name="rotate" [spin]="isLoading()" />Sincronizar cotas do Google
        </button>
      }
    </sid3-page-header>

    <nav class="hz-subnav" aria-label="Seções de armazenamento">
      <a class="hz-subnav__link" routerLink="/storage" routerLinkActive="is-active">Topologia &amp; Storage</a>
      <a class="hz-subnav__link" routerLink="/stats" routerLinkActive="is-active">Telemetria de Capacidade</a>
    </nav>

    @if (projectContext.loaded() && !selectedProjectId()) {
      <sid3-no-project-state />
    } @else if (stats(); as data) {
      <section class="hz-ribbon" [style.opacity]="isLoading() ? 0.65 : 1" aria-label="Totais de capacidade">
        <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
          <span class="hz-ribbon__label">Armazenamento via SID3</span>
          <span class="hz-ribbon__value">{{ bytes(data.totalSizeBytes) }}</span>
          <span class="hz-ribbon__sub">{{ count(data.totalObjectCount) }} objetos gerenciados</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Buckets contabilizados</span>
          <span class="hz-ribbon__value">{{ count(data.byBucket.length) }}</span>
          <span class="hz-ribbon__sub">organização lógica por projeto</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Contas físicas</span>
          <span class="hz-ribbon__value">{{ count(data.byConnection.length) }}</span>
          <span class="hz-ribbon__sub">cotas consultadas no Google Drive</span>
        </article>
      </section>

      <div class="grid-2" style="align-items: start">
        <section class="card">
          <header class="card__header">
            <div>
              <h2 class="card__title">Capacidade física por conta</h2>
              <p class="card__desc">Barra sólida = objetos SID3 neste projeto; hachurado = restante ocupado no Google Drive.</p>
            </div>
          </header>
          @if (data.byConnection.length === 0) {
            <sid3-empty-state
              icon="drive"
              title="Nenhuma conta com uso ainda"
              description="Os medidores aparecem após vincular contas e realizar envios."
              [compact]="true"
            />
          } @else {
            <ul class="row-list" style="margin-top: var(--space-3)">
              @for (conn of data.byConnection; track conn.connectionId) {
                <li class="row-item conn">
                  <div class="conn__head">
                    <span class="row-item__avatar" aria-hidden="true">{{ initials(conn.displayName ?? conn.providerAccountEmail) }}</span>
                    <div class="row-item__main">
                      <strong class="truncate">{{ conn.displayName ?? 'Google Drive' }}</strong>
                      <span class="row-item__meta truncate">{{ conn.providerAccountEmail ?? '—' }} · {{ plural(conn.objectCount, 'objeto', 'objetos') }}</span>
                    </div>
                    <span [class]="'chip chip--' + statusTone(conn.status)">{{ statusLabel(conn.status) }}</span>
                  </div>
                  <sid3-storage-capacity-meter
                    [label]="conn.displayName ?? 'Google Drive'"
                    [sid3Bytes]="conn.sizeBytes"
                    [driveUsageBytes]="conn.driveQuotaUsageBytes"
                    [driveLimitBytes]="conn.driveQuotaLimitBytes"
                  />
                </li>
              }
            </ul>
          }
        </section>

        <section class="card">
          <header class="card__header">
            <div>
              <h2 class="card__title">Distribuição por bucket</h2>
              <p class="card__desc">Clique no bucket para abrir diretamente no File Workspace.</p>
            </div>
          </header>
          @if (data.byBucket.length === 0) {
            <sid3-empty-state icon="folder" title="Nenhum bucket com dados ainda" [compact]="true" />
          } @else {
            <div class="table-wrap" style="margin-top: var(--space-3)">
              <table class="table table--responsive">
                <thead>
                  <tr>
                    <th [attr.aria-sort]="sort.aria('name')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('name')">
                        Bucket <sid3-icon [name]="sort.icon('name')" size="sm" />
                      </button>
                    </th>
                    <th class="num" [attr.aria-sort]="sort.aria('size')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('size')">
                        Tamanho <sid3-icon [name]="sort.icon('size')" size="sm" />
                      </button>
                    </th>
                    <th class="num" [attr.aria-sort]="sort.aria('count')">
                      <button class="sort-btn" type="button" (click)="sort.toggle('count')">
                        Objetos <sid3-icon [name]="sort.icon('count')" size="sm" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  @for (bucket of buckets(); track bucket.bucketId) {
                    <tr>
                      <td class="cell-primary">
                        <div class="cell-main">
                          <a class="mono truncate" routerLink="/files" [queryParams]="{ bucketId: bucket.bucketId }" style="font-weight: var(--weight-semibold)">
                            {{ bucket.bucketName }}
                          </a>
                          <span class="meter meter--slim" style="max-width: 180px" aria-hidden="true">
                            <span [style.width.%]="share(bucket.sizeBytes, data.totalSizeBytes)"></span>
                          </span>
                        </div>
                      </td>
                      <td class="num mono" data-label="Tamanho">{{ bytes(bucket.sizeBytes) }}</td>
                      <td class="num tabular" data-label="Objetos">{{ count(bucket.objectCount) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
      </div>
    } @else if (errorMessage()) {
      <section class="card">
        <sid3-error-state
          title="Não foi possível carregar as estatísticas"
          [message]="errorMessage()!"
          [details]="errorDetails()"
          [busy]="isLoading()"
          (retry)="reload(false)"
        />
      </section>
    } @else {
      <sid3-skeleton variant="kpis" [count]="3" label="Carregando telemetria" />
    }
  `,
  styles: [
    `
      .conn { align-items: stretch; display: grid; gap: var(--space-3); }
      .conn__head { align-items: center; display: flex; gap: var(--space-3); min-width: 0; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StatsPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  private readonly statsService = inject(StatsService);

  protected readonly selectedProjectId = computed(() => this.projectContext.currentProjectId() ?? '');
  protected readonly stats = signal<ProjectStorageStats | null>(null);
  protected readonly isLoading = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly errorDetails = signal<string | null>(null);
  protected readonly sort = new TableSort<BucketSortKey>('size', 'desc');

  protected readonly initials = initials;
  protected readonly plural = plural;
  protected readonly statusLabel = connectionStatusLabel;
  protected readonly statusTone = connectionStatusTone;

  protected readonly buckets = computed(() =>
    this.sort.apply(this.stats()?.byBucket ?? [], {
      name: (bucket) => bucket.bucketName,
      size: (bucket) => Number(bucket.sizeBytes),
      count: (bucket) => bucket.objectCount
    })
  );

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(takeUntilDestroyed())
      .subscribe((projectId) => {
        if (projectId) {
          this.stats.set(null);
          this.loadStats(projectId, false);
        } else {
          this.isLoading.set(false);
        }
      });
  }

  reload(force = false): void {
    const projectId = this.selectedProjectId();
    if (projectId) this.loadStats(projectId, force);
  }

  protected bytes(value: string | number | null): string {
    return formatBytes(value === null ? null : Number(value));
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  protected share(part: string, total: string): number {
    const totalN = Number(total);
    return totalN > 0 ? Math.max(2, Math.round((Number(part) / totalN) * 100)) : 0;
  }

  private loadStats(projectId: string, force: boolean): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.statsService
      .getProjectStorageStats(projectId, force)
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (stats) => this.stats.set(stats),
        error: (error: unknown) => {
          this.errorMessage.set(toApiErrorMessage(error));
          this.errorDetails.set(toApiErrorDetails(error));
        }
      });
  }
}
