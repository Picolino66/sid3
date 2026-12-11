import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorMessage } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { ThemeService } from '../../core/theme/theme.service';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { AuthShowcaseComponent } from './auth-showcase.component';

@Component({
  selector: 'sid3-login-page',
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

        <section class="card auth__panel" aria-labelledby="login-heading">
          <div class="brand">
            <span class="brand__mark" aria-hidden="true">S3</span>
            <span class="brand__name">SID3</span>
          </div>

          <header class="auth__head">
            <h1 id="login-heading" class="auth__title">Entrar no workspace</h1>
            <p class="muted">Acesse projetos, pools de armazenamento, arquivos e chaves de integração.</p>
          </header>

          <form class="auth__form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
            @if (errorMessage()) {
              <div class="callout callout--danger" role="alert">
                <sid3-icon name="alert" />
                <span class="callout__text">{{ errorMessage() }}</span>
              </div>
            }

            <div class="field">
              <label class="field__label" for="login-email">E-mail</label>
              <input
                id="login-email"
                class="input"
                type="email"
                formControlName="email"
                autocomplete="email"
                placeholder="nome@empresa.com"
                aria-describedby="login-email-error"
              />
              <sid3-field-error
                id="login-email-error"
                [control]="form.controls.email"
                [messages]="{ required: 'Informe seu e-mail.', email: 'Informe um e-mail válido.' }"
              />
            </div>

            <div class="field">
              <label class="field__label" for="login-password">Senha</label>
              <div class="input-group">
                <input
                  id="login-password"
                  class="input"
                  [type]="showPassword() ? 'text' : 'password'"
                  formControlName="password"
                  autocomplete="current-password"
                  aria-describedby="login-password-error"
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
              <sid3-field-error
                id="login-password-error"
                [control]="form.controls.password"
                [messages]="{ required: 'Informe sua senha.' }"
              />
            </div>

            <button class="btn btn--primary btn--lg btn--block" type="submit" [disabled]="isSubmitting()">
              @if (isSubmitting()) {
                <sid3-icon name="loader" [spin]="true" />Entrando...
              } @else {
                Entrar no workspace
                <sid3-icon name="arrow-right" size="sm" />
              }
            </button>
          </form>

          <p class="auth__switch">Ainda não tem conta? <a routerLink="/register">Criar conta gratuita</a></p>
        </section>
      </div>
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LoginPageComponent {
  private readonly authService = inject(AuthService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);

  protected readonly isSubmitting = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly showPassword = signal(false);
  protected readonly form = this.formBuilder.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]]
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
      .login(this.form.getRawValue())
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: () => void this.router.navigateByUrl('/overview'),
        error: (error: unknown) => this.errorMessage.set(toApiErrorMessage(error))
      });
  }
}
