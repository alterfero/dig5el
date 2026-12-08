import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { documentIndexActive, type DocumentIndexError, type DocumentIndexStatus, type DocumentIndexView, type DocumentRetrievalIndex } from "../../lib/contribute/document-index";
import type { SavedSource } from "../../lib/contribute/model";
import type { LocalAuthRuntime } from "../auth/auth-runtime";
import { readOpenAIConfig } from "../openai-config";
import { contributionStore } from "./store";
import { MemoryDocumentIndexStore, PostgresDocumentIndexStore, type DocumentIndexStore, type IndexedDocument, type IndexState } from "./document-index-store";

export class DocumentIndexingError extends Error {
  constructor(readonly code: DocumentIndexError) { super(code); }
}
class LostClaim extends Error {}
const leaseMs = 120_000;
const verificationMs = 60_000;
type Options = {
  apiKey: string; projectId?: string; organizationId?: string;
  fetch?: typeof fetch; now?: () => number; sleep?: (milliseconds: number) => Promise<void>;
  maximumPolls?: number;
  source: (projectId: string, sourceId: string) => Promise<SavedSource | null>;
  language: (projectId: string) => Promise<string | null>;
};
function publicStatus(doc: IndexedDocument): DocumentIndexStatus {
  const { status, error, updatedAt, startedAt, completedAt } = doc;
  return { status, error, updatedAt, startedAt, completedAt };
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DocumentIndexingError("provider");
  return value as Record<string, unknown>;
}
function id(value: unknown, kind: "file" | "vs") {
  if (typeof value !== "string" || !(kind === "file" ? /^file[-_][A-Za-z0-9_-]{1,150}$/u : /^vs_[A-Za-z0-9_-]{1,150}$/u).test(value)) throw new DocumentIndexingError("provider");
  return value;
}
function documentData(saved: SavedSource) {
  const { source } = saved;
  if (source.kind !== "documents" || (!source.attachment && !source.textPreview?.trim())) throw new DocumentIndexingError("invalid_file");
  const bytes = source.attachment ? Buffer.from(source.attachment.base64, "base64") : Buffer.from(source.textPreview!, "utf8");
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new DocumentIndexingError("invalid_file");
  const original = (source.attachment?.name || `${source.title || "document"}.txt`).split(/[\\/]/u).at(-1)!;
  const filename = `${source.id}-${[...original].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).slice(-180).join("")}`;
  const extension = filename.split(".").at(-1)?.toLowerCase();
  if (!extension || !["txt", "pdf", "docx"].includes(extension)) throw new DocumentIndexingError("unsupported_file");
  return { bytes, filename, mediaType: source.attachment?.mediaType || "text/plain", hash: createHash("sha256").update(extension).update(bytes).digest("hex") };
}

