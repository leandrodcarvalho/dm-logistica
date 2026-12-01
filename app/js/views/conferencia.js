// Conferência 1 a 1: abrir um palete, bipar/pesquisar cada produto encontrado,
// confirmar o recebimento (gera o código individual) e seguir para o próximo.
// Cada unidade é salva na hora; dá para pausar e continuar depois, até por outra pessoa.
import { h, brl, num, pageHeader, toast, badge, emptyState, pode, progresso, confirmar, modal, field, formData, select, dataHora, CLASSES, classeBadge, debounce } from "../ui.js";
import { api } from "../api.js";
import { STATUS_PALETE } from "./lote.js";
import { imprimirEtiquetas } from "../etiquetas.js";
import { cameraDisponivel, lerPelaCamera } from "../scanner.js";

const PREF_ETQ = "dmlog:etiqueta-auto";

export async function render(ctx) {
  return ctx.partes[1] ? telaPalete(ctx, Number(ctx.partes[1])) : escolherPalete(ctx);
}

// ---------- Escolha do lote e do palete ----------
async function escolherPalete(ctx) {
  const { lotes } = await api.get("/api/lotes");
  const abertos = lotes.filter((l) => l.status !== "encerrado" && l.paletes > 0);
  const loteSel = Number(ctx.params.get("lote")) || abertos[0]?.id;
  const lista = h("div", {});
  if (!abertos.length) return h("div", {}, pageHeader("Conferência", "Abertura de paletes e recebimento item a item."), emptyState("Nenhum lote com planilha importada aguardando conferência."));

  const sel = select("lote", abertos.map((l) => [l.id, `Lote ${l.numero}${l.fornecedor_nome ? " · " + l.fornecedor_nome : ""}`]), loteSel);
  sel.addEventListener("change", () => ctx.navigate(`conferencia?lote=${sel.value}`));
  const { paletes } = await api.get(`/api/lotes/${loteSel}`);
  const filtro = h("input", { type: "search", placeholder: "Filtrar por código, destino ou local…", "aria-label": "Filtrar paletes" });
  const desenhar = () => {
    const q = filtro.value.toLowerCase();
    const ps = paletes.filter((p) => !q || [p.codigo, p.referencia, p.localizacao].join(" ").toLowerCase().includes(q));
    lista.replaceChildren(h("div", { class: "palete-grid" }, ps.map((p) =>
      h("a", { class: `card palete-card st-${p.status}`, href: `#/conferencia/${p.id}` },
        h("div", { class: "palete-top" }, h("strong", {}, p.codigo.replace(/^LOTE-[^-]+-/, "")), badge(...STATUS_PALETE[p.status])),
        h("div", { class: "mono muted small" }, p.referencia || (p.tipo === "caixa" ? "Caixa aleatória" : "")),
        p.localizacao && h("div", { class: "small" }, "Local: ", h("strong", {}, p.localizacao)),
        p.previstos ? progresso(p.recebidos_previstos, p.previstos) : h("span", { class: "muted small" }, `${num(p.recebidos_aqui)} item(ns) cadastrados`)
      ))));
  };
  filtro.addEventListener("input", desenhar);
  desenhar();
  const ordem = { em_andamento: 0, pausado: 1, aguardando: 2, concluido: 3 };
  paletes.sort((a, b) => ordem[a.status] - ordem[b.status] || a.codigo.localeCompare(b.codigo));
  desenhar();
  return h("div", {}, pageHeader("Conferência", "Escolha o palete que está sendo aberto. Em andamento e pausados aparecem primeiro.", sel), h("div", { class: "filters card" }, filtro), lista);
}

