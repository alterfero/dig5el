import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { PostgresContributionStore } from "../../server/contribute/store";
import { emptySentence, newSource } from "../../lib/contribute/model";

// Opt-in integration test. Temporary tables shadow production names only on
// this one dedicated connection; no real project, user or source is touched.
describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL contribution persistence", () => {
  it("round-trips sources, lists bounded metadata, audits saves, and enforces versions", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await pool.query(`CREATE TEMP TABLE dig4el_contribution_sources (
        id uuid PRIMARY KEY, project_id uuid NOT NULL, payload jsonb NOT NULL,
        version integer NOT NULL, created_by uuid, updated_by uuid,
        updated_at timestamptz NOT NULL DEFAULT now());
        CREATE TEMP TABLE dig4el_contribution_audit (
          source_id uuid REFERENCES dig4el_contribution_sources(id) ON DELETE RESTRICT, project_id uuid, actor_id uuid, version integer,
          occurred_at timestamptz DEFAULT now(), UNIQUE(source_id, version));
        CREATE TEMP TABLE dig4el_contribution_settings (
          project_id uuid PRIMARY KEY, segmentation jsonb, version integer,
          updated_by uuid, updated_at timestamptz DEFAULT now());
        CREATE TEMP TABLE dig4el_contribution_settings_audit (
          project_id uuid, actor_id uuid, version integer, segmentation jsonb,
          occurred_at timestamptz DEFAULT now(), UNIQUE(project_id, version));`);
      const deletionMigration = await readFile("db/migrations/0013_source_deletion.sql", "utf8");
      await pool.query(deletionMigration);
      await pool.query(deletionMigration); // The migration runner reapplies all migrations.
      const store = new PostgresContributionStore(pool);
      const projectId = crypto.randomUUID(), actorId = crypto.randomUUID();
      const source = { ...newSource("pairs", "Test language", "Test source"), rows: [{ ...emptySentence(), translation: "sample", reference: "example", links: [{ concept: "test", words: [0] }] }] };
      expect(await store.put(projectId, source, 0, actorId)).toMatchObject({ version: 1 });
      expect(await store.put(projectId, source, 0, actorId)).toBeNull();
      expect(await store.get(crypto.randomUUID(), source.id)).toBeNull();
      expect(await store.list(projectId)).toMatchObject([{ rowCount: 1, translatedCount: 1, linkedCount: 1, checkedCount: 0 }]);
      expect(await store.put(projectId, { ...source, title: "Updated" }, 1, actorId)).toMatchObject({ version: 2 });
      expect(await store.put(projectId, source, 1, actorId)).toBeNull();
      expect(await store.get(projectId, source.id)).toMatchObject({ source: { title: "Updated" }, version: 2 });
      const audit = await pool.query("SELECT * FROM dig4el_contribution_audit ORDER BY version");
      expect(audit.rows.map((row) => row.version)).toEqual([1, 2]);
      const punctuation = { ...source, rows: [{ ...source.rows[0], translation: "sample,sample!", checked: true }] };
      expect(await store.put(projectId, punctuation, 2, actorId)).toMatchObject({ version: 3 });
      const segmentation = { splitOnWhitespace: true, separators: [",", "!"] };
      expect(await store.putSettings(projectId, segmentation, 0, actorId)).toEqual({ segmentation, version: 1 });
      expect(await store.settings(projectId)).toEqual({ segmentation, version: 1 });
      expect(await store.settings(crypto.randomUUID())).toMatchObject({ version: 0 });
      const changed = await store.get(projectId, source.id);
      expect(changed).toMatchObject({ source: { wordSegmentation: segmentation, rows: [{ translation: "sample,sample!", checked: false, links: [] }] }, version: 4 });
      expect(await store.putSettings(projectId, { splitOnWhitespace: false, separators: [] }, 0, actorId)).toBeNull();
      expect(await store.put(projectId, punctuation, 4, actorId)).toBeNull();
      expect(await store.put(projectId, { ...changed!.source, rows: [{ ...changed!.source.rows[0], links: [{ concept: "second", words: [1] }] }] }, 4, actorId)).toMatchObject({ version: 5 });
      expect((await pool.query("SELECT * FROM dig4el_contribution_settings_audit")).rows).toMatchObject([{ project_id: projectId, actor_id: actorId, version: 1, segmentation }]);
      expect(await store.remove(crypto.randomUUID(), source.id, 5, actorId)).toBe(true);
      expect(await store.remove(projectId, source.id, 4, actorId)).toBe(false);
      expect(await store.get(projectId, source.id)).toMatchObject({ version: 5 });
      expect(await store.remove(projectId, source.id, 5, actorId)).toBe(true);
      expect(await store.remove(projectId, source.id, 5, actorId)).toBe(true);
      expect(await store.get(projectId, source.id)).toBeNull();
      expect(await store.list(projectId)).toEqual([]);
      expect(await store.put(projectId, changed!.source, 0, actorId)).toBeNull();
      expect(await store.put(projectId, changed!.source, 5, actorId)).toBeNull();
      const retainedAudit = await pool.query("SELECT * FROM dig4el_contribution_audit ORDER BY version");
      expect(retainedAudit.rows).toHaveLength(6);
      expect(retainedAudit.rows[5]).toMatchObject({ source_id: source.id, project_id: projectId, actor_id: actorId, version: 6, action: "delete" });
    } finally { await pool.end(); }
  });
});
