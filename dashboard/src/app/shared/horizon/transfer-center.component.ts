import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TransferCenterService } from '../../core/transfers/transfer-center.service';
import { formatBytes } from '../ui/format';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'sid3-transfer-center',
  imports: [IconComponent],
  template: `
    @if (transfers.drawerOpen() && transfers.items().length > 0) {
      <section class="hz-transfer-drawer" role="region" aria-label="Central de transferências">
        <header class="hz-transfer-drawer__head">
          <div class="cluster" style="gap: var(--space-2)">
            <sid3-icon [name]="transfers.activeCount() > 0 ? 'loader' : 'ok'" [spin]="transfers.activeCount() > 0" />
            <strong class="text-sm">
              @if (transfers.activeCount() > 0) {
                Transferindo {{ transfers.activeCount() }} {{ transfers.activeCount() === 1 ? 'item' : 'itens' }}
              } @else {
                Transferências da sessão
              }
            </strong>
          </div>
          <div class="cluster" style="gap: 4px">
            <button class="btn btn--ghost btn--sm" type="button" (click)="transfers.clearFinished()">Limpar</button>
            <button class="btn btn--ghost btn--icon btn--sm" type="button" aria-label="Minimizar transferências" (click)="transfers.drawerOpen.set(false)">
              <sid3-icon name="x" />
            </button>
          </div>
        </header>

        <div class="hz-transfer-drawer__list">
          @for (item of transfers.items(); track item.id) {
            <article class="hz-transfer-item">
              <div class="cluster cluster--between" style="flex-wrap: nowrap">
                <span class="truncate text-sm" style="font-weight: var(--weight-medium)" [title]="item.key">{{ item.fileName }}</span>
                <span class="mono text-xs muted">
                  @if (item.status === 'active') {
                    {{ item.percent !== null ? item.percent + '%' : 'Em curso' }}
                  } @else if (item.status === 'completed') {
                    Concluído
                  } @else if (item.status === 'failed') {
                    Falhou
                  } @else if (item.status === 'cancelled') {
                    Cancelado
                  } @else {
                    Na fila
                  }
                </span>
              </div>
              <div class="text-xs muted truncate">
                {{ item.bucketName }} · {{ format(item.sizeBytes) }}
              </div>

              @if (item.status === 'active' || item.status === 'queued') {
                <div class="meter">
                  @if (item.percent === null) {
                    <span class="meter__indeterminate"></span>
                  } @else {
                    <span [style.width.%]="item.percent"></span>
                  }
                </div>
                <div class="cluster cluster--end">
                  <button class="btn btn--ghost btn--sm" type="button" (click)="transfers.cancel(item.id)">Cancelar</button>
                </div>
              } @else if (item.status === 'failed') {
                <p class="text-xs text-danger">{{ item.errorMessage }}</p>
                @if (item.fileRef) {
                  <div class="cluster cluster--end">
                    <button class="btn btn--sm" type="button" (click)="transfers.retry(item.id)"><sid3-icon name="refresh" size="sm" />Tentar novamente</button>
                  </div>
                }
              }
            </article>
          }
        </div>
      </section>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TransferCenterComponent {
  protected readonly transfers = inject(TransferCenterService);

  protected format(bytes: number): string {
    return formatBytes(bytes);
  }
}
