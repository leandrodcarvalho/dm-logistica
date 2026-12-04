// Roteador da API. Recebe (request, env) e devolve Response.
// Usado pelo Cloudflare Pages Functions (functions/api/[[path]].js) e pelo servidor local de testes.
import { ErroApi, json, erro, usuarioDaSessao } from "./lib.js";
import * as auth from "./rotas/auth.js";
import * as cadastros from "./rotas/cadastros.js";
import * as lotes from "./rotas/lotes.js";
import * as conferencia from "./rotas/conferencia.js";
import * as unidades from "./rotas/unidades.js";

const rotas = [];
const rota = (metodo, padrao, fn, publica = false) => {
  const nomes = [];
  const re = new RegExp("^" + padrao.replace(/:(\w+)/g, (_, n) => (nomes.push(n), "([^/]+)")) + "/?$");
  rotas.push({ metodo, re, nomes, fn, publica });
};

// Autenticação e conta
rota("POST", "/api/auth/login", auth.login, true);
rota("POST", "/api/auth/logout", auth.logout, true);
rota("GET", "/api/auth/eu", auth.eu, true);
rota("POST", "/api/auth/senha", auth.trocarSenha);
rota("POST", "/api/auth/primeiro-acesso", auth.primeiroAcesso, true);

// Cadastros e configuração
rota("GET", "/api/usuarios", cadastros.listarUsuarios);
rota("POST", "/api/usuarios", cadastros.salvarUsuario);
rota("PUT", "/api/usuarios/:id", cadastros.salvarUsuario);
rota("GET", "/api/fornecedores", cadastros.listarFornecedores);
rota("POST", "/api/fornecedores", cadastros.salvarFornecedor);
rota("PUT", "/api/fornecedores/:id", cadastros.salvarFornecedor);
rota("GET", "/api/config", cadastros.lerConfig);
rota("PUT", "/api/config", cadastros.salvarConfig);
rota("GET", "/api/painel", cadastros.painel);

// Lotes e importação
rota("GET", "/api/lotes", lotes.listar);
rota("POST", "/api/lotes", lotes.salvar);
rota("GET", "/api/lotes/:id", lotes.detalhe);
rota("PUT", "/api/lotes/:id", lotes.salvar);
rota("POST", "/api/lotes/:id/encerrar", lotes.encerrar);
rota("POST", "/api/lotes/:id/reabrir", lotes.reabrir);
rota("GET", "/api/lotes/:id/relatorio", lotes.relatorio);
rota("GET", "/api/lotes/:id/faltantes", lotes.faltantes);
rota("POST", "/api/lotes/:id/paletes", lotes.criarPalete);
rota("POST", "/api/lotes/:id/importacoes", lotes.iniciarImportacao);
rota("POST", "/api/importacoes/:id/linhas", lotes.enviarLinhas);
rota("POST", "/api/importacoes/:id/concluir", lotes.concluirImportacao);
rota("POST", "/api/importacoes/:id/cancelar", lotes.cancelarImportacao);

// Conferência
rota("GET", "/api/paletes/:id", conferencia.palete);
rota("POST", "/api/paletes/:id/status", conferencia.mudarStatus);
rota("PUT", "/api/paletes/:id", conferencia.editarPalete);
rota("GET", "/api/lotes/:id/buscar", conferencia.buscar);
rota("POST", "/api/conferencia/receber", conferencia.receber);

// Unidades, quarentena e pendências
rota("GET", "/api/unidades", unidades.listar);
rota("GET", "/api/unidades/codigo/:codigo", unidades.porCodigo);
rota("GET", "/api/unidades/:id", unidades.detalhe);
rota("POST", "/api/unidades/:id/classificar", unidades.classificar);
rota("POST", "/api/unidades/:id/liberar", unidades.liberar);
rota("POST", "/api/unidades/:id/reprovar", unidades.reprovar);
rota("POST", "/api/unidades/:id/quarentena", unidades.voltarQuarentena);
rota("POST", "/api/unidades/:id/endereco", unidades.enderecar);
rota("POST", "/api/unidades/:id/estornar", unidades.estornar);
rota("POST", "/api/unidades/:id/pendencias", unidades.criarPendencia);
rota("POST", "/api/pendencias/:id/resolver", unidades.resolverPendencia);
rota("GET", "/api/pendencias", unidades.listarPendencias);

export async function handle(request, env) {
  const url = new URL(request.url);
  const db = env.DB;
  try {
    if (!db) throw erro(500, "Banco de dados não configurado (binding DB ausente).");
    for (const r of rotas) {
      if (r.metodo !== request.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.nomes.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      const usuario = await usuarioDaSessao(db, request);
      if (!r.publica && !usuario) throw erro(401, "Sessão expirada. Entre novamente.");
      // Mudanças só pela própria origem (proteção extra contra CSRF, além do SameSite).
      if (request.method !== "GET") {
        const origem = request.headers.get("origin");
        if (origem && origem !== url.origin) throw erro(403, "Origem não permitida.");
      }
      return await r.fn({ request, env, db, url, params, usuario });
    }
    throw erro(404, "Rota não encontrada.");
  } catch (e) {
    if (e instanceof ErroApi) return json({ erro: e.message }, e.status);
    const msg = String(e?.message || e);
    if (/UNIQUE constraint failed: lotes\.numero/i.test(msg)) return json({ erro: "Já existe um lote com este número." }, 409);
    if (/UNIQUE constraint failed: fornecedores\.nome/i.test(msg)) return json({ erro: "Já existe um fornecedor com este nome." }, 409);
    if (/UNIQUE constraint failed: usuarios\.email/i.test(msg)) return json({ erro: "Já existe um usuário com este e-mail." }, 409);
    if (/UNIQUE constraint failed: importacoes\.arquivo_hash/i.test(msg)) return json({ erro: "Este arquivo já foi importado." }, 409);
    if (/UNIQUE constraint failed: previstos/i.test(msg)) return json({ erro: "A planilha contém identificadores que já existem neste lote." }, 409);
    console.error(e);
    return json({ erro: "Erro interno: " + msg }, 500);
  }
}
