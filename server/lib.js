// Utilitários do servidor: respostas, erros, senhas, sessões e permissões.

export class ErroApi extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}
export const erro = (status, msg) => new ErroApi(status, msg);

export const json = (dados, status = 200, headers = {}) =>
  new Response(JSON.stringify(dados), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

export const agora = () => new Date().toISOString();

// ---------- Funções (perfis) e permissões ----------
// Um usuário pode acumular várias funções; as permissões são a união delas.
export const FUNCOES = {
  admin: { nome: "Administrador", permissoes: ["*"] },
  gestor: { nome: "Gestor", permissoes: ["lotes", "importar", "conferir", "classificar", "liberar", "enderecar", "financeiro", "fornecedores", "estornar"] },
  recebimento: { nome: "Operador de recebimento", permissoes: ["conferir"] },
  triagem: { nome: "Operador de triagem", permissoes: ["classificar"] },
  estoquista: { nome: "Estoquista", permissoes: ["enderecar"] },
};

export function permissoesDe(funcoes) {
  const set = new Set();
  for (const f of funcoes || []) for (const p of FUNCOES[f]?.permissoes || []) set.add(p);
  return set;
}
export const pode = (usuario, perm) => usuario.permissoes.has("*") || usuario.permissoes.has(perm);
export function exigir(usuario, perm) {
  if (!pode(usuario, perm)) throw erro(403, "Seu usuário não tem permissão para esta ação.");
}

// ---------- Senhas (PBKDF2-SHA256 via WebCrypto) ----------
// Iterações moderadas para caber no limite de CPU do plano gratuito do Cloudflare.
// O número fica salvo junto do hash e pode ser aumentado no futuro.
const ITERACOES = 20000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derivar(senha, salt, iteracoes) {
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iteracoes }, chave, 256);
}
export async function gerarHashSenha(senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERACOES}$${b64(salt)}$${b64(await derivar(senha, salt, ITERACOES))}`;
}
export async function conferirSenha(senha, armazenado) {
  const [alg, it, salt, hash] = String(armazenado).split("$");
  if (alg !== "pbkdf2") return false;
  const calc = b64(await derivar(senha, deB64(salt), Number(it)));
  if (calc.length !== hash.length) return false;
  let dif = 0;
  for (let i = 0; i < calc.length; i++) dif |= calc.charCodeAt(i) ^ hash.charCodeAt(i);
  return dif === 0;
}
export function validarSenha(senha) {
  if (!senha || String(senha).length < 8) throw erro(400, "A senha precisa ter pelo menos 8 caracteres.");
}

// ---------- Sessões (token aleatório em cookie HttpOnly; no banco fica só o hash) ----------
export const COOKIE = "dm_sessao";
const DURACAO_DIAS = 14;

export async function sha256(texto) {
  const buf = await crypto.subtle.digest("SHA-256", typeof texto === "string" ? new TextEncoder().encode(texto) : texto);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function criarSessao(db, usuarioId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]);
  const expira = new Date(Date.now() + DURACAO_DIAS * 86400000).toISOString();
  await db.batch([
    db.prepare("DELETE FROM sessoes WHERE expira_em < ?").bind(agora()),
    db.prepare("INSERT INTO sessoes (token_hash, usuario_id, expira_em) VALUES (?, ?, ?)").bind(await sha256(token), usuarioId, expira),
  ]);
  return { token, expira };
}

export function cookieSessao(token, expira, seguro = true) {
  const partes = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (seguro) partes.push("Secure");
  partes.push(token ? `Expires=${new Date(expira).toUTCString()}` : "Max-Age=0");
  return partes.join("; ");
}

export function lerCookie(request, nome) {
  const c = request.headers.get("cookie") || "";
  const m = c.match(new RegExp(`(?:^|;\\s*)${nome}=([^;]+)`));
  return m ? m[1] : null;
}

export async function usuarioDaSessao(db, request) {
  const token = lerCookie(request, COOKIE);
  if (!token) return null;
  const u = await db
    .prepare("SELECT u.id, u.nome, u.email, u.funcoes, u.ativo, u.trocar_senha FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ? AND s.expira_em > ?")
    .bind(await sha256(token), agora())
    .first();
  if (!u || !u.ativo) return null;
  const funcoes = JSON.parse(u.funcoes || "[]");
  return { id: u.id, nome: u.nome, email: u.email, funcoes, permissoes: permissoesDe(funcoes), trocar_senha: !!u.trocar_senha, token };
}

export const usuarioPublico = (u) => ({
  id: u.id, nome: u.nome, email: u.email, funcoes: u.funcoes, trocar_senha: u.trocar_senha,
  permissoes: u.permissoes.has("*") ? ["*"] : [...u.permissoes],
});

// ---------- Histórico ----------
export function evento(db, usuario, entidade, entidadeId, acao, detalhes) {
  return db
    .prepare("INSERT INTO eventos (entidade, entidade_id, acao, detalhes, usuario_id, usuario_nome) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(entidade, entidadeId ?? null, acao, detalhes ? JSON.stringify(detalhes) : null, usuario?.id ?? null, usuario?.nome ?? null);
}

// ---------- Diversos ----------
export const texto = (v, max = 500) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
export const numero = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
export const inteiro = (v) => {
  const n = numero(v);
  return n === null ? null : Math.trunc(n);
};
export const arred = (n, casas = 2) => Math.round((Number(n) || 0) * 10 ** casas) / 10 ** casas;

export async function lerJson(request) {
  try {
    return await request.json();
  } catch {
    throw erro(400, "Corpo da requisição inválido.");
  }
}

export async function configs(db) {
  const { results } = await db.prepare("SELECT chave, valor FROM config").all();
  return Object.fromEntries(results.map((r) => [r.chave, r.valor]));
}

export const formatarCodigo = (prefixo, id) => `${prefixo || "GAMA"}-${String(id).padStart(6, "0")}`;
