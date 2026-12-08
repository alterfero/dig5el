"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { grammarMessages, type GrammarCopy } from "../../i18n/grammar";
import type { ContributionProject } from "../../lib/contribute/model";
import { readerLanguages, sketchTopics, type GrammarFeedback, type GrammarOptions, type GrammarRun, type GrammarStage, type GrammarView } from "../../lib/grammar/model";
import { AuthStatusControl } from "../auth-status-control";
import { Icon, type IconName } from "../icon";
import { LanguageSwitcher } from "../language-switcher";
import { useLocale } from "../locale-provider";
import { useSelectedProject } from "../use-selected-project";
import { GrammarDocument } from "./grammar-document";

class RequestError extends Error {
  constructor(readonly status: number, readonly code?: string, readonly requestId?: string) { super(String(status)); }
}
function supportReference(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_.:-]{1,160}$/u.test(value) ? value : undefined;
}
async function responseError(response: Response): Promise<RequestError> {
  const body = await response.json().catch(() => null);
  return new RequestError(response.status, typeof body?.error?.code === "string" ? body.error.code : undefined,
    supportReference(body?.error?.requestId) ?? supportReference(response.headers.get("x-request-id")));
}
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init });
  if (!response.ok) {
    throw await responseError(response);
  }
  const body = await response.json();
  if (!body.data) throw new RequestError(502, undefined, supportReference(response.headers.get("x-request-id")));
  return body.data as T;
}
type ErrorKey = "error" | "conflict" | "sessionEnded" | "forbidden" | "capacity" | "unavailable" | "tooLarge" | "requestInvalid" | "requestMissing" | "requestLimited" | "requestNetwork";
type RequestOperation = "load" | "start" | "share" | "feedback" | "download";
type WorkspaceError = { operation: RequestOperation; key: ErrorKey; requestId?: string };
const errorKey = (error: unknown): ErrorKey => error instanceof RequestError
  ? error.code === "GRAMMAR_CAPACITY" ? "capacity" : error.code === "GRAMMAR_TOO_LARGE" || error.status === 413 ? "tooLarge" : error.status === 401 ? "sessionEnded" : error.status === 403 ? "forbidden" : error.status === 409 ? "conflict" : error.status === 503 ? "unavailable" : error.status === 400 ? "requestInvalid" : error.status === 404 ? "requestMissing" : error.status === 429 ? "requestLimited" : "error" : "requestNetwork";
const workspaceError = (cause: unknown, operation: RequestOperation): WorkspaceError => ({ operation, key: errorKey(cause), requestId: cause instanceof RequestError ? cause.requestId : undefined });
type GrammarFormDraft = { format: GrammarOptions["format"]; audience: GrammarOptions["audience"]; readerLanguage: GrammarOptions["readerLanguage"]; topic: string; custom: boolean; sources: Partial<GrammarOptions["sources"]>; polish: boolean };
const sourceKinds = ["parameters", "cqs", "documents", "pairs"] as const;
const sourceIcons: Record<typeof sourceKinds[number], IconName> = { parameters: "spark", cqs: "story", documents: "file", pairs: "word" };
const languageCodes: Record<typeof readerLanguages[number], string> = { English: "en", Bislama: "bi", Chinese: "zh", French: "fr", German: "de", Indonesian: "id", Japanese: "ja", Russian: "ru", Spanish: "es", Swedish: "sv", Tahitian: "ty" };

function resourceStatus(kind: typeof sourceKinds[number], view: GrammarView, c: GrammarCopy): string {
  if ((kind === "parameters" || kind === "cqs") && view.inference) {
    const { status, parameterCount, sentenceCount } = view.inference;
    const count = kind === "parameters" ? parameterCount : sentenceCount;
    if (status === "missing") return c.inferenceNotComputed;
    if (status === "running") return c.inferenceRunning;
    if (status === "review") return `${count} ${c.computedAwaitingAcceptance}`;
    if (status === "stale") return count ? `${count} ${c.computedNeedsUpdate}` : c.inferenceNeedsUpdate;
    if (status === "failed") return c.inferenceFailed;
    if (!view.availability[kind]) return kind === "parameters" ? c.noConfidentParameters : c.noQuestionnaireExamples;
  }
  return view.availability[kind] ? `${view.availability[kind]} ${c.available}` : c.notAvailable;
}

