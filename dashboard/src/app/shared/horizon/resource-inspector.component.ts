import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from '../ui/icon.component';

/**
 * Painel contextual direito (Resource Inspector):
 * - Em telas largas (>= 1140px): acoplado ao lado do workspace (split view).
 * - Em telas menores: gaveta inferior elegante com fechamento por Esc.
 */
@Component({
  selector: 'sid3-resource-inspector',
  imports: [IconComponent],
  template: `
    <aside class="hz-inspector" role="region" [attr.aria-label]="eyebrow() + ': ' + title()" (keydown.escape)="closed.emit()">
      <header class="hz-inspector__head">
        <div style="min-width: 0">
          <div class="hz-inspector__eyebrow">{{ eyebrow() }}</div>
          <h2 class="hz-inspector__title">{{ title() }}</h2>
          @if (subtitle()) {
            <p class="text-xs muted truncate" style="margin-top: 2px">{{ subtitle() }}</p>
          }
        </div>
        <button class="btn btn--ghost btn--icon btn--sm" type="button" aria-label="Fechar inspetor" (click)="closed.emit()">
          <sid3-icon name="x" />
        </button>
      </header>
      <div class="hz-inspector__body">
        <ng-content />
      </div>
      <ng-content select="[inspector-footer]" />
    </aside>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ResourceInspectorComponent {
  readonly eyebrow = input.required<string>();
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly closed = output<void>();
}
