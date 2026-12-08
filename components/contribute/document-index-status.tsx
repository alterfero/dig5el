"use client";

import type { ContributeCopy } from "../../i18n/contribute";
import type { DocumentIndexStatus } from "../../lib/contribute/document-index";
import type { SourceSummary } from "../../lib/contribute/model";
import { useLocale } from "../locale-provider";
import { Icon } from "../icon";
import type { DocumentIndexController } from "./use-document-index";

type DisplayStatus = DocumentIndexStatus["status"] | "unsaved" | "pending" | "checking" | "unknown";
function displayStatus(id: string, saved: boolean, index: DocumentIndexController): DisplayStatus {
  if (!saved) return "unsaved";
  if (index.loadError) return "unknown";
  if (!index.snapshot) return "checking";
  if (!index.snapshot.configured) return "unavailable";
  return index.snapshot.documents[id]?.status ?? "pending";
}
function label(status: DisplayStatus, c: ContributeCopy): string {
  return ({ unsaved: c.indexUnsaved, pending: c.indexPending, checking: c.indexChecking, unknown: c.indexUnknown,
    queued: c.indexQueued, uploading: c.indexUploading, indexing: c.indexIndexing, ready: c.indexReady, failed: c.indexFailed, unavailable: c.indexUnavailable })[status];
}
function errorMessage(error: DocumentIndexStatus["error"] | undefined, c: ContributeCopy): string {
  switch (error) {
    case "not_configured": return c.indexUnavailableHelp;
    case "authentication": return c.indexAuthenticationHelp;
    case "rate_limit": return c.indexRateLimitHelp;
    case "unsupported_file": case "invalid_file": return c.indexFileHelp;
    case "timeout": return c.indexTimeoutHelp;
    case "interrupted": return c.indexInterruptedHelp;
    case "missing": return c.indexMissingHelp;
    default: return c.indexFailedHelp;
  }
}

export function DocumentIndexBadge({ id, saved, index, c }: { id: string; saved: boolean; index: DocumentIndexController; c: ContributeCopy }) {
  const status = displayStatus(id, saved, index);
  return <span className={`contribute-badge contribute-index-badge ${status === "ready" ? "reviewed" : status === "failed" || status === "unavailable" || status === "unknown" ? "attention" : ""}`}>{label(status, c)}</span>;
}

export function DocumentIndexSummary({ sources, index, c }: { sources: SourceSummary[]; index: DocumentIndexController; c: ContributeCopy }) {
  const hasSavedDocuments = sources.some((source) => source.version > 0);
  const statuses = sources.map((source) => displayStatus(source.id, source.version > 0, index));
  const ready = statuses.filter((status) => status === "ready").length;
  const processing = statuses.filter((status) => ["queued", "uploading", "indexing"].includes(status)).length;
  const attention = statuses.filter((status) => ["failed", "unavailable", "pending"].includes(status)).length;
  const unsaved = statuses.filter((status) => status === "unsaved").length;
  return <div className="contribute-index-summary">
    <strong>{c.indexTitle}</strong>
    <p role="status" aria-atomic="true">{hasSavedDocuments && index.loadError ? c.indexUnknown : hasSavedDocuments && !index.snapshot ? c.indexChecking : [
      c.indexSummaryReady.replace("{ready}", String(ready)).replace("{total}", String(sources.length)),
      processing ? c.indexSummaryProcessing.replace("{count}", String(processing)) : "",
      attention ? c.indexSummaryAttention.replace("{count}", String(attention)) : "",
      unsaved ? c.indexSummaryUnsaved.replace("{count}", String(unsaved)) : "",
    ].filter(Boolean).join(" · ")}</p>
    {hasSavedDocuments && index.loadError && <><p>{c.indexLoadError}</p><button className="contribute-text-button" onClick={index.refresh}>{c.indexRefresh}</button></>}
  </div>;
}

export function DocumentIndexPanel({ id, saved, index, canEdit, disabled, c }: { id: string; saved: boolean; index: DocumentIndexController; canEdit: boolean; disabled: boolean; c: ContributeCopy }) {
  const { locale } = useLocale();
  const status = displayStatus(id, saved, index);
  const record = index.snapshot?.documents[id];
  const processing = ["queued", "uploading", "indexing"].includes(status);
  const starting = index.starting.includes(id);
  const retryable = saved && index.snapshot?.configured && ["pending", "failed", "unavailable"].includes(status);
  const description = ({ unsaved: c.indexUnsavedHelp, pending: c.indexPendingHelp, checking: c.indexCheckingHelp, unknown: c.indexLoadError,
    queued: c.indexQueuedHelp, uploading: c.indexUploadingHelp, indexing: c.indexIndexingHelp, ready: c.indexReadyHelp,
    failed: errorMessage(record?.error, c), unavailable: record?.error === "authentication" ? c.indexAuthenticationHelp : c.indexUnavailableHelp })[status];
  return <section className={`contribute-index-panel ${status}`} aria-label={c.indexTitle}>
    <div className="contribute-index-heading"><span aria-hidden="true">{processing ? <span className="auth-spinner" /> : <Icon name={status === "ready" ? "check" : "search"} />}</span><div><span className="contribute-eyebrow">{c.indexTitle}</span><h3 role="status" aria-atomic="true">{label(status, c)}</h3></div></div>
    <p>{description}</p>
    {processing && <ol className="contribute-index-steps" aria-label={c.indexSteps}>{[
      ["queued", c.indexStepQueued], ["uploading", c.indexStepUploading], ["indexing", c.indexStepIndexing], ["ready", c.indexStepReady],
    ].map(([step, text]) => <li key={step} aria-current={step === status ? "step" : undefined}>{text}</li>)}</ol>}
    {status === "ready" && record?.completedAt && <small>{c.indexCompletedAt} <time dateTime={record.completedAt}>{new Date(record.completedAt).toLocaleString(locale === "fr" ? "fr-FR" : "en-GB", { dateStyle: "medium", timeStyle: "short" })}</time></small>}
    {status === "unknown" && <button className="contribute-secondary" onClick={index.refresh}>{c.indexRefresh}</button>}
    {retryable && canEdit && <button className="contribute-secondary" disabled={disabled || starting} onClick={() => void index.start(id)}>{starting ? c.indexStarting : status === "pending" ? c.indexStart : c.indexRetry}</button>}
    {retryable && !canEdit && <small>{c.indexWriterHelp}</small>}
    {index.actionErrors.includes(id) && <p className="contribute-index-error" role="alert">{c.indexActionError}</p>}
  </section>;
}
