import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grammarRoute } from "../../server/grammar/routes";
import { grammarStore, MemoryGrammarStore } from "../../server/grammar/store";
import { contributionStore } from "../../server/contribute/store";
import { inferenceStore } from "../../server/inference/store";
import { fingerprint } from "../../server/inference/input";
import { inferenceRoute } from "../../server/inference/routes";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../server/auth/auth-runtime";
import { emptySentence, newSource, type Source } from "../../lib/contribute/model";
import type { GrammarOptions, GrammarOutput, GrammarView } from "../../lib/grammar/model";
import { GrammarEngineError, type GrammarCompute } from "../../server/grammar/engine";
import { storageIndex } from "../../server/admin/storage-service";
import { DocumentIndexingError, indexService } from "../../server/contribute/document-index";

const projectId = "00000000-0000-4000-8000-000000000301", otherProjectId = "00000000-0000-4000-8000-000000000302";
const ids = { owner: "00000000-0000-4000-8000-000000000401", reader: "00000000-0000-4000-8000-000000000402", stranger: "00000000-0000-4000-8000-000000000403", admin: "00000000-0000-4000-8000-000000000404" };
type Session = { cookieValue: string; csrfToken: string };
let sessions: Record<keyof typeof ids, Session>;
let source: Source;
let scheduled: (() => Promise<void>)[];
let compute: GrammarCompute | undefined;
const options: GrammarOptions = { format: "lesson", readerLanguage: "French", audience: "Adults", topic: "Negation", polish: false, sources: { parameters: false, cqs: false, pseudoGloss: true, documents: false, pairs: true } };
const output: GrammarOutput = { title: "Exprimer la négation", introduction: "Introduction <&>", sections: [{ focus: "Les phrases négatives", description: "Description", example: [{ target_sentence: "’Aita vau e ’ite.", source_sentence: "Je ne sais pas.", description: "Un exemple." }] }], conclusion: "Conclusion.", translation_drills: [{ target: "’Aita.", source: "Non." }], sources: { pairs: ["A teacher’s examples"] }, date: "2026-12-07", version: "v1-adapter" };
const keys = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "AUTH_SESSION_TTL_SECONDS", "OPEN_AI_KEY", "OPENAI_API_KEY", "DIG4EL_GRAMMAR_MAX_RUNS", "DIG4EL_GRAMMAR_MAX_STORAGE_MIB"];
const originalEnvironment = new Map<string, string | undefined>();
function req(method: string, session?: Session, data?: unknown, { csrf = true, origin = "http://localhost:3000", query = "" } = {}) {
  return new Request(`http://localhost:3000/api/generate/projects/${projectId}/grammar${query}`, { method,
    headers: { origin, "content-type": "application/json", ...(session ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(csrf && session ? { "x-dig4el-csrf": session.csrfToken } : {}) }, body: data === undefined ? undefined : JSON.stringify(data) });
}
function route(request: Request, id = projectId) { return grammarRoute(request, id, (work) => scheduled.push(work), compute); }
async function read(session = sessions.owner): Promise<GrammarView> { return (await (await route(req("GET", session))).json()).data; }
async function start(session = sessions.owner, nextOptions = options) { return route(req("POST", session, { action: "start", options: nextOptions })); }
async function complete(session = sessions.owner, nextOptions = options) {
  const response = await start(session, nextOptions); expect(response.status).toBe(202);
  const runId = (await response.json()).data.runs.find((run: { status: string }) => run.status === "running").id as string;
  await scheduled.shift()!(); return runId;
}
async function acceptedInference() {
  await inferenceStore(getLocalAuthRuntime()).transact(projectId, false, (state, input) => {
    const now = new Date().toISOString();
    state.run = { id: crypto.randomUUID(), status: "accepted", inputFingerprint: fingerprint(input), corrections: {}, seed: 1, requestedBy: ids.owner, startedAt: now, heartbeatAt: now, completedAt: now, acceptedAt: now, acceptedBy: ids.owner,
      acceptedResult: { grammar_priors: [{ Parameter: "Order of Subject and Verb", Origin: "Known", Winner: "VS", Confidence: 100, "Examples by value": {} }], sentences: [{ source_english: "I do not know", target_raw: "’Aita vau e ’ite", alterlingua: "I<AGENT> know[negative]", comment: "Context" }] },
      inputs: { engineVersion: "test", sources: input.sources, settingsVersion: input.settings.version }, result: null, progress: [], error: null };
    return { state, value: undefined };
  });
}

beforeEach(async () => {
  await resetLocalAuthRuntimeForTests(); keys.forEach((key) => originalEnvironment.set(key, process.env[key]));
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "a".repeat(64) });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS; delete process.env.OPEN_AI_KEY; delete process.env.OPENAI_API_KEY;
  delete process.env.DIG4EL_GRAMMAR_MAX_RUNS; delete process.env.DIG4EL_GRAMMAR_MAX_STORAGE_MIB;
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  sessions = {} as typeof sessions; scheduled = [];
  compute = vi.fn(async (_input, progress) => { await progress("pairs"); await progress("composing"); return { output: structuredClone(output), trace: { selectedPairs: ["example"] } }; });
  for (const [name, id] of Object.entries(ids)) {
    await store.createUser({ activatedAt: now, email: `${name}@example.test`, id, now, passwordHash: "unused-test-hash", status: "active" });
    sessions[name as keyof typeof ids] = await runtime.sessions.issue(id);
  }
  for (const name of ["owner", "admin"]) await store.bootstrapSystemAdministrator({ now, requestId: `bootstrap-${name}`, targetEmail: `${name}@example.test` });
  for (const id of [projectId, otherProjectId]) await store.createLanguageProject({ actorUserId: ids.owner, id, languageKey: id === projectId ? "catalog:Tahitian" : "catalog:French", name: id === projectId ? "Tahitian" : "French", now, requestId: `create-${id}` });
  await store.grantProjectMembership({ actorUserId: ids.owner, caretaker: false, projectId, role: "reader", targetEmail: "reader@example.test", now, requestId: "reader-membership" });
  source = newSource("pairs", "Tahitian", "A teacher’s examples"); source.rows.push({ ...emptySentence(), reference: "I do not know.", translation: "’Aita vau e ’ite." });
  await contributionStore(runtime).put(projectId, source, 0, ids.owner);
});
afterEach(async () => {
  await resetLocalAuthRuntimeForTests();
  for (const [key, value] of originalEnvironment) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  originalEnvironment.clear();
});

