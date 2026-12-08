import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { VectorDeletePlan, VectorDeleteRequest, VectorStoreFile, VectorStoreSummary } from "../../lib/admin/vector-stores";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { readOpenAIConfig } from "../openai-config";

export class VectorStoreError extends Error {
  constructor(readonly code: "INVALID_REQUEST" | "CONFLICT" | "UPSTREAM_UNAVAILABLE") { super(code); }
}
const idPattern = /^vs_[A-Za-z0-9_-]{1,150}$/u;
const validId = (id: unknown): id is string => typeof id === "string" && idPattern.test(id);
const nonnegative = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
  return value;
};
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
  return value as Record<string, unknown>;
}
function parseStore(value: unknown): VectorStoreSummary {
  const item = record(value), files = record(item.file_counts);
  if (!validId(item.id) || (typeof item.name !== "string" && item.name !== null) || typeof item.status !== "string") throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
  return { id: item.id, name: item.name ?? "", status: item.status, createdAt: nonnegative(item.created_at), usageBytes: nonnegative(item.usage_bytes),
    files: { total: nonnegative(files.total), completed: nonnegative(files.completed), failed: nonnegative(files.failed), inProgress: nonnegative(files.in_progress), cancelled: nonnegative(files.cancelled) } };
}
function snapshot(stores: VectorStoreSummary[]) {
  return createHash("sha256").update(JSON.stringify([...stores].sort((a, b) => a.id.localeCompare(b.id)))).digest("hex");
}
type Audit = (entry: { actorId: string; operationId: string; scope: string; storeIds: string[]; outcome: string }) => Promise<void>;

type PendingPlan = VectorDeletePlan & { actorId: string; scope: VectorDeleteRequest["scope"]; fingerprint: string };

