import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { after } from "next/server";
import { indexService } from "../../../server/contribute/document-index";
import { GET, POST } from "../../../app/api/admin/maintenance/route";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../../server/auth/auth-runtime";
import { contributionStore, MemoryContributionStore } from "../../../server/contribute/store";
import { inferenceStore, MemoryInferenceStore } from "../../../server/inference/store";
import { grammarStore, MemoryGrammarStore } from "../../../server/grammar/store";
import { maintenanceStore, MemoryMaintenanceStore } from "../../../server/admin/maintenance-store";
import { emptySentence, newSource } from "../../../lib/contribute/model";
import { emptyInferenceState, type InferenceRun } from "../../../lib/inference/model";
import type { GrammarRun } from "../../../lib/grammar/model";
import { maintenanceConfirmation, type MaintenanceAction, type MaintenanceProject } from "../../../lib/admin-maintenance";

vi.mock("next/server", () => ({ after: vi.fn() }));

const owner = "00000000-0000-4000-8000-000000000111", reader = "00000000-0000-4000-8000-000000000112";
const first = "00000000-0000-4000-8000-000000000211", second = "00000000-0000-4000-8000-000000000212";
type Session = { cookieValue: string; csrfToken: string };
let administrator: Session, ordinary: Session;
const keys = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "AUTH_SESSION_TTL_SECONDS"];
const original = new Map<string, string | undefined>();
function req(method: string, session?: Session, body?: unknown, csrf = true, origin = "http://localhost:3000") {
  return new Request("http://localhost:3000/api/admin/maintenance", { method,
    headers: { origin, "content-type": "application/json", ...(session ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(session && csrf ? { "x-dig4el-csrf": session.csrfToken } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function list(): Promise<MaintenanceProject[]> { return (await (await GET(req("GET", administrator))).json()).data.projects; }
function body(action: MaintenanceAction, projects: MaintenanceProject[]) { return { action, targets: projects.map(({ id, snapshot }) => ({ id, snapshot })), confirmation: maintenanceConfirmation(action, projects) }; }
async function save(kind: "pairs" | "documents" | "questionnaires", projectId = first) {
  const source = { ...newSource(kind, "Tahitian", kind), rows: kind === "documents" ? [] : [emptySentence()] };
  await contributionStore(getLocalAuthRuntime()).put(projectId, source, 0, owner);
  return source;
}
function generation(status: GrammarRun["status"] = "complete"): GrammarRun {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), requestedBy: owner, status, startedAt: now, heartbeatAt: now, completedAt: status === "running" ? null : now, sharedAt: null, progress: [], trace: {}, error: status === "failed" ? "failed" : null,
    options: { format: "lesson", readerLanguage: "English", audience: "Adults", topic: "Negation", polish: false, sources: { parameters: true, cqs: false, pseudoGloss: false, documents: false, pairs: false } },
    output: status === "complete" ? { title: "Negation", introduction: "Introduction", sections: [], conclusion: "Conclusion", translation_drills: [], sources: {}, date: now, version: "test" } : null };
}

beforeEach(async () => {
  vi.clearAllMocks();
  await resetLocalAuthRuntimeForTests();
  keys.forEach((key) => original.set(key, process.env[key]));
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64) });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS;
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  for (const [id, email] of [[owner, "owner@example.test"], [reader, "reader@example.test"]]) await store.createUser({ id, email, status: "active", passwordHash: "unused-test-hash", now, activatedAt: now });
  await store.bootstrapSystemAdministrator({ now, requestId: "bootstrap", targetEmail: "owner@example.test" });
  for (const [id, name] of [[first, "Tahitian"], [second, "Other"]]) await store.createLanguageProject({ actorUserId: owner, id, languageKey: `catalog:${name}`, name, now, requestId: "create" });
  administrator = await runtime.sessions.issue(owner); ordinary = await runtime.sessions.issue(reader);
});
afterEach(async () => { await resetLocalAuthRuntimeForTests(); for (const [key, value] of original) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } original.clear(); });

