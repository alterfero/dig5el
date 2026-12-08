import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inferenceRoute } from "../../server/inference/routes";
import { inferenceStore, MemoryInferenceStore } from "../../server/inference/store";
import { contributionStore } from "../../server/contribute/store";
import { questionnaireTemplates } from "../../server/contribute/templates";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../server/auth/auth-runtime";
import { newSource, startQuestionnaire, type Source } from "../../lib/contribute/model";
import type { InferenceResult, InferenceView } from "../../lib/inference/model";
import { InferenceWorkerError, type Compute } from "../../server/inference/runner";

const projectId = "00000000-0000-4000-8000-000000000101";
const otherProjectId = "00000000-0000-4000-8000-000000000102";
const ids = { owner: "00000000-0000-4000-8000-000000000201", writer: "00000000-0000-4000-8000-000000000202", reader: "00000000-0000-4000-8000-000000000203", admin: "00000000-0000-4000-8000-000000000204" };
type Session = { cookieValue: string; csrfToken: string };
let sessions: Record<keyof typeof ids, Session>;
let source: Source;
let scheduled: (() => Promise<void>)[];
let compute: Compute;
const keys = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "AUTH_SESSION_TTL_SECONDS"];
const originalEnvironment = new Map<string, string | undefined>();
export const sampleResult: InferenceResult = {
  parameters: [{ id: "wals:82", name: "Order of Subject and Verb", origin: "Observed", knownFrom: null, winner: "390", confidence: 95, entropy: .05, locked: true,
    values: [{ id: "390", name: "SV", probability: .99 }, { id: "391", name: "VS", probability: .005 }, { id: "392", name: "No dominant order", probability: .005 }], history: [{ "390": .99, "391": .005, "392": .005 }] }],
  observations: [], sentences: [], discovery: { observed: 1, knownWals: 0, knownGrambank: 0, corrected: 0, strongValues: 1, candidates: 1, parameters: 1 },
};
function req(method: string, session?: Session, data?: unknown, csrf = true, origin = "http://localhost:3000") {
  return new Request(`http://localhost:3000/api/generate/projects/${projectId}/inference`, {
    method, headers: { origin, "content-type": "application/json", ...(session ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(csrf && session ? { "x-dig4el-csrf": session.csrfToken } : {}) }, body: data === undefined ? undefined : JSON.stringify(data),
  });
}
function route(request: Request, id = projectId) { return inferenceRoute(request, id, (work) => scheduled.push(work), compute); }
async function read(): Promise<InferenceView> { return (await (await route(req("GET", sessions.owner))).json()).data; }
async function action(name: string, version: number, corrections = {}) { return route(req("POST", sessions.owner, { action: name, version, corrections })); }
async function run() { expect((await action("start", (await read()).version)).status).toBe(202); await scheduled.shift()!(); return read(); }

beforeEach(async () => {
  await resetLocalAuthRuntimeForTests();
  keys.forEach((key) => originalEnvironment.set(key, process.env[key]));
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64) });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS;
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  sessions = {} as typeof sessions; scheduled = [];
  compute = vi.fn(async (_input, progress) => { await progress({ stage: "observations" }); await progress({ stage: "complete" }); return structuredClone(sampleResult); });
  for (const [name, id] of Object.entries(ids)) {
    await store.createUser({ activatedAt: now, email: `${name}@example.test`, id, now, passwordHash: "unused-test-hash", status: "active" });
    sessions[name as keyof typeof ids] = await runtime.sessions.issue(id);
  }
  for (const name of ["owner", "admin"]) await store.bootstrapSystemAdministrator({ now, requestId: `bootstrap-${name}`, targetEmail: `${name}@example.test` });
  for (const id of [projectId, otherProjectId]) await store.createLanguageProject({ actorUserId: ids.owner, id, languageKey: id === projectId ? "catalog:Tahitian" : "catalog:French", name: id === projectId ? "Tahitian" : "Other", now, requestId: `create-${id}` });
  for (const role of ["writer", "reader"] as const) await store.grantProjectMembership({ actorUserId: ids.owner, caretaker: false, projectId, role, targetEmail: `${role}@example.test`, now, requestId: `role-${role}` });
  source = startQuestionnaire(questionnaireTemplates[0], "Tahitian");
  await contributionStore(runtime).put(projectId, source, 0, ids.owner);
});
afterEach(async () => {
  await resetLocalAuthRuntimeForTests();
  for (const [key, value] of originalEnvironment) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  originalEnvironment.clear();
});

