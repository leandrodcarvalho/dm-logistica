import { json, erro, exigir, pode, lerJson, texto, numero, gerarHashSenha, validarSenha, evento, FUNCOES, configs, agora } from "../lib.js";

// ---------- Usuários ----------
export async function listarUsuarios({ db, usuario }) {
  exigir(usuario, "usuarios");
  const { results } = await db.prepare("SELECT id, nome, email, funcoes, ativo, trocar_senha, criado_em FROM usuarios ORDER BY nome").all();
  return json({
    usuarios: results.map((u) => ({ ...u, funcoes: JSON.parse(u.funcoes), ativo: !!u.ativo, trocar_senha: !!u.trocar_senha })),
    funcoes: Object.entries(FUNCOES).map(([id, f]) => ({ id, nome: f.nome, permissoes: f.permissoes })),
  });
}

export async function salvarUsuario({ request, db, usuario, params }) {
  exigir(usuario, "usuarios");
  const d = await lerJson(request);
  const id = params.id ? Number(params.id) : null;
  const nome = texto(d.nome, 120);
  const funcoes = (Array.isArray(d.funcoes) ? d.funcoes : []).filter((f) => FUNCOES[f]);
  if (!nome) throw erro(400, "Informe o nome.");
  if (!funcoes.length) throw erro(400, "Selecione pelo menos uma função.");
  const ativo = d.ativo === false ? 0 : 1;
  if (id === usuario.id && (!funcoes.includes("admin") || !ativo)) throw erro(400, "Você não pode remover seu próprio acesso de administrador.");

  if (id) {
    const stmts = [db.prepare("UPDATE usuarios SET nome = ?, funcoes = ?, ativo = ? WHERE id = ?").bind(nome, JSON.stringify(funcoes), ativo, id)];
    if (d.senha) {
      validarSenha(d.senha);
      stmts.push(db.prepare("UPDATE usuarios SET senha_hash = ?, trocar_senha = 1 WHERE id = ?").bind(await gerarHashSenha(d.senha), id));
      stmts.push(db.prepare("DELETE FROM sessoes WHERE usuario_id = ?").bind(id));
    }
    if (!ativo) stmts.push(db.prepare("DELETE FROM sessoes WHERE usuario_id = ?").bind(id));
    stmts.push(evento(db, usuario, "usuario", id, "editado", { nome, funcoes, ativo: !!ativo, senha_redefinida: !!d.senha }));
    await db.batch(stmts);
    return json({ ok: true, id });
  }
  const email = texto(d.email, 200)?.toLowerCase();
  if (!email || !email.includes("@")) throw erro(400, "Informe um e-mail válido.");
  validarSenha(d.senha);
  const r = await db
    .prepare("INSERT INTO usuarios (nome, email, senha_hash, funcoes, ativo, trocar_senha) VALUES (?, ?, ?, ?, ?, 1) RETURNING id")
    .bind(nome, email, await gerarHashSenha(d.senha), JSON.stringify(funcoes), ativo)
    .first();
  await evento(db, usuario, "usuario", r.id, "criado", { nome, email, funcoes }).run();
  return json({ ok: true, id: r.id }, 201);
}

// ---------- Fornecedores ----------
export async function listarFornecedores({ db }) {
  const { results } = await db
    .prepare("SELECT f.*, (SELECT COUNT(*) FROM lotes l WHERE l.fornecedor_id = f.id) AS lotes FROM fornecedores f ORDER BY f.nome")
    .all();
  return json({ fornecedores: results.map((f) => ({ ...f, ativo: !!f.ativo })) });
}

export async function salvarFornecedor({ request, db, usuario, params }) {
  exigir(usuario, "fornecedores");
  const d = await lerJson(request);
  const nome = texto(d.nome, 160);
  if (!nome) throw erro(400, "Informe o nome do fornecedor.");
  const v = [nome, texto(d.documento, 30), texto(d.contato, 120), texto(d.telefone, 40), texto(d.email, 160), texto(d.observacoes, 2000), d.ativo === false ? 0 : 1];
  if (params.id) {
    await db.batch([
      db.prepare("UPDATE fornecedores SET nome=?, documento=?, contato=?, telefone=?, email=?, observacoes=?, ativo=? WHERE id=?").bind(...v, Number(params.id)),
      evento(db, usuario, "fornecedor", Number(params.id), "editado", { nome }),
    ]);
    return json({ ok: true, id: Number(params.id) });
  }
  const r = await db.prepare("INSERT INTO fornecedores (nome, documento, contato, telefone, email, observacoes, ativo) VALUES (?,?,?,?,?,?,?) RETURNING id").bind(...v).first();
  await evento(db, usuario, "fornecedor", r.id, "criado", { nome }).run();
  return json({ ok: true, id: r.id }, 201);
}

