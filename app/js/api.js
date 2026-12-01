// Cliente da API (mesma origem; a sessão vai no cookie HttpOnly).
export class ErroHttp extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}

let aoExpirar = () => {};
export const quandoSessaoExpirar = (fn) => (aoExpirar = fn);

async function chamar(metodo, caminho, corpo) {
  let r;
  try {
    r = await fetch(caminho, {
      method: metodo,
      credentials: "same-origin",
      headers: corpo !== undefined ? { "content-type": "application/json" } : {},
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new ErroHttp(0, "Sem conexão com o servidor. Verifique a internet e tente de novo.");
  }
  let dados = {};
  try {
    dados = await r.json();
  } catch {}
  if (!r.ok) {
    if (r.status === 401 && !caminho.startsWith("/api/auth/")) aoExpirar();
    throw new ErroHttp(r.status, dados.erro || `Erro ${r.status}`);
  }
  return dados;
}

const qs = (o) => {
  const p = new URLSearchParams(Object.entries(o || {}).filter(([, v]) => v !== "" && v !== null && v !== undefined));
  return p.toString() ? "?" + p : "";
};

export const api = {
  get: (c, params) => chamar("GET", c + qs(params)),
  post: (c, corpo = {}) => chamar("POST", c, corpo),
  put: (c, corpo = {}) => chamar("PUT", c, corpo),
};
