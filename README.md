# Gotardo Finanças

Sistema de gerenciamento e planejamento financeiro familiar — **SaaS multi-tenant**, contexto brasileiro (BRL/LGPD). Este é o monorepo do produto.

> Planejamento detalhado (roadmap, escopo por fase e critérios de aceite):
> [docs/planejamento.md](docs/planejamento.md)
>
> Especificação técnica completa (30 seções, modelo de dados, API, IA, segurança, roadmap):
> [docs/especificacao-tecnica.md](docs/especificacao-tecnica.md)

## Estrutura

```
apps/
  api/          API backend (NestJS) — domínio financeiro, importação, orçamento
  web/          Aplicação web (Next.js, PWA-first)
packages/
  shared/       Tipos e contratos compartilhados (envelopes, enums, modelos)
services/
  ml/           Serviço Python (FastAPI) — ML de categorização e anomalias (P1)
  ocr/          Serviço Python (FastAPI) — OCR local (ADIADO, prioridade P3)
```

## Stack

- **Gerenciador**: pnpm (workspaces) + Turborepo
- **Backend**: NestJS (Node/TypeScript), REST + OpenAPI
- **Frontend**: Next.js + TypeScript
- **Serviços Python**: FastAPI, gerenciados com uv
- **Fila/async**: Redis + BullMQ (Redis provisionado; BullMQ na E0.7)
- **Banco**: PostgreSQL 16 + Prisma (`packages/db`)
- **Documentos**: MinIO, S3-compatível (provisionado; integração na fase de importação)
- **Deploy**: servidor físico (on-prem), Docker Compose (próxima etapa)

## Requisitos

- Node.js >= 20
- pnpm >= 9
- Python >= 3.11
- uv (para os serviços Python)

## Comandos

```bash
# instalar dependências (raiz)
pnpm install

# instalar dependências dos serviços Python
make py-install

# desenvolvimento (api :3000, web :3001, watch)
pnpm dev

# validações TS (lint, typecheck, testes)
pnpm lint
pnpm typecheck
pnpm test
pnpm build

# banco de dados (Prisma em packages/db)
pnpm --filter @gotardo/db db:migrate   # nova migration de desenvolvimento
pnpm --filter @gotardo/db db:deploy    # aplica migrations (prod)
pnpm --filter @gotardo/db db:studio    # Prisma Studio

# testes de integração da API (exige as duas stacks + banco gotardo_test)
make infra-up        # stack de dev (os e2e usam o Redis/MinIO dela)
make test-up         # stack de testes (postgres :5433, redis :6380, minio :9100)
make test-db-setup   # cria o banco de teste e aplica migrations

# validações Python
make py-test
make py-lint

# infraestrutura de desenvolvimento (PostgreSQL, Redis, MinIO)
cp .env.example .env   # uma vez, para ajustar credenciais/portas
make infra-up          # sobe postgres, redis e minio (minio-init cria os buckets)
make infra-ps          # status
make infra-logs        # logs
make infra-down        # para (mantém os dados)
make infra-down-volumes # para e apaga os dados

# formatação
pnpm format
```

## Estado atual

**Marco BETA concluído** (fases E0.1 a E1.6 — ver [docs/planejamento.md](docs/planejamento.md)
e [docs/especificacao-tecnica.md](docs/especificacao-tecnica.md) §23 para o detalhamento
por fase): fundação do monorepo, infraestrutura de dev via Docker Compose, schema Prisma
completo, autenticação com isolamento por tenant, CRUD de contas/categorias/transações/
envelopes, relatórios (fluxo de caixa, gastos por categoria/envelope, extrato de conta),
deploy on-prem em produção (marco ALFA, abaixo), dashboard por forma de pagamento,
importação de extratos (OFX/CSV) com fila BullMQ e MinIO, categorização automática e
detecção de anomalias via serviço de ML (`services/ml`), painel de família (convites,
papéis) e PWA instalável.

**Próxima fase: E2 — Enrichment**, iniciando pelo Épico E2.1 (importação XLSX). Ver
§30 de `docs/especificacao-tecnica.md` para os próximos passos completos.

## Deploy on-prem (E0.12 — marco ALFA)

Stack de produção via Docker Compose (`compose.prod.yaml`): postgres, redis,
minio, api, web, ml e proxy HTTPS (Caddy) com backups automáticos de banco.

