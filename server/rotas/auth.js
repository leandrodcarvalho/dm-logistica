import { json, erro, lerJson, conferirSenha, gerarHashSenha, validarSenha, criarSessao, cookieSessao, sha256, usuarioPublico, evento, permissoesDe, texto } from "../lib.js";

const seguro = (url) => url.protocol === "https:";

export async function login({ request, db, url }) {
  const { email, senha } = await lerJson(request);
  if (!email || !senha) throw erro(400, "Informe e-mail e senha.");
  const u = await db.prepare("SELECT * FROM usuarios WHERE email = ?").bind(String(email).trim()).first();
  const ok = u && (await conferirSenha(String(senha), u.senha_hash));
  if (!ok) throw erro(401, "E-mail ou senha inválidos.");
  if (!u.ativo) throw erro(403, "Usuário desativado. Fale com o administrador.");
  const { token, expira } = await criarSessao(db, u.id);
  await evento(db, u, "usuario", u.id, "login").run();
  const funcoes = JSON.parse(u.funcoes);
  const pub = usuarioPublico({ ...u, funcoes, permissoes: permissoesDe(funcoes), trocar_senha: !!u.trocar_senha });
  return json({ usuario: pub }, 200, { "set-cookie": cookieSessao(token, expira, seguro(url)) });
}

export async function logout({ db, usuario, url }) {
  if (usuario) await db.prepare("DELETE FROM sessoes WHERE token_hash = ?").bind(await sha256(usuario.token)).run();
  return json({ ok: true }, 200, { "set-cookie": cookieSessao("", 0, seguro(url)) });
}

// Devolve o usuário logado. Se ainda não existe nenhum usuário, avisa que é o primeiro acesso.
export async function eu({ db, usuario }) {
  if (usuario) return json({ usuario: usuarioPublico(usuario) });
  const { n } = await db.prepare("SELECT COUNT(*) n FROM usuarios").first();
  return json({ usuario: null, primeiro_acesso: n === 0 });
}

export async function trocarSenha({ request, db, usuario }) {
  const { senha_atual, nova_senha } = await lerJson(request);
  const u = await db.prepare("SELECT senha_hash FROM usuarios WHERE id = ?").bind(usuario.id).first();
  if (!(await conferirSenha(String(senha_atual || ""), u.senha_hash))) throw erro(400, "A senha atual não confere.");
  validarSenha(nova_senha);
  await db.batch([
    db.prepare("UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE id = ?").bind(await gerarHashSenha(nova_senha), usuario.id),
    db.prepare("DELETE FROM sessoes WHERE usuario_id = ? AND token_hash <> ?").bind(usuario.id, await sha256(usuario.token)),
    evento(db, usuario, "usuario", usuario.id, "trocou_senha"),
  ]);
  return json({ ok: true });
}

// Primeiro acesso: só funciona com o banco sem nenhum usuário. Cria o administrador.
export async function primeiroAcesso({ request, db, url }) {
  const { nome, email, senha } = await lerJson(request);
  const { n } = await db.prepare("SELECT COUNT(*) n FROM usuarios").first();
  if (n > 0) throw erro(403, "O sistema já foi configurado.");
  if (!texto(nome) || !texto(email)) throw erro(400, "Informe nome e e-mail.");
  validarSenha(senha);
  // INSERT condicionado: mesmo com duas requisições simultâneas, só um administrador é criado.
  const r = await db
    .prepare("INSERT INTO usuarios (nome, email, senha_hash, funcoes) SELECT ?, ?, ?, '[\"admin\"]' WHERE NOT EXISTS (SELECT 1 FROM usuarios) RETURNING id")
    .bind(texto(nome, 120), texto(email, 200).toLowerCase(), await gerarHashSenha(senha))
    .first();
  if (!r) throw erro(403, "O sistema já foi configurado.");
  return login({ request: new Request(url, { method: "POST", body: JSON.stringify({ email, senha }) }), db, url });
}