/** Persistent per-document progress with fenced leases; no provider work is done in a DB transaction. */
export class DocumentIndexService {
  private readonly scope: string;
  constructor(readonly store: DocumentIndexStore, private options: Options) {
    this.scope = createHash("sha256").update(JSON.stringify([options.apiKey, options.projectId ?? "", options.organizationId ?? ""])).digest("hex");
  }
  get configured() { return Boolean(this.options.apiKey.trim()); }
  private now() { return this.options.now?.() ?? Date.now(); }
  private stamp() { return new Date(this.now()).toISOString(); }
  private sleep(ms: number) { return this.options.sleep?.(ms) ?? new Promise<void>((resolve) => setTimeout(resolve, ms)); }
  private view(doc: IndexedDocument): DocumentIndexStatus {
    return this.configured || doc.status === "failed" ? publicStatus(doc) : { ...publicStatus(doc), status: "unavailable", error: "not_configured" };
  }
  private scopeState(state: IndexState) {
    if (!this.configured || state.scope === this.scope) return;
    // Never use or delete provider IDs from a different account/project scope.
    state.scope = this.scope; state.vectorStoreId = null; state.storeLease = null; state.cleanup = [];
    for (const doc of Object.values(state.documents)) {
      doc.fileId = null; doc.vectorStoreId = null; doc.lease = null; doc.generation = randomUUID();
      doc.status = "failed"; doc.error = "missing"; doc.updatedAt = this.stamp(); doc.completedAt = null;
    }
  }
  private expire(doc: IndexedDocument) {
    if (documentIndexActive(doc.status) && (doc.lease ? doc.lease.until < this.now() : Date.parse(doc.updatedAt) + leaseMs < this.now())) {
      doc.status = "failed"; doc.error = "interrupted"; doc.updatedAt = this.stamp(); doc.lease = null;
      doc.generation = randomUUID(); // Fence a worker which was paused beyond its lease.
    }
  }
  private async request(path: string, method = "GET", body?: unknown): Promise<Record<string, unknown>> {
    if (!this.configured) throw new DocumentIndexingError("not_configured");
    try {
      const form = body instanceof FormData;
      const response = await (this.options.fetch ?? fetch)(`https://api.openai.com/v1${path}`, {
        method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000),
        headers: { Authorization: `Bearer ${this.options.apiKey.trim()}`, ...(form || body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(this.options.projectId ? { "OpenAI-Project": this.options.projectId } : {}), ...(this.options.organizationId ? { "OpenAI-Organization": this.options.organizationId } : {}) },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      });
      if (method === "DELETE" && response.status === 404) return { deleted: true };
      if (!response.ok) throw new DocumentIndexingError(response.status === 401 || response.status === 403 ? "authentication" : response.status === 429 ? "rate_limit" : response.status === 404 ? "missing" : response.status === 400 || response.status === 413 ? "invalid_file" : "provider");
      // These endpoints return small metadata objects, not document content.
      if (!response.body) throw new DocumentIndexingError("provider");
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 1024 * 1024) { await reader.cancel(); throw new DocumentIndexingError("provider"); }
          chunks.push(chunk.value);
        }
      } finally { reader.releaseLock(); }
      return record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch (error) {
      if (error instanceof DocumentIndexingError) throw error;
      throw new DocumentIndexingError(error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name) ? "timeout" : "provider");
    }
  }
  async queue(projectId: string, saved: SavedSource, options: { retry?: boolean } = {}): Promise<DocumentIndexStatus> {
    if (saved.source.kind !== "documents") throw new DocumentIndexingError("invalid_file");
    let problem: DocumentIndexError | null = null;
    let data: Pick<ReturnType<typeof documentData>, "hash" | "filename">;
    try { data = documentData(saved); }
    catch (error) {
      problem = error instanceof DocumentIndexingError ? error.code : "invalid_file";
      data = { hash: createHash("sha256").update(JSON.stringify(saved.source.attachment ?? saved.source.textPreview ?? "")).digest("hex"), filename: saved.source.attachment?.name ?? "document.txt" };
    }
    return this.store.transact(projectId, (state) => {
      this.scopeState(state);
      const previous = state.documents[saved.source.id];
      if (previous) this.expire(previous);
      if (previous?.hash === data.hash) {
        if (!options.retry || documentIndexActive(previous.status) || previous.status === "ready") return this.view(previous);
        previous.generation = randomUUID(); previous.lease = null; previous.updatedAt = this.stamp(); previous.startedAt = null; previous.completedAt = null;
        previous.status = problem ? "failed" : this.configured ? "queued" : "unavailable"; previous.error = problem ?? (this.configured ? null : "not_configured");
        return this.view(previous);
      }
      if (previous?.fileId) state.cleanup.push(`/files/${previous.fileId}`);
      const doc: IndexedDocument = { hash: data.hash, filename: data.filename, fileId: null, vectorStoreId: null, generation: randomUUID(), lease: null, verifiedAt: 0,
        status: problem ? "failed" : this.configured ? "queued" : "unavailable", error: problem ?? (this.configured ? null : "not_configured"), updatedAt: this.stamp(), startedAt: null, completedAt: null };
      state.documents[saved.source.id] = doc;
      return this.view(doc);
    });
  }
  private async update(projectId: string, sourceId: string, generation: string, token: string, change: (doc: IndexedDocument) => void) {
    const ok = await this.store.transact(projectId, (state) => {
      const doc = state.documents[sourceId];
      if (state.scope !== this.scope || !doc || doc.generation !== generation || doc.lease?.token !== token || doc.lease.until < this.now()) return false;
      change(doc); doc.updatedAt = this.stamp(); if (doc.lease) doc.lease.until = this.now() + leaseMs;
      return true;
    });
    if (!ok) throw new LostClaim();
  }
  private async invalidateStore(projectId: string, vectorStoreId: string) {
    await this.store.transact(projectId, (state) => {
      if (state.scope !== this.scope || state.vectorStoreId !== vectorStoreId) return;
      state.vectorStoreId = null;
      for (const doc of Object.values(state.documents)) {
        if (doc.vectorStoreId !== vectorStoreId) continue;
        doc.vectorStoreId = null;
        if (doc.status === "ready") { doc.status = "failed"; doc.error = "missing"; doc.updatedAt = this.stamp(); doc.completedAt = null; }
      }
    });
  }
  private async ensureStore(projectId: string, heartbeat: () => Promise<void>): Promise<string> {
    for (let attempt = 0; attempt < 65; attempt++) {
      await heartbeat();
      const choice = await this.store.transact(projectId, (state) => {
        if (state.scope !== this.scope) throw new LostClaim();
        if (state.vectorStoreId) return { id: state.vectorStoreId, token: null };
        if (state.storeLease && state.storeLease.until > this.now()) return { id: null, token: null };
        const token = randomUUID(); state.storeLease = { token, until: this.now() + leaseMs };
        return { id: null, token };
      });
      if (choice.id) {
        try {
          const existing = await this.request(`/vector_stores/${choice.id}`);
          if (existing.status === "expired") throw new DocumentIndexingError("missing");
          if (existing.id !== choice.id) throw new DocumentIndexingError("provider");
          return choice.id;
        } catch (error) {
          if (!(error instanceof DocumentIndexingError) || error.code !== "missing") throw error;
          await this.invalidateStore(projectId, choice.id); continue;
        }
      }
      if (!choice.token) { await this.sleep(2000); continue; }
      let created: string | null = null;
      try {
        const language = await this.options.language(projectId);
        if (!language) throw new DocumentIndexingError("missing");
        created = id((await this.request("/vector_stores", "POST", { name: `${language}_documents`, metadata: { dig4el_project_id: projectId, purpose: "reference_documents_v2" } })).id, "vs");
        const accepted = await this.store.transact(projectId, (state) => {
          if (state.scope !== this.scope || state.storeLease?.token !== choice.token) return false;
          state.vectorStoreId = created; state.storeLease = null; return true;
        });
        if (accepted) return created;
        await this.enqueueCleanup(projectId, `/vector_stores/${created}`);
        throw new LostClaim();
      } catch (error) {
        await this.store.transact(projectId, (state) => { if (state.scope === this.scope && state.storeLease?.token === choice.token) state.storeLease = null; });
        throw error;
      }
    }
    throw new DocumentIndexingError("timeout");
  }
  private checkFile(value: Record<string, unknown>, fileId: string) {
    if (value.id !== fileId) throw new DocumentIndexingError("provider");
    if (value.status === "completed") return true;
    if (value.status === "in_progress") return false;
    if (value.status === "failed" || value.status === "cancelled") {
      const code = value.last_error && typeof value.last_error === "object" ? (value.last_error as Record<string, unknown>).code : null;
      throw new DocumentIndexingError(code === "unsupported_file" || code === "invalid_file" ? code : "provider");
    }
    throw new DocumentIndexingError("provider");
  }
  async run(projectId: string, sourceId: string): Promise<void> {
    const claimed = await this.store.transact(projectId, (state) => {
      this.scopeState(state); const doc = state.documents[sourceId];
      if (!doc || doc.status !== "queued" || doc.lease) return null;
      if (!this.configured) { doc.status = "unavailable"; doc.error = "not_configured"; return null; }
      const token = randomUUID(); doc.lease = { token, until: this.now() + leaseMs }; doc.status = "uploading"; doc.startedAt = this.stamp(); doc.updatedAt = this.stamp();
      return { doc: structuredClone(doc), token };
    });
    if (!claimed) return;
    const { doc, token } = claimed;
    const change = (mutate: (current: IndexedDocument) => void) => this.update(projectId, sourceId, doc.generation, token, mutate);
    const send = async (path: string, method = "GET", body?: unknown) => { await change(() => undefined); return this.request(path, method, body); };
    let newlyUploaded: string | null = null;
    try {
      const saved = await this.options.source(projectId, sourceId);
      if (!saved) throw new DocumentIndexingError("missing");
      const data = documentData(saved);
      if (data.hash !== doc.hash) throw new DocumentIndexingError("missing");
      const vectorStoreId = await this.ensureStore(projectId, () => change(() => undefined));
      let fileId = doc.fileId;
      if (fileId) {
        try { await send(`/files/${fileId}`); }
        catch (error) { if (!(error instanceof DocumentIndexingError) || error.code !== "missing") throw error; fileId = null; }
      }
      if (!fileId) {
        await change(() => undefined);
        const form = new FormData(); form.set("purpose", "assistants");
        form.set("file", new Blob([new Uint8Array(data.bytes)], { type: data.mediaType }), doc.filename);
        fileId = id((await send("/files", "POST", form)).id, "file"); newlyUploaded = fileId;
        await change((current) => { current.fileId = fileId; }); newlyUploaded = null;
      }
      await change((current) => { current.status = "indexing"; current.vectorStoreId = vectorStoreId; });
      let indexed: Record<string, unknown> | null = null;
      try { indexed = await send(`/vector_stores/${vectorStoreId}/files/${fileId}`); }
      catch (error) { if (!(error instanceof DocumentIndexingError) || error.code !== "missing") throw error; }
      // Failed ingestion must be reattached; retrying an in-progress file resumes polling.
      if (indexed?.status === "failed" || indexed?.status === "cancelled") {
        await send(`/vector_stores/${vectorStoreId}/files/${fileId}`, "DELETE"); indexed = null;
      }
      if (!indexed) indexed = await send(`/vector_stores/${vectorStoreId}/files`, "POST", { file_id: fileId, attributes: { source_id: sourceId, content_hash: doc.hash }, chunking_strategy: { type: "auto" } });
      const deadline = this.now() + 5 * 60_000;
      for (let attempt = 0; ; attempt++) {
        await change(() => undefined);
        if (this.checkFile(indexed, fileId)) break;
        if (attempt >= (this.options.maximumPolls ?? 90) || this.now() > deadline) throw new DocumentIndexingError("timeout");
        await this.sleep(2000);
        indexed = await send(`/vector_stores/${vectorStoreId}/files/${fileId}`);
      }
      // A deletion or replacement after upload cannot publish a stale ready state.
      const latest = await this.options.source(projectId, sourceId);
      if (!latest || documentData(latest).hash !== doc.hash) throw new DocumentIndexingError("missing");
      await change((current) => { current.status = "ready"; current.error = null; current.completedAt = this.stamp(); current.verifiedAt = this.now(); current.lease = null; });
    } catch (error) {
      if (newlyUploaded) await this.enqueueCleanup(projectId, `/files/${newlyUploaded}`);
      if (!(error instanceof LostClaim)) {
        const code = error instanceof DocumentIndexingError ? error.code : "provider";
        try { await change((current) => { current.status = code === "not_configured" || code === "authentication" ? "unavailable" : "failed"; current.error = code; current.lease = null; current.completedAt = null; }); }
        catch (cause) { if (!(cause instanceof LostClaim)) throw cause; }
      }
    } finally { await this.cleanup(projectId); }
  }
  private async verify(projectId: string, sourceId: string, doc: IndexedDocument) {
    let error: DocumentIndexError | null = null;
    try {
      if (!doc.vectorStoreId || !doc.fileId) throw new DocumentIndexingError("missing");
      if (!this.checkFile(await this.request(`/vector_stores/${doc.vectorStoreId}/files/${doc.fileId}`), doc.fileId)) throw new DocumentIndexingError("interrupted");
    } catch (cause) { error = cause instanceof DocumentIndexingError ? cause.code : "provider"; }
    await this.store.transact(projectId, (state) => {
      const current = state.documents[sourceId];
      if (state.scope !== this.scope || current?.generation !== doc.generation || current.status !== "ready") return;
      current.verifiedAt = this.now();
      if (error) { current.status = error === "not_configured" || error === "authentication" ? "unavailable" : "failed"; current.error = error; current.completedAt = null; current.updatedAt = this.stamp(); }
    });
    if (error) throw new DocumentIndexingError(error);
  }
  async list(projectId: string, sourceIds?: string[]): Promise<DocumentIndexView> {
    if (sourceIds) {
      const available = new Set(sourceIds);
      const candidates = await this.store.transact(projectId, (state) => {
        this.scopeState(state);
        return Object.entries(state.documents).filter(([sourceId]) => !available.has(sourceId)).map(([sourceId, doc]) => ({ sourceId, generation: doc.generation }));
      });
      // The caller's source list may predate a concurrent save. Confirm absence
      // against storage and fence the generation before retiring any resources.
      const absent: typeof candidates = [];
      for (const candidate of candidates) if (!await this.options.source(projectId, candidate.sourceId)) absent.push(candidate);
      await this.store.transact(projectId, (state) => {
        if (state.scope !== this.scope) return;
        for (const { sourceId, generation } of absent) {
          const doc = state.documents[sourceId];
          if (!doc || doc.generation !== generation) continue;
          if (doc.fileId) state.cleanup.push(`/files/${doc.fileId}`);
          delete state.documents[sourceId];
        }
        this.retireEmptyStore(state);
      });
    }
    const pending = await this.store.transact(projectId, (state) => {
      this.scopeState(state);
      for (const doc of Object.values(state.documents)) this.expire(doc);
      return Object.entries(state.documents).filter(([, doc]) => this.configured && doc.status === "ready" && doc.verifiedAt + verificationMs <= this.now());
    });
    // Individual failures are recorded, never turn an entire document list into an error.
    for (let offset = 0; offset < pending.length; offset += 4) await Promise.allSettled(pending.slice(offset, offset + 4).map(([sourceId, doc]) => this.verify(projectId, sourceId, doc)));
    return this.store.transact(projectId, (state) => ({ configured: this.configured, documents: Object.fromEntries(Object.entries(state.documents).map(([sourceId, doc]) => [sourceId, this.view(doc)])) }));
  }
  async retrieval(projectId: string, sources: SavedSource[]): Promise<DocumentRetrievalIndex> {
    if (!this.configured) throw new DocumentIndexingError("not_configured");
    const entries = await this.store.transact(projectId, (state) => {
      this.scopeState(state);
      return sources.map((saved) => {
        const doc = state.documents[saved.source.id];
        if (doc) this.expire(doc);
        if (!doc || doc.hash !== documentData(saved).hash || doc.status !== "ready" || !doc.fileId || !doc.vectorStoreId || doc.vectorStoreId !== state.vectorStoreId) throw new DocumentIndexingError("missing");
        return { sourceId: saved.source.id, doc };
      });
    });
    if (!entries.length) throw new DocumentIndexingError("missing");
    for (const entry of entries) await this.verify(projectId, entry.sourceId, entry.doc);
    for (const entry of entries) {
      const latest = await this.options.source(projectId, entry.sourceId);
      if (!latest || documentData(latest).hash !== entry.doc.hash) throw new DocumentIndexingError("missing");
    }
    await this.store.transact(projectId, (state) => {
      if (state.scope !== this.scope || entries.some(({ sourceId, doc }) => {
        const current = state.documents[sourceId];
        return !current || current.status !== "ready" || current.generation !== doc.generation || current.fileId !== doc.fileId || current.vectorStoreId !== state.vectorStoreId;
      })) throw new DocumentIndexingError("missing");
    });
    return { vectorStoreId: entries[0].doc.vectorStoreId!, files: entries.map(({ sourceId, doc }) => ({ sourceId, fileId: doc.fileId!, filename: doc.filename })) };
  }
  private async enqueueCleanup(projectId: string, path: string) {
    await this.store.transact(projectId, (state) => { if (state.scope === this.scope && !state.cleanup.includes(path)) state.cleanup.push(path); });
  }
  private async cleanup(projectId: string) {
    if (!this.configured) return;
    const paths = await this.store.transact(projectId, (state) => state.scope === this.scope ? [...state.cleanup] : []);
    for (const path of paths) {
      try {
        if ((await this.request(path, "DELETE")).deleted !== true) continue;
        await this.store.transact(projectId, (state) => { if (state.scope === this.scope) state.cleanup = state.cleanup.filter((item) => item !== path); });
      } catch { /* Durable cleanup is retried on the next indexing or removal operation. */ }
    }
  }
  /** Retry durable provider cleanup, suitable for a scheduled after-response job. */
  async sweep(projectId: string) { await this.cleanup(projectId); }
  private retireEmptyStore(state: IndexState) {
    if (Object.keys(state.documents).length) return;
    if (state.vectorStoreId) state.cleanup.push(`/vector_stores/${state.vectorStoreId}`);
    state.vectorStoreId = null; state.storeLease = null;
  }
  async remove(projectId: string, sourceId: string): Promise<void> {
    await this.store.transact(projectId, (state) => {
      this.scopeState(state); const doc = state.documents[sourceId];
      if (doc?.fileId) state.cleanup.push(`/files/${doc.fileId}`);
      delete state.documents[sourceId];
      this.retireEmptyStore(state);
    });
    await this.cleanup(projectId);
  }
  async removeProject(projectId: string): Promise<void> {
    await this.store.transact(projectId, (state) => {
      this.scopeState(state);
      for (const doc of Object.values(state.documents)) if (doc.fileId) state.cleanup.push(`/files/${doc.fileId}`);
      state.documents = {}; this.retireEmptyStore(state);
    });
    await this.cleanup(projectId);
  }
  /** Administrative reconciliation recovers deletion callbacks lost to a restart
   * and retries provider cleanup even though the project no longer has a page. */
  async sweepDeletedProjects(): Promise<void> {
    for (const projectId of await this.store.projectIds()) {
      if (!await this.options.language(projectId)) await this.removeProject(projectId);
    }
  }
}

const services = new WeakMap<LocalAuthRuntime, { config: string; service: DocumentIndexService; store: DocumentIndexStore }>();
export function indexService(runtime: LocalAuthRuntime): DocumentIndexService {
  const options = readOpenAIConfig(), config = JSON.stringify(options);
  let cached = services.get(runtime);
  if (!cached || cached.config !== config) {
    const store = cached?.store ?? (runtime.persistence.persistent ? new PostgresDocumentIndexStore(new Pool({ connectionString: runtime.config.databaseUrl!.toString(), max: 3 })) : new MemoryDocumentIndexStore());
    const service = new DocumentIndexService(store, { ...options, source: (projectId, sourceId) => contributionStore(runtime).get(projectId, sourceId), language: async (projectId) => (await runtime.persistence.store.findLanguageProject(projectId))?.name ?? null });
    cached = { config, store, service }; services.set(runtime, cached);
  }
  return cached.service;
}
