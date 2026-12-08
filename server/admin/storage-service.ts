import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { contributionStore, MemoryContributionStore, PostgresContributionStore } from "../contribute/store";
import { conceptNameStore } from "../contribute/concept-name-store";
import { inferenceStore, MemoryInferenceStore, PostgresInferenceStore } from "../inference/store";
import { emptyInferenceState } from "../../lib/inference/model";
import { emptyGrammarState } from "../../lib/grammar/model";
import { grammarStore, MemoryGrammarStore, PostgresGrammarStore } from "../grammar/store";
import { grammarSeedStore } from "./grammar-seeds";
import { AdminValidationError } from "./errors";
import { adminFileStore, parentPath } from "./storage-store";

export type StorageEntry = { path: string; name: string; size: number; updatedAt: string | null; version: number; writable: boolean };
export type StorageDescriptor = StorageEntry & { read: () => Promise<Buffer> };
export type StorageIndex = { files: StorageDescriptor[]; directories: string[] };
export type StorageListing = { path: string; directories: { path: string; name: string }[]; files: StorageEntry[]; persistent: boolean };
export const maximumStorageFileBytes = 10 * 1024 * 1024;
export const maximumStorageArchiveBytes = 100 * 1024 * 1024;
export class StorageConflictError extends Error {}
export function validateStoragePath(value: unknown, writable = false): asserts value is string {
  if (typeof value !== "string" || Buffer.byteLength(value) > 1024 || value.includes("\\") || [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    || (value !== "" && value.split("/").some((part) => !part || part === "." || part === ".."))
    || (writable && (!value.startsWith("files/") || value.length <= 6))) throw new AdminValidationError();
}
function safeName(name: string) { return [...name].map((c) => c === "\\" || c === "/" || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? "_" : c).join("").replaceAll(/^\.+$/gu, "_") || "file"; }
function descriptor(path: string, size: number, version: number, updatedAt: string | null, read: () => Promise<Buffer>, writable = false): StorageDescriptor {
  return { path, name: path.split("/").at(-1)!, size, version, updatedAt, read, writable };
}
function jsonFile(path: string, value: unknown, version = 0, updatedAt: string | null = null): StorageDescriptor {
  const json = JSON.stringify(value, null, 2);
  return descriptor(path, Buffer.byteLength(json), version, updatedAt, async () => Buffer.from(json));
}
type SourceMetadata = { id: string; version: number; updatedAt: string; size: number; attachmentName: string | null; attachmentSize: number };
/** Lists names/sizes without transferring PostgreSQL source payloads or decoding attachments. */
export async function sourceMetadata(store: ReturnType<typeof contributionStore>, projectId: string): Promise<SourceMetadata[]> {
  if (store instanceof PostgresContributionStore) {
    const result = await store.pool.query(`SELECT id, version, updated_at, octet_length(payload::text) AS size,
      payload->'attachment'->>'name' AS attachment_name,
      COALESCE(length(payload->'attachment'->>'base64') * 3 / 4 - CASE WHEN payload->'attachment'->>'base64' LIKE '%==' THEN 2 WHEN payload->'attachment'->>'base64' LIKE '%=' THEN 1 ELSE 0 END, 0) AS attachment_size
      FROM dig4el_contribution_sources WHERE project_id=$1 ORDER BY id`, [projectId]);
    return result.rows.map((row) => ({ id: row.id, version: row.version, updatedAt: row.updated_at.toISOString(), size: row.size, attachmentName: row.attachment_name, attachmentSize: row.attachment_size }));
  }
  if (!(store instanceof MemoryContributionStore)) throw new Error("Unsupported contribution persistence");
  return [...store.records.entries()].filter(([key]) => key.startsWith(`${projectId}/`)).map(([, record]) => {
    const attachment = record.source.attachment; const encoded = attachment?.base64 ?? "";
    return { id: record.source.id, version: record.version, updatedAt: record.updatedAt, size: Buffer.byteLength(JSON.stringify(record.source)), attachmentName: attachment?.name ?? null,
      attachmentSize: encoded.length * 3 / 4 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0) };
  });
}
export async function sourceContent(store: ReturnType<typeof contributionStore>, projectId: string, item: SourceMetadata, original: boolean) {
  if (store instanceof PostgresContributionStore) {
    const result = await store.pool.query(`SELECT ${original ? "payload->'attachment'->>'base64'" : "payload::text"} AS content FROM dig4el_contribution_sources WHERE project_id=$1 AND id=$2 AND version=$3`, [projectId, item.id, item.version]);
    if (!result.rows[0] || typeof result.rows[0].content !== "string") throw new StorageConflictError();
    return Buffer.from(result.rows[0].content, original ? "base64" : "utf8");
  }
  const record = await store.get(projectId, item.id);
  if (!record || record.version !== item.version) throw new StorageConflictError();
  return original ? Buffer.from(record.source.attachment!.base64, "base64") : Buffer.from(JSON.stringify(record.source));
}
/** Scope-selective metadata; root navigation never reads corpus payloads. Secrets are never indexed. */
export async function storageIndex(runtime: LocalAuthRuntime, actorId: string, path: string, mode: "list" | "file" | "backup"): Promise<StorageIndex> {
  validateStoragePath(path);
  const files: StorageDescriptor[] = []; const directories = new Set(["files", "languages", "configuration"]);
  const wanted = (candidate: string) => mode === "backup" || (mode === "file" ? candidate === path : parentPath(candidate) === path);
  if (mode === "backup" || path === "files" || path.startsWith("files/")) {
    const managed = adminFileStore(runtime);
    for (const item of await managed.metadata()) {
      const parts = item.path.split("/"); for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join("/"));
      if (wanted(item.path)) files.push(descriptor(item.path, item.size, item.version, item.updatedAt, async () => { const current = await managed.get(item.path); if (!current || current.version !== item.version) throw new StorageConflictError(); return current.content; }, true));
    }
  }
  if (wanted("configuration/concept-names.json")) files.push(jsonFile("configuration/concept-names.json", await conceptNameStore(runtime).list()));
  if (wanted("configuration/grammar-seeds.json")) files.push(jsonFile("configuration/grammar-seeds.json", await grammarSeedStore(runtime).get()));
  if (mode === "backup" || path === "languages" || path.startsWith("languages/")) {
    for (const { project } of await runtime.persistence.store.listAccessibleLanguageProjects(actorId, true)) {
      const prefix = `languages/${safeName(project.name)} (${project.id})`; directories.add(prefix);
      if (mode !== "backup" && path !== prefix && !path.startsWith(`${prefix}/`)) continue;
      const sources = contributionStore(runtime);
      if (wanted(`${prefix}/project.json`)) files.push(jsonFile(`${prefix}/project.json`, { project, members: await runtime.persistence.store.listProjectMemberships(project.id) }, 0, project.updatedAt.toISOString()));
      if (wanted(`${prefix}/settings.json`)) files.push(jsonFile(`${prefix}/settings.json`, await sources.settings(project.id)));
      if (wanted(`${prefix}/inference.json`)) {
        const inference = inferenceStore(runtime); const filePath = `${prefix}/inference.json`;
        if (inference instanceof PostgresInferenceStore) {
          const row = (await inference.pool.query("SELECT octet_length(state::text) AS size, (state->>'version')::int AS version, updated_at FROM dig4el_inference WHERE project_id=$1", [project.id])).rows[0];
          if (!row) files.push(jsonFile(filePath, emptyInferenceState()));
          else files.push(descriptor(filePath, row.size, row.version, row.updated_at.toISOString(), async () => {
            const current = (await inference.pool.query("SELECT state::text AS content FROM dig4el_inference WHERE project_id=$1 AND state->>'version'=$2", [project.id, String(row.version)])).rows[0];
            if (!current) throw new StorageConflictError(); return Buffer.from(current.content);
          }));
        } else if (inference instanceof MemoryInferenceStore) { const state = inference.states.get(project.id) ?? emptyInferenceState(); files.push(jsonFile(filePath, state, state.version, state.run?.heartbeatAt ?? null)); }
      }
      if (["grammar.json", "grammar-feedback.json", "grammar-audit.json"].some((name) => wanted(`${prefix}/${name}`))) {
        const grammar = grammarStore(runtime);
        if (wanted(`${prefix}/grammar.json`)) {
          const filePath = `${prefix}/grammar.json`;
          if (grammar instanceof PostgresGrammarStore) {
            const row = (await grammar.pool.query("SELECT octet_length(state::text) AS size, (state->>'version')::int AS version, updated_at FROM dig4el_grammar WHERE project_id=$1", [project.id])).rows[0];
            if (!row) files.push(jsonFile(filePath, emptyGrammarState()));
            else files.push(descriptor(filePath, row.size, row.version, row.updated_at.toISOString(), async () => {
              const current = (await grammar.pool.query("SELECT state::text AS content FROM dig4el_grammar WHERE project_id=$1 AND state->>'version'=$2", [project.id, String(row.version)])).rows[0];
              if (!current) throw new StorageConflictError(); return Buffer.from(current.content);
            }));
          } else if (grammar instanceof MemoryGrammarStore) {
            const state = grammar.states.get(project.id) ?? emptyGrammarState();
            files.push(jsonFile(filePath, state, state.version, state.runs.at(-1)?.heartbeatAt ?? null));
          }
        }
        if (wanted(`${prefix}/grammar-feedback.json`)) {
          const feedback = grammar instanceof PostgresGrammarStore
            ? (await grammar.pool.query("SELECT run_id,actor_id,ratings,updated_at FROM dig4el_grammar_feedback WHERE project_id=$1 ORDER BY updated_at,run_id,actor_id", [project.id])).rows
            : grammar instanceof MemoryGrammarStore ? [...grammar.feedback.values()].filter((entry) => entry.projectId === project.id) : [];
          files.push(jsonFile(`${prefix}/grammar-feedback.json`, feedback));
        }
        if (wanted(`${prefix}/grammar-audit.json`)) {
          const audit = grammar instanceof PostgresGrammarStore
            ? (await grammar.pool.query("SELECT run_id,actor_id,action,version,occurred_at FROM dig4el_grammar_audit WHERE project_id=$1 ORDER BY id", [project.id])).rows
            : grammar instanceof MemoryGrammarStore ? grammar.audit.filter((entry) => entry.projectId === project.id) : [];
          files.push(jsonFile(`${prefix}/grammar-audit.json`, audit));
        }
      }
      for (const item of await sourceMetadata(sources, project.id)) {
        directories.add(`${prefix}/sources`);
        const sourcePath = `${prefix}/sources/${item.id}.json`;
        if (wanted(sourcePath)) files.push(descriptor(sourcePath, item.size, item.version, item.updatedAt, () => sourceContent(sources, project.id, item, false)));
        if (item.attachmentName !== null) {
          directories.add(`${prefix}/originals`);
          const attachmentPath = `${prefix}/originals/${item.id}_${safeName(item.attachmentName)}`;
          if (wanted(attachmentPath)) files.push(descriptor(attachmentPath, item.attachmentSize, item.version, item.updatedAt, () => sourceContent(sources, project.id, item, true)));
        }
      }
    }
  }
  return { files, directories: [...directories] };
}
export function storageListing(index: StorageIndex, path: string, persistent: boolean): StorageListing {
  return { path, directories: index.directories.filter((folder) => parentPath(folder) === path).sort().map((path) => ({ path, name: path.split("/").at(-1)! })),
    files: index.files.map(({ path, name, size, updatedAt, version, writable }) => ({ path, name, size, updatedAt, version, writable })).sort((a, b) => a.name.localeCompare(b.name)), persistent };
}
/** Checks metadata before file reads and enforces the limit again as files arrive. */
export async function readStorageArchive(files: StorageDescriptor[], direct: boolean) {
  const overhead = (path: string) => Buffer.byteLength(path) * 2 + 100;
  if (files.length > 10_000 || files.reduce((size, file) => size + file.size + overhead(direct ? file.name : file.path), 0) > maximumStorageArchiveBytes) throw new AdminValidationError();
  const output: { path: string; content: Buffer }[] = []; let size = 0;
  for (const file of files) { const path = direct ? file.name : file.path; const content = await file.read(); size += content.length + overhead(path); if (size > maximumStorageArchiveBytes) throw new AdminValidationError(); output.push({ path, content }); }
  return output;
}
