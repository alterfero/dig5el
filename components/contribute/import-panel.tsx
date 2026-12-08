"use client";
import { useState } from "react";
import type { ContributeCopy } from "../../i18n/contribute";
import { contributeMessages } from "../../i18n/contribute";
import { downloadBlob, ImportError, importDocument, maximumFileBytes, parseFlextext, parsePairs, previewRows, readAttachment, type ImportRow, type BaselineDiagnostic, type FlextextIssue } from "../../lib/contribute/imports";
import { emptySentence, newSource, type Source } from "../../lib/contribute/model";
import { Icon } from "../icon";
import { useLocale } from "../locale-provider";
import { SentenceGlosses } from "./sentence-glosses";

export function importErrorMessage(error: unknown, c: ContributeCopy): string {
  if (!(error instanceof ImportError)) return c.importErrorMalformed;
  if (error.diagnostic) {
    const templates = {
      singleColumn: c.importSingleColumn, unnamedColumn: c.importUnnamedColumn, duplicateHeader: c.importDuplicateHeader,
      rowWidth: c.importRowWidth, unclosedQuote: c.importUnclosedQuote, unexpectedQuote: c.importUnexpectedQuote,
      afterQuote: c.importAfterQuote, headerOnly: c.importHeaderOnly, jsonFields: c.importJsonFields, encoding: c.importEncoding,
    };
    const details = error.diagnostic;
    return templates[details.reason].replace(/\{(line|column|name|expected|actual)\}/gu, (_, key: "line" | "column" | "name" | "expected" | "actual") => String(details[key] ?? ""));
  }
  return ({ format: c.importErrorFormat, empty: c.importErrorEmpty, tooLarge: c.importErrorTooLarge, columns: c.importErrorColumns, language: c.importErrorLanguage, malformed: c.importErrorMalformed,
    questionnaireTemplate: c.importErrorQuestionnaireTemplate, questionnaireSheets: c.importErrorQuestionnaireSheets, questionnaireRows: c.importErrorQuestionnaireRows, questionnaireTooLarge: c.importErrorQuestionnaireTooLarge })[error.code];
}

