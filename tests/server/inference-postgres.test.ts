import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { PostgresInferenceStore } from "../../server/inference/store";
import { newSource } from "../../lib/contribute/model";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL inference persistence", () => {
  it("isolates projects, snapshots DCQs, persists corrections and audits transactions atomically", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await pool.query(`CREATE TEMP TABLE dig4el_language_projects (id uuid PRIMARY KEY, name text, deleted_at timestamptz);
        CREATE TEMP TABLE dig4el_contribution_settings (project_id uuid PRIMARY KEY, segmentation jsonb, version integer);
        CREATE TEMP TABLE dig4el_contribution_sources (id uuid PRIMARY KEY, project_id uuid, payload jsonb, version integer, updated_at timestamptz DEFAULT now());
        CREATE TEMP TABLE dig4el_inference (project_id uuid PRIMARY KEY, state jsonb, updated_at timestamptz DEFAULT now());
        CREATE TEMP TABLE dig4el_inference_audit (project_id uuid, actor_id uuid, action text, state jsonb);`);
      const first = crypto.randomUUID(), second = crypto.randomUUID(), actor = crypto.randomUUID();
      await pool.query("INSERT INTO dig4el_language_projects (id, name) VALUES ($1, 'Tahitian'), ($2, 'Other')", [first, second]);
      for (const kind of ["questionnaires", "pairs"] as const) {
        const source = newSource(kind, "Tahitian", kind);
        await pool.query("INSERT INTO dig4el_contribution_sources (id, project_id, payload, version) VALUES ($1, $2, $3, 4)", [source.id, first, JSON.stringify(source)]);
      }
      const store = new PostgresInferenceStore(pool);
      await store.transact(first, true, (state, input) => {
        expect(input.sources).toHaveLength(1); expect(input.records).toHaveLength(1);
        expect(input.records[0].source.kind).toBe("questionnaires");
        state.version++; state.corrections = { "Order of Subject and Verb": "391" };
        return { state, audit: { actorId: actor, action: "correct" }, value: undefined };
      });
      expect(await store.transact(first, false, (state) => ({ value: state }))).toMatchObject({ version: 1, corrections: { "Order of Subject and Verb": "391" } });
      expect(await store.transact(second, false, (state, input) => ({ value: { state, count: input.sources.length } }))).toMatchObject({ state: { version: 0, corrections: {} }, count: 0 });
      await expect(store.transact(first, false, () => { throw new Error("abort"); })).rejects.toThrow("abort");
      expect((await pool.query("SELECT * FROM dig4el_inference_audit")).rows).toMatchObject([{ project_id: first, actor_id: actor, action: "correct", state: { version: 1 } }]);
    } finally { await pool.end(); }
  });
});