describe("language maintenance authorization and data integrity", () => {
  it("retries deleted-project cleanup when an administrator visits maintenance", async () => {
    const sweep = vi.spyOn(indexService(getLocalAuthRuntime()), "sweepDeletedProjects").mockResolvedValue(undefined);
    expect((await GET(req("GET", ordinary))).status).toBe(403);
    expect(after).not.toHaveBeenCalled();
    expect((await GET(req("GET", administrator))).status).toBe(200);
    const work = vi.mocked(after).mock.calls[0][0];
    if (typeof work !== "function") throw new Error("Expected deferred cleanup");
    await work();
    expect(sweep).toHaveBeenCalledOnce();
    sweep.mockRestore();
  });
  it("schedules remote document cleanup only after confirmed project deletion", async () => {
    const target = (await list()).find((project) => project.id === first)!;
    vi.mocked(after).mockClear();
    expect((await POST(req("POST", administrator, { ...body("deleteProject", [target]), confirmation: "wrong" }))).status).toBe(400);
    expect(after).not.toHaveBeenCalled();
    const cleanup = vi.spyOn(indexService(getLocalAuthRuntime()), "removeProject").mockResolvedValue(undefined);
    expect((await POST(req("POST", administrator, body("deleteProject", [target])))).status).toBe(200);
    expect(after).toHaveBeenCalledOnce();
    const work = vi.mocked(after).mock.calls[0][0];
    if (typeof work !== "function") throw new Error("Expected deferred cleanup");
    await work();
    expect(cleanup).toHaveBeenCalledWith(first);
    cleanup.mockRestore();
  });
  it.each(["complete", "running", "failed"] as const)("protects a language containing only a %s grammar run from empty deletion", async (status) => {
    const before = (await list()).find((project) => project.id === first)!;
    const grammar = grammarStore(getLocalAuthRuntime()) as MemoryGrammarStore;
    grammar.states.set(first, { version: 1, runs: [generation(status)] });
    const current = (await list()).find((project) => project.id === first)!;
    expect(current).toMatchObject({ empty: false, outputs: 0, grammarRuns: 1, grammarRunning: status === "running", running: false });
    expect(current.snapshot).not.toBe(before.snapshot);
    expect((await POST(req("POST", administrator, body("deleteEmpty", [before])))).status).toBe(409);
    expect((await POST(req("POST", administrator, body("deleteEmpty", [current])))).status).toBe(409);
    expect(grammar.states.get(first)?.runs).toHaveLength(1);
    expect(await getLocalAuthRuntime().persistence.store.findLanguageProject(first)).not.toBeNull();
  });

  it("keeps grammar history when resetting inference and deletes it only with its language space", async () => {
    const runtime = getLocalAuthRuntime(), grammar = grammarStore(runtime) as MemoryGrammarStore, inference = inferenceStore(runtime) as MemoryInferenceStore;
    const state = { version: 1, runs: [generation()] };
    grammar.states.set(first, structuredClone(state));
    inference.states.set(first, { ...emptyInferenceState(), version: 1, run: { id: "inference", status: "running" } as InferenceRun });
    const initial = (await list()).find((project) => project.id === first)!;
    expect((await POST(req("POST", administrator, body("resetOutputs", [initial])))).status).toBe(200);
    expect(grammar.states.get(first)).toEqual(state);
    const current = (await list()).find((project) => project.id === first)!;
    expect(current).toMatchObject({ outputs: 0, grammarRuns: 1, empty: false });
    expect((await POST(req("POST", administrator, body("deleteProject", [current])))).status).toBe(200);
    expect(grammar.states.has(first)).toBe(false);
    await expect(grammar.transact(first, "none", (value) => ({ state: value, value: null }))).rejects.toThrow();
  });

  it("accepts the full 200-target empty-language batch without the default auth body limit", async () => {
    const auth = getLocalAuthRuntime().persistence.store, now = new Date();
    for (let index = 0; index < 198; index++) {
      await auth.createLanguageProject({ actorUserId: owner, id: crypto.randomUUID(), languageKey: `catalog:Empty${index}`, name: `Empty ${index}`, now, requestId: "create-empty" });
    }
    const targets = await list();
    expect(targets).toHaveLength(200);
    const input = body("deleteEmpty", targets);
    expect(JSON.stringify(input).length).toBeGreaterThan(16 * 1024);
    expect((await POST(req("POST", administrator, input))).status).toBe(200);
    expect(await list()).toEqual([]);
  });

  it("requires an active system administrator, same origin, CSRF and an exact confirmation", async () => {
    const target = (await list()).find((project) => project.id === first)!;
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await GET(req("GET", ordinary))).status).toBe(403);
    for (const request of [req("POST", ordinary, body("deleteProject", [target])), req("POST", administrator, body("deleteProject", [target]), false), req("POST", administrator, body("deleteProject", [target]), true, "https://foreign.invalid")]) expect((await POST(request)).status).toBe(403);
    expect((await POST(req("POST", administrator, { ...body("deleteProject", [target]), confirmation: "delete Tahitian" }))).status).toBe(400);
    expect((await POST(req("POST", administrator, { ...body("deleteProject", [target]), targets: [{ id: first, snapshot: target.snapshot }, { id: first, snapshot: target.snapshot }] }))).status).toBe(400);
    expect(await list()).toHaveLength(2);
  });

  it("resets pair sources including PLAID pairs, preserving DCQs, documents, other projects and audit history", async () => {
    const pair = await save("pairs"), dcq = await save("questionnaires"), document = await save("documents");
    await save("pairs", second);
    const runtime = getLocalAuthRuntime(), sources = contributionStore(runtime) as MemoryContributionStore;
    const plaid = { ...newSource("pairs", "Tahitian", "PLAID"), originKind: "plaid-export" as const };
    await sources.put(first, plaid, 0, owner);
    const target = (await list()).find((project) => project.id === first)!;
    expect(target).toMatchObject({ pairSources: 2, pairs: 1, questionnaires: 1, documents: 1, empty: false });
    expect((await POST(req("POST", administrator, body("resetPairs", [target])))).status).toBe(200);
    expect((await sources.list(first)).map((source) => source.id).sort()).toEqual([dcq.id, document.id].sort());
    expect(await sources.list(second)).toHaveLength(1);
    expect(sources.audit.filter((event) => event.sourceId === pair.id).map((event) => event.action ?? "save")).toEqual(["save", "delete"]);
    expect(await sources.put(first, pair, 0, owner)).toBeNull();
    expect((maintenanceStore(runtime) as MemoryMaintenanceStore).audit).toMatchObject([{ action: "resetPairs", projectId: first }]);
  });

  it("rejects stale snapshots and makes bulk empty-language deletion all-or-nothing", async () => {
    const old = await list();
    await save("documents", second);
    expect((await POST(req("POST", administrator, body("deleteEmpty", old)))).status).toBe(409);
    expect(await list()).toHaveLength(2);
    const current = await list(), nonempty = current.find((project) => project.id === second)!;
    expect((await POST(req("POST", administrator, body("deleteEmpty", [nonempty])))).status).toBe(409);
    const empty = current.find((project) => project.id === first)!;
    expect((await POST(req("POST", administrator, body("deleteEmpty", [empty])))).status).toBe(200);
    expect((await list()).map((project) => project.id)).toEqual([second]);
  });

  it("deletes a workspace and its live assignments while retaining history and rejecting stale writes", async () => {
    const source = await save("pairs"), runtime = getLocalAuthRuntime(), auth = runtime.persistence.store;
    const sources = contributionStore(runtime) as MemoryContributionStore;
    const inference = inferenceStore(runtime) as MemoryInferenceStore;
    const history = await auth.listProjectPermissionAudit(first, 200);
    inference.states.set(first, { version: 1, corrections: { order: "value" }, run: null });
    expect((await list()).find((project) => project.id === first)?.empty).toBe(false);
    const target = (await list()).find((project) => project.id === first)!;
    expect((await POST(req("POST", administrator, body("deleteProject", [target])))).status).toBe(200);
    expect(await auth.findLanguageProject(first)).toBeNull();
    expect(await auth.findProjectMembership(first, owner)).toBeNull();
    expect((await auth.listAccessibleLanguageProjects(owner, true)).map(({ project }) => project.id)).toEqual([second]);
    expect((await auth.listAdministrativeUsers()).find((user) => user.id === owner)?.caretakerProjectIds).toEqual([second]);
    expect(await auth.listProjectPermissionAudit(first, 200)).toEqual(history);
    expect(await sources.get(first, source.id)).toBeNull();
    expect(inference.states.has(first)).toBe(false);
    await expect(sources.put(first, newSource("pairs", "Tahitian", "stale"), 0, owner)).rejects.toThrow();
    await expect(inference.transact(first, false, (state) => ({ state, value: null }))).rejects.toThrow();
  });

  it("resets current inference output while retaining caretaker corrections and past audit", async () => {
    const runtime = getLocalAuthRuntime(), inference = inferenceStore(runtime) as MemoryInferenceStore;
    const state = { ...emptyInferenceState(), version: 5, corrections: { order: "value" }, run: { id: "run", status: "running" } as InferenceRun };
    inference.states.set(first, state);
    inference.audit.push({ projectId: first, actorId: owner, action: "start", state: structuredClone(state) });
    const target = (await list()).find((project) => project.id === first)!;
    expect(target).toMatchObject({ outputs: 1, corrections: 1, running: true, empty: false });
    expect((await POST(req("POST", administrator, body("resetOutputs", [target])))).status).toBe(200);
    expect(inference.states.get(first)).toEqual({ version: 6, corrections: { order: "value" }, run: null });
    expect(inference.audit).toHaveLength(1);
    expect((await POST(req("POST", administrator, body("resetOutputs", [target])))).status).toBe(409);
  });
});