export function ImportPanel({ kind, language, onAdd, onCancel }: { kind: "pairs" | "documents" | "plaid"; language: string; onAdd: (sources: Source[]) => void; onCancel: () => void }) {
  const { locale } = useLocale(); const c = contributeMessages[locale];
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [referenceColumn, setReferenceColumn] = useState("source");
  const [targetColumn, setTargetColumn] = useState("target");
  const [translationLanguages, setTranslationLanguages] = useState<string[]>([]);
  const [translationLanguage, setTranslationLanguage] = useState("");
  const [referenceLanguage, setReferenceLanguage] = useState("English");
  const [title, setTitle] = useState("");
  const [documents, setDocuments] = useState<Source[]>([]);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [baselineLanguage, setBaselineLanguage] = useState("");
  const [flexIssues, setFlexIssues] = useState<FlextextIssue[]>([]);
  function applyFlexPreview(parsed: ReturnType<typeof parseFlextext>) {
    setBaselineLanguage(parsed.selectedBaseline); setFlexIssues(parsed.issues);
    const incomplete = new Set(parsed.issues.filter((issue) => issue.missingWords > 0).map((issue) => issue.phrase));
    setRows(previewRows(parsed.rows).map((item) => incomplete.has(item.line) ? { ...item, issue: "missing", included: false } : item));
    setKeepMissing(false); setPage(0);
  }
  const [baselineDiagnostics, setBaselineDiagnostics] = useState<BaselineDiagnostic[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [keepMissing, setKeepMissing] = useState(false);
  const included = rows.filter((item) => item.included);

  async function readFiles(files: File[]) {
    setError(""); setFlexIssues([]); setBaselineDiagnostics([]); setFileErrors([]); setBusy(true); setReviewing(false); setRows([]); setPage(0); setKeepMissing(false);
    try {
      if (kind === "documents") {
        const results = await Promise.allSettled(files.slice(0, 20).map((item) => importDocument(item, language)));
        setDocuments(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
        setFileErrors(results.flatMap((result, index) => result.status === "rejected" ? [`${files[index].name}: ${importErrorMessage(result.reason, c)}`] : []));
        if (files.length > 20) setFileErrors((current) => [...current, c.importErrorDocumentBatch]);
        setReviewing(true);
      } else {
        const input = files[0]; if (!input) return;
        if (input.size > maximumFileBytes) throw new ImportError("tooLarge");
        setFile(input); const raw = await input.text(); setText(raw); setTitle(input.name.replace(/\.[^.]+$/u, ""));
        if (kind === "plaid") {
          if (!/\.flextext$/iu.test(input.name)) throw new ImportError("format");
          const parsed = parseFlextext(raw);
          setBaselineDiagnostics(parsed.baselineDiagnostics);
          setTranslationLanguages(parsed.translationLanguages); setTranslationLanguage(parsed.translationLanguages[0] ?? "");
          setReferenceLanguage(parsed.translationLanguages[0] || "");
          applyFlexPreview(parsed); setTitle(parsed.title || input.name.replace(/\.[^.]+$/u, ""));
        } else {
          const parsed = parsePairs(raw, input.name); setColumns(parsed.columns); setReferenceColumn("source"); setTargetColumn("target"); setRows(previewRows(parsed.rows));
        }
        setReviewing(true);
      }
    } catch (cause) { setError(importErrorMessage(cause, c)); }
    finally { setBusy(false); }
  }
  function mapColumns(reference: string, target: string) {
    setReferenceColumn(reference); setTargetColumn(target); setError(""); setKeepMissing(false); setRows([]); setPage(0);
    if (reference && reference === target) { setError(c.importSameColumn); return; }
    try { setRows(previewRows(parsePairs(text, file!.name, reference, target).rows)); }
    catch (cause) { setError(importErrorMessage(cause, c)); }
  }
  async function finish() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (kind === "documents") { onAdd(documents); return; }
      if (!file || !included.length || !title.trim()) return;
      const attachment = await readAttachment(file);
      const source: Source = {
        ...newSource("pairs", language, title.trim()), originKind: kind === "plaid" ? "plaid-export" : "upload",
        origin: kind === "plaid" ? `PLAID · ${file.name}` : file.name,
        referenceLanguage, attachment, rows: included.map((item) => item.row),
        ...(kind === "plaid" ? { original: { importReport: { baselineLanguage, translationLanguage, issues: flexIssues, includedPhrases: included.map((item) => item.line), excludedPhrases: rows.filter((item) => !item.included).map((item) => item.line) } } } : {}),
      };
      onAdd([source]);
    } catch (cause) { setError(importErrorMessage(cause, c)); }
    finally { setBusy(false); }
  }

  return <section className="contribute-import-panel" aria-label={kind === "plaid" ? c.addPlaid : kind === "documents" ? c.addDocuments : c.addPairs}>
    <div className="contribute-panel-heading"><div><span className="contribute-eyebrow">{c.newSource}</span><h2>{kind === "plaid" ? c.addPlaid : kind === "documents" ? c.addDocuments : c.addPairs}</h2></div><button className="contribute-icon-button" aria-label={c.close} onClick={onCancel}><Icon name="close" /></button></div>
    <ol className="contribute-import-steps"><li className={!reviewing ? "active" : ""}><span>1</span>{c.choose}</li><li className={reviewing ? "active" : ""}><span>2</span>{c.preview}</li><li><span>3</span>{c.finish}</li></ol>
    <p>{kind === "plaid" ? c.plaidInstructions : kind === "documents" ? c.documentIntro : c.pairsIntro}</p>
    {kind === "documents" && <p className="contribute-import-guidance">{c.indexSaveNotice}</p>}
    {kind === "plaid" && <p className="contribute-import-guidance">{c.plaidIndependent} <a href="https://larc-iu.github.io/plaid/igt-guide.html" rel="noreferrer" target="_blank">{c.importGuide}<Icon name="external" /></a></p>}
    <label className="contribute-dropzone"><Icon name="upload" /><strong>{busy ? c.processing : kind === "documents" ? c.addFiles : c.chooseFile}</strong><span>{kind === "plaid" ? c.plaidFormat : kind === "pairs" ? c.pairsFormats : "PDF · DOCX · TXT"}</span><input aria-label={c.chooseFile} type="file" disabled={busy} multiple={kind === "documents"} accept={kind === "plaid" ? ".flextext" : kind === "documents" ? ".pdf,.docx,.txt" : ".csv,.tsv,.json"} onChange={(event) => { const files = Array.from(event.target.files ?? []); if (files.length) void readFiles(files); event.target.value = ""; }} /></label>
    {kind === "pairs" && !reviewing && <div className="contribute-import-alternatives"><button className="contribute-text-button" onClick={() => downloadBlob(new Blob(["source,target\n"], { type: "text/csv" }), "dig4el_sentence_pairs.csv")}><Icon name="download" />{c.template}</button><button className="contribute-secondary" onClick={() => onAdd([{ ...newSource("pairs", language, c.blankCollection), rows: [emptySentence()] }])}><Icon name="plus" />{c.manualPairs}</button></div>}
    {error && <p className="contribute-error" role="alert">{error}</p>}
    {baselineDiagnostics.length > 1 && <details className="contribute-import-guidance"><summary>{c.baselineDetails}</summary>
      <p>{c.baselineDiagnosticHint}</p>
      <ul>{baselineDiagnostics.map((group) => <li key={group.language}>
        <strong>{group.language ? <code>{JSON.stringify(group.language)}</code> : c.baselineMissingCode}</strong>
        {" · "}{c.baselineCounts.replace("{phrase}", String(group.phraseItems)).replace("{word}", String(group.wordItems))}
        <ul>{group.samples.map((sample, index) => <li key={index}>
          {c.baselineLocation.replace("{text}", String(sample.textNumber)).replace("{phrase}", String(sample.phraseNumber))}
          {sample.title && <> · {sample.title}</>}{sample.segment && <> · {c.baselineSegment} {sample.segment}</>}
          {" · "}{sample.level === "phrase" ? c.baselinePhraseItem : c.baselineWordItem}: <q>{sample.value}</q>
        </li>)}</ul>
      </li>)}</ul>
    </details>}
    {fileErrors.map((message) => <p className="contribute-error" key={message} role="alert">{message}</p>)}
    {reviewing && kind === "documents" && <><p>{c.documentReady}</p><div className="contribute-document-imports">{documents.map((doc) => <label key={doc.id}><Icon name="file" /><span>{doc.attachment?.name}</span><input aria-label={`${c.sourceTitle}: ${doc.attachment?.name}`} maxLength={300} value={doc.title} onChange={(event) => setDocuments((current) => current.map((item) => item.id === doc.id ? { ...item, title: event.target.value } : item))} /></label>)}</div></>}
    {reviewing && kind !== "documents" && <>
      <p className="contribute-muted">{file?.name} · {c.previewHint}</p>
      <div className="contribute-fields"><label className="contribute-span"><span>{c.sourceTitle}</span><input value={title} maxLength={300} onChange={(event) => setTitle(event.target.value)} /></label>
        <label><span>{c.targetLanguage}</span><input value={language} readOnly /></label>
        <label><span>{c.referenceLanguage}</span><input value={referenceLanguage} maxLength={100} onChange={(event) => setReferenceLanguage(event.target.value)} /></label>
        {kind === "pairs" && !/\.json$/iu.test(file?.name ?? "") && <><label><span>{c.targetColumn}</span><select value={columns.includes(targetColumn) ? targetColumn : ""} onChange={(event) => mapColumns(referenceColumn, event.target.value)}><option value="">{c.selectColumn}</option>{columns.map((column) => <option key={column} value={column}>{column}</option>)}</select></label><label><span>{c.referenceColumn}</span><select value={columns.includes(referenceColumn) ? referenceColumn : ""} onChange={(event) => mapColumns(event.target.value, targetColumn)}><option value="">{c.selectColumn}</option>{columns.map((column) => <option key={column} value={column}>{column}</option>)}</select></label></>}
        {kind === "plaid" && baselineDiagnostics.length > 1 && <label className="contribute-span"><span>{c.baselineChoice}</span><select value={baselineLanguage} onChange={(event) => applyFlexPreview(parseFlextext(text, translationLanguage, event.target.value))}>{baselineDiagnostics.map((item) => <option key={item.language} value={item.language}>{item.language || c.baselineMissingCode} · {item.samples[0]?.value}</option>)}</select></label>}
        {kind === "plaid" && translationLanguages.length > 1 && <label className="contribute-span"><span>{c.plaidTranslations}</span><select value={translationLanguage} onChange={(event) => { setTranslationLanguage(event.target.value); setReferenceLanguage(event.target.value); applyFlexPreview(parseFlextext(text, event.target.value, baselineLanguage)); }}>{translationLanguages.map((item) => <option key={item} value={item}>{item || c.unknownLanguage}</option>)}</select></label>}
      </div>
      {kind === "pairs" && !rows.length && !error && <p className="contribute-import-guidance" role="status">{c.importMappingNeeded}</p>}
      {kind === "plaid" && <div className="contribute-import-guidance">
        <p>{c.baselineImportHint}</p><p>{c.plaidPreserve}</p>
        <p role="status">{c.flexSummary.replace("{included}", String(included.length)).replace("{total}", String(rows.length)).replace("{excluded}", String(rows.length - included.length))}</p>
        {flexIssues.length > 0 && <details><summary>{c.flexIssues.replace("{count}", String(flexIssues.length))}</summary><ul>{flexIssues.map((issue) => <li key={issue.phrase}>{c.flexIssueRow.replace("{phrase}", String(issue.phrase)).replace("{words}", String(issue.missingWords))}{issue.missingBaseline && <> · {c.flexNoBaseline}</>}{issue.missingTranslation && <> · {c.flexNoTranslation}</>}</li>)}</ul></details>}
      </div>}
      {rows.some((item) => item.issue === "missing") && <label className="contribute-check"><input type="checkbox" checked={keepMissing} onChange={(event) => { const checked = event.target.checked; setKeepMissing(checked); setRows((current) => current.map((item) => item.issue === "missing" ? { ...item, included: checked } : item)); }} />{c.keepMissing}</label>}
      {rows.length > 0 && <div className="contribute-preview-table"><table><thead><tr><th>{c.include}</th><th>{language}</th><th>{referenceLanguage || c.translation}</th><th>{c.preview}</th></tr></thead><tbody>{rows.slice(page * 10, (page + 1) * 10).map((item) => <tr key={item.row.id}><td><input aria-label={`${c.include} ${item.line}`} type="checkbox" checked={item.included} onChange={(event) => setRows((current) => current.map((other) => other.row.id === item.row.id ? { ...other, included: event.target.checked } : other))} /></td><td><span dir="auto">{item.row.translation || "—"}</span><SentenceGlosses glosses={item.row.glosses} translation={item.row.translation} compact /></td><td dir="auto">{item.row.reference || "—"}</td><td><span className={item.issue ? "contribute-badge attention" : "contribute-badge"}>{item.issue === "missing" ? c.missing : item.issue === "duplicate" ? c.duplicate : c.ready}</span></td></tr>)}</tbody></table></div>}
      {rows.length > 10 && <div className="contribute-pager"><button className="contribute-text-button" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>{c.previous}</button><span>{c.previewPage} {page + 1} / {Math.ceil(rows.length / 10)}</span><button className="contribute-text-button" disabled={(page + 1) * 10 >= rows.length} onClick={() => setPage((current) => current + 1)}>{c.next}</button></div>}
    </>}
    {reviewing && <div className="contribute-import-footer"><span>{kind === "documents" ? `${documents.length} ${c.pendingFiles}` : `${included.length} / ${rows.length} ${c.importSelection}`}</span><button className="contribute-primary" disabled={busy || (kind === "documents" ? !documents.length || documents.some((doc) => !doc.title.trim()) : !included.length || !title.trim() || !referenceLanguage.trim())} onClick={() => void finish()}>{c.finish}<Icon name="arrow-right" /></button></div>}
  </section>;
}
