import { Pool } from "pg";
import baselineSeeds from "../../data/admin/grammar-seeds.json";
import { emptyGrammarState, type GrammarAvailability, type GrammarFeedback, type GrammarInferenceReadiness, type GrammarState } from "../../lib/grammar/model";
import { summarizeSource, type SavedSource, type SourceKind, type SourceSummary } from "../../lib/contribute/model";
import { defaultLanguageSettings, type LanguageSettings } from "../../lib/contribute/segmentation";
import type { InferenceState } from "../../lib/inference/model";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { InMemoryAuthStore } from "../auth/memory-auth-store";
import { AdminNotFoundError } from "../admin/errors";
import { grammarSeedStore, MemoryGrammarSeedStore, type SeedSnapshot } from "../admin/grammar-seeds";
import { contributionStore, MemoryContributionStore } from "../contribute/store";
import { fingerprint } from "../inference/input";
import { inferenceStore, MemoryInferenceStore } from "../inference/store";
import type { GrammarInput } from "./engine";

export type GrammarSnapshot = Omit<GrammarInput, "options"> & { availability: GrammarAvailability; inference: GrammarInferenceReadiness; evidence: { sources: { id: string; version: number }[]; inferenceRunId: string | null; seedsVersion: number } };
type Audit = { actorId: string; runId: string; action: "start" | "complete" | "fail" | "share" | "feedback" };
export type GrammarChange<T> = { value: T; state?: GrammarState; audits?: Audit[]; feedback?: { actorId: string; runId: string; ratings: GrammarFeedback } };
export type GrammarRead = "none" | "summary" | "full" | { kinds: SourceKind[] };
export class GrammarSnapshotTooLargeError extends Error {}
const maximumSnapshotBytes = 160 * 1024 * 1024;
const sourceKinds = (input: GrammarRead): SourceKind[] => typeof input === "object" ? input.kinds : input === "full" ? ["questionnaires", "pairs", "documents"] : [];
export interface GrammarStore {
  transact<T>(projectId: string, input: GrammarRead, operation: (state: GrammarState, snapshot: GrammarSnapshot | null) => GrammarChange<T>): Promise<T>;
}

function snapshot(language: string, settings: LanguageSettings, summaries: SourceSummary[], records: SavedSource[], documentCount: number, inference: InferenceState | null, seeds: SeedSnapshot): GrammarSnapshot {
  const dcqs = summaries.filter((source) => source.kind === "questionnaires");
  const run = inference?.run;
  const dataCurrent = !!run && run.inputFingerprint === fingerprint({ language, settings, sources: dcqs.map(({ id, version }) => ({ id, version })), records: [] });
  const current = run?.status === "accepted" && dataCurrent;
  const acceptedKnowledge = current ? run.acceptedResult : null;
  let status: GrammarInferenceReadiness["status"] = "missing";
  if (run?.status === "running" || run?.status === "failed") status = run.status;
  else if (run && (run.result || run.acceptedResult) && !dataCurrent) status = "stale";
  else if (current && acceptedKnowledge) status = "accepted";
  else if (run?.status === "review" && dataCurrent) status = "review";
  return {
    language, seeds: seeds.seeds, sources: records, acceptedKnowledge,
    inference: { status, parameterCount: run?.result?.parameters.length ?? run?.acceptedResult?.grammar_priors.length ?? 0,
      sentenceCount: run?.result?.sentences.length ?? run?.acceptedResult?.sentences.length ?? 0 },
    availability: { parameters: acceptedKnowledge?.grammar_priors.length ?? 0, cqs: acceptedKnowledge?.sentences.length ?? 0,
      documents: documentCount, pairs: summaries.filter((source) => source.kind === "pairs").reduce((count, source) => count + source.translatedCount, 0) },
    evidence: { sources: summaries.map(({ id, version }) => ({ id, version })), inferenceRunId: current ? inference!.run!.id : null, seedsVersion: seeds.version },
  };
}

export class MemoryGrammarStore implements GrammarStore {
  readonly states = new Map<string, GrammarState>();
  readonly audit: (Audit & { projectId: string; version: number })[] = [];
  readonly feedback = new Map<string, { projectId: string; actorId: string; runId: string; ratings: GrammarFeedback }>();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly runtime: LocalAuthRuntime) {}
  transact<T>(projectId: string, input: GrammarRead, operation: (state: GrammarState, snapshot: GrammarSnapshot | null) => GrammarChange<T>): Promise<T> {
    const work = this.tail.then(async () => {
      const project = await this.runtime.persistence.store.findLanguageProject(projectId);
      if (!project || !(this.runtime.persistence.store as InMemoryAuthStore).hasLanguageProject(projectId)) throw new AdminNotFoundError("language_project");
      // These in-memory maps are read in one synchronous turn so a source save
      // cannot interleave with an accepted-evidence snapshot.
      let data: GrammarSnapshot | null = null;
      if (input !== "none") {
        const sources = contributionStore(this.runtime) as MemoryContributionStore;
        const records = [...sources.records.entries()].filter(([key]) => key.startsWith(`${projectId}/`)).map(([, record]) => record)
          .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.source.id.localeCompare(b.source.id));
        const selected = records.filter(({ source }) => sourceKinds(input).includes(source.kind));
        if (selected.reduce((total, record) => total + Buffer.byteLength(JSON.stringify(record.source)), 0) > maximumSnapshotBytes) throw new GrammarSnapshotTooLargeError();
        data = snapshot(project.name, sources.languageSettings.get(projectId) ?? defaultLanguageSettings(), records.map(summarizeSource), selected,
          records.filter(({ source }) => source.kind === "documents" && (source.attachment || source.textPreview?.trim())).length,
          (inferenceStore(this.runtime) as MemoryInferenceStore).states.get(projectId) ?? null, (grammarSeedStore(this.runtime) as MemoryGrammarSeedStore).snapshot);
      }
      const change = operation(structuredClone(this.states.get(projectId) ?? emptyGrammarState()), structuredClone(data));
      if (change.state) this.states.set(projectId, structuredClone(change.state));
      for (const audit of change.audits ?? []) this.audit.push({ ...audit, projectId, version: change.state?.version ?? this.states.get(projectId)?.version ?? 0 });
      if (change.feedback) this.feedback.set(`${projectId}/${change.feedback.runId}/${change.feedback.actorId}`, structuredClone({ projectId, ...change.feedback }));
      return structuredClone(change.value);
    });
    this.tail = work.catch(() => undefined);
    return work;
  }
}