```sh
cp .env.example .env        # defina DOMAIN e segredos/senhas fortes
make prod-up                # build + start da stack (após `make infra-down`)
make prod-logs              # acompanhar os logs
make prod-backup            # backup manual (ver "Backup e restauração" abaixo)
```

- HTTPS automático via Let's Encrypt para o domínio em `DOMAIN`; para rede
  interna, adicione `tls internal` em `deploy/caddy/Caddyfile`.
- Migrações aplicadas no start da API (`prisma migrate deploy`).
- Logs com rotação (`10m` × 3 por serviço).

### Backup e restauração

O serviço `backup` (`deploy/backup/`) faz um `pg_dump -Fc` a cada
`BACKUP_SCHEDULE_HOURS` horas (24 por padrão) e grava no bucket `gotardo-backups`
do MinIO:

- `db/daily/gotardo-AAAAMMDD-HHMMSS.dump`: todo backup, mantido por
  `BACKUP_KEEP_DAILY_DAYS` dias (7);
- `db/weekly/...`: cópia do backup feito no domingo, mantida por
  `BACKUP_KEEP_WEEKLY_DAYS` dias (28).

O backup só imprime `[backup] ok` depois de conferir que o arquivo não está vazio e
que `pg_restore --list` consegue lê-lo. Qualquer falha sai com código diferente
de 0 (`make prod-backup`) ou aparece como `[backup] FALHOU` em `make prod-logs`,
sem derrubar o agendador.

O serviço `backup` tem healthcheck (`deploy/backup/healthcheck.sh`): fica
`unhealthy` em `make prod-ps` / `docker ps` quando o último backup agendado
falhou ou quando o último sucesso tem mais de `BACKUP_SCHEDULE_HOURS` + 2 horas.
O motivo aparece em
`docker inspect --format '{{json .State.Health}}' <container do backup>`. O
primeiro backup roda quando o container sobe (`start_period` de 15 min). Um
`make prod-backup` roda em outro container e não muda esse estado.

> **Atenção:** os backups ainda ficam no mesmo servidor (e disco) do banco. A
> cópia para fora da máquina está pendente de decisão. O bucket de documentos
> (extratos importados) e o volume `ml-data` ainda não entram no backup.

```sh
make prod-backup                                  # backup manual agora
make prod-backup-list                             # lista os backups guardados
make prod-restore BACKUP=latest                   # restaura o diário mais recente
make prod-restore BACKUP=db/daily/gotardo-20261128-030000.dump   # um específico
```

Passo a passo de uma restauração:

1. `make prod-backup-list` e escolha o arquivo (ou use `latest`).
2. Se o banco atual ainda tiver algo de valor, faça antes um `make prod-backup`:
   a restauração **apaga e recria** os objetos do banco
   (`pg_restore --clean --if-exists`).
3. `make prod-restore BACKUP=...`. O alvo para `api` e `web`, roda
   `/restore.sh` no container de backup e sobe os dois de novo.
4. Confira: `make prod-logs` (a API sobe e `prisma migrate deploy` não tem
   migração pendente, ou aplica só as mais novas que o backup), entre no app e
   veja contas e transações.

Para restaurar num servidor novo: `make prod-up`, espere o `minio-init`
terminar, copie os dumps para `gotardo-backups/db/daily/` (com `mc cp`) e siga
o passo 3. Backups feitos antes desta versão ficaram em `gotardo/backups/db/`
(`.dump.gz`, um dump `-Fc` passado por `gzip`): descompacte com `gunzip` antes
de usar `pg_restore`.

O procedimento foi testado em 28/11/2026: backup do banco de dev, restauração num
Postgres 16 vazio e API subindo sobre ele com login e dados da família.

Backlog pós-ALFA (E1.1 a E1.6) concluído desde então — ver "Estado atual" acima.
Pendente: OCR de comprovantes escaneados (Fase E4, adiada, prioridade P3).

## Decisões de produto

- **SaaS multi-tenant**: isolamento por família (tenant) em API, banco e storage.
- **OCR adiado (P3)**: somente texto embutido de PDF no MVP; escaneados exigem OCR local (PaddleOCR) na Fase 3.
- **Sem nuvem no lançamento**: servidor físico pequeno; caminho de migração preservado (MinIO→S3, Compose→K8s).
