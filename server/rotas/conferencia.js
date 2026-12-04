import { json, erro, exigir, lerJson, texto, numero, arred, evento, configs, formatarCodigo } from "../lib.js";

async function carregarPalete(db, id) {
  const p = await db
    .prepare("SELECT pa.*, l.numero lote_numero, l.status lote_status, l.fator_custo FROM paletes pa JOIN lotes l ON l.id = pa.lote_id WHERE pa.id = ?")
    .bind(id)
    .first();
  if (!p) throw erro(404, "Palete não encontrado.");
  return p;
}

// Tudo o que a tela de conferência precisa: itens previstos do palete e o que já foi recebido nele.
export async function palete({ db, params }) {
  const p = await carregarPalete(db, Number(params.id));
  const [prev, receb, outros] = await db.batch([
    db.prepare(`SELECT p.id, p.linha, p.identificador, p.destino, p.descricao, p.categoria, p.valor_unitario, p.quantidade,
        (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id) recebidos,
        (SELECT GROUP_CONCAT(u.codigo) FROM unidades u WHERE u.previsto_id = p.id) codigos
      FROM previstos p WHERE p.palete_id = ? ORDER BY p.linha`).bind(p.id),
    db.prepare(`SELECT u.id, u.codigo, u.identificador, u.descricao, u.categoria, u.valor_sugerido, u.classe, u.situacao, u.excedente, u.divergencia_palete,
        u.recebido_por_nome, u.recebido_em, u.recebido_por,
        (SELECT COUNT(*) FROM pendencias pe WHERE pe.unidade_id = u.id AND pe.status = 'aberta') pendencias
      FROM unidades u WHERE u.palete_id = ? ORDER BY u.id DESC`).bind(p.id),
    db.prepare("SELECT id, codigo, tipo, status FROM paletes WHERE lote_id = ? ORDER BY tipo DESC, codigo").bind(p.lote_id),
  ]);
  return json({ palete: p, previstos: prev.results, recebidos: receb.results, paletes_do_lote: outros.results });
}

export async function mudarStatus({ request, db, usuario, params }) {
  exigir(usuario, "conferir");
  const p = await carregarPalete(db, Number(params.id));
  if (p.lote_status === "encerrado") throw erro(400, "O lote está encerrado.");
  const { acao } = await lerJson(request);
  const destino = { iniciar: "em_andamento", retomar: "em_andamento", pausar: "pausado", concluir: "concluido", reabrir: "em_andamento" }[acao];
  if (!destino) throw erro(400, "Ação inválida.");
  if (acao === "reabrir") exigir(usuario, "lotes");
  if (acao === "concluir" && p.status === "concluido") throw erro(400, "Palete já concluído.");
  const stmts = [
    db.prepare(`UPDATE paletes SET status = ?, atualizado_por = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        iniciado_em = COALESCE(iniciado_em, CASE WHEN ? = 'em_andamento' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') END),
        concluido_em = CASE WHEN ? = 'concluido' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
      WHERE id = ?`).bind(destino, usuario.id, destino, destino, p.id),
    evento(db, usuario, "palete", p.id, `palete_${acao}`, { codigo: p.codigo }),
  ];
  if (destino === "em_andamento") stmts.push(db.prepare("UPDATE lotes SET status = 'em_conferencia' WHERE id = ? AND status = 'aberto'").bind(p.lote_id));
  await db.batch(stmts);
  const f = await db
    .prepare("SELECT IFNULL(SUM(p.quantidade - (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id)),0) faltam FROM previstos p WHERE p.palete_id = ?")
    .bind(p.id)
    .first();
  return json({ ok: true, novo_status: destino, faltam: f.faltam });
}

export async function editarPalete({ request, db, usuario, params }) {
  exigir(usuario, "conferir");
  const p = await carregarPalete(db, Number(params.id));
  const d = await lerJson(request);
  await db.batch([
    db.prepare("UPDATE paletes SET localizacao = ?, referencia = COALESCE(?, referencia) WHERE id = ?").bind(texto(d.localizacao, 60), p.tipo === "caixa" ? texto(d.referencia, 80) : null, p.id),
    evento(db, usuario, "palete", p.id, "editado", { localizacao: d.localizacao }),
  ]);
  return json({ ok: true });
}

