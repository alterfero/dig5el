import { Pool } from "pg";
import type { LocalAuthRuntime } from "../auth/auth-runtime";

export type ManagedFile = { path: string; content: Buffer; version: number; updatedAt: string };
export type FileVersion = { path: string; version: number };
export type ManagedFileMetadata = Omit<ManagedFile, "content"> & { size: number };
export interface AdminFileStore {
  list(): Promise<ManagedFile[]>;
  metadata(): Promise<ManagedFileMetadata[]>;
  get(path: string): Promise<ManagedFile | null>;
  put(path: string, content: Buffer, version: number, actorId: string): Promise<boolean>;
  remove(files: FileVersion[], actorId: string, folder?: string): Promise<boolean>;
}
export class MemoryAdminFileStore implements AdminFileStore {
  readonly files = new Map<string, ManagedFile>();
  readonly audit: { path: string; version: number; actorId: string; action: string }[] = [];
  async list() { return [...this.files.values()].map((f) => ({ ...f, content: Buffer.from(f.content) })); }
  async metadata() { return [...this.files.values()].map(({ path, version, updatedAt, content }) => ({ path, version, updatedAt, size: content.length })); }
  async get(path: string) { const file = this.files.get(path); return file ? { ...file, content: Buffer.from(file.content) } : null; }
  async put(path: string, content: Buffer, version: number, actorId: string) {
    const previous = this.files.get(path);
    if ((previous?.version ?? 0) !== version) return false;
    if ([...this.files.keys()].some((key) => key.startsWith(`${path}/`) || path.startsWith(`${key}/`))) return false;
    const nextVersion = Math.max(version, ...this.audit.filter((f) => f.path === path).map((f) => f.version), 0) + 1;
    this.files.set(path, { path, content: Buffer.from(content), version: nextVersion, updatedAt: new Date().toISOString() });
    this.audit.push({ path, version: nextVersion, actorId, action: "save" });
    return true;
  }
  async remove(files: FileVersion[], actorId: string, folder?: string) {
    const current = [...this.files.values()];
    if (folder !== undefined && current.filter((f) => parentPath(f.path) === folder).length !== files.length) return false;
    if (files.some((f) => this.files.get(f.path)?.version !== f.version || (folder !== undefined && parentPath(f.path) !== folder))) return false;
    for (const f of files) { this.files.delete(f.path); this.audit.push({ ...f, actorId, action: "delete" }); }
    return true;
  }
}
export function parentPath(path: string) { return path.split("/").slice(0, -1).join("/"); }
export class PostgresAdminFileStore implements AdminFileStore {
  constructor(readonly pool: Pool) {}
  async metadata(): Promise<ManagedFileMetadata[]> {
    const result = await this.pool.query("SELECT path, octet_length(content) AS size, version, updated_at FROM dig4el_admin_files ORDER BY path");
    return result.rows.map((row) => ({ path: row.path, size: row.size, version: row.version, updatedAt: row.updated_at.toISOString() }));
  }
  async get(path: string): Promise<ManagedFile | null> {
    const result = await this.pool.query("SELECT path, content, version, updated_at FROM dig4el_admin_files WHERE path=$1", [path]);
    const row = result.rows[0]; return row ? { path, content: row.content, version: row.version, updatedAt: row.updated_at.toISOString() } : null;
  }
  async list(): Promise<ManagedFile[]> {
    const result = await this.pool.query("SELECT path, content, version, updated_at FROM dig4el_admin_files ORDER BY path");
    return result.rows.map((row) => ({ path: row.path, content: row.content, version: row.version, updatedAt: row.updated_at.toISOString() }));
  }
  async put(path: string, content: Buffer, version: number, actorId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dig4el-admin-files', 0))");
      const paths = (await client.query("SELECT path FROM dig4el_admin_files")).rows as { path: string }[];
      if (paths.some(({ path: key }) => key.startsWith(`${path}/`) || path.startsWith(`${key}/`))) { await client.query("ROLLBACK"); return false; }
      const result = version === 0
        ? await client.query("INSERT INTO dig4el_admin_files (path, content, version, updated_by) VALUES ($1,$2,(SELECT COALESCE(max(version),0)+1 FROM dig4el_admin_file_audit WHERE path=$1),$3) ON CONFLICT DO NOTHING RETURNING version", [path, content, actorId])
        : await client.query("UPDATE dig4el_admin_files SET content=$2, version=version+1, updated_by=$3, updated_at=now() WHERE path=$1 AND version=$4 RETURNING version", [path, content, actorId, version]);
      if (!result.rows[0]) { await client.query("ROLLBACK"); return false; }
      await client.query("INSERT INTO dig4el_admin_file_audit (path, action, version, actor_id) VALUES ($1,'save',$2,$3)", [path, result.rows[0].version, actorId]);
      await client.query("COMMIT"); return true;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async remove(files: FileVersion[], actorId: string, folder?: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dig4el-admin-files', 0))");
      const current = (await client.query("SELECT path, version FROM dig4el_admin_files")).rows as FileVersion[];
      if ((folder !== undefined && current.filter((f) => parentPath(f.path) === folder).length !== files.length)
        || files.some((f) => !current.some((c) => c.path === f.path && c.version === f.version) || (folder !== undefined && parentPath(f.path) !== folder))) {
        await client.query("ROLLBACK"); return false;
      }
      for (const f of files) {
        await client.query("DELETE FROM dig4el_admin_files WHERE path=$1", [f.path]);
        await client.query("INSERT INTO dig4el_admin_file_audit (path, action, version, actor_id) VALUES ($1,'delete',$2,$3)", [f.path, f.version, actorId]);
      }
      await client.query("COMMIT"); return true;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}
const stores = new WeakMap<LocalAuthRuntime, AdminFileStore>();
export function adminFileStore(runtime: LocalAuthRuntime): AdminFileStore {
  let store = stores.get(runtime);
  if (!store) { store = runtime.persistence.persistent
    ? new PostgresAdminFileStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 2 })) : new MemoryAdminFileStore(); stores.set(runtime, store); }
  return store;
}
