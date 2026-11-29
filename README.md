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

- Três modos, conforme o `DOMAIN` e o alvo do `make`:
  - **domínio público** (`make prod-up`): `DOMAIN` é um nome com DNS apontado para o servidor, e
    o Caddy emite o certificado pelo Let's Encrypt (`deploy/caddy/Caddyfile`);
  - **Tailscale** (`make prod-up-tailscale`): `DOMAIN` é o nome `.ts.net` da máquina; o mesmo
    `Caddyfile`, com o certificado pedido ao Tailscale do host (`compose.prod.tailscale.yaml`).
    Ver "Alfa com HTTPS pelo Tailscale", abaixo;
  - **HTTP local** (`make prod-up-local`): sem certificado, com `deploy/caddy/Caddyfile.local`
    (`compose.prod.local.yaml`); `DOMAIN` é o IP ou o nome do servidor na rede.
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

### Alfa com HTTPS pelo Tailscale (acesso pela internet)

O Tailscale cria uma rede privada (a **tailnet**) entre os aparelhos autorizados. Com ele, a alfa
fica acessível pela internet só para quem você autorizar, em `https://alfa.<sua-tailnet>.ts.net`,
com certificado válido, sem abrir porta no roteador. O certificado é emitido e renovado sozinho:
o Caddy o pede ao Tailscale do servidor.

Quem tem acesso:

| Quem | Como entra | Conta no limite do plano grátis | O que alcança |
| --- | --- | --- | --- |
| Você | dono da tailnet | sim | tudo, inclusive SSH no servidor |
| Família | convidada para a sua tailnet | sim (até 6 usuários no total) | só o app (portas 80 e 443 do servidor) |
| Quem ajuda a testar e desenvolver | recebe **só o servidor** compartilhado | não | só o app (portas 80 e 443 do servidor) |

O plano grátis (Personal) do Tailscale é para uso não comercial.