export function GrammarScreen({ projects, csrfToken }: { projects: ContributionProject[]; csrfToken: string }) {
  const { locale, t } = useLocale();
  const c = grammarMessages[locale];
  const { projectId, setProjectId } = useSelectedProject(projects);
  const project = projects.find((item) => item.id === projectId);
  const [signedOut, setSignedOut] = useState(false);
  useEffect(() => {
    const logout = () => setSignedOut(true);
    window.addEventListener("dig4el:signed-out", logout);
    return () => window.removeEventListener("dig4el:signed-out", logout);
  }, []);
  return <div className="contribute-page grammar-page">
    <a className="skip-link" href="#main-content">{t("a11y.skipToMain")}</a>
    <header className="landing-header"><div className="landing-header-inner contribute-header-inner">
      <Link className="brand" href="/" aria-label={t("a11y.home")}><span className="brand-mark" aria-hidden="true">D</span><span>DIG4EL</span></Link>
      <nav className="landing-navigation" aria-label={t("a11y.primaryNavigation")}><Link href="/contribute">{t("nav.contribute")}</Link><Link href="/generate/descriptions" aria-current="page">{t("descriptions.title")}</Link></nav>
      <div className="topbar-actions"><AuthStatusControl /><LanguageSwitcher /></div>
    </div></header>
    <main className="contribute-main grammar-main" id="main-content" tabIndex={-1}>
      <div className="contribute-page-heading grammar-page-heading">
        <div><p className="contribute-eyebrow">{c.eyebrow}</p><h1>{c.title}</h1><p>{c.intro}</p></div>
        {project && !signedOut && <label className="contribute-project-picker"><span><Icon name="globe" />{c.language}</span><select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      </div>
      {signedOut ? <p className="grammar-notice" role="alert">{c.sessionEnded} <Link href="/login">{c.signIn}</Link></p>
        : project ? <GrammarWorkspace key={project.id} project={project} csrfToken={csrfToken} />
          : <section className="grammar-empty"><Icon name="globe" /><h2>{c.noProjects}</h2><Link className="contribute-secondary" href="/admin">{c.manageAccess}</Link></section>}
    </main>
  </div>;
}

function GrammarWorkspace({ project, csrfToken }: { project: ContributionProject; csrfToken: string }) {
  const { locale } = useLocale();
  const c = grammarMessages[locale];
  const [view, setView] = useState<GrammarView | null>(null);
  const [error, setError] = useState<WorkspaceError | null>(null);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<"create" | "library">("create");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOptions, setFormOptions] = useState<GrammarOptions | undefined>();
  const [formDraft, setFormDraft] = useState<GrammarFormDraft | undefined>();
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, GrammarFeedback>>({});
  const [formKey, setFormKey] = useState(0);
  const [feedbackSaved, setFeedbackSaved] = useState<string[]>([]);
  const mounted = useRef(true);
  const initialized = useRef(false);
  const busy = useRef(false);
  const endpoint = `/api/generate/projects/${project.id}/grammar`;
  const receive = useCallback((next: GrammarView) => {
    if (!mounted.current) return;
    setView((current) => !current || next.version >= current.version ? next : current);
    if (!initialized.current) {
      initialized.current = true;
      const running = next.runs.find((run) => run.status === "running");
      if (running) setSelectedId(running.id);
    }
  }, []);
  const refresh = useCallback((checkStartedRun = false, clearError = false) => request<GrammarView>(endpoint).then((next) => {
      if (!mounted.current) return;
      receive(next); setError((current) => current?.operation === "load" || current?.key === "sessionEnded" || current?.key === "forbidden" || checkStartedRun || clearError ? null : current);
      if (checkStartedRun) {
        const active = next.runs.find((run) => run.status === "running");
        if (active) { setSelectedId(active.id); setMode("create"); }
      }
    }).catch((cause: unknown) => {
      if (!mounted.current) return;
      const key = errorKey(cause); setError(workspaceError(cause, "load"));
      if (key === "sessionEnded" || key === "forbidden") setView(null);
  }), [endpoint, receive]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const focus = () => { if (!busy.current) void refresh(); };
    window.addEventListener("focus", focus);
    return () => { mounted.current = false; window.removeEventListener("focus", focus); };
  }, [refresh]);
  const running = view?.runs.some((run) => run.status === "running") ?? false;
  useEffect(() => {
    if (error?.key === "sessionEnded" || error?.key === "forbidden") return;
    const timer = setInterval(() => { if (!busy.current) void refresh(); }, running ? 1500 : 30_000);
    return () => clearInterval(timer);
  }, [running, refresh, error?.key]);

  async function mutate(payload: { action: "start"; options: GrammarOptions } | { action: "share"; runId: string } | { action: "feedback"; runId: string; feedback: GrammarFeedback }) {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const session = await request<{ session: { csrfToken: string } }>("/api/auth/session");
      if (!mounted.current) return;
      const next = await request<GrammarView>(endpoint, { method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": session.session.csrfToken || csrfToken }, body: JSON.stringify(payload) });
      if (!mounted.current) return;
      receive(next);
      if (payload.action === "start") {
        const previous = new Set(view?.runs.map((run) => run.id));
        const added = next.runs.find((run) => !previous.has(run.id));
        if (added) setSelectedId(added.id);
        setMode("create");
      } else if (payload.action === "feedback") setFeedbackSaved((ids) => [...ids, payload.runId]);
    } catch (cause) {
      if (!mounted.current) return;
      const key = errorKey(cause); setError(workspaceError(cause, payload.action));
      if (key === "sessionEnded" || key === "forbidden") setView(null);
      if (key === "conflict") await refresh();
    } finally { busy.current = false; if (mounted.current) setSaving(false); }
  }

  async function download(run: GrammarRun, format: "json" | "docx") {
    setError(null);
    try {
      const response = await fetch(`${endpoint}?runId=${encodeURIComponent(run.id)}&format=${format}`, { cache: "no-store", credentials: "same-origin" });
      if (!response.ok) throw await responseError(response);
      const blob = await response.blob();
      if (!mounted.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `DIG4EL_${project.name.replace(/[^\p{L}\p{N}_-]/gu, "_")}_${run.options.format}.${format}`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (mounted.current) {
        const key = errorKey(cause); setError(workspaceError(cause, "download"));
        if (key === "sessionEnded" || key === "forbidden") setView(null);
      }
    }
  }

  function createAnother(options?: GrammarOptions) {
    setFormOptions(options); setFormDraft(undefined); setFormKey((key) => key + 1); setSelectedId(null); setMode("create"); setError(null);
  }
  const selected = view?.runs.find((run) => run.id === selectedId);
  const date = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return <>
    <div className="grammar-workspace-nav" role="group" aria-label={c.title}>
      <button aria-pressed={mode === "create"} onClick={() => { setMode("create"); setSelectedId(view?.runs.find((run) => run.status === "running")?.id ?? null); }}><Icon name="plus" />{c.newCreation}</button>
      <button aria-pressed={mode === "library"} onClick={() => { setMode("library"); setSelectedId(null); }}><Icon name="book" />{c.library}{!!view?.runs.length && <span className="grammar-count">{view.runs.length}</span>}</button>
    </div>
    {error && <div className="grammar-notice" role="alert"><strong>{({ load: c.loadErrorTitle, start: c.startErrorTitle, share: c.shareErrorTitle, feedback: c.feedbackErrorTitle, download: c.downloadErrorTitle })[error.operation]}</strong><p>{c[error.key]}</p><p>{({ load: c.loadErrorHelp, start: c.startErrorHelp, share: c.shareErrorHelp, feedback: c.feedbackErrorHelp, download: c.downloadErrorHelp })[error.operation]}</p>{error.requestId && <p>{c.requestReference} <code>{error.requestId}</code></p>}<div className="grammar-actions">{error.key === "sessionEnded" && <Link href="/login" target="_blank" rel="noopener noreferrer">{c.signIn}</Link>}<button className="contribute-text-button" onClick={() => { void refresh(error.operation === "start", true); }}>{c.refresh}</button></div></div>}
    {!view && !error && <div className="grammar-loading" role="status"><span className="grammar-spinner" aria-hidden="true" />{c.loading}</div>}
    {view && <>
      {!view.persistent && <p className="grammar-notice">{c.temporary}</p>}
      {selected ? <div className="grammar-selected">
        <button className="contribute-text-button grammar-back" onClick={() => mode === "library" ? setSelectedId(null) : createAnother()}><Icon name="arrow-left" />{mode === "library" ? c.backLibrary : c.newDraft}</button>
        {selected.status === "running" ? <GenerationProgress run={selected} c={c} /> : selected.status === "failed" ? <GenerationFailure run={selected} c={c} retryDisabled={saving || running || !view.configured || !view.canGenerate} running={running} onRetry={() => void mutate({ action: "start", options: selected.options })} onEdit={() => createAnother(selected.options)} />
          : selected.output && <>
            <div className="grammar-output-toolbar"><div><span className="grammar-badge"><Icon name="check" />{c.complete}</span><p>{c.created} {date(selected.completedAt ?? selected.startedAt)} · {c[selected.options.format]}</p></div><div className="grammar-actions">{selected.options.format === "lesson" && <button className="contribute-primary" onClick={() => void download(selected, "docx")}><Icon name="download" />{c.downloadWord}</button>}<button className="contribute-secondary" onClick={() => void download(selected, "json")}><Icon name="download" />{c.downloadJson}</button></div></div>
            <div className="grammar-review-note"><Icon name="book" /><div><strong>{c.draft}</strong><p>{selected.options.format === "lesson" ? c.draftHint : c.sketchDraftHint}</p></div></div>
            <GrammarDocument output={selected.output} readerLanguage={languageCodes[selected.options.readerLanguage]} />
            <section className="grammar-share"><div><h2>{selected.sharedAt ? c.shared : c.private}</h2><p>{selected.sharedAt ? c.shareSuccess : c.shareHint}</p></div>{selected.sharedAt ? <span className="grammar-shared"><Icon name="check" />{c.shared}</span> : view.canShare && <button className="contribute-primary" disabled={saving} onClick={() => void mutate({ action: "share", runId: selected.id })}><Icon name="book" />{saving ? c.sharing : c.share}</button>}</section>
            <FeedbackForm key={selected.id} c={c} initial={feedbackDrafts[selected.id]} onChange={(feedback) => setFeedbackDrafts((current) => ({ ...current, [selected.id]: feedback }))} saving={saving} saved={feedbackSaved.includes(selected.id)} onSubmit={(feedback) => void mutate({ action: "feedback", runId: selected.id, feedback })} />
          </>}
        <details className="grammar-details"><summary>{c.details}</summary><dl className="grammar-settings-list"><dt>{c.suggested}</dt><dd>{selected.options.topic}</dd><dt>{c.readerLanguage}</dt><dd>{selected.options.readerLanguage}</dd><dt>{c.audience}</dt><dd>{c[selected.options.audience]}</dd></dl><ol>{selected.progress.map((entry, index) => <li key={index}>{stageLabel(entry.stage, c)}</li>)}</ol>{selected.status !== "running" && Object.keys(selected.trace).length > 0 && <details><summary>{c.trace}</summary><pre>{JSON.stringify(selected.trace, null, 2)}</pre></details>}{view.administrator && selected.output && <details><summary>{c.rawOutput}</summary><pre>{JSON.stringify(selected.output, null, 2)}</pre></details>}</details>
      </div>
        : mode === "library" ? <GrammarLibrary runs={view.runs} onOpen={setSelectedId} onCreate={() => createAnother()} /> : null}
      <div hidden={!!selected || mode !== "create"}><GrammarForm key={formKey} view={view} initial={formOptions} draft={formDraft} onChange={setFormDraft} saving={saving || running} onSubmit={(options) => void mutate({ action: "start", options })} /></div>
    </>}
  </>;
}

function GrammarForm({ view, initial, draft, onChange, saving, onSubmit }: { view: GrammarView; initial?: GrammarOptions; draft?: GrammarFormDraft; onChange: (draft: GrammarFormDraft) => void; saving: boolean; onSubmit: (options: GrammarOptions) => void }) {
  const { locale } = useLocale(); const c = grammarMessages[locale];
  const [fields, setFields] = useState<GrammarFormDraft>(() => draft ?? {
    format: initial?.format ?? "lesson", audience: initial?.audience ?? "Adults",
    readerLanguage: initial?.readerLanguage ?? (locale === "fr" ? "French" : "English"), topic: initial?.topic ?? "",
    custom: !!initial?.topic && !(initial?.format === "sketch" ? sketchTopics : view.topics as readonly string[]).includes(initial.topic),
    sources: initial?.sources ?? {}, polish: initial?.polish ?? false,
  });
  const { format, audience, readerLanguage, topic, custom, sources, polish } = fields;
  const topics: readonly string[] = format === "lesson" ? view.topics : sketchTopics;
  function change(patch: Partial<GrammarFormDraft>) { const next = { ...fields, ...patch }; setFields(next); onChange(next); }
  const selection = { parameters: view.availability.parameters > 0 && (sources.parameters ?? true), cqs: view.availability.cqs > 0 && (sources.cqs ?? true), pseudoGloss: sources.pseudoGloss ?? true, documents: view.availability.documents > 0 && (sources.documents ?? true), pairs: view.availability.pairs > 0 && (sources.pairs ?? true) };
  const anyEvidence = sourceKinds.some((kind) => view.availability[kind] > 0);
  const anySelected = selection.parameters || (selection.cqs && selection.pseudoGloss) || selection.documents || selection.pairs;
  const ready = view.canGenerate && view.configured && anySelected && !!topic.trim() && !saving;
  const languageNames = new Intl.DisplayNames([locale], { type: "language", fallback: "none" });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready) onSubmit({ format, topic: topic.trim(), audience: format === "sketch" ? "Linguists" : audience, readerLanguage, sources: selection, polish: view.administrator && format === "lesson" && polish });
  }
  return <form className="grammar-create-layout" onSubmit={submit}>
    <div className="grammar-form-card">
      <fieldset disabled={saving}>
        <section className="grammar-form-section" aria-labelledby="grammar-topic-heading"><div className="grammar-step-heading"><span aria-hidden="true">1</span><div><h2 id="grammar-topic-heading">{c.topicTitle}</h2><p>{c.topicHint}</p></div></div>
          <label className="grammar-field"><span>{c.suggested}</span><select value={custom ? "__custom" : topic} onChange={(event) => { change({ custom: event.target.value === "__custom", topic: event.target.value === "__custom" ? "" : event.target.value }); }}><option value="">{c.chooseTopic}</option>{topics.map((item) => <option value={item} key={item}>{item}</option>)}<option value="__custom">{c.custom}</option></select></label>
          {!custom && <button type="button" className="contribute-text-button grammar-custom-button" onClick={() => { change({ custom: true, topic: "" }); }}><Icon name="plus" />{c.custom}</button>}
          {custom && <label className="grammar-field grammar-custom-topic"><span>{c.customLabel}</span><textarea required rows={3} maxLength={500} value={topic} placeholder={c.customPlaceholder} onChange={(event) => change({ topic: event.target.value })} aria-describedby="grammar-topic-help" /><small id="grammar-topic-help">{c.topicEnglish}</small></label>}
        </section>
        <section className="grammar-form-section" aria-labelledby="grammar-format-heading"><div className="grammar-step-heading"><span aria-hidden="true">2</span><div><h2 id="grammar-format-heading">{c.formatTitle}</h2></div></div>
          <fieldset className="grammar-formats"><legend className="sr-only">{c.formatLegend}</legend>{(["lesson", "sketch"] as const).map((item) => <label className={`grammar-format ${format === item ? "selected" : ""}`} key={item}><input type="radio" name="grammar-format" value={item} checked={format === item} onChange={() => { change({ format: item, ...(!custom ? { topic: "" } : {}) }); }} /><Icon name={item === "lesson" ? "book" : "file"} /><span><strong>{c[item]}</strong><small>{c[item === "lesson" ? "lessonHint" : "sketchHint"]}</small></span><span className="grammar-radio-mark" aria-hidden="true" /></label>)}</fieldset>
          <div className="grammar-fields"><label className="grammar-field"><span>{c.audience}</span><select value={format === "sketch" ? "Linguists" : audience} disabled={format === "sketch"} onChange={(event) => change({ audience: event.target.value as GrammarOptions["audience"] })}>{(["Teenagers", "Adults", "Linguists"] as const).map((item) => <option key={item} value={item}>{c[item]}</option>)}</select>{format === "sketch" && <small>{c.sketchAudience}</small>}</label><label className="grammar-field"><span>{c.readerLanguage}</span><select value={readerLanguage} onChange={(event) => change({ readerLanguage: event.target.value as GrammarOptions["readerLanguage"] })}>{readerLanguages.map((item) => <option key={item} value={item}>{languageNames.of(languageCodes[item]) ?? item}</option>)}</select></label></div>
          {view.administrator && format === "lesson" && <details className="grammar-advanced"><summary>{c.advanced}</summary><label className="grammar-check"><input type="checkbox" checked={polish} onChange={(event) => change({ polish: event.target.checked })} /><span>{c.polish}<small>{c.polishHint}</small></span></label></details>}
        </section>
      </fieldset>
      <div className="grammar-form-footer">
        {!view.configured && <p className="grammar-notice" role="status">{c.providerUnavailable}</p>}
        {!view.canGenerate && <p>{c.noPermission}</p>}
        {!anyEvidence ? <p className="grammar-notice">{c.noEvidence}</p> : !anySelected && <p className="grammar-notice" role="status">{c.noSelection}</p>}
        <button type="submit" className="contribute-primary grammar-create-button" disabled={!ready}>{saving ? c.creating : c.create}<Icon name="arrow-right" /></button><p className="grammar-footnote"><Icon name="book" />{c.createHint}</p>
      </div>
    </div>
    <aside className="grammar-resources" aria-labelledby="grammar-resources-title"><span className="grammar-resource-emblem"><Icon name="story" /></span><h2 id="grammar-resources-title">{c.resources}</h2><p>{c.resourcesHint}</p>
      <ul className="grammar-resource-list">{sourceKinds.map((kind) => <li key={kind}><Icon name={sourceIcons[kind]} /><div><strong>{c.resourceRubrics[kind]}</strong><span>{resourceStatus(kind, view, c)}</span></div>{view.availability[kind] > 0 && <Icon name="check" />}</li>)}</ul>
      {view.inference?.status === "review" && <p className="grammar-inference-note" role="status">{c.inferenceReviewHint}</p>}
      {view.inference?.status === "stale" && <p className="grammar-inference-note" role="status">{c.inferenceStaleHint}</p>}
      <details className="grammar-source-options"><summary>{c.sourceOptions}</summary><p>{c.sourceHint}</p><fieldset disabled={saving}>{sourceKinds.map((kind) => <div key={kind}><label className="grammar-check"><input type="checkbox" checked={selection[kind]} disabled={view.availability[kind] === 0} onChange={(event) => change({ sources: { ...sources, [kind]: event.target.checked } })} /><span>{c.resourceRubrics[kind]}</span></label>{kind === "cqs" && selection.cqs && <label className="grammar-check grammar-nested-check"><input type="checkbox" checked={selection.pseudoGloss} onChange={(event) => change({ sources: { ...sources, pseudoGloss: event.target.checked } })} /><span>{c.pseudoGloss}<small>{c.pseudoGlossHint}</small></span></label>}</div>)}</fieldset></details>
      <div className="grammar-resource-links"><Link href="/contribute"><Icon name="plus" />{c.addSources}<Icon name="arrow-right" /></Link><Link href="/generate">{view.inference?.status === "review" ? c.reviewInference : view.inference?.status === "stale" ? c.updateInference : c.inference}<Icon name="arrow-right" /></Link></div>
    </aside>
  </form>;
}

