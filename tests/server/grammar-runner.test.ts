import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeGrammarRun } from "../../server/grammar/runner";
import { GrammarEngineError } from "../../server/grammar/errors";
import type { GrammarInput } from "../../server/grammar/engine";
import type { GrammarStore } from "../../server/grammar/store";
import type { GrammarOutput, GrammarRun, GrammarState } from "../../lib/grammar/model";

const options: GrammarRun["options"] = { format: "lesson", readerLanguage: "English", audience: "Adults", topic: "Expressing anger", polish: false, sources: { parameters: false, cqs: false, pseudoGloss: false, documents: false, pairs: true } };
const input: GrammarInput = { options, language: "Tahitian", sources: [], seeds: {}, acceptedKnowledge: null };
const output: GrammarOutput = { title: "Lesson", introduction: "Introduction", sections: [], sources: {}, date: "2026-12-07", version: "test" };
function fixture(failCompletion = false, failFailure = false) {
  const now = new Date().toISOString();
  let state: GrammarState = { version: 1, runs: [{ id: "run", requestedBy: "teacher", options, status: "running", startedAt: now, heartbeatAt: now, completedAt: null, sharedAt: null, progress: [{ stage: "preparing", at: now }], output: null, trace: { evidence: "preserved" }, error: null }] };
  const committed: GrammarState[] = [];
  const store: GrammarStore = { async transact(_project, _input, operation) {
    const change = operation(structuredClone(state), null);
    if (failCompletion && change.state?.runs[0].status === "complete") throw new Error("private database connection details");
    if (failFailure && change.state?.runs[0].status === "failed") throw new Error("private database query and source details");
    if (change.state) { state = structuredClone(change.state); committed.push(state); }
    return structuredClone(change.value);
  } };
  return { store, committed, run: () => state.runs[0] };
}
beforeEach(() => vi.stubEnv("DIG4EL_LOG_LEVEL", "silent"));
afterEach(() => vi.unstubAllEnvs());

describe("generation failure diagnostics and durable completion", () => {
  it("retains the failed stage and safe reason/reference without source or raw error text", async () => {
    const context = fixture();
    await executeGrammarRun(context.store, "project", "run", input, async (_input, progress) => {
      await progress("pairs");
      throw new GrammarEngineError("failed", { reason: "invalidSelection", providerRequestId: "req_provider123", httpStatus: 200 });
    });
    expect(context.run()).toMatchObject({ status: "failed", output: null, error: "failed", failure: { reason: "invalidSelection", stage: "pairs", providerRequestId: "req_provider123", httpStatus: 200 }, trace: { evidence: "preserved" } });
    expect(context.run().progress.some(({ stage }) => stage === "complete")).toBe(false);
  });
  it("never reports completion when final persistence fails, and explains the saving failure", async () => {
    const context = fixture(true);
    await executeGrammarRun(context.store, "project", "run", input, async (_input, progress) => {
      await progress("composing");
      await progress("complete"); // Older compute adapters cannot announce readiness early.
      return { output, trace: {} };
    });
    expect(context.run()).toMatchObject({ status: "failed", output: null, failure: { stage: "saving", reason: "storage" } });
    expect(context.committed.every((state) => state.runs[0].progress.every(({ stage }) => stage !== "complete"))).toBe(true);
    expect(JSON.stringify(context.run())).not.toContain("private database");
  });
  it("announces complete only in the transaction containing the saved output", async () => {
    const context = fixture();
    await executeGrammarRun(context.store, "project", "run", input, async () => ({ output, trace: {} }));
    expect(context.run()).toMatchObject({ status: "complete", output });
    expect(context.run().progress.map(({ stage }) => stage)).toEqual(["preparing", "saving", "complete"]);
    expect(context.committed.filter((state) => state.runs[0].progress.some(({ stage }) => stage === "complete")).every((state) => state.runs[0].output?.title === "Lesson")).toBe(true);
  });
  it("throws only a sanitized storage error when even failure persistence is unavailable", async () => {
    const context = fixture(true, true);
    const failure = await executeGrammarRun(context.store, "project", "run", input, async () => ({ output, trace: {} })).catch((error) => error);
    expect(failure).toBeInstanceOf(GrammarEngineError);
    expect(failure).toMatchObject({ message: "failed", code: "failed", details: { reason: "storage" } });
    expect(failure.cause).toBeUndefined();
    expect(JSON.stringify(failure)).not.toContain("private database");
    expect(failure.stack).not.toContain("private database");
    expect(context.committed.every((state) => state.runs[0].progress.every(({ stage }) => stage !== "complete"))).toBe(true);
  });
  it("rejects unsafe diagnostic references", () => {
    const error = new GrammarEngineError("failed", { reason: "network", providerRequestId: "Authorization: secret\n", httpStatus: 900 });
    expect(error.details).toEqual({ reason: "network" });
  });
});
