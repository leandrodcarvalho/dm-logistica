import { h, brl, num, pageHeader, toast, badge, emptyState, pode, progresso, kpi, confirmar, modal, dataHora, baixarCsv, field, formData, select } from "../ui.js";
import { api } from "../api.js";
import { STATUS_LOTE, dataBr, abrirFormLote } from "./lotes.js";
import { imprimirEtiquetas } from "../etiquetas.js";

export const STATUS_PALETE = { aguardando: ["○ Aguardando abertura", "neutral"], em_andamento: ["▶ Em andamento", "warning"], pausado: ["❚❚ Pausado", "info"], concluido: ["✓ Concluído", "good"] };

export async function render(ctx) {
  const id = ctx.partes[1];
  const { lote, resumo, paletes, importacoes, pode_financeiro: fin } = await api.get(`/api/lotes/${id}`);
  const encerrado = lote.status === "encerrado";
  const temPlanilha = importacoes.some((i) => i.status === "concluida");
  const faltantes = resumo.previstos - (resumo.recebidos - resumo.excedentes);

  const acoes = [
    pode(ctx.user, "lotes") && h("button", { class: "btn btn-ghost", onclick: () => abrirFormLote(ctx, lote) }, "Editar"),
    h("button", { class: "btn btn-ghost", onclick: () => verRelatorio(ctx, lote) }, "Relatório"),
    pode(ctx.user, "lotes") && !encerrado && h("button", { class: "btn btn-ghost", onclick: () => novoPalete(ctx, lote) }, "+ Palete / caixa"),
    pode(ctx.user, "importar") && !encerrado && !temPlanilha && h("a", { class: "btn btn-primary", href: `#/lotes/${id}/importar` }, "Importar planilha"),
    pode(ctx.user, "lotes") && !encerrado && temPlanilha && h("button", { class: "btn btn-primary", onclick: () => encerrar(ctx, lote, paletes) }, "Encerrar conferência"),
    pode(ctx.user, "lotes") && encerrado && h("button", { class: "btn btn-ghost", onclick: async () => { await api.post(`/api/lotes/${id}/reabrir`); toast("Conferência reaberta."); ctx.refresh(); } }, "Reabrir conferência"),
  ];

  const kpis = h("div", { class: "kpi-grid" },
    kpi("Previstos (planilha)", num(resumo.previstos), temPlanilha ? `${num(lote.qtd_paletes || paletes.length)} paletes` : "planilha não importada"),
    kpi("Recebidos", num(resumo.recebidos - resumo.excedentes), resumo.previstos ? progresso(resumo.recebidos - resumo.excedentes, resumo.previstos) : null),
    kpi("Faltando", num(Math.max(0, faltantes)), faltantes > 0 && h("a", { href: "#", class: "link", onclick: (e) => { e.preventDefault(); exportarFaltantes(lote); } }, "Exportar lista")),
    kpi("Excedentes", num(resumo.excedentes), "fora da planilha, aguardam validação"),
    kpi("Paletes concluídos", `${paletes.filter((p) => p.status === "concluido").length}/${paletes.length}`, `${paletes.filter((p) => p.status === "em_andamento" || p.status === "pausado").length} em aberto`)
  );

  const financeiro = fin && h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", {}, "Custos do lote"), lote.validado_financeiro ? badge("✓ Validado pelo financeiro", "good") : badge("Custo atribuído (não validado)", "warning")),
    h("dl", { class: "dl-grid" },
      dd("Valor original (planilha)", brl(resumo.valor_original_planilha)),
      lote.valor_original != null && dd("Valor original informado", brl(lote.valor_original)),
      dd(`Custo atribuído (× ${String(lote.fator_custo).replace(".", ",")})`, brl(resumo.custo_atribuido)),
      dd("Frete e despesas", brl(lote.frete_despesas)),
      dd("Valor pago", lote.valor_pago != null ? brl(lote.valor_pago) : "—"),
      dd("% de aquisição", resumo.percentual_aquisicao != null ? `${String(resumo.percentual_aquisicao).replace(".", ",")}%` : "—"),
      dd("Diferença (custo + despesas − pago)", resumo.diferenca != null ? h("span", { class: Math.abs(resumo.diferenca) > 0.009 ? "txt-warning" : "txt-good" }, brl(resumo.diferenca)) : "—")
    )
  );

  const info = h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", {}, "Dados do lote")),
    h("dl", { class: "dl-grid" },
      dd("Fornecedor", lote.fornecedor_nome || "—"),
      dd("Aquisição", dataBr(lote.data_aquisicao)),
      dd("Recebimento", dataBr(lote.data_recebimento)),
      dd("Responsável", lote.responsavel || "—"),
      dd("Caixas aleatórias", lote.qtd_caixas ?? "—"),
      dd("Planilha", temPlanilha ? importacoes.filter((i) => i.status === "concluida").map((i) => h("span", {}, `${i.arquivo_nome} · ${num(i.total_linhas)} linhas · ${dataHora(i.criado_em)} `,
        pode(ctx.user, "importar") && !encerrado && h("button", { class: "btn btn-sm btn-ghost", onclick: () => cancelarImportacao(ctx, i) }, "Cancelar importação"))) : "—")
    ),
    lote.observacoes && h("p", { class: "obs" }, lote.observacoes)
  );

  const tabelaPaletes = paletes.length
    ? h("div", { class: "table-wrap" }, h("table", { class: "table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Palete / caixa"), h("th", {}, "Destino (planilha)"), h("th", {}, "Local"), h("th", {}, "Conferência"), h("th", { class: "num" }, "Excedentes"), h("th", {}, "Status"), h("th", {}, ""))),
        h("tbody", {}, paletes.map((p) => h("tr", {},
          h("td", { class: "nowrap" }, h("strong", {}, p.codigo), p.tipo === "caixa" && h("small", { class: "muted block" }, "Caixa aleatória")),
          h("td", { class: "mono" }, p.referencia || "—"),
          h("td", {}, p.localizacao || "—"),
          h("td", { style: { minWidth: "170px" } }, p.previstos ? progresso(p.recebidos_previstos, p.previstos) : h("span", { class: "muted" }, `${num(p.recebidos_aqui)} item(ns)`)),
          h("td", { class: "num" }, num(p.excedentes)),
          h("td", {}, badge(...STATUS_PALETE[p.status]), p.atualizado_por_nome && h("small", { class: "muted block" }, p.atualizado_por_nome)),
          h("td", { class: "actions" },
            p.recebidos_aqui > 0 && h("button", { class: "btn btn-sm btn-ghost", title: "Etiquetas das unidades deste palete", onclick: () => etiquetasPalete(p) }, "Etiquetas"),
            pode(ctx.user, "conferir") && !encerrado && h("a", { class: "btn btn-sm btn-primary", href: `#/conferencia/${p.id}` }, p.status === "concluido" ? "Ver" : p.status === "aguardando" ? "Abrir" : "Continuar"))
        )))
      ))
    : emptyState(temPlanilha ? "Nenhum palete." : "Importe a planilha do fornecedor: os paletes são criados automaticamente a partir da coluna DESTINO.");

  return h("div", {},
    h("a", { href: "#/lotes", class: "back-link" }, "← Lotes"),
    pageHeader(`Lote ${lote.numero}`, h("span", {}, badge(...STATUS_LOTE[lote.status]), " ", lote.fornecedor_nome || ""), ...acoes.filter(Boolean)),
    kpis,
    h("div", { class: "dash-grid" }, info, financeiro || h("div")),
    h("section", { class: "card card-flush section-gap" }, h("div", { class: "card-head pad" }, h("h2", {}, "Paletes e caixas"), h("span", { class: "muted" }, "Abra um palete para conferir os itens um a um")), tabelaPaletes)
  );
}

