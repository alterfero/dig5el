import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentIndexRoute } from "../../server/contribute/document-index-routes";
import { sourceRoute } from "../../server/contribute/routes";
import { indexService } from "../../server/contribute/document-index";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../server/auth/auth-runtime";
import { newSource, type Source } from "../../lib/contribute/model";
import { grammarRoute } from "../../server/grammar/routes";
import { grammarStore } from "../../server/grammar/store";
import * as grammarEngine from "../../server/grammar/engine";

const projectId = "00000000-0000-4000-8000-000000000101";
const otherProjectId = "00000000-0000-4000-8000-000000000102";
const ids = { owner: "00000000-0000-4000-8000-000000000201", writer: "00000000-0000-4000-8000-000000000202", reader: "00000000-0000-4000-8000-000000000203", outsider: "00000000-0000-4000-8000-000000000204" };
type Session = { cookieValue: string; csrfToken: string };
let sessions: Record<keyof typeof ids, Session>;
let source: Source;
function request(method: string, session?: Session, body?: unknown, csrf = true) {
  return new Request(`http://localhost:3000/api/contribute/projects/${projectId}/documents/indexing`, { method,
    headers: { origin: "http://localhost:3000", "content-type": "application/json", ...(session ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(csrf && session ? { "x-dig4el-csrf": session.csrfToken } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
beforeEach(async () => {
  await resetLocalAuthRuntimeForTests();
  const values = { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64), DATABASE_URL: undefined, AUTH_SESSION_TTL_SECONDS: undefined, OPENAI_API_KEY: "test-key", OPEN_AI_KEY: undefined };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  sessions = {} as typeof sessions;
  for (const [name, id] of Object.entries(ids)) {
    await store.createUser({ activatedAt: now, email: `${name}@example.test`, id, now, passwordHash: "unused-test-hash", status: "active" });
    sessions[name as keyof typeof ids] = await runtime.sessions.issue(id);
  }
  await store.bootstrapSystemAdministrator({ now, requestId: "test-bootstrap", targetEmail: "owner@example.test" });
  await store.createLanguageProject({ actorUserId: ids.owner, id: projectId, languageKey: "catalog:Tahitian", name: "Tahitian", now, requestId: "test-create" });
  await store.createLanguageProject({ actorUserId: ids.owner, id: otherProjectId, languageKey: "catalog:Nafsan", name: "Nafsan", now, requestId: "test-create-other" });
  for (const role of ["writer", "reader"] as const) await store.grantProjectMembership({ actorUserId: ids.owner, caretaker: false, projectId, role, targetEmail: `${role}@example.test`, now, requestId: `test-${role}` });
  source = { ...newSource("documents", "Tahitian", "Reference grammar"), attachment: { name: "reference.txt", mediaType: "text/plain", base64: Buffer.from("A reference grammar").toString("base64") } };
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await resetLocalAuthRuntimeForTests(); });

describe("document indexing routes", () => {
  it.each([true, false])("requires a verified persistent index before grammar generation (ready: %s)", async (ready) => {
    await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    const runtime = getLocalAuthRuntime();
    const index = { vectorStoreId: "vs_test", files: [{ sourceId: source.id, fileId: "file-test", filename: "reference.txt" }] };
    const retrieval = vi.spyOn(indexService(runtime), "retrieval");
    if (ready) retrieval.mockResolvedValue(index); else retrieval.mockRejectedValue(new Error("Not ready"));
    const compute = vi.spyOn(grammarEngine, "computeGrammar").mockResolvedValue({ output: { title: "Lesson", introduction: "Introduction", sections: [], sources: {}, date: new Date().toISOString(), version: "test" }, trace: {} });
    const work: (() => Promise<void>)[] = [];
    const options = { format: "lesson", readerLanguage: "English", audience: "Adults", topic: "Negation", polish: false, sources: { parameters: false, cqs: false, pseudoGloss: false, documents: true, pairs: false } };
    const response = await grammarRoute(request("POST", sessions.writer, { action: "start", options }), projectId, (task) => work.push(task));
    expect(response.status).toBe(202);
    await work[0]();
    expect(retrieval).toHaveBeenCalledWith(projectId, [expect.objectContaining({ source })]);
    if (ready) expect(compute).toHaveBeenCalledWith(expect.objectContaining({ documentIndex: index }), expect.any(Function));
    else expect(compute).not.toHaveBeenCalled();
    const run = await grammarStore(runtime).transact(projectId, "none", (state) => ({ value: state.runs[0] }));
    expect(run.status).toBe(ready ? "complete" : "failed");
    expect(run.error).toBe(ready ? null : "documents");
  });
  it("queues indexing after saving, without waiting on the provider, and keeps status out of editable source payloads", async () => {
    const schedule = vi.fn();
    const saved = await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id, schedule);
    expect(saved.status).toBe(201);
    expect(schedule).toHaveBeenCalledOnce();
    const state = await documentIndexRoute(request("GET", sessions.reader), projectId);
    expect(state.status).toBe(200);
    expect((await state.json()).data).toMatchObject({ configured: true, documents: { [source.id]: { status: "queued", error: null } } });
    const read = await sourceRoute(request("GET", sessions.reader), projectId, source.id);
    expect((await read.json()).data.source).toEqual(source);
    const repeated = await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id, schedule);
    expect(repeated.status).toBe(200);
  });
  it("keeps originals saved when indexing is not configured and permits a later start", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const schedule = vi.fn();
    expect((await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id, schedule)).status).toBe(201);
    expect(schedule).not.toHaveBeenCalled();
    const state = await documentIndexRoute(request("GET", sessions.reader), projectId);
    expect((await state.json()).data.documents[source.id]).toMatchObject({ status: "unavailable" });
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const retry = await documentIndexRoute(request("POST", sessions.writer), projectId, source.id, schedule);
    expect(retry.status).toBe(202);
    expect(schedule).toHaveBeenCalledOnce();
  });
  it("authorizes reads, scopes retries to the project, and requires writer permission plus CSRF", async () => {
    await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    expect((await documentIndexRoute(request("GET"), projectId)).status).toBe(401);
    expect((await documentIndexRoute(request("GET", sessions.outsider), projectId)).status).toBe(403);
    expect((await documentIndexRoute(request("GET", sessions.reader), projectId)).status).toBe(200);
    expect((await documentIndexRoute(request("POST", sessions.reader), projectId, source.id)).status).toBe(403);
    expect((await documentIndexRoute(request("POST", sessions.writer, {}, false), projectId, source.id)).status).toBe(403);
    const foreign = request("POST", sessions.writer); foreign.headers.set("origin", "https://other.test");
    expect((await documentIndexRoute(foreign, projectId, source.id)).status).toBe(403);
    expect((await documentIndexRoute(request("POST", sessions.owner), otherProjectId, source.id)).status).toBe(404);
    expect((await documentIndexRoute(request("POST", sessions.writer), projectId, "invalid")).status).toBe(400);
    expect((await documentIndexRoute(request("POST", sessions.writer), projectId)).status).toBe(400);
  });
  it("does not schedule cleanup on a deletion conflict", async () => {
    await sourceRoute(request("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    const schedule = vi.fn();
    expect((await sourceRoute(request("DELETE", sessions.owner, { version: 2 }), projectId, source.id, schedule)).status).toBe(409);
    expect(schedule).not.toHaveBeenCalled();
    const cleanup = vi.spyOn(indexService(getLocalAuthRuntime()), "remove").mockResolvedValue(undefined);
    expect((await sourceRoute(request("DELETE", sessions.owner, { version: 1 }), projectId, source.id, schedule)).status).toBe(200);
    await schedule.mock.calls[0][0]();
    expect(cleanup).toHaveBeenCalledWith(projectId, source.id);
  });
});
