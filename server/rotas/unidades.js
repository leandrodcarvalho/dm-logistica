import { json, erro, exigir, pode, lerJson, texto, inteiro, evento, configs, formatarCodigo } from "../lib.js";

const SITUACOES = ["quarentena", "disponivel", "reservado", "transferencia", "reprovado", "vendido"];
const semFinanceiro = (usuario, u) => {
  if (pode(usuario, "financeiro")) return u;
  const { custo_atribuido, custo_recuperacao, ...resto } = u;
  return resto;
};

async function carregar(db, id) {
  const u = await db.prepare("SELECT * FROM unidades WHERE id = ?").bind(id).first();
  if (!u) throw erro(404, "Unidade não encontrada.");
  return u;
}

export async function listar({ db, url, usuario }) {
  const s = url.searchParams;
  const conds = [];
  const binds = [];
  const add = (sql, ...v) => (conds.push(sql), binds.push(...v));
  if (s.get("lote")) add("u.lote_id = ?", Number(s.get("lote")));
  if (s.get("palete")) add("u.palete_id = ?", Number(s.get("palete")));
  if (s.get("classe")) add("u.classe = ?", s.get("classe"));
  if (s.get("categoria")) add("u.categoria = ?", s.get("categoria"));
  if (s.get("excedente") === "1") add("u.excedente = 1");
  if (s.get("pendencia") === "1") add("EXISTS (SELECT 1 FROM pendencias pe WHERE pe.unidade_id = u.id AND pe.status = 'aberta')");
  const q = (s.get("q") || "").trim();
  if (q) {
    for (const t of q.split(/\s+/).slice(0, 5)) add("(u.codigo LIKE ? OR u.identificador LIKE ? OR u.descricao LIKE ? OR u.destino LIKE ? OR u.endereco LIKE ?)", ...Array(5).fill(`%${t}%`));
  }
  const whereBase = conds.length ? conds.join(" AND ") : "1=1";
  const situacao = SITUACOES.includes(s.get("situacao")) ? s.get("situacao") : null;
  const where = situacao ? `${whereBase} AND u.situacao = ?` : whereBase;
  const bindsLista = situacao ? [...binds, situacao] : binds;
  const limite = Math.min(500, inteiro(s.get("limite")) || 100);
  const offset = Math.max(0, inteiro(s.get("offset")) || 0);

  const [lista, total, porSit, cats] = await db.batch([
    db.prepare(`SELECT u.*, l.numero lote_numero, pa.codigo palete_codigo,
        (SELECT COUNT(*) FROM pendencias pe WHERE pe.unidade_id = u.id AND pe.status = 'aberta') pendencias
      FROM unidades u JOIN lotes l ON l.id = u.lote_id LEFT JOIN paletes pa ON pa.id = u.palete_id
      WHERE ${where} ORDER BY u.id DESC LIMIT ? OFFSET ?`).bind(...bindsLista, limite, offset),
    db.prepare(`SELECT COUNT(*) n, IFNULL(SUM(u.valor_sugerido),0) valor FROM unidades u WHERE ${where}`).bind(...bindsLista),
    db.prepare(`SELECT u.situacao, COUNT(*) n FROM unidades u WHERE ${whereBase} GROUP BY u.situacao`).bind(...binds),
    db.prepare("SELECT DISTINCT categoria FROM unidades WHERE categoria IS NOT NULL ORDER BY categoria"),
  ]);
  return json({
    unidades: lista.results.map((u) => semFinanceiro(usuario, u)),
    total: total.results[0].n,
    valor_total: total.results[0].valor,
    por_situacao: Object.fromEntries(porSit.results.map((r) => [r.situacao, r.n])),
    categorias: cats.results.map((c) => c.categoria),
  });
}

export async function porCodigo({ db, params }) {
  const cfg = await configs(db);
  const n = Number(String(params.codigo).replace(/\D/g, ""));
  const u = await db.prepare("SELECT id FROM unidades WHERE codigo = ? OR codigo = ?").bind(String(params.codigo).toUpperCase(), formatarCodigo(cfg.prefixo_codigo, n)).first();
  if (!u) throw erro(404, "Código não encontrado.");
  return json({ id: u.id });
}

export async function detalhe({ db, usuario, params }) {
  const id = Number(params.id);
  const u = await db
    .prepare(`SELECT u.*, l.numero lote_numero, l.status lote_status, pa.codigo palete_codigo, pa.referencia palete_referencia,
        pr.descricao produto_descricao, pr.marca produto_marca, pr.modelo produto_modelo, pr.codigo_barras produto_ean,
        (SELECT COUNT(*) FROM unidades x WHERE x.produto_id = u.produto_id) produto_unidades,
        p.linha planilha_linha, p.dados_originais planilha_dados
      FROM unidades u JOIN lotes l ON l.id = u.lote_id LEFT JOIN paletes pa ON pa.id = u.palete_id
      LEFT JOIN produtos pr ON pr.id = u.produto_id LEFT JOIN previstos p ON p.id = u.previsto_id
      WHERE u.id = ?`)
    .bind(id)
    .first();
  if (!u) throw erro(404, "Unidade não encontrada.");
  const [pend, hist] = await db.batch([
    db.prepare("SELECT * FROM pendencias WHERE unidade_id = ? ORDER BY id").bind(id),
    db.prepare("SELECT acao, detalhes, usuario_nome, criado_em FROM eventos WHERE entidade = 'unidade' AND entidade_id = ? ORDER BY id DESC").bind(id),
  ]);
  u.planilha_dados = u.planilha_dados ? JSON.parse(u.planilha_dados) : null;
  return json({
    unidade: semFinanceiro(usuario, u),
    pendencias: pend.results,
    historico: hist.results.map((h) => ({ ...h, detalhes: h.detalhes ? JSON.parse(h.detalhes) : null })),
  });
}

