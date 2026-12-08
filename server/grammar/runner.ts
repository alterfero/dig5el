import type { GrammarStage } from "../../lib/grammar/model";
import { computeGrammar, GrammarEngineError, type GrammarCompute, type GrammarInput } from "./engine";
import type { GrammarStore } from "./store";
import { AdminNotFoundError } from "../admin/errors";
import { createLogger } from "../logger";

/** Runs beyond the HTTP response; progress and completion live in shared storage. */
export async function executeGrammarRun(store: GrammarStore, projectId: string, runId: string, input: GrammarInput, compute: GrammarCompute = computeGrammar): Promise<void> {
  let stage: GrammarStage = "preparing";
  const logger = createLogger(process.env.DIG4EL_LOG_LEVEL);
  const update = (stage?: GrammarStage) => store.transact(projectId, "none", (state) => {
    const run = state.runs.find((item) => item.id === runId);
    if (!run || run.status !== "running") return { value: false };
    run.heartbeatAt = new Date().toISOString();
    if (stage && run.progress.at(-1)?.stage !== stage) { run.progress.push({ stage, at: run.heartbeatAt }); state.version++; }
    return { state, value: true };
  }).catch((error) => { if (error instanceof AdminNotFoundError) throw error; throw new GrammarEngineError("failed", { reason: "storage" }); });
  const heartbeat = setInterval(() => { void update().catch(() => undefined); }, 10_000);
  try {
    if (!await update()) return;
    const result = await compute(input, async (nextStage) => {
      // Completion is a database fact, never a model-reported progress event.
      stage = nextStage === "complete" ? "saving" : nextStage;
      if (!await update(stage)) throw new GrammarEngineError("interrupted");
    });
    stage = "saving";
    if (!await update(stage)) throw new GrammarEngineError("interrupted");
    if (Buffer.byteLength(JSON.stringify(result)) > 8 * 1024 * 1024) throw new GrammarEngineError("tooLarge", { reason: "outputTooLarge" });
    await store.transact(projectId, "none", (state) => {
      const run = state.runs.find((item) => item.id === runId);
      if (!run || run.status !== "running") return { value: undefined };
      state.version++;
      run.status = "complete";
      run.completedAt = run.heartbeatAt = new Date().toISOString();
      if (run.progress.at(-1)?.stage !== "complete") run.progress.push({ stage: "complete", at: run.completedAt });
      run.output = result.output;
      run.trace = { ...result.trace, evidence: run.trace.evidence };
      return { state, audits: [{ actorId: run.requestedBy, runId, action: "complete" }], value: undefined };
    });
  } catch (error) {
    // Deleting the whole language space is an explicit administrator action.
    // Its in-flight job must not recreate that space or report an orphan error.
    if (error instanceof AdminNotFoundError) return;
    const details = error instanceof GrammarEngineError ? error.details : { reason: stage === "saving" ? "storage" as const : "unknown" as const };
    logger.error("grammar.failed", { event: "grammar.failed", projectId, runId, stage, reason: details.reason,
      ...(details.providerRequestId ? { providerRequestId: details.providerRequestId } : {}), ...(details.httpStatus ? { upstreamStatus: details.httpStatus } : {}) });
    await store.transact(projectId, "none", (state) => {
      const run = state.runs.find((item) => item.id === runId);
      if (!run || run.status !== "running") return { value: undefined };
      state.version++;
      run.status = "failed";
      run.completedAt = run.heartbeatAt = new Date().toISOString();
      run.error = error instanceof GrammarEngineError ? error.code : "failed";
      run.failure = { ...details, stage };
      return { state, audits: [{ actorId: run.requestedBy, runId, action: "fail" }], value: undefined };
    }).catch((cause) => {
      if (!(cause instanceof AdminNotFoundError)) {
        logger.error("grammar.failure_persistence_failed", { event: "grammar.failure_persistence_failed", projectId, runId, stage });
        // The after-response scheduler may log thrown errors. Keep database
        // messages and connection/query details out of that fallback logger.
        throw new GrammarEngineError("failed", { reason: "storage" });
      }
    });
  } finally { clearInterval(heartbeat); }
}
