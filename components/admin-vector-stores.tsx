"use client";
import { useEffect, useState } from "react";
import type { VectorDeletePlan, VectorDeleteScope, VectorStoreFile, VectorStoreSummary } from "../lib/admin/vector-stores";
import { vectorStoreMessages } from "../i18n/admin-vector-stores";
import { useLocale } from "./locale-provider";

const endpoint = "/api/admin/vector-stores";
const pageSize = 20;
export function AdminVectorStores({ csrfToken, initialName = "", onStoresLoaded }: { csrfToken: string; initialName?: string; onStoresLoaded?: (stores: VectorStoreSummary[]) => void }) {
  const { locale } = useLocale(), c = vectorStoreMessages[locale];
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [stores, setStores] = useState<VectorStoreSummary[]>([]);
  const [snapshot, setSnapshot] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"error" | "conflict" | "invalid" | "forbidden" | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const [manual, setManual] = useState("");
  const [name, setName] = useState(initialName);
  const [keepId, setKeepId] = useState("");
  const [listing, setListing] = useState<{ id: string; files: VectorStoreFile[] } | null>(null);
  const [plan, setPlan] = useState<VectorDeletePlan | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [outcome, setOutcome] = useState<{ deleted: number; failed: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${endpoint}?status=1`, { cache: "no-store", credentials: "same-origin", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("status");
      const { data } = await response.json();
      if (!controller.signal.aborted) setConfigured(data.configured === true);
    }).catch(() => { if (!controller.signal.aborted) setError("error"); });
    return () => controller.abort();
  }, []);

  async function request(url: string, method = "GET", body?: unknown) {
    const response = await fetch(url, { method, cache: "no-store", credentials: "same-origin", ...(body === undefined ? {} : { headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken }, body: JSON.stringify(body) }) });
    if (!response.ok) { setError(response.status === 409 ? "conflict" : response.status === 400 ? "invalid" : response.status === 401 || response.status === 403 ? "forbidden" : "error"); throw new Error("request"); }
    return (await response.json()).data;
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setOutcome(null);
    try { await work(); } catch { setError((previous) => previous ?? "error"); }
    finally { setBusy(false); }
  }
  function refresh() {
    void run(async () => {
      const data = await request(endpoint);
      setConfigured(data.configured); setStores(data.stores ?? []); setSnapshot(data.snapshot ?? "");
      if (data.configured && Array.isArray(data.stores)) onStoresLoaded?.(data.stores);
      setPlan(null); setListing(null); setConfirmation(""); setSelected(data.stores?.[0]?.id ?? ""); setPage(0);
    });
  }
  function prepare(scope: VectorDeleteScope) {
    void run(async () => {
      setPlan(null); setConfirmation("");
      const data = await request(endpoint, "POST", { scope, id: effectiveId, name, keepId: keepId.trim(), snapshot });
      setPlan(data.plan);
    });
  }
  const effectiveId = manual.trim() || selected;
  const filtered = stores.filter((store) => `${store.id} ${store.name}`.toLowerCase().includes(query.trim().toLowerCase()));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const names = [...new Set(stores.map((store) => store.name))].sort();

  return <section className="admin-card admin-vector-stores" aria-label={c.title}>
    <div className="admin-card-heading"><div><h2>{c.title}</h2><p>{c.description}</p></div></div>
    {configured === false && <p role="status">{c.setup}</p>}
    {error && <p className="admin-error" role="alert">{c[error]}</p>}
    {busy && <p role="status">{c.loading}</p>}
    {outcome && <p role="status" className={outcome.failed ? "admin-error" : "admin-success"}>{outcome.failed ? c.partial : `${c.deleted}: ${outcome.deleted}`}</p>}
    <button className="admin-secondary-button" type="button" disabled={busy} onClick={refresh}>{c.refresh}</button>
    {configured !== false && <>
      {!snapshot && <p className="admin-muted">{c.notLoaded}</p>}
      {snapshot && <>
        <p>{c.count}: <strong>{stores.length}</strong></p>
        <label className="admin-form"><span>{c.search}</span><input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
        <div className="admin-concept-table-scroll"><table className="admin-concept-table"><caption className="sr-only">{c.title}</caption><thead><tr>{[c.name, c.id, c.status, c.files, c.bytes, c.created].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{visible.map((store) => <tr key={store.id}><th scope="row">{store.name || c.noName}</th><td><code>{store.id}</code></td><td>{store.status}</td><td>{store.files.total} ({store.files.completed} / {store.files.inProgress} / {store.files.failed})</td><td>{store.usageBytes.toLocaleString(locale)}</td><td>{new Date(store.createdAt * 1000).toLocaleString(locale)}</td></tr>)}</tbody></table></div>
        {!stores.length && <p>{c.empty}</p>}
        <div className="admin-concept-pagination"><button type="button" className="admin-quiet-button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{c.previous}</button><span>{filtered.length ? currentPage * pageSize + 1 : 0}–{Math.min((currentPage + 1) * pageSize, filtered.length)} / {filtered.length}</span><button type="button" className="admin-quiet-button" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>{c.next}</button></div>
      </>}
      <div className="admin-form">
        <h3>{c.inspect}</h3>
        <label><span>{c.choose}</span><select value={selected} onChange={(event) => { setSelected(event.target.value); setPlan(null); setListing(null); }} disabled={busy || !stores.length}><option value="">—</option>{stores.map((store) => <option value={store.id} key={store.id}>{store.name || c.noName} · {store.id}</option>)}</select></label>
        <label><span>{c.override}</span><input value={manual} onChange={(event) => { setManual(event.target.value); setPlan(null); setListing(null); }} placeholder="vs_…" disabled={busy} /></label>
        <div className="admin-concept-row-actions"><button type="button" className="admin-secondary-button" disabled={busy || !effectiveId} onClick={() => void run(async () => { setListing(await request(`${endpoint}?files=${encodeURIComponent(effectiveId)}`)); })}>{c.listFiles}</button><button type="button" className="admin-quiet-button" disabled={busy || !effectiveId} onClick={() => prepare("id")}>{c.deleteId}</button></div>
        {listing && <div><h4>{c.fileList} <code>{listing.id}</code></h4>{!listing.files.length ? <p>{c.noFiles}</p> : <div className="admin-concept-table-scroll"><table className="admin-concept-table"><thead><tr><th scope="col">{c.id}</th><th scope="col">{c.status}</th><th scope="col">{c.bytes}</th><th scope="col">{c.created}</th></tr></thead><tbody>{listing.files.map((file) => <tr key={file.id}><th scope="row">{file.id}</th><td>{file.status}</td><td>{file.usageBytes.toLocaleString(locale)}</td><td>{new Date(file.createdAt * 1000).toLocaleString(locale)}</td></tr>)}</tbody></table></div>}</div>}
      </div>
      {snapshot && stores.length > 0 && <div className="admin-form"><h3>{c.bulk}</h3><p>{c.allHint}</p>
        <label><span>{c.exactName}</span><select value={name} onChange={(event) => { setName(event.target.value); setPlan(null); }} disabled={busy}>{!names.includes(name) && <option value={name}>{name || "—"}</option>}{names.map((item) => <option value={item} key={item}>{item || c.noName}</option>)}</select></label>
        <label><span>{c.keepId}</span><input value={keepId} onChange={(event) => { setKeepId(event.target.value); setPlan(null); }} disabled={busy} /></label>
        <div className="admin-concept-row-actions"><button type="button" className="admin-quiet-button" disabled={busy || !names.includes(name)} onClick={() => prepare("name")}>{c.deleteName}</button><button type="button" className="admin-quiet-button" disabled={busy} onClick={() => prepare("all")}>{c.deleteAll}</button><button type="button" className="admin-quiet-button" disabled={busy || !stores.some((store) => store.files.total === 0)} onClick={() => prepare("empty")}>{c.deleteEmpty}</button></div>
      </div>}
      {plan && <div className="admin-form admin-danger-zone"><h3>{c.preview}</h3><p>{c.previewHint}</p><p>{c.prepared}: {plan.stores.length}. {c.expires}: {new Date(plan.expiresAt).toLocaleString(locale)}</p><ul>{plan.stores.map((store) => <li key={store.id}>{store.name || c.noName} · <code>{store.id}</code> · {store.files.total} {c.files.toLowerCase()}</li>)}</ul><p><code>{plan.confirmation}</code></p><label><span>{c.confirm}</span><input autoComplete="off" value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></label><div className="admin-concept-row-actions"><button type="button" className="admin-danger-button" disabled={busy || confirmation !== plan.confirmation} onClick={() => void run(async () => { const data = await request(endpoint, "DELETE", { planId: plan.id, confirmation }); setOutcome({ deleted: data.deleted.length, failed: data.failed.length }); if (snapshot) onStoresLoaded?.(stores.filter((store) => !data.deleted.includes(store.id))); setPlan(null); setConfirmation(""); setSnapshot(""); setStores([]); setListing(null); })}>{c.execute}</button><button type="button" className="admin-quiet-button" disabled={busy} onClick={() => { setPlan(null); setConfirmation(""); }}>{c.cancel}</button></div></div>}
    </>}
  </section>;
}
