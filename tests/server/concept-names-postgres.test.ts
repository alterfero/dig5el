import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { PostgresConceptNameStore } from "../../server/contribute/concept-name-store";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL concept-name persistence", () => {
  it("merges defaults with persistent edits and rejects concurrent writes including case variants", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await pool.query(`CREATE TEMP TABLE dig4el_concept_names (
        concept_key text PRIMARY KEY, concept text NOT NULL, display_name text NOT NULL,
        version integer NOT NULL, updated_by uuid, updated_at timestamptz DEFAULT now())`);
      const store = new PostgresConceptNameStore(pool), actorId = crypto.randomUUID();
      const entry = { concept: "Ref_speaker", displayName: "The speaker", version: 0 };
      const [first, second] = await Promise.all([store.put(entry, actorId), store.put({ ...entry, concept: "ref_speaker" }, actorId)]);
      expect(first).toEqual({ ...entry, version: 1 });
      expect(second).toBeNull();
      expect(await new PostgresConceptNameStore(pool).list()).toContainEqual({ ...entry, version: 1 });
      expect(await store.put({ ...entry, version: 1, displayName: "The person speaking" }, actorId)).toMatchObject({ version: 2 });
      expect(await store.put({ ...entry, version: 1 }, actorId)).toBeNull();
      expect((await store.list()).filter((item) => item.concept.toLowerCase() === "ref_speaker")).toHaveLength(1);
      const updated = await pool.query("SELECT updated_by FROM dig4el_concept_names");
      expect(updated.rows[0].updated_by).toBe(actorId);
    } finally { await pool.end(); }
  });
});
