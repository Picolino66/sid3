import { ChangeDetectionStrategy, Component } from '@angular/core';
import { IconComponent } from '../../shared/ui/icon.component';

/**
 * Painel editorial esquerdo das rotas de autenticação (Login e Cadastro).
 * Comunica a arquitetura programável do SID3 sem marketing vazio.
 */
@Component({
  selector: 'sid3-auth-showcase',
  imports: [IconComponent],
  template: `
    <aside class="hz-auth-showcase" aria-label="Visão arquitetural do SID3">
      <div class="cluster" style="gap: var(--space-3)">
        <span class="brand__mark" aria-hidden="true">S3</span>
        <div>
          <strong style="display: block; font-family: var(--font-display); font-size: var(--text-md)">SID3</strong>
          <span class="brand__tag" style="color: inherit; opacity: 0.72">Horizon 2027 · Storage Studio</span>
        </div>
      </div>

      <div class="stack" style="gap: var(--space-6)">
        <div class="stack-sm" style="gap: var(--space-3)">
          <h2 class="hz-auth-showcase__headline">Infraestrutura de armazenamento programável sobre Google Drive</h2>
          <p class="hz-auth-showcase__copy">
            Converta múltiplas contas Google Drive em buckets virtuais com API REST própria, roteamento inteligente e links públicos controlados.
          </p>
        </div>

        <div class="hz-auth-diagram" aria-hidden="true">
          <div class="hz-auth-diagram__node">
            <span class="cluster" style="gap: var(--space-2)">
              <sid3-icon name="terminal" size="sm" />
              <span>Sua aplicação / SDK</span>
            </span>
            <span class="mono text-xs" style="opacity: 0.78">REST · X-SID3-API-Key</span>
          </div>
          <div class="hz-auth-diagram__node">
            <span class="cluster" style="gap: var(--space-2)">
              <sid3-icon name="db" size="sm" />
              <span>Buckets Virtuais</span>
            </span>
            <span class="mono text-xs" style="opacity: 0.78">sid3/&lt;bucket&gt;</span>
          </div>
          <div class="hz-auth-diagram__node">
            <span class="cluster" style="gap: var(--space-2)">
              <sid3-icon name="layers" size="sm" />
              <span>Storage Pools</span>
            </span>
            <span class="mono text-xs" style="opacity: 0.78">Round Robin · Fill First · Weighted</span>
          </div>
          <div class="hz-auth-diagram__node">
            <span class="cluster" style="gap: var(--space-2)">
              <sid3-icon name="drive" size="sm" />
              <span>Contas Google Drive</span>
            </span>
            <span class="mono text-xs" style="opacity: 0.78">Múltiplas cotas unificadas</span>
          </div>
        </div>
      </div>

      <div class="cluster" style="gap: var(--space-4); font-size: var(--text-xs); opacity: 0.82">
        <span class="cluster" style="gap: 6px"><sid3-icon name="shield" size="sm" />Tokens OAuth AES-256-GCM</span>
        <span class="cluster" style="gap: 6px"><sid3-icon name="key" size="sm" />Chaves SHA-256</span>
        <span class="cluster" style="gap: 6px"><sid3-icon name="activity" size="sm" />Auditoria por projeto</span>
      </div>
    </aside>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [':host { display: flex; min-height: 100%; }']
})
export class AuthShowcaseComponent {}
