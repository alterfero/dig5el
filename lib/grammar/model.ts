/** The lesson/sketch workflow and output fields retained from DIG4EL v1. */
export const readerLanguages = ["English", "Bislama", "Chinese", "French", "German", "Indonesian", "Japanese", "Russian", "Spanish", "Swedish", "Tahitian"] as const;
export const sketchTopics = ["Simple verbal sentences", "Simple non-verbal sentences", "Agents and patients", "Marking system", "Nouns", "Personal Pronouns", "Verbs", "Adverbs", "Adjective", "Numerals", "Tense system", "Aspect system", "Negation", "Coordination", "Subordination", "References to things", "Expressing the position in time", "Expressing the position in space"] as const;
export type GrammarOptions = {
  format: "lesson" | "sketch";
  readerLanguage: typeof readerLanguages[number];
  audience: "Teenagers" | "Adults" | "Linguists";
  topic: string;
  sources: { parameters: boolean; cqs: boolean; pseudoGloss: boolean; documents: boolean; pairs: boolean };
  polish: boolean;
};
export const grammarStages = ["preparing", "parameters", "cqs", "documents", "pairs", "composing", "polishing", "saving", "complete"] as const;
export type GrammarStage = typeof grammarStages[number];
export type GrammarFailureReason = "configuration" | "authentication" | "rateLimit" | "quota" | "model" | "providerRequest" | "providerUnavailable" | "timeout" | "network" | "incomplete" | "refused" | "invalidResponse" | "invalidSelection" | "documentsNotReady" | "documentSearch" | "inputTooLarge" | "outputTooLarge" | "noEvidence" | "polishChangedExamples" | "storage" | "interrupted" | "unknown";
/** Safe diagnostics only: never provider error bodies, credentials or source text. */
export type GrammarFailure = { reason: GrammarFailureReason; stage: GrammarStage; providerRequestId?: string; httpStatus?: number };
export type GrammarExample = { target_sentence: string; source_sentence: string; description: string };
export type GrammarOutput = {
  title: string;
  introduction: string;
  sections: { focus: string; description: string | { description: string }; example?: GrammarExample | GrammarExample[]; examples?: GrammarExample[] }[];
  conclusion?: string;
  translation_drills?: { target: string; source: string }[];
  sources: { cqs?: string[]; documents?: string[]; pairs?: string[] };
  date: string;
  version: string;
};
export type GrammarFeedback = { errors: number; completeness: number; clarity: number; usefulness: number; confidence: number; comments: string };
export type GrammarRun = {
  id: string;
  requestedBy: string;
  options: GrammarOptions;
  status: "running" | "complete" | "failed";
  startedAt: string;
  heartbeatAt: string;
  completedAt: string | null;
  sharedAt: string | null;
  progress: { stage: GrammarStage; at: string }[];
  output: GrammarOutput | null;
  trace: Record<string, unknown>;
  error: "unavailable" | "failed" | "interrupted" | "documents" | "tooLarge" | null;
  failure?: GrammarFailure;
};
export type GrammarState = { version: number; runs: GrammarRun[] };
export type GrammarAvailability = { parameters: number; cqs: number; documents: number; pairs: number };
/** Computation and caretaker acceptance are separate steps. These counts describe
 * computed evidence, while availability contains only evidence ready to use. */
export type GrammarInferenceReadiness = {
  status: "missing" | "running" | "review" | "accepted" | "stale" | "failed";
  parameterCount: number;
  sentenceCount: number;
};
export type GrammarView = GrammarState & {
  availability: GrammarAvailability;
  inference: GrammarInferenceReadiness;
  topics: string[];
  canGenerate: boolean;
  canShare: boolean;
  administrator: boolean;
  configured: boolean;
  persistent: boolean;
};
export const emptyGrammarState = (): GrammarState => ({ version: 0, runs: [] });