// Busca para a conferência: código de barras/identificador exato, código interno, ou texto livre.
export async function buscar({ db, url, params }) {
  const loteId = Number(params.id);
  const q = (url.searchParams.get("q") || "").trim();
  const paleteId = Number(url.searchParams.get("palete")) || 0;
  if (!q) return json({ resultados: [], unidade: null });

  const cfg = await configs(db);
  const prefixo = cfg.prefixo_codigo || "GAMA";
  const selPrev = `SELECT p.id, p.linha, p.identificador, p.destino, p.descricao, p.categoria, p.valor_unitario, p.quantidade, p.palete_id,
      pa.codigo palete_codigo, (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id) recebidos,
      (SELECT GROUP_CONCAT(u.codigo) FROM unidades u WHERE u.previsto_id = p.id) codigos
    FROM previstos p LEFT JOIN paletes pa ON pa.id = p.palete_id`;

  // Código interno já impresso (ex.: GAMA-000123)?
  if (new RegExp(`^${prefixo}-?\\d+$`, "i").test(q)) {
    const cod = formatarCodigo(prefixo, Number(q.replace(/\D/g, "")));
    const u = await db.prepare("SELECT id, codigo, descricao, lote_id, palete_id, situacao FROM unidades WHERE codigo = ?").bind(cod).first();
    return json({ resultados: [], unidade: u || null, exato: false });
  }

  const exatos = await db.prepare(`${selPrev} WHERE p.lote_id = ? AND p.identificador = ?`).bind(loteId, q).all();
  if (exatos.results.length) return json({ resultados: exatos.results, exato: true });

  const termos = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const where = termos.map(() => "(p.descricao LIKE ? OR p.identificador LIKE ? OR p.categoria LIKE ? OR p.destino LIKE ?)").join(" AND ");
  const binds = termos.flatMap((t) => Array(4).fill(`%${t}%`));
  const { results } = await db
    .prepare(`${selPrev} WHERE p.lote_id = ? AND ${where}
      ORDER BY (p.palete_id = ?) DESC, (p.quantidade > (SELECT COUNT(*) FROM unidades u WHERE u.previsto_id = p.id)) DESC, p.linha LIMIT 30`)
    .bind(loteId, ...binds, paleteId)
    .all();
  return json({ resultados: results, exato: false });
}

