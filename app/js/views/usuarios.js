import { h, pageHeader, field, formData, modal, toast, badge } from "../ui.js";
import { api } from "../api.js";

const PERM = { lotes: "lotes", importar: "importar planilha", conferir: "conferir/receber", classificar: "testar e classificar", liberar: "liberar/reprovar", enderecar: "endereçar", financeiro: "ver custos", fornecedores: "fornecedores", estornar: "desfazer recebimentos", "*": "tudo, inclusive usuários e configurações" };

export async function render(ctx) {
  const { usuarios, funcoes } = await api.get("/api/usuarios");
  const nomeFuncao = Object.fromEntries(funcoes.map((f) => [f.id, f.nome]));

  function editar(u = {}) {
    const novo = !u.id;
    const btn = h("button", { class: "btn btn-primary", type: "submit" }, novo ? "Criar usuário" : "Salvar");
    const form = h("form", {
      class: "form-grid",
      onsubmit: async (e) => {
        e.preventDefault();
        const d = formData(form);
        d.funcoes = funcoes.map((f) => f.id).filter((id) => form.elements["f_" + id].checked);
        btn.disabled = true;
        try {
          novo ? await api.post("/api/usuarios", d) : await api.put(`/api/usuarios/${u.id}`, d);
          toast(novo ? "Usuário criado. Ele deverá trocar a senha no primeiro acesso." : "Usuário atualizado.");
          m.close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "erro");
          btn.disabled = false;
        }
      },
    },
      field("Nome", h("input", { name: "nome", required: true, value: u.nome || "" })),
      field("E-mail (login)", h("input", { name: "email", type: "email", required: novo, disabled: !novo, value: u.email || "" })),
      field(novo ? "Senha inicial" : "Redefinir senha (opcional)", h("input", { name: "senha", type: "password", minlength: 8, required: novo, autocomplete: "new-password" }), { hint: "Mínimo 8 caracteres. O usuário troca no primeiro acesso." }),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "ativo", checked: u.ativo !== false }), " Acesso ativo"),
      h("fieldset", { class: "field-full funcoes" }, h("legend", { class: "field-label" }, "Funções (pode marcar mais de uma)"),
        funcoes.map((f) => h("label", { class: "check funcao" }, h("input", { type: "checkbox", name: "f_" + f.id, checked: (u.funcoes || ["recebimento"]).includes(f.id) }),
          h("span", {}, h("strong", {}, f.nome), h("small", { class: "muted block" }, f.permissoes.map((p) => PERM[p] || p).join(", ")))))),
      h("div", { class: "form-actions field-full" }, h("button", { type: "button", class: "btn btn-ghost", onclick: () => m.close() }, "Cancelar"), btn)
    );
    const m = modal(novo ? "Novo usuário" : `Editar ${u.nome}`, form, { wide: true });
  }

  return h("div", {},
    pageHeader("Usuários", "Quem acessa o sistema e o que cada um pode fazer.", h("button", { class: "btn btn-primary", onclick: () => editar() }, "+ Novo usuário")),
    h("div", { class: "card card-flush" }, h("div", { class: "table-wrap" }, h("table", { class: "table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Nome"), h("th", {}, "E-mail"), h("th", {}, "Funções"), h("th", {}, "Acesso"), h("th", {}, ""))),
      h("tbody", {}, usuarios.map((u) => h("tr", {},
        h("td", { class: "strong" }, u.nome, u.id === ctx.user.id && h("small", { class: "muted" }, " (você)")),
        h("td", {}, u.email),
        h("td", {}, u.funcoes.map((f) => h("span", { class: "tag" }, nomeFuncao[f] || f))),
        h("td", {}, u.ativo ? badge("Ativo", "good") : badge("Bloqueado", "neutral"), u.trocar_senha && h("small", { class: "muted block" }, "senha provisória")),
        h("td", { class: "actions" }, h("button", { class: "btn btn-sm btn-ghost", onclick: () => editar(u) }, "Editar"))
      )))
    )))
  );
}
