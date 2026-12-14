# Interface compatível com S3

## Descrição

O SID3 responde em `https://<api>/s3` a um subconjunto da API do Amazon S3, em
path-style (`/s3/<bucket>/<chave>`). Isso permite usar o SID3 como destino de
ferramentas que só falam S3, como o rclone e os backups do Dokploy
(S3 Destinations). Os arquivos vão para `sid3/<bucket>` no Google Drive do
bucket, aparecem no painel e entram nas estatísticas e nos logs. O prefixo da
chave vira subpastas no Drive: `bolao/production/db.sql.gz` fica em
`sid3/<bucket>/bolao/production/db.sql.gz`. Chave sem `/` fica direto na pasta do
bucket. Objetos gravados antes dessa regra (2026-12-14) continuam soltos na pasta
do bucket; a chave e a listagem S3 não mudam. Só o caminho S3 faz isso: o upload
pela API REST continua gravando na pasta do bucket.

## Localização no código

- `api/src/modules/s3/s3-gateway.service.ts`: roteamento e operações.
- `api/src/modules/s3/s3-auth.service.ts`: autenticação pela chave de API.
- `api/src/modules/s3/s3-signature.ts`: AWS Signature V4 (header Authorization).
- `api/src/modules/s3/s3-body.ts`: corpo `aws-chunked`, gravação em disco, MD5/SHA-256.
- `api/src/modules/objects/objects.service.ts`: operações por chave (`storeObjectFromSource`,
  `listAvailableObjectsByKey`, `openObjectContent`, `deleteObjectsByKey`).
- `api/src/main.ts`: monta o handler em `/s3` antes dos body parsers do Nest.
- `api/scripts/s3-rclone-smoke.ts`: sobe a API com um Drive falso para testar com rclone.

## Credenciais

| S3 | SID3 |
|---|---|
| Endpoint | `https://<api>/s3` (ex.: `https://api.sid3.azicode.com.br/s3`) |
| Access Key ID | `prefix` de uma chave de API criada com "Permitir acesso S3" |
| Secret Access Key | a chave inteira (`sid3_live_…`) |
| Região | qualquer uma (ex.: `us-east-1`); não é usada |
| Bucket | nome de um bucket do projeto da chave |
| Estilo | path-style obrigatório (no rclone/Dokploy: provider `Other` ou `Minio`) |

A assinatura SigV4 é um HMAC calculado com o segredo, então chaves com acesso S3
guardam, além do hash, uma cópia cifrada do segredo (`api_keys.encrypted_secret`,
AES-256-GCM com `TOKEN_ENCRYPTION_KEY`). Chaves comuns continuam só com o hash.
Revogar a chave apaga a cópia cifrada. Chaves antigas não ganham acesso S3: crie
uma nova com a opção marcada.

## Operações suportadas

- `ListBuckets`, `HeadBucket`, `GetBucketLocation`; `CreateBucket` só responde OK
  para bucket que já existe (buckets são criados no painel, onde se escolhe o Drive).
- `ListObjects` (V1) e `ListObjectsV2`, com `prefix`, `delimiter`, `max-keys`,
  `marker`/`start-after`/`continuation-token` e `encoding-type=url`, em ordem binária de chave.
- `HeadObject`, `GetObject` (com `Range`), `PutObject`, `DeleteObject`, `DeleteObjects`.
- Multipart: `CreateMultipartUpload`, `UploadPart`, `CompleteMultipartUpload`, `AbortMultipartUpload`.
- Metadados `x-amz-meta-*` são guardados e devolvidos (o rclone usa para o mtime).

Não suportado (responde `NotImplemented`): CopyObject, UploadPartCopy, ListParts,
ListMultipartUploads, versionamento, ACLs, URLs pré-assinadas, assinatura V2 e
virtual-hosted style.

## Regras de negócio

- Um `PUT` na mesma chave substitui o objeto: a versão nova é gravada no Drive e só
  depois as anteriores são apagadas. Se o envio falhar, a anterior continua valendo.