const dd = (t, v) => h("div", {}, h("dt", {}, t), h("dd", {}, v));

async function etiquetasPalete(p) {
  const { unidades } = await api.get("/api/unidades", { palete: p.id, limite: 500 });
  imprimirEtiquetas(unidades.reverse());
}

async function exportarFaltantes(lote) {
  const { faltantes } = await api.get(`/api/lotes/${lote.id}/faltantes`);
  baixarCsv(`faltantes-lote-${lote.numero}.csv`, [["Linha", "Identificador", "Destino", "Palete", "Descrição", "Categoria", "Valor sugerido", "Faltam"], ...faltantes.map((f) => [f.linha, f.identificador, f.destino, f.palete, f.descricao, f.categoria, String(f.valor_unitario).replace(".", ","), f.faltam])]);
}

function novoPalete(ctx, lote) {
  const btn = h("button", { class: "btn btn-primary", type: "submit" }, "Criar");
  const form = h("form", {
    class: "form-grid",
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        const r = await api.post(`/api/lotes/${lote.id}/paletes`, formData(form));
        toast(`${r.codigo} criado.`);
        m.close();
        ctx.refresh();
      } catch (err) {
        toast(err.message, "erro");
        btn.disabled = false;
      }
    },
  },
    field("Tipo", select("tipo", [["caixa", "Caixa aleatória (sem planilha)"], ["palete", "Palete"]], "caixa")),
    field("Local (rua/endereço)", h("input", { name: "localizacao", placeholder: "Ex.: C3" })),
    field("Referência / observação", h("input", { name: "referencia", placeholder: "Opcional" }), { full: true }),
    h("div", { class: "form-actions field-full" }, h("button", { type: "button", class: "btn btn-ghost", onclick: () => m.close() }, "Cancelar"), btn)
  );
  const m = modal("Novo palete ou caixa", form, { wide: true });
}

