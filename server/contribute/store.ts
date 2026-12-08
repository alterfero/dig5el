import { Pool } from "pg";
import type { SavedSource, Source, SourceSummary } from "../../lib/contribute/model";
import { changeWordSegmentation, summarizeSource } from "../../lib/contribute/model";
import { defaultLanguageSettings, sameSegmentation, type LanguageSettings, type WordSegmentation } from "../../lib/contribute/segmentation";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { InMemoryAuthStore } from "../auth/memory-auth-store";
import { AdminNotFoundError } from "../admin/errors";

export interface ContributionStore {
  settings(projectId: string): Promise<LanguageSettings>;
  putSettings(projectId: string, segmentation: WordSegmentation, version: number, actorId: string): Promise<LanguageSettings | null>;
  list(projectId: string): Promise<SourceSummary[]>;
  get(projectId: string, id: string): Promise<SavedSource | null>;
  put(projectId: string, source: Source, version: number, actorId: string): Promise<SavedSource | null>;
  remove(projectId: string, id: string, version: number, actorId: string): Promise<boolean>;
}

export class MemoryContributionStore implements ContributionStore {
  constructor(private readonly projectExists?: (projectId: string) => boolean) {}
  private assertProject(projectId: string) {
    if (this.projectExists && !this.projectExists(projectId)) throw new AdminNotFoundError("language_project");
  }
  readonly records = new Map<string, SavedSource>();
  readonly languageSettings = new Map<string, LanguageSettings>();
  readonly settingsAudit: { projectId: string; actorId: string; version: number; segmentation: WordSegmentation }[] = [];
  readonly audit: { projectId: string; sourceId: string; actorId: string; version: number; action?: "delete" }[] = [];
  async settings(projectId: string) { return structuredClone(this.languageSettings.get(projectId) ?? defaultLanguageSettings()); }
  async putSettings(projectId: string, segmentation: WordSegmentation, version: number, actorId: string) {
    this.assertProject(projectId);
    const previous = this.languageSettings.get(projectId) ?? defaultLanguageSettings();
    if (previous.version !== version) return null;
    if (sameSegmentation(previous.segmentation, segmentation)) return structuredClone(previous);
    const settings = structuredClone({ segmentation, version: version + 1 });
    this.languageSettings.set(projectId, settings);
    this.settingsAudit.push(structuredClone({ projectId, actorId, ...settings }));
    for (const [key, record] of this.records) {
      if (!key.startsWith(`${projectId}/`)) continue;
      const updated = { source: changeWordSegmentation(record.source, settings.segmentation), version: record.version + 1, updatedAt: new Date().toISOString() };
      this.records.set(key, updated);
      this.audit.push({ projectId, sourceId: record.source.id, actorId, version: updated.version });
    }
    return structuredClone(settings);
  }
  async list(projectId: string) {
    return [...this.records.entries()].filter(([key]) => key.startsWith(`${projectId}/`)).map(([, record]) => summarizeSource(record));
  }
  async get(projectId: string, id: string) { return structuredClone(this.records.get(`${projectId}/${id}`) ?? null); }
  async put(projectId: string, source: Source, version: number, actorId: string) {
    this.assertProject(projectId);
    if (!sameSegmentation(source.wordSegmentation, (this.languageSettings.get(projectId) ?? defaultLanguageSettings()).segmentation)) return null;
    const key = `${projectId}/${source.id}`;
    const previous = this.records.get(key);
    if (!previous && this.audit.some((entry) => entry.sourceId === source.id && entry.action === "delete")) return null;
    if ((previous?.version ?? 0) !== version) return null;
    const result = { source: structuredClone(source), version: version + 1, updatedAt: new Date().toISOString() };
    this.records.set(key, result);
    this.audit.push({ projectId, sourceId: source.id, actorId, version: result.version });
    return structuredClone(result);
  }
  async remove(projectId: string, id: string, version: number, actorId: string) {
    this.assertProject(projectId);
    const key = `${projectId}/${id}`;
    const previous = this.records.get(key);
    if (!previous) return true; // Retrying a completed deletion is safe.
    if (previous.version !== version) return false;
    this.records.delete(key);
    this.audit.push({ projectId, sourceId: id, actorId, version: version + 1, action: "delete" });
    return true;
  }
}

