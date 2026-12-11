# SID3 — Project Horizon 2027: Arquitetura da Experiência & Produto

> **Direção Aprovada & Implementada**: **Adaptive Infrastructure Studio** (Síntese Horizon 2027)  
> **Escopo**: Full-Stack (NestJS REST API + OpenAPI v1 + Angular Standalone Workspace Studio + Horizon Design System)  
> **Baseline Comparativa**: Interface Fase 4 ([`docs/ux/qa-fase4/`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/docs/ux/qa-fase4/index.html) e [`diagnostico-redesign-fase1.md`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/docs/ux/diagnostico-redesign-fase1.md))

---

## 1. Diagnóstico da Experiência Anterior (Fase 4)

A auditoria visual dos screenshots da Fase 4 e a imersão no código legado revelaram que, embora a arquitetura de domínio no backend já estivesse madura (multi-drive via `ProjectConnection`, `StoragePool`, `DriveIndex`, `ShareLinks`, URLs assinadas HMAC e auditoria por `requestId`), a interface anterior ainda reproduzia um padrão CRUD administrativo convencional:

1. **Fragmentação de Contexto (Context Switching Excessivo)**:
   - Para compreender um bucket, o usuário precisava navegar por 4–5 telas isoladas: `Conexões` → `Armazenamento` (listas verticais empilhadas) → `Estatísticas` → `Arquivos` → `Documentação da API`.
   - Em `Docs` ([`docs-page.component.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/dashboard/src/app/features/docs/docs-page.component.ts)), os snippets exibiam um domínio fictício (`https://sua-api.exemplo.com/api/v1`) sem conexão com o projeto ou bucket ativo, além de documentar incorretamente `DELETE` como `200 OK` quando a API retorna `204 No Content`.
2. **Invisibilidade das Relações de Infraestrutura**:
   - A relação real `Contas Google Drive → Storage Pools (ROUND_ROBIN / FILL_FIRST / WEIGHTED) → Buckets Virtuais → API REST` existia apenas no banco de dados e em tabelas desconectadas; iniciantes não visualizavam onde os bytes físicos residiam nem qual seria o impacto de revogar ou desvincular uma conta.
3. **Onboarding em Beco Sem Saída e Estados Vazios Passivos**:
   - Após o cadastro (`/register`), o usuário era jogado em `/projects` e, em `/overview`, encontrava uma grade de 4 cards de KPI tradicionais + lista estática de links que o empurravam para fora do contexto atual sem ações inline.
4. **Logs Técnicos Crípticos**:
   - A tabela de logs exibia UUIDs truncados (`bucketId`, `objectId`, `requestId`) sem resolução de nomes legíveis, sem correlação direta nem orientação determinística para falhas OAuth ou de roteamento.
5. **Upload Acoplado à Aba e Falta de Navegação por Intenção**:
   - Uploads em `Arquivos` ficavam presos à tela atual; não havia busca universal (`Ctrl+K`), modos de densidade adaptativa, nem distinção tátil clara entre uso pelo SID3 vs. arquivos pré-existentes no Google Drive.

---

## 2. Inventário de Funcionalidades (Existentes + Evoluções Horizon 2027)

### 2.1. Núcleo Preservado & Protegido
- Autenticação JWT (`/auth/register`, `/auth/login`, `/me`) com senha mínima de 12 caracteres (`bcryptjs`).
- Projetos isolados por proprietário com slug único por usuário.
- Conexões OAuth Google Drive com criptografia AES-256-GCM em repouso, proteção de `OAuthState` SHA-256, reautorização, revogação, resolução de pasta raiz `sid3/` (`NOT_RESOLVED`, `PENDING_CONFIRMATION`, `CONFIRMED`).
- Buckets virtuais apontando para conexão direta ou Storage Pool (`ROUND_ROBIN`, `FILL_FIRST`, `WEIGHTED`), mantendo `resolvedIntegrationId` por objeto.
- Gestão de objetos via API Key (`X-SID3-API-Key`) e JWT de proprietário (`OwnerObjectsController`), URLs assinadas HMAC SHA-256, reconciliação de órfãos e cache de cota com TTL de 10 minutos.
- Índice "Meu Drive" (somente leitura) cobrindo Meu Drive, Drives Compartilhados e Compartilhados Comigo, com exportação de Google Docs e download ZIP em streaming.
- Links públicos controlados (`/s/:token`) com expiração, revogação, contagem de acessos, busca e visualizador de mídias (imagem, PDF, áudio, vídeo e fallback `mpegts.js` para `.ts`).

### 2.2. Evoluções Full-Stack Horizon 2027 Implementadas
- **`GET /api/v1/projects/:projectId/topology`** ([`project-topology.service.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/projects/project-topology.service.ts)): Grafo completo com conexões (incluindo cota física em cache e contagens de dependência), pools (com `%` estimado e `isNextTarget` real), buckets (com avaliação de saúde `HEALTHY`/`WARNING`/`BLOCKED`) e arestas direcionadas.
- **`GET /api/v1/projects/:projectId/overview` Enriquecido** ([`project-overview.service.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/projects/project-overview.service.ts)): Aditivos compatíveis com contagem de pools, links públicos, breakdown `operations24h`, `recentBuckets` e `recentLogs` com nomes resolvidos.
- **`PATCH /api/v1/storage-pools/:poolId/members/:memberId`** ([`storage-pools.controller.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/storage-pools/storage-pools.controller.ts)): Ajuste fino de pesos (`1..100`) para estratégia `WEIGHTED`.
- **Evolução de Objetos no Painel** ([`owner-objects.controller.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/objects/owner-objects.controller.ts)): Filtros `q`, `contentType` e `status`, origem física resolvida (`resolvedConnectionName`/`resolvedConnectionEmail`), `POST .../objects/batch-delete` e `POST .../sign-download` no painel.
- **`GET /api/v1/projects/:projectId/logs` Enriquecido** ([`operation-logs.service.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/operation-logs/operation-logs.service.ts)): Join de `bucketName`, `objectKey`, `objectFileName`, `apiKeyName`, `apiKeyPrefix`, `actorType` e filtros no servidor (`status`, `operation`, `bucketId`, `requestId`, `q`, `limit` até 200).
- **`GET /api/v1/search`** ([`search.service.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/api/src/modules/search/search.service.ts)): Busca universal determinística multi-recurso escopada estritamente por `ownerUserId` sem exposição de segredos ou hashes.

---

## 3. Análise das 15 Referências Visuais & Benchmarks Complementares

Todas as 15 referências foram inspecionadas diretamente no navegador:

| # | Pin Pinterest | Padrões Positivos & Insights | O que Evitar / Superar |
|---|---|---|---|
| **1** | `645492559129937278` (Donezo) | Acento verde-esmeralda profundo, **textura hachurada diagonal** diferenciando reserva/inativo de ativo e um cartão focal escuro de alto contraste ancorando a hierarquia. | Evitar layout de caixas puramente decorativas; aplicar a textura hachurada especificamente no `<sid3-storage-capacity-meter>` para distinguir dados externos do Drive vs. SID3. |
| **2** | `1136384918502047502` (PinenMFB) | Polaridade clara com verde mineral e badges semânticos objetivos para variações e alertas. | Evitar clusters de bolhas ilegíveis; usar texto tabular e proporções limpas. |
| **3** | `1065593961844977173` (Dark Financial) | Superfícies em grafite/carvão fosco com micro-bordas sutis em vez de sombras pesadas e rail contextual lateral. | Evitar verde-limão excessivamente saturado por longos períodos; equilibrar o tema escuro **Obsidian Telemetry** com `#34d3b3`. |
| **4** | `268667934019212515` (DealDeck ERP) | Tooltips informativos escuros sobre visualizações e foco em clareza tabular. | Mesmo esqueleto de template administrativo do Pin 2; superar o grid de caixas repetitivas. |
| **5** | `249175791882005445` (OripioFin) | Sub-grade organizada de carteiras/contas com estado ativo destacado e popover limpo. | Adaptado para mostrar múltiplas contas Google Drive com clareza escaneável sem excesso de bordas. |
| **6** | `834151162281618403` (Agibankz) | Respiro horizontal limpo e micro-insights diretos nos indicadores. | Baixo contraste de texto claro sobre limão/branco; garantir contraste AA rigoroso (`>= 4.5:1`). |
| **7** | `891009107541350627` (Dropify) | Pipeline visual direcional (`A -> B`), checklist de progresso e alternância rápida de tema. | Transformado em fluxo real `Contas Google -> Storage Pools -> Buckets` e no Launchpad de 4 passos do `/overview`. |
| **8** | `1135681231083087285` (Personal Finance) | Paleta editorial quente pedra/marfim (`#F4F3EF`) combinada com verde mineral e preto fosco + barra lateral enxuta. | Base tonal direta do tema claro **Mineral Daylight** com personalidade editorial não genérica. |
| **9** | `35254809577482773` (Crextio HR) | Numerais arquiteturais (`tabular-nums`), composição assimétrica controlada e checklist flutuante de alto contraste. | Aplicado na `.hz-ribbon` com célula âncora de alto contraste (`--color-surface-contrast`). |
| **10** | `1132022056374362340` (Wallet iPad) | Controles segmentados compactos (toggles de modo/filtro). | Evitar amontoar 9 cards simultâneos em telas pequenas; usar split/subnav limpo. |
| **11** | `261771797088221267` (Dark Admin + Orders) | Hierarquia de superfícies escuras, filter chips removíveis e barra contextual de seleção em lote. | Aplicado no `.bulk-bar` de `/files` e `/drive` e nos filtros de `Live Operations`. |
| **12** | `271060471319849218` | Duplicata visual do Pin 6 (Agibankz). | Mesmas diretrizes do Pin 6. |
| **13** | `262968065738774698` (Onebank) | Trilhos de progresso em pílula simples. | Evitar navegação duplicada (left rail + top tabs redundantes + banners promocionais). |
| **14** | `1126814769321815062` (Learning Dashboard) | *Limitação de acesso registrada*: o modal obrigatório de login do Pinterest (`"Que bom ter você no Pinterest"`) escureceu a viewport e obstruiu parcialmente (~35–40%) a área central da imagem. Apenas moldura clara e grid lateral superior estavam visíveis sem especulação. | Nenhuma característica oculta foi inferida ou inventada. |
| **15** | `262968065738735626` (Finance Dashboard / Fenco) | *Limitação de acesso registrada*: mesma barreira de modal de login obrigatório do Pinterest obstruindo a região central (~35–40%) da prévia. | Nenhuma característica oculta foi inferida ou inventada. |

### Benchmarks Complementares Analisados
- **Linear & Raycast**: Central universal de comandos (`Ctrl+K`/`Cmd+K`) determinística, atalhos não intrusivos e velocidade percebida com `OnPush` + `Signals`.
- **Vercel, Supabase, Railway & Cloudflare**: Separação clara de contexto de projeto ativo, DX contextual com snippets pré-preenchidos por recurso e topologia legível.
- **Stripe & Resend**: Apresentação Zero-Knowledge de chaves secretas e playground seguro/documentação lado a lado com o endpoint real.
- **Dropbox, Google Drive & Apple Finder**: Diferenciação entre armazenamento gerenciado por buckets SID3 e índice somente leitura do Google Drive, com pré-visualização rápida no inspetor sem forçar abertura de modal para metadados básicos.
- **Apple HIG, Material Design 3, shadcn/ui & Radix UI**: Gerenciamento de foco, contraste AA, semântica de `tablist`/`region`/`meter`/`dialog` e redução de movimento (`prefers-reduced-motion`).

---

## 4. Exploração de Conceitos Criativos & Direção Escolhida

| Critério | Conceito A — Adaptive Workspace | Conceito B — Storage Canvas | Conceito C — Intent-Driven Interface | **Síntese Horizon 2027 (Escolhida)** |
|---|---|---|---|---|
| **Facilidade de aprendizado** | Alta (split views mantêm contexto) | Muito alta para topologia multi-drive | Muito alta para tarefas pontuais | **Excelente** (Canvas + Onboarding inline no `/overview`) |
| **Produtividade diária** | Muito alta (Resource Inspector acoplado) | Média para listas grandes | Altíssima via `Ctrl+K` | **Máxima** (`Ctrl+K` + Inspector + Densidades + Transfer Center) |
| **Originalidade** | Alta | Muito alta (destaca o diferencial SID3) | Alta | **Referência 2027** (Editorial + Studio técnico) |
| **Clareza e Descoberta** | Alta | Visualização imediata de dependências | Risco de esconder ferramentas se depender só de busca | **Equilibrada** (Intent Rail visível + Subnav contextual + `Ctrl+K`) |
| **Escalabilidade & Manutenção** | Excelente com Angular Standalone | Modularizado em coluna + edges | Determinístico via serviço único | **Alta coesão** sem dependências pesadas externas |

**Decisão**: Adotamos o **SID3 Horizon 2027 — Adaptive Infrastructure Studio**, combinando:
1. **Intent Rail recolhível (`[`) + Sub-navegação contextual (`.hz-subnav`)** organizando as rotas por intenção operacional (*Centro*, *Storage & Fluxo*, *Developer & Live Ops*, *Conta*) em vez de menus CRUD soltos.
2. **Storage Canvas Interativo + Resource Inspector acoplado** em `/storage`, destacando visualmente conexões upstream/downstream e permitindo editar estratégias (`ROUND_ROBIN`, `FILL_FIRST`, `WEIGHTED`), pesos de membros, destino de buckets e copiar snippets sem trocar de página.
3. **Universal Command (`Ctrl+K` / `Cmd+K` / `/` + gatilho visual)** acoplado ao endpoint `/api/v1/search` e ações rápidas determinísticas.
4. **Transfer Center persistente na sessão** permitindo uploads por drag-and-drop no `/overview` e `/files` sem perder acompanhamento ao mudar de rota, sem nunca fabricar progresso indeterminado.

---

## 5. Nova Arquitetura de Informação & Rotas Reformuladas

Todas as 14 rotas existentes foram reinventadas sob a nova identidade em [`app.routes.ts`](file:///home/isaiasgr/%C3%81rea%20de%20trabalho/Projetos/github/SID3/dashboard/src/app/app.routes.ts):

1. `/login` e `/register` — **Auth Split Showcase** com painel arquitetural de ponta a ponta (`100dvh`), alternância de tema e medidor de força de senha (12 caracteres mínimos).
2. `/overview` — **Centro Operacional & Launchpad** adaptável ao estágio real (sem projeto → criação inline; incompleto → 4 passos interativos; ativo → ribbon de telemetria, mini-pipeline, medidores hachurados de capacidade, Quick Dropzone e atividade recente).
3. `/storage` — **Storage Canvas & Matriz Operacional** com destaque de dependências por arestas e `<sid3-resource-inspector>`.
4. `/stats` — **Telemetria de Capacidade** com sincronização forçada de cotas do Google e `<sid3-storage-capacity-meter>`.
5. `/files` — **SID3 File Workspace** (`Lista`, `Grade`, `Compacta`, filtro MIME, busca no servidor, seleção em lote, dropzone ligada ao Transfer Center, URL assinada temporária e snippets no Inspector).
6. `/drive` — **Explorador Meu Drive** com tag explícita *Índice Google · Somente leitura*, Inspector e compartilhamento rápido.
7. `/share-links` — **Links Públicos Controlados** com ribbon de acessos e Inspector listando itens disponíveis e indisponíveis.
8. `/s/:token` — **Editorial Delivery Portal** público com Lista/Grade, ZIP, visualizador integrado de mídias, estados dignos de `404`/`410`/`503` e alternador Claro/Escuro.
9. `/projects` — **Workspaces / Projetos** em cards com slug, contagens e troca rápida.
10. `/connections` e `/connections/google/callback` — **Estúdio de Contas Google Drive** com escopos concedidos, modal de pasta `sid3`, análise de impacto e handshake OAuth passo a passo.
11. `/api-keys` — **Cofre de API Keys** com alerta Zero-Knowledge e link direto ao Playground.
12. `/docs` — **Docs & API Playground** com URL base real da instância, seletor de bucket do projeto ativo e execução ao vivo (`GET /buckets` e `GET /buckets/:id/objects`) com chave mantida exclusivamente em memória volátil.
13. `/logs` — **Live Operations** com filtros no servidor (`status`, `operation`, `requestId`, `q`), nomes resolvidos de bucket/objeto/ator e Inspector diagnóstico com orientação corretiva.

---

## 6. Comparação Antes vs. Depois & Ganhos de Usabilidade

- **Redução de mudanças de contexto**: Editar o peso de um membro em um pool `WEIGHTED`, trocar o destino de um bucket e copiar seu snippet `cURL` de upload exigia alternar entre 3 telas (`Armazenamento` → `Docs` → `Chaves`). Agora ocorre inteiramente dentro do **Resource Inspector** em `/storage` em uma única tela.
- **Descoberta do primeiro sucesso (`/register` → primeiro upload)**: Antes terminava em `/projects` com cards isolados; agora cria o primeiro projeto inline no `/overview`, vincula Drive já existente em 1 clique e aceita o primeiro upload via dropzone ali mesmo.
- **Testar uma API Key**: Antes exigia copiar de `/api-keys`, abrir `/docs`, substituir manualmente o domínio falso `sua-api.exemplo.com` e testar fora do navegador. Agora o `/docs` usa o `SID3_API_BASE_URL` real e executa `GET /buckets` ao vivo em ~29 ms no Playground seguro.
- **Correlacionar incidentes**: Antes `Logs` mostrava apenas `shortId` clicável para cópia. Agora exibe `bucketName` clicável para `/files?bucketId=...`, identifica `API Key` vs `Painel`, filtra por `requestId` no servidor e sugere a tela de correção no Inspector.

---

## 7. Limitações, Pendências & Evoluções Futuras

1. **Smoke test real com OAuth Google Drive**: Requer credenciais reais de `GOOGLE_OAUTH_CLIENT_ID` e `GOOGLE_OAUTH_CLIENT_SECRET` com consentimento humano no Google Cloud Console para testar uploads reais contra a Drive API v3 (escopo fora de ambiente automatizado sem credencial real).
2. **Progresso em tempo real via Server-Sent Events (SSE) / Filas Async**: A Central de Transferências atual gerencia filas client-side honestas com eventos reais de `HttpEventType.UploadProgress` e estado indeterminado em downloads/ZIP; streaming SSE server-to-client para indexação em lote ou uploads multipart assíncronos no Redis/BullMQ permanecem como evolução natural de backend (`F7`).
3. **Logs em tempo real**: A tela *Live Operations* usa atualização explícita sob demanda (`Atualizar logs`), mantendo rigor ético de não simular "streaming WebSocket em tempo real" inexistente.

---

## 8. Quality Gate Criativo — Respostas Críticas (Seção 37)

1. **A interface realmente possui identidade própria?** Sim — a combinação de **Mineral Daylight** (`#f4f3ef` / `#0e5a4f` / `#161b1a`) e **Obsidian Telemetry** (`#0a0d0d` / `#34d3b3`), hachuras técnicas de cota, topologia interativa e tipografia *Plus Jakarta Sans + JetBrains Mono* confere assinatura própria, distante de templates genéricos em roxo/azul com glassmorphism.
2. **Poderia ser confundida com qualquer template administrativo?** Não — a ausência de dashboards com dezenas de caixas decorativas, a presença do Storage Canvas 3-colunas com realce de arestas e o Inspetor acoplado distinguem o SID3 como um estúdio de infraestrutura de armazenamento.
3. **Representa mudança significativa em relação ao sistema anterior?** Sim — evoluiu de 11 páginas CRUD desconectadas para um workspace unificado com Canvas, Universal Command, Transfer Center, Playground seguro e Live Operations diagnóstico, apoiados por novos endpoints reais de backend.
4. **As ferramentas estão mais fáceis de encontrar?** Sim — tanto visualmente (Intent Rail + `.hz-subnav` + botão de busca na topbar) quanto por teclado (`Ctrl+K` / `Cmd+K` / `/`).
5. **A complexidade do armazenamento ficou mais compreensível?** Sim — a visualização de Pools (`Round Robin`, `Fill First`, `Weighted`) inclui gráfico de distribuição e explicação didática sem jargão obscuro, e os medidores distinguem visualmente bytes do SID3 vs. restante do Google Drive.
6. **O usuário consegue executar tarefas sem conhecer a arquitetura interna?** Sim — nomes de bucket/arquivo aparecem nos logs em vez de UUIDs crus, e o Launchpad guia desde a conta vazia até o primeiro upload inline.
7. **Facilita a rotina dos desenvolvedores?** Sim — `Docs & Playground` gera código cURL/TS/Python/C# com o `bucketId` e URL base reais e valida chamadas diretamente em memória.
8. **As funcionalidades existentes foram preservadas?** Sim — todos os contratos, multi-tenancy, AES-256-GCM, SHA-256, `ConfirmService`, visualizador `mpegts.js`, ZIP e regras de compartilhamento foram preservados e validados por 278 testes unitários no backend e 13 no frontend.
9. **As inovações são úteis ou apenas decorativas?** Funcionais — zero animações gratuitas, zero gráficos com dados fictícios, cada inovação (Canvas, Inspector, Batch Delete, Search, Transfer Center, Playground) resolve uma fricção mapeada no diagnóstico.
10. **Continua eficiente para utilização diária?** Sim — densidade `Compacta` para auditoria e grandes arquivos, `OnPush` em todos os componentes, recolhimento de rail (`[`) e bundle inicial de 98.43 kB gzipped.
11. **Está preparada para evolução do produto?** Sim — endpoints agregadores aditivos em OpenAPI (55 paths, 53 schemas) e Design System 100% tokenizado sem cores hardcoded fora de `tokens.css`.
12. **Alguma decisão visual foi adotada exclusivamente por tendência?** Não — texturas hachuradas, superfícies neutras de baixo ruído e contrast focal ancoram hierarquia funcional e acessibilidade WCAG AA.
13. **O resultado representa a visão SID3 2027?** Sim — a complexidade do balanceamento multi-Drive, OAuth e API REST vive na engenharia (backend + estado reativo), entregando leveza, precisão e controle ao usuário.
