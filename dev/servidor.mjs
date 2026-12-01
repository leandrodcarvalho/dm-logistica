// Servidor local de desenvolvimento: serve a pasta app/ e a API com um banco SQLite em arquivo.
// Uso: node dev/servidor.mjs   (Node 22.5+). Abra http://localhost:8788
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handle } from "../server/app.js";
import { criarD1, aplicarSchema } from "./d1-local.mjs";

const PORTA = Number(process.env.PORTA || 8788);
const ARQUIVO = process.env.BANCO || new URL("./local.sqlite", import.meta.url).pathname;
const RAIZ = new URL("../app/", import.meta.url).pathname;
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

const DB = criarD1(ARQUIVO);
aplicarSchema(DB);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const r = await handle(request, { DB });
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let caminho = normalize(join(RAIZ, decodeURIComponent(url.pathname)));
    if (!caminho.startsWith(RAIZ)) throw new Error("fora da raiz");
    if (caminho.endsWith("/")) caminho += "index.html";
    const dados = await readFile(caminho);
    res.writeHead(200, { "content-type": TIPOS[extname(caminho)] || "application/octet-stream" });
    res.end(dados);
  } catch {
    res.writeHead(404).end("não encontrado");
  }
}).listen(PORTA, () => console.log(`DM Logística local: http://localhost:${PORTA}  (banco: ${ARQUIVO})`));