/** Uses only the fixed OpenAI endpoint; browser inputs never supply URLs or credentials. */
export class VectorStoreAdmin {
  private plans = new Map<string, PendingPlan>();
  constructor(private options: { apiKey: string; projectId?: string; organizationId?: string; fetch?: typeof fetch; audit?: Audit; now?: () => number }) {}
  private now() { return this.options.now?.() ?? Date.now(); }
  get configured() { return Boolean(this.options.apiKey.trim()); }
  private async request(path: string, method = "GET"): Promise<Record<string, unknown>> {
    if (!this.configured) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
    try {
      const response = await (this.options.fetch ?? fetch)(`https://api.openai.com/v1${path}`, {
        method, cache: "no-store", signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "OpenAI-Beta": "assistants=v2", ...(this.options.projectId ? { "OpenAI-Project": this.options.projectId } : {}), ...(this.options.organizationId ? { "OpenAI-Organization": this.options.organizationId } : {}) },
      });
      if (!response.ok) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
      return record(await response.json());
    } catch { throw new VectorStoreError("UPSTREAM_UNAVAILABLE"); }
  }
  private async pages(path: string): Promise<unknown[]> {
    const items: unknown[] = [];
    let after = "";
    const cursors = new Set<string>();
    for (let page = 0; page < 100; page++) {
      const result = await this.request(`${path}?limit=100&order=asc${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      if (!Array.isArray(result.data) || typeof result.has_more !== "boolean") throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
      items.push(...result.data);
      if (!result.has_more) return items;
      if (typeof result.last_id !== "string" || !result.last_id || cursors.has(result.last_id)) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
      after = result.last_id; cursors.add(after);
    }
    throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
  }
  async list() {
    const stores = (await this.pages("/vector_stores")).map(parseStore);
    return { stores, snapshot: snapshot(stores) };
  }
  async files(id: string): Promise<VectorStoreFile[]> {
    if (!validId(id)) throw new VectorStoreError("INVALID_REQUEST");
    return (await this.pages(`/vector_stores/${id}/files`)).map((value) => {
      const item = record(value);
      if (typeof item.id !== "string" || typeof item.status !== "string") throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
      return { id: item.id, status: item.status, createdAt: nonnegative(item.created_at), usageBytes: nonnegative(item.usage_bytes) };
    });
  }
  async prepare(input: VectorDeleteRequest, actorId: string): Promise<VectorDeletePlan> {
    if (!["id", "name", "all", "empty"].includes(input.scope) || typeof input.id !== "string" || typeof input.name !== "string" || typeof input.keepId !== "string" || typeof input.snapshot !== "string" || input.name.length > 1000 || (input.keepId && !validId(input.keepId))) throw new VectorStoreError("INVALID_REQUEST");
    let stores: VectorStoreSummary[];
    if (input.scope === "id") {
      if (!validId(input.id)) throw new VectorStoreError("INVALID_REQUEST");
      stores = [parseStore(await this.request(`/vector_stores/${input.id}`))];
    } else {
      const current = await this.list();
      if (input.snapshot !== current.snapshot) throw new VectorStoreError("CONFLICT");
      stores = current.stores.filter((store) => input.scope === "name" ? store.name === input.name && store.id !== input.keepId : input.scope === "empty" ? store.files.total === 0 : true);
      if (input.scope === "empty") {
        const checked: VectorStoreSummary[] = [];
        for (const store of stores) if ((await this.files(store.id)).length === 0) checked.push(store);
        stores = checked;
      }
    }
    if (!stores.length) throw new VectorStoreError("CONFLICT");
    const confirmation = input.scope === "id" ? `DELETE ${stores[0].id}` : input.scope === "name" ? `DELETE ${stores.length} STORES NAMED ${input.name || "(no name)"}` : input.scope === "all" ? "DELETE ALL VECTOR STORES" : "DELETE EMPTY VECTOR STORES";
    const plan: PendingPlan = { id: randomUUID(), confirmation, stores, expiresAt: new Date(this.now() + 10 * 60_000).toISOString(), actorId, scope: input.scope, fingerprint: snapshot(stores) };
    for (const [id, pending] of this.plans) if (Date.parse(pending.expiresAt) <= this.now()) this.plans.delete(id);
    if (this.plans.size >= 200) throw new VectorStoreError("CONFLICT");
    this.plans.set(plan.id, plan);
    return { id: plan.id, confirmation, stores, expiresAt: plan.expiresAt };
  }
  async remove(planId: string, confirmation: string, actorId: string): Promise<{ deleted: string[]; failed: string[] }> {
    const plan = this.plans.get(planId);
    if (!plan || plan.actorId !== actorId || Date.parse(plan.expiresAt) <= this.now()) throw new VectorStoreError("CONFLICT");
    if (confirmation !== plan.confirmation) throw new VectorStoreError("INVALID_REQUEST");
    // Consume before the first await: two concurrent submissions cannot execute the same plan.
    this.plans.delete(planId);
    const current: VectorStoreSummary[] = [];
    for (const store of plan.stores) current.push(parseStore(await this.request(`/vector_stores/${store.id}`)));
    if (snapshot(current) !== plan.fingerprint) throw new VectorStoreError("CONFLICT");
    if (plan.scope === "empty") for (const store of current) if ((await this.files(store.id)).length) throw new VectorStoreError("CONFLICT");
    const audit = async (outcome: string, ids: string[]) => this.options.audit?.({ actorId, operationId: planId, scope: plan.scope, storeIds: ids, outcome });
    await audit("started", current.map((store) => store.id));
    const deleted: string[] = [], failed: string[] = [];
    for (const store of current) {
      try {
        const result = await this.request(`/vector_stores/${store.id}`, "DELETE");
        if (result.deleted !== true || result.id !== store.id) throw new VectorStoreError("UPSTREAM_UNAVAILABLE");
        deleted.push(store.id);
        await audit("deleted", [store.id]);
      } catch { failed.push(store.id); }
    }
    await audit(failed.length ? "partial" : "complete", deleted);
    return { deleted, failed };
  }
}

const services = new WeakMap<LocalAuthRuntime, VectorStoreAdmin>();
export function vectorStoreAdmin(runtime: LocalAuthRuntime) {
  let service = services.get(runtime);
  if (!service) {
    const pool = runtime.persistence.persistent ? new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 2 }) : null;
    const audit: Audit = async (entry) => {
      if (pool) await pool.query("INSERT INTO dig4el_vector_store_audit (actor_id, operation_id, scope, store_ids, outcome) VALUES ($1,$2,$3,$4,$5)", [entry.actorId, entry.operationId, entry.scope, JSON.stringify(entry.storeIds), entry.outcome]);
    };
    service = new VectorStoreAdmin({ ...readOpenAIConfig(), audit });
    services.set(runtime, service);
  }
  return service;
}
