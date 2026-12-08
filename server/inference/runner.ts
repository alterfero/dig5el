import { inferenceStages, type InferenceProgress, type InferenceResult } from "../../lib/inference/model";
import type { WorkerInput } from "./input";
import type { InferenceStore } from "./store";

export type Compute = (input: WorkerInput, progress: (value: InferenceProgress) => Promise<void>) => Promise<InferenceResult>;
export class InferenceWorkerError extends Error { constructor(readonly code: "unavailable" | "failed") { super(code); } }

/** Long-lived Node deployment; corpus travels over stdin, never shell arguments. */
export const computeWithPython: Compute = (input, progress) => new Promise((resolve, reject) => {
  // Python is supplied by the host, not the JS bundle. Loading this Node 22
  // built-in at runtime avoids tracing an arbitrary executable as a JS asset.
  // The fixed worker directory is included explicitly in next.config.ts.
  const { spawn } = process.getBuiltinModule("child_process");
  const executable = process.env.DIG4EL_INFERENCE_PYTHON || "python3";
  const child = spawn(executable, ["-B", "-u", "inference/worker.py"], {
    stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PYTHONHASHSEED: String(input.seed), OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  let buffer = "", result: InferenceResult | undefined, error: InferenceWorkerError | undefined;
  let pending = Promise.resolve();
  const timer = setTimeout(() => { error = new InferenceWorkerError("failed"); child.kill("SIGKILL"); }, 15 * 60_000);
  child.on("error", () => { clearTimeout(timer); reject(new InferenceWorkerError("unavailable")); });
  child.stdin.on("error", () => { /* The process close/error event reports broken pipes. */ });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 32 * 1024 * 1024) { error = new InferenceWorkerError("failed"); child.kill("SIGKILL"); return; }
    let boundary;
    while ((boundary = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 1);
      try {
        const message = JSON.parse(line);
        if (message.type === "progress" && inferenceStages.includes(message.stage)) {
          const { stage, cycle, iteration, parameters, discovery } = message;
          pending = pending.then(() => progress({ stage, cycle, iteration, parameters, discovery }));
          void pending.catch(() => { error = new InferenceWorkerError("failed"); child.kill("SIGKILL"); });
        } else if (message.type === "result") result = message.result;
        else if (message.type === "error") error = new InferenceWorkerError(message.code === "unavailable" ? "unavailable" : "failed");
      } catch { error = new InferenceWorkerError("failed"); child.kill("SIGKILL"); }
    }
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    void pending.then(() => code === 0 && result && !error ? resolve(result) : reject(error ?? new InferenceWorkerError("failed")), reject);
  });
  child.stdin.end(JSON.stringify(input));
});

// The v1 value graph is large. Serialize workers per Node process; queued
// requests keep their heartbeat and visible queued stage while awaiting a slot.
let workerSlot = Promise.resolve();
export async function executeRun(store: InferenceStore, projectId: string, runId: string, input: WorkerInput, compute: Compute = computeWithPython) {
  const previous = workerSlot;
  let release!: () => void;
  workerSlot = new Promise<void>((resolve) => { release = resolve; });
  const update = (progress?: InferenceProgress) => store.transact(projectId, false, (state) => {
    if (state.run?.id !== runId || state.run.status !== "running") return { value: undefined };
    state.run.heartbeatAt = new Date().toISOString();
    if (progress) state.run.progress.push(progress);
    return { state, value: undefined };
  });
  const heartbeat = setInterval(() => { void update().catch(() => undefined); }, 10_000);
  try {
    await previous;
    const result = await compute(input, update);
    await store.transact(projectId, false, (state) => {
      if (state.run?.id !== runId || state.run.status !== "running") return { value: undefined };
      state.version++;
      state.run.status = "review";
      state.run.completedAt = new Date().toISOString();
      state.run.result = result;
      return { state, audit: { actorId: state.run.requestedBy, action: "complete" }, value: undefined };
    });
  } catch (error) {
    await store.transact(projectId, false, (state) => {
      if (state.run?.id !== runId || state.run.status !== "running") return { value: undefined };
      state.version++;
      state.run.status = "failed";
      state.run.error = error instanceof InferenceWorkerError ? error.code : "failed";
      return { state, audit: { actorId: state.run.requestedBy, action: "fail" }, value: undefined };
    });
  } finally { clearInterval(heartbeat); release(); }
}
