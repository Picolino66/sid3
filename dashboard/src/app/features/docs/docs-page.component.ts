import { AfterViewInit, ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { catchError, filter, of, switchMap, tap } from 'rxjs';
import { SID3_API_BASE_URL } from '../../core/api/api.config';
import { NotificationService } from '../../core/notifications/notification.service';
import { ProjectContextService } from '../../core/project-context/project-context.service';
import { ApiSnippetComponent } from '../../shared/horizon/api-snippet.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { PageHeaderComponent } from '../../shared/ui/page-header.component';
import { Bucket } from '../buckets/bucket.models';
import { BucketsService } from '../buckets/buckets.service';

interface TocItem {
  id: string;
  label: string;
}

type PlaygroundEndpoint = 'list-buckets' | 'list-objects';

interface PlaygroundResponse {
  status: number;
  ok: boolean;
  latencyMs: number;
  url: string;
  body: string;
}

@Component({
  selector: 'sid3-docs-page',
  imports: [RouterLink, RouterLinkActive, PageHeaderComponent, IconComponent, ApiSnippetComponent],
  template: `
    <sid3-page-header
      title="Docs &amp; API Playground"
      description="Referência contextual da API REST SID3 com exemplos pré-preenchidos para o projeto ativo e playground seguro."
    >
      <a class="btn" routerLink="/api-keys">
        <sid3-icon name="key" size="sm" />Gerenciar Chaves de API
      </a>
    </sid3-page-header>

    <nav class="hz-subnav" aria-label="Área do desenvolvedor">
      <a class="hz-subnav__link" routerLink="/api-keys" routerLinkActive="is-active">Chaves de API</a>
      <a class="hz-subnav__link" routerLink="/docs" routerLinkActive="is-active">Docs &amp; Playground</a>
      <a class="hz-subnav__link" routerLink="/logs" routerLinkActive="is-active">Live Operations</a>
    </nav>

    <!-- Context Selector Strip -->
    <section class="card" style="padding: var(--space-4)">
      <div class="dx-context">
        <div class="stack-sm" style="gap: 4px">
          <span class="hz-inspector__eyebrow">Endpoint Base real desta instância</span>
          <div class="cluster" style="gap: var(--space-2)">
            <code class="code-inline">{{ apiBaseUrl }}</code>
            <button class="btn btn--sm btn--ghost" type="button" (click)="copyBaseUrl()">
              <sid3-icon name="copy" size="sm" />Copiar
            </button>
          </div>
        </div>

        @if (buckets().length > 0) {
          <label class="stack-sm" style="gap: 4px; min-width: 240px">
            <span class="hz-inspector__eyebrow">Bucket usado nos exemplos abaixo</span>
            <select
              class="select select--sm"
              [value]="selectedBucketId() ?? ''"
              (change)="selectedBucketId.set($any($event.target).value)"
            >
              @for (bucket of buckets(); track bucket.id) {
                <option [value]="bucket.id" [selected]="bucket.id === selectedBucketId()">
                  {{ bucket.name }} ({{ bucket.id.slice(0, 8) }}…)
                </option>
              }
            </select>
          </label>
        }
      </div>
    </section>

    <div class="docs-layout">
      <div class="docs-main">
        <!-- Safe Interactive API Playground -->
        <section id="playground" class="card card__body doc-section">
          <header>
            <div class="cluster" style="justify-content: space-between">
              <div class="cluster" style="gap: var(--space-2)">
                <sid3-icon name="terminal" size="md" />
                <h2>Playground ao vivo (somente leitura)</h2>
              </div>
              <span class="chip chip--ok">Seguro · Memória volátil</span>
            </div>
            <p>
              Execute chamadas reais contra o backend usando sua chave <code class="code-inline">X-SID3-API-Key</code>.
              A chave informada fica <strong>apenas em memória nesta aba</strong> e é apagada automaticamente ao sair da página.
            </p>
          </header>

          <div class="pg-controls">
            <div class="field" style="flex: 1 1 260px">
              <label class="field__label" for="pg-api-key">X-SID3-API-Key</label>
              <div class="input-group">
                <input
                  id="pg-api-key"
                  class="input input--sm mono"
                  type="password"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="Cole uma chave ativa para testar..."
                  [value]="playgroundKey()"
                  (input)="playgroundKey.set($any($event.target).value)"
                />
                @if (playgroundKey()) {
                  <button class="btn btn--sm" type="button" (click)="playgroundKey.set('')" title="Apagar chave da memória">
                    <sid3-icon name="x" size="sm" />
                  </button>
                }
              </div>
            </div>

            <div class="field" style="flex: 0 1 260px">
              <label class="field__label" for="pg-endpoint">Operação segura</label>
              <select
                id="pg-endpoint"
                class="select select--sm"
                [value]="playgroundEndpoint()"
                (change)="playgroundEndpoint.set($any($event.target).value)"
              >
                <option value="list-buckets">GET /buckets</option>
                <option value="list-objects" [disabled]="!selectedBucketId()">GET /buckets/:id/objects?delimiter=/</option>
              </select>
            </div>

            <button
              class="btn btn--primary btn--sm"
              type="button"
              style="align-self: flex-end"
              [disabled]="!playgroundKey().trim() || isRunningPlayground()"
              (click)="runPlayground()"
            >
              <sid3-icon [name]="isRunningPlayground() ? 'loader' : 'play'" [spin]="isRunningPlayground()" size="sm" />
              {{ isRunningPlayground() ? 'Executando...' : 'Executar requisição' }}
            </button>
          </div>

          @if (playgroundResult(); as res) {
            <div class="pg-result">
              <div class="pg-result__head">
                <div class="cluster" style="gap: var(--space-2)">
                  <span class="chip" [class.chip--ok]="res.ok" [class.chip--danger]="!res.ok">HTTP {{ res.status }}</span>
                  <span class="mono text-xs muted">{{ res.latencyMs }} ms</span>
                </div>
                <span class="mono text-xs muted truncate">{{ res.url }}</span>
              </div>
              <pre class="code-block"><code>{{ res.body }}</code></pre>
            </div>
          }
        </section>

        <!-- Autenticação -->
        <section id="autenticacao" class="card card__body doc-section">
          <header>
            <h2>Autenticação programática</h2>
            <p>
              Operações de objetos em buckets utilizam exclusivamente o header <code class="code-inline">X-SID3-API-Key</code>.
              Nunca incorpore a chave de API em frontends públicos; para entregas diretas ao usuário final, gere uma URL assinada via backend.
            </p>
          </header>
          <pre class="code-block"><code>X-SID3-API-Key: SUA_CHAVE_DE_API</code></pre>
        </section>

        <!-- Listar buckets -->
        <section id="listar-buckets" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method">GET</span>
              <code class="endpoint-path">/buckets</code>
            </div>
            <h2>Listar buckets</h2>
            <p>Retorna os buckets do projeto vinculado à chave de API.</p>
          </header>
          <sid3-api-snippet action="list-buckets" />
        </section>

        <!-- Upload -->
        <section id="upload" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method post">POST</span>
              <code class="endpoint-path">/buckets/{{ selectedBucketId() ?? 'BUCKET_ID' }}/objects</code>
            </div>
            <h2>Enviar objeto (multipart/form-data)</h2>
            <p>
              Envia um arquivo definindo sua chave lógica <code class="code-inline">key</code>. Quando o bucket aponta para um Storage Pool,
              o SID3 aplica automaticamente a estratégia configurada (<code class="code-inline">ROUND_ROBIN</code>,
              <code class="code-inline">FILL_FIRST</code> ou <code class="code-inline">WEIGHTED</code>).
            </p>
          </header>
          <sid3-api-snippet action="upload" [bucketId]="selectedBucketId()" />
          <p class="response-label">Resposta — <code>201 Created</code></p>
          <pre class="code-block"><code>&#123;
  "id": "uuid-do-objeto",
  "bucketId": "{{ selectedBucketId() ?? 'uuid-do-bucket' }}",
  "key": "avatares/foto.png",
  "fileName": "foto.png",
  "contentType": "image/png",
  "sizeBytes": 204800,
  "status": "AVAILABLE",
  "createdAt": "2026-12-11T10:30:00Z"
&#125;</code></pre>
        </section>

        <!-- Listar objetos -->
        <section id="listar-arquivos" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method">GET</span>
              <code class="endpoint-path">/buckets/{{ selectedBucketId() ?? 'BUCKET_ID' }}/objects</code>
            </div>
            <h2>Listar objetos &amp; pastas virtuais</h2>
            <p>
              Use <code class="code-inline">?delimiter=/</code> e <code class="code-inline">?prefix=pasta/</code>
              para navegar hierarquicamente, ou <code class="code-inline">cursor</code> e <code class="code-inline">limit</code> para paginação.
            </p>
          </header>
          <sid3-api-snippet action="list-objects" [bucketId]="selectedBucketId()" />
        </section>

        <!-- Download -->
        <section id="download" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method">GET</span>
              <code class="endpoint-path">/buckets/{{ selectedBucketId() ?? 'BUCKET_ID' }}/objects/OBJECT_ID/download</code>
            </div>
            <h2>Download binário</h2>
            <p>Faz streaming direto dos bytes com os headers <code class="code-inline">Content-Type</code> e <code class="code-inline">Content-Disposition</code>.</p>
          </header>
          <sid3-api-snippet action="download" [bucketId]="selectedBucketId()" />
        </section>

        <!-- Sign download -->
        <section id="sign-download" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method post">POST</span>
              <code class="endpoint-path">/buckets/{{ selectedBucketId() ?? 'BUCKET_ID' }}/objects/OBJECT_ID/sign-download?expiresIn=900</code>
            </div>
            <h2>Gerar URL assinada temporária</h2>
            <p>
              Emite uma URL pré-assinada HMAC com validade configurável (<code class="code-inline">expiresIn</code> entre 60s e 86400s),
              ideal para entregar downloads diretos ao navegador sem expor a <code class="code-inline">X-SID3-API-Key</code>.
            </p>
          </header>
          <sid3-api-snippet action="sign-download" [bucketId]="selectedBucketId()" />
        </section>

        <!-- Excluir -->
        <section id="delete" class="card card__body doc-section">
          <header>
            <div class="endpoint-line">
              <span class="method delete">DELETE</span>
              <code class="endpoint-path">/buckets/{{ selectedBucketId() ?? 'BUCKET_ID' }}/objects/OBJECT_ID</code>
            </div>
            <h2>Excluir objeto</h2>
            <p>Remove o objeto do Google Drive e marca a exclusão no índice do bucket. Retorna <code class="code-inline">204 No Content</code>.</p>
          </header>
          <sid3-api-snippet action="delete" [bucketId]="selectedBucketId()" />
        </section>

        <!-- Códigos de erro -->
        <section id="erros" class="card card__body doc-section">
          <header>
            <h2>Códigos de erro</h2>
            <p>As falhas retornam JSON estruturado com código HTTP e detalhes.</p>
          </header>
          <div class="error-table">
            <div class="error-row error-head">
              <span>Código</span>
              <span>Significado</span>
            </div>
            <div class="error-row"><span><code>401</code></span><span>Chave de API ausente, inválida ou revogada.</span></div>
            <div class="error-row"><span><code>403</code></span><span>Chave sem permissão para o projeto do bucket informado.</span></div>
            <div class="error-row"><span><code>404</code></span><span>Bucket ou objeto não encontrado.</span></div>
            <div class="error-row"><span><code>409</code></span><span>Conflito de chave lógica (<code class="code-inline">key</code>) já existente.</span></div>
            <div class="error-row"><span><code>413</code></span><span>Arquivo excede o limite de upload configurado (Problem Details RFC 9457).</span></div>
            <div class="error-row"><span><code>502</code></span><span>Erro na conta Google Drive de destino. Verifique o diagnóstico em Live Operations.</span></div>
          </div>
        </section>
      </div>

      <aside class="docs-toc">
        <p class="toc-title">Nesta página</p>
        <nav>
          @for (item of tocItems; track item.id) {
            <a
              [attr.href]="'#' + item.id"
              [class.active]="activeSection() === item.id"
              [attr.aria-current]="activeSection() === item.id ? 'true' : null"
              (click)="$event.preventDefault(); scrollTo(item.id)"
            >
              {{ item.label }}
            </a>
          }
        </nav>
      </aside>
    </div>
  `,
  styles: [
    `
      .dx-context { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-5); justify-content: space-between; }
      .docs-layout { align-items: start; display: grid; gap: var(--space-8); grid-template-columns: minmax(0, 1fr) 210px; }
      .docs-main { display: flex; flex-direction: column; gap: var(--space-5); min-width: 0; }
      .doc-section { display: grid; gap: var(--space-4); scroll-margin-top: calc(var(--topbar-h) + var(--space-4)); }
      .doc-section header { display: grid; gap: var(--space-2); }
      .doc-section h2 { font-size: var(--text-lg); }
      .doc-section p { color: var(--color-ink-2); max-width: 760px; }

      .pg-controls { display: flex; flex-wrap: wrap; gap: var(--space-3); }
      .pg-result { display: grid; gap: var(--space-2); }
      .pg-result__head { align-items: center; display: flex; gap: var(--space-3); justify-content: space-between; }

      .docs-toc { position: sticky; top: calc(var(--topbar-h) + var(--space-4)); }
      .docs-toc nav { display: flex; flex-direction: column; gap: 2px; }
      .toc-title { color: var(--color-muted); font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; margin: 0 0 var(--space-2); }
      .docs-toc a {
        border-left: 2px solid transparent;
        border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
        color: var(--color-muted);
        display: block;
        font-size: var(--text-sm);
        padding: 5px var(--space-3);
        text-decoration: none;
      }
      .docs-toc a:hover { background: var(--color-soft); color: var(--color-ink); }
      .docs-toc a.active {
        background: color-mix(in srgb, var(--color-accent) 10%, transparent);
        border-left-color: var(--color-accent);
        color: var(--color-accent-text);
        font-weight: var(--weight-medium);
      }

      .endpoint-line { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
      .method {
        background: color-mix(in srgb, var(--color-info) 12%, transparent);
        border-radius: var(--radius-sm);
        color: var(--color-info);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        font-weight: var(--weight-semibold);
        padding: 3px 8px;
      }
      .method.post { background: color-mix(in srgb, var(--color-success) 12%, transparent); color: var(--color-success); }
      .method.delete { background: color-mix(in srgb, var(--color-danger) 12%, transparent); color: var(--color-danger); }
      .endpoint-path { background: var(--color-soft); border-radius: var(--radius-sm); color: var(--color-ink); font-size: var(--text-sm); overflow-wrap: anywhere; padding: 3px 8px; }
      .response-label { color: var(--color-muted); font-size: var(--text-sm); margin: 0; }
      .error-table { border: 1px solid var(--color-line); border-radius: var(--radius-md); overflow: hidden; }
      .error-row { display: grid; grid-template-columns: 76px minmax(0, 1fr); }
      .error-row span { border-top: 1px solid var(--color-line); color: var(--color-ink-2); font-size: var(--text-sm); padding: var(--space-3) var(--space-4); }
      .error-head span { background: var(--color-soft); border-top: 0; color: var(--color-muted); font-size: var(--text-xs); font-weight: var(--weight-medium); }

      @media (max-width: 1100px) {
        .docs-layout { grid-template-columns: minmax(0, 1fr); }
        .docs-toc { display: none; }
      }
    `
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DocsPageComponent implements AfterViewInit, OnDestroy {
  protected readonly apiBaseUrl = inject(SID3_API_BASE_URL);
  private readonly projectContext = inject(ProjectContextService);
  private readonly bucketsService = inject(BucketsService);
  private readonly notifications = inject(NotificationService);

  protected readonly buckets = signal<Bucket[]>([]);
  protected readonly selectedBucketId = signal<string | null>(null);
  protected readonly playgroundKey = signal('');
  protected readonly playgroundEndpoint = signal<PlaygroundEndpoint>('list-buckets');
  protected readonly isRunningPlayground = signal(false);
  protected readonly playgroundResult = signal<PlaygroundResponse | null>(null);

  protected readonly activeSection = signal<string>('playground');
  protected readonly tocItems: TocItem[] = [
    { id: 'playground', label: 'API Playground' },
    { id: 'autenticacao', label: 'Autenticação' },
    { id: 'listar-buckets', label: 'Listar buckets' },
    { id: 'upload', label: 'Enviar objeto' },
    { id: 'listar-arquivos', label: 'Listar objetos' },
    { id: 'download', label: 'Download binário' },
    { id: 'sign-download', label: 'URL assinada' },
    { id: 'delete', label: 'Excluir objeto' },
    { id: 'erros', label: 'Códigos de erro' }
  ];

  private observer!: IntersectionObserver;

  constructor() {
    toObservable(this.projectContext.currentProjectId)
      .pipe(
        filter((projectId): projectId is string => Boolean(projectId)),
        switchMap((projectId) => this.bucketsService.listBuckets(projectId).pipe(catchError(() => of([] as Bucket[])))),
        tap((buckets) => {
          this.buckets.set(buckets);
          const current = this.selectedBucketId();
          if (!current || !buckets.some((b) => b.id === current)) {
            this.selectedBucketId.set(buckets[0]?.id ?? null);
          }
        }),
        takeUntilDestroyed()
      )
      .subscribe();
  }

  ngAfterViewInit(): void {
    this.observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (visible) this.activeSection.set(visible.target.id);
      },
      { rootMargin: '-10% 0px -75% 0px' }
    );
    document.querySelectorAll('section[id]').forEach((s) => this.observer.observe(s));
  }

  ngOnDestroy(): void {
    this.playgroundKey.set('');
    this.observer?.disconnect();
  }

  protected copyBaseUrl(): void {
    void navigator.clipboard.writeText(this.apiBaseUrl).then(() => this.notifications.success('Endpoint base copiado.', 2000));
  }

  protected async runPlayground(): Promise<void> {
    const key = this.playgroundKey().trim();
    if (!key || this.isRunningPlayground()) return;

    const bucketId = this.selectedBucketId();
    const url =
      this.playgroundEndpoint() === 'list-objects' && bucketId
        ? `${this.apiBaseUrl}/buckets/${bucketId}/objects?delimiter=/&limit=10`
        : `${this.apiBaseUrl}/buckets`;

    this.isRunningPlayground.set(true);
    const started = performance.now();
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'X-SID3-API-Key': key }
      });
      const latencyMs = Math.round(performance.now() - started);
      const rawText = await response.text();
      let formatted = rawText;
      try {
        formatted = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        /* mantém texto bruto */
      }
      this.playgroundResult.set({
        status: response.status,
        ok: response.ok,
        latencyMs,
        url,
        body: formatted
      });
    } catch (err: unknown) {
      const latencyMs = Math.round(performance.now() - started);
      this.playgroundResult.set({
        status: 0,
        ok: false,
        latencyMs,
        url,
        body: err instanceof Error ? err.message : 'Erro de rede ao executar requisição.'
      });
    } finally {
      this.isRunningPlayground.set(false);
    }
  }

  protected scrollTo(id: string): void {
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    this.activeSection.set(id);
  }
}
