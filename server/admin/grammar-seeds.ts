import { Pool } from "pg";
import baseline from "../../data/admin/grammar-seeds.json";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { AdminValidationError } from "./errors";

export type GrammarSeeds = Record<string, { guidance: string }>;
export type SeedSnapshot = { seeds: GrammarSeeds; version: number };
export type SeedChange = { action: "save" | "rename" | "delete"; topic: string; guidance?: string; nextTopic?: string; overwrite?: boolean; confirmation?: string; version: number };

function validText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum && !value.includes("\0");
}

export function parseSeedChange(body: Record<string, unknown>): SeedChange {
  if (typeof body.action !== "string" || !["save", "rename", "delete"].includes(body.action) || !validText(body.topic, 200) || !Number.isSafeInteger(body.version) || Number(body.version) < 0) throw new AdminValidationError();
  const action = body.action as SeedChange["action"];
  const topic = (body.topic as string).trim();
  if (["__proto__", "prototype", "constructor"].includes(topic)) throw new AdminValidationError();
  if (action === "save" && (!validText(body.guidance, 100_000) || typeof body.overwrite !== "boolean")) throw new AdminValidationError();
  if (action === "rename" && (!validText(body.nextTopic, 200) || ["__proto__", "prototype", "constructor"].includes(body.nextTopic.trim()))) throw new AdminValidationError();
  if (action === "delete" && body.confirmation !== `delete ${topic}`) throw new AdminValidationError();
  return { ...body, action, topic, version: Number(body.version), nextTopic: typeof body.nextTopic === "string" ? body.nextTopic.trim() : undefined } as SeedChange;
}

export function changeSeeds(previous: SeedSnapshot, change: SeedChange): SeedSnapshot | null {
  if (previous.version !== change.version) return null;
  const seeds = structuredClone(previous.seeds);
  const exists = Object.hasOwn(seeds, change.topic);
  if (change.action === "save") {
    if (exists && !change.overwrite) return null;
    seeds[change.topic] = { guidance: change.guidance! };
  } else if (change.action === "rename") {
    if (!exists || Object.hasOwn(seeds, change.nextTopic!)) return null;
    seeds[change.nextTopic!] = seeds[change.topic];
    delete seeds[change.topic];
  } else if (change.action === "delete") {
    if (!exists) return null;
    delete seeds[change.topic];
  } else throw new AdminValidationError();
  return { seeds, version: previous.version + 1 };
}

export interface GrammarSeedStore {
  get(): Promise<SeedSnapshot>;
  change(input: SeedChange, actorId: string): Promise<SeedSnapshot | null>;
}
export class MemoryGrammarSeedStore implements GrammarSeedStore {
  snapshot: SeedSnapshot = { seeds: structuredClone(baseline), version: 0 };
  readonly audit: { actorId: string; action: string; topic: string; version: number }[] = [];
  async get() { return structuredClone(this.snapshot); }
  async change(input: SeedChange, actorId: string) {
    const saved = changeSeeds(this.snapshot, input);
    if (saved) { this.snapshot = saved; this.audit.push({ actorId, action: input.action, topic: input.topic, version: saved.version }); }
    return structuredClone(saved);
  }
}
export class PostgresGrammarSeedStore implements GrammarSeedStore {
  constructor(readonly pool: Pool) {}
  async get(): Promise<SeedSnapshot> {
    return (await this.pool.query("SELECT seeds, version FROM dig4el_grammar_seeds WHERE singleton = true")).rows[0] ?? { seeds: structuredClone(baseline), version: 0 };
  }
  async change(input: SeedChange, actorId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dig4el:grammar-seeds', 0))");
      const previous = (await client.query("SELECT seeds, version FROM dig4el_grammar_seeds WHERE singleton = true")).rows[0] ?? { seeds: structuredClone(baseline), version: 0 };
      const saved = changeSeeds(previous, input);
      if (!saved) { await client.query("ROLLBACK"); return null; }
      await client.query(`INSERT INTO dig4el_grammar_seeds (singleton, seeds, version) VALUES (true, $1, $2)
        ON CONFLICT (singleton) DO UPDATE SET seeds = EXCLUDED.seeds, version = EXCLUDED.version, updated_at = now()`, [JSON.stringify(saved.seeds), saved.version]);
      await client.query("INSERT INTO dig4el_grammar_seed_audit (actor_id, action, topic, version) VALUES ($1,$2,$3,$4)", [actorId, input.action, input.topic, saved.version]);
      await client.query("COMMIT");
      return saved;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
}
const stores = new WeakMap<LocalAuthRuntime, GrammarSeedStore>();
export function grammarSeedStore(runtime: LocalAuthRuntime): GrammarSeedStore {
  let store = stores.get(runtime);
  if (!store) {
    store = runtime.persistence.persistent ? new PostgresGrammarSeedStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 2 })) : new MemoryGrammarSeedStore();
    stores.set(runtime, store);
  }
  return store;
}
