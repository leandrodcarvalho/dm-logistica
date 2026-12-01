// Importação da planilha do fornecedor: lê o arquivo no navegador, deixa relacionar as
// colunas, valida e grava os ITENS PREVISTOS. Nada entra em estoque aqui — isso só acontece
// na conferência, unidade por unidade.
import { h, brl, num, pageHeader, toast, select, emptyState, pode, esc } from "../ui.js";
import { api } from "../api.js";
import { abrirPlanilha, paraNumero } from "../xlsx.js";

const CAMPOS = [
  ["identificador", "Identificador", true, ["identificador", "id", "codigo", "sku", "ean", "cod"]],
  ["destino", "Destino (palete / gaylord)", true, ["destino", "gaylord", "palete", "pallet"]],
  ["descricao", "Descrição", true, ["desc_item", "descricao", "desc", "produto", "item", "nome"]],
  ["categoria", "Categoria", false, ["categoria", "category", "departamento"]],
  ["valor_total", "Valor total da linha (valor sugerido)", true, ["valor total", "valor_total", "valor", "preco", "valor ref"]],
  ["quantidade", "Quantidade", false, ["qtd", "quantidade", "qty", "quant"]],
  ["origem", "Origem", false, ["origem", "origin"]],
  ["condicao_grade", "Condição / grade", false, ["condicao grade", "condicao", "grade", "condition"]],
];
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[_\s]+/g, " ").trim();
const limparRef = (s) => String(s ?? "").trim().replace(/[^\w-]+$/, "");

