import { json, erro, exigir, pode, lerJson, texto, numero, inteiro, arred, evento, configs } from "../lib.js";

const prefixoLote = (numero) => (/^lote/i.test(numero) ? String(numero).toUpperCase() : `LOTE-${String(numero).toUpperCase()}`);

// Remove campos financeiros para quem não tem permissão.
function filtrarFinanceiro(usuario, obj, campos) {
  if (pode(usuario, "financeiro")) return obj;
  const o = { ...obj };
  for (const c of campos) delete o[c];
  return o;
}
const CAMPOS_FIN_LOTE = ["valor_original", "valor_pago", "fator_custo", "frete_despesas", "custo_atribuido", "percentual_aquisicao", "diferenca", "valor_original_planilha"];

async function carregarLote(db, id) {
  const l = await db.prepare("SELECT l.*, f.nome fornecedor_nome FROM lotes l LEFT JOIN fornecedores f ON f.id = l.fornecedor_id WHERE l.id = ?").bind(id).first();
  if (!l) throw erro(404, "Lote não encontrado.");
  return l;
}

export async function listar({ db, usuario }) {
  const { results } = await db
    .prepare(`SELECT l.*, f.nome fornecedor_nome,
        (SELECT IFNULL(SUM(quantidade),0) FROM previstos p WHERE p.lote_id = l.id) previstos,
        (SELECT IFNULL(SUM(valor_total),0) FROM previstos p WHERE p.lote_id = l.id) valor_original_planilha,
        (SELECT COUNT(*) FROM unidades u WHERE u.lote_id = l.id) recebidos,
        (SELECT COUNT(*) FROM unidades u WHERE u.lote_id = l.id AND u.previsto_id IS NULL) excedentes,
        (SELECT COUNT(*) FROM paletes pa WHERE pa.lote_id = l.id) paletes,
        (SELECT COUNT(*) FROM paletes pa WHERE pa.lote_id = l.id AND pa.status = 'concluido') paletes_concluidos
      FROM lotes l LEFT JOIN fornecedores f ON f.id = l.fornecedor_id ORDER BY l.id DESC`)
    .all();
  return json({ lotes: results.map((l) => filtrarFinanceiro(usuario, l, CAMPOS_FIN_LOTE)) });
}

