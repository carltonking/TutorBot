import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("clearing the cost noted on assignment syncs (PostgreSQL)", () => {
  it("forgets the cost a sync recorded as told, and keeps the rest of the row", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // A temporary table shadows the real one; this test never alters real rows.
      await client.query(
        `CREATE TEMP TABLE assignment_syncs (id TEXT PRIMARY KEY, state TEXT, "costNotedRuns" INTEGER, "costNotedUsd" DOUBLE PRECISION, "pendingCostRuns" INTEGER) ON COMMIT DROP`,
      );
      await client.query(
        `INSERT INTO assignment_syncs VALUES ('a', 'done', 48, 32.95, NULL), ('b', 'done', NULL, NULL, 48)`,
      );
      await client.query(
        await readFile(
          new URL(
            "../../prisma/migrations/20270125120000_assignment_sync_clear_cost_noted/migration.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      expect((await client.query("SELECT * FROM assignment_syncs ORDER BY id")).rows).toEqual([
        { id: "a", state: "done", costNotedRuns: null, costNotedUsd: null, pendingCostRuns: null },
        { id: "b", state: "done", costNotedRuns: null, costNotedUsd: null, pendingCostRuns: 48 },
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await pool.end();
    }
  });
});
