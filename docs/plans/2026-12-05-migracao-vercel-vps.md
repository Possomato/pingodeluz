# Migração Vercel → VPS (Hostinger + Dokploy) — Plano de Implementação

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans para implementar este plano tarefa por tarefa.

**Goal:** Tirar `pingodeluz.com` da Vercel e servir a loja da VPS `srv2240655` pelo Dokploy, com `https://pingodeluz.com` como endereço oficial.

**Architecture:** O Next continua como está; só muda quem o hospeda. A imagem Docker (`output: 'standalone'`) é **buildada no GitHub Actions**, nunca na VPS, e publicada no GHCR. O Dokploy puxa a imagem pronta e roda como serviço do Swarm, e o Traefik dele cuida do domínio e do HTTPS. O cron da Vercel vira um *Schedule* do Dokploy.

**Tech Stack:** Next.js 16.2.6 (standalone), Docker (`node:24-alpine`), GitHub Actions + GHCR, Dokploy v0.31.8 (Swarm + Traefik), Hostinger KVM 1.

**Contexto da VPS:** `/Users/espanhafacil/infra-vps/VPS.md` — IP `189.12.101.188`, Ubuntu 24.04, **1 vCPU / 3.8 GiB + 4 GiB swap**, Dokploy em `https://painel.pingodeluz.com`, firewall do hPanel com 80/443 liberadas. A mesma VPS vai receber n8n, Postgres, Redis, scraper e ~5 sites Next.

---

## Decisões e por quê

| Decisão | Motivo |
|---|---|
| **Manter o Next** | Nada no código usa `@vercel/*`. A Vercel só hospeda. Reescrever arriscaria checkout e login sem ganho para o cliente. |
| **Build no GitHub Actions, não na VPS** | Com 1 vCPU, um `next build` na VPS (≈1,5–2 GB de RAM, CPU a 100% por minutos) degrada tudo que já roda lá. O próprio `VPS.md` recomenda isso. |
| **Imagem no GHCR (privada)** | Já é GitHub. O Dokploy autentica com um token de leitura. |
| **Traefik do Dokploy em vez de Caddy/nginx** | Ele já está nas portas 80/443. Não buffera respostas (o streaming do App Router funciona) e não tem limite de corpo por padrão (os uploads de 10 MB do admin passam). |
| **Limite de memória no container** | A VPS é compartilhada: um vazamento na loja não pode derrubar o n8n nem os outros sites. |
| **Segredos só em tempo de execução** | `NEXT_PUBLIC_*` são embutidas no JS no build, então entram como build-args (já são públicas). Chaves de servidor (`SUPABASE_SERVICE_ROLE_KEY`, `MERCADOPAGO_*`, `CRON_SECRET`, `INSTAGRAM_ACCESS_TOKEN`) ficam **só** no Dokploy e nunca entram na imagem. |

## O que a Vercel faz hoje e quem assume

