import { describe, expect, it } from "vitest";
import { PostgresGrammarSeedStore, parseSeedChange } from "../../../server/admin/grammar-seeds";
import { isolatedPostgresFixture } from "./isolated-postgres-fixture";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL grammar seed administration", () => {
  it("persists create/overwrite/rename/delete and rejects stale competing edits and audit failures atomically", async () => {
    const fixture = await isolatedPostgresFixture();
    const { pool, ownerId } = fixture;
    try {
      const store = new PostgresGrammarSeedStore(pool);
      const initial = await store.get();
      expect(initial.version).toBe(0);
      expect(initial.seeds.Negation.guidance).toContain("negation");
      const create = parseSeedChange({ action: "save", topic: "Test topic", guidance: "Initial guidance", overwrite: false, version: 0 });
      const created = await store.change(create, ownerId);
      expect(created?.seeds["Test topic"]).toEqual({ guidance: "Initial guidance" });
      expect(await new PostgresGrammarSeedStore(pool).get()).toEqual(created);
      expect(await store.change({ ...create, version: 1 }, ownerId)).toBeNull();
      const overwritten = await store.change({ ...create, overwrite: true, guidance: "Updated guidance", version: 1 }, ownerId);
      expect(overwritten?.version).toBe(2);
      const rename = parseSeedChange({ action: "rename", topic: "Test topic", nextTopic: "Renamed topic", version: 2 });
      const renamed = await store.change(rename, ownerId);
      expect(renamed?.seeds["Test topic"]).toBeUndefined();
      expect(renamed?.seeds["Renamed topic"]).toEqual({ guidance: "Updated guidance" });
      expect(await store.change({ ...rename, topic: "Renamed topic", nextTopic: "Negation", version: 3 }, ownerId)).toBeNull();
      const remove = parseSeedChange({ action: "delete", topic: "Renamed topic", confirmation: "delete Renamed topic", version: 3 });
      expect((await store.change(remove, ownerId))?.seeds["Renamed topic"]).toBeUndefined();
      expect((await store.get()).version).toBe(4);

      const results = await Promise.all([
        store.change({ ...create, topic: "Competing A", version: 4 }, ownerId),
        store.change({ ...create, topic: "Competing B", version: 4 }, ownerId),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const final = await store.get();
      expect(final.version).toBe(5);
      expect(Object.keys(final.seeds).filter((topic) => topic.startsWith("Competing "))).toHaveLength(1);
      const audit = (await pool.query("SELECT action, version FROM dig4el_grammar_seed_audit ORDER BY id")).rows;
      expect(audit).toEqual([{ action: "save", version: 1 }, { action: "save", version: 2 }, { action: "rename", version: 3 }, { action: "delete", version: 4 }, { action: "save", version: 5 }]);

      await expect(store.change({ ...create, topic: "Must roll back", version: 5 }, crypto.randomUUID())).rejects.toThrow();
      expect(await store.get()).toEqual(final);
      expect((await pool.query("SELECT * FROM dig4el_grammar_seed_audit")).rows).toHaveLength(5);
    } finally { await fixture.close(); }
  });
});
