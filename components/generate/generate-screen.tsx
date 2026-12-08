"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { generateMessages, type GenerateCopy } from "../../i18n/generate";
import type { ContributionProject } from "../../lib/contribute/model";
import { correctedParameters, type Corrections, type InferenceProgress, type InferenceView } from "../../lib/inference/model";
import { AuthStatusControl } from "../auth-status-control";
import { LanguageSwitcher } from "../language-switcher";
import { Icon } from "../icon";
import { useLocale } from "../locale-provider";
import { useSelectedProject } from "../use-selected-project";

class RequestError extends Error { constructor(readonly status: number) { super(String(status)); } }
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init });
  if (!response.ok) throw new RequestError(response.status);
  return (await response.json()).data as T;
}

export function GenerateScreen({ projects, csrfToken }: { projects: ContributionProject[]; csrfToken: string }) {
  const { locale, t } = useLocale(); const c = generateMessages[locale];
  const { projectId, setProjectId } = useSelectedProject(projects);
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    const logout = () => setSignedOut(true);
    window.addEventListener("dig4el:signed-out", logout);
    return () => window.removeEventListener("dig4el:signed-out", logout);
  }, []);
  const project = projects.find((item) => item.id === projectId);
  return <div className="contribute-page generate-page">
    <a className="skip-link" href="#main-content">{t("a11y.skipToMain")}</a>
    <header className="landing-header"><div className="landing-header-inner contribute-header-inner">
      <Link className="brand" aria-label={t("a11y.home")} href="/"><span className="brand-mark" aria-hidden="true">D</span><span>DIG4EL</span></Link>
      <nav className="landing-navigation" aria-label={t("a11y.primaryNavigation")}><Link href="/contribute">{t("nav.contribute")}</Link><Link href="/generate" aria-current="page">{c.title}</Link><Link href="/generate/descriptions">{t("descriptions.title")}</Link></nav>
      <div className="topbar-actions"><AuthStatusControl /><LanguageSwitcher /></div>
    </div></header>
    <main className="contribute-main generate-main" id="main-content" tabIndex={-1}>
      <div className="contribute-page-heading"><div><p className="contribute-eyebrow">{c.eyebrow}</p><h1>{c.title}</h1><p>{c.intro}</p></div>
        {project && !signedOut && <label className="contribute-project-picker"><span><Icon name="globe" />{c.language}</span><select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      </div>
      {signedOut ? <p role="alert">{c.sessionEnded} <Link href="/login">{c.signIn}</Link></p> : project
        ? <InferenceWorkspace key={project.id} project={project} csrfToken={csrfToken} />
        : <section className="contribute-empty"><Icon name="globe" /><h2>{c.noProjects}</h2><Link href="/admin">{c.manageAccess}</Link></section>}
    </main>
  </div>;
}

