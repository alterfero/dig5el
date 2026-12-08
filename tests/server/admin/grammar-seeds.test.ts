import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryGrammarSeedStore, parseSeedChange } from "../../../server/admin/grammar-seeds";
import { GET, POST } from "../../../app/api/admin/grammar-seeds/route";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../../server/auth/auth-runtime";

const envKeys = ["DATABASE_URL", "DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "SESSION_ENCRYPTION_KEY", "PLAID_AUTH_MODE"];
let previous: Record<string, string | undefined>;
beforeEach(async () => {
  previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  await resetLocalAuthRuntimeForTests();
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", SESSION_ENCRYPTION_KEY: "f".repeat(64), PLAID_AUTH_MODE: "disabled" });
  delete process.env.DATABASE_URL;
});
afterEach(async () => { await resetLocalAuthRuntimeForTests(); for (const key of envKeys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });

describe("grammar seeds", () => {
  it("retains v1 defaults and handles rename, deletion, overwrite and stale edits without losing data", async () => {
    const store = new MemoryGrammarSeedStore();
    expect((await store.get()).seeds.Negation.guidance).toContain("negation");
    const save = parseSeedChange({ action: "save", topic: "A", guidance: "Guidance", overwrite: false, version: 0 });
    expect((await store.change(save, "actor"))?.version).toBe(1);
    expect(await store.change(save, "actor")).toBeNull();
    expect(await store.change({ ...save, version: 1 }, "actor")).toBeNull();
    expect((await store.change({ ...save, version: 1, overwrite: true }, "actor"))?.version).toBe(2);
    expect((await store.change(parseSeedChange({ action: "rename", topic: "A", nextTopic: "B", version: 2 }), "actor"))?.seeds.B.guidance).toBe("Guidance");
    expect(() => parseSeedChange({ action: "delete", topic: "B", version: 3, confirmation: "delete A" })).toThrow();
    expect((await store.change(parseSeedChange({ action: "delete", topic: "B", version: 3, confirmation: "delete B" }), "actor"))?.seeds.B).toBeUndefined();
    expect(store.audit).toHaveLength(4);
    for (const topic of ["", "__proto__", "constructor"]) expect(() => parseSeedChange({ ...save, topic })).toThrow();
    for (const action of [["save"], {}, null]) expect(() => parseSeedChange({ ...save, action })).toThrow();
  });

  it("protects all reads and mutations, accepts real action payloads, and rejects stale saves", async () => {
    const runtime = getLocalAuthRuntime();
    const adminId = "10000000-0000-4000-8000-000000000001";
    const readerId = "10000000-0000-4000-8000-000000000002";
    for (const [id, email] of [[adminId, "admin@example.test"], [readerId, "reader@example.test"]]) await runtime.persistence.store.createUser({ id, email, status: "active", passwordHash: "unused", now: new Date() });
    await runtime.persistence.store.bootstrapSystemAdministrator({ targetEmail: "admin@example.test", now: new Date(), requestId: "seeds-test" });
    const admin = await runtime.sessions.issue(adminId); const reader = await runtime.sessions.issue(readerId);
    const url = "http://localhost:3000/api/admin/grammar-seeds";
    const body = { action: "save", topic: "Test topic", guidance: "hello".repeat(3000), overwrite: false, version: 0 };
    function req(session = admin, csrf = true, origin = "http://localhost:3000", content: unknown = body) { return new Request(url, { method: "POST", headers: { origin, cookie: `dig4el_session=${session.cookieValue}`, "content-type": "application/json", ...(csrf ? { "x-dig4el-csrf": session.csrfToken } : {}) }, body: JSON.stringify(content) }); }
    expect((await GET(new Request(url))).status).toBe(401);
    expect((await GET(new Request(url, { headers: { cookie: `dig4el_session=${reader.cookieValue}` } }))).status).toBe(403);
    expect((await POST(req(reader))).status).toBe(403);
    expect((await POST(req(admin, false))).status).toBe(403);
    expect((await POST(req(admin, true, "https://elsewhere.test"))).status).toBe(403);
    expect((await POST(req(admin, true, undefined, { ...body, extra: true }))).status).toBe(400);
    expect((await POST(req(admin, true, undefined, { ...body, action: ["save"] }))).status).toBe(400);
    expect((await POST(req())).status).toBe(200);
    expect((await POST(req())).status).toBe(409);
    const response = await POST(req(admin, true, undefined, { action: "rename", topic: "Test topic", nextTopic: "Renamed", version: 1 }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect((await response.json()).data.seeds.Renamed.guidance).toBe(body.guidance);
  });
});
