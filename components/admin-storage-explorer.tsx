"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { adminStorageMessages } from "../i18n/admin-storage";
import type { StorageEntry, StorageListing } from "../server/admin/storage-service";
import { downloadBlob } from "../lib/contribute/imports";
import { useLocale } from "./locale-provider";

const endpoint = "/api/admin/storage";
const url = (action: string, path: string) => `${endpoint}?${new URLSearchParams({ action, path })}`;
type Copy = typeof adminStorageMessages.en;
const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
function base64(content: Uint8Array) { let binary = ""; for (let i = 0; i < content.length; i += 8192) binary += String.fromCharCode(...content.subarray(i, i + 8192)); return btoa(binary); }
async function mutate(csrfToken: string, method: string, body: unknown) {
  const response = await fetch(endpoint, { method, credentials: "same-origin", headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "error");
}
function StorageFile({ file, csrfToken, reloadFolder, onDirty, c }: { file: StorageEntry; csrfToken: string; reloadFolder: () => void; onDirty: (path: string, dirty: boolean) => void; c: Copy }) {
  const [text, setText] = useState<string | null>(null); const [saved, setSaved] = useState(""); const [version, setVersion] = useState(file.version);
  const [confirmation, setConfirmation] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState("");
  const [deleteVersion, setDeleteVersion] = useState(file.version);
  const dirty = text !== null && text !== saved;
  useEffect(() => { onDirty(file.path, dirty); return () => onDirty(file.path, false); }, [file.path, dirty, onDirty]);
  useEffect(() => { const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", beforeUnload); return () => window.removeEventListener("beforeunload", beforeUnload); }, [dirty]);
  async function run(work: () => Promise<void>) { setBusy(true); setMessage(""); try { await work(); } catch (error) { setMessage(error instanceof Error && error.message === "conflict" ? c.conflict : c.error); } finally { setBusy(false); } }
  async function load() {
    if (dirty && !window.confirm(c.unsaved)) return;
    await run(async () => { const response = await fetch(url("content", file.path), { cache: "no-store" }); if (!response.ok) throw new Error(); const { data } = await response.json(); setText(data.content); setSaved(data.content); setVersion(data.version); });
  }
  async function save() {
    if (text === null) return;
    try { JSON.parse(text); } catch { setMessage(c.invalid); return; }
    await run(async () => { await mutate(csrfToken, "PUT", { path: file.path, version, base64: base64(new TextEncoder().encode(text)), overwrite: true, json: true }); setSaved(text); setText(null); setMessage(c.success); reloadFolder(); });
  }
  const phrase = `DELETE ${file.name}`;
  return <details className="admin-storage-file"><summary>{file.name} · {formatSize(file.size)}{file.updatedAt ? ` · ${c.modified}: ${new Date(file.updatedAt).toLocaleString()}` : ""}</summary>
    <p><code>{file.path}</code>{!file.writable && ` · ${c.readonly}`}</p>
    <div className="admin-storage-actions"><a className="admin-secondary-button" href={url("download", file.path)} download>{c.download}</a>
      {file.name.toLowerCase().endsWith(".json") && <button type="button" className="admin-quiet-button" disabled={busy} onClick={() => void load()}>{text === null ? (file.writable ? c.edit : c.view) : c.reload}</button>}</div>
    {text !== null && <div className="admin-form"><label><span>{c.json}: {file.name}</span><textarea rows={14} value={text} readOnly={!file.writable} disabled={busy} onChange={(event) => setText(event.target.value)} /></label>
      {file.writable && <div className="admin-storage-actions"><button type="button" className="admin-quiet-button" disabled={busy} onClick={() => { try { JSON.parse(text); setMessage(c.valid); } catch { setMessage(c.invalid); } }}>{c.validate}</button><button type="button" className="admin-secondary-button" disabled={busy || !dirty} onClick={() => void save()}>{c.save}</button></div>}</div>}
    {file.writable && <div className="admin-form"><label><span>{c.confirm}: <code>{phrase}</code></span><input value={confirmation} disabled={busy} onChange={(event) => { if (!confirmation) setDeleteVersion(file.version); setConfirmation(event.target.value); }} /></label>
      <button type="button" className="admin-quiet-button" disabled={busy || confirmation !== phrase} onClick={() => void run(async () => { await mutate(csrfToken, "DELETE", { files: [{ path: file.path, version: deleteVersion }], folder: null, confirmation }); reloadFolder(); })}>{c.remove}</button></div>}
    {message && <p role="status">{message}</p>}
  </details>;
}
export function AdminStorageExplorer({ csrfToken }: { csrfToken: string }) {
  const { locale } = useLocale(); const c = adminStorageMessages[locale];
  const [path, setPath] = useState(""); const [listing, setListing] = useState<StorageListing | null>(null); const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState(""); const [file, setFile] = useState<File | null>(null); const [overwrite, setOverwrite] = useState(false);
  const [confirmation, setConfirmation] = useState(""); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(""); const [loading, setLoading] = useState(true);
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(() => new Set());
  const onDirty = useCallback((path: string, dirty: boolean) => setDirtyPaths((current) => { if (current.has(path) === dirty) return current; const next = new Set(current); if (dirty) next.add(path); else next.delete(path); return next; }), []);
  const reload = useCallback(() => { setConfirmation(""); setRefresh((n) => n + 1); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url("list", path), { cache: "no-store", signal: controller.signal }).then(async (response) => { if (!response.ok) throw new Error(); const { data } = await response.json(); if (!controller.signal.aborted) { setListing(data); setLoading(false); } }).catch(() => { if (!controller.signal.aborted) { setMessage(c.error); setLoading(false); } });
    return () => controller.abort();
  }, [path, refresh, c.error]);
  function navigate(next: string) { if (dirtyPaths.size && !window.confirm(c.unsaved)) return; setPath(next); setLoading(true); setListing(null); setQuery(""); setConfirmation(""); setMessage(""); setFile(null); }
  async function run(work: () => Promise<void>) { setBusy(true); setMessage(""); try { await work(); } catch (error) { setMessage(error instanceof Error && error.message === "conflict" ? c.conflict : c.error); } finally { setBusy(false); } }
  async function upload(event: FormEvent) {
    event.preventDefault(); if (!file || !listing) return;
    if (file.size > 10 * 1024 * 1024) { setMessage(c.tooLarge); return; }
    const existing = listing.files.find((f) => f.name === file.name);
    if (existing && !overwrite) { setMessage(c.uploadExists); return; }
    await run(async () => { await mutate(csrfToken, "PUT", { path: `${path}/${file.name}`, version: existing?.version ?? 0, base64: base64(new Uint8Array(await file.arrayBuffer())), overwrite, json: false }); setMessage(c.success); setFile(null); setOverwrite(false); reload(); });
  }
  async function archive(all: boolean) { await run(async () => { const response = await fetch(url(all ? "backup" : "archive", path)); if (!response.ok) throw new Error(); downloadBlob(await response.blob(), all ? "dig4el_storage_backup.zip" : "dig4el_folder.zip"); setMessage(c.success); }); }
  const directFiles = listing?.files.filter((f) => f.writable) ?? [];
  const phrase = `DELETE FILES IN ${path}`;
  const needle = query.toLocaleLowerCase(); const directories = listing?.directories.filter((d) => d.name.toLocaleLowerCase().includes(needle)) ?? []; const files = listing?.files.filter((f) => f.name.toLocaleLowerCase().includes(needle)) ?? [];
  const writable = path === "files" || path.startsWith("files/");
  return <section className="admin-card admin-storage" aria-labelledby="admin-storage-title">
    <div className="admin-card-heading"><div><h2 id="admin-storage-title">{c.title}</h2><p>{c.description}</p><p>{c.readOnly} <Link href="/contribute">{c.sourceLink}</Link></p></div></div>
    <p>{c.path}: <code>/{path}</code></p>
    <div className="admin-storage-actions"><button type="button" className="admin-quiet-button" disabled={!path || busy} onClick={() => navigate("")}>{c.root}</button><button type="button" className="admin-quiet-button" disabled={!path || busy} onClick={() => navigate(path.split("/").slice(0, -1).join("/"))}>{c.parent}</button><button type="button" className="admin-quiet-button" disabled={busy} onClick={reload}>{c.refresh}</button></div>
    {loading && <p role="status">{c.loading}</p>}
    {message && <p role="status">{message}</p>}
    {listing && <>
      {!listing.persistent && <p>{c.ephemeral}</p>}
      <p>{c.folders}: {listing.directories.length} · {c.files}: {listing.files.length} · {c.bytes}: {formatSize(listing.files.reduce((n, f) => n + f.size, 0))}</p>
      <div className="admin-storage-actions"><button type="button" className="admin-secondary-button" disabled={busy || !listing.files.length} onClick={() => void archive(false)}>{c.archive}</button><button type="button" className="admin-secondary-button" disabled={busy} onClick={() => void archive(true)}>{c.backup}</button></div><p className="admin-muted">{c.backupHint}</p>
      <div className="admin-form"><label><span>{c.filter}</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>
      {writable && <form className="admin-form" onSubmit={upload}><label><span>{c.choose}</span><input type="file" key={`${path}-${refresh}`} disabled={busy} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label><label className="admin-check"><input type="checkbox" checked={overwrite} disabled={busy} onChange={(event) => setOverwrite(event.target.checked)} />{c.overwrite}</label><button className="admin-secondary-button" type="submit" disabled={busy || !file}>{c.upload}</button></form>}
      <h3>{c.folders}</h3><div className="admin-storage-actions">{directories.map((directory) => <button className="admin-secondary-button" type="button" key={directory.path} disabled={busy} onClick={() => navigate(directory.path)}>{directory.name}</button>)}</div>
      <h3>{c.files}</h3>{listing.files.map((file) => <div key={file.path} hidden={!file.name.toLocaleLowerCase().includes(needle)}><StorageFile file={file} csrfToken={csrfToken} reloadFolder={reload} onDirty={onDirty} c={c} /></div>)}{!directories.length && !files.length && <p>{c.empty}</p>}
      {writable && <div className="admin-form"><h3>{c.removeAll}</h3><p>{c.directHint}</p><p>{directFiles.map((f) => f.name).join(", ")}</p><label><span>{c.confirm}: <code>{phrase}</code></span><input value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} /></label><button type="button" className="admin-quiet-button" disabled={busy || !directFiles.length || confirmation !== phrase} onClick={() => void run(async () => { await mutate(csrfToken, "DELETE", { files: directFiles.map(({ path, version }) => ({ path, version })), folder: path, confirmation }); setConfirmation(""); setMessage(c.success); reload(); })}>{c.removeAll}</button></div>}
    </>}
  </section>;
}
