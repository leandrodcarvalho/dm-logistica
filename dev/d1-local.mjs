// Imitação da API do Cloudflare D1 sobre o SQLite embutido do Node (node:sqlite).
// Serve para rodar o sistema e os testes localmente, sem conta no Cloudflare.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

class Stmt {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    params.forEach((p, i) => {
      if (p === undefined) throw new Error(`D1_TYPE_ERROR: undefined no parâmetro ${i + 1} de: ${this.sql.slice(0, 80)}`);
    });
    return new Stmt(this.db, this.sql, params.map((p) => (typeof p === "boolean" ? Number(p) : p)));
  }
  _exec() {
    const st = this.db.prepare(this.sql);
    const results = st.all(...this.params).map((r) => ({ ...r }));
    return { results, success: true, meta: {} };
  }
  async all() {
    return this._exec();
  }
  async first(col) {
    const r = this._exec().results[0] ?? null;
    return col ? (r ? r[col] : null) : r;
  }
  async run() {
    return this._exec();
  }
}

export function criarD1(arquivo = ":memory:") {
  const db = new DatabaseSync(arquivo);
  db.exec("PRAGMA foreign_keys = ON;");
  return {
    _db: db,
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s._exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    async exec(sql) {
      db.exec(sql);
    },
  };
}

export function aplicarSchema(d1, caminho = new URL("../db/schema.sql", import.meta.url)) {
  d1._db.exec(readFileSync(caminho, "utf8"));
}
