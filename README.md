# DM Logística

Sistema de recebimento de lotes, conferência item a item e estoque por **unidade individual**, para mercadorias compradas em lotes (devoluções de e-commerce, itens em geral).

**Endereço:** https://dm-logistica.pages.dev (depois de ligar o repositório ao Cloudflare: veja `docs/HOSPEDAGEM.md`)

## Fluxo

1. **Lote.** Cadastre o lote com fornecedor, datas, valor pago e fator de custo (padrão 0,34).
2. **Planilha.** Importe o Excel do fornecedor. O sistema reconhece as colunas e mostra totais e erros antes de gravar.
   - Importar **não** coloca nada em estoque: gera apenas a lista de **itens previstos**.
   - Os paletes são criados a partir da coluna **DESTINO**, com o código `LOTE-838-P01` e seguintes.
   - Se a planilha tiver uma aba com a rua de cada destino (ex.: aba "Gaylord"), a localização também é aproveitada.
   - O mesmo arquivo não pode ser importado duas vezes.
3. **Conferência 1 a 1.** O operador abre um palete e bipa o código, usa a câmera ou digita parte da descrição.
   - O sistema mostra **Identificador, Destino, Descrição, Categoria e Valor sugerido**, e o operador confirma.
   - Cada confirmação gera um código interno exclusivo (`GAMA-000001`), salvo na hora, e o item vai para a **quarentena**.
   - O palete pode ser pausado e retomado, inclusive por outra pessoa.
   - Itens fora da planilha entram por um cadastro rápido, sem sair da tela.
4. **Quarentena.** O item recebe uma classificação de A a D ("aguardando teste" até ser avaliado) e pode ter pendências (falta carregador, não liga…).
   - Só é liberado para venda se for **A, B ou C** e não tiver pendência aberta.
5. **Encerramento.** O relatório do lote mostra previstos × recebidos, faltantes, excedentes, classes, situação e valores.

Todas as ações registram quem fez, quando e por quê.

## Perfis

Um usuário pode acumular funções. As permissões são a soma delas.

| Função | Pode |
|---|---|
| Administrador | tudo, inclusive usuários e configurações |
| Gestor | lotes, importar, conferir, classificar, liberar, endereçar, ver custos, desfazer recebimentos |
| Operador de recebimento | conferir e receber |
| Operador de triagem | testar e classificar |
| Estoquista | endereçar |

Quem não tem a permissão "ver custos" não recebe valores financeiros nem pela API.

## Tecnologia

- **Front-end:** HTML, CSS e JavaScript puros em `app/`. Não há etapa de build. A planilha .xlsx é lida no próprio navegador.
- **API:** Cloudflare Pages Functions (`functions/` → `server/`).
- **Banco:** Cloudflare D1 / SQLite (`db/schema.sql`).
- **Celular:** PWA instalável. Há também um APK Android de teste e a configuração do Capacitor para as lojas (`docs/LOJAS.md`).

```
app/            telas (o que vai para o navegador)
functions/      ponto de entrada da API no Cloudflare
server/         regras de negócio da API
db/schema.sql   estrutura do banco
dev/            servidor local e testes (Node 22.5+, sem dependências)
```

## Desenvolvimento

```bash
npm run dev   # http://localhost:8788
npm test
```

## Próximas etapas (descritivo da Fase 01)

- [ ] Banco de peças das caixas aleatórias com vínculo peça → unidade (etapa 07)
- [ ] Central de recuperação com análise de viabilidade e aprovação de compras (etapa 07)
- [ ] Matriz de precificação por categoria × classe e aprovação de preços (etapa 08)
- [ ] Etiqueta comercial definitiva com preço. A etiqueta provisória da quarentena já existe (etapa 09)
- [ ] Cadastro estruturado de endereços (unidade/setor/corredor/prateleira/nível). Hoje o endereço é texto livre e fica no histórico (etapa 10)
- [ ] Fotos das unidades e pendências (Cloudflare R2)
