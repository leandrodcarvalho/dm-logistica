-- =====================================================================
-- DM Logística — banco de dados (Cloudflare D1 / SQLite)
-- Fase 01: lotes, importação da planilha, conferência 1 a 1, unidades
-- individuais, quarentena, pendências. Estrutura preparada para
-- precificação, etiquetas, endereçamento, transferências e vendas.
-- Idempotente: pode ser executado de novo sem perder dados.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- ---------- Configurações gerais (chave/valor) ----------
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
INSERT OR IGNORE INTO config (chave, valor) VALUES
  ('fator_custo_padrao', '0.34'),
  ('prefixo_codigo', 'GAMA'),
  ('motivos_pendencia', '["Falta carregador","Falta controle remoto","Falta fonte de alimentação","Falta tampa","Falta parafusos","Produto não liga","Tela quebrada","Motor com defeito","Necessita de equipamento para teste","Produto não identificado"]');

-- ---------- Usuários, funções e sessões ----------
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,              -- pbkdf2$iteracoes$salt$hash
  funcoes TEXT NOT NULL DEFAULT '["recebimento"]', -- JSON: um usuário pode ter várias funções
  ativo INTEGER NOT NULL DEFAULT 1,
  trocar_senha INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira_em TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS sessoes_usuario_idx ON sessoes(usuario_id);

