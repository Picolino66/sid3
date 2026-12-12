# Documentação do SID3

## Módulos

- [Dashboard](modules/dashboard/index.md): layout compartilhado e responsividade.

- [Provedor de armazenamento](modules/storage-providers/index.md): integração e organização dos arquivos no Google Drive.
- [Links de compartilhamento público](modules/share-links/index.md): seleção de itens do Drive e página pública para qualquer pessoa ver e baixar.
- [Índice do Google Drive](modules/drive-index/index.md): varredura, atualização incremental, listagem e download de todo o Drive conectado.
- [Interface compatível com S3](modules/s3-compat/index.md): endpoint `/s3` para rclone, Dokploy e SDKs AWS, autenticado por chave de API.

## Arquitetura e rastreabilidade

- [Contexto de orquestração](orchestration/README.md)
- [Modelo de dados](contracts/data-model.md)
- [Contrato OpenAPI v1](contracts/openapi-v1.yaml)
- [Progresso de engenharia](engineering/f5-progress.md)

## Operação

- [Smoke test do Google Drive](operations/google-drive-smoke-test.md)
- [Configuração local](operations/local-setup.md)