describe("caretaker inference workflow", () => {
  it("enforces authentication, caretaker rights, project isolation, origin and CSRF on every mutation", async () => {
    expect((await route(req("GET"))).status).toBe(401);
    expect((await route(req("GET", sessions.writer), otherProjectId)).status).toBe(403);
    expect((await route(req("GET", sessions.reader))).status).toBe(200);
    for (const name of ["start", "correct", "accept"]) {
      for (const session of [sessions.writer, sessions.reader, sessions.admin]) expect((await route(req("POST", session, { action: name, version: 0 }))).status).toBe(403);
      expect((await route(req("POST", sessions.owner, { action: name, version: 0 }, false))).status).toBe(403);
      expect((await route(req("POST", sessions.owner, { action: name, version: 0 }, true, "https://attacker.invalid"))).status).toBe(403);
    }
    expect(scheduled).toHaveLength(0);
  });
  it("persists real progress, rejects concurrent starts, and requires separate acceptance", async () => {
    expect((await action("start", 0)).status).toBe(202);
    expect((await action("start", 0)).status).toBe(409);
    expect(scheduled).toHaveLength(1);
    expect(await read()).toMatchObject({ upToDate: false, dcqCount: 1, run: { status: "running", acceptedAt: null } });
    await scheduled.shift()!();
    const review = await read();
    expect(review).toMatchObject({ upToDate: true, run: { status: "review", acceptedAt: null } });
    expect(review.run!.progress.map((event) => event.stage)).toEqual(["queued", "observations", "complete"]);
    expect((await action("accept", review.version)).status).toBe(200);
    expect(await read()).toMatchObject({ run: { status: "accepted", acceptedBy: ids.owner, acceptedResult: { grammar_priors: [{ Parameter: "Order of Subject and Verb", Winner: "SV" }] } } });
  });
  it("retains corrections as known evidence for recomputation and revokes previous acceptance", async () => {
    const review = await run();
    await action("accept", review.version);
    const accepted = await read();
    expect((await action("correct", accepted.version, { "Order of Subject and Verb": "391" })).status).toBe(200);
    const edited = await read();
    expect(edited).toMatchObject({ upToDate: false, dataCurrent: true, corrections: { "Order of Subject and Verb": "391" }, run: { status: "review", acceptedAt: null, acceptedResult: null } });
    expect((await action("correct", accepted.version, { "Order of Subject and Verb": "390" })).status).toBe(409);
    await action("start", edited.version);
    await scheduled.shift()!();
    expect(compute).toHaveBeenLastCalledWith(expect.objectContaining({ corrections: { "Order of Subject and Verb": "391" } }), expect.any(Function));
    expect(await read()).toMatchObject({ upToDate: true, run: { status: "review" } });
    expect((inferenceStore(getLocalAuthRuntime()) as MemoryInferenceStore).audit.map((entry) => entry.action)).toEqual(["start", "complete", "accept", "correct", "start", "complete"]);
  });
  it("allows approval of an edited table while accurately flagging unpropagated evidence", async () => {
    const review = await run();
    await action("correct", review.version, { "Order of Subject and Verb": "391" });
    expect((await action("accept", (await read()).version)).status).toBe(200);
    expect(await read()).toMatchObject({ upToDate: false, run: { status: "accepted", acceptedResult: { grammar_priors: [{ Origin: "Known", Winner: "VS", Confidence: 100 }] } } });
  });
  it("invalidates runs on DCQ/settings changes, including during computation, but excludes other sources", async () => {
    await action("start", 0);
    const sources = contributionStore(getLocalAuthRuntime());
    source.rows[0].translation = "changed";
    await sources.put(projectId, source, 1, ids.owner);
    await scheduled.shift()!();
    expect(await read()).toMatchObject({ dataCurrent: false, upToDate: false });
    expect((await action("accept", (await read()).version)).status).toBe(409);
    await run();
    await sources.put(projectId, newSource("pairs", "Tahitian", "Not Bayesian evidence"), 0, ids.owner);
    expect((await read()).upToDate).toBe(true);
    await sources.putSettings(projectId, { splitOnWhitespace: true, separators: [","] }, 0, ids.owner);
    expect((await read()).upToDate).toBe(false);
  });
  it("validates correction domains and versions without trusting client confidence or authority", async () => {
    const review = await run();
    for (const corrections of [{ "Order of Subject and Verb": "GB030-1" }, { invented: "390" }, ["390"]]) expect((await action("correct", review.version, corrections)).status).toBe(400);
    expect((await action("start", -1)).status).toBe(400);
    expect((await action("invalid", review.version)).status).toBe(400);
    expect((await read()).version).toBe(review.version);
  });
  it("recovers interrupted and failed runs without losing corrections", async () => {
    const review = await run();
    await action("correct", review.version, { "Order of Subject and Verb": "391" });
    compute = async () => { throw new InferenceWorkerError("unavailable"); };
    const failed = await run();
    expect(failed).toMatchObject({ upToDate: false, corrections: { "Order of Subject and Verb": "391" }, run: { status: "failed", error: "unavailable" } });
    await action("start", failed.version);
    const store = inferenceStore(getLocalAuthRuntime());
    await store.transact(projectId, false, (state) => { state.run!.heartbeatAt = new Date(Date.now() - 100_000).toISOString(); return { state, value: undefined }; });
    expect(await read()).toMatchObject({ run: { status: "failed", error: "interrupted" } });
  });
});