- `DeleteObject` de chave inexistente responde 204, como no S3.
- Listagens mostram só objetos `AVAILABLE`.
- ETag: MD5 do conteúdo no PUT simples; `md5(md5s das partes)-N` no multipart,
  como o S3. Objetos enviados pela API REST, que não têm ETag, usam o começo do
  SHA-256.
- `PUT` e partes são gravados em disco (`SID3_S3_SPOOL_DIR`, padrão
  `<SID3_UPLOAD_TMP_DIR>/s3`) e só depois enviados ao Drive. No Complete do
  multipart, as partes são concatenadas num único arquivo no Drive.
- O Complete responde 200 na hora e manda espaços a cada 15 s até o Drive
  terminar. Um erro nessa fase vai no corpo (`<Error>`), como no S3.
- Uploads multipart sem Complete/Abort são apagados depois de
  `SID3_S3_MULTIPART_TTL_HOURS` (padrão 24 h), numa limpeza de hora em hora.
- Tamanho máximo de um PUT ou de uma parte: `SID3_S3_MAX_PART_MB` (padrão 5120).
- Relógio: requisições com mais de 15 minutos de diferença são recusadas
  (`RequestTimeTooSkewed`).

## Fluxo resumido (PUT)

1. Confere a assinatura do header Authorization com o segredo da chave.
2. Lê o corpo (direto, ou decodificando `aws-chunked` e conferindo a assinatura de
   cada bloco), grava em disco e confere SHA-256, Content-MD5 e tamanho.
3. Resolve a pasta `sid3/<bucket>` no Drive (direto ou via pool) e, dentro dela, as
   subpastas do prefixo da chave (criadas sob trava e guardadas em cache; a cada
   envio uma consulta confirma que a pasta final não foi para a lixeira). Envia o arquivo.
4. Marca o objeto como disponível, remove versões anteriores da chave e registra o log.

## Dokploy (S3 Destinations)

| Campo | Valor |
|---|---|
| Provider | `Other` |
| Access Key | prefix da chave |
| Secret Key | a chave inteira |
| Bucket | nome do bucket SID3 (ex.: `dokploy`) |
| Region | `us-east-1` |
| Endpoint | `https://api.sid3.azicode.com.br/s3` |

O Dokploy usa o rclone (`rcat`, `copyto`, `lsf`, `lsjson`, `cat`, `delete`,
`deletefile`) com `--s3-force-path-style` e `--s3-no-check-bucket`; todos esses
comandos foram testados com rclone 1.76.1. O provider `AWS` não serve: o rclone
passa a usar virtual-hosted style.

## Possíveis erros

- `InvalidAccessKeyId`: prefix inexistente, chave revogada ou sem acesso S3.
- `SignatureDoesNotMatch`: segredo errado, ou um proxy alterou um header assinado.
- `NoSuchBucket`: o bucket não existe no projeto da chave.
- `OperationAborted` (409): a conexão do Drive do bucket está revogada ou com erro.
- `InternalError` no corpo do Complete: falha no envio ao Drive; as partes são
  descartadas e o cliente precisa reenviar.

## Teste local com rclone

```bash
docker run -d --name sid3-s3-test-pg -e POSTGRES_DB=sid3 -e POSTGRES_USER=sid3 -e POSTGRES_PASSWORD=sid3 -p 5499:5432 postgres:16-alpine
cd api && DATABASE_URL=postgresql://sid3:sid3@localhost:5499/sid3 npx prisma migrate deploy
DATABASE_URL=postgresql://sid3:sid3@localhost:5499/sid3 PORT=3999 npx ts-node --transpile-only scripts/s3-rclone-smoke.ts
```

O script imprime `ACCESS_KEY` e `SECRET`; o bucket de teste é `dokploy`. Use
`rclone/rclone` com as mesmas flags do Dokploy e
`--s3-endpoint=http://localhost:3999/s3`.