export async function salvar({ request, db, usuario, params }) {
  exigir(usuario, "lotes");
  const d = await lerJson(request);
  const id = params.id ? Number(params.id) : null;
  const numeroLote = texto(d.numero, 40);
  if (!numeroLote) throw erro(400, "Informe o número do lote.");
  const fin = pode(usuario, "financeiro");
  const fator = numero(d.fator_custo);
  if (fator !== null && !(fator > 0 && fator <= 5)) throw erro(400, "Fator de custo inválido.");

  const base = {
    numero: numeroLote,
    fornecedor_id: inteiro(d.fornecedor_id),
    data_aquisicao: texto(d.data_aquisicao, 10),
    data_recebimento: texto(d.data_recebimento, 10),
    qtd_paletes: inteiro(d.qtd_paletes),
    qtd_caixas: inteiro(d.qtd_caixas),
    qtd_prevista: inteiro(d.qtd_prevista),
    responsavel: texto(d.responsavel, 120),
    observacoes: texto(d.observacoes, 4000),
  };
  if (fin) Object.assign(base, { valor_original: numero(d.valor_original), valor_pago: numero(d.valor_pago), frete_despesas: numero(d.frete_despesas) ?? 0 });

  if (id) {
    const atual = await carregarLote(db, id);
    if (fin && fator !== null) base.fator_custo = fator;
    if (fin && d.validado_financeiro !== undefined) base.validado_financeiro = d.validado_financeiro ? 1 : 0;
    const cols = Object.keys(base);
    const stmts = [db.prepare(`UPDATE lotes SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).bind(...cols.map((c) => base[c]), id)];
    // Fator mudou e o custo ainda não foi validado: recalcula o custo atribuído das unidades.
    if (base.fator_custo !== undefined && base.fator_custo !== atual.fator_custo) {
      if (atual.validado_financeiro && base.validado_financeiro !== 0) throw erro(400, "O custo deste lote já foi validado. Desmarque a validação para alterar o fator.");
      stmts.push(db.prepare("UPDATE unidades SET custo_atribuido = ROUND(valor_sugerido * ?, 2) WHERE lote_id = ?").bind(base.fator_custo, id));
    }
    stmts.push(evento(db, usuario, "lote", id, "editado", { ...base, fator_anterior: atual.fator_custo }));
    await db.batch(stmts);
    return json({ ok: true, id });
  }
  const cfg = await configs(db);
  base.fator_custo = fin && fator !== null ? fator : Number(cfg.fator_custo_padrao || 0.34);
  base.criado_por = usuario.id;
  const cols = Object.keys(base);
  const r = await db.prepare(`INSERT INTO lotes (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")}) RETURNING id`).bind(...cols.map((c) => base[c])).first();
  await evento(db, usuario, "lote", r.id, "criado", { numero: numeroLote }).run();
  return json({ ok: true, id: r.id }, 201);
}

export async function detalhe({ db, usuario, params }) {
  const id = Number(params.id);
  const lote = await carregarLote(db, id);
  const [paletes, imps, totais] = await db.batch([
    db.prepare(`SELECT pa.*,
        (SELECT IFNULL(SUM(quantidade),0) FROM previstos p WHERE p.palete_id = pa.id) previstos,
        (SELECT COUNT(*) FROM unidades u JOIN previstos p ON p.id = u.previsto_id WHERE p.palete_id = pa.id) recebidos_previstos,
        (SELECT COUNT(*) FROM unidades u WHERE u.palete_id = pa.id) recebidos_aqui,
        (SELECT COUNT(*) FROM unidades u WHERE u.palete_id = pa.id AND u.previsto_id IS NULL) excedentes,
        (SELECT nome FROM usuarios WHERE id = pa.atualizado_por) atualizado_por_nome
      FROM paletes pa WHERE pa.lote_id = ? ORDER BY pa.tipo DESC, pa.codigo`).bind(id),
    db.prepare("SELECT i.id, i.arquivo_nome, i.aba, i.total_linhas, i.status, i.criado_em, u.nome criado_por_nome FROM importacoes i LEFT JOIN usuarios u ON u.id = i.criado_por WHERE i.lote_id = ? ORDER BY i.id DESC").bind(id),
    db.prepare(`SELECT
        (SELECT IFNULL(SUM(quantidade),0) FROM previstos WHERE lote_id = ?1) previstos,
        (SELECT IFNULL(SUM(valor_total),0) FROM previstos WHERE lote_id = ?1) valor_original_planilha,
        (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1) recebidos,
        (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND previsto_id IS NULL) excedentes`).bind(id),
  ]);
  const t = totais.results[0];
  const valorOriginal = lote.valor_original ?? t.valor_original_planilha;
  const custo = arred(t.valor_original_planilha * lote.fator_custo);
  const resumo = {
    ...t,
    custo_atribuido: custo,
    percentual_aquisicao: lote.valor_pago && valorOriginal ? arred((lote.valor_pago / valorOriginal) * 100, 2) : null,
    diferenca: lote.valor_pago != null ? arred(custo + (lote.frete_despesas || 0) - lote.valor_pago) : null,
  };
  return json({
    lote: filtrarFinanceiro(usuario, lote, CAMPOS_FIN_LOTE),
    resumo: filtrarFinanceiro(usuario, resumo, CAMPOS_FIN_LOTE),
    paletes: paletes.results,
    importacoes: imps.results,
    pode_financeiro: pode(usuario, "financeiro"),
  });
}

export async function criarPalete({ request, db, usuario, params }) {
  exigir(usuario, "lotes");
  const id = Number(params.id);
  const lote = await carregarLote(db, id);
  if (lote.status === "encerrado") throw erro(400, "Lote encerrado.");
  const d = await lerJson(request);
  const tipo = d.tipo === "caixa" ? "caixa" : "palete";
  const { n } = await db.prepare("SELECT COUNT(*) n FROM paletes WHERE lote_id = ? AND tipo = ?").bind(id, tipo).first();
  const codigo = tipo === "caixa" ? `${prefixoLote(lote.numero)}-CAIXA-${String(n + 1).padStart(3, "0")}` : `${prefixoLote(lote.numero)}-P${String(n + 1).padStart(2, "0")}`;
  const r = await db
    .prepare("INSERT INTO paletes (lote_id, codigo, tipo, referencia, localizacao) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(id, codigo, tipo, texto(d.referencia, 80), texto(d.localizacao, 60))
    .first();
  await evento(db, usuario, "palete", r.id, "criado", { codigo, tipo }).run();
  return json({ ok: true, id: r.id, codigo }, 201);
}

// ---------- Importação (em partes, para caber nos limites do plano gratuito) ----------
export async function iniciarImportacao({ request, db, usuario, params }) {
  exigir(usuario, "importar");
  const loteId = Number(params.id);
  const lote = await carregarLote(db, loteId);
  if (lote.status === "encerrado") throw erro(400, "Lote encerrado: não é possível importar.");
  const d = await lerJson(request);
  if (!d.arquivo_hash || !d.arquivo_nome || !d.mapeamento) throw erro(400, "Dados da importação incompletos.");
  const ativa = await db.prepare("SELECT id, status FROM importacoes WHERE lote_id = ? AND status <> 'cancelada'").bind(loteId).first();
  if (ativa?.status === "concluida") throw erro(409, "Este lote já possui uma planilha importada. Cancele a importação anterior para importar outra.");
  if (ativa?.status === "carregando") await cancelarInterno(db, ativa.id); // tentativa anterior interrompida
  const r = await db
    .prepare("INSERT INTO importacoes (lote_id, arquivo_nome, arquivo_hash, aba, mapeamento, cabecalho, total_linhas, criado_por) VALUES (?,?,?,?,?,?,?,?) RETURNING id")
    .bind(loteId, texto(d.arquivo_nome, 200), String(d.arquivo_hash), texto(d.aba, 100), JSON.stringify(d.mapeamento), JSON.stringify(d.cabecalho || []), inteiro(d.total_linhas) || 0, usuario.id)
    .first();
  return json({ ok: true, id: r.id }, 201);
}

async function importacaoCarregando(db, id) {
  const imp = await db.prepare("SELECT * FROM importacoes WHERE id = ?").bind(id).first();
  if (!imp) throw erro(404, "Importação não encontrada.");
  if (imp.status !== "carregando") throw erro(400, "Esta importação não está mais em andamento.");
  return imp;
}

export async function enviarLinhas({ request, db, usuario, params }) {
  exigir(usuario, "importar");
  const imp = await importacaoCarregando(db, Number(params.id));
  const { linhas } = await lerJson(request);
  if (!Array.isArray(linhas) || !linhas.length || linhas.length > 400) throw erro(400, "Envie entre 1 e 400 linhas por vez.");
  const stmt = db.prepare(
    "INSERT INTO previstos (lote_id, importacao_id, linha, origem, identificador, destino, quantidade, condicao_grade, descricao, categoria, valor_total, valor_unitario, dados_originais) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
  );
  const stmts = linhas.map((l) => {
    const qtd = Math.max(1, inteiro(l.quantidade) || 1);
    const total = arred(numero(l.valor_total) || 0);
    const desc = texto(l.descricao, 500) || "(sem descrição)";
    return stmt.bind(imp.lote_id, imp.id, inteiro(l.linha) || 0, texto(l.origem, 80), texto(l.identificador, 80), texto(l.destino, 80) || "(sem destino)", qtd, texto(l.condicao_grade, 40), desc, texto(l.categoria, 120), total, arred(total / qtd, 4), l.original ? JSON.stringify(l.original).slice(0, 4000) : null);
  });
  await db.batch(stmts);
  return json({ ok: true, inseridas: stmts.length });
}

export async function concluirImportacao({ request, db, usuario, params }) {
  exigir(usuario, "importar");
  const imp = await importacaoCarregando(db, Number(params.id));
  const d = await lerJson(request).catch(() => ({}));
  const locais = d?.localizacoes || {}; // DESTINO -> rua/endereço (opcional, ex.: aba "Gaylord")
  const lote = await carregarLote(db, imp.lote_id);
  const [{ results: destinos }, { results: existentes }, { results: cont }] = await db.batch([
    db.prepare("SELECT destino, MIN(linha) primeira FROM previstos WHERE importacao_id = ? GROUP BY destino ORDER BY primeira").bind(imp.id),
    db.prepare("SELECT referencia FROM paletes WHERE lote_id = ?").bind(imp.lote_id),
    db.prepare("SELECT COUNT(*) n, IFNULL(SUM(quantidade),0) q, IFNULL(SUM(valor_total),0) v FROM previstos WHERE importacao_id = ?").bind(imp.id),
  ]);
  if (cont[0].n !== imp.total_linhas) throw erro(400, `Foram recebidas ${cont[0].n} de ${imp.total_linhas} linhas. Tente importar novamente.`);
  const jaExiste = new Set(existentes.map((e) => e.referencia));
  const { n: qtdPaletes } = await db.prepare("SELECT COUNT(*) n FROM paletes WHERE lote_id = ? AND tipo = 'palete'").bind(imp.lote_id).first();
  let seq = qtdPaletes;
  const stmts = [];
  for (const { destino } of destinos) {
    if (jaExiste.has(destino)) continue;
    seq++;
    stmts.push(
      db.prepare("INSERT INTO paletes (lote_id, codigo, tipo, referencia, localizacao) VALUES (?, ?, 'palete', ?, ?)")
        .bind(imp.lote_id, `${prefixoLote(lote.numero)}-P${String(seq).padStart(2, "0")}`, destino, texto(locais[destino], 60))
    );
  }
  stmts.push(
    db.prepare("UPDATE previstos SET palete_id = (SELECT id FROM paletes pa WHERE pa.lote_id = previstos.lote_id AND pa.referencia = previstos.destino) WHERE importacao_id = ?").bind(imp.id),
    db.prepare("UPDATE importacoes SET status = 'concluida' WHERE id = ?").bind(imp.id),
    db.prepare("UPDATE lotes SET qtd_prevista = IFNULL(qtd_prevista, ?), qtd_paletes = IFNULL(qtd_paletes, ?) WHERE id = ?").bind(cont[0].q, destinos.length, imp.lote_id),
    evento(db, usuario, "lote", imp.lote_id, "planilha_importada", { importacao: imp.id, arquivo: imp.arquivo_nome, linhas: cont[0].n, unidades: cont[0].q, paletes: destinos.length })
  );
  await db.batch(stmts);
  return json({ ok: true, linhas: cont[0].n, unidades: cont[0].q, paletes: destinos.length, valor_total: arred(cont[0].v) });
}

async function cancelarInterno(db, impId) {
  const { n } = await db.prepare("SELECT COUNT(*) n FROM unidades u JOIN previstos p ON p.id = u.previsto_id WHERE p.importacao_id = ?").bind(impId).first();
  if (n > 0) throw erro(400, `Não é possível cancelar: ${n} unidade(s) já foram recebidas a partir desta planilha.`);
  const imp = await db.prepare("SELECT lote_id FROM importacoes WHERE id = ?").bind(impId).first();
  await db.batch([
    db.prepare("DELETE FROM previstos WHERE importacao_id = ?").bind(impId),
    db.prepare("DELETE FROM paletes WHERE lote_id = ? AND tipo = 'palete' AND NOT EXISTS (SELECT 1 FROM unidades u WHERE u.palete_id = paletes.id) AND NOT EXISTS (SELECT 1 FROM previstos p WHERE p.palete_id = paletes.id)").bind(imp.lote_id),
    db.prepare("UPDATE importacoes SET status = 'cancelada' WHERE id = ?").bind(impId),
  ]);
  return imp;
}

export async function cancelarImportacao({ db, usuario, params }) {
  exigir(usuario, "importar");
  const imp = await cancelarInterno(db, Number(params.id));
  await evento(db, usuario, "lote", imp.lote_id, "importacao_cancelada", { importacao: Number(params.id) }).run();
  return json({ ok: true });
}

// ---------- Encerramento e relatório de conferência ----------
async function calcularRelatorio(db, loteId) {
  const r = await db
    .prepare(`SELECT
      (SELECT IFNULL(SUM(quantidade),0) FROM previstos WHERE lote_id = ?1) prevista,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1) recebida,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND previsto_id IS NOT NULL) recebida_prevista,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND previsto_id IS NULL) excedentes,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND divergencia_palete = 1) divergencia_palete,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND (identificador IS NULL OR identificador = '')) sem_identificacao,
      (SELECT IFNULL(SUM(p.quantidade - (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id)),0) FROM previstos p WHERE p.lote_id = ?1) faltantes,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND classe = 'A') classe_a,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND classe = 'B') classe_b,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND classe = 'C') classe_c,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND classe = 'D') classe_d,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND classe = 'aguardando') aguardando_teste,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND situacao = 'quarentena') quarentena,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND situacao = 'disponivel') liberados,
      (SELECT COUNT(*) FROM unidades WHERE lote_id = ?1 AND situacao = 'reprovado') reprovados,
      (SELECT COUNT(DISTINCT pe.unidade_id) FROM pendencias pe JOIN unidades u ON u.id = pe.unidade_id WHERE u.lote_id = ?1 AND pe.status = 'aberta') com_pendencia,
      (SELECT IFNULL(SUM(valor_total),0) FROM previstos WHERE lote_id = ?1) valor_original,
      (SELECT IFNULL(SUM(valor_sugerido),0) FROM unidades WHERE lote_id = ?1) valor_original_recebido,
      (SELECT IFNULL(SUM(custo_atribuido),0) FROM unidades WHERE lote_id = ?1) custo_atribuido_recebido,
      (SELECT IFNULL(SUM(custo_recuperacao),0) FROM unidades WHERE lote_id = ?1) investimento_recuperacao,
      (SELECT IFNULL(SUM(COALESCE(preco_aprovado, preco_sugerido, valor_referencia, valor_sugerido)),0) FROM unidades WHERE lote_id = ?1 AND situacao <> 'reprovado') valor_estimado,
      (SELECT COUNT(*) FROM paletes WHERE lote_id = ?1) paletes,
      (SELECT COUNT(*) FROM paletes WHERE lote_id = ?1 AND status = 'concluido') paletes_concluidos`)
    .bind(loteId)
    .first();
  return r;
}

export async function relatorio({ db, usuario, params }) {
  const lote = await carregarLote(db, Number(params.id));
  const r = await calcularRelatorio(db, lote.id);
  r.custo_atribuido = arred(r.valor_original * lote.fator_custo);
  const fin = ["valor_original", "valor_original_recebido", "custo_atribuido_recebido", "investimento_recuperacao", "valor_estimado", "custo_atribuido"];
  return json({ lote: filtrarFinanceiro(usuario, lote, CAMPOS_FIN_LOTE), relatorio: filtrarFinanceiro(usuario, r, fin) });
}

export async function faltantes({ db, params }) {
  const { results } = await db
    .prepare(`SELECT p.linha, p.identificador, p.destino, p.descricao, p.categoria, p.valor_unitario, p.quantidade,
        p.quantidade - (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id) faltam, pa.codigo palete
      FROM previstos p LEFT JOIN paletes pa ON pa.id = p.palete_id
      WHERE p.lote_id = ? AND p.quantidade > (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id)
      ORDER BY p.linha`)
    .bind(Number(params.id))
    .all();
  return json({ faltantes: results });
}

export async function encerrar({ request, db, usuario, params }) {
  exigir(usuario, "lotes");
  const lote = await carregarLote(db, Number(params.id));
  if (lote.status === "encerrado") throw erro(400, "Este lote já está encerrado.");
  const d = await lerJson(request).catch(() => ({}));
  const r = await calcularRelatorio(db, lote.id);
  const abertos = r.paletes - r.paletes_concluidos;
  if (abertos > 0 && !d?.forcar) throw erro(409, `Ainda há ${abertos} palete(s)/caixa(s) não concluído(s).`);
  await db.batch([
    db.prepare("UPDATE lotes SET status = 'encerrado', encerrado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(lote.id),
    evento(db, usuario, "lote", lote.id, "conferencia_encerrada", { prevista: r.prevista, recebida: r.recebida, faltantes: r.faltantes, excedentes: r.excedentes, paletes_abertos: abertos }),
  ]);
  return json({ ok: true, relatorio: r });
}

export async function reabrir({ db, usuario, params }) {
  exigir(usuario, "lotes");
  const lote = await carregarLote(db, Number(params.id));
  if (lote.status !== "encerrado") throw erro(400, "O lote não está encerrado.");
  await db.batch([
    db.prepare("UPDATE lotes SET status = 'em_conferencia', encerrado_em = NULL WHERE id = ?").bind(lote.id),
    evento(db, usuario, "lote", lote.id, "conferencia_reaberta"),
  ]);
  return json({ ok: true });
}