Antes de começar:
- Faça a seção inteira de uma vez, na ordem. Cada passo diz o que você deve ver.
- Se esta for também a primeira subida desta versão no servidor, siga antes as notas de deploy da
  versão (no PR): backup, `chown` do `ml-data` (a nota "Atualizando um servidor que já rodava a
  versão com root", acima) e o resto.
- Você vai precisar:
  - do terminal do servidor da alfa, com `sudo`, na pasta do projeto (onde fica o `.env`);
  - de uma conta para entrar no Tailscale (Google, Microsoft, GitHub, Apple ou passkey). A conta
    que entra primeiro cria a tailnet e vira a dona (Owner);
  - do painel do Tailscale no navegador: <https://login.tailscale.com/admin>.

Nos comandos abaixo, a pasta do projeto no servidor aparece como `~/Gotardo-Financas`. Se a sua
for outra, troque nos comandos `cd`.

#### Parte 1. Instalar o Tailscale no servidor

**1.1. Backup.** Entre na pasta do projeto e faça um backup:

```sh
cd ~/Gotardo-Financas
make prod-backup
```

Deve terminar com uma linha `[backup] ok: db/daily/...` (o nome do arquivo e o tamanho).

**1.2. Instalar.** O script oficial detecta a distribuição (Ubuntu, Debian, Fedora e outras) e
instala o pacote:

```sh
curl -fsSL https://tailscale.com/install.sh | sh
```

**1.3. Ligar o serviço e deixá-lo subir junto com o servidor:**

```sh
sudo systemctl enable --now tailscaled
systemctl is-active tailscaled
```

O segundo comando deve mostrar `active`.

**1.4. Entrar na conta e dar o nome `alfa` à máquina:**

```sh
sudo tailscale up --hostname=alfa
```

- O comando mostra um endereço `https://login.tailscale.com/a/...`. Abra esse endereço no
  navegador de qualquer computador, entre com a sua conta e autorize a máquina.
- O comando termina sozinho quando a máquina estiver autorizada.
- Use um nome neutro, como `alfa`. Ele aparece no endereço do app e fica registrado em logs
  públicos de certificados. Nunca ponha nele nome de pessoa ou outro dado sensível.

**1.5. Conferir e anotar o IP Tailscale do servidor:**

```sh
tailscale status
tailscale ip -4
ls -l /var/run/tailscale/tailscaled.sock
```

- O `tailscale status` mostra uma linha com o nome `alfa`.
- O `tailscale ip -4` mostra um IP que começa com `100.`. **Anote esse IP**: ele entra na política
  de acesso (Parte 4).
- O `ls` tem de mostrar o arquivo `tailscaled.sock`. É por ele que o Caddy pega o certificado. Se
  ele não existir, o `make prod-up-tailscale` recusa subir.

#### Parte 2. Configurar o painel do Tailscale

**2.1. Ligar o MagicDNS e os certificados HTTPS.** Abra a página **DNS** do painel:
<https://login.tailscale.com/admin/dns>.
1. Se aparecer o botão **Enable MagicDNS**, clique nele. Nas tailnets novas, o MagicDNS já vem
   ligado.
2. Na seção **HTTPS Certificates**, clique em **Enable HTTPS**.
3. Confirme o aviso de que os nomes das máquinas e o nome da tailnet vão para um registro público.

**2.2. Impedir que a chave do servidor vença.** Sem isso, depois de 180 dias o servidor sai da
tailnet e ninguém mais acessa a alfa até você entrar de novo.
1. Abra a página **Machines**: <https://login.tailscale.com/admin/machines>.
2. Na linha da máquina `alfa`, clique no menu `…` à direita.
3. Clique em **Disable Key Expiry**.

**2.3. Pegar o endereço completo do servidor.** No terminal do servidor:

```sh
cd ~/Gotardo-Financas
TS_NAME=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
echo "$TS_NAME"
```

- Deve aparecer algo como `alfa.tail1a2b3c.ts.net`. Esse é o endereço do app.
- Se o servidor não tiver `python3`: na página **Machines**, clique em `alfa`. O endereço completo
  aparece na página da máquina. Depois rode `TS_NAME=alfa.tail1a2b3c.ts.net`, com o seu endereço.
- Faça a Parte 3 **no mesmo terminal**: ela usa a variável `TS_NAME`.

#### Parte 3. Subir a alfa com HTTPS

**3.1. Guardar uma cópia do `.env` atual**, para poder voltar (veja "Voltar ao HTTP" no fim):

```sh
cp .env ~/gotardo-env-antes-tailscale
chmod 600 ~/gotardo-env-antes-tailscale
```

A cópia fica fora da pasta do projeto porque tem senhas.

**3.2. Trocar o `DOMAIN` e tirar a ponte do cookie:**

```sh
sed -i "s/^DOMAIN=.*/DOMAIN=$TS_NAME/" .env
sed -i '/^AUTH_COOKIE_INSECURE=/d' .env
grep -E '^(DOMAIN|AUTH_COOKIE_INSECURE)=' .env
```

O `grep` deve mostrar **uma linha só**: `DOMAIN=alfa.tail1a2b3c.ts.net`, com o seu endereço, sem
`https://` e sem ponto no fim.

**3.3. Parar a stack em HTTP e subir a stack com HTTPS.** Os dados ficam nos volumes do Docker.
Nada é apagado.

```sh
make prod-down
make prod-up-tailscale
make prod-ps
```

Rode o `make prod-ps` de novo até todos os serviços aparecerem `healthy`. Isso leva de 1 a 2
minutos. O `caddy` e o `import-worker` não têm healthcheck: neles aparece só `Up`.

**3.4. Testar.** No servidor:

```sh
curl -sS -o /dev/null -w '%{http_code}\n' "https://$TS_NAME/api/v1/health"
```

- Deve mostrar `200`. O primeiro acesso pode levar alguns segundos, enquanto o Caddy pega o
  certificado.
- Se o servidor não encontrar o nome, faça o teste no seu computador com o Tailscale ligado
  (Parte 5): abra `https://alfa.tail1a2b3c.ts.net` no navegador.
- Se der erro de certificado, veja os logs do Caddy:

  ```sh
  docker compose -f compose.prod.yaml -f compose.prod.tailscale.yaml logs caddy | tail -n 50
  ```

  Confira também se o **Enable HTTPS** do passo 2.1 ficou ligado.

#### Parte 4. Política de acesso

Faça isto **antes** de convidar alguém. A política padrão do Tailscale libera tudo entre todos, e
isso inclui o SSH do servidor para quem receber o compartilhamento.

1. Abra a página **Access controls**: <https://login.tailscale.com/admin/acls>.
2. Clique em **JSON editor**.
3. Copie o conteúdo que está lá para um arquivo no seu computador, como cópia de segurança.
4. Apague tudo e cole o conteúdo de `deploy/tailscale/policy.hujson`, deste repositório.
5. Troque `100.x.y.z` pelo IP que você anotou no passo 1.5.
6. Salve.
7. Confira na aba **Preview rules**: escolha um usuário da família. Ele deve alcançar só `alfa`,
   nas portas 80 e 443.

Para desfazer uma mudança na política, use a página **Configuration logs** do painel. Ela permite
voltar o arquivo a uma data e hora anteriores.

#### Parte 5. Família (convite para a sua tailnet)

**Você**, para cada pessoa:
1. Abra a página **Users**: <https://login.tailscale.com/admin/users>.
2. Clique em **Invite external users**.
3. Escolha um dos jeitos:
   - Digite o e-mail da pessoa e clique em **Invite**.
   - Ou abra a aba **Copy invite link**, escolha o papel **Member**, clique em
     **Generate & copy invite link** e mande o link para a pessoa.

**A pessoa da família:**
1. Abre o convite no navegador e entra com uma conta (Google, Microsoft, Apple, GitHub ou
   passkey).
2. Instala o app do Tailscale no aparelho:
   - Android: Google Play, app "Tailscale";
   - iPhone: App Store, app "Tailscale". Na primeira vez, o iPhone pede para permitir uma
     configuração de VPN: permita;
   - Windows ou macOS: <https://tailscale.com/download>.
3. Abre o app do Tailscale, entra com a **mesma conta** do convite e deixa a conexão ligada.
4. Abre no navegador `https://alfa.tail1a2b3c.ts.net`, com o endereço do passo 2.3.
5. Entra no app. Para participar da família dentro do app, use o convite da página **Família**,
   como hoje.

#### Parte 6. Quem ajuda a testar e desenvolver (compartilhamento só do servidor)

Essas pessoas não entram na sua tailnet. Você compartilha só a máquina `alfa`. Elas não contam no
limite de usuários e não veem nenhum outro aparelho seu. O servidor compartilhado também não
consegue abrir conexões para os aparelhos delas.

**Você**, para cada pessoa:
1. Abra a página **Machines**: <https://login.tailscale.com/admin/machines>.
2. Na linha da máquina `alfa`, clique no menu `…` e em **Share**.
3. Escolha um dos jeitos:
   - Aba **Share by email**: digite o e-mail da pessoa e clique em **Share**.
   - Ou aba **Copy invite link**: clique em **Copy share link** e mande o link só para essa
     pessoa. Deixe **Reusable link** desligado: assim, cada link serve para uma pessoa só.
     Trate o link como uma senha. Um link não usado vence em 30 dias.

**A pessoa que vai ajudar:**
1. Cria uma conta grátis no Tailscale com qualquer login. A conta não precisa usar o e-mail do
   convite. Quem cria a conta já é dona (Owner) da própria tailnet, e é isso que o Tailscale exige
   para aceitar o compartilhamento.
2. Instala o app do Tailscale no aparelho que vai usar (mesmos links da Parte 5) e entra com essa
   conta.
3. Abre o link de compartilhamento no navegador e aceita.
4. Abre `https://alfa.tail1a2b3c.ts.net` com o **endereço completo**. Em máquina compartilhada, o
   nome curto (`alfa`) não funciona.
5. Cria uma família própria no app, **só com dados fictícios**. Cada família fica isolada das
   outras, mas tudo fica guardado no servidor e nos backups.

Para tirar o acesso de alguém: página **Machines**, máquina `alfa`, menu `…`, e revogue o
compartilhamento dessa pessoa.

#### Parte 7. Depois da troca

- O endereço mudou do IP para o nome `.ts.net`, então todos entram de novo no app uma vez.
- Quem tinha o app instalado no celular pelo endereço antigo remove esse atalho e instala de novo
  pelo endereço novo, no menu do navegador: "Instalar app" ou "Adicionar à tela inicial".
- O modo offline passa a funcionar na alfa, porque o navegador só ativa o service worker em
  HTTPS.
- Se mais tarde a família quiser usar o app em casa sem o Tailscale, isso pede outra solução de
  HTTPS. Converse antes de mexer.

#### Voltar ao HTTP (se precisar)

```sh
cd ~/Gotardo-Financas
cp ~/gotardo-env-antes-tailscale .env
make prod-down
make prod-up-local
```

A alfa volta para `http://<IP do servidor>`, com a ponte do cookie. O Tailscale continua instalado
e não atrapalha.

#### Problemas comuns

| Sintoma | O que conferir |
| --- | --- |
| `make prod-up-tailscale` recusa subir | O `DOMAIN` do `.env` termina em `.ts.net` (passo 3.2)? O `ls -l /var/run/tailscale/tailscaled.sock` mostra o arquivo (passo 1.5)? |
| Erro de certificado no navegador | **Enable HTTPS** ligado (2.1)? Logs do Caddy (3.4)? |
| A pessoa não abre o endereço | O app do Tailscale está ligado no aparelho dela? Ela aceitou o convite ou o compartilhamento? Está usando o endereço completo? A política (Parte 4) tem o IP certo? |
| Ninguém acessa, e o servidor aparece desconectado no painel | Rode `tailscale status` no servidor. Se a chave venceu, faça o passo 2.2. Se o servidor não voltar, rode `sudo tailscale up --hostname=alfa` e autorize de novo |
| Entrou, mas a sessão cai a cada 15 minutos | O navegador está em `http://` em vez de `https://`? |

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
