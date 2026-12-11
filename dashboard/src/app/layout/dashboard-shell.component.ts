import { ChangeDetectionStrategy, Component, computed, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from '../core/auth/auth.service';
import { UniversalCommandService } from '../core/command/universal-command.service';
import { NotificationService, NotificationType } from '../core/notifications/notification.service';
import { ProjectContextService } from '../core/project-context/project-context.service';
import { ThemeMode, ThemeService } from '../core/theme/theme.service';
import { TransferCenterService } from '../core/transfers/transfer-center.service';
import { WorkspaceDensity, WorkspacePreferencesService } from '../core/workspace/workspace-preferences.service';
import { TransferCenterComponent } from '../shared/horizon/transfer-center.component';
import { UniversalCommandComponent } from '../shared/horizon/universal-command.component';
import { ConfirmHostComponent } from '../shared/ui/confirm-host.component';
import { initials } from '../shared/ui/format';
import { IconComponent } from '../shared/ui/icon.component';
import { MenuComponent } from '../shared/ui/menu.component';

interface NavItem {
  path: string;
  label: string;
  icon: string;
  aliases?: string[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV: NavGroup[] = [
  {
    label: 'Operação',
    items: [
      { path: '/overview', label: 'Centro Operacional', icon: 'home' },
      { path: '/files', label: 'Arquivos & Objetos', icon: 'folder' },
      { path: '/drive', label: 'Drive & Links', icon: 'drive', aliases: ['/share-links'] },
      { path: '/storage', label: 'Topologia & Storage', icon: 'topology', aliases: ['/stats', '/buckets', '/storage-pools'] }
    ]
  },
  {
    label: 'Engenharia & API',
    items: [
      { path: '/api-keys', label: 'Chaves & Integração', icon: 'key' },
      { path: '/docs', label: 'Docs & Playground', icon: 'terminal' },
      { path: '/logs', label: 'Live Operations', icon: 'activity' }
    ]
  },
  {
    label: 'Infraestrutura',
    items: [
      { path: '/connections', label: 'Contas Google Drive', icon: 'plug' },
      { path: '/projects', label: 'Projetos', icon: 'layers' }
    ]
  }
];

const UNSCOPED_PATHS = ['/projects', '/connections'];

const TOAST_ICONS: Record<NotificationType, string> = {
  success: 'ok',
  error: 'alert',
  warning: 'alert',
  info: 'info'
};

@Component({
  selector: 'sid3-dashboard-shell',
  imports: [
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    IconComponent,
    MenuComponent,
    ConfirmHostComponent,
    UniversalCommandComponent,
    TransferCenterComponent
  ],
  template: `
    <div
      class="shell"
      [class.shell--drawer-open]="drawerOpen()"
      [class.shell--rail-collapsed]="prefs.railCollapsed()"
    >
      <aside class="sidebar" id="sid3-sidebar" aria-label="Navegação principal" (keydown.escape)="drawerOpen.set(false)">
        <div class="brand__head">
          <a class="brand" routerLink="/overview">
            <span class="brand__mark" aria-hidden="true">S3</span>
            <span class="brand__text">
              <span class="brand__name">SID3</span>
              <span class="brand__tag">Horizon</span>
            </span>
          </a>
          <button
            class="btn btn--ghost btn--icon btn--sm rail-collapse-btn"
            type="button"
            [attr.aria-label]="prefs.railCollapsed() ? 'Expandir barra lateral' : 'Recolher barra lateral'"
            [attr.data-tooltip]="prefs.railCollapsed() ? 'Expandir ([)' : 'Recolher ([)'"
            (click)="prefs.toggleRail()"
          >
            <sid3-icon name="sidebar" size="sm" />
          </button>
        </div>

        @if (projectContext.projects().length > 0) {
          <sid3-menu
            class="project-menu"
            [label]="'Trocar de projeto (atual: ' + (projectContext.currentProject()?.name ?? '') + ')'"
            [icon]="null"
            [tooltip]="false"
            triggerClass="project-switch"
            align="start"
            [matchWidth]="!prefs.railCollapsed()"
          >
            <span menu-trigger class="project-switch__avatar">{{ initials(projectContext.currentProject()?.name) }}</span>
            <span menu-trigger class="project-switch__text">
              <strong>{{ projectContext.currentProject()?.name }}</strong>
              <small class="mono">{{ projectContext.currentProject()?.slug }}</small>
            </span>
            <sid3-icon menu-trigger class="muted project-switch__chev" name="updown" />

            <span class="menu-label">Workspaces ({{ projectContext.projects().length }})</span>
            @for (project of projectContext.projects(); track project.id) {
              <button
                type="button"
                role="menuitemradio"
                class="menu-item"
                [class.menu-item--active]="project.id === projectContext.currentProjectId()"
                [attr.aria-checked]="project.id === projectContext.currentProjectId()"
                (click)="projectContext.select(project.id)"
              >
                <span class="project-switch__avatar">{{ initials(project.name) }}</span>
                <span class="truncate" style="flex: 1">{{ project.name }}</span>
                @if (project.id === projectContext.currentProjectId()) {
                  <sid3-icon name="check" />
                }
              </button>
            }
            <hr class="menu-sep" />
            <a class="menu-item" role="menuitem" routerLink="/projects"><sid3-icon name="layers" />Gerenciar projetos</a>
          </sid3-menu>
        } @else if (projectContext.loadError()) {
          <button class="project-switch" type="button" [disabled]="projectContext.isLoading()" (click)="projectContext.retry()">
            <span class="project-switch__avatar"><sid3-icon name="refresh" size="sm" [spin]="projectContext.isLoading()" /></span>
            <span class="project-switch__text"><strong>Projetos indisponíveis</strong><small>Tentar novamente</small></span>
          </button>
        } @else if (projectContext.loaded()) {
          <a class="project-switch" routerLink="/projects">
            <span class="project-switch__avatar"><sid3-icon name="plus" size="sm" /></span>
            <span class="project-switch__text"><strong>Criar projeto</strong><small>Comece por aqui</small></span>
          </a>
        } @else {
          <div class="project-switch" aria-hidden="true">
            <span class="skeleton" style="width: 28px; height: 28px"></span>
            <span class="skeleton" style="flex: 1; height: 12px"></span>
          </div>
        }

        <nav class="nav">
          @for (group of nav; track group.label) {
            <span class="nav__label">{{ group.label }}</span>
            @for (item of group.items; track item.path) {
              <a
                class="nav__link"
                [routerLink]="item.path"
                routerLinkActive="is-active"
                [class.is-active]="isItemActive(item)"
                [attr.title]="prefs.railCollapsed() ? item.label : null"
                ariaCurrentWhenActive="page"
              >
                <sid3-icon [name]="item.icon" />
                <span>{{ item.label }}</span>
              </a>
            }
          }
        </nav>

        <div class="sidebar__foot">
          <sid3-menu label="Conta" [icon]="null" [tooltip]="false" triggerClass="user-chip" align="start" [matchWidth]="!prefs.railCollapsed()">
            <span menu-trigger class="avatar">{{ initials(authService.currentUser()?.name ?? authService.currentUser()?.email) }}</span>
            <span menu-trigger class="user-chip__text">
              <strong>{{ authService.currentUser()?.name ?? 'Minha conta' }}</strong>
              <small>{{ authService.currentUser()?.email }}</small>
            </span>
            <sid3-icon menu-trigger class="muted user-chip__chev" name="updown" />
            <span class="menu-label">Conta conectada</span>
            <a class="menu-item" role="menuitem" routerLink="/connections"><sid3-icon name="plug" />Contas Google Drive</a>
            <a class="menu-item" role="menuitem" routerLink="/projects"><sid3-icon name="layers" />Projetos</a>
            <hr class="menu-sep" />
            <button type="button" role="menuitem" class="menu-item menu-item--danger" (click)="logout()"><sid3-icon name="logout" />Sair</button>
          </sid3-menu>
        </div>
      </aside>

      <div class="drawer-backdrop" (click)="drawerOpen.set(false)"></div>

      <div class="main">
        <header class="topbar">
          <div class="topbar__left">
            <button
              class="btn btn--ghost btn--icon topbar__menu"
              type="button"
              aria-label="Abrir menu"
              aria-controls="sid3-sidebar"
              [attr.aria-expanded]="drawerOpen()"
              (click)="drawerOpen.set(true)"
            >
              <sid3-icon name="menu" size="lg" />
            </button>
            <nav class="crumbs" aria-label="Você está em">
              @if (scoped() && projectContext.currentProject(); as project) {
                <a class="crumbs__item" routerLink="/overview">{{ project.name }}</a>
                <sid3-icon class="crumbs__sep" name="chev" size="sm" />
              }
              <span class="crumbs__item" aria-current="page">{{ pageTitle() }}</span>
            </nav>
          </div>

          <button
            type="button"
            class="cmd-trigger"
            aria-label="Abrir central universal de comandos e busca (Ctrl+K)"
            (click)="command.open()"
          >
            <sid3-icon name="search" size="sm" />
            <span class="cmd-trigger__text">Buscar arquivos, buckets, drives ou comando...</span>
            <span class="kbd">{{ shortcutHint }}</span>
          </button>

          <div class="topbar__right">
            @if (transfers.items().length > 0) {
              <button
                class="btn btn--sm"
                [class.btn--primary]="transfers.activeCount() > 0"
                type="button"
                aria-label="Abrir central de transferências"
                (click)="transfers.toggleDrawer()"
              >
                <sid3-icon [name]="transfers.activeCount() > 0 ? 'loader' : 'upload'" [spin]="transfers.activeCount() > 0" size="sm" />
                @if (transfers.activeCount() > 0) {
                  <span class="tabular">{{ transfers.activeCount() }} · {{ transfers.aggregatePercent() ?? '...' }}%</span>
                } @else {
                  <span>{{ transfers.items().length }}</span>
                }
              </button>
            }

            @if (projectContext.currentProjectId()) {
              <a class="btn btn--sm btn--primary hide-xs" routerLink="/files">
                <sid3-icon name="upload" size="sm" />Enviar
              </a>
            }

            <sid3-menu
              label="Aparência e densidade"
              icon="sliders"
              [tooltip]="false"
              triggerClass="btn btn--ghost btn--icon btn--sm"
              align="end"
            >
              <span class="menu-label">Tema</span>
              @for (option of themeOptions; track option.value) {
                <button
                  type="button"
                  role="menuitemradio"
                  class="menu-item"
                  [class.menu-item--active]="theme.mode() === option.value"
                  [attr.aria-checked]="theme.mode() === option.value"
                  (click)="theme.set(option.value)"
                >
                  <sid3-icon [name]="option.icon" />{{ option.label }}
                  @if (theme.mode() === option.value) {
                    <sid3-icon name="check" style="margin-left: auto" />
                  }
                </button>
              }
              <hr class="menu-sep" />
              <span class="menu-label">Densidade do painel</span>
              @for (option of densityOptions; track option.value) {
                <button
                  type="button"
                  role="menuitemradio"
                  class="menu-item"
                  [class.menu-item--active]="prefs.density() === option.value"
                  [attr.aria-checked]="prefs.density() === option.value"
                  (click)="prefs.setDensity(option.value)"
                >
                  <sid3-icon name="rows" />{{ option.label }}
                  @if (prefs.density() === option.value) {
                    <sid3-icon name="check" style="margin-left: auto" />
                  }
                </button>
              }
            </sid3-menu>
          </div>
        </header>

        <main class="content" id="conteudo">
          <router-outlet />
        </main>
      </div>
    </div>

    <div class="toasts" aria-live="polite">
      @for (toast of notificationService.notifications(); track toast.id) {
        <div [class]="'toast toast--' + toast.type" [attr.role]="toast.type === 'error' ? 'alert' : 'status'">
          <sid3-icon class="toast__icon" [name]="toastIcon(toast.type)" />
          <span class="toast__message">{{ toast.message }}</span>
          <button class="btn btn--ghost btn--icon btn--sm" type="button" (click)="notificationService.dismiss(toast.id)" aria-label="Fechar notificação">
            <sid3-icon name="x" />
          </button>
        </div>
      }
    </div>

    <sid3-confirm-host />
    <sid3-universal-command />
    <sid3-transfer-center />
  `,
  styles: [
    `
      .project-menu { display: block; width: 100%; }
      :host ::ng-deep .project-menu > button,
      :host ::ng-deep .sidebar__foot sid3-menu,
      :host ::ng-deep .sidebar__foot sid3-menu > button { width: 100%; }
      @media (max-width: 1023px) { .rail-collapse-btn { display: none; } }
      @media (max-width: 480px) { .hide-xs { display: none; } }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardShellComponent {
  protected readonly authService = inject(AuthService);
  protected readonly notificationService = inject(NotificationService);
  protected readonly projectContext = inject(ProjectContextService);
  protected readonly theme = inject(ThemeService);
  protected readonly prefs = inject(WorkspacePreferencesService);
  protected readonly command = inject(UniversalCommandService);
  protected readonly transfers = inject(TransferCenterService);
  private readonly router = inject(Router);

  protected readonly nav = NAV;
  protected readonly initials = initials;
  protected readonly drawerOpen = signal(false);
  protected readonly pageTitle = signal('');
  protected readonly currentUrl = signal(this.router.url);
  protected readonly scoped = computed(() => !UNSCOPED_PATHS.some((path) => this.currentUrl().startsWith(path)));
  protected readonly shortcutHint =
    typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K';

  protected readonly themeOptions: { value: ThemeMode; label: string; icon: string }[] = [
    { value: 'system', label: 'Sistema', icon: 'monitor' },
    { value: 'light', label: 'Mineral Daylight (Claro)', icon: 'sun' },
    { value: 'dark', label: 'Obsidian Telemetry (Escuro)', icon: 'moon' }
  ];

  protected readonly densityOptions: { value: WorkspaceDensity; label: string }[] = [
    { value: 'compact', label: 'Compacta' },
    { value: 'default', label: 'Padrão' },
    { value: 'comfortable', label: 'Confortável' }
  ];

  constructor() {
    this.projectContext.ensureLoaded();
    this.syncRoute();
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => {
        this.syncRoute();
        this.drawerOpen.set(false);
      });
  }

  @HostListener('window:keydown', ['$event'])
  onGlobalKeydown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'k') {
      event.preventDefault();
      this.command.toggle();
      return;
    }

    const target = event.target as HTMLElement | null;
    const isTyping =
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

    if (!isTyping && event.key === '[' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      this.prefs.toggleRail();
    } else if (!isTyping && event.key === '/' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      this.command.open();
    }
  }

  protected isItemActive(item: NavItem): boolean {
    const url = this.currentUrl().split('?')[0] ?? '';
    return url === item.path || Boolean(item.aliases?.some((alias) => url.startsWith(alias)));
  }

  protected toastIcon(type: NotificationType): string {
    return TOAST_ICONS[type];
  }

  logout(): void {
    this.authService.logout();
    this.projectContext.clear();
    void this.router.navigateByUrl('/login');
  }

  private syncRoute(): void {
    this.currentUrl.set(this.router.url);
    let snapshot: ActivatedRouteSnapshot | null = this.router.routerState.snapshot.root;
    let title = '';
    while (snapshot) {
      if (snapshot.title) title = snapshot.title;
      snapshot = snapshot.firstChild;
    }
    this.pageTitle.set(title);
  }
}