// ---------- Configurações ----------
export async function lerConfig({ db }) {
  const c = await configs(db);
  return json({
    fator_custo_padrao: Number(c.fator_custo_padrao || 0.34),
    prefixo_codigo: c.prefixo_codigo || "GAMA",
    motivos_pendencia: JSON.parse(c.motivos_pendencia || "[]"),
  });
}

export async function salvarConfig({ request, db, usuario }) {
  exigir(usuario, "config");
  const d = await lerJson(request);
  const stmts = [];
  const set = (k, v) => stmts.push(db.prepare("INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").bind(k, String(v)));
  if (d.fator_custo_padrao !== undefined) {
    const f = numero(d.fator_custo_padrao);
    if (!(f > 0 && f <= 5)) throw erro(400, "Fator de custo inválido.");
    set("fator_custo_padrao", f);
  }
  if (d.prefixo_codigo !== undefined) {
    const p = String(d.prefixo_codigo).trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(p)) throw erro(400, "Prefixo deve ter de 2 a 8 letras ou números.");
    set("prefixo_codigo", p);
  }
  if (Array.isArray(d.motivos_pendencia)) set("motivos_pendencia", JSON.stringify(d.motivos_pendencia.map((m) => texto(m, 120)).filter(Boolean)));
  stmts.push(evento(db, usuario, "config", null, "editada", d));
  await db.batch(stmts);
  return json({ ok: true });
}

// ---------- Painel inicial ----------
export async function painel({ db, usuario }) {
  const hoje = agora().slice(0, 10);
  const desde = new Date(Date.now() - 13 * 86400000).toISOString().slice(0, 10);
  const [sit, cls, pend, hojeR, porDia, lotes, recentes] = await db.batch([
    db.prepare("SELECT situacao, COUNT(*) n FROM unidades GROUP BY situacao"),
    db.prepare("SELECT classe, COUNT(*) n FROM unidades WHERE situacao = 'quarentena' GROUP BY classe"),
    db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT unidade_id) u FROM pendencias WHERE status = 'aberta'"),
    db.prepare("SELECT COUNT(*) n FROM unidades WHERE substr(recebido_em,1,10) = ?").bind(hoje),
    db.prepare("SELECT substr(recebido_em,1,10) dia, COUNT(*) n FROM unidades WHERE recebido_em >= ? GROUP BY dia ORDER BY dia").bind(desde),
    db.prepare(`SELECT l.id, l.numero, l.status, f.nome fornecedor,
        (SELECT IFNULL(SUM(quantidade),0) FROM previstos p WHERE p.lote_id = l.id) previstos,
        (SELECT COUNT(*) FROM unidades u WHERE u.lote_id = l.id AND u.previsto_id IS NOT NULL) recebidos,
        (SELECT COUNT(*) FROM unidades u WHERE u.lote_id = l.id AND u.previsto_id IS NULL) excedentes,
        (SELECT COUNT(*) FROM paletes pa WHERE pa.lote_id = l.id) paletes,
        (SELECT COUNT(*) FROM paletes pa WHERE pa.lote_id = l.id AND pa.status = 'concluido') paletes_concluidos
      FROM lotes l LEFT JOIN fornecedores f ON f.id = l.fornecedor_id WHERE l.status <> 'encerrado' ORDER BY l.id DESC LIMIT 8`),
    db.prepare("SELECT entidade, entidade_id, acao, detalhes, usuario_nome, criado_em FROM eventos WHERE acao NOT IN ('login') ORDER BY id DESC LIMIT 12"),
  ]);
  const porSit = Object.fromEntries(sit.results.map((r) => [r.situacao, r.n]));
  return json({
    situacao: porSit,
    estoque_fisico: sit.results.filter((r) => r.situacao !== "vendido").reduce((s, r) => s + r.n, 0),
    quarentena_por_classe: Object.fromEntries(cls.results.map((r) => [r.classe, r.n])),
    pendencias_abertas: pend.results[0].n,
    unidades_com_pendencia: pend.results[0].u,
    recebidos_hoje: hojeR.results[0].n,
    recebidos_por_dia: porDia.results,
    lotes_abertos: lotes.results,
    atividade: recentes.results.map((e) => ({ ...e, detalhes: e.detalhes ? JSON.parse(e.detalhes) : null })),
    pode_financeiro: pode(usuario, "financeiro"),
  });
}