function stageLabel(stage: GrammarStage, c: GrammarCopy) {
  return ({ preparing: c.preparing, parameters: c.stageParameters, cqs: c.stageCqs, documents: c.stageDocuments, pairs: c.stagePairs, composing: c.composing, polishing: c.polishing, saving: c.savingStage, complete: c.complete })[stage];
}
function GenerationFailure({ run, c, retryDisabled, running, onRetry, onEdit }: { run: GrammarRun; c: GrammarCopy; retryDisabled: boolean; running: boolean; onRetry: () => void; onEdit: () => void }) {
  const stage = run.failure?.stage ?? run.progress.at(-1)?.stage ?? "preparing";
  const detail = run.failure ? c.failureReasons[run.failure.reason] ?? c.failureReasons.unknown : null;
  const fallback = run.error === "documents" ? c.documentError : run.error === "unavailable" ? c.unavailable : run.error === "interrupted" ? c.interrupted : run.error === "tooLarge" ? c.tooLarge : c.failureUnknown;
  const documents = run.error === "documents" || run.failure?.reason === "documentsNotReady" || run.failure?.reason === "documentSearch" || stage === "documents";
  const providerId = supportReference(run.failure?.providerRequestId);
  return <section className="grammar-failure" role="status" aria-label={c.failed}>
    <Icon name="alert" /><h2>{c.failed}</h2><strong>{run.options.topic}</strong>
    <dl className="grammar-settings-list"><dt>{c.failureStage}</dt><dd>{stage === "complete" ? c.failureFinishing : stageLabel(stage, c)}</dd></dl>
    <p><strong>{c.failureReason}</strong><br />{detail?.reason ?? fallback}</p>
    <p><strong>{c.failureNext}</strong><br />{detail?.next ?? c.failureStageHelp[stage]}</p>
    {documents && <Link className="contribute-text-button" href="/contribute">{c.checkDocuments}<Icon name="arrow-right" /></Link>}
    {!documents && (stage === "parameters" || stage === "cqs") && <Link className="contribute-text-button" href="/generate">{c.inference}<Icon name="arrow-right" /></Link>}
    {!documents && stage === "pairs" && <Link className="contribute-text-button" href="/contribute">{c.checkSources}<Icon name="arrow-right" /></Link>}
    <p>{c.failureSupport}</p><dl className="grammar-settings-list"><dt>{c.runReference}</dt><dd><code>{run.id}</code></dd>{providerId && <><dt>{c.providerReference}</dt><dd><code>{providerId}</code></dd></>}</dl>
    {running && <p>{c.waitForCurrent}</p>}
    <div className="grammar-actions"><button className="contribute-primary" disabled={retryDisabled} onClick={onRetry}>{c.tryAgain}<Icon name="arrow-right" /></button><button className="contribute-secondary" onClick={onEdit}>{c.editChoices}</button></div>
  </section>;
}

