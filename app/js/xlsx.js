// Leitor de planilhas .xlsx direto no navegador, sem bibliotecas externas.
// Um .xlsx é um arquivo ZIP com XMLs dentro; aqui lemos o ZIP, descompactamos
// (DecompressionStream) e interpretamos as abas. Também aceita .csv.

async function inflar(bytes) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function lerZip(buffer) {
  const dv = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  // Fim do diretório central (assinatura 0x06054b50), procurando de trás para frente.
  let fim = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error("Arquivo não parece ser um .xlsx válido.");
  const total = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const arquivos = {};
  const dec = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamComp = dv.getUint32(p + 20, true);
    const lenNome = dv.getUint16(p + 28, true);
    const lenExtra = dv.getUint16(p + 30, true);
    const lenCom = dv.getUint16(p + 32, true);
    const offLocal = dv.getUint32(p + 42, true);
    const nome = dec.decode(u8.subarray(p + 46, p + 46 + lenNome));
    arquivos[nome] = { metodo, tamComp, offLocal };
    p += 46 + lenNome + lenExtra + lenCom;
  }
  return {
    nomes: Object.keys(arquivos),
    async texto(nome) {
      const a = arquivos[nome];
      if (!a) return null;
      const ini = a.offLocal + 30 + dv.getUint16(a.offLocal + 26, true) + dv.getUint16(a.offLocal + 28, true);
      const dados = u8.subarray(ini, ini + a.tamComp);
      const bytes = a.metodo === 0 ? dados : await inflar(dados);
      return dec.decode(bytes);
    },
  };
}

const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
const colIndex = (ref) => {
  const letras = ref.replace(/\d+/g, "");
  let n = 0;
  for (const c of letras) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};
const textoDe = (el) => [...el.getElementsByTagName("t")].map((t) => t.textContent).join("");

// Retorna { abas: [nome...], ler(nomeAba) => linhas (arrays de valores) }
export async function abrirPlanilha(arquivo) {
  const buffer = await arquivo.arrayBuffer();
  const hash = await sha256(buffer);
  if (/\.csv$/i.test(arquivo.name)) {
    const linhas = lerCsv(new TextDecoder().decode(buffer));
    return { hash, abas: ["CSV"], ler: async () => linhas };
  }
  if (typeof DecompressionStream === "undefined") throw new Error("Este navegador é antigo demais para ler .xlsx. Use Chrome, Edge, Firefox ou Safari atualizados.");
  const zip = await lerZip(buffer);
  const wb = xml(await zip.texto("xl/workbook.xml"));
  const rels = xml(await zip.texto("xl/_rels/workbook.xml.rels"));
  const alvo = {};
  for (const r of rels.getElementsByTagName("Relationship")) alvo[r.getAttribute("Id")] = r.getAttribute("Target");
  const abas = [...wb.getElementsByTagName("sheet")].map((s) => {
    const rid = s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let t = alvo[rid] || "";
    t = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
    return { nome: s.getAttribute("name"), caminho: t };
  });
  let compartilhadas = null;
  const cache = {};
  const strings = async () => {
    if (compartilhadas) return compartilhadas;
    const t = await zip.texto("xl/sharedStrings.xml");
    compartilhadas = t ? [...xml(t).getElementsByTagName("si")].map(textoDe) : [];
    return compartilhadas;
  };
  return {
    hash,
    abas: abas.map((a) => a.nome),
    async ler(nomeAba) {
      const aba = abas.find((a) => a.nome === nomeAba) || abas[0];
      if (cache[aba.nome]) return cache[aba.nome];
      const ss = await strings();
      const doc = xml(await zip.texto(aba.caminho));
      const linhas = [];
      for (const row of doc.getElementsByTagName("row")) {
        const r = Number(row.getAttribute("r")) - 1;
        const valores = [];
        for (const c of row.getElementsByTagName("c")) {
          const ref = c.getAttribute("r");
          const i = ref ? colIndex(ref) : valores.length;
          const t = c.getAttribute("t");
          const v = c.getElementsByTagName("v")[0]?.textContent;
          let val = null;
          if (t === "s") val = ss[Number(v)] ?? "";
          else if (t === "inlineStr") val = textoDe(c);
          else if (t === "b") val = v === "1";
          else if (t === "str" || t === "e") val = v ?? "";
          else if (v !== undefined) val = v; // número: mantém o texto original (evita "4.8E10" em identificadores)
          valores[i] = val;
        }
        linhas[r] = valores;
      }
      return (cache[aba.nome] = Array.from(linhas, (l) => l || []));
    },
  };
}

function lerCsv(texto) {
  const sep = (texto.split("\n")[0].match(/;/g) || []).length > (texto.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
  const linhas = [];
  let linha = [], campo = "", aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ""; }
    else if (c === "\n") { linha.push(campo.replace(/\r$/, "")); linhas.push(linha); linha = []; campo = ""; }
    else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

async function sha256(buffer) {
  const h = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Converte um valor da planilha em número (aceita 1234.5, "1.234,50", "R$ 1.234,50").
export function paraNumero(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v;
  let s = String(v).replace(/[R$\s]/g, "");
  if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s)) return Number(s);
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
