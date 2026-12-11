import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorMessage } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { ThemeService } from '../../core/theme/theme.service';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { AuthShowcaseComponent } from './auth-showcase.component';

const MIN_PASSWORD_LENGTH = 12;

@Component({
  selector: 'sid3-register-page',
  imports: [ReactiveFormsModule, RouterLink, FieldErrorComponent, IconComponent, AuthShowcaseComponent],
  template: `
    <main class="hz-auth-shell">
      <sid3-auth-showcase />

      <div class="hz-auth-panel-wrap">
        <button
          class="btn btn--ghost btn--sm"
          style="position: absolute; top: var(--space-5); right: var(--space-5)"
          type="button"
          (click)="theme.toggle()"
          [attr.aria-label]="theme.isDark() ? 'Ativar tema claro' : 'Ativar tema escuro'"
        >
          <sid3-icon [name]="theme.isDark() ? 'sun' : 'moon'" size="sm" />
          {{ theme.isDark() ? 'Tema claro' : 'Tema escuro' }}
        </button>

        <section class="card auth__panel" aria-labelledby="register-heading">
          <div class="brand">
            <span class="brand__mark" aria-hidden="true">S3</span>
            <span class="brand__name">SID3</span>
          </div>

          <header class="auth__head">
            <h1 id="register-heading" class="auth__title">Criar conta SID3</h1>
            <p class="muted">Configure seu primeiro projeto e conecte contas Google Drive em minutos.</p>
          </header>

          <form class="auth__form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
            @if (errorMessage()) {
              <div class="callout callout--danger" role="alert">
                <sid3-icon name="alert" />
                <span class="callout__text">{{ errorMessage() }}</span>
              </div>
            }

            <div class="field">
              <label class="field__label" for="register-name">Nome completo</label>
              <input
                id="register-name"
                class="input"
                type="text"
                formControlName="name"
                autocomplete="name"
                placeholder="Seu nome ou equipe"
                aria-describedby="register-name-error"
              />
              <sid3-field-error
                id="register-name-error"
                [control]="form.controls.name"
                [messages]="{ required: 'Informe seu nome.', minlength: 'Use pelo menos 2 caracteres.' }"
              />
            </div>

            <div class="field">
              <label class="field__label" for="register-email">E-mail</label>
              <input
                id="register-email"
                class="input"
                type="email"
                formControlName="email"
                autocomplete="email"
                placeholder="nome@empresa.com"
                aria-describedby="register-email-error"
              />
              <sid3-field-error
                id="register-email-error"
                [control]="form.controls.email"
                [messages]="{ required: 'Informe seu e-mail.', email: 'Informe um e-mail válido.' }"
              />
            </div>

            <div class="field">
              <label class="field__label" for="register-password">Senha</label>
              <div class="input-group">
                <input
                  id="register-password"
                  class="input"
                  [type]="showPassword() ? 'text' : 'password'"
                  formControlName="password"
                  autocomplete="new-password"
                  aria-describedby="register-password-hint register-password-error"
                />
                <button
                  class="btn btn--icon"
                  type="button"
                  [attr.aria-label]="showPassword() ? 'Ocultar senha' : 'Mostrar senha'"
                  [attr.aria-pressed]="showPassword()"
                  (click)="showPassword.set(!showPassword())"
                >
                  <sid3-icon [name]="showPassword() ? 'eye-off' : 'eye'" />
                </button>
              </div>

              <div class="meter meter--slim" [class.meter--warn]="passwordLength() > 0 && passwordLength() < minLength" aria-hidden="true">
                <span [style.width.%]="passwordProgress()"></span>
              </div>

              <div class="pw-rules" id="register-password-hint" aria-live="polite">
                <span class="pw-rule" [class.is-ok]="passwordLength() >= minLength">
                  <sid3-icon [name]="passwordLength() >= minLength ? 'ok' : 'clock'" size="sm" />
                  {{ passwordLength() }}/{{ minLength }} caracteres mínimos
                </span>
                <span class="pw-rule" [class.is-ok]="hasMixedVariety()">
                  <sid3-icon [name]="hasMixedVariety() ? 'ok' : 'info'" size="sm" />
                  Letras + números/símbolos
                </span>
              </div>

              <sid3-field-error
                id="register-password-error"
                [control]="form.controls.password"
                [messages]="{
                  required: 'Crie uma senha.',
                  minlength: 'A senha precisa ter pelo menos ' + minLength + ' caracteres.'
                }"
              />
            </div>

            <button class="btn btn--primary btn--lg btn--block" type="submit" [disabled]="isSubmitting()">
              @if (isSubmitting()) {
                <sid3-icon name="loader" [spin]="true" />Criando conta...
              } @else {
                Criar conta e começar
                <sid3-icon name="arrow-right" size="sm" />
              }
            </button>
          </form>

          <p class="auth__switch">Já possui conta? <a routerLink="/login">Entrar</a></p>
        </section>
      </div>
    </main>
  `,
  styles: [
    `
      .pw-rules {
        color: var(--color-muted);
        display: flex;
        flex-wrap: wrap;
        font-size: var(--text-xs);
        gap: var(--space-3);
        margin-top: 2px;
      }
      .pw-rule {
        align-items: center;
        display: inline-flex;
        gap: 4px;
      }
      .pw-rule.is-ok {
        color: var(--color-success);
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RegisterPageComponent {
  private readonly authService = inject(AuthService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);

  protected readonly minLength = MIN_PASSWORD_LENGTH;
  protected readonly isSubmitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly showPassword = signal(false);
  protected readonly form = this.formBuilder.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]]
  });

  private readonly password = toSignal(this.form.controls.password.valueChanges, { initialValue: '' });
  protected readonly passwordLength = computed(() => this.password().length);
  protected readonly passwordProgress = computed(() =>
    Math.min(100, Math.round((this.password().length / MIN_PASSWORD_LENGTH) * 100))
  );
  protected readonly hasMixedVariety = computed(() => {
    const val = this.password();
    return /[A-Za-z]/.test(val) && /[\d\W_]/.test(val);
  });

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.isSubmitting()) return;

    this.errorMessage.set(null);
    this.isSubmitting.set(true);
    this.authService
      .register(this.form.getRawValue())
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: () => void this.router.navigateByUrl('/overview'),
        error: (error: unknown) => this.errorMessage.set(toApiErrorMessage(error))
      });
  }
}
