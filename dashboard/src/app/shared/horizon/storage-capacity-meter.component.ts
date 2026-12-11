import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatBytes } from '../ui/format';

/**
 * Medidor de capacidade multi-segmento com textura hachurada para uso externo do Google Drive:
 * - Segmento sólido (accent): bytes gerenciados pelo SID3
 * - Segmento hachurado: outros arquivos presentes na conta Google Drive
 * - Trilho neutro: espaço livre restante (ou indicação honesta quando plano Workspace não informa limite)
 */
@Component({
  selector: 'sid3-storage-capacity-meter',
  template: `
    <div class="stack-sm" style="gap: 6px">
      @if (limitNum(); as limit) {
        <div
          class="hz-meter"
          [class.hz-meter--warn]="totalPercent() >= 75 && totalPercent() < 90"
          [class.hz-meter--danger]="totalPercent() >= 90"
          role="meter"
          [attr.aria-label]="label()"
          [attr.aria-valuenow]="totalPercent()"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span class="hz-meter__sid3" [style.width.%]="sid3Percent()"></span>
          <span class="hz-meter__drive" [style.width.%]="otherDrivePercent()"></span>
        </div>
        <div class="hz-meter__legend">
          <span><span class="hz-meter__dot hz-meter__dot--sid3"></span>Via SID3: <strong class="tabular">{{ format(sid3Num()) }}</strong></span>
          @if (driveUsedNum() !== null) {
            <span><span class="hz-meter__dot hz-meter__dot--drive"></span>Outros no Drive: <strong class="tabular">{{ format(otherDriveBytes()) }}</strong></span>
          }
          <span style="margin-left: auto" class="tabular" [class.text-danger]="totalPercent() >= 90">
            {{ totalPercent() }}% de {{ format(limit) }}
          </span>
        </div>
      } @else {
        <div class="hz-meter" aria-hidden="true">
          <span class="hz-meter__sid3" [style.width.%]="sid3Num() > 0 ? 18 : 0"></span>
        </div>
        <div class="hz-meter__legend">
          <span><span class="hz-meter__dot hz-meter__dot--sid3"></span>Via SID3: <strong class="tabular">{{ format(sid3Num()) }}</strong></span>
          @if (driveUsedNum(); as used) {
            <span>Uso no Drive: <strong class="tabular">{{ format(used) }}</strong> (cota sem limite informado)</span>
          } @else {
            <span>Cota física indisponível no momento</span>
          }
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StorageCapacityMeterComponent {
  readonly label = input('Capacidade de armazenamento');
  readonly sid3Bytes = input.required<string | number>();
  readonly driveUsageBytes = input<string | number | null>(null);
  readonly driveLimitBytes = input<string | number | null>(null);

  protected readonly sid3Num = computed(() => Math.max(0, Number(this.sid3Bytes()) || 0));
  protected readonly driveUsedNum = computed(() => {
    const raw = this.driveUsageBytes();
    return raw === null || raw === undefined ? null : Math.max(0, Number(raw) || 0);
  });
  protected readonly limitNum = computed(() => {
    const raw = this.driveLimitBytes();
    if (raw === null || raw === undefined) return null;
    const val = Number(raw);
    return val > 0 ? val : null;
  });

  protected readonly otherDriveBytes = computed(() => {
    const used = this.driveUsedNum();
    if (used === null) return 0;
    return Math.max(0, used - this.sid3Num());
  });

  protected readonly sid3Percent = computed(() => {
    const limit = this.limitNum();
    if (!limit) return 0;
    return Math.min(100, Math.round((this.sid3Num() / limit) * 100));
  });

  protected readonly otherDrivePercent = computed(() => {
    const limit = this.limitNum();
    if (!limit) return 0;
    const raw = Math.round((this.otherDriveBytes() / limit) * 100);
    return Math.max(0, Math.min(100 - this.sid3Percent(), raw));
  });

  protected readonly totalPercent = computed(() => Math.min(100, this.sid3Percent() + this.otherDrivePercent()));

  protected format(value: number): string {
    return formatBytes(value);
  }
}