async function cancelarImportacao(ctx, imp) {
  if (!(await confirmar(`Cancelar a importação de "${imp.arquivo_nome}"? Os itens previstos e paletes sem recebimento serão removidos. Só é possível se nenhum item tiver sido recebido.`))) return;
  try {
    await api.post(`/api/importacoes/${imp.id}/cancelar`);
    toast("Importação cancelada.");
    ctx.refresh();
  } catch (e) {
    toast(e.message, "erro");
  }
}

async function encerrar(ctx, lote, paletes) {
  const abertos = paletes.filter((p) => p.status !== "concluido").length;
  const msg = abertos
    ? `Ainda há ${abertos} palete(s)/caixa(s) não concluído(s). Encerrar mesmo assim? Os itens não encontrados ficarão como faltantes. Pendências e testes continuam podendo ser tratados depois.`
    : "Encerrar a conferência física deste lote? Pendências e testes continuam podendo ser tratados depois.";
  if (!(await confirmar(msg))) return;
  try {
    await api.post(`/api/lotes/${lote.id}/encerrar`, { forcar: abertos > 0 });
    toast("Conferência encerrada.");
    await ctx.refresh();
    verRelatorio(ctx, lote);
  } catch (e) {
    toast(e.message, "erro");
  }
}

export async function verRelatorio(ctx, lote) {
  const { relatorio: r } = await api.get(`/api/lotes/${lote.id}/relatorio`);
  const fin = r.valor_original !== undefined;
  const linha = (t, v, cls) => h("tr", {}, h("td", {}, t), h("td", { class: `num strong ${cls || ""}` }, v));
  const corpo = h("div", { class: "relatorio" },
    h("table", { class: "table table-compact" }, h("tbody", {},
      h("tr", { class: "sec" }, h("td", { colspan: 2 }, "Quantidades")),
      linha("Quantidade prevista (planilha)", num(r.prevista)),
      linha("Quantidade efetivamente recebida", num(r.recebida)),
      linha("Faltantes", num(r.faltantes), r.faltantes ? "txt-warning" : ""),
      linha("Excedentes / não relacionados", num(r.excedentes)),
      linha("Recebidos em palete diferente do previsto", num(r.divergencia_palete)),
      linha("Sem identificação", num(r.sem_identificacao)),
      h("tr", { class: "sec" }, h("td", { colspan: 2 }, "Qualidade e situação")),
      linha("Classe A / B / C / D", `${num(r.classe_a)} / ${num(r.classe_b)} / ${num(r.classe_c)} / ${num(r.classe_d)}`),
      linha("Aguardando teste", num(r.aguardando_teste)),
      linha("Em quarentena", num(r.quarentena)),
      linha("Com pendências abertas", num(r.com_pendencia)),
      linha("Liberados para venda", num(r.liberados)),
      linha("Reprovados", num(r.reprovados)),
      fin && h("tr", { class: "sec" }, h("td", { colspan: 2 }, "Valores")),
      fin && linha("Valor original do lote", brl(r.valor_original)),
      fin && linha("Custo de aquisição atribuído", brl(r.custo_atribuido)),
      fin && linha("Valor original do que foi recebido", brl(r.valor_original_recebido)),
      fin && linha("Custo atribuído do que foi recebido", brl(r.custo_atribuido_recebido)),
      fin && linha("Investimentos em recuperação", brl(r.investimento_recuperacao)),
      fin && linha("Valor estimado de comercialização", brl(r.valor_estimado))
    )),
    h("div", { class: "form-actions" }, h("button", { class: "btn btn-ghost", onclick: () => window.print() }, "Imprimir"))
  );
  modal(`Relatório de conferência · Lote ${lote.numero}`, corpo, { wide: true });
}