function GenerationProgress({ run, c }: { run: GrammarRun; c: GrammarCopy }) {
  const stage = run.progress.at(-1)?.stage ?? "preparing";
  const steps: GrammarStage[] = ["preparing", ...(run.options.sources.parameters ? ["parameters" as const] : []), ...(run.options.sources.cqs && run.options.sources.pseudoGloss ? ["cqs" as const] : []), ...(run.options.sources.documents ? ["documents" as const] : []), ...(run.options.sources.pairs ? ["pairs" as const] : []), "composing", ...(run.options.polish ? ["polishing" as const] : []), "saving", "complete"];
  const current = Math.max(0, steps.indexOf(stage));
  return <section className="grammar-progress-card" aria-labelledby="grammar-progress-heading"><span className="grammar-progress-emblem"><Icon name="book" /></span><p className="contribute-eyebrow">{run.options.topic}</p><h2 id="grammar-progress-heading">{c.progressTitle}</h2><p>{c.progressHint}</p><div className="grammar-progress-status" role="status"><span className="grammar-spinner" aria-hidden="true" />{stageLabel(stage, c)}</div><progress aria-label={c.progress} max={steps.length - 1} value={current} /><ol className="grammar-progress-steps">{steps.map((step, index) => <li key={step} className={index < current ? "is-complete" : index === current ? "is-current" : ""} aria-current={index === current ? "step" : undefined}><span>{index < current ? <Icon name="check" /> : index + 1}</span>{stageLabel(step, c)}</li>)}</ol></section>;
}