-- ---------- Fornecedores ----------
CREATE TABLE IF NOT EXISTS fornecedores (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
  documento TEXT,
  contato TEXT,
  telefone TEXT,
  email TEXT,
  observacoes TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- Lotes ----------
CREATE TABLE IF NOT EXISTS lotes (
  id INTEGER PRIMARY KEY,
  numero TEXT NOT NULL UNIQUE COLLATE NOCASE,
  fornecedor_id INTEGER REFERENCES fornecedores(id),
  data_aquisicao TEXT,
  data_recebimento TEXT,
  valor_original REAL,                   -- valor informado pelo fornecedor (se vazio, usa a soma da planilha)
  valor_pago REAL,
  fator_custo REAL NOT NULL DEFAULT 0.34,
  qtd_paletes INTEGER,
  qtd_caixas INTEGER,
  qtd_prevista INTEGER,
  frete_despesas REAL NOT NULL DEFAULT 0,
  responsavel TEXT,
  observacoes TEXT,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','em_conferencia','encerrado')),
  validado_financeiro INTEGER NOT NULL DEFAULT 0,
  encerrado_em TEXT,
  criado_por INTEGER REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- Importações da planilha do fornecedor ----------
CREATE TABLE IF NOT EXISTS importacoes (
  id INTEGER PRIMARY KEY,
  lote_id INTEGER NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
  arquivo_nome TEXT NOT NULL,
  arquivo_hash TEXT NOT NULL,            -- SHA-256 do arquivo: impede importar o mesmo arquivo duas vezes
  aba TEXT,
  mapeamento TEXT NOT NULL,              -- JSON: coluna da planilha -> campo do sistema
  cabecalho TEXT,                        -- JSON com os nomes originais das colunas
  total_linhas INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'carregando' CHECK (status IN ('carregando','concluida','cancelada')),
  criado_por INTEGER REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS importacoes_hash_ativa ON importacoes(arquivo_hash) WHERE status <> 'cancelada';

-- ---------- Paletes, gaylords e caixas aleatórias ----------
CREATE TABLE IF NOT EXISTS paletes (
  id INTEGER PRIMARY KEY,
  lote_id INTEGER NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
  codigo TEXT NOT NULL UNIQUE,           -- LOTE-838-P01 / LOTE-838-CAIXA-001
  tipo TEXT NOT NULL DEFAULT 'palete' CHECK (tipo IN ('palete','caixa')),
  referencia TEXT,                       -- DESTINO da planilha (ex.: REXP3_4632965206)
  localizacao TEXT,                      -- rua/endereço onde o palete está
  status TEXT NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','em_andamento','pausado','concluido')),
  iniciado_em TEXT,
  concluido_em TEXT,
  atualizado_por INTEGER REFERENCES usuarios(id),
  atualizado_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (lote_id, referencia)
);

-- ---------- Itens previstos (linhas da planilha) ----------
-- Importar NÃO é receber: estas linhas só servem de base para a conferência.
CREATE TABLE IF NOT EXISTS previstos (
  id INTEGER PRIMARY KEY,
  lote_id INTEGER NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
  importacao_id INTEGER NOT NULL REFERENCES importacoes(id) ON DELETE CASCADE,
  palete_id INTEGER REFERENCES paletes(id),
  linha INTEGER NOT NULL,                -- número da linha na planilha original
  origem TEXT,
  identificador TEXT,
  destino TEXT,
  quantidade INTEGER NOT NULL DEFAULT 1 CHECK (quantidade > 0),
  condicao_grade TEXT,
  descricao TEXT NOT NULL,
  categoria TEXT,
  valor_total REAL NOT NULL DEFAULT 0,   -- valor original da linha (todas as unidades)
  valor_unitario REAL NOT NULL DEFAULT 0,-- valor sugerido por unidade = valor_total / quantidade
  dados_originais TEXT                   -- JSON com a linha exatamente como veio na planilha
);
CREATE INDEX IF NOT EXISTS previstos_lote_ident ON previstos(lote_id, identificador);
CREATE INDEX IF NOT EXISTS previstos_palete ON previstos(palete_id);
CREATE UNIQUE INDEX IF NOT EXISTS previstos_ident_unico ON previstos(lote_id, identificador) WHERE identificador IS NOT NULL AND identificador <> '';

-- ---------- Cadastro principal do produto ----------
CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY,
  descricao TEXT NOT NULL,
  categoria TEXT,
  subcategoria TEXT,
  marca TEXT,
  modelo TEXT,
  codigo_barras TEXT,                    -- código ORIGINAL do fabricante
  especificacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS produtos_desc_cat ON produtos(descricao, IFNULL(categoria,''));
CREATE INDEX IF NOT EXISTS produtos_ean ON produtos(codigo_barras);

-- ---------- Unidades físicas (uma linha por item recebido) ----------
CREATE TABLE IF NOT EXISTS unidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,  -- AUTOINCREMENT: um código interno nunca é reaproveitado
  codigo TEXT UNIQUE,                    -- código interno exclusivo (ex.: GAMA-000001)
  produto_id INTEGER REFERENCES produtos(id),
  lote_id INTEGER NOT NULL REFERENCES lotes(id),
  palete_id INTEGER REFERENCES paletes(id),        -- onde foi fisicamente encontrada
  previsto_id INTEGER REFERENCES previstos(id),    -- linha da planilha (NULL = excedente / não relacionado)
  identificador TEXT,
  destino TEXT,
  descricao TEXT NOT NULL,
  categoria TEXT,
  valor_sugerido REAL NOT NULL DEFAULT 0,          -- valor original unitário informado pelo fornecedor
  custo_atribuido REAL NOT NULL DEFAULT 0,         -- valor_sugerido x fator do lote
  valor_referencia REAL,                           -- valor de referência comercial atualizado (futuro)
  custo_recuperacao REAL NOT NULL DEFAULT 0,
  preco_sugerido REAL,                             -- precificação (etapa 08)
  preco_aprovado REAL,
  valor_vendido REAL,
  situacao TEXT NOT NULL DEFAULT 'quarentena' CHECK (situacao IN ('quarentena','disponivel','reservado','transferencia','reprovado','vendido')),
  classe TEXT NOT NULL DEFAULT 'aguardando' CHECK (classe IN ('aguardando','A','B','C','D')),
  resultado_teste TEXT,
  excedente INTEGER NOT NULL DEFAULT 0,            -- não estava na planilha (aguarda validação)
  divergencia_palete INTEGER NOT NULL DEFAULT 0,   -- estava previsto em outro palete
  endereco TEXT,
  observacao TEXT,
  recebido_por INTEGER REFERENCES usuarios(id),
  recebido_por_nome TEXT,
  recebido_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  atualizado_em TEXT
);
CREATE INDEX IF NOT EXISTS unidades_lote ON unidades(lote_id, situacao);
CREATE INDEX IF NOT EXISTS unidades_palete ON unidades(palete_id);
CREATE INDEX IF NOT EXISTS unidades_previsto ON unidades(previsto_id);
CREATE INDEX IF NOT EXISTS unidades_ident ON unidades(identificador);
CREATE INDEX IF NOT EXISTS unidades_recebido ON unidades(recebido_em);

-- ---------- Pendências (uma unidade pode ter várias) ----------
CREATE TABLE IF NOT EXISTS pendencias (
  id INTEGER PRIMARY KEY,
  unidade_id INTEGER NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  descricao TEXT NOT NULL,
  peca_necessaria TEXT,
  especificacoes TEXT,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','resolvida','cancelada')),
  resolucao TEXT,
  criado_por INTEGER REFERENCES usuarios(id),
  criado_por_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolvido_por_nome TEXT,
  resolvido_em TEXT
);
CREATE INDEX IF NOT EXISTS pendencias_unidade ON pendencias(unidade_id, status);

-- ---------- Histórico de tudo (quem, quando, o quê, por quê) ----------
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY,
  entidade TEXT NOT NULL,                -- 'unidade', 'lote', 'palete', 'usuario', ...
  entidade_id INTEGER,
  acao TEXT NOT NULL,
  detalhes TEXT,                         -- JSON
  usuario_id INTEGER,
  usuario_nome TEXT,
  criado_em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS eventos_entidade ON eventos(entidade, entidade_id);
CREATE INDEX IF NOT EXISTS eventos_data ON eventos(criado_em);
