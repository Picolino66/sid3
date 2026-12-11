import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatBytes } from '../ui/format';
import { IconComponent } from '../ui/icon.component';

export interface RoutingMemberPreview {
  id: string;
  displayName: string | null;
  connectionStatus: string;
  weight: number;
  storedBytes: string;
  objectCount: number;
  estimatedSharePercent: number;
  isNextTarget: boolean;
}

type Strategy = 'ROUND_ROBIN' | 'FILL_FIRST' | 'WEIGHTED';

const STRATEGY_COPY: Record<Strategy, { title: string; summary: string; formula: string }> = {
  ROUND_ROBIN: {
    title: 'Alternância cíclica (Round Robin)',
    summary: 'Cada novo envio vai para a próxima conta ativa do pool em sequência, equilibrando a quantidade de requisições entre os Google Drives.',
    formula: 'Distribuição uniforme por turno de envio entre contas conectadas'
  },
  FILL_FIRST: {
    title: 'Menor carga primeiro (Fill First)',
    summary: 'Antes de gravar, o SID3 soma os bytes já armazenados no pool e direciona o novo arquivo para a conta com menor volume atual.',
    formula: 'Próximo envio sempre aponta para o membro ativo com menor volume gravado'
  },
  WEIGHTED: {
    title: 'Proporcional ao peso (Weighted)',
    summary: 'Contas com peso maior recebem proporcionalmente mais envios — ideal quando um Drive tem 2 TB e outro tem 15 GB.',
    formula: 'Probabilidade de roteamento proporcional ao peso de cada membro ativo'
  }
};

@Component({
  selector: 'sid3-routing-strategy-visualizer',
  imports: [IconComponent],
  template: `
    <div class="rsv">
      <div class="rsv__head">
        <span class="rsv__eyebrow">Comportamento da estratégia</span>
        <strong class="rsv__title">{{ copy().title }}</strong>
        <p class="text-xs muted">{{ copy().summary }}</p>
      </div>

      @if (members().length === 0) {
        <p class="text-xs muted">Adicione ao menos uma conta conectada ao pool para visualizar a distribuição de gravações.</p>
      } @else {
        <div class="rsv__bars" role="list" aria-label="Distribuição estimada entre membros do pool">
          @for (member of members(); track member.id) {
            <div class="rsv__row" role="listitem">
              <div class="rsv__row-head">
                <span class="cluster" style="gap: 6px; min-width: 0">
                  <span class="truncate text-xs" style="font-weight: var(--weight-medium)">{{ member.displayName ?? 'Google Drive' }}</span>
                  @if (member.isNextTarget) {
                    <span class="chip chip--accent">Próximo alvo</span>
                  }
                  @if (member.connectionStatus !== 'CONNECTED') {
                    <span class="chip chip--danger">Inativa</span>
                  }
                </span>
                <span class="mono text-xs muted">
                  @if (strategy() === 'WEIGHTED') {
                    peso {{ member.weight }} ·
                  }
                  {{ member.estimatedSharePercent }}% · {{ format(member.storedBytes) }}
                </span>
              </div>
              <div class="meter">
                <span
                  [style.width.%]="member.connectionStatus === 'CONNECTED' ? Math.max(4, member.estimatedSharePercent) : 0"
                ></span>
              </div>
            </div>
          }
        </div>
        <div class="rsv__foot">
          <sid3-icon name="info" size="sm" />
          <span>{{ copy().formula }}. Arquivos já gravados mantêm sua conta de origem intacta.</span>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .rsv {
        background: var(--color-soft);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        display: grid;
        gap: var(--space-3);
        padding: var(--space-3);
      }
      .rsv__head { display: grid; gap: 3px; }
      .rsv__eyebrow {
        color: var(--color-accent-text);
        font-family: var(--font-mono);
        font-size: 10px;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      .rsv__title { font-size: var(--text-sm); }
      .rsv__bars { display: grid; gap: var(--space-2); }
      .rsv__row { display: grid; gap: 4px; }
      .rsv__row-head { align-items: center; display: flex; gap: var(--space-2); justify-content: space-between; }
      .rsv__foot { align-items: flex-start; color: var(--color-muted); display: flex; font-size: var(--text-xs); gap: 6px; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RoutingStrategyVisualizerComponent {
  readonly strategy = input.required<Strategy>();
  readonly members = input.required<RoutingMemberPreview[]>();

  protected readonly Math = Math;
  protected readonly copy = computed(() => STRATEGY_COPY[this.strategy()] ?? STRATEGY_COPY.ROUND_ROBIN);

  protected format(bytes: string): string {
    return formatBytes(Number(bytes));
  }
}
