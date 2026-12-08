import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { InMemoryAuthStore } from "../auth/memory-auth-store";
import { contributionStore, MemoryContributionStore } from "../contribute/store";
import { inferenceStore, MemoryInferenceStore } from "../inference/store";
import { grammarStore, MemoryGrammarStore } from "../grammar/store";
import { emptyInferenceState, type InferenceState } from "../../lib/inference/model";
import { maintenanceConfirmation, type MaintenanceProject, type MaintenanceRequest } from "../../lib/admin-maintenance";
import { AdminAuthorizationError, AdminNotFoundError, AdminValidationError } from "./errors";

export class MaintenanceConflictError extends Error {}
type SourceVersion = { id: string; kind: string; rows: number; version: number };
type MemberVersion = { userId: string; role: string; caretaker: boolean; updatedAt: string };
type SnapshotInput = { id: string; name: string; sources: SourceVersion[]; state: InferenceState; settingsVersion: number; members: MemberVersion[]; grammar: { version: number; runs: number; running: boolean } };

function summarize(input: SnapshotInput): MaintenanceProject {
  const { sources, state } = input;
  const pairs = sources.filter((source) => source.kind === "pairs");
  const corrections = Object.keys(state.corrections).length;
  const snapshot = createHash("sha256").update(JSON.stringify({
    id: input.id, name: input.name, sources: [...sources].sort((a, b) => a.id.localeCompare(b.id)),
    inferenceVersion: state.version, grammarVersion: input.grammar.version, settingsVersion: input.settingsVersion,
    members: [...input.members].sort((a, b) => a.userId.localeCompare(b.userId)),
  })).digest("hex");
  return {
    id: input.id, name: input.name, pairSources: pairs.length, pairs: pairs.reduce((total, source) => total + source.rows, 0),
    questionnaires: sources.filter((source) => source.kind === "questionnaires").length,
    documents: sources.filter((source) => source.kind === "documents").length,
    outputs: state.run ? 1 : 0, grammarRuns: input.grammar.runs, grammarRunning: input.grammar.running,
    corrections, running: state.run?.status === "running",
    empty: sources.length === 0 && state.run === null && corrections === 0 && input.grammar.runs === 0, snapshot,
  };
}

function verify(request: MaintenanceRequest, projects: MaintenanceProject[]): void {
  if (request.confirmation !== maintenanceConfirmation(request.action, projects)) throw new AdminValidationError();
  if (projects.some((project) => request.targets.find((target) => target.id === project.id)?.snapshot !== project.snapshot)) throw new MaintenanceConflictError();
  if (request.action === "deleteEmpty" && projects.some((project) => !project.empty)) throw new MaintenanceConflictError();
}

export interface MaintenanceStore {
  list(actorId: string): Promise<MaintenanceProject[]>;
  execute(request: MaintenanceRequest, actorId: string, requestId: string): Promise<void>;
}

/** Exposed audit array permits the same preservation checks as PostgreSQL. */
export class MemoryMaintenanceStore implements MaintenanceStore {
  readonly audit: { projectId: string; actorId: string; action: string; snapshot: MaintenanceProject; requestId: string }[] = [];
  constructor(private readonly runtime: LocalAuthRuntime) {}
  private get auth() { return this.runtime.persistence.store as InMemoryAuthStore; }
  private get sources() { return contributionStore(this.runtime) as MemoryContributionStore; }
  private get inference() { return inferenceStore(this.runtime) as MemoryInferenceStore; }
  private get grammar() { return grammarStore(this.runtime) as MemoryGrammarStore; }
  private snapshot(projectId: string): MaintenanceProject {
    const record = this.auth.maintenanceProject(projectId);
    if (!record) throw new AdminNotFoundError("language_project");
    const sources = [...this.sources.records.entries()].filter(([key]) => key.startsWith(`${projectId}/`)).map(([, saved]) => ({
      id: saved.source.id, kind: saved.source.kind, rows: saved.source.rows.length, version: saved.version,
    }));
    const grammar = this.grammar.states.get(projectId);
    return summarize({ id: record.project.id, name: record.project.name, sources,
      state: this.inference.states.get(projectId) ?? emptyInferenceState(), settingsVersion: this.sources.languageSettings.get(projectId)?.version ?? 0,
      grammar: { version: grammar?.version ?? 0, runs: grammar?.runs.length ?? 0, running: grammar?.runs.some((run) => run.status === "running") ?? false },
      members: record.members.map((member) => ({ userId: member.userId, role: member.role, caretaker: member.caretaker, updatedAt: member.updatedAt.toISOString() })),
    });
  }
  async list(actorId: string) {
    if (!await this.auth.isSystemAdministrator(actorId)) throw new AdminAuthorizationError();
    const projects = await this.auth.listAccessibleLanguageProjects(actorId, true);
    return projects.filter(({ project }) => this.auth.hasLanguageProject(project.id)).map(({ project }) => this.snapshot(project.id));
  }
  async execute(request: MaintenanceRequest, actorId: string, requestId: string) {
    if (!await this.auth.isSystemAdministrator(actorId)) throw new AdminAuthorizationError();
    // No await from snapshot validation through mutation: bulk deletion is atomic
    // with the other synchronous in-memory writes and worker completions.
    const projects = request.targets.map((target) => this.snapshot(target.id));
    verify(request, projects);
    for (const project of projects) {
      const deleting = request.action === "deleteProject" || request.action === "deleteEmpty";
      if (deleting || request.action === "resetPairs") {
        for (const [key, saved] of this.sources.records) {
          if (!key.startsWith(`${project.id}/`) || (!deleting && saved.source.kind !== "pairs")) continue;
          this.sources.records.delete(key);
          this.sources.audit.push({ projectId: project.id, sourceId: saved.source.id, actorId, version: saved.version + 1, action: "delete" });
        }
      }
      if (request.action === "resetOutputs") {
        const state = this.inference.states.get(project.id) ?? emptyInferenceState();
        this.inference.states.set(project.id, { ...state, version: state.version + 1, run: null });
      }
      if (deleting) {
        this.sources.languageSettings.delete(project.id);
        this.inference.states.delete(project.id);
        this.grammar.states.delete(project.id);
        this.auth.removeLanguageProjectForMaintenance(project.id);
      }
      this.audit.push({ projectId: project.id, actorId, action: request.action, snapshot: structuredClone(project), requestId });
    }
  }
}

