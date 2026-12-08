import { describe, expect, it, vi } from "vitest";
import { VectorStoreAdmin } from "../../../server/admin/vector-stores";

function store(id: string, name = "Tahitian_documents", total = 0) {
  return { id, name, status: "completed", created_at: 1, usage_bytes: total * 10, file_counts: { total, completed: total, in_progress: 0, failed: 0, cancelled: 0 } };
}
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
function fixture() {
  const records = new Map([store("vs_one"), store("vs_two"), store("vs_three", "Other", 1)].map((item) => [item.id, item]));
  const files = new Map<string, unknown[]>();
  const failed = new Set<string>();
  const calls: { path: string; method: string }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname.replace("/v1", "");
    calls.push({ path, method: init?.method ?? "GET" });
    if (path === "/vector_stores") return response({ data: [...records.values()], has_more: false });
    const id = path.split("/")[2];
    if (path.endsWith("/files")) return response({ data: files.get(id) ?? [], has_more: false });
    if (init?.method === "DELETE") {
      if (failed.has(id)) return response({ error: "secret in upstream body" }, 503);
      records.delete(id); return response({ deleted: true, id });
    }
    return response(records.get(id), records.has(id) ? 200 : 404);
  });
  const audit = vi.fn(async () => undefined);
  const service = new VectorStoreAdmin({ apiKey: "server-secret", fetch: fetchMock as typeof fetch, audit });
  return { service, records, files, failed, calls, audit, fetchMock };
}
const input = (snapshot: string) => ({ scope: "name" as const, name: "Tahitian_documents", keepId: "vs_two", id: "", snapshot });

describe("OpenAI vector-store administration", () => {
  it("paginates list and files through the fixed endpoint without accepting unsafe identifiers", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ data: [store("vs_one")], has_more: true, last_id: "vs_one" })).mockResolvedValueOnce(response({ data: [store("vs_two")], has_more: false }));
    const service = new VectorStoreAdmin({ apiKey: "secret", projectId: "project", fetch: fetchMock });
    expect((await service.list()).stores).toHaveLength(2);
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.openai.com/v1/vector_stores?limit=100&order=asc&after=vs_one");
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer secret", "OpenAI-Project": "project" });
    await expect(service.files("../../files")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("deletes only reviewed name matches, keeps the exempt store and consumes the plan", async () => {
    const f = fixture(), listing = await f.service.list();
    const plan = await f.service.prepare(input(listing.snapshot), "admin");
    expect(plan.stores.map((item) => item.id)).toEqual(["vs_one"]);
    expect(plan.confirmation).toBe("DELETE 1 STORES NAMED Tahitian_documents");
    await expect(f.service.remove(plan.id, plan.confirmation, "other")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.service.remove(plan.id, "DELETE", "admin")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(await f.service.remove(plan.id, plan.confirmation, "admin")).toEqual({ deleted: ["vs_one"], failed: [] });
    expect([...f.records.keys()]).toEqual(["vs_two", "vs_three"]);
    await expect(f.service.remove(plan.id, plan.confirmation, "admin")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: "started", actorId: "admin", storeIds: ["vs_one"] }));
  });

  it("rejects stale loaded snapshots and changes after preview without deleting anything", async () => {
    const f = fixture(), listing = await f.service.list();
    f.records.set("vs_new", store("vs_new"));
    await expect(f.service.prepare(input(listing.snapshot), "admin")).rejects.toMatchObject({ code: "CONFLICT" });
    const fresh = await f.service.list();
    const plan = await f.service.prepare(input(fresh.snapshot), "admin");
    f.records.set("vs_one", store("vs_one", "Changed"));
    await expect(f.service.remove(plan.id, plan.confirmation, "admin")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("checks actual files when selecting empty stores and checks again immediately before deletion", async () => {
    const f = fixture(), listing = await f.service.list();
    f.files.set("vs_one", [{ id: "file_one", status: "completed", created_at: 1, usage_bytes: 0 }]);
    const plan = await f.service.prepare({ ...input(listing.snapshot), scope: "empty", keepId: "" }, "admin");
    expect(plan.stores.map((item) => item.id)).toEqual(["vs_two"]);
    f.files.set("vs_two", [{ id: "file_two", status: "in_progress", created_at: 1, usage_bytes: 0 }]);
    await expect(f.service.remove(plan.id, plan.confirmation, "admin")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("reports partial failures without including upstream secrets or deleting newly added stores", async () => {
    const f = fixture(), listing = await f.service.list();
    const plan = await f.service.prepare({ ...input(listing.snapshot), scope: "all", keepId: "" }, "admin");
    f.records.set("vs_new", store("vs_new")); f.failed.add("vs_two");
    expect(await f.service.remove(plan.id, plan.confirmation, "admin")).toEqual({ deleted: ["vs_one", "vs_three"], failed: ["vs_two"] });
    expect([...f.records.keys()]).toEqual(["vs_two", "vs_new"]);
  });

  it("expires previews and refuses remote requests when no key is configured", async () => {
    const f = fixture(); let now = 0;
    const service = new VectorStoreAdmin({ apiKey: "secret", fetch: f.fetchMock as typeof fetch, now: () => now });
    const plan = await service.prepare({ ...input(""), scope: "id", id: "vs_one" }, "admin");
    now = 600_001;
    await expect(service.remove(plan.id, plan.confirmation, "admin")).rejects.toMatchObject({ code: "CONFLICT" });
    const unconfigured = new VectorStoreAdmin({ apiKey: "", fetch: f.fetchMock as typeof fetch });
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.list()).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(f.calls.some((call) => call.method === "DELETE")).toBe(false);
  });
});
