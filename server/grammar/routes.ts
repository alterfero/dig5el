import { randomUUID } from "node:crypto";
import { readerLanguages, type GrammarFeedback, type GrammarOptions, type GrammarRun, type GrammarState, type GrammarView } from "../../lib/grammar/model";
import { uuidPattern } from "../../lib/contribute/validation";
import { AuthorizationError } from "../auth/guards";
import { buildSessionCookie } from "../auth/cookies";
import { AuthRequestValidationError, readJsonObject, requireAuthenticatedCsrf, requireAuthenticatedRoute, requireSameOrigin, responseWithAuthenticatedSession, runLocalAuthRoute } from "../auth/route-utils";
import { apiError, type ApiErrorCode } from "../http";
import { computeGrammar, GrammarEngineError, grammarConfigured, validateGrammarDocumentSize, type GrammarCompute, type GrammarInput } from "./engine";
import { grammarFilename, lessonDocx } from "./export";
import { executeGrammarRun } from "./runner";
import { grammarStore, GrammarSnapshotTooLargeError, type GrammarChange, type GrammarSnapshot } from "./store";
import type { SourceKind } from "../../lib/contribute/model";
import { DocumentIndexingError, indexService } from "../contribute/document-index";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AuthRequestValidationError();
  return value as Record<string, unknown>;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || value.includes("\0")) throw new AuthRequestValidationError();
  return value.trim();
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new AuthRequestValidationError();
  return value;
}
export function parseGrammarOptions(value: unknown, administrator: boolean): GrammarOptions {
  const input = object(value), sources = object(input.sources);
  if (input.format !== "lesson" && input.format !== "sketch") throw new AuthRequestValidationError();
  if (!readerLanguages.some((language) => language === input.readerLanguage) || typeof input.audience !== "string" || !["Teenagers", "Adults", "Linguists"].includes(input.audience)) throw new AuthRequestValidationError();
  const polish = boolean(input.polish);
  if (polish && !administrator) throw new AuthorizationError();
  if (input.format === "sketch" && (input.audience !== "Linguists" || polish)) throw new AuthRequestValidationError();
  return {
    format: input.format, readerLanguage: input.readerLanguage as GrammarOptions["readerLanguage"], audience: input.audience as GrammarOptions["audience"], topic: text(input.topic, 500), polish,
    sources: { parameters: boolean(sources.parameters), cqs: boolean(sources.cqs), pseudoGloss: boolean(sources.pseudoGloss), documents: boolean(sources.documents), pairs: boolean(sources.pairs) },
  };
}
function parseFeedback(value: unknown): GrammarFeedback {
  const input = object(value);
  for (const field of ["errors", "completeness", "clarity", "usefulness", "confidence"] as const) {
    if (!Number.isInteger(input[field]) || Number(input[field]) < (field === "errors" ? 0 : 1) || Number(input[field]) > 9) throw new AuthRequestValidationError();
  }
  if (typeof input.comments !== "string" || input.comments.length > 4000 || input.comments.includes("\0")) throw new AuthRequestValidationError();
  return { errors: Number(input.errors), completeness: Number(input.completeness), clarity: Number(input.clarity), usefulness: Number(input.usefulness), confidence: Number(input.confidence), comments: input.comments.trim() };
}
type Action = { action: "start"; options: GrammarOptions } | { action: "share"; runId: string } | { action: "feedback"; runId: string; feedback: GrammarFeedback };
async function actionBody(request: Request, administrator: boolean): Promise<Action> {
  const input = await readJsonObject(request, ["action"], ["options", "runId", "feedback"]);
  if (input.action === "start") return { action: "start", options: parseGrammarOptions(input.options, administrator) };
  if (input.action !== "share" && input.action !== "feedback") throw new AuthRequestValidationError();
  if (typeof input.runId !== "string" || !uuidPattern.test(input.runId)) throw new AuthRequestValidationError();
  return input.action === "share" ? { action: "share", runId: input.runId } : { action: "feedback", runId: input.runId, feedback: parseFeedback(input.feedback) };
}
const visible = (run: GrammarRun, actorId: string) => run.requestedBy === actorId || (run.sharedAt !== null && run.status === "complete");
export function grammarView(state: GrammarState, snapshot: GrammarSnapshot, actorId: string, administrator: boolean, persistent: boolean, configured: boolean): GrammarView {
  return { version: state.version, runs: state.runs.filter((run) => visible(run, actorId)).map((run) => run.requestedBy === actorId ? run : { ...run, trace: {} }).reverse().sort((a, b) => b.startedAt.localeCompare(a.startedAt)), availability: snapshot.availability, inference: snapshot.inference,
    topics: Object.keys(snapshot.seeds), canGenerate: true, canShare: true, administrator, persistent, configured };
}

