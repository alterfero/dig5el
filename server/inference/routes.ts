import { randomInt, randomUUID } from "node:crypto";
import { correctedParameters, type Corrections, type InferenceState, type InferenceView } from "../../lib/inference/model";
import { uuidPattern } from "../../lib/contribute/validation";
import { AuthorizationError } from "../auth/guards";
import { AuthRequestValidationError, requireAuthenticatedCsrf, requireAuthenticatedRoute, requireSameOrigin, responseWithAuthenticatedSession, runLocalAuthRoute } from "../auth/route-utils";
import { apiError } from "../http";
import { engineVersion, fingerprint, sameCorrections, workerInput, type InputSnapshot, type WorkerInput } from "./input";
import { executeRun, type Compute } from "./runner";
import { inferenceStore } from "./store";

type Action = { action: "start" | "correct" | "accept"; version: number; corrections: Corrections };
async function body(request: Request): Promise<Action> {
  if (!request.body || request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new AuthRequestValidationError();
  const reader = request.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 128 * 1024) { await reader.cancel(); throw new AuthRequestValidationError(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new AuthRequestValidationError(); }
  if (!parsed || !["start", "correct", "accept"].includes(parsed.action) || !Number.isSafeInteger(parsed.version) || parsed.version < 0) throw new AuthRequestValidationError();
  const corrections = parsed.corrections ?? {};
  if (!corrections || typeof corrections !== "object" || Array.isArray(corrections) || Object.keys(corrections).length > 500 ||
      Object.entries(corrections).some(([key, value]) => key.length > 500 || typeof value !== "string" || value.length > 40 || ["__proto__", "constructor", "prototype"].includes(key))) throw new AuthRequestValidationError();
  return { action: parsed.action, version: parsed.version, corrections };
}

export function inferenceView(state: InferenceState, input: InputSnapshot, caretaker: boolean, persistent: boolean): InferenceView {
  const dataCurrent = !!state.run && state.run.inputFingerprint === fingerprint(input);
  return { ...state, dataCurrent, upToDate: dataCurrent && (state.run?.status === "review" || state.run?.status === "accepted") && sameCorrections(state.corrections, state.run.corrections), dcqCount: input.sources.length, caretaker, persistent };
}

/** Scheduling is supplied by Next's after() at the route boundary, and injectable in tests. */
export function inferenceRoute(request: Request, projectId: string, schedule: (work: () => Promise<void>) => void, compute?: Compute): Promise<Response> {
  return runLocalAuthRoute(request, "/api/generate/projects/:projectId/inference", async (context) => {
    if (!uuidPattern.test(projectId)) throw new AuthRequestValidationError();
    const write = request.method === "POST";
    if (write) requireSameOrigin(context, request);
    const auth = await requireAuthenticatedRoute(context, request);
    if (write) requireAuthenticatedCsrf(auth, request);
    const membership = await context.runtime.persistence.store.findProjectMembership(projectId, auth.session.user.id);
    const admin = await context.runtime.persistence.store.isSystemAdministrator(auth.session.user.id);
    if (write ? !membership?.caretaker || membership.role === "reader" : !membership && !admin) throw new AuthorizationError();
    if (!await context.runtime.persistence.store.findLanguageProject(projectId)) return apiError("NOT_FOUND", context.requestId);
    const action = write ? await body(request) : null;
    const store = inferenceStore(context.runtime);
    const result = await store.transact<{ conflict: true } | { view: InferenceView; work?: { runId: string; payload: WorkerInput } }>(projectId, action?.action === "start", (state, input) => {
      const view = () => inferenceView(state, input, membership?.caretaker ?? false, context.runtime.persistence.persistent);
      // A lost Node process cannot leave a language permanently stuck running.
      if (state.run?.status === "running" && Date.now() - Date.parse(state.run.heartbeatAt) > 90_000) {
        state.version++;
        state.run.status = "failed";
        state.run.error = "interrupted";
        if (action) return { state, value: { conflict: true as const } };
        return { state, audit: { actorId: state.run.requestedBy, action: "fail" }, value: { view: view() } };
      }
      if (!action) return { value: { view: view() } };
      if (state.version !== action.version || state.run?.status === "running") return { value: { conflict: true as const } };
      const parameters = state.run?.result?.parameters ?? [];
      for (const [name, value] of Object.entries(action.corrections)) {
        if (!parameters.some((parameter) => parameter.name === name && parameter.values.some((item) => item.id === value))) throw new AuthRequestValidationError();
      }
      if (action.action !== "start" && !state.run?.result) return { value: { conflict: true as const } };
      if (action.action === "accept" && (!view().dataCurrent || parameters.length === 0)) return { value: { conflict: true as const } };
      const nextCorrections = { ...state.corrections, ...action.corrections };
      if (action.action === "correct" && sameCorrections(nextCorrections, state.corrections)) return { value: { view: view() } };
      state.corrections = nextCorrections;
      state.version++;
      if (action.action === "start") {
        const seed = randomInt(0, 2 ** 32);
        const payload = workerInput(input, state.corrections, seed);
        const now = new Date().toISOString();
        state.run = { id: randomUUID(), status: "running", inputFingerprint: fingerprint(input), corrections: { ...state.corrections }, seed,
          inputs: { engineVersion, sources: input.sources, settingsVersion: input.settings.version },
          requestedBy: auth.session.user.id, startedAt: now, heartbeatAt: now, completedAt: null, acceptedAt: null, acceptedBy: null, acceptedResult: null,
          progress: [{ stage: "queued" }], result: null, error: null };
        return { state, audit: { actorId: auth.session.user.id, action: "start" }, value: { view: view(), work: { runId: state.run.id, payload } } };
      }
      const run = state.run!;
      run.status = action.action === "accept" ? "accepted" : "review";
      run.acceptedAt = action.action === "accept" ? new Date().toISOString() : null;
      run.acceptedBy = action.action === "accept" ? auth.session.user.id : null;
      run.acceptedResult = action.action === "accept" ? {
        sentences: run.result!.sentences,
        grammar_priors: correctedParameters(parameters, state.corrections).filter((parameter) => 1 - parameter.entropy > 0.8).map((parameter) => ({
          Parameter: parameter.name, Origin: parameter.origin, Winner: parameter.values.find((value) => value.id === parameter.winner)!.name,
          Confidence: parameter.confidence, "Examples by value": {},
        })),
      } : null;
      return { state, audit: { actorId: auth.session.user.id, action: action.action }, value: { view: view() } };
    });
    if ("conflict" in result) return apiError("CONFLICT", context.requestId);
    if ("work" in result && result.work) {
      const { runId, payload } = result.work;
      schedule(() => executeRun(store, projectId, runId, payload, compute));
    }
    return responseWithAuthenticatedSession(result.view!, auth, "work" in result ? 202 : 200);
  });
}
