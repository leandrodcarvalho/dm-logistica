// DM Logística — inicialização, rotas e layout.
import { api, quandoSessaoExpirar } from "./api.js";
import { h, toast, logo, pode, modal, field, formData } from "./ui.js";
import * as login from "./views/login.js";
import * as painel from "./views/painel.js";
import * as lotes from "./views/lotes.js";
import * as lote from "./views/lote.js";
import * as importar from "./views/importar.js";
import * as conferencia from "./views/conferencia.js";
import * as estoque from "./views/estoque.js";
import * as pendencias from "./views/pendencias.js";
import * as fornecedores from "./views/fornecedores.js";
import * as usuarios from "./views/usuarios.js";
import * as config from "./views/config.js";

const I = (d) => `<path d="${d}"/>`;
const ICON = {
  painel: I("M3 13h8V3H3zm0 8h8v-6H3zm10 0h8V11h-8zm0-18v6h8V3z"),
  lotes: I("M20 7l-8-4-8 4v10l8 4 8-4zM12 5.2 17.6 8 12 10.8 6.4 8zM6 9.6l5 2.5v6.3l-5-2.5zm7 8.8v-6.3l5-2.5v6.3z"),
  conferencia: I("M2 5h2v14H2zm3 0h1v14H5zm2 0h3v14H7zm4 0h1v14h-1zm3 0h2v14h-2zm3 0h1v14h-1zm2 0h3v14h-3z"),
  estoque: I("M4 4h16v4H4zm1 5h14v11H5zm4 3v2h6v-2z"),
  pendencias: I("M12 2 1 21h22zm0 4.5L19.5 19h-15zM11 10v4h2v-4zm0 6v2h2v-2z"),
  fornecedores: I("M3 7h12v9H3zm12 3h4l3 3v3h-7zM6.5 20a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm11 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"),
  usuarios: I("M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-3.3 0-7 1.7-7 4v3h14v-3c0-2.3-3.7-4-7-4zm8-2a3 3 0 1 0 0-6v6zm1.5 2.1c1.5.8 2.5 2 2.5 3.4V20h2v-3.5c0-1.6-1.9-2.9-4.5-3.4z"),
  config: I("M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.7 7.7 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1L11 21h4l.4-2.9c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"),
  sair: I("M10 17l1.4-1.4-2.6-2.6H20v-2H8.8l2.6-2.6L10 7l-5 5zM4 5h8V3H4a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h8v-2H4z"),
};

// Menu: rota, rótulo, permissão exigida (null = todos)
const MENU = [
  ["painel", "Painel", null],
  ["lotes", "Lotes", null],
  ["conferencia", "Conferência", "conferir"],
  ["estoque", "Estoque", null],
  ["pendencias", "Pendências", null],
  ["fornecedores", "Fornecedores", null],
  ["usuarios", "Usuários", "usuarios"],
  ["config", "Configurações", "config"],
];

const state = { user: null };
const root = document.getElementById("app");
export const navigate = (rota) => (location.hash = `#/${rota}`);

