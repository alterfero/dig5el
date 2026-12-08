import { describe, expect, it, vi } from "vitest";
import type { SavedSource } from "../../lib/contribute/model";
import { DocumentIndexService } from "../../server/contribute/document-index";
import { MemoryDocumentIndexStore } from "../../server/contribute/document-index-store";

const projectId = "project-one";
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
function document(sourceId = "source-one", text = "This grammar describes Tahitian negative particles."): SavedSource {
  return { version: 1, updatedAt: "2026-12-07T10:00:00Z", source: { id: sourceId, kind: "documents", title: "Grammar", author: "", origin: "", usage: "", referenceLanguage: "English", targetLanguage: "Tahitian", context: "", rows: [], originKind: "upload", attachment: { name: "grammar.txt", mediaType: "text/plain", base64: Buffer.from(text).toString("base64") } } };
}
function fixture() {
  const sources = new Map<string, SavedSource>();
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const files = new Set<string>();
  const requests: { path: string; method: string; body: unknown }[] = [];
  const states: string[] = [];
  let clock = Date.parse("2026-12-07T10:00:00Z");
  let fileCounter = 0, storeCounter = 0;
  let override: ((path: string, method: string, body: unknown) => Promise<Response | undefined> | Response | undefined) | undefined;
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace("https://api.openai.com/v1", ""); const method = init?.method || "GET";
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ path, method, body });
    const custom = await override?.(path, method, body); if (custom) return custom;
    if (path === "/vector_stores" && method === "POST") { const id = `vs_${++storeCounter}`; stores.set(id, new Map()); return response({ id, status: "completed" }); }
    if (path === "/files" && method === "POST") { const id = `file-${++fileCounter}`; files.add(id); return response({ id }); }
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === "files") {
      if (!files.has(parts[1])) return response({}, 404);
      if (method === "DELETE") { files.delete(parts[1]); for (const store of stores.values()) store.delete(parts[1]); return response({ deleted: true }); }
      return response({ id: parts[1] });
    }
    if (parts[0] === "vector_stores") {
      const store = stores.get(parts[1]); if (!store) return response({}, 404);
      if (parts.length === 2) {
        if (method === "DELETE") { stores.delete(parts[1]); return response({ deleted: true }); }
        return response({ id: parts[1], status: "completed" });
      }
      if (parts.length === 3 && method === "POST") {
        const input = body as { file_id: string; attributes: unknown };
        if (!files.has(input.file_id)) return response({}, 404);
        const value = { id: input.file_id, status: "completed", last_error: null, attributes: input.attributes, vector_store_id: parts[1] };
        store.set(input.file_id, value); return response(value);
      }
      if (!store.has(parts[3])) return response({}, 404);
      if (method === "DELETE") { store.delete(parts[3]); return response({ deleted: true }); }
      return response(store.get(parts[3]));
    }
    throw new Error(`Unexpected provider request ${method} ${path}`);
  });
  const store = new MemoryDocumentIndexStore();
  const service = new DocumentIndexService(store, { apiKey: "test-key", fetch: fetcher, now: () => clock, maximumPolls: 3, language: async () => "Tahitian",
    source: async (_projectId, sourceId) => sources.get(sourceId) ?? null,
    sleep: async () => { states.push((await service.list(projectId)).documents["source-one"]?.status ?? "removed"); },
  });
  async function queue(saved = document()) { sources.set(saved.source.id, saved); return service.queue(projectId, saved); }
  return { store, service, sources, files, stores, requests, states, fetcher, queue, advance: (ms: number) => { clock += ms; }, override: (fn: typeof override) => { override = fn; }, now: () => clock };
}

