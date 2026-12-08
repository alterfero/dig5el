import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { PostgresAdminFileStore } from "../../../server/admin/storage-store";
import { sourceContent, sourceMetadata, StorageConflictError } from "../../../server/admin/storage-service";
import { PostgresContributionStore } from "../../../server/contribute/store";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL admin files", () => {
  it("persists files and audit history while rejecting stale writes, scans and recreation handles", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await pool.query("CREATE TEMP TABLE dig4el_admin_files (path text PRIMARY KEY, content bytea NOT NULL, version integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid)");
      await pool.query("CREATE TEMP TABLE dig4el_admin_file_audit (path text, action text, version integer, actor_id uuid)");
      const store = new PostgresAdminFileStore(pool); const actor = crypto.randomUUID();
      expect(await store.put("files/one.json", Buffer.from("{}"), 0, actor)).toBe(true);
      expect(await store.put("files/one.json", Buffer.from("overwrite"), 0, actor)).toBe(false);
      expect(await store.put("files/one.json/child", Buffer.from("bad"), 0, actor)).toBe(false);
      expect(await store.put("files/two.txt", Buffer.from("two"), 0, actor)).toBe(true);
      expect(await store.remove([{ path: "files/one.json", version: 1 }], actor, "files")).toBe(false);
      expect((await new PostgresAdminFileStore(pool).list())).toHaveLength(2);
      expect(await store.metadata()).toMatchObject([{ path: "files/one.json", size: 2, version: 1 }, { path: "files/two.txt", size: 3, version: 1 }]);
      expect(await store.get("files/two.txt")).toMatchObject({ content: Buffer.from("two") });
      expect(await store.remove([{ path: "files/one.json", version: 1 }], actor)).toBe(true);
      expect(await store.put("files/one.json", Buffer.from("recreated"), 0, actor)).toBe(true);
      expect(await store.put("files/one.json", Buffer.from("stale"), 1, actor)).toBe(false);
      expect((await store.list()).find((f) => f.path === "files/one.json")).toMatchObject({ version: 2, content: Buffer.from("recreated") });
      expect((await pool.query("SELECT action FROM dig4el_admin_file_audit")).rows.map((r) => r.action)).toEqual(["save", "save", "delete", "save"]);
    } finally { await pool.end(); }
  });
  it("lists source sizes without payloads and lazily reads only the matching version", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    try {
      await pool.query("CREATE TEMP TABLE dig4el_contribution_sources (id uuid PRIMARY KEY, project_id uuid, payload jsonb, version int, updated_at timestamptz DEFAULT now())");
      const projectId = crypto.randomUUID(); const sourceId = crypto.randomUUID();
      const source = { id: sourceId, title: "Evidence", attachment: { name: "évidence.txt", base64: Buffer.from("test evidence").toString("base64") } };
      await pool.query("INSERT INTO dig4el_contribution_sources (id,project_id,payload,version) VALUES ($1,$2,$3,1)", [sourceId, projectId, JSON.stringify(source)]);
      const store = new PostgresContributionStore(pool); const entries = await sourceMetadata(store, projectId);
      expect(entries).toHaveLength(1); expect(entries[0]).toMatchObject({ attachmentName: "évidence.txt", attachmentSize: 13, version: 1 });
      expect(entries[0]).not.toHaveProperty("payload");
      const content = await sourceContent(store, projectId, entries[0], false);
      expect(content.length).toBe(entries[0].size); expect(JSON.parse(content.toString())).toEqual(source);
      expect((await sourceContent(store, projectId, entries[0], true)).toString()).toBe("test evidence");
      await pool.query("UPDATE dig4el_contribution_sources SET version=2 WHERE id=$1", [sourceId]);
      await expect(sourceContent(store, projectId, entries[0], false)).rejects.toBeInstanceOf(StorageConflictError);
    } finally { await pool.end(); }
  });
});
