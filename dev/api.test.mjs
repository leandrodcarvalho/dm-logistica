// Testes da API (fluxo completo) com banco em memória.  Uso: node --test dev/
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "../server/app.js";
import { criarD1, aplicarSchema } from "./d1-local.mjs";

const DB = criarD1();
aplicarSchema(DB);
aplicarSchema(DB); // idempotente

function cliente() {
  let cookie = "";
  return async (metodo, caminho, corpo) => {
    const r = await handle(
      new Request("http://teste.local" + caminho, {
        method: metodo,
        headers: { "content-type": "application/json", cookie, origin: "http://teste.local" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      }),
      { DB }
    );
    const sc = r.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const dados = await r.json();
    return { status: r.status, ...dados };
  };
}

const admin = cliente();
const oper = cliente();
const LINHAS = [
  { linha: 2, origem: "BRXSP27", identificador: "1001", destino: "GAY_A", quantidade: 1, descricao: "Notebook Gamer 16", categoria: "Informática", valor_total: 3000 },
  { linha: 3, origem: "BRXSP27", identificador: "1002", destino: "GAY_A", quantidade: 1, descricao: "Air Fryer 4L 110V", categoria: "Eletrodomésticos", valor_total: 500 },
  { linha: 4, origem: "BRXSP27", identificador: "1003", destino: "GAY_B", quantidade: 2, descricao: "Liquidificador", categoria: "Eletrodomésticos", valor_total: 400 },
  { linha: 5, origem: "BRXSP27", identificador: "1004", destino: "GAY_B", quantidade: 1, descricao: "Televisão 50", categoria: "Eletrônicos", valor_total: 2000 },
];
let loteId, paleteA, paleteB, prev;

test("primeiro acesso cria o administrador e bloqueia uma segunda vez", async () => {
  assert.equal((await admin("GET", "/api/auth/eu")).primeiro_acesso, true);
  const r = await admin("POST", "/api/auth/primeiro-acesso", { nome: "Admin", email: "admin@dm.com", senha: "segredo123" });
  assert.equal(r.status, 200, r.erro);
  assert.deepEqual(r.usuario.permissoes, ["*"]);
  const r2 = await cliente()("POST", "/api/auth/primeiro-acesso", { nome: "X", email: "x@dm.com", senha: "segredo123" });
  assert.equal(r2.status, 403);
  assert.equal((await cliente()("POST", "/api/auth/login", { email: "admin@dm.com", senha: "errada" })).status, 401);
});

test("cria operador de recebimento e fornecedor", async () => {
  const u = await admin("POST", "/api/usuarios", { nome: "Rafael", email: "rafa@dm.com", senha: "operador1", funcoes: ["recebimento"] });
  assert.equal(u.status, 201, u.erro);
  assert.equal((await oper("POST", "/api/auth/login", { email: "rafa@dm.com", senha: "operador1" })).status, 200);
  assert.equal((await oper("GET", "/api/usuarios")).status, 403);
  assert.equal((await admin("POST", "/api/fornecedores", { nome: "Mercado Retornos" })).status, 201);
});

test("lote + importação em partes + paletes por DESTINO", async () => {
  const forn = (await admin("GET", "/api/fornecedores")).fornecedores[0];
  const l = await admin("POST", "/api/lotes", { numero: "838", fornecedor_id: forn.id, valor_pago: 1900 });
  assert.equal(l.status, 201, l.erro);
  loteId = l.id;
  assert.equal((await admin("POST", "/api/lotes", { numero: "838" })).status, 409);
  assert.equal((await oper("POST", `/api/lotes/${loteId}/importacoes`, { arquivo_nome: "x", arquivo_hash: "h", mapeamento: {} })).status, 403);

  const imp = await admin("POST", `/api/lotes/${loteId}/importacoes`, { arquivo_nome: "LOTE 838.xlsx", arquivo_hash: "abc", aba: "Catalogação", mapeamento: { IDENTIFICADOR: "identificador" }, total_linhas: 4 });
  assert.equal(imp.status, 201, imp.erro);
  assert.equal((await admin("POST", `/api/importacoes/${imp.id}/linhas`, { linhas: LINHAS.slice(0, 2) })).status, 200);
  assert.equal((await admin("POST", `/api/importacoes/${imp.id}/linhas`, { linhas: LINHAS.slice(2) })).status, 200);
  const c = await admin("POST", `/api/importacoes/${imp.id}/concluir`, { localizacoes: { GAY_A: "C3" } });
  assert.equal(c.status, 200, c.erro);
  assert.equal(c.paletes, 2);
  assert.equal(c.unidades, 5);

  // mesma planilha de novo: bloqueado
  assert.equal((await admin("POST", `/api/lotes/${loteId}/importacoes`, { arquivo_nome: "x", arquivo_hash: "abc", mapeamento: {} })).status, 409);

  const d = await admin("GET", `/api/lotes/${loteId}`);
  assert.equal(d.paletes.length, 2);
  [paleteA, paleteB] = d.paletes;
  assert.equal(paleteA.codigo, "LOTE-838-P01");
  assert.equal(paleteA.localizacao, "C3");
  assert.equal(d.resumo.custo_atribuido, 2006); // 5900 x 0,34
  assert.equal(d.resumo.diferenca, 106);

  // operador não vê dados financeiros
  const dop = await oper("GET", `/api/lotes/${loteId}`);
  assert.equal(dop.lote.valor_pago, undefined);
  assert.equal(dop.resumo.custo_atribuido, undefined);
  // importar não recebe nada
  assert.equal((await admin("GET", "/api/unidades")).total, 0);
});

test("conferência 1 a 1: bipar, receber, quantidade e concorrência", async () => {
  const b = await oper("GET", `/api/lotes/${loteId}/buscar?q=1001&palete=${paleteA.id}`);
  assert.equal(b.exato, true);
  prev = b.resultados[0];
  const r = await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, previsto_id: prev.id, pendencias: ["Falta carregador"] });
  assert.equal(r.status, 201, r.erro);
  assert.equal(r.unidade.codigo, "GAMA-000001");
  assert.equal(r.unidade.situacao, "quarentena");
  assert.equal(r.unidade.classe, "aguardando");
  assert.equal(r.unidade.custo_atribuido, 1020);
  assert.equal(r.unidade.endereco, "C3"); // herda a localização do palete
  // receber de novo o mesmo item (qtd 1) -> bloqueado
  const dup = await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, previsto_id: prev.id });
  assert.equal(dup.status, 409);

  // linha com quantidade 2: duas unidades com custo unitário
  const liq = (await oper("GET", `/api/lotes/${loteId}/buscar?q=liquidif`)).resultados[0];
  const [u1, u2] = await Promise.all([
    oper("POST", "/api/conferencia/receber", { palete_id: paleteB.id, previsto_id: liq.id }),
    oper("POST", "/api/conferencia/receber", { palete_id: paleteB.id, previsto_id: liq.id }),
  ]);
  assert.equal(u1.status, 201);
  assert.equal(u2.status, 201);
  assert.equal(u1.unidade.custo_atribuido, 68);
  assert.equal((await oper("POST", "/api/conferencia/receber", { palete_id: paleteB.id, previsto_id: liq.id })).status, 409);

  // item de outro palete encontrado aqui -> divergência registrada
  const tv = (await oper("GET", `/api/lotes/${loteId}/buscar?q=1004`)).resultados[0];
  const div = await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, previsto_id: tv.id });
  assert.equal(div.unidade.divergencia_palete, 1);

  // cadastro rápido (não estava na planilha)
  const ex = await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, rapido: { descricao: "Carregador notebook 19V", categoria: "Informática", valor_sugerido: 90 } });
  assert.equal(ex.status, 201, ex.erro);
  assert.equal(ex.unidade.excedente, 1);
  // cadastro rápido com identificador que está na planilha -> orienta usar a busca
  assert.equal((await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, rapido: { descricao: "x", identificador: "1002" } })).status, 409);

  const pal = await oper("GET", `/api/paletes/${paleteA.id}`);
  assert.equal(pal.palete.status, "em_andamento");
  assert.equal(pal.recebidos.length, 3);
});

