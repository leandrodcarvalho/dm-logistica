import { h, pageHeader, field, formData, modal, toast, badge, emptyState, pode } from "../ui.js";
import { api } from "../api.js";

export async function render(ctx) {
  const { fornecedores } = await api.get("/api/fornecedores");
  const podeEditar = pode(ctx.user, "fornecedores");

  function editar(f = {}) {
    const btn = h("button", { class: "btn btn-primary", type: "submit" }, f.id ? "Salvar" : "Cadastrar");
    const form = h("form", {
      class: "form-grid",
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        try {
          const d = formData(form);
          f.id ? await api.put(`/api/fornecedores/${f.id}`, d) : await api.post("/api/fornecedores", d);
          toast("Fornecedor salvo.");
          m.close();
          ctx.refresh();
        } catch (err) {
          toast(err.message, "erro");
          btn.disabled = false;
        }
      },
    },
      field("Nome", h("input", { name: "nome", required: true, value: f.nome || "" }), { full: true }),
      field("CNPJ / CPF", h("input", { name: "documento", value: f.documento || "" })),
      field("Contato", h("input", { name: "contato", value: f.contato || "" })),
      field("Telefone", h("input", { name: "telefone", type: "tel", value: f.telefone || "" })),
      field("E-mail", h("input", { name: "email", type: "email", value: f.email || "" })),
      field("Observações", h("textarea", { name: "observacoes", rows: 3 }, f.observacoes || ""), { full: true }),
      h("label", { class: "check field-full" }, h("input", { type: "checkbox", name: "ativo", checked: f.ativo !== false }), " Ativo"),
      h("div", { class: "form-actions field-full" }, h("button", { type: "button", class: "btn btn-ghost", onclick: () => m.close() }, "Cancelar"), btn)
    );
    const m = modal(f.id ? `Editar ${f.nome}` : "Novo fornecedor", form, { wide: true });
  }

  return h("div", {},
    pageHeader("Fornecedores", "Quem vende os lotes.", podeEditar && h("button", { class: "btn btn-primary", onclick: () => editar() }, "+ Novo fornecedor")),
    h("div", { class: "card card-flush" }, fornecedores.length
      ? h("div", { class: "table-wrap" }, h("table", { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Nome"), h("th", {}, "Documento"), h("th", {}, "Contato"), h("th", { class: "num" }, "Lotes"), h("th", {}, "Situação"), h("th", {}, ""))),
          h("tbody", {}, fornecedores.map((f) => h("tr", {},
            h("td", { class: "strong" }, f.nome), h("td", {}, f.documento || "—"), h("td", {}, [f.contato, f.telefone, f.email].filter(Boolean).join(" · ") || "—"),
            h("td", { class: "num" }, f.lotes), h("td", {}, f.ativo ? badge("Ativo", "good") : badge("Inativo", "neutral")),
            h("td", { class: "actions" }, podeEditar && h("button", { class: "btn btn-sm btn-ghost", onclick: () => editar(f) }, "Editar")))))))
      : emptyState("Nenhum fornecedor cadastrado."))
  );
}