// Confirma o recebimento físico de UMA unidade. Salva na hora; a unidade entra em quarentena.
export async function receber({ request, db, usuario }) {
  exigir(usuario, "conferir");
  const d = await lerJson(request);
  const pal = await carregarPalete(db, Number(d.palete_id));
  if (pal.lote_status === "encerrado") throw erro(400, "O lote está encerrado.");
  if (pal.status === "concluido") throw erro(400, "Este palete já foi concluído. Peça a um gestor para reabri-lo.");

  const classe = ["A", "B", "C", "D"].includes(d.classe) ? d.classe : "aguardando";
  const pendencias = (Array.isArray(d.pendencias) ? d.pendencias : []).map((p) => (typeof p === "string" ? { descricao: p } : p)).map((p) => ({ descricao: texto(p.descricao, 300), peca: texto(p.peca_necessaria, 200) })).filter((p) => p.descricao);
  const endereco = texto(d.endereco, 60) || pal.localizacao || null;
  const obs = texto(d.observacao, 1000);
  let r;

  if (d.previsto_id) {
    const prev = await db.prepare("SELECT * FROM previstos WHERE id = ? AND lote_id = ?").bind(Number(d.previsto_id), pal.lote_id).first();
    if (!prev) throw erro(404, "Item da planilha não encontrado neste lote.");
    const custo = arred(prev.valor_unitario * pal.fator_custo);
    await db.prepare("INSERT OR IGNORE INTO produtos (descricao, categoria) VALUES (?, ?)").bind(prev.descricao, prev.categoria).run();
    // INSERT condicionado: nunca recebe mais unidades do que a quantidade prevista, mesmo com dois funcionários ao mesmo tempo.
    r = await db
      .prepare(`INSERT INTO unidades (produto_id, lote_id, palete_id, previsto_id, identificador, destino, descricao, categoria, valor_sugerido, custo_atribuido,
          classe, divergencia_palete, endereco, observacao, recebido_por, recebido_por_nome)
        SELECT (SELECT id FROM produtos WHERE descricao = ?1 AND IFNULL(categoria,'') = IFNULL(?2,'')), ?3, ?4, ?5, ?6, ?7, ?1, ?2, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
        WHERE (SELECT COUNT(*) FROM unidades WHERE previsto_id = ?5) < ?16
        RETURNING id`)
      .bind(prev.descricao, prev.categoria, pal.lote_id, pal.id, prev.id, prev.identificador, prev.destino, arred(prev.valor_unitario), custo, classe, prev.palete_id && prev.palete_id !== pal.id ? 1 : 0, endereco, obs, usuario.id, usuario.nome, prev.quantidade)
      .first();
    if (!r) {
      const ja = await db.prepare("SELECT GROUP_CONCAT(codigo) c FROM unidades WHERE previsto_id = ?").bind(prev.id).first();
      throw erro(409, `Este item já foi recebido (${ja.c}).`);
    }
  } else {
    // Cadastro rápido: produto não encontrado na planilha (excedente / não relacionado, aguardando validação).
    const q = d.rapido || {};
    const descricao = texto(q.descricao, 500);
    if (!descricao) throw erro(400, "Informe a descrição do produto.");
    const identificador = texto(q.identificador, 80);
    if (identificador) {
      const existe = await db.prepare("SELECT id FROM previstos WHERE lote_id = ? AND identificador = ?").bind(pal.lote_id, identificador).first();
      if (existe) throw erro(409, "Este identificador está na planilha do lote. Selecione o item pela busca.");
    }
    const categoria = texto(q.categoria, 120);
    const valor = arred(numero(q.valor_sugerido) || 0);
    await db.prepare("INSERT OR IGNORE INTO produtos (descricao, categoria, codigo_barras) VALUES (?, ?, ?)").bind(descricao, categoria, texto(q.codigo_barras, 60)).run();
    r = await db
      .prepare(`INSERT INTO unidades (produto_id, lote_id, palete_id, identificador, destino, descricao, categoria, valor_sugerido, custo_atribuido, classe, excedente, endereco, observacao, recebido_por, recebido_por_nome)
        VALUES ((SELECT id FROM produtos WHERE descricao = ?1 AND IFNULL(categoria,'') = IFNULL(?2,'')), ?3, ?4, ?5, ?6, ?1, ?2, ?7, ?8, ?9, 1, ?10, ?11, ?12, ?13) RETURNING id`)
      .bind(descricao, categoria, pal.lote_id, pal.id, identificador, texto(q.destino, 80) || pal.referencia, valor, arred(valor * pal.fator_custo), classe, endereco, obs, usuario.id, usuario.nome)
      .first();
  }

  const cfg = await configs(db);
  const codigo = formatarCodigo(cfg.prefixo_codigo, r.id);
  const stmts = [
    db.prepare("UPDATE unidades SET codigo = ? WHERE id = ?").bind(codigo, r.id),
    db.prepare(`UPDATE paletes SET status = 'em_andamento', atualizado_por = ?, atualizado_em = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        iniciado_em = COALESCE(iniciado_em, strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id = ? AND status <> 'em_andamento'`).bind(usuario.id, pal.id),
    db.prepare("UPDATE lotes SET status = 'em_conferencia' WHERE id = ? AND status = 'aberto'").bind(pal.lote_id),
    evento(db, usuario, "unidade", r.id, "recebida", { codigo, palete: pal.codigo, previsto: d.previsto_id || null, excedente: !d.previsto_id, classe }),
    ...pendencias.map((p) => db.prepare("INSERT INTO pendencias (unidade_id, descricao, peca_necessaria, criado_por, criado_por_nome) VALUES (?, ?, ?, ?, ?)").bind(r.id, p.descricao, p.peca, usuario.id, usuario.nome)),
  ];
  await db.batch(stmts);
  const u = await db.prepare("SELECT * FROM unidades WHERE id = ?").bind(r.id).first();
  return json({ ok: true, unidade: { ...u, pendencias: pendencias.length } }, 201);
}
