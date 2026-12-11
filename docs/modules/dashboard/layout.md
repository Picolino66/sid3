# Layout e responsividade

## Descrição
O dashboard organiza as páginas em uma área de conteúdo com espaçamento entre as seções. A navegação lateral torna-se uma gaveta em telas menores.

## Localização no código
`dashboard/src/styles/layout.css`, `dashboard/src/styles/horizon.css` e os componentes de página em `dashboard/src/app/features/`.

## Entrada
Rotas do dashboard, tamanho da janela e preferência de barra lateral recolhida.

## Saída
Páginas com seções espaçadas e conteúdo ajustado à largura disponível. Em telas de até 1023 px, a gaveta exibe os nomes da navegação mesmo quando a barra foi recolhida no desktop.

## Dependências
Angular Router e tokens do design system do dashboard.

## Regras de negócio
A preferência de barra recolhida é preservada para o desktop; no celular, a navegação continua identificável na gaveta.

## Fluxo resumido
O shell renderiza o componente da rota na área de conteúdo. O layout compartilhado espaça os elementos principais; cada página controla seus cartões e suas grades internas. No resumo operacional, as colunas se alinham ao topo e nomes longos de arquivos são truncados dentro da largura disponível, com o nome completo no título; em telas pequenas, a data passa para uma linha separada.

## Possíveis erros
Conteúdo longo sem quebra ou componentes com largura mínima fixa podem ultrapassar a área disponível e devem ser tratados no próprio componente.