export class PostgresGrammarStore implements GrammarStore {
  constructor(readonly pool: Pool) {}
  async transact<T>(projectId: string, input: GrammarRead, operation: (state: GrammarState, snapshot: GrammarSnapshot | null) => GrammarChange<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Also taken by corpus, separator and inference writes. Provider calls
      // happen only after this snapshot transaction has committed.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      const project = (await client.query("SELECT name FROM dig4el_language_projects WHERE id=$1 AND deleted_at IS NULL", [projectId])).rows[0];
      if (!project) throw new AdminNotFoundError("language_project");
      const saved = (await client.query("SELECT state FROM dig4el_grammar WHERE project_id=$1", [projectId])).rows[0];
      let data: GrammarSnapshot | null = null;
      if (input !== "none") {
        const kinds = sourceKinds(input);
        if (kinds.length) {
          const size = (await client.query("SELECT COALESCE(sum(octet_length(payload::text)),0) AS bytes FROM dig4el_contribution_sources WHERE project_id=$1 AND payload->>'kind'=ANY($2::text[])", [projectId, kinds])).rows[0].bytes;
          if (Number(size) > maximumSnapshotBytes) throw new GrammarSnapshotTooLargeError();
        }
        const settings = (await client.query("SELECT segmentation, version FROM dig4el_contribution_settings WHERE project_id=$1", [projectId])).rows[0] ?? defaultLanguageSettings();
        const inference = (await client.query("SELECT state FROM dig4el_inference WHERE project_id=$1", [projectId])).rows[0]?.state ?? null;
        const seeds = (await client.query("SELECT seeds, version FROM dig4el_grammar_seeds WHERE singleton=true")).rows[0] ?? { seeds: baselineSeeds, version: 0 };
        const sources = await client.query(`SELECT id, version, updated_at, payload->>'kind' AS kind,
          (payload->'attachment' IS NOT NULL OR length(btrim(COALESCE(payload->>'textPreview',''))) > 0) AS has_document,
          (SELECT count(*)::int FROM jsonb_array_elements(payload->'rows') r WHERE btrim(r->>'translation') <> '' AND btrim(r->>'reference') <> '') AS translated_count
          , CASE WHEN payload->>'kind'=ANY($2::text[]) THEN payload ELSE NULL END AS payload
          FROM dig4el_contribution_sources WHERE project_id=$1 ORDER BY updated_at, id`, [projectId, kinds]);
        const summaries = sources.rows.map((row) => ({ id: row.id, version: row.version, kind: row.kind, translatedCount: row.translated_count })) as SourceSummary[];
        data = snapshot(project.name, settings, summaries, sources.rows.filter((row) => row.payload).map((row) => ({ source: row.payload, version: row.version, updatedAt: row.updated_at.toISOString() })),
          sources.rows.filter((row) => row.kind === "documents" && row.has_document).length, inference, seeds);
      }
      const change = operation(saved?.state ?? emptyGrammarState(), data);
      if (change.state) await client.query(`INSERT INTO dig4el_grammar (project_id,state) VALUES ($1,$2)
        ON CONFLICT (project_id) DO UPDATE SET state=EXCLUDED.state,updated_at=now()`, [projectId, JSON.stringify(change.state)]);
      for (const audit of change.audits ?? []) await client.query("INSERT INTO dig4el_grammar_audit (project_id,actor_id,run_id,action,version) VALUES ($1,$2,$3,$4,$5)", [projectId, audit.actorId, audit.runId, audit.action, change.state?.version ?? saved?.state.version ?? 0]);
      if (change.feedback) await client.query(`INSERT INTO dig4el_grammar_feedback (project_id,run_id,actor_id,ratings) VALUES ($1,$2,$3,$4)
        ON CONFLICT (project_id,run_id,actor_id) DO UPDATE SET ratings=EXCLUDED.ratings,updated_at=now()`, [projectId, change.feedback.runId, change.feedback.actorId, JSON.stringify(change.feedback.ratings)]);
      await client.query("COMMIT");
      return change.value;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}

const stores = new WeakMap<LocalAuthRuntime, GrammarStore>();
export function grammarStore(runtime: LocalAuthRuntime): GrammarStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent ? new PostgresGrammarStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 3 })) : new MemoryGrammarStore(runtime);
    stores.set(runtime, store);
  }
  return store;
}