async function pendenciasAbertas(db, id) {
  const { n } = await db.prepare("SELECT COUNT(*) n FROM pendencias WHERE unidade_id = ? AND status = 'aberta'").bind(id).first();
  return n;
}

export async function classificar({ request, db, usuario, params }) {
  exigir(usuario, "classificar");
  const u = await carregar(db, Number(params.id));
  const d = await lerJson(request);
  if (!["aguardando", "A", "B", "C", "D"].includes(d.classe)) throw erro(400, "Classe inválida.");
  if (["reprovado", "vendido"].includes(u.situacao)) throw erro(400, "Unidade reprovada ou vendida: volte-a para a quarentena antes.");
  // Unidade disponível que passa a D (ou volta a 'aguardando') retorna para a quarentena.
  const novaSit = u.situacao === "disponivel" && ["D", "aguardando"].includes(d.classe) ? "quarentena" : u.situacao;
  await db.batch([
    db.prepare("UPDATE unidades SET classe = ?, resultado_teste = ?, situacao = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(d.classe, texto(d.resultado_teste, 1000), novaSit, u.id),
    evento(db, usuario, "unidade", u.id, "classificada", { de: u.classe, para: d.classe, resultado_teste: texto(d.resultado_teste, 1000), situacao: novaSit !== u.situacao ? novaSit : undefined }),
  ]);
  return json({ ok: true, situacao: novaSit });
}

// Libera da quarentena para venda: exige classe A, B ou C e nenhuma pendência aberta.
export async function liberar({ request, db, usuario, params }) {
  exigir(usuario, "liberar");
  const u = await carregar(db, Number(params.id));
  const d = await lerJson(request).catch(() => ({}));
  if (u.situacao !== "quarentena") throw erro(400, "Só é possível liberar unidades em quarentena.");
  if (!["A", "B", "C"].includes(u.classe)) throw erro(400, u.classe === "D" ? "Classe D não pode ser liberada para venda." : "Classifique a unidade (A, B ou C) antes de liberar.");
  const n = await pendenciasAbertas(db, u.id);
  if (n) throw erro(400, `Resolva as ${n} pendência(s) aberta(s) antes de liberar.`);
  await db.batch([
    db.prepare("UPDATE unidades SET situacao = 'disponivel', atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(u.id),
    evento(db, usuario, "unidade", u.id, "liberada", { classe: u.classe, observacao: texto(d?.observacao, 500) }),
  ]);
  return json({ ok: true });
}

export async function reprovar({ request, db, usuario, params }) {
  exigir(usuario, "liberar");
  const u = await carregar(db, Number(params.id));
  const { motivo } = await lerJson(request);
  if (!texto(motivo)) throw erro(400, "Informe o motivo da reprovação.");
  if (u.situacao === "vendido") throw erro(400, "Unidade já vendida.");
  await db.batch([
    db.prepare("UPDATE unidades SET situacao = 'reprovado', atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(u.id),
    evento(db, usuario, "unidade", u.id, "reprovada", { motivo: texto(motivo, 500), situacao_anterior: u.situacao }),
  ]);
  return json({ ok: true });
}

export async function voltarQuarentena({ request, db, usuario, params }) {
  exigir(usuario, "liberar");
  const u = await carregar(db, Number(params.id));
  const { motivo } = await lerJson(request).catch(() => ({}));
  if (!["disponivel", "reprovado"].includes(u.situacao)) throw erro(400, "A unidade não pode voltar para a quarentena a partir desta situação.");
  await db.batch([
    db.prepare("UPDATE unidades SET situacao = 'quarentena', atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(u.id),
    evento(db, usuario, "unidade", u.id, "voltou_quarentena", { motivo: texto(motivo, 500), situacao_anterior: u.situacao }),
  ]);
  return json({ ok: true });
}

export async function enderecar({ request, db, usuario, params }) {
  if (!pode(usuario, "enderecar") && !pode(usuario, "conferir")) exigir(usuario, "enderecar");
  const u = await carregar(db, Number(params.id));
  const { endereco } = await lerJson(request);
  const novo = texto(endereco, 60)?.toUpperCase().replace(/\s+/g, "-") || null;
  if (novo && !/^[A-Z0-9_\-./]+$/.test(novo)) throw erro(400, "Endereço inválido. Use letras, números e hífens (ex.: GAL-EL-C02-P03-N02).");
  if (novo === u.endereco) return json({ ok: true });
  await db.batch([
    db.prepare("UPDATE unidades SET endereco = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(novo, u.id),
    evento(db, usuario, "unidade", u.id, "endereco_alterado", { de: u.endereco, para: novo }),
  ]);
  return json({ ok: true, endereco: novo });
}

// Desfaz um recebimento feito por engano. Quem recebeu pode desfazer em até 30 minutos;
// depois disso, só gestor/administrador.
export async function estornar({ request, db, usuario, params }) {
  exigir(usuario, "conferir");
  const u = await carregar(db, Number(params.id));
  const { motivo } = await lerJson(request).catch(() => ({}));
  const lote = await db.prepare("SELECT status FROM lotes WHERE id = ?").bind(u.lote_id).first();
  if (lote.status === "encerrado") throw erro(400, "Lote encerrado.");
  if (u.situacao !== "quarentena") throw erro(400, "Só é possível desfazer o recebimento de unidades em quarentena.");
  const recente = u.recebido_por === usuario.id && Date.now() - new Date(u.recebido_em).getTime() < 30 * 60000;
  if (!recente && !pode(usuario, "estornar")) throw erro(403, "Somente quem recebeu (em até 30 min) ou um gestor pode desfazer este recebimento.");
  await db.batch([
    db.prepare("DELETE FROM pendencias WHERE unidade_id = ?").bind(u.id),
    db.prepare("DELETE FROM unidades WHERE id = ?").bind(u.id),
    evento(db, usuario, "unidade", u.id, "recebimento_desfeito", { codigo: u.codigo, identificador: u.identificador, descricao: u.descricao, lote: u.lote_id, palete: u.palete_id, motivo: texto(motivo, 300) }),
  ]);
  return json({ ok: true });
}

export async function criarPendencia({ request, db, usuario, params }) {
  if (!pode(usuario, "conferir") && !pode(usuario, "classificar")) exigir(usuario, "classificar");
  const u = await carregar(db, Number(params.id));
  const d = await lerJson(request);
  const desc = texto(d.descricao, 300);
  if (!desc) throw erro(400, "Descreva a pendência.");
  const stmts = [
    db.prepare("INSERT INTO pendencias (unidade_id, descricao, peca_necessaria, especificacoes, criado_por, criado_por_nome) VALUES (?, ?, ?, ?, ?, ?)").bind(u.id, desc, texto(d.peca_necessaria, 200), texto(d.especificacoes, 1000), usuario.id, usuario.nome),
    evento(db, usuario, "unidade", u.id, "pendencia_registrada", { descricao: desc }),
  ];
  // Pendência em unidade disponível: volta para a quarentena (bloqueia a venda).
  if (u.situacao === "disponivel") stmts.push(db.prepare("UPDATE unidades SET situacao = 'quarentena' WHERE id = ?").bind(u.id));
  await db.batch(stmts);
  return json({ ok: true }, 201);
}

export async function resolverPendencia({ request, db, usuario, params }) {
  if (!pode(usuario, "conferir") && !pode(usuario, "classificar")) exigir(usuario, "classificar");
  const p = await db.prepare("SELECT * FROM pendencias WHERE id = ?").bind(Number(params.id)).first();
  if (!p) throw erro(404, "Pendência não encontrada.");
  if (p.status !== "aberta") throw erro(400, "Esta pendência já foi encerrada.");
  const d = await lerJson(request);
  const status = d.status === "cancelada" ? "cancelada" : "resolvida";
  const resolucao = texto(d.resolucao, 1000);
  if (!resolucao) throw erro(400, "Descreva como foi resolvida.");
  await db.batch([
    db.prepare("UPDATE pendencias SET status = ?, resolucao = ?, resolvido_por_nome = ?, resolvido_em = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(status, resolucao, usuario.nome, p.id),
    evento(db, usuario, "unidade", p.unidade_id, `pendencia_${status}`, { descricao: p.descricao, resolucao }),
  ]);
  return json({ ok: true });
}

// Banco pesquisável de produtos aguardando recuperação.
export async function listarPendencias({ db, url }) {
  const q = (url.searchParams.get("q") || "").trim();
  const binds = [];
  let filtro = "";
  for (const t of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    filtro += " AND (pe.descricao LIKE ? OR pe.peca_necessaria LIKE ? OR u.descricao LIKE ? OR u.codigo LIKE ?)";
    binds.push(...Array(4).fill(`%${t}%`));
  }
  const { results } = await db
    .prepare(`SELECT pe.*, u.codigo, u.descricao unidade_descricao, u.categoria, u.endereco, u.classe, u.situacao, l.numero lote_numero
      FROM pendencias pe JOIN unidades u ON u.id = pe.unidade_id JOIN lotes l ON l.id = u.lote_id
      WHERE pe.status = 'aberta' ${filtro} ORDER BY pe.id DESC LIMIT 300`)
    .bind(...binds)
    .all();
  return json({ pendencias: results });
}
