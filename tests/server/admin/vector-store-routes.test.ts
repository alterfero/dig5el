import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST, DELETE } from "../../../app/api/admin/vector-stores/route";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../../server/auth/auth-runtime";
import { vectorStoreAdmin } from "../../../server/admin/vector-stores";
const keys = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "AUTH_SESSION_TTL_SECONDS", "OPEN_AI_KEY", "OPENAI_API_KEY"];
const original = new Map<string, string | undefined>();
beforeEach(async () => {
  await resetLocalAuthRuntimeForTests();
  for (const key of keys) original.set(key, process.env[key]);
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64), OPENAI_API_KEY: "" });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS; delete process.env.OPEN_AI_KEY;
});
afterEach(async () => {
  await resetLocalAuthRuntimeForTests(); vi.unstubAllGlobals();
  for (const key of keys) { const value = original.get(key); if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  original.clear();
});
it.each([
  { legacy: " legacy-vector-test-key ", standard: " standard-vector-test-key ", expected: "standard-vector-test-key" },
  { legacy: " legacy-vector-test-key ", standard: " \t ", expected: "legacy-vector-test-key" },
  { legacy: "legacy-vector-test-key", standard: undefined, expected: "legacy-vector-test-key" },
])("shares standard-key precedence and the legacy fallback with grammar generation", async ({ legacy, standard, expected }) => {
  process.env.OPEN_AI_KEY = legacy;
  if (standard === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = standard;
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [], has_more: false })));
  vi.stubGlobal("fetch", fetchMock);
  const service = vectorStoreAdmin(getLocalAuthRuntime());
  expect(service.configured).toBe(true);
  expect((await service.list()).stores).toEqual([]);
  expect(fetchMock).toHaveBeenCalledWith("https://api.openai.com/v1/vector_stores?limit=100&order=asc", expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${expected}` }) }));
});
it("protects every vector-store action with admin authority and mutations with origin/CSRF before any upstream call", async () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  const runtime = getLocalAuthRuntime(), now = new Date();
  const userId = "00000000-0000-4000-8000-000000000501";
  await runtime.persistence.store.createUser({ id: userId, email: "vectors@example.test", status: "active", passwordHash: "unused", now, activatedAt: now });
  const session = await runtime.sessions.issue(userId);
  const req = (method = "GET", auth = true, csrf = true, origin = "http://localhost:3000") => new Request("http://localhost:3000/api/admin/vector-stores", { method, headers: { ...(auth ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(csrf ? { "x-dig4el-csrf": session.csrfToken } : {}), origin, "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(method === "POST" ? { scope: "all", id: "", name: "", keepId: "", snapshot: "" } : { planId: "none", confirmation: "DELETE ALL VECTOR STORES" }) }) });
  expect((await GET(req("GET", false))).status).toBe(401);
  expect((await GET(req())).status).toBe(403);
  expect((await POST(req("POST"))).status).toBe(403);
  expect((await DELETE(req("DELETE"))).status).toBe(403);
  await runtime.persistence.store.bootstrapSystemAdministrator({ now, requestId: "vectors-test", targetEmail: "vectors@example.test" });
  expect((await POST(req("POST", true, false))).status).toBe(403);
  expect((await DELETE(req("DELETE", true, true, "https://other.test"))).status).toBe(403);
  const status = await GET(req());
  expect(status.status).toBe(200); expect(status.headers.get("cache-control")).toContain("no-store");
  expect((await status.json()).data).toEqual({ configured: false });
  expect(fetchMock).not.toHaveBeenCalled();
});
