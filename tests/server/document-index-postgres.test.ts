import { describe, expect, it, vi } from "vitest";
import { newSource } from "../../lib/contribute/model";
import { DocumentIndexService } from "../../server/contribute/document-index";
import { PostgresDocumentIndexStore } from "../../server/contribute/document-index-store";
import { PostgresContributionStore } from "../../server/contribute/store";
import { isolatedPostgresFixture } from "./admin/isolated-postgres-fixture";

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL document indexing", () => {
  it("persists progress across instances, fences expired workers, and retains cleanup references after source deletion", async () => {
    const fixture = await isolatedPostgresFixture();
    let release: (() => void) | undefined;
    try {
      const { pool, store: auth, ownerId } = fixture, projectId = crypto.randomUUID(), now = new Date();
      await auth.createLanguageProject({ actorUserId: ownerId, id: projectId, name: "Tahitian", languageKey: "catalog:Tahitian", now, requestId: projectId });
      const sources = new PostgresContributionStore(pool);
      const source = { ...newSource("documents", "Tahitian", "Reference"), textPreview: "Tahitian negative particles." };
      const saved = (await sources.put(projectId, source, 0, ownerId))!;
      let uploaded: (() => void) | undefined, clock = now.getTime(), uploadCount = 0, storeCount = 0;
      const uploadStarted = new Promise<void>((resolve) => { uploaded = resolve; });
      const attached = new Map<string, Record<string, unknown>>();
      const deleted: string[] = [];
      const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const path = String(url).replace("https://api.openai.com/v1", ""), method = init?.method || "GET";
        if (method === "DELETE") { deleted.push(path); return response({ deleted: true }); }
        if (path === "/vector_stores" && method === "POST") { storeCount++; return response({ id: "vs_test", status: "completed" }); }
        if (path === "/vector_stores/vs_test") return response({ id: "vs_test", status: "completed" });
        if (path === "/files" && method === "POST") {
          const number = ++uploadCount;
          if (number === 1) { uploaded!(); await new Promise<void>((resolve) => { release = resolve; }); }
          return response({ id: `file-${number}` });
        }
        if (path === "/vector_stores/vs_test/files" && method === "POST") {
          const body = JSON.parse(String(init?.body)); const file = { id: body.file_id, status: "completed", attributes: body.attributes };
          attached.set(file.id, file); return response(file);
        }
        if (path.startsWith("/vector_stores/vs_test/files/")) return attached.has(path.split("/").at(-1)!) ? response(attached.get(path.split("/").at(-1)!)) : response({}, 404);
        if (path.startsWith("/files/")) return response({ id: path.split("/").at(-1) });
        throw new Error(`Unexpected provider request ${method} ${path}`);
      });
      const options = { apiKey: "test-key", fetch: fetcher, now: () => clock, source: (project: string, id: string) => sources.get(project, id), language: async () => "Tahitian" };
      const indexA = new PostgresDocumentIndexStore(pool), indexB = new PostgresDocumentIndexStore(pool);
      const first = new DocumentIndexService(indexA, options), second = new DocumentIndexService(indexB, options);
      expect(await first.queue(projectId, saved)).toMatchObject({ status: "queued" });
      expect(await indexB.projectIds()).toEqual([projectId]);
      const oldWork = first.run(projectId, source.id); await uploadStarted;
      // Reading progress on another connection succeeds while the network call is paused.
      expect((await second.list(projectId)).documents[source.id]).toMatchObject({ status: "uploading" });
      await second.run(projectId, source.id); expect(uploadCount).toBe(1);
      clock += 121_000;
      expect((await second.list(projectId)).documents[source.id]).toMatchObject({ status: "failed", error: "interrupted" });
      expect(await second.queue(projectId, saved, { retry: true })).toMatchObject({ status: "queued" });
      release!(); await oldWork;
      expect((await second.list(projectId)).documents[source.id].status).toBe("queued");
      expect(deleted).toContain("/files/file-1");
      await second.run(projectId, source.id);
      expect((await first.list(projectId)).documents[source.id].status).toBe("ready");
      expect(storeCount).toBe(1); expect(uploadCount).toBe(2);
      expect(await sources.get(projectId, source.id)).toMatchObject({ version: 1 });
      expect((await second.retrieval(projectId, [saved])).files).toMatchObject([{ sourceId: source.id, fileId: "file-2" }]);
      await expect(indexA.transact(projectId, (state) => { state.documents = {}; throw new Error("rollback"); })).rejects.toThrow("rollback");
      expect((await second.list(projectId)).documents[source.id].status).toBe("ready");
      expect(await sources.remove(projectId, source.id, 1, ownerId)).toBe(true);
      expect(await indexB.transact(projectId, (state) => state.documents[source.id].fileId)).toBe("file-2");
      await second.remove(projectId, source.id);
      expect((await first.list(projectId)).documents).toEqual({});
      expect(await indexA.projectIds()).toEqual([]);
      expect(deleted).toEqual(["/files/file-1", "/files/file-2", "/vector_stores/vs_test"]);
    } finally { release?.(); await fixture.close(); }
  });
});