export async function render(ctx) {
  const loteId = ctx.partes[1];
  const { lote, importacoes, pode_financeiro: fin } = await api.get(`/api/lotes/${loteId}`);
  if (importacoes.some((i) => i.status === "concluida")) {
    return h("div", {}, h("a", { href: `#/lotes/${loteId}`, class: "back-link" }, `← Lote ${lote.numero}`), emptyState("Este lote já possui uma planilha importada. Para trocar, cancele a importação na página do lote."));
  }

  const st = { arquivo: null, planilha: null, aba: null, linhas: [], cab: [], inicio: 0, mapa: {}, locais: null, usarLocais: true };
  const etapa2 = h("div", { class: "card import-step", hidden: true });
  const etapa3 = h("div", { class: "card import-step", hidden: true });

  // ---------- 1. Arquivo ----------
  const input = h("input", { type: "file", accept: ".xlsx,.csv", class: "file-input", id: "arquivo" });
  const drop = h("label", { class: "dropzone", for: "arquivo" },
    h("strong", {}, "Escolha a planilha do fornecedor"),
    h("span", { class: "muted" }, "Arraste o arquivo .xlsx aqui ou clique para selecionar"),
    input);
  const infoArq = h("div", { class: "muted" });
  ["dragover", "dragenter"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("over")));
  drop.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) carregarArquivo(e.dataTransfer.files[0]); });
  input.addEventListener("change", () => input.files[0] && carregarArquivo(input.files[0]));

  async function carregarArquivo(f) {
    infoArq.textContent = "Lendo planilha…";
    try {
      st.arquivo = f;
      st.planilha = await abrirPlanilha(f);
      // Escolhe a aba que tem cabeçalho parecido com o esperado
      let melhor = st.planilha.abas[0], melhorPts = -1;
      for (const aba of st.planilha.abas) {
        const linhas = await st.planilha.ler(aba);
        const cab = (linhas.find((l) => l.filter((v) => v !== null && v !== "").length >= 3) || []).map(norm);
        const pts = CAMPOS.filter(([, , , al]) => cab.some((c) => al.map(norm).includes(c))).length;
        if (pts > melhorPts) { melhor = aba; melhorPts = pts; }
      }
      st.locais = await detectarLocais();
      infoArq.textContent = `${f.name} · ${(f.size / 1024 / 1024).toFixed(1)} MB · abas: ${st.planilha.abas.join(", ")}`;
      await escolherAba(melhor);
    } catch (e) {
      console.error(e);
      infoArq.textContent = "";
      toast("Não foi possível ler o arquivo: " + e.message, "erro");
    }
  }

  // Aba opcional com a localização de cada destino (ex.: aba "Gaylord" com colunas Gaylord e Rua)
  async function detectarLocais() {
    for (const aba of st.planilha.abas) {
      const linhas = await st.planilha.ler(aba);
      const i = linhas.findIndex((l) => l.some((v) => ["gaylord", "destino", "palete"].includes(norm(v))) && l.some((v) => ["rua", "local", "localizacao", "endereco"].includes(norm(v))));
      if (i < 0 || i > 5) continue;
      const cab = linhas[i].map(norm);
      const cDest = cab.findIndex((c) => ["gaylord", "destino", "palete"].includes(c));
      const cRua = cab.findIndex((c) => ["rua", "local", "localizacao", "endereco"].includes(c));
      const mapa = {};
      for (const l of linhas.slice(i + 1)) if (l[cDest] && l[cRua]) mapa[limparRef(l[cDest])] = String(l[cRua]).trim();
      if (Object.keys(mapa).length) return { aba, mapa };
    }
    return null;
  }

  async function escolherAba(aba) {
    st.aba = aba;
    const todas = await st.planilha.ler(aba);
    st.inicio = Math.max(0, todas.findIndex((l) => l.filter((v) => v !== null && v !== "").length >= 3));
    st.cab = (todas[st.inicio] || []).map((c, i) => String(c ?? `Coluna ${i + 1}`).trim());
    st.linhas = todas.slice(st.inicio + 1).filter((l) => l.some((v) => v !== null && v !== ""));
    st.mapa = {};
    for (const [campo, , , aliases] of CAMPOS) {
      const i = st.cab.findIndex((c) => aliases.map(norm).includes(norm(c)));
      if (i >= 0) st.mapa[campo] = i;
    }
    desenharMapeamento();
  }

  // ---------- 2. Relacionar colunas ----------
  function desenharMapeamento() {
    const opcoes = [["", "— não usar —"], ...st.cab.map((c, i) => [i, c])];
    const abaSel = select("aba", st.planilha.abas.map((a) => [a, a]), st.aba);
    abaSel.addEventListener("change", () => escolherAba(abaSel.value));
    etapa2.hidden = false;
    etapa2.replaceChildren(
      h("h2", {}, "2. Relacione as colunas"),
      h("p", { class: "muted" }, `Aba lida: `, abaSel, ` · ${num(st.linhas.length)} linhas com dados. As colunas foram reconhecidas automaticamente; ajuste se precisar.`),
      h("div", { class: "map-grid" }, CAMPOS.map(([campo, rotulo, obrig]) => {
        const s = select(campo, opcoes, st.mapa[campo] ?? "");
        s.addEventListener("change", () => { s.value === "" ? delete st.mapa[campo] : (st.mapa[campo] = Number(s.value)); validar(); });
        return h("label", { class: "field" }, h("span", { class: "field-label" }, rotulo, obrig && h("span", { class: "req" }, " *")), s);
      })),
      st.locais && h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.usarLocais, onchange: (e) => (st.usarLocais = e.target.checked) }),
        ` Usar a localização dos paletes da aba “${st.locais.aba}” (${num(Object.keys(st.locais.mapa).length)} destinos com rua/local)`)
    );
    validar();
  }

  // ---------- 3. Conferir antes de gravar ----------
  function linhasMapeadas() {
    const val = (l, c) => (st.mapa[c] === undefined ? null : l[st.mapa[c]]);
    return st.linhas.map((l, i) => ({
      linha: st.inicio + i + 2,
      origem: val(l, "origem"),
      identificador: val(l, "identificador") != null ? String(val(l, "identificador")).trim() : null,
      destino: val(l, "destino") != null ? limparRef(val(l, "destino")) : null,
      quantidade: Math.max(1, Math.trunc(paraNumero(val(l, "quantidade")) || 1)),
      condicao_grade: val(l, "condicao_grade"),
      descricao: val(l, "descricao") != null ? String(val(l, "descricao")).trim() : "",
      categoria: val(l, "categoria"),
      valor_total: paraNumero(val(l, "valor_total")),
      original: Object.fromEntries(st.cab.map((c, j) => [c, l[j] ?? null])),
    }));
  }

  function validar() {
    const faltando = CAMPOS.filter(([c, , obrig]) => obrig && st.mapa[c] === undefined).map(([, r]) => r);
    etapa3.hidden = false;
    if (faltando.length) return etapa3.replaceChildren(h("h2", {}, "3. Conferir e importar"), h("div", { class: "alert alert-warning" }, `Relacione as colunas obrigatórias: ${faltando.join(", ")}.`));
    const rows = linhasMapeadas();
    const vistos = new Map(), duplicados = [], semDesc = [], semValor = [], semId = [];
    for (const r of rows) {
      if (!r.descricao) semDesc.push(r.linha);
      if (r.valor_total === null) semValor.push(r.linha);
      if (!r.identificador) semId.push(r.linha);
      else if (vistos.has(r.identificador)) duplicados.push(`${r.identificador} (linhas ${vistos.get(r.identificador)} e ${r.linha})`);
      else vistos.set(r.identificador, r.linha);
    }
    const unidades = rows.reduce((s, r) => s + r.quantidade, 0);
    const valor = rows.reduce((s, r) => s + (r.valor_total || 0), 0);
    const destinos = new Set(rows.map((r) => r.destino || "(sem destino)"));
    const erros = [
      duplicados.length && `Identificadores repetidos na planilha: ${duplicados.slice(0, 5).join("; ")}${duplicados.length > 5 ? ` e mais ${duplicados.length - 5}` : ""}.`,
      semDesc.length && `${semDesc.length} linha(s) sem descrição (ex.: linha ${semDesc.slice(0, 5).join(", ")}).`,
    ].filter(Boolean);
    const avisos = [
      semValor.length && `${semValor.length} linha(s) sem valor numérico serão importadas com valor 0 (ex.: linha ${semValor.slice(0, 5).join(", ")}).`,
      semId.length && `${semId.length} linha(s) sem identificador: só poderão ser encontradas pela descrição.`,
    ].filter(Boolean);

    const btn = h("button", { class: "btn btn-primary btn-lg", disabled: erros.length > 0, onclick: () => importar(rows) }, `Gerar ${num(rows.length)} itens previstos`);
    etapa3.replaceChildren(
      h("h2", {}, "3. Conferir e importar"),
      h("div", { class: "kpi-grid kpi-grid-4" },
        h("div", { class: "card kpi" }, h("span", { class: "kpi-label" }, "Linhas"), h("strong", { class: "kpi-value" }, num(rows.length))),
        h("div", { class: "card kpi" }, h("span", { class: "kpi-label" }, "Unidades previstas"), h("strong", { class: "kpi-value" }, num(unidades))),
        h("div", { class: "card kpi" }, h("span", { class: "kpi-label" }, "Paletes (destinos)"), h("strong", { class: "kpi-value" }, num(destinos.size))),
        h("div", { class: "card kpi" }, h("span", { class: "kpi-label" }, "Valor original"), h("strong", { class: "kpi-value" }, brl(valor)), fin && h("span", { class: "kpi-extra" }, `Custo atribuído (× ${String(lote.fator_custo).replace(".", ",")}): ${brl(valor * lote.fator_custo)}`))
      ),
      ...erros.map((e) => h("div", { class: "alert alert-critical" }, "✕ " + e)),
      ...avisos.map((e) => h("div", { class: "alert alert-warning" }, "! " + e)),
      h("div", { class: "card card-flush" }, h("div", { class: "table-wrap" }, h("table", { class: "table table-compact" },
        h("thead", {}, h("tr", {}, h("th", {}, "Linha"), h("th", {}, "Identificador"), h("th", {}, "Destino"), h("th", {}, "Descrição"), h("th", {}, "Categoria"), h("th", { class: "num" }, "Qtd"), h("th", { class: "num" }, "Valor"))),
        h("tbody", {}, rows.slice(0, 8).map((r) => h("tr", {}, h("td", { class: "muted" }, r.linha), h("td", { class: "mono" }, r.identificador), h("td", { class: "mono" }, r.destino), h("td", {}, r.descricao), h("td", {}, r.categoria), h("td", { class: "num" }, r.quantidade), h("td", { class: "num" }, brl(r.valor_total)))))
      )), rows.length > 8 && h("p", { class: "muted table-foot" }, `… e mais ${num(rows.length - 8)} linhas.`)),
      h("div", { class: "alert alert-info" }, "Importar não coloca nada em estoque. Os itens ficam como previstos e só entram no estoque quando forem conferidos fisicamente, um a um."),
      h("div", { class: "form-actions" }, btn)
    );
  }

  async function importar(rows) {
    const barra = h("div", { class: "progress-bar", style: { width: "0%" } });
    const txt = h("span", { class: "progress-txt" }, "Preparando…");
    etapa3.replaceChildren(h("h2", {}, "Importando…"), h("div", { class: "progress progress-lg" }, barra, txt), h("p", { class: "muted" }, "Não feche esta página."));
    try {
      const imp = await api.post(`/api/lotes/${loteId}/importacoes`, {
        arquivo_nome: st.arquivo.name, arquivo_hash: st.planilha.hash, aba: st.aba, total_linhas: rows.length,
        cabecalho: st.cab, mapeamento: Object.fromEntries(Object.entries(st.mapa).map(([c, i]) => [st.cab[i], c])),
      });
      const TAM = 250;
      for (let i = 0; i < rows.length; i += TAM) {
        await api.post(`/api/importacoes/${imp.id}/linhas`, { linhas: rows.slice(i, i + TAM) });
        const pct = Math.round(((i + TAM) / rows.length) * 100);
        barra.style.width = Math.min(100, pct) + "%";
        txt.textContent = `${num(Math.min(rows.length, i + TAM))} de ${num(rows.length)} linhas`;
      }
      const r = await api.post(`/api/importacoes/${imp.id}/concluir`, { localizacoes: st.usarLocais && st.locais ? st.locais.mapa : {} });
      toast(`Planilha importada: ${num(r.linhas)} itens previstos em ${num(r.paletes)} paletes.`);
      ctx.navigate(`lotes/${loteId}`);
    } catch (e) {
      toast(e.message, "erro");
      etapa3.replaceChildren(h("h2", {}, "3. Conferir e importar"), h("div", { class: "alert alert-critical" }, "A importação não foi concluída: " + e.message), h("div", { class: "form-actions" }, h("button", { class: "btn btn-primary", onclick: () => validar() }, "Tentar de novo")));
    }
  }

  return h("div", {},
    h("a", { href: `#/lotes/${loteId}`, class: "back-link" }, `← Lote ${lote.numero}`),
    pageHeader("Importar planilha do fornecedor", `Lote ${lote.numero} · a planilha gera a lista de itens previstos para a conferência`),
    h("div", { class: "card import-step" }, h("h2", {}, "1. Arquivo"), drop, infoArq),
    etapa2,
    etapa3
  );
}