| Hoje na Vercel | Na VPS |
|---|---|
| Build + deploy a cada push na `main` | GitHub Actions builda → GHCR → webhook de deploy do Dokploy |
| HTTPS | Traefik do Dokploy (Let's Encrypt), igual ao `painel.pingodeluz.com` |
| Cron `0 6 * * *` UTC → `/api/cron/expire-orders` | *Schedule* do Dokploy `expire-orders`, `0 6 * * *` UTC |
| Variáveis de ambiente | Aba *Environment* da aplicação no Dokploy (runtime) + secrets do GitHub (build) |
| Otimização de imagem (`next/image`) | `sharp` dentro da imagem (versão musl, já é dependência opcional do Next) |
| Logs | Aba *Logs* do Dokploy / `sudo docker service logs` |
| Voltar versão | Redeploy de uma tag anterior (`:sha`) no Dokploy |

---

## Parte A — Código (no repositório, Claude faz)

### Tarefa 1: Saída standalone

**Files:** Modify `next.config.ts`

**Step 1:** Adicionar `output: "standalone"` ao `nextConfig`.

**Step 2:** `npm run build` → existe `.next/standalone/server.js`.

**Step 3:** `npm run typecheck && npm run lint && npm run test:unit` → verde.

**Step 4: Commit** — `build: gera saída standalone para self-hosting`

### Tarefa 2: Dockerfile

**Files:** Create `Dockerfile`, `.dockerignore`

**`.dockerignore`**

```
.git
.next
.vercel
node_modules
test-results
tests
docs
supabase
.env*
!.env.example
```

**`Dockerfile`**

```dockerfile
# syntax=docker/dockerfile:1
FROM node:24-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Embutidas no JS do navegador: precisam existir no build. São públicas por definição.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY
ARG NEXT_PUBLIC_STORE_LEGAL_NAME
ARG NEXT_PUBLIC_STORE_CNPJ
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S -g 1001 nodejs && adduser -S -u 1001 -G nodejs nextjs
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "server.js"]
```

**Step 1:** Build local para conferir (Mac Apple Silicon → forçar amd64, que é a arquitetura da VPS):

```bash
docker build --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=... --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=... \
  --build-arg NEXT_PUBLIC_SITE_URL=http://localhost:3001 \
  -t pingodeluz:local .
docker run --rm -p 3001:3000 --env-file .env.local pingodeluz:local
```

**Step 2:** Abrir `http://localhost:3001`: home, página de produto (a imagem otimizada carrega), login por código, `/admin` redireciona sem sessão. `docker inspect --format '{{.State.Health.Status}}'` → `healthy`.

**Step 3:** Conferir que nenhum segredo entrou na imagem: `docker history --no-trunc pingodeluz:local | grep -iE 'service_role|APP_USR|CRON'` → vazio.

**Step 4: Commit** — `build: Dockerfile multi-stage para a VPS`

### Tarefa 3: Pipeline no GitHub Actions

**Files:** Create `.github/workflows/deploy.yml`

```yaml
name: deploy
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  packages: write

concurrency:
  group: deploy-producao
  cancel-in-progress: false

jobs:
  build-push-deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npm run typecheck && npm run lint && npm run test:unit

      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - uses: docker/build-push-action@v6
        with:
          context: .
          platforms: linux/amd64
          push: true
          tags: |
            ghcr.io/possomato/pingodeluz:latest
            ghcr.io/possomato/pingodeluz:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max
          build-args: |
            NEXT_PUBLIC_SUPABASE_URL=${{ vars.NEXT_PUBLIC_SUPABASE_URL }}
            NEXT_PUBLIC_SUPABASE_ANON_KEY=${{ vars.NEXT_PUBLIC_SUPABASE_ANON_KEY }}
            NEXT_PUBLIC_SITE_URL=https://pingodeluz.com
            NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY=${{ vars.NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY }}
            NEXT_PUBLIC_STORE_LEGAL_NAME=${{ vars.NEXT_PUBLIC_STORE_LEGAL_NAME }}
            NEXT_PUBLIC_STORE_CNPJ=${{ vars.NEXT_PUBLIC_STORE_CNPJ }}

      - name: Disparar deploy no Dokploy
        if: ${{ vars.DOKPLOY_ENABLED == 'true' }}
        run: curl -fsS -X POST "${{ secrets.DOKPLOY_DEPLOY_WEBHOOK }}"
```

Notas:
- `NEXT_PUBLIC_*` vão em **Variables** do repositório (são públicas). O webhook do Dokploy vai em **Secrets**.
- `DOKPLOY_ENABLED` permite mergear o workflow antes de a aplicação existir no Dokploy: até ligar, ele só builda e publica.
- Se o repositório for privado e passar da cota de minutos do Actions, o cache `type=gha` mantém os builds em ~2–3 min.

**Commit** — `ci: builda a imagem no Actions e publica no GHCR`

### Tarefa 4: Tirar as referências à Vercel

**Files:**
- Modify `src/app/api/cron/expire-orders/route.ts:6-9` — o comentário passa a dizer que o agendamento é um *Schedule* do Dokploy que envia `Authorization: Bearer $CRON_SECRET`.
- Modify `.env.example` — comentário do `CRON_SECRET` no mesmo sentido.
- Modify `README.md` — seção de deploy: Actions → GHCR → Dokploy, com link para este plano.
- Delete `vercel.json`.

**Commit** — `chore: remove amarras da Vercel`

---

## Parte B — Dokploy (dono faz no painel; Claude pode guiar)

### Tarefa 5: Acesso do Dokploy ao GHCR

1. GitHub → Settings → Developer settings → **Fine-grained / classic token** com só `read:packages`.
2. Dokploy → *Settings → Registry* → adicionar `ghcr.io`, usuário `Possomato`, senha = token.

### Tarefa 6: Criar a aplicação

Dokploy → novo projeto `pingodeluz` → *Application*:

| Campo | Valor |
|---|---|
| Source | **Docker** — `ghcr.io/possomato/pingodeluz:latest`, registry do passo anterior |
| Environment | `SUPABASE_SERVICE_ROLE_KEY`, `PAYMENT_PROVIDER=mercadopago`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `CRON_SECRET`, `INSTAGRAM_ACCESS_TOKEN` + repetir as `NEXT_PUBLIC_*` (o código do servidor também as lê via `process.env`). Valores de **Production** da Vercel: `vercel env pull .env.prod --environment=production`, colar no Dokploy e apagar o arquivo local. |
| Advanced → Resources | Memory limit **768 MB**, reservation 256 MB; CPU limit 0.75 |
| Advanced → Swarm | Update config `order: start-first` (sobe o novo antes de matar o velho, o que dá deploy sem queda); Restart policy `on-failure` |
| Deployments | Copiar a **Webhook URL** → secret `DOKPLOY_DEPLOY_WEBHOOK` no GitHub; variável `DOKPLOY_ENABLED=true` |

**Não publicar porta no host.** A porta 3000 do host já é o painel do Dokploy. O Traefik fala com o container pela rede interna.

### Tarefa 7: Cron

Dokploy → aplicação → *Schedules* → novo:

| Campo | Valor |
|---|---|
| Nome | `expire-orders` |
| Cron | `0 6 * * *`, timezone UTC (= 03:00 em Brasília, o mesmo horário de antes) |
| Shell | `sh` |
| Comando | `wget -qO- --header="Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/expire-orders` |

Rodar uma vez com *Run now* → o log mostra `{"expired":N}`.

> Se a versão do Dokploy não oferecer *Schedules* por aplicação, usar um workflow agendado no GitHub Actions (`on: schedule: - cron: '0 6 * * *'`) com `curl` em `https://pingodeluz.com/api/cron/expire-orders` e o secret `CRON_SECRET`.

---

## Parte C — Troca de domínio

O site ainda não tem clientes, então a troca é direta, sem ensaio em domínio provisório nem período de convivência com a Vercel.

**Endereço oficial: `https://pingodeluz.com`** (sem `www`). É o mesmo valor de `NEXT_PUBLIC_SITE_URL` no build.

### Tarefa 8: Apontar e publicar

1. Dokploy → *Domains* da aplicação:
   - `pingodeluz.com`, container port `3000`, HTTPS com Let's Encrypt.
   - `www.pingodeluz.com`, mesmo container, com *Redirect* para `https://pingodeluz.com` (preset "to non-www"), para quem digitar com `www`.
2. DNS: `@` → `A 189.12.101.188` e `www` → `A 189.12.101.188`, removendo os registros da Vercel. **Não mexer** em MX, SPF, DKIM, DMARC nem nos registros do Resend.
3. Acompanhar o certificado: `sudo docker service logs -f dokploy-traefik`. Se falhar por propagação do DNS, esperar alguns minutos e clicar em *Redeploy*.
4. Na Vercel, remover o domínio e apagar o projeto. Apagar `vercel.json` (Tarefa 4) e a pasta local `.vercel/`.

Não muda nada, porque o domínio é o mesmo: o webhook do Mercado Pago (`https://pingodeluz.com/api/webhooks/mercadopago`), o Site URL e os Redirects do Supabase e o Google OAuth. Vale conferir uma vez que os três estão mesmo com `https://pingodeluz.com`, sem `www`.

---

## Parte D — Verificação

| Checagem | Como |
|---|---|
| HTTPS e redirect | `curl -I http://pingodeluz.com` → redirect para https; `curl -I https://www.pingodeluz.com` → redirect para `https://pingodeluz.com/` |
| Headers de segurança | `curl -sI https://pingodeluz.com \| grep -iE 'x-frame\|x-content-type\|referrer'` |
| Login por código e Google | Entrar e sair nos dois fluxos |
| **Compra real** | Pix de valor baixo → webhook chega (logs do Dokploy, filtrar `webhook`) → pedido pago no admin → estorno |
| Cartão | Campos seguros do Mercado Pago carregam no checkout |
| Admin | Upload de imagem de produto perto de 10 MB |
| Deploy contínuo | Push trivial na `main` → Actions verde → Dokploy troca o container |
| Cron | No dia seguinte, o log do Schedule mostra execução às 03:00 |
| Memória | `sudo docker stats --no-stream` depois de 24 h: a loja bem abaixo de 768 MB |

Se algo quebrar depois de um deploy: Dokploy → trocar a imagem para `ghcr.io/possomato/pingodeluz:<sha-anterior>` → *Deploy*.

## Operação contínua (checklist do dono)

- **Fechar a porta 3000** (pendência já listada no `VPS.md`): remover a regra 5 do firewall do hPanel e a regra do UFW. O painel já responde em `painel.pingodeluz.com`.
- **Monitor de uptime externo** (UptimeRobot ou Better Stack) em `https://pingodeluz.com`: ninguém mais avisa se cair.
- **Backups:** os dados da loja estão no Supabase (considerar o plano Pro pelo backup diário). Do lado da VPS, a loja não tem volume: basta exportar as variáveis do Dokploy para um cofre de senhas. A pendência de backup para o R2 do `VPS.md` vale para os outros serviços.
- **Capacidade:** a loja é o serviço com dinheiro passando. Se o n8n ou os outros sites começarem a usar swap de forma constante, é hora de subir para o KVM 2, não de cortar a memória da loja.
- Se a memória do `sharp` crescer com o tempo, adicionar `MALLOC_ARENA_MAX=2` no Environment (no Alpine/musl é raro).

## Supabase sem pausar (plano grátis)

O plano grátis pausa o projeto depois de 7 dias sem atividade, e isso aconteceu em 2026-12-05. Decisão: continuar no Supabase grátis, sem migrar o banco para a VPS.

- O Schedule `expire-orders` chama `expire_pending_orders` no banco todo dia, o que conta como atividade. **Depende de `CRON_SECRET` estar preenchido no Dokploy**: sem ele, a rota responde 401 antes de tocar o banco e o projeto volta a pausar.
- Conferir de vez em quando o log do Schedule: precisa mostrar `{"expired":N}`, não `Unauthorized`.
- O plano grátis não faz backup. Próximo passo: `pg_dump` diário agendado no Dokploy.
- Quando a loja faturar, avaliar o Supabase Pro (US$ 25/mês: não pausa e faz backup diário).

## Fora de escopo

CDN ou Cloudflare na frente, múltiplas réplicas, staging e Supabase self-hosted.
