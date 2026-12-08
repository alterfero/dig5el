"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { maintenanceMessages } from "../i18n/admin-maintenance";
import { maintenanceConfirmation, type MaintenanceAction, type MaintenanceProject } from "../lib/admin-maintenance";
import { useLocale } from "./locale-provider";
import "./admin-language-maintenance.css";

type Plan = { action: MaintenanceAction; projects: MaintenanceProject[] };
const endpoint = "/api/admin/maintenance";
async function readProjects(signal?: AbortSignal): Promise<{ projects: MaintenanceProject[]; persistent: boolean }> {
  const response = await fetch(endpoint, { cache: "no-store", credentials: "same-origin", signal });
  if (!response.ok) throw new Error("load");
  return (await response.json()).data;
}

export function AdminLanguageMaintenance({ csrfToken, onProjectsChanged, onOpenVectorStores, vectorStores }: {
  csrfToken: string;
  onProjectsChanged?: () => void | Promise<void>;
  onOpenVectorStores?: (name: string) => void;
  vectorStores?: { name: string }[];
}) {
  const { locale } = useLocale(), c = maintenanceMessages[locale], id = useId();
  const [projects, setProjects] = useState<MaintenanceProject[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [persistent, setPersistent] = useState(true), [error, setError] = useState<"loadError" | "error" | "conflict" | null>(null);
  const [completed, setCompleted] = useState(false), [scan, setScan] = useState<MaintenanceProject[] | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null), [phrase, setPhrase] = useState("");
  const selected = projects.find((project) => project.id === selectedId) ?? projects[0];
  const expected = plan ? maintenanceConfirmation(plan.action, plan.projects) : "";

  const load = useCallback(async (signal?: AbortSignal) => {
    const payload = await readProjects(signal);
    const items = payload.projects;
    if (signal?.aborted) return [];
    setProjects(items); setPersistent(payload.persistent !== false);
    return items;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void readProjects(controller.signal).then((payload) => {
      if (!controller.signal.aborted) { setProjects(payload.projects); setPersistent(payload.persistent !== false); }
    }).catch(() => { if (!controller.signal.aborted) setError("loadError"); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function refresh(scanning = false) {
    setLoading(true); setError(null); setCompleted(false); setPlan(null); setPhrase(""); setScan(null);
    try { const items = await load(); if (scanning) setScan(items.filter((project) => project.empty)); }
    catch { setError("loadError"); }
    finally { setLoading(false); }
  }
  function prepare(action: MaintenanceAction, targets: MaintenanceProject[]) {
    setPlan({ action, projects: targets }); setPhrase(""); setCompleted(false); setError(null);
  }
  async function execute() {
    if (!plan || phrase !== expected) return;
    setBusy(true); setError(null); setCompleted(false);
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken },
        body: JSON.stringify({ action: plan.action, targets: plan.projects.map(({ id: projectId, snapshot }) => ({ id: projectId, snapshot })), confirmation: phrase }),
      });
      if (!response.ok) { setError(response.status === 409 ? "conflict" : "error"); return; }
      const deleting = plan.action === "deleteProject" || plan.action === "deleteEmpty";
      setPlan(null); setPhrase(""); setScan(null); setCompleted(true);
      await load();
      if (deleting) await onProjectsChanged?.();
    } catch { setError("error"); }
    finally { setBusy(false); }
  }

  return <section className="admin-card admin-maintenance" aria-labelledby={`${id}-title`}>
    <div className="admin-card-heading"><div><h2 id={`${id}-title`}>{c.title}</h2><p>{c.description}</p></div></div>
    <button type="button" className="admin-secondary-button" disabled={loading || busy} onClick={() => void refresh()}>{c.refresh}</button>
    {loading && <p role="status">{c.loading}</p>}
    {error && <p role="alert" className="admin-error">{c[error]}</p>}
    {completed && <p role="status">{c.success}</p>}
    {!persistent && <p className="admin-muted">{c.ephemeral}</p>}
    {!loading && !projects.length && <p>{c.noProjects}</p>}
    {selected && <>
      <label className="admin-form"><span>{c.select}</span><select value={selected.id} disabled={busy || loading} onChange={(event) => { setSelectedId(event.target.value); setPlan(null); setPhrase(""); }}>
        {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select></label>
      <dl className="admin-maintenance-metrics">
        {(["pairs", "pairSources", "questionnaires", "documents", "outputs", "grammarRuns", "corrections"] as const).map((key) => <div key={key}><dt>{c[key]}</dt><dd>{selected[key]}</dd></div>)}
        <div><dt>{c.cachedVectorStores}</dt><dd>{vectorStores === undefined ? c.notLoaded : vectorStores.filter((store) => store.name === `${selected.name}_documents`).length}</dd></div>
      </dl>
      {selected.running && <p role="status">{c.running}</p>}
      {selected.grammarRunning && <p role="status">{c.grammarRunning}</p>}
      <div className="admin-maintenance-actions">
        {(["resetPairs", "resetOutputs", "deleteProject"] as const).map((action) => <section key={action} className="admin-maintenance-action">
          <h3>{c[action]}</h3><p>{c[`${action}Description`]}</p>
          <button className="admin-secondary-button" type="button" disabled={busy || loading || (action === "resetPairs" && selected.pairSources === 0) || (action === "resetOutputs" && selected.outputs === 0)} onClick={() => prepare(action, [selected])}>{c[action]}</button>
        </section>)}
      </div>
      {onOpenVectorStores && <div><p>{c.vectorDescription}</p><button type="button" className="admin-quiet-button" disabled={busy} onClick={() => onOpenVectorStores(`${selected.name}_documents`)}>{c.vectorStores}</button></div>}
    </>}
    <section className="admin-maintenance-scan"><h3>{c.scan}</h3><p>{c.scanDescription}</p>
      <button className="admin-secondary-button" type="button" disabled={busy || loading} onClick={() => void refresh(true)}>{c.scan}</button>
      {scan !== null && (scan.length ? <><p>{c.scanCount}: {scan.length}</p><ul>{scan.slice(0, 200).map((project) => <li key={project.id}>{project.name}</li>)}</ul>
        {scan.length > 200 && <p>{c.scanLimit}</p>}
        <button className="admin-secondary-button" type="button" disabled={busy || loading} onClick={() => prepare("deleteEmpty", scan.slice(0, 200))}>{c.deleteEmpty}</button>
      </> : <p role="status">{c.scanEmpty}</p>)}
    </section>
    {plan && <form className="admin-form admin-maintenance-confirm" onSubmit={(event) => { event.preventDefault(); void execute(); }}>
      <h3>{c[plan.action]}</h3>
      <p>{c.targets}: {plan.projects.map((project) => project.name).join(", ")}</p>
      <label><span>{c.confirmation}</span><code>{expected}</code><input autoComplete="off" value={phrase} disabled={busy} onChange={(event) => setPhrase(event.target.value)} /></label>
      <div className="admin-concept-row-actions"><button className="admin-primary-button" type="submit" disabled={busy || phrase !== expected}>{busy ? c.working : c.confirm}</button>
        <button className="admin-quiet-button" type="button" disabled={busy} onClick={() => { setPlan(null); setPhrase(""); }}>{c.cancel}</button></div>
    </form>}
  </section>;
}