describe("persistent reference-document indexing", () => {
  it("uploads once, waits for each file to complete, and reuses the project store and indexed file", async () => {
    const f = fixture(); let polls = 0;
    f.override((path, method, body) => {
      if (path === "/vector_stores/vs_1/files" && method === "POST") {
        const value = { id: "file-1", status: "in_progress", attributes: (body as { attributes: unknown }).attributes };
        f.stores.get("vs_1")!.set("file-1", value); return response(value);
      }
      if (path === "/vector_stores/vs_1/files/file-1" && method === "GET" && f.stores.get("vs_1")?.has("file-1")) {
        polls++; const value = { ...f.stores.get("vs_1")!.get("file-1"), status: polls > 1 ? "completed" : "in_progress" };
        f.stores.get("vs_1")!.set("file-1", value); return response(value);
      }
    });
    expect(await f.queue()).toMatchObject({ status: "queued", startedAt: null });
    await f.service.run(projectId, "source-one");
    expect(f.states).toEqual(["indexing", "indexing"]);
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "ready", error: null, completedAt: "2026-12-07T10:00:00.000Z" });
    expect(await f.queue()).toMatchObject({ status: "ready" });
    await f.service.run(projectId, "source-one");
    const index = await f.service.retrieval(projectId, [document()]);
    expect(index).toEqual({ vectorStoreId: "vs_1", files: [{ sourceId: "source-one", fileId: "file-1", filename: "source-one-grammar.txt" }] });
    expect(f.requests.filter((item) => item.path === "/files" && item.method === "POST")).toHaveLength(1);
    expect(f.requests.find((item) => item.path === "/vector_stores" && item.method === "POST")!.body).toMatchObject({ name: "Tahitian_documents", metadata: { dig4el_project_id: projectId } });
    expect(f.requests.find((item) => item.path === "/vector_stores/vs_1/files" && item.method === "POST")!.body).toMatchObject({ attributes: { source_id: "source-one" }, chunking_strategy: { type: "auto" } });
  });

  it("does not claim ready from an upload or whole-store status, and surfaces sanitized file errors", async () => {
    const f = fixture();
    f.override((path, method) => path === "/vector_stores/vs_1/files" && method === "POST" ? response({ id: "file-1", status: "failed", last_error: { code: "unsupported_file", message: "provider secret and internal diagnostic" } }) : undefined);
    await f.queue(); await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "unsupported_file" });
    expect(JSON.stringify(await f.service.list(projectId))).not.toContain("secret");
    await expect(f.service.retrieval(projectId, [document()])).rejects.toMatchObject({ code: "missing" });
    expect(await f.queue()).toMatchObject({ status: "failed" });
  });

  it("retries failed ingestion without uploading the same source twice", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    const indexed = f.stores.get("vs_1")!.get("file-1")!; indexed.status = "failed"; indexed.last_error = { code: "server_error" };
    f.advance(61_000);
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "provider" });
    expect(await f.service.queue(projectId, document(), { retry: true })).toMatchObject({ status: "queued" });
    await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"].status).toBe("ready");
    expect(f.requests.filter((item) => item.path === "/files" && item.method === "POST")).toHaveLength(1);
    expect(f.requests.filter((item) => item.path === "/vector_stores/vs_1/files/file-1" && item.method === "DELETE")).toHaveLength(1);
  });

  it("bounds polling, exposes timeout, and resumes an existing in-progress file on retry", async () => {
    const f = fixture();
    f.override((path, method, body) => {
      if (path === "/vector_stores/vs_1/files" && method === "POST") {
        const value = { id: "file-1", status: "in_progress", attributes: (body as { attributes: unknown }).attributes };
        f.stores.get("vs_1")!.set("file-1", value); return response(value);
      }
    });
    await f.queue(); await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "timeout" });
    expect(f.states).toHaveLength(3);
    f.stores.get("vs_1")!.get("file-1")!.status = "completed";
    await f.service.queue(projectId, document(), { retry: true }); await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"].status).toBe("ready");
    expect(f.requests.filter((item) => item.path === "/files" && item.method === "POST")).toHaveLength(1);
  });

  it("serializes duplicate jobs and concurrent shared-store creation", async () => {
    const f = fixture(); await f.queue(); await f.queue(document("source-two"));
    await Promise.all([f.service.run(projectId, "source-one"), f.service.run(projectId, "source-one"), f.service.run(projectId, "source-two")]);
    const statuses = (await f.service.list(projectId)).documents;
    expect(statuses["source-one"].status).toBe("ready"); expect(statuses["source-two"].status).toBe("ready");
    expect(f.requests.filter((item) => item.path === "/vector_stores" && item.method === "POST")).toHaveLength(1);
    expect(f.requests.filter((item) => item.path === "/files" && item.method === "POST")).toHaveLength(2);
  });

  it("marks abandoned work interrupted and fences a late worker from overwriting a retry", async () => {
    const f = fixture(); let release: (() => void) | undefined;
    let uploaded: (() => void) | undefined; const uploadStarted = new Promise<void>((resolve) => { uploaded = resolve; });
    f.override(async (path, method) => {
      if (path === "/files" && method === "POST") { uploaded!(); await new Promise<void>((resolve) => { release = resolve; }); }
      return undefined;
    });
    await f.queue(); const work = f.service.run(projectId, "source-one"); await uploadStarted;
    f.advance(121_000);
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "interrupted" });
    await f.service.queue(projectId, document(), { retry: true }); release!(); await work;
    expect((await f.service.list(projectId)).documents["source-one"].status).toBe("queued");
    expect(f.files.size).toBe(0);
    f.override(undefined); await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"].status).toBe("ready");
  });

  it("records empty and unsupported files as actionable failures before any provider calls", async () => {
    const f = fixture();
    expect(await f.queue(document("empty", ""))).toMatchObject({ status: "failed", error: "invalid_file" });
    const unsupported = document("wrong"); unsupported.source.attachment!.name = "image.png";
    expect(await f.queue(unsupported)).toMatchObject({ status: "failed", error: "unsupported_file" });
    await f.service.run(projectId, "empty"); expect(f.fetcher).not.toHaveBeenCalled();
  });

  it("reports unavailable configuration and rate limits distinctly", async () => {
    const f = fixture();
    const unconfigured = new DocumentIndexService(f.store, { apiKey: "", source: async () => document(), language: async () => "Tahitian", fetch: f.fetcher });
    expect(await unconfigured.queue(projectId, document())).toMatchObject({ status: "unavailable", error: "not_configured" });
    await unconfigured.run(projectId, "source-one"); expect(f.fetcher).not.toHaveBeenCalled();
    f.sources.set("source-one", document()); await f.service.queue(projectId, document(), { retry: true });
    f.override(() => response({ message: "Too many requests" }, 429)); await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "rate_limit" });
  });

  it("revalidates provider readiness, detects a deleted store, and rebuilds on retry", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    f.stores.clear();
    await expect(f.service.retrieval(projectId, [document()])).rejects.toMatchObject({ code: "missing" });
    expect((await f.service.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "missing" });
    await f.service.queue(projectId, document(), { retry: true }); await f.service.run(projectId, "source-one");
    expect((await f.service.retrieval(projectId, [document()])).vectorStoreId).toBe("vs_2");
    expect(f.requests.filter((item) => item.path === "/files" && item.method === "POST")).toHaveLength(1);
  });

  it("rejects retrieval after concurrent source removal and cleans up the final store", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    f.override(async (path, method) => {
      if (path === "/vector_stores/vs_1/files/file-1" && method === "GET") {
        const value = structuredClone(f.stores.get("vs_1")!.get("file-1"));
        f.sources.delete("source-one"); await f.service.remove(projectId, "source-one"); return response(value);
      }
    });
    await expect(f.service.retrieval(projectId, [document()])).rejects.toMatchObject({ code: "missing" });
    expect((await f.service.list(projectId)).documents).toEqual({}); expect(f.files.size).toBe(0); expect(f.stores.size).toBe(0);
  });

  it("keeps failed cleanup durable and retries it after source reconciliation", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    f.sources.delete("source-one");
    f.override((_path, method) => method === "DELETE" ? response({}, 503) : undefined);
    expect((await f.service.list(projectId, [])).documents).toEqual({});
    await f.service.sweep(projectId);
    expect(f.store.states.get(projectId)!.cleanup).toEqual(["/files/file-1", "/vector_stores/vs_1"]);
    f.override(undefined); await f.service.sweep(projectId);
    expect(f.store.states.get(projectId)!.cleanup).toEqual([]); expect(f.files.size).toBe(0); expect(f.stores.size).toBe(0);
  });

  it("does not prune a concurrently saved document using an older source-list snapshot", async () => {
    const f = fixture(); await f.queue();
    expect((await f.service.list(projectId, [])).documents["source-one"].status).toBe("queued");
    await f.service.run(projectId, "source-one");
    expect((await f.service.list(projectId, [])).documents["source-one"].status).toBe("ready");
    expect(f.store.states.get(projectId)!.cleanup).toEqual([]);
  });

  it("fences all documents and removes shared resources on project deletion", async () => {
    const f = fixture(); await f.queue(); await f.queue(document("source-two"));
    await f.service.run(projectId, "source-one"); await f.service.run(projectId, "source-two");
    await f.service.removeProject(projectId);
    expect((await f.service.list(projectId)).documents).toEqual({}); expect(f.files.size).toBe(0); expect(f.stores.size).toBe(0);
  });

  it("recovers deleted-project cleanup after provider outage and process restart without touching active projects", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    const before = f.requests.length;
    await f.service.sweepDeletedProjects(); expect(f.requests.length).toBe(before);
    const options = { apiKey: "test-key", fetch: f.fetcher, source: async () => null, language: async () => null };
    f.override((_path, method) => method === "DELETE" ? response({}, 503) : undefined);
    // The first administrative read repairs a missed post-deletion callback.
    await new DocumentIndexService(f.store, options).sweepDeletedProjects();
    expect(f.store.states.get(projectId)!.documents).toEqual({}); expect(f.store.states.get(projectId)!.cleanup).toHaveLength(2);
    f.override(undefined);
    await new DocumentIndexService(f.store, options).sweepDeletedProjects();
    expect(f.files.size).toBe(0); expect(f.stores.size).toBe(0);
    expect(await f.store.projectIds()).toEqual([]);
  });

  it("invalidates provider IDs when account scope changes instead of searching another account", async () => {
    const f = fixture(); await f.queue(); await f.service.run(projectId, "source-one");
    const changed = new DocumentIndexService(f.store, { apiKey: "other-key", projectId: "other-project", source: async () => document(), language: async () => "Tahitian", fetch: f.fetcher });
    expect((await changed.list(projectId)).documents["source-one"]).toMatchObject({ status: "failed", error: "missing" });
    await expect(changed.retrieval(projectId, [document()])).rejects.toMatchObject({ code: "missing" });
    expect(f.store.states.get(projectId)!.documents["source-one"].fileId).toBeNull();
  });
});
