export const inferenceStages = ["queued", "knowledge", "observations", "priors", "discovery", "agent", "observationUpdate", "knownValues", "propagation", "complete"] as const;
export type InferenceStage = typeof inferenceStages[number];
export type Corrections = Record<string, string>;
export type InferenceParameter = {
  id: string;
  name: string;
  origin: "Known" | "Observed" | "Inferred";
  knownFrom: "WALS" | "Grambank" | "Caretaker" | null;
  values: { id: string; name: string; probability: number }[];
  winner: string;
  confidence: number;
  entropy: number;
  locked: boolean;
  history: Record<string, number>[];
};
export type Observation = {
  parameter: string;
  counts: Record<string, number>;
  evidence: { value: string; count: number; examples: { sourceId: string; rowId: string; reference: string; translation: string; context: unknown }[] }[];
};
export type InferenceResult = {
  parameters: InferenceParameter[];
  observations: Observation[];
  discovery: { observed: number; knownWals: number; knownGrambank: number; corrected: number; strongValues: number; candidates: number; parameters: number };
  sentences: { source_english: string; target_raw: string; alterlingua: string; comment: string }[];
};
export type InferenceProgress = { stage: InferenceStage; cycle?: number; iteration?: number; parameters?: number; discovery?: InferenceResult["discovery"] };
export type InferenceRun = {
  id: string;
  status: "running" | "review" | "accepted" | "failed";
  inputFingerprint: string;
  corrections: Corrections;
  seed: number;
  requestedBy: string;
  startedAt: string;
  heartbeatAt: string;
  completedAt: string | null;
  acceptedAt: string | null;
  acceptedBy: string | null;
  acceptedResult: { sentences: InferenceResult["sentences"]; grammar_priors: { Parameter: string; Origin: string; Winner: string; Confidence: number; "Examples by value": Record<string, never> }[] } | null;
  inputs: { engineVersion: string; sources: { id: string; version: number }[]; settingsVersion: number };
  progress: InferenceProgress[];
  result: InferenceResult | null;
  error: "unavailable" | "failed" | "interrupted" | null;
};
export type InferenceState = { version: number; corrections: Corrections; run: InferenceRun | null };
export type InferenceView = InferenceState & { dataCurrent: boolean; upToDate: boolean; dcqCount: number; caretaker: boolean; persistent: boolean };
export function emptyInferenceState(): InferenceState { return { version: 0, corrections: {}, run: null }; }

/** Manual edits become hard evidence; approval can also retain an edit without propagating it yet. */
export function correctedParameters(parameters: InferenceParameter[], corrections: Corrections): InferenceParameter[] {
  return parameters.map((parameter) => {
    const winner = corrections[parameter.name];
    return winner ? { ...parameter, origin: "Known", knownFrom: "Caretaker", winner, confidence: 100, entropy: 0, locked: true,
      values: parameter.values.map((value) => ({ ...value, probability: value.id === winner ? 1 : 0 })) } : parameter;
  });
}