function rotaAtual() {
  const [caminho, query] = location.hash.replace(/^#\/?/, "").split("?");
  return { partes: (caminho || "").split("/").filter(Boolean), params: new URLSearchParams(query || "") };
}

function resolver(partes) {
  const [a, b, c] = partes;
  if (a === "painel") return [painel, "Painel", "painel"];
  if (a === "lotes" && !b) return [lotes, "Lotes", "lotes"];
  if (a === "lotes" && b && c === "importar") return [importar, "Importar planilha", "lotes", "importar"];
  if (a === "lotes" && b) return [lote, "Lote", "lotes"];
  if (a === "conferencia") return [conferencia, "Conferência", "conferencia", "conferir"];
  if (a === "estoque") return [estoque, "Estoque", "estoque"];
  if (a === "pendencias") return [pendencias, "Pendências", "pendencias"];
  if (a === "fornecedores") return [fornecedores, "Fornecedores", "fornecedores"];
  if (a === "usuarios") return [usuarios, "Usuários", "usuarios", "usuarios"];
  if (a === "config") return [config, "Configurações", "config", "config"];
  return null;
}

async function render() {
  const { partes, params } = rotaAtual();
  if (!state.user) {
    if (partes[0] !== "login") return navigate("login");
    root.replaceChildren(await login.render({ onLogin }));
    document.title = "Entrar · DM Logística";
    return;
  }
  const r = resolver(partes);
  if (!r) return navigate("painel");
  const [view, titulo, menu, perm] = r;
  if (perm && !pode(state.user, perm)) {
    toast("Seu usuário não tem acesso a esta tela.", "erro");
    return navigate("painel");
  }
  document.title = `${titulo} · DM Logística`;
  const main = h("main", { class: "content", id: "conteudo" }, h("div", { class: "loading" }, "Carregando…"));
  root.replaceChildren(layout(menu, main));
  const hashNoInicio = location.hash;
  try {
    const el = await view.render({ user: state.user, partes, params, navigate, refresh: render });
    if (location.hash === hashNoInicio) main.replaceChildren(el);
  } catch (e) {
    console.error(e);
    if (e.status === 401) return;
    main.replaceChildren(h("div", { class: "card error-card" }, h("h2", {}, "Não foi possível carregar"), h("p", {}, e.message), h("button", { class: "btn btn-ghost", onclick: render }, "Tentar de novo")));
  }
}

function layout(ativo, main) {
  const u = state.user;
  const itens = MENU.filter(([, , p]) => !p || pode(u, p));
  const link = ([rota, rotulo]) =>
    h("a", { href: `#/${rota}`, class: `nav-link ${rota === ativo ? "active" : ""}`, "aria-current": rota === ativo ? "page" : null },
      h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", html: ICON[rota] }), h("span", {}, rotulo));
  const funcoes = u.permissoes.includes("*") ? "Administrador" : u.funcoes.map((f) => ({ gestor: "Gestor", recebimento: "Recebimento", triagem: "Triagem", estoquista: "Estoque" })[f] || f).join(" · ");
  return h("div", { class: "shell" },
    h("aside", { class: "sidebar" },
      h("div", { class: "brand" }, logo(), h("div", {}, h("strong", {}, "DM Logística"), h("small", {}, "Recebimento e estoque"))),
      h("nav", { class: "nav", "aria-label": "Menu principal" }, itens.map(link)),
      h("div", { class: "user-card" },
        h("button", { class: "avatar", title: "Minha conta", onclick: minhaConta }, u.nome.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()),
        h("div", { class: "user-info" }, h("strong", {}, u.nome), h("span", { class: "perfil" }, funcoes)),
        h("button", { class: "icon-btn", title: "Sair", "aria-label": "Sair", onclick: sair }, h("svg", { viewBox: "0 0 24 24", html: ICON.sair })))
    ),
    h("div", { class: "main-col" }, main),
    h("nav", { class: "bottom-nav", "aria-label": "Menu" }, itens.map(link),
      h("button", { class: "nav-link", onclick: minhaConta }, h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", html: ICON.usuarios }), h("span", {}, "Conta")))
  );
}

function minhaConta(obrigatorio = false) {
  const btn = h("button", { class: "btn btn-primary", type: "submit" }, "Alterar senha");
  const form = h("form", {
    class: "form-grid",
    onsubmit: async (e) => {
      e.preventDefault();
      const d = formData(form);
      if (d.nova_senha !== d.confirmar) return toast("A confirmação não confere com a nova senha.", "erro");
      btn.disabled = true;
      try {
        await api.post("/api/auth/senha", d);
        state.user.trocar_senha = false;
        toast("Senha alterada.");
        m.close();
      } catch (err) {
        toast(err.message, "erro");
        btn.disabled = false;
      }
    },
  },
    h("p", { class: "field-full muted" }, obrigatorio === true ? "Por segurança, defina uma senha pessoal antes de continuar." : `${state.user.nome} · ${state.user.email}`),
    field("Senha atual", h("input", { name: "senha_atual", type: "password", required: true, autocomplete: "current-password" }), { full: true }),
    field("Nova senha", h("input", { name: "nova_senha", type: "password", required: true, minlength: 8, autocomplete: "new-password" }), { hint: "Mínimo de 8 caracteres." }),
    field("Confirmar nova senha", h("input", { name: "confirmar", type: "password", required: true, minlength: 8, autocomplete: "new-password" })),
    h("div", { class: "form-actions field-full" }, obrigatorio !== true && h("button", { type: "button", class: "btn btn-ghost", onclick: sair }, "Sair do sistema"), btn)
  );
  const m = modal("Minha conta", form, { wide: true });
}

async function onLogin(user) {
  state.user = user;
  navigate("painel");
  render();
  if (user.trocar_senha) setTimeout(() => minhaConta(true), 300);
}

async function sair() {
  try { await api.post("/api/auth/logout"); } catch {}
  state.user = null;
  document.querySelectorAll(".modal-overlay").forEach((m) => m.remove());
  navigate("login");
}

quandoSessaoExpirar(() => {
  if (!state.user) return;
  state.user = null;
  toast("Sua sessão expirou. Entre novamente.", "info");
  navigate("login");
});

window.addEventListener("hashchange", render);

(async function boot() {
  try {
    const r = await api.get("/api/auth/eu");
    state.user = r.usuario;
    login.setPrimeiroAcesso(!!r.primeiro_acesso);
  } catch (e) {
    console.error(e);
  }
  if (state.user && location.hash.startsWith("#/login")) navigate("painel");
  render();
  if (state.user?.trocar_senha) setTimeout(() => minhaConta(true), 300);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
