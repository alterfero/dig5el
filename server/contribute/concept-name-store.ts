import { Pool } from "pg";
import { conceptKey, defaultConceptNames, type ConceptName } from "../../lib/contribute/concept-names";
import type { LocalAuthRuntime } from "../auth/auth-runtime";

export interface ConceptNameStore {
  list(): Promise<ConceptName[]>;
  put(entry: ConceptName, actorId: string): Promise<ConceptName | null>;
}

function mergeNames(overrides: ConceptName[]): ConceptName[] {
  const entries = new Map(defaultConceptNames.map((entry) => [conceptKey(entry.concept), entry]));
  for (const entry of overrides) entries.set(conceptKey(entry.concept), entry);
  return [...entries.values()].sort((a, b) => a.concept.localeCompare(b.concept, "en"));
}

export class MemoryConceptNameStore implements ConceptNameStore {
  readonly entries = new Map<string, ConceptName>();
  async list() { return structuredClone(mergeNames([...this.entries.values()])); }
  async put(entry: ConceptName) {
    const key = conceptKey(entry.concept);
    const previous = this.entries.get(key);
    if ((previous?.version ?? 0) !== entry.version) return null;
    const saved = { ...entry, concept: previous?.concept ?? entry.concept, version: entry.version + 1 };
    this.entries.set(key, saved);
    return structuredClone(saved);
  }
}

export class PostgresConceptNameStore implements ConceptNameStore {
  constructor(readonly pool: Pool) {}
  async list(): Promise<ConceptName[]> {
    const result = await this.pool.query('SELECT concept, display_name AS "displayName", version FROM dig4el_concept_names');
    return mergeNames(result.rows);
  }
  async put(entry: ConceptName, actorId: string): Promise<ConceptName | null> {
    const result = entry.version === 0
      ? await this.pool.query(`INSERT INTO dig4el_concept_names (concept_key, concept, display_name, version, updated_by)
          VALUES ($1, $2, $3, 1, $4) ON CONFLICT (concept_key) DO NOTHING
          RETURNING concept, display_name AS "displayName", version`, [conceptKey(entry.concept), entry.concept, entry.displayName, actorId])
      : await this.pool.query(`UPDATE dig4el_concept_names SET display_name = $2, version = version + 1, updated_by = $3, updated_at = now()
          WHERE concept_key = $1 AND version = $4 RETURNING concept, display_name AS "displayName", version`, [conceptKey(entry.concept), entry.displayName, actorId, entry.version]);
    return result.rows[0] ?? null;
  }
}

const stores = new WeakMap<LocalAuthRuntime, ConceptNameStore>();
export function conceptNameStore(runtime: LocalAuthRuntime): ConceptNameStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent
      ? new PostgresConceptNameStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 2 }))
      : new MemoryConceptNameStore();
    stores.set(runtime, store);
  }
  return store;
}
