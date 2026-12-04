import { h, brl, num, pageHeader, field, select, formData, modal, toast, badge, emptyState, pode, progresso } from "../ui.js";
import { api } from "../api.js";

export const STATUS_LOTE = { aberto: ["Aberto", "neutral"], em_conferencia: ["Em conferência", "warning"], encerrado: ["Encerrado", "good"] };
export const dataBr = (d) => (d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString("pt-BR") : "—");

export async function render(ctx) {
  const { lotes } = await api.get("/api/lotes");
  const fin = pode(ctx.user, "financeiro");
  const podeEditar = pode(ctx.user, "lotes");

  const corpo = lotes.length
    ? h("div", { class: "table-wrap" }, h("table", { class: "table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Lote"), h("th", {}, "Fornecedor"), h("th", {}, "Recebimento"), h("th", {}, "Conferência"), h("th", { class: "num" }, "Paletes"), h("th", { class: "num" }, "Excedentes"), fin && h("th", { class: "num" }, "Valor original"), fin && h("th", { class: "num" }, "Pago"), h("th", {}, "Status"))),
        h("tbody", {}, lotes.map((l) => h("tr", { class: "row-link", onclick: () => ctx.navigate(`lotes/${l.id}`) },
          h("td", {}, h("a", { href: `#/lotes/${l.id}`, class: "strong" }, `Lote ${l.numero}`)),
          h("td", {}, l.fornecedor_nome || "—"),
          h("td", { class: "nowrap" }, dataBr(l.data_recebimento)),
          h("td", { style: { minWidth: "180px" } }, l.previstos ? progresso(l.recebidos - l.excedentes, l.previstos) : h("span", { class: "muted" }, "Planilha não importada")),
          h("td", { class: "num" }, `${l.paletes_concluidos}/${l.paletes}`),
          h("td", { class: "num" }, num(l.excedentes)),
          fin && h("td", { class: "num" }, brl(l.valor_original ?? l.valor_original_planilha)),
          fin && h("td", { class: "num" }, l.valor_pago != null ? brl(l.valor_pago) : "—"),
          h("td", {}, badge(...STATUS_LOTE[l.status]))
        )))
      ))
    : emptyState("Nenhum lote cadastrado ainda. Comece cadastrando o lote e depois importe a planilha do fornecedor.");

  return h("div", {},
    pageHeader("Lotes", "Cada aquisição do fornecedor, com sua planilha, paletes e conferência.",
      podeEditar && h("button", { class: "btn btn-primary", onclick: () => abrirFormLote(ctx) }, "+ Novo lote")),
    h("div", { class: "card card-flush" }, corpo)
  );
}

export async function abrirFormLote(ctx, l = {}) {
  const [{ fornecedores }, cfg] = await Promise.all([api.get("/api/fornecedores"), api.get("/api/config")]);
  const fin = pode(ctx.user, "financeiro");
  const novo = !l.id;
  const btn = h("button", { class: "btn btn-primary", type: "submit" }, novo ? "Cadastrar lote" : "Salvar");
  const n = (name, v, attrs = {}) => h("input", { name, type: "number", step: "0.01", min: "0", value: v ?? "", ...attrs });
  const form = h("form", {
    class: "form-grid",
    onsubmit: async (e) => {
      e.preventDefault();
      const d = formData(form);
      d.validado_financeiro = form.elements.validado_financeiro?.checked;
      btn.disabled = true;
      try {
        const r = novo ? await api.post("/api/lotes", d) : await api.put(`/api/lotes/${l.id}`, d);
        toast(novo ? "Lote cadastrado." : "Lote atualizado.");
        m.close();
        novo ? ctx.navigate(`lotes/${r.id}`) : ctx.refresh();
      } catch (err) {
        toast(err.message, "erro");
        btn.disabled = false;
      }
    },
  },
    h("h3", { class: "field-full form-section" }, "Identificação"),
    field("Número do lote", h("input", { name: "numero", required: true, value: l.numero || "", placeholder: "Ex.: 838" })),
    field("Fornecedor", select("fornecedor_id", [["", "Selecione…"], ...fornecedores.filter((f) => f.ativo || f.id === l.fornecedor_id).map((f) => [f.id, f.nome])], l.fornecedor_id), { hint: fornecedores.length ? null : "Cadastre fornecedores no menu Fornecedores." }),
    field("Data da aquisição", h("input", { name: "data_aquisicao", type: "date", value: l.data_aquisicao || "" })),
    field("Data do recebimento", h("input", { name: "data_recebimento", type: "date", value: l.data_recebimento || new Date().toISOString().slice(0, 10) })),
    field("Responsável pelo recebimento", h("input", { name: "responsavel", value: l.responsavel || ctx.user.nome })),
    h("div", {}),
    h("h3", { class: "field-full form-section" }, "Quantidades informadas"),
    field("Paletes", h("input", { name: "qtd_paletes", type: "number", min: "0", step: "1", value: l.qtd_paletes ?? "" }), { hint: "Se vazio, usa a quantidade de DESTINOS da planilha." }),
    field("Caixas aleatórias", h("input", { name: "qtd_caixas", type: "number", min: "0", step: "1", value: l.qtd_caixas ?? "" })),
    field("Produtos previstos", h("input", { name: "qtd_prevista", type: "number", min: "0", step: "1", value: l.qtd_prevista ?? "" }), { hint: "Se vazio, usa o total da planilha." }),
    fin && h("h3", { class: "field-full form-section" }, "Valores"),
    fin && field("Valor original informado (R$)", n("valor_original", l.valor_original), { hint: "Se vazio, usa a soma da planilha." }),
    fin && field("Valor efetivamente pago (R$)", n("valor_pago", l.valor_pago)),
    fin && field("Fator de custo", n("fator_custo", l.fator_custo ?? cfg.fator_custo_padrao, { step: "0.0001" }), { hint: "Custo de aquisição = valor original × fator." }),
    fin && field("Frete e despesas (R$)", n("frete_despesas", l.frete_despesas)),
    fin && !novo && h("label", { class: "check field-full" }, h("input", { type: "checkbox", name: "validado_financeiro", checked: !!l.validado_financeiro }), " Custo validado pelo financeiro (trava o fator)"),
    field("Documentos e observações", h("textarea", { name: "observacoes", rows: 3 }, l.observacoes || ""), { full: true }),
    h("div", { class: "form-actions field-full" }, h("button", { type: "button", class: "btn btn-ghost", onclick: () => m.close() }, "Cancelar"), btn)
  );
  const m = modal(novo ? "Novo lote" : `Editar lote ${l.numero}`, form, { wide: true });
}