function GrammarLibrary({ runs, onOpen, onCreate }: { runs: GrammarRun[]; onOpen: (id: string) => void; onCreate: () => void }) {
  const { locale } = useLocale(); const c = grammarMessages[locale];
  const [search, setSearch] = useState("");
  const visible = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).filter((run) => `${run.options.topic} ${run.output?.title ?? ""}`.toLocaleLowerCase(locale).includes(search.toLocaleLowerCase(locale)));
  return <section className="grammar-library"><div className="grammar-library-heading"><div><h2>{c.libraryTitle}</h2><p>{c.libraryIntro}</p></div>{!!runs.length && <label className="grammar-library-search"><Icon name="search" /><span className="sr-only">{c.search}</span><input type="search" placeholder={c.search} value={search} onChange={(event) => setSearch(event.target.value)} /></label>}</div>{!runs.length ? <div className="grammar-empty"><Icon name="book" /><h3>{c.libraryEmpty}</h3><p>{c.libraryEmptyHint}</p><button className="contribute-primary" onClick={onCreate}>{c.newCreation}<Icon name="arrow-right" /></button></div> : !visible.length ? <p className="grammar-empty" role="status">{c.noMatches}</p> : <ul className="grammar-library-list">{visible.map((run) => <li key={run.id}><button onClick={() => onOpen(run.id)}><span className="grammar-library-icon"><Icon name={run.options.format === "lesson" ? "book" : "file"} /></span><span className="grammar-library-description"><small>{c[run.options.format]} · {run.options.readerLanguage}</small><strong>{run.output?.title || run.options.topic}</strong><span>{new Date(run.startedAt).toLocaleDateString(locale, { dateStyle: "medium" })} · {run.sharedAt ? c.shared : c.private}</span></span><span className={`grammar-library-status ${run.status}`}>{run.status === "running" ? c.running : run.status === "failed" ? c.failedBadge : c.viewDraft}</span><Icon name="arrow-right" /></button></li>)}</ul>}</section>;
}