test("pausar, retomar e concluir palete", async () => {
  assert.equal((await oper("POST", `/api/paletes/${paleteA.id}/status`, { acao: "pausar" })).status, 200);
  assert.equal((await oper("GET", `/api/paletes/${paleteA.id}`)).palete.status, "pausado");
  const c = await oper("POST", `/api/paletes/${paleteA.id}/status`, { acao: "concluir" });
  assert.equal(c.faltam, 1); // air fryer não encontrado
  assert.equal((await oper("POST", "/api/conferencia/receber", { palete_id: paleteA.id, rapido: { descricao: "x" } })).status, 400);
  assert.equal((await oper("POST", `/api/paletes/${paleteA.id}/status`, { acao: "reabrir" })).status, 403);
});

test("quarentena: classificar, pendência bloqueia liberação, liberar", async () => {
  const lista = await admin("GET", "/api/unidades?situacao=quarentena");
  assert.equal(lista.total, 5);
  const note = lista.unidades.find((u) => u.codigo === "GAMA-000001");
  assert.equal((await oper("POST", `/api/unidades/${note.id}/classificar`, { classe: "A" })).status, 403);
  assert.equal((await admin("POST", `/api/unidades/${note.id}/liberar`)).status, 400); // sem classe
  assert.equal((await admin("POST", `/api/unidades/${note.id}/classificar`, { classe: "B", resultado_teste: "Liga, tela ok" })).status, 200);
  const bloq = await admin("POST", `/api/unidades/${note.id}/liberar`);
  assert.equal(bloq.status, 400);
  assert.match(bloq.erro, /pendência/);
  const det = await admin("GET", `/api/unidades/${note.id}`);
  assert.equal((await admin("POST", `/api/pendencias/${det.pendencias[0].id}/resolver`, { resolucao: "Carregador da caixa aleatória" })).status, 200);
  assert.equal((await admin("POST", `/api/unidades/${note.id}/liberar`)).status, 200);
  const d2 = await admin("GET", `/api/unidades/${note.id}`);
  assert.equal(d2.unidade.situacao, "disponivel");
  assert.ok(d2.historico.length >= 4);
  // classe D não libera
  const liq = lista.unidades.find((u) => u.descricao === "Liquidificador");
  await admin("POST", `/api/unidades/${liq.id}/classificar`, { classe: "D" });
  assert.equal((await admin("POST", `/api/unidades/${liq.id}/liberar`)).status, 400);
  assert.equal((await admin("POST", `/api/unidades/${liq.id}/endereco`, { endereco: "gal el c02 p03 n02" })).endereco, "GAL-EL-C02-P03-N02");
  // operador não vê custo
  assert.equal((await oper("GET", `/api/unidades/${note.id}`)).unidade.custo_atribuido, undefined);
});

