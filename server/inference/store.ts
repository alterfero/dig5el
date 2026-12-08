import { Pool } from "pg";
import { emptyInferenceState, type InferenceState } from "../../lib/inference/model";
import { defaultLanguageSettings } from "../../lib/contribute/segmentation";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { contributionStore } from "../contribute/store";
import type { InputSnapshot } from "./input";
import { InMemoryAuthStore } from "../auth/memory-auth-store";
import { AdminNotFoundError } from "../admin/errors";

export type Change<T> = { value: T; state?: InferenceState; audit?: { actorId: string; action: "start" | "correct" | "accept" | "complete" | "fail" } };
export interface InferenceStore {
  transact<T>(projectId: string, includeRecords: boolean, operation: (state: InferenceState, input: InputSnapshot) => Change<T>): Promise<T>;
}

export class MemoryInferenceStore implements InferenceStore {
  readonly states = new Map<string, InferenceState>();
  readonly audit: { projectId: string; actorId: string; action: string; state: InferenceState }[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private runtime: LocalAuthRuntime) {}
  transact<T>(projectId: string, includeRecords: boolean, operation: (state: InferenceState, input: InputSnapshot) => Change<T>): Promise<T> {
    const work = this.tail.then(async () => {
      const sources = contributionStore(this.runtime);
      const list = (await sources.list(projectId)).filter((item) => item.kind === "questionnaires");
      const records = includeRecords ? await Promise.all(list.map((item) => sources.get(projectId, item.id))) : [];
      const project = await this.runtime.persistence.store.findLanguageProject(projectId);
      if (!project) throw new AdminNotFoundError("language_project");
      const input: InputSnapshot = { language: project.name,
        settings: await sources.settings(projectId), sources: list.map(({ id, version }) => ({ id, version })), records: records.filter((item) => item !== null) };
      if (!(this.runtime.persistence.store as InMemoryAuthStore).hasLanguageProject(projectId)) throw new AdminNotFoundError("language_project");
      const change = operation(structuredClone(this.states.get(projectId) ?? emptyInferenceState()), input);
      if (change.state) this.states.set(projectId, structuredClone(change.state));
      if (change.audit && change.state) this.audit.push({ projectId, ...change.audit, state: structuredClone(change.state) });
      return structuredClone(change.value);
    });
    this.tail = work.catch(() => undefined);
    return work;
  }
}

export class PostgresInferenceStore implements InferenceStore {
  constructor(readonly pool: Pool) {}
  async transact<T>(projectId: string, includeRecords: boolean, operation: (state: InferenceState, input: InputSnapshot) => Change<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Same lock as source/settings writes: snapshot, acceptance and source edits
      // are serialized, including first saves. Computation never holds this lock.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      const project = await client.query("SELECT name FROM dig4el_language_projects WHERE id = $1 AND deleted_at IS NULL", [projectId]);
      if (!project.rows[0]) throw new AdminNotFoundError("language_project");
      const settings = await client.query("SELECT segmentation, version FROM dig4el_contribution_settings WHERE project_id = $1", [projectId]);
      const sources = await client.query(`SELECT id, version${includeRecords ? ", payload, updated_at" : ""} FROM dig4el_contribution_sources WHERE project_id = $1 AND payload->>'kind' = 'questionnaires' ORDER BY updated_at, id`, [projectId]);
      const saved = await client.query("SELECT state FROM dig4el_inference WHERE project_id = $1", [projectId]);
      const input: InputSnapshot = { language: project.rows[0].name, settings: settings.rows[0] ?? defaultLanguageSettings(),
        sources: sources.rows.map(({ id, version }) => ({ id, version })),
        records: includeRecords ? sources.rows.map((row) => ({ source: row.payload, version: row.version, updatedAt: row.updated_at.toISOString() })) : [] };
      const change = operation(saved.rows[0]?.state ?? emptyInferenceState(), input);
      if (change.state) await client.query(`INSERT INTO dig4el_inference (project_id, state) VALUES ($1, $2)
        ON CONFLICT (project_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`, [projectId, JSON.stringify(change.state)]);
      if (change.audit && change.state) await client.query(`INSERT INTO dig4el_inference_audit (project_id, actor_id, action, state) VALUES ($1, $2, $3, $4)`, [projectId, change.audit.actorId, change.audit.action, JSON.stringify(change.state)]);
      await client.query("COMMIT");
      return change.value;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}

const stores = new WeakMap<LocalAuthRuntime, InferenceStore>();
export function inferenceStore(runtime: LocalAuthRuntime): InferenceStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent
      ? new PostgresInferenceStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 3 }))
      : new MemoryInferenceStore(runtime);
    stores.set(runtime, store);
  }
  return store;
}