export class PostgresContributionStore implements ContributionStore {
  constructor(readonly pool: Pool) {}
  async settings(projectId: string): Promise<LanguageSettings> {
    const result = await this.pool.query("SELECT segmentation, version FROM dig4el_contribution_settings WHERE project_id = $1", [projectId]);
    return result.rows[0] ?? defaultLanguageSettings();
  }
  async putSettings(projectId: string, segmentation: WordSegmentation, version: number, actorId: string): Promise<LanguageSettings | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize settings and source writes, including first saves in a space.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      const settingsResult = await client.query("SELECT segmentation, version FROM dig4el_contribution_settings WHERE project_id = $1", [projectId]);
      const previous: LanguageSettings = settingsResult.rows[0] ?? defaultLanguageSettings();
      if (previous.version !== version) { await client.query("ROLLBACK"); return null; }
      if (sameSegmentation(previous.segmentation, segmentation)) { await client.query("COMMIT"); return previous; }
      const settings = { segmentation, version: version + 1 };
      await client.query(`INSERT INTO dig4el_contribution_settings (project_id, segmentation, version, updated_by)
        VALUES ($1, $2, $3, $4) ON CONFLICT (project_id) DO UPDATE SET segmentation = EXCLUDED.segmentation,
        version = EXCLUDED.version, updated_by = EXCLUDED.updated_by, updated_at = now()`, [projectId, JSON.stringify(segmentation), settings.version, actorId]);
      await client.query("INSERT INTO dig4el_contribution_settings_audit (project_id, actor_id, version, segmentation) VALUES ($1,$2,$3,$4)", [projectId, actorId, settings.version, JSON.stringify(segmentation)]);
      const sources = await client.query("SELECT id, payload, version FROM dig4el_contribution_sources WHERE project_id = $1", [projectId]);
      for (const row of sources.rows) {
        const source = changeWordSegmentation(row.payload, segmentation);
        await client.query("UPDATE dig4el_contribution_sources SET payload = $2, version = version + 1, updated_by = $3, updated_at = now() WHERE id = $1", [row.id, JSON.stringify(source), actorId]);
        await client.query("INSERT INTO dig4el_contribution_audit (source_id, project_id, actor_id, version) VALUES ($1,$2,$3,$4)", [row.id, projectId, actorId, row.version + 1]);
      }
      await client.query("COMMIT");
      return settings;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async list(projectId: string): Promise<SourceSummary[]> {
    // Fetch only list fields, never attachments or complete corpora into the sidebar.
    const result = await this.pool.query(`SELECT id, version, updated_at,
      payload->>'kind' AS kind, payload->>'title' AS title, payload->>'author' AS author,
      payload->>'originKind' AS origin_kind,
      jsonb_array_length(payload->'rows') AS row_count,
      (SELECT count(*)::int FROM jsonb_array_elements(payload->'rows') r WHERE btrim(r->>'translation') <> '' AND btrim(r->>'reference') <> '') AS translated_count,
      (SELECT count(*)::int FROM jsonb_array_elements(payload->'rows') r WHERE EXISTS
        (SELECT 1 FROM jsonb_array_elements(r->'links') l WHERE jsonb_array_length(l->'words') > 0)) AS linked_count,
      (SELECT count(*)::int FROM jsonb_array_elements(payload->'rows') r WHERE r->>'checked' = 'true') AS checked_count
      FROM dig4el_contribution_sources WHERE project_id = $1 ORDER BY updated_at, id`, [projectId]);
    return result.rows.map((row) => ({ id: row.id, kind: row.kind, title: row.title, author: row.author, originKind: row.origin_kind, rowCount: row.row_count, translatedCount: row.translated_count, linkedCount: row.linked_count, checkedCount: row.checked_count, version: row.version, updatedAt: row.updated_at.toISOString() }));
  }
  async get(projectId: string, id: string): Promise<SavedSource | null> {
    const result = await this.pool.query("SELECT payload, version, updated_at FROM dig4el_contribution_sources WHERE project_id = $1 AND id = $2", [projectId, id]);
    const row = result.rows[0];
    return row ? { source: row.payload, version: row.version, updatedAt: row.updated_at.toISOString() } : null;
  }
  async put(projectId: string, source: Source, version: number, actorId: string): Promise<SavedSource | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      const settings = await client.query("SELECT segmentation FROM dig4el_contribution_settings WHERE project_id = $1", [projectId]);
      if (!sameSegmentation(source.wordSegmentation, settings.rows[0]?.segmentation)) { await client.query("ROLLBACK"); return null; }
      const result = version === 0
        ? await client.query(`INSERT INTO dig4el_contribution_sources (id, project_id, payload, version, created_by, updated_by)
          SELECT $1, $2, $3, 1, $4, $4 WHERE NOT EXISTS (SELECT 1 FROM dig4el_contribution_audit WHERE source_id = $1)
          ON CONFLICT (id) DO NOTHING RETURNING version, updated_at`, [source.id, projectId, JSON.stringify(source), actorId])
        : await client.query(`UPDATE dig4el_contribution_sources SET payload = $3, version = version + 1, updated_by = $4, updated_at = now()
          WHERE id = $1 AND project_id = $2 AND version = $5 RETURNING version, updated_at`, [source.id, projectId, JSON.stringify(source), actorId, version]);
      const row = result.rows[0];
      if (!row) { await client.query("ROLLBACK"); return null; }
      await client.query("INSERT INTO dig4el_contribution_audit (source_id, project_id, actor_id, version) VALUES ($1,$2,$3,$4)", [source.id, projectId, actorId, row.version]);
      await client.query("COMMIT");
      return { source, version: row.version, updatedAt: row.updated_at.toISOString() };
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async remove(projectId: string, id: string, version: number, actorId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      const previous = await client.query("SELECT version FROM dig4el_contribution_sources WHERE project_id = $1 AND id = $2", [projectId, id]);
      if (!previous.rows[0]) { await client.query("COMMIT"); return true; }
      if (previous.rows[0].version !== version) { await client.query("ROLLBACK"); return false; }
      await client.query("DELETE FROM dig4el_contribution_sources WHERE project_id = $1 AND id = $2", [projectId, id]);
      await client.query("INSERT INTO dig4el_contribution_audit (source_id, project_id, actor_id, version, action) VALUES ($1,$2,$3,$4,'delete')", [id, projectId, actorId, version + 1]);
      await client.query("COMMIT");
      return true;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}

const stores = new WeakMap<LocalAuthRuntime, ContributionStore>();
export function contributionStore(runtime: LocalAuthRuntime): ContributionStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent
      ? new PostgresContributionStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 3 }))
      : new MemoryContributionStore((projectId) => (runtime.persistence.store as InMemoryAuthStore).hasLanguageProject(projectId));
    stores.set(runtime, store);
  }
  return store;
}
