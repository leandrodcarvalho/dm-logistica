// Banco pesquisável de unidades aguardando recuperação (pendências abertas).
import { h, num, pageHeader, emptyState, dataHora, classeBadge, debounce, baixarCsv } from "../ui.js";
import { api } from "../api.js";
import { abrirUnidade } from "./estoque.js";

export async function render(ctx) {
  const busca = h("input", { type: "search", placeholder: "Buscar por peça, problema, produto ou código… (ex.: carregador)", value: ctx.params.get("q") || "", "aria-label": "Buscar pendências" });
  const resumo = h("div", { class: "table-summary" });
  const tabela = h("div", { class: "table-wrap" });
  let lista = [];

  async function carregar() {
    ({ pendencias: lista } = await api.get("/api/pendencias", { q: busca.value.trim() }));
    const porMotivo = {};
    lista.forEach((p) => (porMotivo[p.descricao] = (porMotivo[p.descricao] || 0) + 1));
    resumo.replaceChildren(
      h("span", {}, h("strong", {}, num(lista.length)), " pendência(s) aberta(s) em ", h("strong", {}, num(new Set(lista.map((p) => p.unidade_id)).size)), " unidade(s)"),
      ...Object.entries(porMotivo).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([m, n]) => h("button", { class: "chip", onclick: () => { busca.value = m; carregar(); } }, `${m} (${n})`))
    );
    tabela.replaceChildren(lista.length
      ? h("table", { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Unidade"), h("th", {}, "Produto"), h("th", {}, "Pendência"), h("th", {}, "Peça necessária"), h("th", {}, "Classe"), h("th", {}, "Endereço"), h("th", {}, "Registrada"))),
          h("tbody", {}, lista.map((p) => h("tr", { class: "row-link", onclick: () => abrirUnidade(ctx, p.unidade_id, carregar) },
            h("td", { class: "mono strong nowrap" }, p.codigo),
            h("td", {}, p.unidade_descricao, h("small", { class: "muted block" }, `Lote ${p.lote_numero} · ${p.categoria || ""}`)),
            h("td", {}, h("strong", {}, p.descricao)),
            h("td", {}, p.peca_necessaria || "—"),
            h("td", {}, classeBadge(p.classe)),
            h("td", { class: "mono small" }, p.endereco || "—"),
            h("td", { class: "small" }, `${dataHora(p.criado_em)}`, h("span", { class: "muted block" }, p.criado_por_nome))))))
      : emptyState(busca.value ? "Nenhuma pendência encontrada para esta busca." : "Nenhuma pendência aberta. 🎉"));
  }
  busca.addEventListener("input", debounce(carregar, 300));
  await carregar();

  return h("div", {},
    pageHeader("Pendências", "Produtos aguardando peça, acessório, teste ou reparo. Achou um carregador numa caixa aleatória? Procure aqui quem precisa dele.",
      h("button", { class: "btn btn-ghost", onclick: () => baixarCsv("pendencias.csv", [["Código", "Produto", "Pendência", "Peça", "Classe", "Endereço", "Lote", "Registrada em", "Por"], ...lista.map((p) => [p.codigo, p.unidade_descricao, p.descricao, p.peca_necessaria, p.classe, p.endereco, p.lote_numero, dataHora(p.criado_em), p.criado_por_nome])]) }, "Exportar CSV")),
    h("div", { class: "filters card" }, busca),
    resumo,
    h("div", { class: "card card-flush" }, tabela)
  );
}
