// Estoque: consulta de unidades individuais, quarentena, classificação e liberação.
import { h, brl, num, pageHeader, toast, badge, emptyState, pode, modal, field, formData, select, dataHora, CLASSES, classeBadge, situacaoBadge, SITUACOES, debounce, baixarCsv, confirmar } from "../ui.js";
import { api } from "../api.js";
import { imprimirEtiquetas } from "../etiquetas.js";
import { cameraDisponivel, lerPelaCamera } from "../scanner.js";

export async function render(ctx) {
  const fin = pode(ctx.user, "financeiro");
  const { lotes } = await api.get("/api/lotes");
  const f = {
    situacao: ctx.params.get("situacao") ?? "quarentena",
    lote: ctx.params.get("lote") || "",
    classe: ctx.params.get("classe") || "",
    categoria: "",
    pendencia: ctx.params.get("pendencia") || "",
    excedente: ctx.params.get("excedente") || "",
    q: ctx.params.get("q") || "",
  };
  let offset = 0, unidades = [], ultimo = null;

  const abas = h("div", { class: "tabs tabs-bar", role: "tablist" });
  const busca = h("input", { type: "search", placeholder: "Código GAMA, identificador, descrição, endereço…", value: f.q, "aria-label": "Buscar" });
  const loteSel = select("lote", [["", "Todos os lotes"], ...lotes.map((l) => [l.id, `Lote ${l.numero}`])], f.lote, { "aria-label": "Lote" });
  const classeSel = select("classe", [["", "Todas as classes"], ...Object.entries(CLASSES)], f.classe, { "aria-label": "Classe" });
  const catSel = select("categoria", [["", "Todas as categorias"]], "", { "aria-label": "Categoria" });
  const extraSel = select("extra", [["", "Todas"], ["pendencia", "Com pendência aberta"], ["excedente", "Fora da planilha (excedentes)"]], f.pendencia ? "pendencia" : f.excedente ? "excedente" : "", { "aria-label": "Filtro" });
  const resumo = h("div", { class: "table-summary" });
  const tabela = h("div", { class: "table-wrap" });
  const mais = h("div", { class: "table-foot" });

  async function carregar(reset = true) {
    if (reset) { offset = 0; unidades = []; }
    const params = { ...f, pendencia: f.pendencia ? 1 : "", excedente: f.excedente ? 1 : "", limite: 200, offset };
    ultimo = await api.get("/api/unidades", params);
    unidades = unidades.concat(ultimo.unidades);
    if (catSel.options.length <= 1) ultimo.categorias.forEach((c) => catSel.append(h("option", { value: c }, c)));
    desenhar();
  }

  function desenhar() {
    const ps = ultimo.por_situacao;
    const todas = Object.values(ps).reduce((s, n) => s + n, 0);
    abas.replaceChildren(...[["", `Todas (${num(todas)})`], ...Object.keys(SITUACOES).filter((s) => s !== "vendido" || ps[s]).map((s) => [s, `${SITUACOES[s][0].slice(2)} (${num(ps[s] || 0)})`])].map(([s, rot]) =>
      h("button", { role: "tab", class: f.situacao === s ? "on" : "", onclick: () => { f.situacao = s; sync(); } }, rot)));
    resumo.replaceChildren(
      h("span", {}, h("strong", {}, num(ultimo.total)), " unidades"),
      h("span", {}, h("strong", {}, brl(ultimo.valor_total)), " em valor sugerido"));
    if (!unidades.length) {
      tabela.replaceChildren(emptyState("Nenhuma unidade com esses filtros."));
      return mais.replaceChildren();
    }
    tabela.replaceChildren(h("table", { class: "table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Código"), h("th", {}, "Descrição"), h("th", {}, "Identificador"), h("th", {}, "Destino"), h("th", {}, "Categoria"), h("th", { class: "num" }, "Valor sugerido"), fin && h("th", { class: "num" }, "Custo"), h("th", {}, "Classe"), h("th", {}, "Situação"), h("th", {}, "Endereço"))),
      h("tbody", {}, unidades.map((u) => h("tr", { class: "row-link", onclick: () => abrirUnidade(ctx, u.id, () => carregar()) },
        h("td", { class: "mono nowrap strong" }, u.codigo),
        h("td", { class: "col-desc" }, u.descricao, h("small", { class: "muted block" }, `Lote ${u.lote_numero} · ${(u.palete_codigo || "").replace(/^LOTE-[^-]+-/, "")}`, u.excedente ? " · fora da planilha" : "", u.pendencias ? h("span", { class: "tag tag-warn" }, `${u.pendencias} pend.`) : null)),
        h("td", { class: "mono" }, u.identificador || "—"),
        h("td", { class: "mono small" }, u.destino || "—"),
        h("td", {}, u.categoria || "—"),
        h("td", { class: "num" }, brl(u.valor_sugerido)),
        fin && h("td", { class: "num muted" }, brl(u.custo_atribuido)),
        h("td", {}, classeBadge(u.classe)),
        h("td", {}, situacaoBadge(u.situacao)),
        h("td", { class: "mono small" }, u.endereco || "—")
      )))
    ));
    mais.replaceChildren(unidades.length < ultimo.total
      ? h("button", { class: "btn btn-ghost", onclick: async () => { offset += 200; await carregar(false); } }, `Carregar mais (${num(unidades.length)} de ${num(ultimo.total)})`)
      : h("span", { class: "muted" }, `${num(unidades.length)} unidade(s)`));
  }

  const sync = () => {
    f.q = busca.value.trim();
    f.lote = loteSel.value;
    f.classe = classeSel.value;
    f.categoria = catSel.value;
    f.pendencia = extraSel.value === "pendencia" ? "1" : "";
    f.excedente = extraSel.value === "excedente" ? "1" : "";
    const qs = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && k !== "categoria"));
    if (f.situacao === "") qs.set("situacao", "");
    history.replaceState(null, "", `#/estoque${qs.toString() ? "?" + qs : ""}`);
    carregar();
  };
  busca.addEventListener("input", debounce(sync, 300));
  busca.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    // Bipou um código interno? Abre direto a unidade.
    try {
      const { id } = await api.get(`/api/unidades/codigo/${encodeURIComponent(busca.value.trim())}`);
      abrirUnidade(ctx, id, () => carregar());
    } catch {}
  });
  [loteSel, classeSel, catSel, extraSel].forEach((s) => s.addEventListener("change", sync));

  const exportar = async () => {
    const todos = await api.get("/api/unidades", { ...f, pendencia: f.pendencia ? 1 : "", excedente: f.excedente ? 1 : "", limite: 500 });
    baixarCsv(`estoque-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Código", "Identificador", "Destino", "Descrição", "Categoria", "Valor sugerido", ...(fin ? ["Custo atribuído"] : []), "Classe", "Situação", "Endereço", "Lote", "Palete", "Recebido em", "Recebido por"],
      ...todos.unidades.map((u) => [u.codigo, u.identificador, u.destino, u.descricao, u.categoria, String(u.valor_sugerido).replace(".", ","), ...(fin ? [String(u.custo_atribuido).replace(".", ",")] : []), u.classe, u.situacao, u.endereco, u.lote_numero, u.palete_codigo, dataHora(u.recebido_em), u.recebido_por_nome]),
    ]);
    if (todos.total > 500) toast("Exportadas as 500 mais recentes. Use os filtros para exportar o restante.", "info");
  };

  await carregar();
  return h("div", {},
    pageHeader("Estoque", "Cada unidade física com seu código interno. Nada sai da quarentena sem classificação e liberação.",
      h("button", { class: "btn btn-ghost", onclick: exportar }, "Exportar CSV"),
      h("button", { class: "btn btn-ghost", onclick: () => imprimirEtiquetas(unidades.slice(0, 200)) }, "Etiquetas da lista")),
    abas,
    h("div", { class: "filters card" }, busca,
      cameraDisponivel() && h("button", { class: "btn btn-ghost", title: "Ler código pela câmera", onclick: async () => { const v = await lerPelaCamera(); if (v) { busca.value = v; busca.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); sync(); } } }, "📷"),
      loteSel, classeSel, catSel, extraSel),
    resumo,
    h("div", { class: "card card-flush" }, tabela, mais)
  );
}

// ---------- Ficha da unidade (usada também em Pendências) ----------
const ACOES_HIST = {
  recebida: "Recebida na conferência", classificada: "Classificada", liberada: "Liberada para venda", reprovada: "Reprovada", voltou_quarentena: "Voltou para a quarentena",
  endereco_alterado: "Endereço alterado", pendencia_registrada: "Pendência registrada", pendencia_resolvida: "Pendência resolvida", pendencia_cancelada: "Pendência cancelada",
};

export async function abrirUnidade(ctx, id, aoMudar) {
  const { unidade: u, pendencias, historico } = await api.get(`/api/unidades/${id}`);
  const fin = u.custo_atribuido !== undefined;
  const acao = async (fn, msg, reabrir = true) => {
    try {
      await fn();
      toast(msg);
      m.close();
      aoMudar?.();
      if (reabrir) abrirUnidade(ctx, id, aoMudar);
    } catch (e) {
      toast(e.message, "erro");
    }
  };
  const abertas = pendencias.filter((p) => p.status === "aberta");

  // Classificação
  const cls = select("classe", Object.entries(CLASSES), u.classe);
  const teste = h("input", { placeholder: "Resultado do teste (ex.: liga, tela ok, sem riscos)", value: u.resultado_teste || "" });
  const blocoClasse = pode(ctx.user, "classificar") && !["reprovado", "vendido"].includes(u.situacao) && h("div", { class: "acao-bloco" },
    h("h3", {}, "Teste e classificação"),
    h("div", { class: "row-gap wrap" }, cls, teste, h("button", { class: "btn btn-primary", onclick: () => acao(() => api.post(`/api/unidades/${id}/classificar`, { classe: cls.value, resultado_teste: teste.value }), "Classificação salva.") }, "Salvar")));

  // Endereço
  const end = h("input", { value: u.endereco || "", placeholder: "GAL-EL-C02-P03-N02", class: "mono" });
  const blocoEnd = (pode(ctx.user, "enderecar") || pode(ctx.user, "conferir")) && h("div", { class: "acao-bloco" },
    h("h3", {}, "Localização física"),
    h("div", { class: "row-gap" }, end, h("button", { class: "btn btn-ghost", onclick: () => acao(() => api.post(`/api/unidades/${id}/endereco`, { endereco: end.value }), "Endereço atualizado.") }, "Salvar")));

  // Pendências
  const novaPend = h("input", { placeholder: "Nova pendência (ex.: falta carregador)" });
  const peca = h("input", { placeholder: "Peça/acessório necessário (opcional)" });
  const podePend = pode(ctx.user, "conferir") || pode(ctx.user, "classificar");
  const blocoPend = h("div", { class: "acao-bloco" },
    h("h3", {}, `Pendências (${abertas.length} aberta${abertas.length === 1 ? "" : "s"})`),
    pendencias.length ? h("ul", { class: "pend-lista" }, pendencias.map((p) => h("li", { class: p.status },
      h("div", {}, h("strong", {}, p.descricao), p.peca_necessaria && h("span", { class: "muted" }, ` · peça: ${p.peca_necessaria}`)),
      h("div", { class: "muted small" }, `${p.criado_por_nome || ""} · ${dataHora(p.criado_em)}`, p.status !== "aberta" ? ` · ${p.status} por ${p.resolvido_por_nome}: ${p.resolucao}` : ""),
      p.status === "aberta" && podePend && h("button", { class: "btn btn-sm btn-ghost", onclick: () => resolver(p) }, "Resolver")))) : h("p", { class: "muted small" }, "Nenhuma pendência."),
    podePend && !["vendido"].includes(u.situacao) && h("div", { class: "row-gap wrap" }, novaPend, peca, h("button", { class: "btn btn-ghost", onclick: () => novaPend.value.trim() && acao(() => api.post(`/api/unidades/${id}/pendencias`, { descricao: novaPend.value, peca_necessaria: peca.value }), "Pendência registrada.") }, "Registrar")));

  const resolver = (p) => {
    const txt = h("textarea", { rows: 2, required: true, placeholder: "Como foi resolvida? (ex.: carregador da caixa LOTE-838-CAIXA-001 vinculado e testado)" });
    const st = select("status", [["resolvida", "Resolvida"], ["cancelada", "Cancelar (não se aplica)"]], "resolvida");
    const f = h("form", { class: "form-grid", onsubmit: (e) => { e.preventDefault(); mm.close(); acao(() => api.post(`/api/pendencias/${p.id}/resolver`, { resolucao: txt.value, status: st.value }), "Pendência encerrada."); } },
      h("p", { class: "field-full" }, h("strong", {}, p.descricao)), field("Resolução", txt, { full: true }), field("Situação", st),
      h("div", { class: "form-actions field-full" }, h("button", { class: "btn btn-primary", type: "submit" }, "Salvar")));
    const mm = modal("Resolver pendência", f, { wide: true });
  };

  // Liberação
  const podeLib = pode(ctx.user, "liberar");
  const motivoLib = !["A", "B", "C"].includes(u.classe) ? (u.classe === "D" ? "Classe D não pode ser liberada." : "Classifique (A, B ou C) para liberar.") : abertas.length ? "Resolva as pendências para liberar." : null;
  const blocoLib = podeLib && h("div", { class: "acao-bloco" },
    h("h3", {}, "Situação comercial"),
    h("div", { class: "row-gap wrap" },
      u.situacao === "quarentena" && h("button", { class: "btn btn-primary", disabled: !!motivoLib, title: motivoLib || "", onclick: () => acao(() => api.post(`/api/unidades/${id}/liberar`), "Unidade liberada para venda.") }, "✓ Liberar para venda"),
      ["disponivel", "reprovado"].includes(u.situacao) && h("button", { class: "btn btn-ghost", onclick: () => acao(() => api.post(`/api/unidades/${id}/quarentena`, { motivo: "Revisão" }), "Unidade voltou para a quarentena.") }, "Voltar para quarentena"),
      !["reprovado", "vendido"].includes(u.situacao) && h("button", { class: "btn btn-ghost txt-critical", onclick: async () => { const mtv = prompt("Motivo da reprovação:"); if (mtv) acao(() => api.post(`/api/unidades/${id}/reprovar`, { motivo: mtv }), "Unidade reprovada."); } }, "Reprovar")),
    motivoLib && u.situacao === "quarentena" && h("p", { class: "muted small" }, motivoLib));

  const corpo = h("div", { class: "unidade" },
    h("div", { class: "unidade-head" }, situacaoBadge(u.situacao), " ", classeBadge(u.classe), u.excedente ? h("span", { class: "tag" }, "fora da planilha") : null, u.divergencia_palete ? h("span", { class: "tag" }, "recebida em outro palete") : null),
    h("dl", { class: "attr-grid" },
      h("div", {}, h("dt", {}, "Identificador"), h("dd", { class: "mono" }, u.identificador || "—")),
      h("div", {}, h("dt", {}, "Destino"), h("dd", { class: "mono" }, u.destino || "—")),
      h("div", { class: "attr-wide" }, h("dt", {}, "Descrição"), h("dd", {}, h("strong", {}, u.descricao))),
      h("div", {}, h("dt", {}, "Categoria"), h("dd", {}, u.categoria || "—")),
      h("div", {}, h("dt", {}, "Valor sugerido"), h("dd", {}, brl(u.valor_sugerido))),
      fin && h("div", {}, h("dt", {}, "Custo atribuído"), h("dd", {}, brl(u.custo_atribuido))),
      h("div", {}, h("dt", {}, "Lote / palete"), h("dd", {}, h("a", { href: `#/lotes/${u.lote_id}`, class: "link", onclick: () => m.close() }, `Lote ${u.lote_numero}`), ` · ${u.palete_codigo || "—"}`)),
      h("div", {}, h("dt", {}, "Recebida"), h("dd", {}, `${dataHora(u.recebido_em)} · ${u.recebido_por_nome || ""}`)),
      u.planilha_linha && h("div", {}, h("dt", {}, "Linha da planilha"), h("dd", {}, u.planilha_linha)),
      h("div", {}, h("dt", {}, "Produto principal"), h("dd", {}, `#${u.produto_id} · ${num(u.produto_unidades)} unidade(s) deste produto`))
    ),
    blocoClasse, blocoPend, blocoEnd, blocoLib,
    h("details", { class: "acao-bloco" }, h("summary", {}, `Histórico (${historico.length})`),
      h("ul", { class: "hist" }, historico.map((e) => h("li", {}, h("strong", {}, ACOES_HIST[e.acao] || e.acao), e.detalhes?.para !== undefined && e.acao !== "recebida" ? ` → ${e.detalhes.para ?? "—"}` : "", e.detalhes?.motivo ? ` (${e.detalhes.motivo})` : "", h("span", { class: "muted small block" }, `${e.usuario_nome || ""} · ${dataHora(e.criado_em)}`))))),
    h("div", { class: "form-actions" },
      u.situacao === "quarentena" && pode(ctx.user, "conferir") && h("button", { class: "btn btn-ghost", onclick: async () => { if (await confirmar(`Desfazer o recebimento de ${u.codigo}? Use apenas se o item foi registrado por engano.`)) acao(() => api.post(`/api/unidades/${id}/estornar`, { motivo: "Desfeito pela ficha da unidade" }), "Recebimento desfeito.", false); } }, "Desfazer recebimento"),
      h("button", { class: "btn btn-primary", onclick: () => imprimirEtiquetas([u]) }, "Imprimir etiqueta"))
  );
  const m = modal(u.codigo, corpo, { wide: true });
}
