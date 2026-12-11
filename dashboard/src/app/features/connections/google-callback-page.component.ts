import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { take } from 'rxjs';
import { toApiErrorMessage } from '../../core/api/api-error';
import { ConnectionsService } from './connections.service';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { IconComponent } from '../../shared/ui/icon.component';

@Component({
  selector: 'sid3-google-callback-page',
  imports: [RouterLink, IconComponent, ErrorStateComponent],
  template: `
    <div class="stack" style="max-width: 620px; margin: var(--space-8) auto 0; width: 100%">
      <section class="card">
        <header class="card__head">
          <div>
            <div class="hz-inspector__eyebrow">Autorização Google Drive</div>
            <h1 class="card__title" style="margin-top: 4px">Handshake OAuth 2.0</h1>
          </div>
          <span class="chip" [class.chip--accent]="isLoading()" [class.chip--ok]="!isLoading() && !errorMessage()" [class.chip--danger]="!!errorMessage()">
            {{ errorMessage() ? 'Interrompido' : isLoading() ? 'Processando' : 'Concluído' }}
          </span>
        </header>

        <div class="callback-steps" aria-live="polite">
          <div class="callback-step is-done">
            <sid3-icon name="ok" size="sm" />
            <span>1. Retorno recebido do provedor Google</span>
          </div>
          <div class="callback-step" [class.is-done]="!isLoading() && !errorMessage()" [class.is-error]="!!errorMessage()">
            <sid3-icon [name]="errorMessage() ? 'alert' : isLoading() ? 'loader' : 'ok'" [spin]="isLoading()" size="sm" />
            <span>2. Validação do state e armazenamento seguro dos tokens</span>
          </div>
          <div class="callback-step" [class.is-done]="!isLoading() && !errorMessage()">
            <sid3-icon [name]="!isLoading() && !errorMessage() ? 'ok' : 'clock'" size="sm" />
            <span>3. Disponibilização da conta no SID3</span>
          </div>
        </div>

        @if (errorMessage()) {
          <div style="margin-top: var(--space-4)">
            <sid3-error-state
              title="Não foi possível concluir a conexão"
              icon="plug"
              [message]="errorMessage()!"
              [retryable]="false"
            >
              <a class="btn btn--primary btn--sm" routerLink="/connections">Voltar para Conexões</a>
              <a class="btn btn--sm" routerLink="/overview">Ir para o Início</a>
            </sid3-error-state>
          </div>
        } @else if (!isLoading()) {
          <div class="callout callout--ok" style="margin-top: var(--space-4)" role="status">
            <sid3-icon name="ok" />
            <span class="callout__text">Google Drive conectado com sucesso. Redirecionando para Conexões...</span>
          </div>
        }
      </section>
    </div>
  `,
  styles: [
    `
      .card { padding: var(--space-5); }
      .card__head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; margin-bottom: var(--space-4); }
      .callback-steps { display: grid; gap: var(--space-2); }
      .callback-step {
        align-items: center;
        border: 1px solid var(--color-line);
        border-radius: var(--radius-md);
        color: var(--color-muted);
        display: flex;
        font-size: var(--text-sm);
        gap: var(--space-3);
        padding: var(--space-3);
      }
      .callback-step.is-done {
        border-color: color-mix(in srgb, var(--color-success) 40%, var(--color-line));
        color: var(--color-ink);
      }
      .callback-step.is-error {
        border-color: color-mix(in srgb, var(--color-danger) 45%, var(--color-line));
        color: var(--color-danger);
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class GoogleCallbackPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly connectionsService = inject(ConnectionsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly isLoading = signal(true);
  protected readonly errorMessage = signal<string | null>(null);

  constructor() {
    this.completeConnection();
  }

  private completeConnection(): void {
    this.route.queryParamMap.pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const providerError = params.get('error');
      const code = params.get('code');
      const state = params.get('state');

      if (providerError) {
        this.isLoading.set(false);
        this.errorMessage.set(
          providerError === 'access_denied'
            ? 'A autorização foi cancelada no Google. Você pode iniciar a conexão novamente quando quiser.'
            : `O Google recusou a autorização (${providerError}).`
        );
        return;
      }

      if (!code || !state) {
        this.isLoading.set(false);
        this.errorMessage.set('O retorno do Google veio incompleto. Inicie a conexão novamente em Conexões.');
        return;
      }

      this.connectionsService
        .completeGoogleConnection({ code, state })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            this.isLoading.set(false);
            void this.router.navigateByUrl('/connections');
          },
          error: (error: unknown) => {
            this.isLoading.set(false);
            this.errorMessage.set(toApiErrorMessage(error));
          }
        });
    });
  }
}
