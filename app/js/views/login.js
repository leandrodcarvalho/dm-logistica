import { h, logo } from "../ui.js";
import { api } from "../api.js";

let primeiroAcesso = false;
export const setPrimeiroAcesso = (v) => (primeiroAcesso = v);

export async function render({ onLogin }) {
  const erro = h("div", { class: "form-error", role: "alert", hidden: true });
  const btn = h("button", { class: "btn btn-primary btn-block", type: "submit" }, primeiroAcesso ? "Criar administrador e entrar" : "Entrar");
  const nome = h("input", { name: "nome", autocomplete: "name", required: true, placeholder: "Seu nome" });
  const email = h("input", { name: "email", type: "email", autocomplete: "username", required: true, placeholder: "voce@empresa.com" });
  const senha = h("input", { name: "senha", type: "password", autocomplete: primeiroAcesso ? "new-password" : "current-password", required: true, minlength: primeiroAcesso ? 8 : null, placeholder: "••••••••" });

  const enviar = async (e) => {
    e.preventDefault();
    erro.hidden = true;
    btn.disabled = true;
    try {
      const r = primeiroAcesso
        ? await api.post("/api/auth/primeiro-acesso", { nome: nome.value, email: email.value, senha: senha.value })
        : await api.post("/api/auth/login", { email: email.value, senha: senha.value });
      primeiroAcesso = false;
      onLogin(r.usuario);
    } catch (err) {
      erro.textContent = err.message;
      erro.hidden = false;
      btn.disabled = false;
    }
  };

  return h("div", { class: "login-page" },
    h("section", { class: "login-art", "aria-hidden": "true" },
      h("div", { class: "login-art-inner" },
        h("p", { class: "eyebrow" }, "Lotes · Paletes · Unidades"),
        h("h2", {}, "Cada item conferido, identificado e no lugar certo."),
        h("p", {}, "Importe a planilha do fornecedor, confira palete por palete e acompanhe cada unidade da quarentena até a liberação."),
        h("div", { class: "boxes" }, ...[0, 1, 2, 3, 4, 5].map((i) => h("span", { class: "box", style: { animationDelay: `${i * 0.08}s` } })))
      )
    ),
    h("section", { class: "login-form-wrap" },
      h("form", { class: "login-card", onsubmit: enviar },
        h("div", { class: "brand brand-lg" }, logo(48), h("div", {}, h("strong", {}, "DM Logística"), h("small", {}, "Recebimento, conferência e estoque"))),
        h("h1", {}, primeiroAcesso ? "Primeiro acesso" : "Entrar"),
        primeiroAcesso && h("p", { class: "muted" }, "Nenhum usuário cadastrado ainda. Crie agora o administrador do sistema."),
        primeiroAcesso && h("label", { class: "field" }, h("span", { class: "field-label" }, "Nome"), nome),
        h("label", { class: "field" }, h("span", { class: "field-label" }, "E-mail"), email),
        h("label", { class: "field" }, h("span", { class: "field-label" }, primeiroAcesso ? "Senha (mínimo 8 caracteres)" : "Senha"), senha),
        erro,
        btn
      )
    )
  );
}
