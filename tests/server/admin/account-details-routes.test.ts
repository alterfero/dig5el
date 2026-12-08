import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST, GET } from "../../../app/api/admin/users/route";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../../server/auth/auth-runtime";

const keys = ["DATABASE_URL", "DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "SESSION_ENCRYPTION_KEY", "PLAID_AUTH_MODE", "AUTH_SESSION_TTL_SECONDS"];
let previous: Record<string, string | undefined>;
const ownerId = "30000000-0000-4000-8000-000000000001", projectId = "30000000-0000-4000-8000-000000000002";
let session: { cookieValue: string; csrfToken: string };
function request(body?: unknown) {
  return new Request("http://localhost:3000/api/admin/users", { method: body === undefined ? "GET" : "POST", headers: {
    origin: "http://localhost:3000", cookie: `dig4el_session=${session.cookieValue}`, "content-type": "application/json", "x-dig4el-csrf": session.csrfToken,
  }, body: body === undefined ? undefined : JSON.stringify(body) });
}
beforeEach(async () => {
  previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  await resetLocalAuthRuntimeForTests();
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", SESSION_ENCRYPTION_KEY: "f".repeat(64), PLAID_AUTH_MODE: "disabled" });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS;
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  await store.createUser({ id: ownerId, email: "owner@example.test", status: "active", passwordHash: "unused", now });
  await store.bootstrapSystemAdministrator({ targetEmail: "owner@example.test", now, requestId: "bootstrap" });
  await store.createLanguageProject({ id: projectId, name: "Tahitian", languageKey: "catalog:Tahitian", actorUserId: ownerId, now, requestId: "project" });
  session = await runtime.sessions.issue(ownerId);
});
afterEach(async () => { await resetLocalAuthRuntimeForTests(); for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });

describe("account profile and caretaker creation route", () => {
  it("accepts display names and initial caretaker assignments and exposes them in the admin roster", async () => {
    const response = await POST(request({ email: "new@example.test", displayName: "  Teva  ", caretakerProjectIds: [projectId] }));
    expect(response.status).toBe(201);
    const created = (await response.json()).data;
    expect(created.user).toMatchObject({ email: "new@example.test", displayName: "Teva", status: "pending_activation" });
    expect(created.setupToken.token).toHaveLength(43);
    expect((await (await GET(request())).json()).data.users).toContainEqual(expect.objectContaining({ id: created.user.id, displayName: "Teva", failedLoginAttempts: 0, caretakerProjectIds: [projectId] }));
    expect(await getLocalAuthRuntime().persistence.store.findProjectMembership(projectId, created.user.id)).toMatchObject({ caretaker: true, role: "writer" });
    // Legacy callers may still create an account with only its email.
    expect((await POST(request({ email: "legacy@example.test" }))).status).toBe(201);
  });

  it("rejects malformed profile and caretaker input without leaving pending accounts", async () => {
    for (const data of [
      { displayName: " " }, { displayName: 9 }, { displayName: "x".repeat(161) }, { displayName: "bad\nname" },
      { caretakerProjectIds: "all" }, { caretakerProjectIds: [projectId, projectId] }, { caretakerProjectIds: [null] },
    ]) {
      expect((await POST(request({ email: "invalid@example.test", ...data }))).status).toBe(400);
      expect(await getLocalAuthRuntime().persistence.store.findUserByEmail("invalid@example.test")).toBeNull();
    }
    expect((await POST(request({ email: "missing@example.test", displayName: "Name", caretakerProjectIds: [projectId, crypto.randomUUID()] }))).status).toBe(404);
    expect(await getLocalAuthRuntime().persistence.store.findUserByEmail("missing@example.test")).toBeNull();
    expect((await getLocalAuthRuntime().persistence.store.listAdministrativeUsers())).toHaveLength(1);
  });
});