async function requireAdministrator(client: PoolClient, actorId: string) {
  const result = await client.query(`SELECT a.user_id FROM dig4el_system_administrators a
    JOIN dig4el_auth_users u ON u.id = a.user_id WHERE a.user_id = $1 AND u.status = 'active'`, [actorId]);
  if (!result.rows.length) throw new AdminAuthorizationError();
}

async function databaseSnapshot(client: PoolClient, id: string): Promise<MaintenanceProject> {
  const project = await client.query("SELECT id, name FROM dig4el_language_projects WHERE id = $1 AND deleted_at IS NULL", [id]);
  if (!project.rows[0]) throw new AdminNotFoundError("language_project");
  const sources = await client.query(`SELECT id, version, payload->>'kind' AS kind, jsonb_array_length(payload->'rows') AS rows
    FROM dig4el_contribution_sources WHERE project_id = $1 ORDER BY id`, [id]);
  const state = await client.query("SELECT state FROM dig4el_inference WHERE project_id = $1", [id]);
  const grammar = (await client.query(`SELECT (state->>'version')::int AS version, jsonb_array_length(state->'runs') AS runs,
    EXISTS (SELECT 1 FROM jsonb_array_elements(state->'runs') r WHERE r->>'status' = 'running') AS running
    FROM dig4el_grammar WHERE project_id=$1`, [id])).rows[0] ?? { version: 0, runs: 0, running: false };
  const settings = await client.query("SELECT version FROM dig4el_contribution_settings WHERE project_id = $1", [id]);
  const members = await client.query(`SELECT user_id, role, caretaker, updated_at FROM dig4el_language_project_memberships WHERE project_id = $1 ORDER BY user_id`, [id]);
  return summarize({ ...project.rows[0], sources: sources.rows, state: state.rows[0]?.state ?? emptyInferenceState(), grammar, settingsVersion: settings.rows[0]?.version ?? 0,
    members: members.rows.map((member) => ({ userId: member.user_id, role: member.role, caretaker: member.caretaker, updatedAt: member.updated_at.toISOString() })),
  });
}

export class PostgresMaintenanceStore implements MaintenanceStore {
  constructor(readonly pool: Pool) {}
  async list(actorId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await requireAdministrator(client, actorId);
      const projects = await client.query("SELECT id FROM dig4el_language_projects WHERE deleted_at IS NULL ORDER BY name, id");
      const result: MaintenanceProject[] = [];
      for (const project of projects.rows) result.push(await databaseSnapshot(client, project.id));
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async execute(request: MaintenanceRequest, actorId: string, requestId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await requireAdministrator(client, actorId);
      // Same advisory locks as contribution settings/source and inference
      // writes, followed by roster row locks in a stable order.
      const ids = request.targets.map((target) => target.id).sort();
      for (const id of ids) await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [id]);
      await client.query("SELECT id FROM dig4el_language_projects WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
      const projects: MaintenanceProject[] = [];
      for (const target of request.targets) projects.push(await databaseSnapshot(client, target.id));
      verify(request, projects);
      for (const project of projects) {
        const deleting = request.action === "deleteProject" || request.action === "deleteEmpty";
        if (deleting || request.action === "resetPairs") {
          const removed = await client.query(`DELETE FROM dig4el_contribution_sources WHERE project_id = $1
            AND ($2 OR payload->>'kind' = 'pairs') RETURNING id, version`, [project.id, deleting]);
          for (const source of removed.rows) await client.query(`INSERT INTO dig4el_contribution_audit (source_id, project_id, actor_id, version, action)
            VALUES ($1,$2,$3,$4,'delete')`, [source.id, project.id, actorId, source.version + 1]);
        }
        if (request.action === "resetOutputs") {
          await client.query(`UPDATE dig4el_inference SET state = jsonb_set(jsonb_set(state, '{run}', 'null'::jsonb), '{version}',
            to_jsonb((state->>'version')::integer + 1)), updated_at = now() WHERE project_id = $1`, [project.id]);
        }
        if (deleting) {
          await client.query("DELETE FROM dig4el_inference WHERE project_id = $1", [project.id]);
          await client.query("DELETE FROM dig4el_grammar WHERE project_id = $1", [project.id]);
          await client.query("DELETE FROM dig4el_contribution_settings WHERE project_id = $1", [project.id]);
          await client.query("DELETE FROM dig4el_language_project_memberships WHERE project_id = $1", [project.id]);
          await client.query("UPDATE dig4el_language_projects SET deleted_at = now(), updated_at = now() WHERE id = $1", [project.id]);
        }
        await client.query(`INSERT INTO dig4el_maintenance_audit (project_id, actor_id, action, snapshot, request_id) VALUES ($1,$2,$3,$4,$5)`,
          [project.id, actorId, request.action, JSON.stringify(project), requestId]);
      }
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}

const stores = new WeakMap<LocalAuthRuntime, MaintenanceStore>();
export function maintenanceStore(runtime: LocalAuthRuntime): MaintenanceStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent
      ? new PostgresMaintenanceStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 3 }))
      : new MemoryMaintenanceStore(runtime);
    stores.set(runtime, store);
  }
  return store;
}