// ---------- Tela de conferência do palete ----------
async function telaPalete(ctx, paleteId) {
  let dados = await api.get(`/api/paletes/${paleteId}`);
  const cfg = await api.get("/api/config");
  const podeClassificar = pode(ctx.user, "classificar");
  const st = { aba: "faltam", filtro: "", selecionado: null };

  const cab = h("div", {});
  const painelBusca = h("div", { class: "card conf-main" });
  const painelLista = h("div", { class: "card card-flush conf-side" });
  const ultimo = h("div", { class: "conf-ultimo", hidden: true });

  const input = h("input", { class: "scan-input", type: "search", inputmode: "search", autocomplete: "off", enterkeyhint: "search", placeholder: "Bipe o código de barras ou digite identificador / descrição", "aria-label": "Código ou descrição" });
  const resultado = h("div", { class: "conf-resultado" });
  const autoEtq = h("input", { type: "checkbox", checked: localStorage.getItem(PREF_ETQ) === "1", onchange: (e) => localStorage.setItem(PREF_ETQ, e.target.checked ? "1" : "0") });

  const recarregar = async () => {
    dados = await api.get(`/api/paletes/${paleteId}`);
    desenharCab();
    desenharLista();
  };

  function desenharCab() {
    const p = dados.palete;
    const totalPrev = dados.previstos.reduce((s, x) => s + x.quantidade, 0);
    const recPrev = dados.previstos.reduce((s, x) => s + Math.min(x.recebidos, x.quantidade), 0);
    const bloqueado = p.status === "concluido" || p.lote_status === "encerrado";
    const acao = async (a, msg) => {
      try {
        const r = await api.post(`/api/paletes/${p.id}/status`, { acao: a });
        toast(msg + (a === "concluir" && r.faltam ? ` ${r.faltam} item(ns) não encontrado(s) ficam como faltantes.` : ""));
        a === "pausar" || a === "concluir" ? ctx.navigate(`conferencia?lote=${p.lote_id}`) : recarregar();
      } catch (e) { toast(e.message, "erro"); }
    };
    const outros = select("ir", dados.paletes_do_lote.map((x) => [x.id, `${x.codigo.replace(/^LOTE-[^-]+-/, "")}${x.status === "concluido" ? " ✓" : ""}`]), p.id, { "aria-label": "Ir para outro palete" });
    outros.addEventListener("change", () => ctx.navigate(`conferencia/${outros.value}`));
    cab.replaceChildren(
      h("a", { href: `#/conferencia?lote=${p.lote_id}`, class: "back-link" }, `← Paletes do lote ${p.lote_numero}`),
      h("div", { class: "page-head" },
        h("div", {},
          h("h1", {}, p.codigo, " ", badge(...STATUS_PALETE[p.status])),
          h("p", { class: "muted" }, p.tipo === "caixa" ? "Caixa aleatória · cadastre cada item encontrado" : `Destino ${p.referencia || "—"}`, p.localizacao ? ` · Local ${p.localizacao}` : "")
        ),
        h("div", { class: "page-actions" },
          outros,
          !bloqueado && p.status !== "pausado" && h("button", { class: "btn btn-ghost", onclick: () => acao("pausar", "Palete pausado. Dá para continuar depois.") }, "❚❚ Pausar"),
          !bloqueado && h("button", { class: "btn btn-primary", onclick: async () => {
            const faltam = totalPrev - recPrev;
            if (await confirmar(faltam ? `Concluir ${p.codigo}? ${faltam} item(ns) da planilha não foram encontrados e ficarão como faltantes.` : `Concluir ${p.codigo}? Todos os itens previstos foram recebidos.`)) acao("concluir", "Palete concluído.");
          } }, "✓ Concluir palete"),
          p.status === "concluido" && pode(ctx.user, "lotes") && p.lote_status !== "encerrado" && h("button", { class: "btn btn-ghost", onclick: () => acao("reabrir", "Palete reaberto.") }, "Reabrir")
        )
      ),
      totalPrev > 0 && h("div", { class: "conf-progress" }, progresso(recPrev, totalPrev))
    );
    input.disabled = bloqueado;
    input.placeholder = bloqueado ? (p.lote_status === "encerrado" ? "Lote encerrado" : "Palete concluído — reabra para continuar") : "Bipe o código de barras ou digite identificador / descrição";
  }

  // ---------- Busca ----------
  async function buscar(q) {
    q = q.trim();
    if (!q) return;
    resultado.replaceChildren(h("div", { class: "muted" }, "Procurando…"));
    try {
      const r = await api.get(`/api/lotes/${dados.palete.lote_id}/buscar`, { q, palete: paleteId });
      if (r.unidade) return resultado.replaceChildren(h("div", { class: "alert alert-info" }, `${r.unidade.codigo} é um código interno já cadastrado: ${r.unidade.descricao}.`));
      if (r.exato && r.resultados.length === 1) return selecionar(r.resultados[0]);
      if (!r.resultados.length) return naoEncontrado(q);
      resultado.replaceChildren(
        h("p", { class: "muted small" }, `${r.resultados.length} item(ns) encontrados na planilha do lote. Toque no que está em mãos:`),
        h("ul", { class: "res-lista" }, r.resultados.map((x) => itemPrevisto(x, () => selecionar(x)))),
        h("button", { class: "btn btn-ghost btn-sm", onclick: () => naoEncontrado(q) }, "Não é nenhum destes — cadastrar item fora da planilha")
      );
    } catch (e) {
      resultado.replaceChildren(h("div", { class: "alert alert-critical" }, e.message));
    }
  }

  const itemPrevisto = (x, onclick) => {
    const resta = x.quantidade - x.recebidos;
    return h("li", {},
      h("button", { class: `res-item ${resta <= 0 ? "done" : ""}`, onclick },
        h("div", { class: "res-desc" }, h("strong", {}, x.descricao), h("small", { class: "muted" }, [x.identificador, x.categoria, x.palete_codigo && x.palete_id !== paleteId ? `previsto em ${x.palete_codigo.replace(/^LOTE-[^-]+-/, "")}` : null].filter(Boolean).join(" · "))),
        h("span", { class: "res-val" }, brl(x.valor_unitario)),
        h("span", { class: "res-qtd" }, resta <= 0 ? "✓ recebido" : x.quantidade > 1 ? `${x.recebidos}/${x.quantidade}` : "")
      ));
  };

  // Cartão de confirmação: mostra os 5 atributos e confirma o recebimento.
  function selecionar(x) {
    st.selecionado = x;
    const resta = x.quantidade - x.recebidos;
    const outroPalete = x.palete_id && x.palete_id !== paleteId;
    const pendSel = new Set();
    const chips = h("div", { class: "chips" }, cfg.motivos_pendencia.map((mtv) => {
      const b = h("button", { type: "button", class: "chip-toggle", "aria-pressed": "false", onclick: () => { pendSel.has(mtv) ? pendSel.delete(mtv) : pendSel.add(mtv); b.setAttribute("aria-pressed", pendSel.has(mtv)); } }, mtv);
      return b;
    }));
    const outra = h("input", { placeholder: "Outra pendência (opcional)" });
    const classe = select("classe", Object.entries(CLASSES), "aguardando");
    const obs = h("input", { placeholder: "Observação (opcional)" });
    const btn = h("button", { class: "btn btn-primary btn-lg btn-block", type: "submit" }, "✓ Confirmar recebimento");
    const form = h("form", {
      class: "conf-card",
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        await receber({ previsto_id: x.id, classe: podeClassificar ? classe.value : undefined, pendencias: [...pendSel, outra.value].filter(Boolean), observacao: obs.value });
      },
    },
      h("dl", { class: "attr-grid" },
        attr("Identificador", h("span", { class: "mono" }, x.identificador || "—")),
        attr("Destino", h("span", { class: "mono" }, x.destino || "—")),
        attr("Descrição", h("strong", {}, x.descricao), true),
        attr("Categoria", x.categoria || "—"),
        attr("Valor sugerido", brl(x.valor_unitario))
      ),
      x.quantidade > 1 && h("div", { class: "alert alert-info" }, `Linha com ${x.quantidade} unidades: ${x.recebidos} já recebida(s). Cada unidade recebe seu próprio código.`),
      outroPalete && resta > 0 && h("div", { class: "alert alert-warning" }, `Atenção: este item estava previsto no palete ${x.palete_codigo}. Ele será registrado aqui com divergência de palete.`),
      resta <= 0
        ? h("div", {}, h("div", { class: "alert alert-critical" }, `Este item já foi recebido (${x.codigos || ""}). Se há outra unidade física igual, cadastre como item fora da planilha.`),
            h("div", { class: "form-actions" }, h("button", { type: "button", class: "btn btn-ghost", onclick: limpar }, "Voltar"), h("button", { type: "button", class: "btn btn-ghost", onclick: () => cadastroRapido({ descricao: x.descricao, categoria: x.categoria, valor_sugerido: x.valor_unitario }) }, "Cadastrar outra unidade")))
        : h("div", { class: "conf-opcoes" },
            h("details", {},
              h("summary", {}, "Registrar pendência ou condição", h("span", { class: "muted" }, " (opcional — o item vai para a quarentena de qualquer forma)")),
              h("div", { class: "conf-extra" },
                h("span", { class: "field-label" }, "Pendências encontradas"), chips, outra,
                podeClassificar && field("Classificação", classe),
                obs)),
            btn,
            h("button", { type: "button", class: "btn btn-ghost btn-block", onclick: limpar }, "Cancelar (Esc)"))
    );
    resultado.replaceChildren(form);
    if (resta > 0) setTimeout(() => btn.focus(), 30);
  }
  const attr = (t, v, largo) => h("div", { class: largo ? "attr-wide" : "" }, h("dt", {}, t), h("dd", {}, v));

  function naoEncontrado(q) {
    const pareceCodigo = /^[\w-]{5,}$/.test(q) && /\d/.test(q) && !/\s/.test(q);
    resultado.replaceChildren(
      h("div", { class: "alert alert-warning" }, `Nada encontrado na planilha deste lote para “${q}”.`),
      h("div", { class: "form-actions" },
        h("button", { class: "btn btn-ghost", onclick: limpar }, "Tentar outra busca"),
        h("button", { class: "btn btn-primary", onclick: () => cadastroRapido(pareceCodigo ? { identificador: q } : { descricao: q }) }, "Cadastrar item fora da planilha"))
    );
  }

  // Cadastro rápido sem sair da tela (excedente / não relacionado)
  function cadastroRapido(pre = {}) {
    const btn = h("button", { class: "btn btn-primary", type: "submit" }, "Cadastrar e receber");
    const pendSel = new Set();
    const chips = h("div", { class: "chips" }, cfg.motivos_pendencia.map((mtv) => {
      const b = h("button", { type: "button", class: "chip-toggle", "aria-pressed": "false", onclick: () => { pendSel.has(mtv) ? pendSel.delete(mtv) : pendSel.add(mtv); b.setAttribute("aria-pressed", pendSel.has(mtv)); } }, mtv);
      return b;
    }));
    const form = h("form", {
      class: "form-grid",
      onsubmit: async (e) => {
        e.preventDefault();
        const d = formData(form);
        btn.disabled = true;
        const ok = await receber({ rapido: d, pendencias: [...pendSel], classe: d.classe });
        if (ok) m.close();
        else btn.disabled = false;
      },
    },
      h("p", { class: "field-full muted" }, "O item será registrado como excedente (não relacionado na planilha), aguardando validação."),
      field("Descrição", h("input", { name: "descricao", required: true, value: pre.descricao || "", placeholder: "Ex.: Carregador notebook 19V" }), { full: true }),
      field("Identificador / código de barras", h("input", { name: "identificador", value: pre.identificador || "" })),
      field("Categoria", h("input", { name: "categoria", value: pre.categoria || "", list: "cats-lote" })),
      h("datalist", { id: "cats-lote" }, [...new Set(dados.previstos.map((p) => p.categoria).filter(Boolean))].map((c) => h("option", { value: c }))),
      field("Valor sugerido (R$)", h("input", { name: "valor_sugerido", type: "number", step: "0.01", min: "0", value: pre.valor_sugerido ?? "" })),
      podeClassificar && field("Classificação", select("classe", Object.entries(CLASSES), "aguardando")),
      h("div", { class: "field-full" }, h("span", { class: "field-label" }, "Pendências"), chips),
      h("div", { class: "form-actions field-full" }, h("button", { type: "button", class: "btn btn-ghost", onclick: () => m.close() }, "Cancelar"), btn)
    );
    const m = modal("Item fora da planilha", form, { wide: true });
  }

  async function receber(corpo) {
    try {
      const { unidade } = await api.post("/api/conferencia/receber", { palete_id: paleteId, ...corpo });
      navigator.vibrate?.(40);
      mostrarUltimo(unidade);
      limpar();
      await recarregar();
      if (autoEtq.checked) imprimirEtiquetas([{ ...unidade, lote_numero: dados.palete.lote_numero, palete_codigo: dados.palete.codigo }]);
      return true;
    } catch (e) {
      toast(e.message, "erro");
      resultado.querySelector("button[type=submit]")?.removeAttribute("disabled");
      return false;
    }
  }

  function mostrarUltimo(u) {
    ultimo.hidden = false;
    ultimo.replaceChildren(
      h("div", { class: "conf-ok-icon", "aria-hidden": "true" }, "✓"),
      h("div", { class: "conf-ok-txt" }, h("span", { class: "muted small" }, "Recebido · em quarentena"), h("strong", { class: "conf-ok-cod" }, u.codigo), h("span", { class: "small" }, u.descricao), u.pendencias ? h("span", { class: "small txt-warning" }, `${u.pendencias} pendência(s) registrada(s)`) : null),
      h("div", { class: "conf-ok-acts" },
        h("button", { class: "btn btn-sm btn-ghost", onclick: () => imprimirEtiquetas([{ ...u, lote_numero: dados.palete.lote_numero, palete_codigo: dados.palete.codigo }]) }, "Etiqueta"),
        h("button", { class: "btn btn-sm btn-ghost", onclick: () => desfazer(u) }, "Desfazer"))
    );
  }

  async function desfazer(u) {
    if (!(await confirmar(`Desfazer o recebimento de ${u.codigo} (${u.descricao})? O código não será reaproveitado.`))) return;
    try {
      await api.post(`/api/unidades/${u.id}/estornar`, { motivo: "Desfeito na conferência" });
      toast(`Recebimento de ${u.codigo} desfeito.`);
      ultimo.hidden = true;
      recarregar();
    } catch (e) { toast(e.message, "erro"); }
  }

  function limpar() {
    st.selecionado = null;
    resultado.replaceChildren(dicas());
    input.value = "";
    if (!input.disabled) input.focus();
  }
  const dicas = () => h("div", { class: "conf-dicas muted small" },
    h("p", {}, "Use o leitor de código de barras, a câmera ou digite parte da descrição e tecle Enter."),
    h("p", {}, "Depois confirme com Enter. Cada item confirmado recebe um código interno e vai para a quarentena."));

  // ---------- Lista lateral: faltam / recebidos ----------
  function desenharLista() {
    const faltam = dados.previstos.filter((p) => p.recebidos < p.quantidade);
    const q = st.filtro.toLowerCase();
    const filtrar = (arr, campos) => (q ? arr.filter((x) => campos.map((c) => x[c]).join(" ").toLowerCase().includes(q)) : arr);
    const abas = h("div", { class: "tabs", role: "tablist" },
      h("button", { role: "tab", class: st.aba === "faltam" ? "on" : "", onclick: () => { st.aba = "faltam"; desenharLista(); } }, `Faltam (${num(faltam.reduce((s, p) => s + p.quantidade - p.recebidos, 0))})`),
      h("button", { role: "tab", class: st.aba === "recebidos" ? "on" : "", onclick: () => { st.aba = "recebidos"; desenharLista(); } }, `Recebidos aqui (${num(dados.recebidos.length)})`));
    const filtro = h("input", { type: "search", class: "side-filter", placeholder: "Filtrar lista…", value: st.filtro, "aria-label": "Filtrar lista" });
    filtro.addEventListener("input", debounce(() => { st.filtro = filtro.value; desenharLista(); const f = painelLista.querySelector(".side-filter"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }, 200));
    let corpo;
    if (st.aba === "faltam") {
      const l = filtrar(faltam, ["descricao", "identificador", "categoria"]);
      corpo = l.length
        ? h("ul", { class: "res-lista side-list" }, l.slice(0, 300).map((x) => itemPrevisto({ ...x, palete_id: paleteId }, () => selecionar({ ...x, palete_id: paleteId, palete_codigo: dados.palete.codigo }))))
        : emptyState(dados.previstos.length ? "Todos os itens previstos deste palete foram recebidos." : "Este palete/caixa não tem itens na planilha. Cadastre cada item encontrado.");
    } else {
      const l = filtrar(dados.recebidos, ["codigo", "descricao", "identificador"]);
      corpo = l.length
        ? h("ul", { class: "rec-lista" }, l.slice(0, 300).map((u) => h("li", {},
            h("div", {}, h("strong", { class: "mono" }, u.codigo), " ", classeBadge(u.classe), u.excedente ? h("span", { class: "tag" }, "fora da planilha") : null, u.divergencia_palete ? h("span", { class: "tag" }, "outro palete") : null, u.pendencias ? h("span", { class: "tag tag-warn" }, `${u.pendencias} pend.`) : null),
            h("div", { class: "small" }, u.descricao),
            h("div", { class: "muted small" }, `${u.recebido_por_nome} · ${dataHora(u.recebido_em)}`))))
        : emptyState("Nada recebido neste palete ainda.");
    }
    painelLista.replaceChildren(abas, h("div", { class: "pad-sm" }, filtro), corpo);
  }

  // ---------- Eventos ----------
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      buscar(input.value);
    }
  });
  document.addEventListener("keydown", function esc(e) {
    if (!document.body.contains(input)) return document.removeEventListener("keydown", esc);
    if (e.key === "Escape" && !document.querySelector(".modal-overlay") && st.selecionado) limpar();
  });

  desenharCab();
  desenharLista();
  resultado.replaceChildren(dicas());
  painelBusca.replaceChildren(
    h("div", { class: "scan-row" }, input,
      cameraDisponivel() && h("button", { class: "btn btn-ghost scan-cam", title: "Ler pela câmera", "aria-label": "Ler pela câmera", onclick: async () => { const v = await lerPelaCamera(); if (v) { input.value = v; buscar(v); } } }, "📷"),
      h("button", { class: "btn btn-primary", onclick: () => buscar(input.value) }, "Buscar")),
    h("div", { class: "scan-opts" },
      h("button", { class: "btn btn-sm btn-ghost", onclick: () => cadastroRapido({}) }, "+ Item fora da planilha"),
      h("label", { class: "check small" }, autoEtq, " Imprimir etiqueta a cada recebimento")),
    ultimo,
    resultado
  );
  setTimeout(() => input.focus(), 50);
  return h("div", {}, cab, h("div", { class: "conf-grid" }, painelBusca, painelLista));
}
