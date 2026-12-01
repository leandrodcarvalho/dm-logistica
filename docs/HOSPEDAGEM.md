# Hospedagem — Cloudflare (plano gratuito)

| Peça | Onde | Custo |
|---|---|---|
| Site + API | Cloudflare Pages (pasta `app/` + `functions/`) | Grátis |
| Banco de dados | Cloudflare D1 `dm-logistica` (já criado, estrutura aplicada) | Grátis (5 GB) |

O banco **não pausa por inatividade**. Para um grupo pequeno de usuários, os limites gratuitos sobram com folga.

## Ligar o repositório (uma vez, cerca de 3 minutos)

1. No painel do Cloudflare, abra **Workers & Pages → Create → Pages → Connect to Git**.
2. Autorize o GitHub e escolha o repositório **leandrodcarvalho/dm-logistica**.
3. Configure:
   - **Project name:** `dm-logistica`. Com esse nome, o endereço fica `https://dm-logistica.pages.dev`.
   - **Production branch:** `main`
   - **Framework preset:** None
   - **Build command:** deixe vazio
   - **Build output directory:** `app`
4. Clique em **Save and Deploy**.

O arquivo `wrangler.toml` já liga o banco D1 ao projeto, com o binding `DB`. Não é preciso configurar nada no painel.

Depois disso, cada push na `main` publica sozinho. Branches geram endereços de pré-visualização.

## Primeiro acesso

Abra o endereço do site logo após o primeiro deploy. Com o banco vazio, a tela de login vira **"Primeiro acesso"**, e quem preencher essa tela cria o **administrador**. Faça isso imediatamente.

A partir daí, o administrador cria os demais usuários no menu **Usuários**. Cada um troca a senha provisória no primeiro login.

## Backup

O D1 guarda automaticamente 30 dias de histórico (*Time Travel*). Pelo painel (**D1 → dm-logistica → Time Travel**) dá para restaurar o banco a qualquer minuto desse período.

Para levar uma cópia para fora:

```bash
npx wrangler d1 export dm-logistica --remote --output backup.sql
```

## Rodar no computador (sem Cloudflare)

Requer Node 22.5 ou mais novo, sem `npm install`:

```bash
npm run dev    # http://localhost:8788 — banco local em dev/local.sqlite
npm test       # testes da API
```

## Alterações futuras no banco

Os comandos de `db/schema.sql` usam `IF NOT EXISTS`, então podem ser executados de novo sem perder dados. Para colunas novas, crie um arquivo em `db/` com o `ALTER TABLE` e execute com:

```bash
npx wrangler d1 execute dm-logistica --remote --file db/<arquivo>.sql
```
