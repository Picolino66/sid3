# SID3 Horizon Design System (v2 — Project Horizon 2027)

Status: **Implementado e Validado em Produção Local (Dezembro/2026)**  
Referência Arquitetural: [horizon-2027-architecture.md](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/docs/ux/horizon-2027-architecture.md)

---

## 1. Linguagem Visual & Filosofia

O **SID3 Horizon Design System** substitui o estilo utilitário anterior (Fase 3/4) por uma estética editorial de alta precisão voltada a estúdios de infraestrutura:

- **Calma operacional & contraste intencional**: Neutros minerais formam 90% da tela; o **Jade Mineral** (`#0e5a4f` no claro · `#34d3b3` no escuro) atua estritamente como sinal de ação primária, seleção e rota ativa.
- **Temas com personalidade própria (não inversão simples)**:
  - **Mineral Daylight (Claro)**: Canvas em pedra-creme quente (`#f4f3ef`), superfícies limpas (`#fcfcfa`), cartões-âncora em grafite mineral escuro (`#161b1a`) e hairline borders precisas.
  - **Obsidian Telemetry (Escuro)**: Carbono profundo (`#0a0d0d`) com elevação progressiva por luminância (`#131818` → `#1a2120`) e acento luminoso `#34d3b3` sem saturação excessiva.
- **Densidade Multi-Contexto persistente**: `data-density="compact" | "default" | "comfortable"` persistido via `WorkspacePreferencesService`, ajustando paddings de tabela, ribbon e cartões conforme o perfil de uso.
- **Zero Cores Literais Fora de `tokens.css`**: Regra estrita auditada em CI/checagem estática (`0` literais `#hex` ou `rgb()` em `.ts`/`.css`/`.html` fora de `dashboard/src/styles/tokens.css`).

---

## 2. Tokens Fundamentais (`dashboard/src/styles/tokens.css`)

| Categoria | Tokens Principais | Mineral Daylight (Claro) | Obsidian Telemetry (Escuro) |
|---|---|---|---|
| **Superfícies** | `--color-page`, `card`, `soft`, `side` | `#f4f3ef`, `#fcfcfa`, `#eae8e1`, `#efeee8` | `#0a0d0d`, `#131818`, `#1a2120`, `#0f1313` |
| **Foco Editorial** | `--color-surface-contrast`, `--color-on-surface-contrast` | `#161b1a` / `#f4f3ef` | `#1c2423` / `#eef2f1` |
| **Tipografia** | `--font-display`, `--font-sans`, `--font-mono` | Plus Jakarta Sans, Inter, JetBrains Mono | Plus Jakarta Sans, Inter, JetBrains Mono |
| **Texto** | `--color-ink`, `ink-2`, `muted` | `#161b1a`, `#3b4341`, `#656e6b` | `#edf1f0`, `#bec7c4`, `#8c9693` |
| **Acento** | `--color-accent`, `accent-hover`, `on-accent`, `accent-text` | `#0e5a4f`, `#09443b`, `#ffffff`, `#0a4c42` | `#34d3b3`, `#2bb89b`, `#041e19`, `#4ce3c4` |
| **Semântica** | `--color-success`, `warn`, `danger`, `info` | `#16733d`, `#9a5b00`, `#c03a2b`, `#1f62c7` | `#4ade80`, `#f5b84a`, `#f87171`, `#6aa8ff` |
| **Densidade** | `--density-pad-y`, `--density-pad-x`, `--density-row-h` | `14px / 18px / 48px` (`default`) | `10px / 12px / 38px` (`compact`) |
| **Inspector & Rail** | `--inspector-w`, `--sidebar-w`, `--sidebar-collapsed-w` | `380px`, `236px`, `68px` | Responsivo (`<= 1140px` vira bottom drawer) |

---

## 3. Catálogo de Componentes de Domínio Horizon (`dashboard/src/app/shared/horizon/`)

Além dos primitivos acessíveis em `shared/ui/` (`PageHeader`, `EmptyState`, `ErrorState`, `Skeleton`, `Modal`, `ConfirmService`, `Menu`, `FieldError`, `Icon`), o Horizon 2027 introduz 6 componentes especializados orientados ao domínio de storage:

| Componente | Seletor | Responsabilidade & Inovação |
|---|---|---|
| **Resource Inspector** | `<sid3-resource-inspector>` | Painel contextual lateral acoplado (`.hz-split--with-inspector`) em telas largas e gaveta inferior em mobile, com fechamento por `Esc`. |
| **Storage Capacity Meter** | `<sid3-storage-capacity-meter>` | Medidor multi-segmento com barra sólida para bytes SID3 e **textura hachurada diagonal** (`repeating-linear-gradient`) para espaço ocupado por outros arquivos do Google Drive. |
| **Routing Strategy Visualizer** | `<sid3-routing-strategy-visualizer>` | Traduz `ROUND_ROBIN`, `FILL_FIRST` e `WEIGHTED` em barras de distribuição real + destaque do `Próximo alvo` calculado pelo backend. |
| **Universal Command** | `<sid3-universal-command>` | Paleta determinística `Ctrl+K` / `Cmd+K` / `/` integrando ações rápidas de workspace e busca server-side `GET /api/v1/search`. |
| **Transfer Center** | `<sid3-transfer-center>` | Gaveta global persistente da sessão exibindo fila de uploads com progresso real de `HttpEventType.UploadProgress`, cancelamento, retry e estado indeterminado honesto em downloads. |
| **API Snippet** | `<sid3-api-snippet>` | Gerador multi-linguagem (`cURL`, `TypeScript`, `Python`, `C#`) pré-populado com `SID3_API_BASE_URL` real e identificadores do contexto ativo. |

---

## 4. Camada de Estilos & Arquitetura CSS

```text
dashboard/src/styles/
├── tokens.css      # Fonte única de verdade para cores, tipografia, densidade e temas
├── base.css        # Reset acessível, tipografia tabular/mono e preferências de movimento
├── components.css  # Primitivos reutilizáveis (.btn, .card, .table, .chip, .callout, .modal)
├── layout.css      # App shell, Intent Rail, Topbar, gaveta responsiva e portal público
└── horizon.css     # Storage Canvas (.hz-canvas-*), .hz-ribbon, .hz-inspector, .hz-meter, .hz-auth-shell
```

### Regras Invariantes de Desenvolvimento Frontend
1. Componentes **100% Standalone** com `ChangeDetectionStrategy.OnPush` e estado reativo via `signal()`/`computed()`.
2. Nenhuma cor literal (`#hex`, `rgb`, `rgba`) fora de [`tokens.css`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/dashboard/src/styles/tokens.css).
3. Ações destrutivas sempre confirmadas via `ConfirmService.ask(...)` nomeando explicitamente o impacto e os recursos dependentes.
4. Ícones servidos pelo sprite SVG inline em [`dashboard/src/index.html`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/dashboard/src/index.html).