function FeedbackForm({ c, initial, onChange, saving, saved, onSubmit }: { c: GrammarCopy; initial?: GrammarFeedback; onChange: (value: GrammarFeedback) => void; saving: boolean; saved: boolean; onSubmit: (value: GrammarFeedback) => void }) {
  const [feedback, setFeedback] = useState<GrammarFeedback>(initial ?? { errors: 0, completeness: 5, clarity: 5, usefulness: 5, confidence: 5, comments: "" });
  function change(patch: Partial<GrammarFeedback>) { const next = { ...feedback, ...patch }; setFeedback(next); onChange(next); }
  return <details className="grammar-feedback"><summary><Icon name="story" />{c.feedback}</summary>{saved ? <p role="status" className="grammar-feedback-saved"><Icon name="check" />{c.feedbackSaved}</p> : <form onSubmit={(event) => { event.preventDefault(); onSubmit(feedback); }}><p>{c.feedbackHint}</p><fieldset disabled={saving} className="grammar-feedback-fields">{(["errors", "completeness", "clarity", "usefulness", "confidence"] as const).map((field) => <label key={field} htmlFor={`feedback-${field}`} className="grammar-rating"><span>{c[field]}<output htmlFor={`feedback-${field}`}>{feedback[field]}</output></span><input id={`feedback-${field}`} type="range" min={field === "errors" ? 0 : 1} max={9} step={1} value={feedback[field]} onChange={(event) => change({ [field]: Number(event.target.value) })} /><small>{c[`${field}Scale`]}</small></label>)}<label className="grammar-field grammar-feedback-comments"><span>{c.comments}</span><textarea rows={3} maxLength={4000} value={feedback.comments} onChange={(event) => change({ comments: event.target.value })} /></label></fieldset><button className="contribute-secondary" disabled={saving} type="submit">{saving ? c.saving : c.sendFeedback}<Icon name="arrow-right" /></button></form>}</details>;
}
