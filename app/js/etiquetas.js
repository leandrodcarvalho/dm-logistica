// Código de barras Code 128 (subconjunto B) em SVG e impressão de etiquetas.
import { brl } from "./ui.js";

const PADROES = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112",
];

export function code128Svg(texto, { altura = 40, modulo = 1.6 } = {}) {
  const valores = [104]; // Start B
  for (const ch of String(texto)) {
    const c = ch.charCodeAt(0);
    valores.push(c >= 32 && c <= 126 ? c - 32 : 0);
  }
  let soma = valores[0];
  for (let i = 1; i < valores.length; i++) soma += valores[i] * i;
  valores.push(soma % 103, 106);
  let x = 10 * modulo; // zona de silêncio
  let barras = "";
  for (const v of valores) {
    const p = PADROES[v];
    for (let i = 0; i < p.length; i++) {
      const w = Number(p[i]) * modulo;
      if (i % 2 === 0) barras += `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${altura}"/>`;
      x += w;
    }
  }
  const largura = x + 10 * modulo;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${largura.toFixed(2)} ${altura}" preserveAspectRatio="none" class="barcode" role="img" aria-label="${texto}"><g fill="#000">${barras}</g></svg>`;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Etiqueta provisória (quarentena) — 60 x 40 mm por padrão. Uma por unidade.
function etiqueta(u) {
  const liberada = u.situacao === "disponivel" && u.preco_aprovado;
  return `<div class="etq">
    <div class="etq-top"><b>${liberada ? "DM LOGÍSTICA" : "QUARENTENA"}</b><span>${esc(u.lote_numero ? "Lote " + u.lote_numero : "")}${u.palete_codigo ? " · " + esc(u.palete_codigo.replace(/^LOTE-[^-]+-/, "")) : ""}</span></div>
    <div class="etq-desc">${esc(u.descricao).slice(0, 90)}</div>
    ${code128Svg(u.codigo)}
    <div class="etq-cod"><b>${esc(u.codigo)}</b>${liberada ? `<span class="etq-preco">${brl(u.preco_aprovado)}</span>` : `<span>${esc(u.identificador || "")}</span>`}</div>
  </div>`;
}

export function imprimirEtiquetas(unidades, { largura = 60, altura = 40 } = {}) {
  if (!unidades.length) return;
  const w = window.open("", "_blank", "width=480,height=640");
  if (!w) return alert("Permita pop-ups para imprimir as etiquetas.");
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas (${unidades.length})</title>
  <style>
    @page { size: ${largura}mm ${altura}mm; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000; }
    .etq { width: ${largura}mm; height: ${altura}mm; padding: 2mm 3mm; display: flex; flex-direction: column; gap: 1mm; page-break-after: always; overflow: hidden; }
    .etq-top { display: flex; justify-content: space-between; font-size: 7pt; letter-spacing: .04em; }
    .etq-desc { font-size: 7.5pt; line-height: 1.15; height: 2.3em; overflow: hidden; }
    .barcode { width: 100%; height: 12mm; flex: none; }
    .etq-cod { display: flex; justify-content: space-between; align-items: baseline; font-size: 10pt; }
    .etq-cod span { font-size: 7pt; }
    .etq-cod .etq-preco { font-size: 13pt; font-weight: 700; }
    @media screen { body { background: #ddd; padding: 8px; } .etq { background: #fff; margin: 0 auto 8px; box-shadow: 0 1px 4px rgba(0,0,0,.2); } }
  </style></head><body>${unidades.map(etiqueta).join("")}
  <script>window.onload = () => { window.focus(); window.print(); };<\/script></body></html>`);
  w.document.close();
}
