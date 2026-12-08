import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT, DELETE } from "../../../app/api/admin/storage/route";
import { MemoryAdminFileStore } from "../../../server/admin/storage-store";
import { maximumStorageArchiveBytes, readStorageArchive, storageIndex, StorageConflictError, validateStoragePath } from "../../../server/admin/storage-service";
import { storageZip } from "../../../server/admin/storage-zip";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../../server/auth/auth-runtime";
import { contributionStore } from "../../../server/contribute/store";
import { newSource } from "../../../lib/contribute/model";

const environment = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL"] as const;
const original = new Map<string, string | undefined>();
type Session = { cookieValue: string; csrfToken: string };
async function session(id: string, admin = false): Promise<Session> {
  const runtime = getLocalAuthRuntime(); const now = new Date();
  await runtime.persistence.store.createUser({ id, email: `${id}@example.test`, passwordHash: "unused", activatedAt: now, now, status: "active" });
  if (admin) await runtime.persistence.store.bootstrapSystemAdministrator({ targetEmail: `${id}@example.test`, now, requestId: "storage-test" });
  return runtime.sessions.issue(id);
}
function request(method: string, issued?: Session, body?: unknown, query = "", csrf = true) {
  const headers = new Headers({ origin: "http://localhost:3000" });
  if (issued) { headers.set("cookie", `dig4el_session=${issued.cookieValue}`); if (csrf) headers.set("x-dig4el-csrf", issued.csrfToken); }
  if (body) headers.set("content-type", "application/json");
  return new Request(`http://localhost:3000/api/admin/storage${query}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
beforeEach(async () => {
  await resetLocalAuthRuntimeForTests(); for (const key of environment) original.set(key, process.env[key]);
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64) }); delete process.env.DATABASE_URL;
});
afterEach(async () => { await resetLocalAuthRuntimeForTests(); for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } original.clear(); vi.restoreAllMocks(); });

describe("administrator storage", () => {
  it("requires administrator sessions, same-origin CSRF and managed file paths", async () => {
    const admin = await session("00000000-0000-4000-8000-000000000501", true); const reader = await session("00000000-0000-4000-8000-000000000502");
    const file = { path: "files/example.json", base64: Buffer.from("{}").toString("base64"), version: 0, overwrite: false, json: true };
    expect((await GET(request("GET"))).status).toBe(401);
    expect((await GET(request("GET", reader))).status).toBe(403);
    expect((await PUT(request("PUT", reader, file))).status).toBe(403);
    expect((await PUT(request("PUT", admin, file, "", false))).status).toBe(403);
    for (const path of ["../.env.local", "files/../.env.local", "/files/file", "files//file", "languages/example.json", "files/evil\\name"]) {
      expect((await PUT(request("PUT", admin, { ...file, path }))).status).toBe(400);
    }
    expect(() => validateStoragePath("files\0/foo")).toThrow();
    expect((await PUT(request("PUT", admin, file))).status).toBe(200);
    expect((await PUT(request("PUT", admin, file))).status).toBe(409);
    expect((await PUT(request("PUT", admin, { ...file, version: 1, overwrite: true, base64: Buffer.from("bad JSON").toString("base64") }))).status).toBe(400);
    expect((await PUT(request("PUT", admin, { ...file, version: 1, overwrite: true }))).status).toBe(200);
    const listing = await GET(request("GET", admin, undefined, "?path=files"));
    expect(listing.headers.get("cache-control")).toContain("no-store");
    expect((await listing.json()).data.files).toMatchObject([{ name: "example.json", version: 2, writable: true }]);
    expect((await DELETE(request("DELETE", admin, { files: [{ path: file.path, version: 2 }], folder: null, confirmation: "wrong" }))).status).toBe(400);
    expect((await DELETE(request("DELETE", admin, { files: [{ path: file.path, version: 1 }], folder: null, confirmation: "DELETE example.json" }))).status).toBe(409);
    expect((await DELETE(request("DELETE", admin, { files: [{ path: file.path, version: 2 }], folder: null, confirmation: "DELETE example.json" }))).status).toBe(200);
  });
  it("exports real saved sources and originals without authentication secrets", async () => {
    const actorId = "00000000-0000-4000-8000-000000000503"; const admin = await session(actorId, true); const runtime = getLocalAuthRuntime();
    const project = await runtime.persistence.store.createLanguageProject({ id: "00000000-0000-4000-8000-000000000504", actorUserId: actorId, name: "Test language", languageKey: "test", now: new Date(), requestId: "storage" });
    const source = { ...newSource("pairs", project.name, "Saved examples"), attachment: { name: "original.txt", mediaType: "text/plain", base64: Buffer.from("original evidence").toString("base64") } };
    await contributionStore(runtime).put(project.id, source, 0, actorId);
    const read = vi.spyOn(contributionStore(runtime), "get");
    expect((await GET(request("GET", admin))).status).toBe(200);
    expect((await GET(request("GET", admin, undefined, "?path=languages"))).status).toBe(200);
    expect((await GET(request("GET", admin, undefined, `?path=${encodeURIComponent(`languages/Test language (${project.id})/sources`)}`))).status).toBe(200);
    expect(read).not.toHaveBeenCalled();
    const path = `languages/Test language (${project.id})/sources/${source.id}.json`;
    const response = await GET(request("GET", admin, undefined, `?action=download&path=${encodeURIComponent(path)}`));
    expect(response.status).toBe(200); expect(await response.json()).toEqual(source);
    expect(read).toHaveBeenCalledExactlyOnceWith(project.id, source.id);
    const originalResponse = await GET(request("GET", admin, undefined, `?action=download&path=${encodeURIComponent(`languages/Test language (${project.id})/originals/${source.id}_original.txt`)}`));
    expect(await originalResponse.text()).toBe("original evidence");
    const backup = await GET(request("GET", admin, undefined, "?action=backup")); const bytes = Buffer.from(await backup.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50); expect(bytes.toString()).toContain("Saved examples"); expect(bytes.toString()).toContain("grammar-seeds.json");
    expect(bytes.toString()).not.toContain("passwordHash"); expect(bytes.toString()).not.toContain(admin.cookieValue);
    const index = await storageIndex(runtime, actorId, path, "file");
    expect(index.files).toHaveLength(1);
    await contributionStore(runtime).put(project.id, { ...source, title: "Changed" }, 1, actorId);
    await expect(index.files[0].read()).rejects.toBeInstanceOf(StorageConflictError);
  });
  it("bulk deletion is atomic, rejects stale scans and preserves nested files", async () => {
    const store = new MemoryAdminFileStore();
    await store.put("files/first.json", Buffer.from("{}"), 0, "admin");
    await store.put("files/nested/keep.json", Buffer.from("{}"), 0, "admin");
    const snapshot = [{ path: "files/first.json", version: 1 }];
    await store.put("files/second.json", Buffer.from("{}"), 0, "admin");
    expect(await store.remove(snapshot, "admin", "files")).toBe(false); expect((await store.list())).toHaveLength(3);
    expect(await store.remove([...snapshot, { path: "files/second.json", version: 1 }], "admin", "files")).toBe(true);
    expect((await store.list()).map((f) => f.path)).toEqual(["files/nested/keep.json"]);
    await store.put("files/first.json", Buffer.from("new"), 0, "admin");
    expect(await store.put("files/first.json", Buffer.from("stale"), 1, "admin")).toBe(false);
  });
  it("writes standard ZIP CRCs and UTF-8 file names", () => {
    const zip = storageZip([{ path: "évidence.txt", content: Buffer.from("123456789") }]);
    expect(zip.readUInt16LE(6)).toBe(0x800); expect(zip.readUInt32LE(14)).toBe(0xcbf43926);
    expect(zip.subarray(30, 30 + zip.readUInt16LE(26)).toString()).toBe("évidence.txt");
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(() => storageZip(Array.from({ length: 10_001 }, () => ({ path: "x", content: Buffer.alloc(0) })))).toThrow();
  });
  it("rejects an oversized backup from metadata before materializing files", async () => {
    const read = vi.fn(async () => Buffer.from("never read"));
    const file = { path: "files/large", name: "large", size: maximumStorageArchiveBytes, version: 1, writable: true, updatedAt: null, read };
    await expect(readStorageArchive([file], false)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
});
