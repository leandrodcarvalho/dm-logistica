import { h, num, pageHeader, emptyState, kpi, progresso, badge, dataHora, dataCurta, showTip, hideTip, pode } from "../ui.js";
import { api } from "../api.js";
import { STATUS_LOTE } from "./lotes.js";

const ACOES = {
  recebida: "recebeu", classificada: "classificou", liberada: "liberou para venda", reprovada: "reprovou", recebimento_desfeito: "desfez o recebimento de",
  planilha_importada: "importou a planilha do", conferencia_encerrada: "encerrou a conferência do", criado: "cadastrou", palete_concluir: "concluiu o palete",
  palete_pausar: "pausou o palete", palete_iniciar: "abriu o palete", pendencia_registrada: "registrou pendência em", pendencia_resolvida: "resolveu pendência de", endereco_alterado: "endereçou",
};

export async function render(ctx) {
  const d = await api.get("/api/painel");
  const s = d.situacao;
  const aguardando = d.quarentena_por_classe.aguardando || 0;

  const kpis = h("div", { class: "kpi-grid" },
    kpi("Estoque físico", num(d.estoque_fisico), "unidades recebidas", "#/estoque?situacao="),
    kpi("Em quarentena", num(s.quarentena || 0), `${num(aguardando)} aguardando teste`, "#/estoque?situacao=quarentena"),
    kpi("Com pendência", num(d.unidades_com_pendencia), `${num(d.pendencias_abertas)} pendência(s) aberta(s)`, "#/pendencias"),
    kpi("Disponíveis para venda", num(s.disponivel || 0), `${num(s.reprovado || 0)} reprovada(s)`, "#/estoque?situacao=disponivel"),
    kpi("Recebidos hoje", num(d.recebidos_hoje), "unidades conferidas")
  );

  const lotes = d.lotes_abertos.length
    ? h("ul", { class: "lote-lista" }, d.lotes_abertos.map((l) => h("li", {},
        h("a", { href: `#/lotes/${l.id}`, class: "lote-item" },
          h("div", { class: "lote-item-top" }, h("strong", {}, `Lote ${l.numero}`), h("span", { class: "muted small" }, l.fornecedor || ""), badge(...STATUS_LOTE[l.status])),
          l.previstos ? progresso(l.recebidos, l.previstos) : h("span", { class: "muted small" }, "Planilha ainda não importada"),
          h("span", { class: "muted small" }, `${l.paletes_concluidos}/${l.paletes} paletes concluídos${l.excedentes ? ` · ${l.excedentes} excedente(s)` : ""}`)))))
    : emptyState("Nenhum lote em aberto.");

  // Série dos últimos 14 dias
  const serie = [];
  for (let i = 13; i >= 0; i--) {
    const dia = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    serie.push({ dia, n: d.recebidos_por_dia.find((r) => r.dia === dia)?.n || 0 });
  }

  const atividade = d.atividade.length
    ? h("ul", { class: "hist" }, d.atividade.map((e) => h("li", {},
        h("strong", {}, e.usuario_nome || "Sistema"), ` ${ACOES[e.acao] || e.acao.replace(/_/g, " ")} `,
        e.detalhes?.codigo || (e.entidade === "lote" ? "lote" : e.entidade === "palete" ? "" : ""),
        e.detalhes?.descricao ? ` · ${e.detalhes.descricao}` : "",
        h("span", { class: "muted small block" }, dataHora(e.criado_em)))))
    : emptyState("Sem atividade ainda.");

  return h("div", {},
    pageHeader("Painel", `Olá, ${ctx.user.nome.split(" ")[0]}.`,
      pode(ctx.user, "conferir") && h("a", { class: "btn btn-primary", href: "#/conferencia" }, "Ir para a conferência")),
    kpis,
    h("div", { class: "dash-grid" },
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Lotes em aberto"), h("a", { class: "link small", href: "#/lotes" }, "Ver todos →")), lotes),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Unidades recebidas por dia"), h("span", { class: "muted small" }, "últimos 14 dias")), colunas(serie)),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Quarentena por classe")), barrasClasse(d.quarentena_por_classe)),
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Atividade recente")), atividade)
    )
  );
}

function barrasClasse(q) {
  const itens = [["aguardando", "Aguardando teste"], ["A", "Classe A"], ["B", "Classe B"], ["C", "Classe C"], ["D", "Classe D (não apto)"]];
  const max = Math.max(1, ...itens.map(([k]) => q[k] || 0));
  if (!Object.values(q).some(Boolean)) return emptyState("Nada em quarentena.");
  return h("ul", { class: "hbars hbars-compact" }, itens.map(([k, rot]) =>
    h("li", { class: "hbar-row" }, h("span", { class: "hbar-label" }, rot), h("span", { class: "hbar-track" }, h("span", { class: "hbar-fill", style: { width: `${((q[k] || 0) / max) * 100}%` } })), h("span", { class: "hbar-value" }, num(q[k] || 0)))));
}

function colunas(serie) {
  const W = 640, H = 200, pl = 34, pr = 8, pt = 12, pb = 26;
  const max = Math.max(1, ...serie.map((s) => s.n));
  const passo = Math.pow(10, Math.floor(Math.log10(max)));
  const topo = Math.max(1, Math.ceil(max / passo) * passo);
  const iw = W - pl - pr, ih = H - pt - pb, bw = iw / serie.length, gap = Math.max(4, bw * 0.3);
  const y = (v) => pt + ih - (v / topo) * ih;
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="colchart" role="img" aria-label="Unidades recebidas por dia">`;
  for (const t of [0, topo / 2, topo]) svg += `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" class="${t ? "grid" : "axis"}"/><text x="${pl - 6}" y="${y(t) + 4}" text-anchor="end" class="tick">${num(Math.round(t))}</text>`;
  serie.forEach((s, i) => {
    const x = pl + i * bw + gap / 2, w = bw - gap, top = y(s.n), hgt = pt + ih - top, r = Math.min(4, w / 2, hgt);
    if (s.n > 0) svg += `<path class="bar" d="M${x},${pt + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${pt + ih} Z"/>`;
    svg += `<rect class="hit" x="${pl + i * bw}" y="${pt}" width="${bw}" height="${ih}" data-i="${i}"/>`;
    if (i % 2 === 1) svg += `<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle" class="tick">${dataCurta(s.dia + "T12:00:00")}</text>`;
  });
  const el = h("div", { class: "colchart-wrap", html: svg + "</svg>" });
  el.addEventListener("mousemove", (e) => {
    const i = e.target.dataset?.i;
    if (i === undefined) return hideTip();
    el.querySelectorAll(".hit").forEach((r) => r.classList.toggle("on", r.dataset.i === i));
    showTip(e, `<strong>${new Date(serie[i].dia + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })}</strong><br><b>${num(serie[i].n)}</b> unidade(s) recebida(s)`);
  });
  el.addEventListener("mouseleave", () => { hideTip(); el.querySelectorAll(".hit").forEach((r) => r.classList.remove("on")); });
  return el;
}