function InferenceWorkspace({ project, csrfToken }: { project: ContributionProject; csrfToken: string }) {
  const { locale } = useLocale(); const c = generateMessages[locale];
  const [view, setView] = useState<InferenceView | null>(null);
  const [error, setError] = useState<"error" | "conflict" | "sessionEnded" | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const mounted = useRef(true);
  const busy = useRef(false);
  const endpoint = `/api/generate/projects/${project.id}/inference`;
  const receive = useCallback((next: InferenceView) => {
    if (mounted.current) setView((current) => !current || next.version >= current.version ? next : current);
  }, []);
  const refresh = useCallback(async () => {
    try { receive(await request<InferenceView>(endpoint)); }
    catch (cause) { if (mounted.current) setError(cause instanceof RequestError && cause.status === 401 ? "sessionEnded" : "error"); }
  }, [endpoint, receive]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener("focus", focus);
    return () => { mounted.current = false; window.removeEventListener("focus", focus); };
  }, [refresh]);
  const running = view?.run?.status === "running";
  useEffect(() => {
    if (error === "sessionEnded") return;
    const timer = setInterval(() => { if (!busy.current) void refresh(); }, running ? 1500 : 15_000);
    return () => clearInterval(timer);
  }, [running, refresh, error]);

  async function mutate(action: "start" | "correct" | "accept", corrections: Corrections = {}) {
    if (!view || busy.current) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      // A renewed login may have rotated the session proof since server render.
      const session = await request<{ session: { csrfToken: string } }>("/api/auth/session");
      const next = await request<InferenceView>(endpoint, { method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": session.session.csrfToken || csrfToken }, body: JSON.stringify({ action, version: view.version, corrections }) });
      receive(next);
    } catch (cause) {
      if (mounted.current) {
        setError(cause instanceof RequestError && cause.status === 401 ? "sessionEnded" : cause instanceof RequestError && cause.status === 409 ? "conflict" : "error");
        if (cause instanceof RequestError && cause.status === 409) await refresh();
      }
    } finally { busy.current = false; if (mounted.current) setSaving(false); }
  }

  const run = view?.run;
  const result = run?.result;
  const canEdit = view?.caretaker && !saving && !running && error !== "sessionEnded";
  const correctionsPending = !!run && (Object.keys(view!.corrections).length !== Object.keys(run.corrections).length || Object.entries(view!.corrections).some(([name, value]) => run.corrections[name] !== value));
  const parameters = result ? correctedParameters(result.parameters, view!.corrections).sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name)) : [];
  const visible = showAll ? parameters : parameters.filter((parameter) => parameter.confidence > 80);
  const activeProgress = run?.progress.at(-1);
  const discovery = run?.progress.find((item) => item.discovery)?.discovery;
  const status = running ? c.running : !run ? c.notComputed : run.status === "failed" ? c.failed : view?.upToDate ? c.current : c.stale;
  const date = (value: string) => new Date(value).toLocaleString(locale);
  function download() {
    if (!run?.acceptedResult) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(run.acceptedResult, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "cq_knowledge.json"; link.click(); URL.revokeObjectURL(url);
  }

  return <>
    <section className="generate-overview" aria-label={c.title}>
      {!view && !error && <p role="status">{c.loading}</p>}
      {view && <>
        <div className="generate-status-row"><p className={`generate-status ${view.upToDate ? "is-current" : running ? "is-running" : "is-stale"}`} role="status"><span className="generate-status-dot" aria-hidden="true" />{status}</p><span>{view.dcqCount} {c.dcqs}</span></div>
        {!view.persistent && <p className="contribute-notice">{c.memory}</p>}
        {view.dcqCount === 0 && <p className="generate-subtle">{c.noDcqs}</p>}
        {!view.caretaker && <p className="generate-subtle"><Icon name="lock" /> {c.caretakerOnly}</p>}
        {run?.error && <p className="contribute-notice" role="alert">{c[run.error === "failed" ? "failure" : run.error]}</p>}
        {run && !view.dataCurrent && <p className="contribute-notice">{running ? c.inFlightChanged : c.dataChanged}</p>}
        {view.caretaker && !running && (!view.upToDate || run?.status === "failed") && <button className="contribute-primary" disabled={saving || error === "sessionEnded"} onClick={() => void mutate("start")}>{saving ? c.saving : correctionsPending ? c.recompute : c.generate}<Icon name="arrow-right" /></button>}
        {run && <p className="generate-subtle generate-dates">{run.completedAt ? `${c.completed}: ${date(run.completedAt)}` : `${c.started}: ${date(run.startedAt)}`}{run.acceptedAt && ` · ${c.acceptedOn}: ${date(run.acceptedAt)}`}</p>}
      </>}
    </section>
    {error && <p className="contribute-notice" role="alert">{c[error]} {error === "sessionEnded" ? <Link href="/login">{c.signIn}</Link> : <button onClick={() => { setError(null); void refresh(); }}>{c.retry}</button>}</p>}
    {run && <section className="generate-progress" aria-label={c.progress}>
      {running && activeProgress && <p aria-live="polite"><strong>{progressLabel(activeProgress, c)}</strong></p>}
      {running && discovery && <p>{discovery.observed} {c.observed.toLowerCase()} · {discovery.knownWals} {c.knownWals} · {discovery.knownGrambank} {c.knownGrambank}<br />{discovery.strongValues} {c.strong} · {discovery.candidates} {c.candidates} · {discovery.parameters} {c.parameters}</p>}
      <details open={running}><summary>{c.progress}</summary><ol>{run.progress.map((progress, index) => <li key={index} className={index === run.progress.length - 1 ? "is-active" : ""}>{progressLabel(progress, c)}</li>)}</ol></details>
    </section>}
    {result && <section className="generate-results" aria-labelledby="beliefs-title">
      <div className="generate-result-heading"><div><p className="contribute-eyebrow">{run!.status === "accepted" ? c.accepted : c.review}</p><h2 id="beliefs-title">{c.beliefs}</h2></div>
        {run?.acceptedResult && <button className="generate-secondary" onClick={download}>{c.download}</button>}
      </div>
      <p>{c.tableIntro}</p>
      {correctionsPending && <p className="contribute-notice">{run!.status === "accepted" ? c.acceptedPending : c.pending}</p>}
      <label className="generate-show-all"><input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />{c.all}</label>
      {!parameters.length ? <p>{c.noResults}</p> : !visible.length ? <p>{c.noConfident}</p> : <div className="generate-table-scroll"><table className="generate-table">
        <caption className="sr-only">{c.beliefs}</caption><thead><tr><th scope="col">{c.parameter}</th><th scope="col">{c.origin}</th><th scope="col">{c.value}</th><th scope="col">{c.confidence}</th></tr></thead>
        <tbody>{visible.map((parameter) => <tr key={parameter.id} className={parameter.knownFrom === "Caretaker" ? "is-corrected" : ""}>
          <th scope="row">{parameter.name}{parameter.knownFrom === "Caretaker" && <small>{c.edited} · {c.propagated}</small>}</th>
          <td><span className="generate-origin">{parameter.origin === "Known" ? c.known : parameter.origin === "Observed" ? c.observed : c.inferred}</span>{parameter.knownFrom && parameter.knownFrom !== "Caretaker" && <small>{parameter.knownFrom}</small>}</td>
          <td>{view!.caretaker ? <select aria-label={`${c.value}: ${parameter.name}`} value={parameter.winner} disabled={!canEdit} onChange={(event) => void mutate("correct", { [parameter.name]: event.target.value })}>{parameter.values.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}</select> : parameter.values.find((value) => value.id === parameter.winner)?.name}</td>
          <td className="generate-confidence"><span>{parameter.confidence}%</span><meter min="0" max="100" value={parameter.confidence} aria-label={`${c.confidence}: ${parameter.name}`} /></td>
        </tr>)}</tbody>
      </table></div>}
      <p className="generate-subtle">{c.confidenceHelp}</p>
      {view!.caretaker && run!.status !== "accepted" && <div className="generate-review-actions">
        <button className="contribute-primary" disabled={!canEdit || !view!.dataCurrent || parameters.length === 0} onClick={() => void mutate("accept")}>{saving ? c.saving : c.accept}<Icon name="check" /></button>
        {correctionsPending && <button className="generate-secondary" disabled={!canEdit} onClick={() => void mutate("start")}>{c.recompute}</button>}
      </div>}
      <details className="generate-details"><summary>{c.details}</summary>
        <h3>{c.discovery}</h3><p>{result.discovery.observed} {c.observed.toLowerCase()} · {result.discovery.knownWals} {c.knownWals} · {result.discovery.knownGrambank} {c.knownGrambank}</p><p>{result.discovery.strongValues} {c.strong} · {result.discovery.candidates} {c.candidates} · {result.discovery.parameters} {c.parameters}</p>
        <h3>{c.observations}</h3>{result.observations.map((observation) => <details key={observation.parameter}><summary>{observation.parameter}</summary>{observation.evidence.map((evidence) => <div key={evidence.value}><p><strong>{evidence.value}</strong> · {c.count}: {evidence.count}</p>{evidence.examples.map((example, index) => <blockquote key={`${example.sourceId}/${example.rowId}/${index}`}><p>{example.reference}</p><p lang="und">{example.translation}</p></blockquote>)}</div>)}</details>)}
        <h3>{c.distributions}</h3>{result.parameters.map((parameter) => <details key={parameter.id}><summary>{parameter.name}</summary><div className="generate-table-scroll"><table className="generate-table"><caption>{c.history}</caption><thead><tr><th>{c.value}</th>{parameter.history.map((_, index) => <th key={index}>{index}</th>)}</tr></thead><tbody>{parameter.values.map((value) => <tr key={value.id}><th>{value.name}</th>{parameter.history.map((history, index) => <td key={index}>{((history[value.id] ?? 0) * 100).toFixed(1)}%</td>)}</tr>)}</tbody></table></div></details>)}
      </details>
    </section>}
  </>;
}

function progressLabel(progress: InferenceProgress, c: GenerateCopy): string {
  return c.stages[progress.stage] + (progress.stage === "propagation" ? ` · ${c.cycle} ${progress.cycle}/3 · ${c.iteration} ${progress.iteration}/3` : progress.parameters !== undefined ? ` (${progress.parameters})` : "");
}
