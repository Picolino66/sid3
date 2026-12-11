import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { toApiErrorDetails, toApiErrorMessage } from '../../core/api/api-error';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';
import { ErrorStateComponent } from '../../shared/ui/error-state.component';
import { FieldErrorComponent } from '../../shared/ui/field-error.component';
import { formatCount, initials, plural } from '../../shared/ui/format';
import { IconComponent } from '../../shared/ui/icon.component';
import { MenuComponent } from '../../shared/ui/menu.component';
import { ModalComponent } from '../../shared/ui/modal.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { SkeletonComponent } from '../../shared/ui/skeleton.component';
import { matchesQuery } from '../../shared/ui/table-sort';
import { Project } from './project.models';
import { ProjectsService } from './projects.service';

/**
 * Workspaces / Projetos SID3:
 * Cada projeto isola buckets, conexões vinculadas, chaves de API e auditoria operacional.
 */
@Component({
  selector: 'sid3-projects-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    EmptyStateComponent,
    ErrorStateComponent,
    FieldErrorComponent,
    IconComponent,
    MenuComponent,
    ModalComponent,
    PageHeaderComponent,
    SkeletonComponent
  ],
  template: `
    <sid3-page-header
      title="Projetos"
      description="Cada projeto funciona como um workspace isolado com suas próprias conexões Google Drive, buckets e chaves de API."
    >
      <button class="btn" type="button" (click)="reload()">
        <sid3-icon name="refresh" [spin]="projectContext.isLoading()" />Atualizar
      </button>
      <button class="btn btn--primary" type="button" (click)="openCreate()">
        <sid3-icon name="plus" />Novo projeto
      </button>
    </sid3-page-header>

    @if (projectContext.projects().length > 0) {
      <section class="hz-ribbon" aria-label="Resumo dos projetos">
        <article class="hz-ribbon__cell hz-ribbon__cell--contrast">
          <span class="hz-ribbon__label">Contexto ativo</span>
          <span class="hz-ribbon__value truncate" style="font-size: var(--text-lg)">
            {{ projectContext.currentProject()?.name ?? 'Nenhum selecionado' }}
          </span>
          <span class="hz-ribbon__sub mono">{{ projectContext.currentProject()?.slug ?? '—' }}</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Total de projetos</span>
          <span class="hz-ribbon__value">{{ count(projectContext.projects().length) }}</span>
          <span class="hz-ribbon__sub">workspaces isolados</span>
        </article>
        <article class="hz-ribbon__cell">
          <span class="hz-ribbon__label">Buckets configurados</span>
          <span class="hz-ribbon__value">{{ count(totalBuckets()) }}</span>
          <span class="hz-ribbon__sub">somando todos os projetos</span>
        </article>
      </section>
    }

    <section class="card card__body">
      @if (projectContext.isLoading() && projectContext.projects().length === 0) {
        <sid3-skeleton [count]="3" label="Carregando projetos" />
      } @else if (loadError(); as failure) {
        <sid3-error-state
          title="Não foi possível carregar os projetos"
          [message]="failure.message"
          [details]="failure.details"
          [busy]="projectContext.isLoading()"
          (retry)="reload()"
        />
      } @else if (projectContext.projects().length === 0) {
        <sid3-empty-state
          icon="layers"
          title="Crie seu primeiro projeto"
          description="Projetos agrupam buckets, Storage Pools, chaves de API e auditoria."
        >
          <button class="btn btn--primary" type="button" (click)="openCreate()">
            <sid3-icon name="plus" />Criar primeiro projeto
          </button>
        </sid3-empty-state>
      } @else {
        @if (projectContext.projects().length > 3) {
          <div class="toolbar" style="margin-bottom: var(--space-3)">
            <label class="input-icon toolbar__search">
              <span class="sr-only">Buscar projeto</span>
              <sid3-icon name="search" />
              <input
                class="input input--sm"
                type="search"
                placeholder="Buscar projeto por nome ou slug..."
                [value]="query()"
                (input)="query.set($any($event.target).value)"
              />
            </label>
          </div>
        }

        <div class="proj-grid">
          @for (project of visibleProjects(); track project.id) {
            <article class="proj-card" [class.is-active]="project.id === projectContext.currentProjectId()">
              <div class="proj-card__head">
                <div class="cluster" style="gap: var(--space-3); min-width: 0">
                  <span class="row-item__avatar" aria-hidden="true">{{ initials(project.name) }}</span>
                  <div style="min-width: 0">
                    <div class="cluster" style="gap: var(--space-2)">
                      <strong class="truncate">{{ project.name }}</strong>
                      @if (project.id === projectContext.currentProjectId()) {
                        <span class="chip chip--accent">Ativo</span>
                      }
                    </div>
                    <span class="mono text-xs muted truncate" style="display: block">{{ project.slug }}</span>
                  </div>
                </div>
                <sid3-menu [label]="'Ações do projeto ' + project.name">
                  <button class="menu-item" type="button" role="menuitem" (click)="openRename(project)">
                    <sid3-icon name="pencil" />Renomear
                  </button>
                  <hr class="menu-sep" />
                  <button class="menu-item menu-item--danger" type="button" role="menuitem" (click)="remove(project)">
                    <sid3-icon name="trash" />Excluir projeto
                  </button>
                </sid3-menu>
              </div>

              <div class="proj-card__stats">
                <span><sid3-icon name="drive" size="sm" /> {{ plural(project.connectionCount, 'Drive', 'Drives') }}</span>
                <span><sid3-icon name="db" size="sm" /> {{ plural(project.bucketCount, 'bucket', 'buckets') }}</span>
                <span><sid3-icon name="clock" size="sm" /> {{ project.createdAt | date: 'dd/MM/yyyy' }}</span>
              </div>

              <div class="proj-card__foot">
                @if (project.id === projectContext.currentProjectId()) {
                  <a class="btn btn--sm" routerLink="/storage">Storage Canvas</a>
                  <a class="btn btn--sm btn--primary" routerLink="/overview">Abrir Início</a>
                } @else {
                  <button type="button" class="btn btn--sm btn--primary" (click)="open(project)">
                    Ativar e abrir Início
                  </button>
                }
              </div>
            </article>
          } @empty {
            <div style="grid-column: 1 / -1">
              <sid3-empty-state icon="search" title="Nenhum projeto encontrado" [compact]="true">
                <button class="btn btn--sm" type="button" (click)="query.set('')">Limpar busca</button>
              </sid3-empty-state>
            </div>
          }
        </div>
      }
    </section>

    @if (dialog(); as mode) {
      <sid3-modal [title]="mode === 'create' ? 'Novo projeto' : 'Renomear projeto'" [dismissable]="!isSubmitting()" (closed)="closeDialog()">
        <form id="project-form" class="field" [formGroup]="form" (ngSubmit)="submitDialog()">
          <label class="field__label" for="project-name">
            Nome do projeto<span class="field__req" aria-hidden="true">*</span>
          </label>
          <input
            id="project-name"
            class="input"
            formControlName="name"
            placeholder="Ex.: Produção Web, App Mobile"
            data-autofocus
            aria-describedby="project-name-error"
          />
          <sid3-field-error
            id="project-name-error"
            [control]="form.controls.name"
            [messages]="{
              required: 'Dê um nome ao projeto.',
              minlength: 'Use pelo menos 2 caracteres.',
              maxlength: 'Use no máximo 100 caracteres.'
            }"
          />
        </form>
        <footer modal-footer class="modal__footer">
          <button class="btn" type="button" [disabled]="isSubmitting()" (click)="closeDialog()">Cancelar</button>
          <button class="btn btn--primary" type="submit" form="project-form" [disabled]="isSubmitting()">
            @if (isSubmitting()) {
              <sid3-icon name="loader" [spin]="true" />
            }
            {{ mode === 'create' ? 'Criar projeto' : 'Salvar alterações' }}
          </button>
        </footer>
      </sid3-modal>
    }
  `,
  styles: [
    `
      .proj-grid {
        display: grid;
        gap: var(--space-4);
        grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      }
      .proj-card {
        background: var(--color-card);
        border: 1px solid var(--color-line);
        border-radius: var(--radius-lg);
        display: grid;
        gap: var(--space-4);
        padding: var(--space-4);
      }
      .proj-card.is-active {
        border-color: var(--color-accent);
        box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-accent) 30%, transparent);
      }
      .proj-card__head { align-items: flex-start; display: flex; gap: var(--space-2); justify-content: space-between; }
      .proj-card__stats {
        color: var(--color-muted);
        display: flex;
        flex-wrap: wrap;
        font-size: var(--text-xs);
        gap: var(--space-3);
      }
      .proj-card__stats span { align-items: center; display: inline-flex; gap: 4px; }
      .proj-card__foot { align-items: center; display: flex; gap: var(--space-2); justify-content: flex-end; }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ProjectsPageComponent {
  protected readonly projectContext = inject(ProjectContextService);
  private readonly projectsService = inject(ProjectsService);
  private readonly formBuilder = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);
  private readonly confirm = inject(ConfirmService);

  protected readonly initials = initials;
  protected readonly plural = plural;
  protected readonly isSubmitting = signal(false);
  protected readonly loadError = signal<{ message: string; details: string | null } | null>(null);
  protected readonly dialog = signal<'create' | 'rename' | null>(null);
  protected readonly query = signal('');
  private renaming: Project | null = null;
  protected readonly form = this.formBuilder.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]]
  });

  protected readonly totalBuckets = computed(() =>
    this.projectContext.projects().reduce((sum, item) => sum + item.bucketCount, 0)
  );

  protected readonly visibleProjects = computed(() =>
    this.projectContext.projects().filter((project) => matchesQuery(this.query(), project.name, project.slug))
  );

  constructor() {
    this.reload();
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  reload(): void {
    this.loadError.set(null);
    this.projectContext.refresh().subscribe({
      error: (error: unknown) => this.loadError.set({ message: toApiErrorMessage(error), details: toApiErrorDetails(error) })
    });
  }

  openCreate(): void {
    this.renaming = null;
    this.form.reset();
    this.dialog.set('create');
  }

  openRename(project: Project): void {
    this.renaming = project;
    this.form.reset({ name: project.name });
    this.dialog.set('rename');
  }

  closeDialog(): void {
    if (this.isSubmitting()) return;
    this.dialog.set(null);
  }

  submitDialog(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.dialog() === 'rename' && this.renaming) {
      this.rename(this.renaming, this.form.getRawValue().name);
    } else {
      this.createProject();
    }
  }

  createProject(): void {
    if (this.form.invalid || this.isSubmitting()) return;
    this.isSubmitting.set(true);
    this.projectsService
      .createProject({ name: this.form.getRawValue().name.trim() })
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (project) => {
          this.form.reset();
          this.dialog.set(null);
          this.projectContext.upsert(project);
          this.projectContext.select(project.id);
          this.notifications.success(`Projeto "${project.name}" criado e ativado.`);
          void this.router.navigateByUrl('/overview');
        },
        error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
      });
  }

  open(project: Project): void {
    this.projectContext.select(project.id);
    void this.router.navigateByUrl('/overview');
  }

  rename(project: Project, rawName: string): void {
    const name = rawName.trim();
    if (!name || name === project.name) {
      this.dialog.set(null);
      return;
    }
    this.isSubmitting.set(true);
    this.projectsService
      .updateProject(project.id, { name })
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: (updated) => {
          this.projectContext.upsert(updated);
          this.dialog.set(null);
          this.notifications.success('Projeto renomeado.');
        },
        error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
      });
  }

  async remove(project: Project): Promise<void> {
    const confirmed = await this.confirm.ask({
      title: `Excluir o projeto "${project.name}"?`,
      message:
        'Buckets vazios, chaves de API e pools deste projeto serão apagados. As contas do Drive continuam em Conexões.',
      confirmLabel: 'Excluir projeto'
    });
    if (!confirmed) return;
    this.projectsService.deleteProject(project.id).subscribe({
      next: () => {
        this.projectContext.remove(project.id);
        this.notifications.success(`Projeto "${project.name}" excluído.`);
      },
      error: (error: unknown) => this.notifications.error(toApiErrorMessage(error))
    });
  }
}