test("desfazer recebimento e relatório de encerramento", async () => {
  const ex = (await admin("GET", "/api/unidades?excedente=1")).unidades[0];
  assert.equal((await oper("POST", `/api/unidades/${ex.id}/estornar`, { motivo: "engano" })).status, 200);
  const rel = await admin("GET", `/api/lotes/${loteId}/relatorio`);
  assert.equal(rel.relatorio.prevista, 5);
  assert.equal(rel.relatorio.recebida, 4);
  assert.equal(rel.relatorio.faltantes, 1);
  assert.equal(rel.relatorio.liberados, 1);
  assert.equal(rel.relatorio.classe_d, 1);
  assert.equal((await admin("POST", `/api/lotes/${loteId}/encerrar`, {})).status, 409); // palete B aberto
  assert.equal((await admin("POST", `/api/lotes/${loteId}/encerrar`, { forcar: true })).status, 200);
  assert.equal((await oper("POST", "/api/conferencia/receber", { palete_id: paleteB.id, rapido: { descricao: "x" } })).status, 400);
  const f = await admin("GET", `/api/lotes/${loteId}/faltantes`);
  assert.equal(f.faltantes[0].identificador, "1002");
  // novo recebimento após estorno nunca reaproveita o código
  const painel = await admin("GET", "/api/painel");
  assert.equal(painel.estoque_fisico, 4);
});

test("fator alterado recalcula custo; sessão encerrada no logout", async () => {
  await admin("POST", `/api/lotes/${loteId}/reabrir`);
  assert.equal((await admin("PUT", `/api/lotes/${loteId}`, { numero: "838", fator_custo: 0.32 })).status, 200);
  const u = (await admin("GET", "/api/unidades?q=GAMA-000001")).unidades[0];
  assert.equal(u.custo_atribuido, 960);
  await oper("POST", "/api/auth/logout");
  assert.equal((await oper("GET", "/api/unidades")).status, 401);
});
