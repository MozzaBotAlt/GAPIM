import assert from "node:assert/strict";
import { test } from "node:test";
import { initializeDatabase } from "./database.js";

test("startup applies complaint schema before append-only protections", async () => {
  const statements = [];
  const database = {
    async query(sql) {
      statements.push(sql);
      return { rows: [] };
    },
    async connect() {
      return { query: this.query.bind(this), release() {} };
    },
  };

  assert.equal(await initializeDatabase(database), true);
  const schema = statements.findIndex((sql) => sql.includes("CREATE TABLE IF NOT EXISTS mrsm_institutions"));
  const protections = statements.findIndex((sql) => sql.includes("prevent_mrsm_complaint_history_mutation"));
  assert.ok(schema >= 0);
  assert.ok(protections > schema);
});