describe("grammar generation API", () => {
  it("enforces sign-in, language membership, origin and CSRF; teachers with reader access can generate", async () => {
    expect((await route(req("GET"))).status).toBe(401);
    expect((await route(req("GET", sessions.stranger))).status).toBe(403);
    expect((await route(req("GET", sessions.reader), otherProjectId)).status).toBe(403);
    expect((await route(req("POST", sessions.owner, { action: "start", options }, { csrf: false }))).status).toBe(403);
    expect((await route(req("POST", sessions.owner, { action: "start", options }, { origin: "https://attacker.invalid" }))).status).toBe(403);
    expect((await read(sessions.reader)).canGenerate).toBe(true);
    expect((await start(sessions.reader)).status).toBe(202);
    expect((await start(sessions.admin)).status).toBe(202);
  });
  it("keeps drafts private and shares a completed immutable output explicitly", async () => {
    const runId = await complete();
    expect((await read()).runs[0]).toMatchObject({ id: runId, status: "complete", output, sharedAt: null, trace: { evidence: { sources: [{ id: source.id, version: 1 }] } } });
    expect((await read(sessions.reader)).runs).toHaveLength(0);
    expect((await read(sessions.admin)).runs).toHaveLength(0);
    expect((await route(req("POST", sessions.reader, { action: "share", runId }))).status).toBe(404);
    expect((await route(req("POST", sessions.owner, { action: "share", runId }))).status).toBe(200);
    expect((await read(sessions.reader)).runs[0]).toMatchObject({ id: runId, output });
    expect((await read(sessions.reader)).runs[0].trace).toEqual({});
    expect((await read()).runs[0].trace).toHaveProperty("evidence");
    expect((await route(req("POST", sessions.reader, { action: "share", runId }))).status).toBe(403);
    expect((await route(req("POST", sessions.owner, { action: "share", runId }))).status).toBe(200);
    expect((grammarStore(getLocalAuthRuntime()) as MemoryGrammarStore).audit.map((entry) => entry.action)).toEqual(["start", "complete", "share"]);
  });
  it("persists progress, prevents duplicate active starts, and supports the same topic again after completion", async () => {
    expect((await start()).status).toBe(202); expect((await start()).status).toBe(409);
    expect(scheduled).toHaveLength(1);
    expect((await read()).runs[0]).toMatchObject({ status: "running", progress: [{ stage: "preparing" }] });
    await scheduled.shift()!();
    expect((await read()).runs[0].progress.map((item) => item.stage)).toEqual(["preparing", "pairs", "composing", "saving", "complete"]);
    expect((await start()).status).toBe(202);
    expect((await read()).runs).toHaveLength(2);
    expect(compute).toHaveBeenCalledWith(expect.objectContaining({ language: "Tahitian", options, sources: [expect.objectContaining({ source })] }), expect.any(Function));
  });
  it("requires current accepted inference, while sentence pairs and documents remain independent sources", async () => {
    expect((await read()).availability).toEqual({ parameters: 0, cqs: 0, documents: 0, pairs: 1 });
    const chosen = { ...options, sources: { ...options.sources, parameters: true, cqs: true, pairs: false } };
    expect((await start(sessions.owner, chosen)).status).toBe(409);
    await contributionStore(getLocalAuthRuntime()).put(projectId, newSource("questionnaires", "Tahitian", "Existing DCQ"), 0, ids.owner);
    await acceptedInference();
    expect((await read()).availability).toMatchObject({ parameters: 1, cqs: 1 });
    await complete(sessions.owner, chosen);
    expect(compute).toHaveBeenCalledWith(expect.objectContaining({ acceptedKnowledge: expect.objectContaining({ grammar_priors: [expect.objectContaining({ Winner: "VS" })] }) }), expect.any(Function));
    await contributionStore(getLocalAuthRuntime()).put(projectId, newSource("questionnaires", "Tahitian", "New DCQ"), 0, ids.owner);
    expect((await read()).availability).toMatchObject({ parameters: 0, cqs: 0, pairs: 1 });
    expect((await start(sessions.owner, chosen)).status).toBe(409);
    expect((await start()).status).toBe(202);
  });
  it("reports computed evidence awaiting review, then explicit acceptance and staleness without bypassing approval", async () => {
    expect((await read()).inference).toEqual({ status: "missing", parameterCount: 0, sentenceCount: 0 });
    const dcq = newSource("questionnaires", "Tahitian", "Saved DCQ");
    await contributionStore(getLocalAuthRuntime()).put(projectId, dcq, 0, ids.owner);
    await acceptedInference();
    const inferences = inferenceStore(getLocalAuthRuntime());
    await inferences.transact(projectId, false, (state) => {
      const run = state.run!; run.status = "review"; run.acceptedAt = null; run.acceptedBy = null; run.acceptedResult = null;
      run.result = {
        parameters: Array.from({ length: 232 }, (_, index) => ({ id: `parameter-${index}`, name: `Parameter ${index}`, origin: "Known", knownFrom: "WALS", winner: "vso", confidence: 100, entropy: 0, locked: true, values: [{ id: "vso", name: "VSO", probability: 1 }], history: [] })),
        sentences: Array.from({ length: 217 }, (_, index) => ({ source_english: `Example ${index}`, target_raw: "Ua ’ite au.", alterlingua: "I<AGENT> know", comment: "" })),
        observations: [], discovery: { observed: 0, knownWals: 232, knownGrambank: 0, corrected: 0, strongValues: 232, candidates: 232, parameters: 232 },
      };
      return { state, value: undefined };
    });
    const choices = { ...options, sources: { ...options.sources, parameters: true, cqs: true, pairs: false } };
    const review = await read(sessions.reader);
    expect(review.inference).toEqual({ status: "review", parameterCount: 232, sentenceCount: 217 });
    expect(review.availability).toMatchObject({ parameters: 0, cqs: 0 });
    expect((await start(sessions.reader, choices)).status).toBe(409);
    expect(await inferences.transact(projectId, false, (state) => ({ value: state.run?.acceptedResult }))).toBeNull();
    const currentFingerprint = await inferences.transact(projectId, false, (state) => { const previous = state.run!.inputFingerprint; state.run!.inputFingerprint = "stale-review"; return { state, value: previous }; });
    expect((await read()).inference.status).toBe("stale");
    await inferences.transact(projectId, false, (state) => { state.run!.inputFingerprint = currentFingerprint; return { state, value: undefined }; });
    const version = await inferences.transact(projectId, false, (state) => ({ value: state.version }));
    expect((await inferenceRoute(req("POST", sessions.reader, { action: "accept", version }), projectId, () => undefined)).status).toBe(403);
    expect((await inferenceRoute(req("POST", sessions.owner, { action: "accept", version }), projectId, () => undefined)).status).toBe(200);
    expect((await read()).inference).toEqual({ status: "accepted", parameterCount: 232, sentenceCount: 217 });
    expect((await read()).availability).toMatchObject({ parameters: 232, cqs: 217 });
    dcq.title = "Updated DCQ"; await contributionStore(getLocalAuthRuntime()).put(projectId, dcq, 1, ids.owner);
    expect((await read()).inference).toEqual({ status: "stale", parameterCount: 232, sentenceCount: 217 });
    expect((await read()).availability).toMatchObject({ parameters: 0, cqs: 0 });
    expect((await start(sessions.owner, choices)).status).toBe(409);
  });
  it("prioritizes running and failed inference states over stale retained data, with legacy accepted-count fallback", async () => {
    await acceptedInference();
    expect((await read()).inference).toEqual({ status: "accepted", parameterCount: 1, sentenceCount: 1 });
    const inferences = inferenceStore(getLocalAuthRuntime());
    for (const status of ["running", "failed"] as const) {
      await inferences.transact(projectId, false, (state) => { state.run!.status = status; state.run!.inputFingerprint = "old-data"; return { state, value: undefined }; });
      expect((await read()).inference).toEqual({ status, parameterCount: 1, sentenceCount: 1 });
      expect((await read()).availability).toMatchObject({ parameters: 0, cqs: 0 });
    }
  });
  it("validates all generation options and restricts optional polishing to administrator lessons", async () => {
    const invalid = [null, { ...options, topic: "  " }, { ...options, topic: "x".repeat(501) }, { ...options, readerLanguage: "Invented" }, { ...options, audience: "anyone" }, { ...options, audience: ["Adults"] },
      { ...options, sources: { ...options.sources, pairs: "yes" } }, { ...options, sources: { ...options.sources, pairs: false } }, { ...options, format: "sketch" }, { ...options, format: "sketch", audience: "Linguists", polish: true }];
    for (const value of invalid) expect((await route(req("POST", sessions.owner, { action: "start", options: value }))).status).toBe(400);
    expect((await start(sessions.reader, { ...options, polish: true })).status).toBe(403);
    expect((await start(sessions.owner, { ...options, polish: true })).status).toBe(202);
    expect((await route(req("POST", sessions.owner, { action: "delete", runId: crypto.randomUUID() }))).status).toBe(400);
    expect((await route(req("POST", sessions.owner, { action: "share", runId: "invented" }))).status).toBe(400);
  });
  it("authenticates JSON and real DOCX downloads and limits Word exports to lessons", async () => {
    const runId = await complete();
    const query = `?runId=${runId}&format=json`;
    expect((await route(req("GET", sessions.reader, undefined, { query }))).status).toBe(404);
    expect((await route(req("GET", undefined, undefined, { query }))).status).toBe(401);
    const json = await route(req("GET", sessions.owner, undefined, { query }));
    expect(await json.json()).toEqual(output); expect(json.headers.get("content-disposition")).toMatch(/attachment; filename="dig4el_lesson_/u);
    const docx = await route(req("GET", sessions.owner, undefined, { query: `?runId=${runId}&format=docx` }));
    expect(docx.status).toBe(200); expect(docx.headers.get("content-type")).toContain("wordprocessingml");
    const zip = Buffer.from(await docx.arrayBuffer()); expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zip.toString()).toContain("Introduction &lt;&amp;&gt;"); expect(zip.toString()).toContain("En conclusion"); expect(zip.toString()).toContain("Plus d’exemples");
    const sketch = await complete(sessions.owner, { ...options, format: "sketch", audience: "Linguists" });
    expect((await route(req("GET", sessions.owner, undefined, { query: `?runId=${sketch}&format=docx` }))).status).toBe(400);
    expect((await route(req("GET", sessions.owner, undefined, { query: `?runId=${runId}&format=html` }))).status).toBe(400);
  });
  it("stores all five feedback scales with separate users and rejects invalid/inaccessible feedback", async () => {
    const runId = await complete(), ratings = { errors: 0, completeness: 9, clarity: 7, usefulness: 8, confidence: 6, comments: "Clear examples." };
    const feedback = (session: Session, values: unknown = ratings) => route(req("POST", session, { action: "feedback", runId, feedback: values }));
    expect((await feedback(sessions.reader)).status).toBe(404);
    expect((await feedback(sessions.owner)).status).toBe(200);
    expect((await feedback(sessions.owner, { ...ratings, errors: 2 })).status).toBe(200);
    for (const values of [{ ...ratings, errors: -1 }, { ...ratings, clarity: 0 }, { ...ratings, confidence: 10 }, { ...ratings, completeness: 5.5 }, { ...ratings, comments: "x".repeat(4001) }]) expect((await feedback(sessions.owner, values)).status).toBe(400);
    await route(req("POST", sessions.owner, { action: "share", runId }));
    expect((await feedback(sessions.reader)).status).toBe(200);
    const stored = (grammarStore(getLocalAuthRuntime()) as MemoryGrammarStore).feedback;
    expect(stored.size).toBe(2); expect([...stored.values()].find((entry) => entry.actorId === ids.owner)?.ratings.errors).toBe(2);
  });
  it("recovers failures/interrupted workers without discarding previous results or changing the corpus", async () => {
    const previous = await complete();
    compute = async () => { throw new GrammarEngineError("documents"); };
    const failed = await complete();
    expect((await read()).runs.find((run) => run.id === failed)).toMatchObject({ status: "failed", error: "documents", output: null });
    expect((await read()).runs.find((run) => run.id === previous)?.output).toEqual(output);
    expect((await contributionStore(getLocalAuthRuntime()).get(projectId, source.id))?.version).toBe(1);
    await start();
    await grammarStore(getLocalAuthRuntime()).transact(projectId, "none", (state) => { state.runs.find((run) => run.status === "running")!.heartbeatAt = new Date(Date.now() - 100_000).toISOString(); return { state, value: undefined }; });
    expect((await read()).runs.some((run) => run.error === "interrupted")).toBe(true);
    await scheduled.shift()!(); // A delayed worker cannot overwrite the failed run.
    expect((await read()).runs.some((run) => run.error === "interrupted")).toBe(true);
    compute = undefined;
    expect((await start()).status).toBe(503);
  });
  it.each([
    [new Error("private database connection and source details"), "storage"],
    [new DocumentIndexingError("missing"), "documentsNotReady"],
  ])("distinguishes local index-storage failures from document readiness failures (%s)", async (error, reason) => {
    process.env.OPENAI_API_KEY = "test-key"; compute = undefined;
    const runtime = getLocalAuthRuntime();
    const document = { ...newSource("documents", "Tahitian", "Reference"), textPreview: "Reference grammar." };
    await contributionStore(runtime).put(projectId, document, 0, ids.owner);
    const retrieval = vi.spyOn(indexService(runtime), "retrieval").mockRejectedValue(error);
    try {
      const failed = await complete(sessions.owner, { ...options, sources: { ...options.sources, documents: true, pairs: false } });
      const run = (await read()).runs.find((item) => item.id === failed)!;
      expect(run).toMatchObject({ status: "failed", error: "documents", output: null, failure: { stage: "preparing", reason } });
      expect(JSON.stringify(run)).not.toContain("private database");
    } finally { retrieval.mockRestore(); }
  });
  it("reports library capacity explicitly without evicting anyone's work", async () => {
    const runId = await complete();
    await grammarStore(getLocalAuthRuntime()).transact(projectId, "none", (state) => { const original = state.runs[0]; state.runs = Array.from({ length: 200 }, (_, index) => ({ ...original, id: index ? crypto.randomUUID() : runId })); return { state, value: undefined }; });
    const result = await start(); expect(result.status).toBe(409); expect((await result.json()).error.code).toBe("GRAMMAR_CAPACITY");
    expect((await read()).runs).toHaveLength(200);
    process.env.DIG4EL_GRAMMAR_MAX_RUNS = "201";
    expect((await start()).status).toBe(202);
  });
  it("includes private outputs, traces, feedback and audit in administrator backups without opening disabled source payloads", async () => {
    const document = newSource("documents", "Tahitian", "Unused reference");
    document.attachment = { name: "reference.txt", mediaType: "text/plain", base64: Buffer.from("Unused document").toString("base64") };
    await contributionStore(getLocalAuthRuntime()).put(projectId, document, 0, ids.owner);
    const runId = await complete();
    expect(compute).toHaveBeenCalledWith(expect.objectContaining({ sources: [expect.objectContaining({ source: expect.objectContaining({ kind: "pairs" }) })] }), expect.any(Function));
    await route(req("POST", sessions.owner, { action: "feedback", runId, feedback: { errors: 0, completeness: 5, clarity: 5, usefulness: 5, confidence: 5, comments: "Helpful" } }));
    const backup = await storageIndex(getLocalAuthRuntime(), ids.owner, "", "backup");
    const grammar = backup.files.find((file) => file.path.includes(projectId) && file.path.endsWith("/grammar.json"))!;
    expect(JSON.parse((await grammar.read()).toString()).runs[0]).toMatchObject({ id: runId, sharedAt: null, output, trace: { evidence: expect.any(Object) } });
    const feedback = backup.files.find((file) => file.path.includes(projectId) && file.path.endsWith("/grammar-feedback.json"))!;
    expect(JSON.parse((await feedback.read()).toString())).toMatchObject([{ runId, ratings: { comments: "Helpful" } }]);
    const audit = backup.files.find((file) => file.path.includes(projectId) && file.path.endsWith("/grammar-audit.json"))!;
    expect(JSON.parse((await audit.read()).toString()).map((entry: { action: string }) => entry.action)).toEqual(["start", "complete", "feedback"]);
  });
});
