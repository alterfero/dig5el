import { Pool } from "pg";
import type { DocumentIndexStatus } from "../../lib/contribute/document-index";

export type IndexedDocument = DocumentIndexStatus & {
  hash: string;
  filename: string;
  fileId: string | null;
  vectorStoreId: string | null;
  generation: string;
  lease: { token: string; until: number } | null;
  verifiedAt: number;
};
export type IndexState = {
  scope: string;
  vectorStoreId: string | null;
  storeLease: { token: string; until: number } | null;
  documents: Record<string, IndexedDocument>;
  cleanup: string[];
};
export const emptyIndexState = (): IndexState => ({ scope: "", vectorStoreId: null, storeLease: null, documents: {}, cleanup: [] });
export interface DocumentIndexStore {
  transact<T>(projectId: string, operation: (state: IndexState) => T): Promise<T>;
  projectIds(): Promise<string[]>;
}

/** Same atomic transitions as PostgreSQL, useful for local development and tests. */
export class MemoryDocumentIndexStore implements DocumentIndexStore {
  readonly states = new Map<string, IndexState>();
  private tail: Promise<unknown> = Promise.resolve();
  async projectIds() {
    await this.tail;
    return [...this.states].filter(([, state]) => Object.keys(state.documents).length || state.cleanup.length || state.vectorStoreId).map(([projectId]) => projectId);
  }
  transact<T>(projectId: string, operation: (state: IndexState) => T): Promise<T> {
    const work = this.tail.then(() => {
      const state = structuredClone(this.states.get(projectId) ?? emptyIndexState());
      const value = operation(state);
      this.states.set(projectId, state);
      return structuredClone(value);
    });
    this.tail = work.catch(() => undefined);
    return work;
  }
}

export class PostgresDocumentIndexStore implements DocumentIndexStore {
  constructor(readonly pool: Pool) {}
  async projectIds(): Promise<string[]> {
    const result = await this.pool.query(`SELECT project_id FROM dig4el_document_indexes
      WHERE state->'documents' <> '{}'::jsonb OR state->'cleanup' <> '[]'::jsonb OR state->>'vectorStoreId' IS NOT NULL
      ORDER BY project_id`);
    return result.rows.map((row) => row.project_id);
  }
  async transact<T>(projectId: string, operation: (state: IndexState) => T): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Provider calls never hold this transaction open. Locks also serialize
      // first creation and compare-and-swap leases across application instances.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`document-index:${projectId}`]);
      const previous = (await client.query("SELECT state FROM dig4el_document_indexes WHERE project_id=$1", [projectId])).rows[0]?.state as IndexState | undefined;
      const state = previous ?? emptyIndexState();
      const before = JSON.stringify(state);
      const value = operation(state);
      if (JSON.stringify(state) !== before) await client.query(`INSERT INTO dig4el_document_indexes(project_id,state) VALUES ($1,$2)
        ON CONFLICT (project_id) DO UPDATE SET state=EXCLUDED.state, updated_at=now()`, [projectId, JSON.stringify(state)]);
      await client.query("COMMIT");
      return value;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}