type RouteResult = { view: GrammarView; work?: { runId: string; input: GrammarInput }; download?: { run: GrammarRun; language: string } } | { error: ApiErrorCode | "GRAMMAR_CAPACITY" | "GRAMMAR_TOO_LARGE" };
function storageLimit(name: string, fallback: number, maximum: number) {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : fallback;
}

export function grammarRoute(request: Request, projectId: string, schedule: (work: () => Promise<void>) => void, compute?: GrammarCompute): Promise<Response> {
  return runLocalAuthRoute(request, "/api/generate/projects/:projectId/grammar", async (context) => {
    if (!uuidPattern.test(projectId)) throw new AuthRequestValidationError();
    if (!["GET", "POST"].includes(request.method)) return apiError("METHOD_NOT_ALLOWED", context.requestId);
    const write = request.method === "POST";
    if (write) requireSameOrigin(context, request);
    const auth = await requireAuthenticatedRoute(context, request);
    if (write) requireAuthenticatedCsrf(auth, request);
    const actorId = auth.session.user.id;
    const membership = await context.runtime.persistence.store.findProjectMembership(projectId, actorId);
    const administrator = await context.runtime.persistence.store.isSystemAdministrator(actorId);
    if (!membership && !administrator) throw new AuthorizationError();
    const action = write ? await actionBody(request, administrator) : null;
    const url = new URL(request.url), downloadId = url.searchParams.get("runId"), format = url.searchParams.get("format");
    if ((downloadId || format) && (write || !downloadId || !uuidPattern.test(downloadId) || (format !== "json" && format !== "docx"))) throw new AuthRequestValidationError();
    const configured = Boolean(compute) || grammarConfigured();
    if (action?.action === "start" && !configured) return apiError("UPSTREAM_UNAVAILABLE", context.requestId);
    const store = grammarStore(context.runtime);
    const kinds: SourceKind[] = action?.action === "start" ? [
      ...(action.options.sources.cqs && action.options.sources.pseudoGloss ? ["questionnaires" as const] : []),
      ...(action.options.sources.pairs ? ["pairs" as const] : []), ...(action.options.sources.documents ? ["documents" as const] : []),
    ] : [];
    const result = await store.transact<RouteResult>(projectId, action?.action === "start" ? { kinds } : "summary", (state, snapshot): GrammarChange<RouteResult> => {
      const data = snapshot!;
      const audits: NonNullable<GrammarChange<unknown>["audits"]> = [];
      for (const run of state.runs) {
        if (run.status === "running" && Date.now() - Date.parse(run.heartbeatAt) > 90_000) {
          run.status = "failed"; run.error = "interrupted"; run.completedAt = new Date().toISOString(); state.version++;
          const stage = run.progress.at(-1)?.stage ?? "preparing";
          run.failure = { reason: "interrupted", stage: stage === "complete" ? "saving" : stage };
          audits.push({ actorId: run.requestedBy, runId: run.id, action: "fail" });
        }
      }
      const view = () => grammarView(state, data, actorId, administrator, context.runtime.persistence.persistent, configured);
      const unchanged = (value: RouteResult): GrammarChange<RouteResult> => ({ ...(audits.length ? { state, audits } : {}), value });
      if (!action) {
        if (downloadId) {
          const run = state.runs.find((item) => item.id === downloadId && visible(item, actorId));
          if (!run?.output || run.status !== "complete") return unchanged({ error: "NOT_FOUND" });
          if (format === "docx" && run.options.format !== "lesson") return unchanged({ error: "INVALID_REQUEST" });
          return unchanged({ view: view(), download: { run, language: data.language } });
        }
        return unchanged({ view: view() });
      }
      if (action.action === "start") {
        if (state.runs.some((run) => run.requestedBy === actorId && run.status === "running")) return unchanged({ error: "CONFLICT" });
        // Retain every saved result. Capacity never silently evicts a teacher's work.
        if (state.runs.length >= storageLimit("DIG4EL_GRAMMAR_MAX_RUNS", 200, 10_000) || Buffer.byteLength(JSON.stringify(state)) > storageLimit("DIG4EL_GRAMMAR_MAX_STORAGE_MIB", 32, 512) * 1024 * 1024) return unchanged({ error: "GRAMMAR_CAPACITY" });
        const chosen = action.options.sources;
        if (["parameters", "cqs", "documents", "pairs"].some((key) => chosen[key as keyof typeof data.availability] && !data.availability[key as keyof typeof data.availability])) return unchanged({ error: "CONFLICT" });
        if (!(chosen.parameters || (chosen.cqs && chosen.pseudoGloss) || chosen.documents || chosen.pairs)) throw new AuthRequestValidationError();
        const now = new Date().toISOString(), runId = randomUUID();
        const run: GrammarRun = { id: runId, requestedBy: actorId, options: action.options, status: "running", startedAt: now, heartbeatAt: now, completedAt: null, sharedAt: null,
          progress: [{ stage: "preparing", at: now }], output: null, trace: { evidence: data.evidence }, error: null };
        state.runs.push(run); state.version++;
        audits.push({ actorId, runId, action: "start" });
        const input: GrammarInput = { language: data.language, options: action.options, seeds: data.seeds, acceptedKnowledge: data.acceptedKnowledge, sources: data.sources };
        return { state, audits, value: { view: view(), work: { runId, input } } };
      }
      const run = state.runs.find((item) => item.id === action.runId && visible(item, actorId));
      if (!run) return unchanged({ error: "NOT_FOUND" });
      if (run.status !== "complete" || !run.output) return unchanged({ error: "CONFLICT" });
      if (action.action === "share") {
        if (run.requestedBy !== actorId) throw new AuthorizationError();
        if (run.sharedAt) return unchanged({ view: view() });
        run.sharedAt = new Date().toISOString(); state.version++;
        audits.push({ actorId, runId: run.id, action: "share" });
        return { state, audits, value: { view: view() } };
      }
      state.version++;
      audits.push({ actorId, runId: run.id, action: "feedback" });
      return { state, audits, feedback: { actorId, runId: run.id, ratings: action.feedback }, value: { view: view() } };
    }).catch((error) => { if (error instanceof GrammarSnapshotTooLargeError) return { error: "GRAMMAR_TOO_LARGE" as const }; throw error; });
    if ("error" in result) {
      if (result.error === "GRAMMAR_TOO_LARGE") return Response.json({ error: { code: "GRAMMAR_TOO_LARGE", message: "The selected language sources are too large. Select fewer sources or ask your caretaker to reduce their size.", requestId: context.requestId, retryable: false } }, { status: 413, headers: { "cache-control": "no-store", "x-request-id": context.requestId, "x-content-type-options": "nosniff" } });
      if (result.error !== "GRAMMAR_CAPACITY") return apiError(result.error, context.requestId);
      return Response.json({ error: { code: "GRAMMAR_CAPACITY", message: "This language's generation library has reached its storage limit. Contact the server administrator for help.", requestId: context.requestId, retryable: false } }, { status: 409, headers: { "cache-control": "no-store", "x-request-id": context.requestId, "x-content-type-options": "nosniff" } });
    }
    if (result.work) {
      const { runId, input } = result.work;
      const indexedCompute: GrammarCompute = compute ?? (async (snapshot, progress) => {
        const documents = snapshot.options.sources.documents ? snapshot.sources.filter(({ source }) => source.kind === "documents" && (source.attachment || source.textPreview?.trim())) : [];
        if (documents.length) {
          validateGrammarDocumentSize(documents);
          try { snapshot = { ...snapshot, documentIndex: await indexService(context.runtime).retrieval(projectId, documents) }; }
          catch (error) {
            const reason = error instanceof DocumentIndexingError ? ({ not_configured: "configuration", authentication: "authentication", rate_limit: "rateLimit", timeout: "timeout",
              unsupported_file: "documentsNotReady", invalid_file: "documentsNotReady", interrupted: "documentsNotReady", missing: "documentsNotReady", provider: "documentSearch" } as const)[error.code] : "storage";
            throw new GrammarEngineError("documents", { reason });
          }
        }
        return computeGrammar(snapshot, progress);
      });
      schedule(() => executeGrammarRun(store, projectId, runId, input, indexedCompute));
    }
    if (result.download) {
      const { run, language } = result.download;
      const content = format === "docx" ? lessonDocx(run.output!, language, run.options.readerLanguage) : Buffer.from(JSON.stringify(run.output, null, 2));
      return new Response(new Uint8Array(content), { headers: { "content-type": format === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${grammarFilename(run, language, format as "json" | "docx")}"`, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-request-id": context.requestId,
        "set-cookie": buildSessionCookie(auth.cookieValue, auth.session.expiresAt, { secure: context.runtime.secureCookies }) } });
    }
    return responseWithAuthenticatedSession(result.view, auth, result.work ? 202 : 200);
  });
}
