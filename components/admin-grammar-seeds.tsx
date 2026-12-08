"use client";

import { useEffect, useState } from "react";
import { adminConsoleCopy } from "../i18n/admin-console";
import type { SeedChange, SeedSnapshot } from "../server/admin/grammar-seeds";
import { useLocale } from "./locale-provider";

export function AdminGrammarSeeds({ csrfToken }: { csrfToken: string }) {
  const { locale } = useLocale();
  const c = adminConsoleCopy[locale];
  const [snapshot, setSnapshot] = useState<SeedSnapshot | null>(null);
  const [selected, setSelected] = useState("");
  const [guidance, setGuidance] = useState("");
  const [nextTopic, setNextTopic] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [topic, setTopic] = useState("");
  const [newGuidance, setNewGuidance] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const dirty = Boolean(snapshot && selected && guidance !== snapshot.seeds[selected]?.guidance);

  function select(value: string, data = snapshot) {
    setSelected(value); setGuidance(data?.seeds[value]?.guidance ?? ""); setNextTopic(value); setConfirmation(""); setMessage("");
  }
  function receive(data: SeedSnapshot, preferred: string) {
    setSnapshot(data);
    select(Object.hasOwn(data.seeds, preferred) ? preferred : Object.keys(data.seeds).sort()[0] ?? "", data);
  }
  async function request(change?: SeedChange): Promise<SeedSnapshot> {
    const response = await fetch("/api/admin/grammar-seeds", change ? { method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken }, body: JSON.stringify(change) } : { cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 409 ? c.conflict : response.status === 401 ? c.session : response.status === 403 ? c.forbidden : c.error);
    return (await response.json()).data;
  }
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/grammar-seeds", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error();
      const data = (await response.json()).data as SeedSnapshot;
      if (!cancelled) { setSnapshot(data); const first = Object.keys(data.seeds).sort()[0] ?? ""; setSelected(first); setNextTopic(first); setGuidance(data.seeds[first]?.guidance ?? ""); }
    }).catch(() => { if (!cancelled) setError("load"); });
    return () => { cancelled = true; };
  }, []);
  async function reload() {
    if (dirty && !window.confirm(c.discard)) return;
    setBusy(true); setError(""); setMessage("");
    try { receive(await request(), selected); } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  }
  async function change(input: Omit<SeedChange, "version">) {
    if (!snapshot || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      receive(await request({ ...input, version: snapshot.version }), input.nextTopic ?? input.topic);
      setMessage(c.saved);
      if (input.action === "save" && input.topic === topic.trim()) { setTopic(""); setNewGuidance(""); setOverwrite(false); }
    } catch (error) { setError((error as Error).message); } finally { setBusy(false); }
  }
  function download() {
    if (!snapshot) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot.seeds, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "grammar_seeds.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return <section className="admin-card admin-console-panel" aria-labelledby="grammar-seeds-title" aria-busy={busy}>
    <div className="admin-card-heading"><div><h2 id="grammar-seeds-title">{c.seeds}</h2><p>{c.seedDescription}</p></div></div>
    <div className="admin-console-actions"><button type="button" className="admin-secondary-button" disabled={busy} onClick={() => void reload()}>{c.reload}</button><button type="button" className="admin-quiet-button" disabled={!snapshot} onClick={download}>{c.download}</button><span>{c.topics}: {snapshot ? Object.keys(snapshot.seeds).length : "—"}</span></div>
    {error && <p role="alert" className="admin-error">{error === "load" ? c.error : error}</p>}{message && <p role="status" className="admin-success">{message}</p>}
    {!snapshot && !error && <p role="status">{c.loading}</p>}
    {snapshot && <>
      {selected ? <>
        <label className="admin-console-field">{c.choose}<select value={selected} disabled={busy} onChange={(e) => { if (!dirty || window.confirm(c.discard)) select(e.target.value); }}>{Object.keys(snapshot.seeds).sort().map((key) => <option key={key}>{key}</option>)}</select></label>
        <form className="admin-form" onSubmit={(e) => { e.preventDefault(); void change({ action: "save", topic: selected, guidance, overwrite: true }); }}>
          <label className="admin-console-field">{c.guidance}<textarea rows={12} value={guidance} maxLength={100_000} disabled={busy} onChange={(e) => setGuidance(e.target.value)} required /></label>
          <div className="admin-console-actions"><button className="admin-secondary-button" disabled={busy || !dirty || !guidance.trim()}>{c.save}</button>{dirty && <span role="status">{c.unsaved}</span>}</div>
        </form>
        <div className="admin-console-grid">
          <form className="admin-form" onSubmit={(e) => { e.preventDefault(); if (!dirty || window.confirm(c.discard)) void change({ action: "rename", topic: selected, nextTopic }); }}>
            <label className="admin-console-field">{c.nextTopic}<input value={nextTopic} maxLength={200} disabled={busy} onChange={(e) => setNextTopic(e.target.value)} required /></label><button className="admin-secondary-button" disabled={busy || !nextTopic.trim() || nextTopic.trim() === selected}>{c.rename}</button>
          </form>
          <form className="admin-form" onSubmit={(e) => { e.preventDefault(); void change({ action: "delete", topic: selected, confirmation }); }}>
            <label className="admin-console-field">{c.confirmation}: <code>delete {selected}</code><input value={confirmation} disabled={busy} onChange={(e) => setConfirmation(e.target.value)} autoComplete="off" /></label><button className="admin-danger-button" disabled={busy || confirmation !== `delete ${selected}`}>{c.delete}</button>
          </form>
        </div>
      </> : <p>{c.empty}</p>}
      <form className="admin-form admin-console-divider" onSubmit={(e) => { e.preventDefault(); if (!dirty || window.confirm(c.discard)) void change({ action: "save", topic: topic.trim(), guidance: newGuidance, overwrite }); }}>
        <h3>{c.create}</h3><label className="admin-console-field">{c.newTopic}<input value={topic} maxLength={200} disabled={busy} onChange={(e) => setTopic(e.target.value)} required /></label>
        <label className="admin-console-field">{c.newGuidance}<textarea rows={6} maxLength={100_000} value={newGuidance} disabled={busy} onChange={(e) => setNewGuidance(e.target.value)} required /></label>
        <label className="admin-check"><input type="checkbox" checked={overwrite} disabled={busy} onChange={(e) => setOverwrite(e.target.checked)} />{c.overwrite}</label>
        <button className="admin-secondary-button" disabled={busy || !topic.trim() || !newGuidance.trim()}>{c.create}</button>
      </form>
    </>}
  </section>;
}
