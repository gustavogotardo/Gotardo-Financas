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
  db/           Schema Prisma, migrations e client gerado (@gotardo/db)
  shared/       Tipos e contratos compartilhados (envelopes, enums, modelos)
deploy/         Caddy (proxy HTTPS) e imagem de backup/restauração
services/
  ml/           Serviço Python (FastAPI) — ML de categorização e anomalias (P1)
  ocr/          Serviço Python (FastAPI) — OCR local (ADIADO, prioridade P3)
```

## Stack

- **Gerenciador**: pnpm (workspaces) + Turborepo
- **Backend**: NestJS (Node/TypeScript), REST em `/api/v1` (sem OpenAPI/Swagger por enquanto)
- **Frontend**: Next.js + TypeScript
- **Serviços Python**: FastAPI, gerenciados com uv
- **Fila/async**: Redis + BullMQ (processamento das importações de extrato)
- **Banco**: PostgreSQL 16 + Prisma (`packages/db`)
- **Documentos**: MinIO, S3-compatível (imagem Silo, o fork comunitário), arquivos de extrato importados e backups
- **Deploy**: servidor físico (on-prem), Docker Compose (`compose.prod.yaml`), Caddy com HTTPS
- **CI**: GitHub Actions (`.github/workflows/ci.yml`): lint, typecheck, testes da API e dos serviços Python

## Requisitos

- Node.js >= 20
- pnpm >= 9
- Python 3.14 (o `uv sync` usa o `.python-version` de cada serviço)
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

# testes de integração da API (e2e em apps/api/src/e2e, rodam no `pnpm test`)
# Só precisam do Postgres da stack de teste: os specs não definem REDIS_URL nem
# MINIO_ENDPOINT, então a fila roda inline e os arquivos vão para o disco local.
make test-up         # stack de testes (postgres :5433, redis :6380, minio :9100)
make test-db-setup   # cria o banco gotardo_test e aplica migrations

# testes da web (Vitest + Testing Library, apps/web/test, rodam no `pnpm test`)
pnpm --filter @gotardo/web test

# testes de ponta a ponta (Playwright, só Chromium, apps/e2e). Sobem a stack de
# produção em HTTP local num projeto próprio (gotardo-e2e, Caddy na 8180 com o
# Caddyfile.local) e percorrem cadastro e login, conta e transação, importação
# com sugestão, convite de membro, offline, duas abas renovando a sessão e CSP.
# Não rodam no `pnpm test`. Os testes rodam em série: as rotas de auth têm
# limite por IP, e rodadas seguidas podem esperar um minuto pelo limite.
make e2e             # build das imagens, sobe a stack, instala o Chromium e roda
make e2e-down        # para a stack gotardo-e2e e apaga só os volumes dela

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

Fases E0 (fundação, marco ALFA) e E1 (marco BETA) concluídas, e a maior parte das
fases E2 a E4 entregue. Detalhe por épico em [docs/planejamento.md](docs/planejamento.md)
e no §23 de [docs/especificacao-tecnica.md](docs/especificacao-tecnica.md).

- **Base (E0/E1)**: monorepo, autenticação com isolamento por família (tenant), contas,
  categorias, transações, envelopes, relatórios (fluxo de caixa, categorias, envelopes,
  formas de pagamento, extrato), painel da família (convites e papéis), PWA instalável
  com modo offline, deploy on-prem.
- **Importação**: extratos OFX, CSV e XLSX, e PDF do Itaú (só PDF com texto embutido),
  com fila BullMQ, arquivo no MinIO e revisão antes de confirmar. Categorização
  automática e detecção de anomalias pelo serviço de ML (`services/ml`), opcional.
- **Cartões (E2.2)**: cartão de crédito com fatura (fechamento e vencimento) e
  compras parceladas.
- **Dashboard v2 (E2.3)**: seções componentizadas e gráficos (Recharts).
- **Metas e alertas (E3.1/E3.2)**: metas financeiras com viabilidade e progresso
  (`/metas`); notificações periódicas (orçamento estourado, meta em risco, fatura
  perto do vencimento, importação pendente) com preferências por usuário.
- **Saúde financeira (E3.3)**: 7 indicadores, incluindo os que dependem de fontes de
  renda, dívidas e da classificação essencial/fixo das categorias.
- **Projeção de saldo (E4.2)**: motor de projeção com cenários e gráfico no dashboard.
- **Outros**: transação atribuída a um membro da família, edição em massa de
  transações, saldo inicial na criação da conta e ajuste de saldo.
- **Revisão de 28/11/2026**: limite de tentativas no login, service worker corrigido,
  trava contra saldo aplicado duas vezes, backup conferido com restauração e
  healthcheck, CI no GitHub Actions, período e paginação em `GET /transactions`,
  Next 16 com React 19.

**Próximos passos**: os itens restantes da revisão de 28/11/2026 (exclusão de dados
pela LGPD, imagens Docker, testes) e os épicos em aberto:
E2.4 (relatórios mensal/anual e exportação CSV), E2.5 (testes de frontend), E4.1 (OCR,
prioridade P3) e E4.3 (simulador). Ver §30 de `docs/especificacao-tecnica.md`.

## Deploy on-prem (E0.12 — marco ALFA)

Stack de produção via Docker Compose (`compose.prod.yaml`): postgres, redis,
minio, api, import-worker, web, ml e proxy HTTPS (Caddy) com backups automáticos de banco.
Todas as imagens próprias rodam sem root (uid 1000) e as de terceiros estão fixadas por digest.

```sh
cp .env.example .env        # defina DOMAIN e segredos/senhas fortes
make prod-up                # build + start da stack (após `make infra-down`)
make prod-logs              # acompanhar os logs
make prod-backup            # backup manual (ver "Backup e restauração" abaixo)
```

- HTTPS automático via Let's Encrypt para o domínio em `DOMAIN`; para rede
  interna, adicione `tls internal` em `deploy/caddy/Caddyfile`.
- **Alfa em HTTP puro** (`make prod-up-local`, sem certificado): o navegador descarta o
  cookie de sessão `Secure`, e todos teriam de entrar de novo a cada 15 minutos. Ponha
  `AUTH_COOKIE_INSECURE=true` no `.env`; só o `compose.prod.local.yaml` a repassa à API, que
  avisa no log ao subir ("cookie de sessão sem Secure"). Em HTTP, senha e token já trafegam
  abertos, então isso não piora a alfa. Tire a variável quando a alfa tiver HTTPS.
- Migrações aplicadas no start da API (`prisma migrate deploy`); o `import-worker`
  só sobe depois da API saudável.
- Importações: a API só enfileira (`IMPORT_WORKER=external`); o `import-worker`
  (mesma imagem, `node dist/worker.js`) lê os arquivos, com até 60 s por arquivo.
- **Atualizando um servidor que já rodava a versão com root:** o volume `ml-data`
  foi criado pelo root, e o ML agora roda como uid 1000. Uma vez, antes do
  `make prod-up`: `docker run --rm -v gotardo-prod_ml-data:/data alpine chown -R 1000:1000 /data`
  (sem isso o ML não grava as regras aprendidas; a API segue sem sugestões).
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
`unhealthy` em `make prod-ps` / `docker ps` quando o último backup falhou ou
quando o último sucesso tem mais de `BACKUP_SCHEDULE_HOURS` + 2 horas. O motivo
aparece em `docker inspect --format '{{json .State.Health}}' <container do backup>`.
O primeiro backup roda quando o container sobe (`start_period` de 15 min). Com o
serviço no ar, `make prod-backup` roda dentro dele e atualiza esse estado: depois
de consertar a causa de uma falha, um backup manual bem-sucedido o deixa
`healthy` de novo (em até 1 min), sem reiniciar o container. Com o serviço
parado, ele roda num container avulso.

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
