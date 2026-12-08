import { emptySentence, newSource, sentenceKey, sentenceWords, startQuestionnaire, type QuestionnaireTemplate, type Sentence, type Source } from "./model";
import { isSource, maximumSourceBytes } from "./validation";
import type { QuestionnaireImportIssue, QuestionnaireImportReport } from "./questionnaire-report";

export type ImportDiagnostic = {
  reason: "singleColumn" | "unnamedColumn" | "duplicateHeader" | "rowWidth" | "unclosedQuote" | "unexpectedQuote" | "afterQuote" | "headerOnly" | "jsonFields" | "encoding";
  line?: number; column?: number; name?: string; expected?: number; actual?: number;
};

export class ImportError extends Error {
  constructor(readonly code: "format" | "empty" | "tooLarge" | "columns" | "language" | "malformed" | "questionnaireTemplate" | "questionnaireSheets" | "questionnaireRows" | "questionnaireTooLarge", readonly diagnostic?: ImportDiagnostic) {
    super(code);
  }
}

export const maximumFileBytes = 10 * 1024 * 1024;
export const maximumRows = 5000;
export type ImportRow = { row: Sentence; line: number; issue: "missing" | "duplicate" | null; included: boolean };

/** RFC 4180-style quoting, including escaped quotes and embedded newlines. */
export function parseDelimited(text: string, delimiter = ",", rowLines: number[] = [], firstLine = 1): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  const input = text.replace(/^\uFEFF/u, "");
  let line = firstLine, rowLine = firstLine, quoteLine = firstLine;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    const currentLine = line;
    if (char === "\n" || (char === "\r" && input[i + 1] !== "\n")) line++;
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === '"' && !field && !closed) { quoted = true; quoteLine = currentLine; }
    else if (char === delimiter || char === "\n" || char === "\r") {
      row.push(field); field = ""; closed = false;
      if (char !== delimiter) {
        if (row.some((cell) => cell.trim())) { rows.push(row); rowLines.push(rowLine); }
        row = [];
        if (char === "\r" && input[i + 1] === "\n") { i++; line++; }
        rowLine = line;
      }
    } else {
      if (closed || char === '"') throw new ImportError("malformed", { reason: closed ? "afterQuote" : "unexpectedQuote", line: currentLine, column: row.length + 1 });
      field += char;
    }
  }
  if (quoted) throw new ImportError("malformed", { reason: "unclosedQuote", line: quoteLine, column: row.length + 1 });
  row.push(field);
  if (row.some((cell) => cell.trim())) { rows.push(row); rowLines.push(rowLine); }
  if (rows.length > maximumRows + 1) throw new ImportError("tooLarge");
  return rows;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ImportError("format");
  return value as Record<string, unknown>;
}
function str(value: unknown): string { return typeof value === "string" ? value : ""; }

function parsePairTable(text: string, filename: string): { table: string[][]; lines: number[] } {
  if (text.includes("\0") || text.includes("\uFFFD")) throw new ImportError("malformed", { reason: "encoding" });
  let input = text.replace(/^\uFEFF/u, "");
  const leading = /^(?:[ \t]*(?:\r\n|\r|\n))+/u.exec(input)?.[0] ?? "";
  let firstLine = 1 + (leading.match(/\r\n|\r|\n/gu)?.length ?? 0);
  input = input.slice(leading.length);
  const declaration = /^sep=([,;\t])[ \t]*(?:\r\n|\r|\n)/iu.exec(input);
  let delimiter = /\.tsv$/iu.test(filename) ? "\t" : ",";
  if (declaration) {
    delimiter = declaration[1];
    input = input.slice(declaration[0].length);
    firstLine++;
  } else {
    // Spreadsheet exports may change the separator without changing .csv.
    // Inspect only the header, excluding punctuation inside quoted names.
    const separators = new Set<string>();
    let quoted = false;
    for (let i = 0; i < input.length; i++) {
      const char = input[i];
      if (char === '"') {
        if (quoted && input[i + 1] === '"') i++;
        else quoted = !quoted;
      } else if (!quoted) {
        if (char === "\r" || char === "\n") break;
        if (char === "," || char === ";" || char === "\t") separators.add(char);
      }
    }
    delimiter = [delimiter, ",", ";", "\t"].find((candidate) => separators.has(candidate)) ?? delimiter;
  }
  const lines: number[] = [];
  return { table: parseDelimited(input, delimiter, lines, firstLine), lines };
}

export function parsePairs(text: string, filename: string, referenceColumn = "source", translationColumn = "target"): { columns: string[]; rows: Sentence[]; original: unknown } {
  if (/\.json$/iu.test(filename)) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new ImportError("malformed"); }
    if (!Array.isArray(parsed)) throw new ImportError("format");
    if (parsed.length > maximumRows) throw new ImportError("tooLarge");
    const rows = parsed.map((value, index) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new ImportError("columns", { reason: "jsonFields", line: index + 1 });
      const entry = record(value);
      if (typeof entry.source !== "string" || typeof entry.target !== "string") throw new ImportError("columns", { reason: "jsonFields", line: index + 1 });
      return { ...emptySentence(), reference: entry.source, translation: entry.target, comments: str(entry.comments), description: str(entry.description), original: entry };
    });
    if (!rows.length) throw new ImportError("empty");
    return { columns: ["source", "target"], rows, original: parsed };
  }
  if (!/\.(csv|tsv)$/iu.test(filename)) throw new ImportError("format");
  const { table, lines } = parsePairTable(text, filename);
  const [header, ...body] = table;
  if (!header) throw new ImportError("empty");
  if (!body.length) throw new ImportError("empty", { reason: "headerOnly", line: lines[0] });
  // Map each named column to its first occurrence. Unselected columns, including
  // unnamed or repeated headings and data beyond the header, do not affect imports.
  const columns: string[] = [];
  const columnIndexes: number[] = [];
  header.forEach((cell, index) => {
    const name = cell.trim();
    if (name && !columns.includes(name)) { columns.push(name); columnIndexes.push(index); }
  });
  if (columns.length < 2) throw new ImportError("columns", { reason: "singleColumn", actual: columns.length, line: lines[0] });
  if (!columns.includes(referenceColumn) || !columns.includes(translationColumn) || referenceColumn === translationColumn) {
    return { columns, rows: [], original: text };
  }
  const referenceIndex = columnIndexes[columns.indexOf(referenceColumn)], translationIndex = columnIndexes[columns.indexOf(translationColumn)];
  const minimumWidth = Math.max(referenceIndex, translationIndex) + 1;
  for (const [index, cells] of body.entries()) {
    if (cells.length < minimumWidth) {
      throw new ImportError("malformed", { reason: "rowWidth", line: lines[index + 1], expected: minimumWidth, actual: cells.length });
    }
  }
  const rows = body.map((cells) => {
    return { ...emptySentence(), reference: cells[referenceIndex], translation: cells[translationIndex], original: cells };
  });
  return { columns, rows, original: text };
}

export function previewRows(rows: Sentence[], existing: Sentence[] = []): ImportRow[] {
  const seen = new Set(existing.map(sentenceKey));
  return rows.map((row, index) => {
    const key = sentenceKey(row);
    const issue = !row.reference.trim() || !row.translation.trim() ? "missing" : seen.has(key) ? "duplicate" : null;
    seen.add(key);
    return { row, line: index + 1, issue, included: issue === null };
  });
}

export type BaselineDiagnostic = {
  language: string;
  phraseItems: number;
  wordItems: number;
  samples: { textNumber: number; title: string; phraseNumber: number; segment: string; level: "phrase" | "word"; value: string }[];
};

/** Uses only declared FLEx item types; language variants are explicit user choices. */
export type FlextextIssue = { phrase: number; missingWords: number; missingBaseline: boolean; missingTranslation: boolean };
export function parseFlextext(text: string, language?: string, baselineLanguage?: string): { rows: Sentence[]; translationLanguages: string[]; baselineLanguages: string[]; baselineDiagnostics: BaselineDiagnostic[]; selectedBaseline: string; issues: FlextextIssue[]; title: string } {
  if (/<!DOCTYPE|<!ENTITY/iu.test(text)) throw new ImportError("malformed");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror") || !doc.querySelector("interlinear-text")) throw new ImportError("format");
  const phrases = Array.from(doc.querySelectorAll("interlinear-text phrase"));
  if (!phrases.length) throw new ImportError("empty");
  if (phrases.length > maximumRows) throw new ImportError("tooLarge");
  const directItems = (element: Element, type: string) => Array.from(element.children).filter((node) => node.tagName === "item" && node.getAttribute("type") === type);
  const translationLanguages = [...new Set(phrases.flatMap((phrase) => directItems(phrase, "gls").map((item) => item.getAttribute("lang") ?? "")))];
  const texts = Array.from(doc.querySelectorAll("interlinear-text"));
  const diagnostics = new Map<string, BaselineDiagnostic>();
  const phraseNumbers = new Map<Element, number>();
  for (const phrase of phrases) {
    const parent = phrase.closest("interlinear-text")!;
    const phraseNumber = (phraseNumbers.get(parent) ?? 0) + 1;
    phraseNumbers.set(parent, phraseNumber);
    const items = directItems(phrase, "txt");
    const level = items.length ? "phrase" : "word";
    // Match the baseline detector exactly: word text is used only without phrase text.
    for (const item of items.length ? items : Array.from(phrase.querySelectorAll('words > word > item[type="txt"]'))) {
      const language = item.getAttribute("lang") ?? "";
      const group = diagnostics.get(language) ?? { language, phraseItems: 0, wordItems: 0, samples: [] };
      if (level === "phrase") group.phraseItems++; else group.wordItems++;
      if (group.samples.length < 3) group.samples.push({
        textNumber: texts.indexOf(parent) + 1,
        title: (directItems(parent, "title")[0]?.textContent ?? "").slice(0, 120),
        phraseNumber,
        segment: (directItems(phrase, "segnum")[0]?.textContent ?? "").slice(0, 80),
        level, value: (item.textContent ?? "").slice(0, 160),
      });
      diagnostics.set(language, group);
    }
  }
  const baselineDiagnostics = [...diagnostics.values()];
  const baselineLanguages = baselineDiagnostics.map((item) => item.language);
  const selectedLanguage = language ?? translationLanguages[0];
  const selectedBaseline = baselineLanguage ?? baselineLanguages[0] ?? "";
  const issues: FlextextIssue[] = [];
  const matching = (items: Element[]) => items.find((item) => (item.getAttribute("lang") ?? "") === selectedBaseline && item.textContent?.trim());
  const rows = phrases.map((phrase, index) => {
    const baseline = matching(directItems(phrase, "txt"))?.textContent;
    let missingWords = 0;
    let foundWords = 0;
    const reconstructed = baseline ? "" : Array.from(phrase.querySelectorAll("words > word")).map((word) => {
      const texts = directItems(word, "txt");
      const selected = matching(texts);
      if (selected) { foundWords++; return selected.textContent; }
      // Punctuation-only tokens do not need a matching writing-system tag.
      if (!texts.length) return directItems(word, "punct")[0]?.textContent ?? "";
      missingWords++;
      return "□";
    }).filter(Boolean).join(" ");
    const translation = baseline ?? (foundWords ? reconstructed : "");
    const reference = directItems(phrase, "gls").find((item) => (item.getAttribute("lang") ?? "") === selectedLanguage)?.textContent ?? "";
    // Phrase gls items are free translations. Only word/morph gls items are
    // interlinear glosses; keep all their languages, independent of that choice.
    const annotations = (element: Element, type: string) => directItems(element, type)
      .filter((item) => item.textContent?.trim())
      .map((item) => ({ language: item.getAttribute("lang") ?? "", text: item.textContent ?? "" }));
    const glossWords = Array.from(phrase.querySelectorAll("words > word")).map((word) => ({
      text: matching(directItems(word, "txt"))?.textContent ?? directItems(word, "punct")[0]?.textContent ?? "",
      glosses: annotations(word, "gls"),
      morphemes: Array.from(word.querySelectorAll("morphemes > morph")).map((morph) => ({
        forms: annotations(morph, "txt"), glosses: annotations(morph, "gls"), type: morph.getAttribute("type") ?? "",
      })),
    }));
    const hasGlosses = glossWords.some((word) => word.glosses.length || word.morphemes.some((morph) => morph.glosses.length));
    if (missingWords || !translation.trim() || !reference.trim()) issues.push({ phrase: index + 1, missingWords, missingBaseline: !translation.trim(), missingTranslation: !reference.trim() });
    return {
      ...emptySentence(), translation, reference,
      ...(hasGlosses ? { glosses: { baseline: translation, baselineLanguage: selectedBaseline, words: glossWords } } : {}),
      speaker: phrase.getAttribute("speaker") ?? "", comments: directItems(phrase, "note").map((item) => item.textContent).join("\n"),
      // Keep every XML annotation and language variant, even when not editable here.
      original: new XMLSerializer().serializeToString(phrase),
    };
  });
  const title = Array.from(doc.querySelector("interlinear-text")?.children ?? []).find((item) => item.tagName === "item" && item.getAttribute("type") === "title")?.textContent ?? "";
  return { rows, translationLanguages, baselineLanguages, baselineDiagnostics, selectedBaseline, issues, title };
}

export function importQuestionnaire(text: string, templates: QuestionnaireTemplate[], language: string): Source {
  return importQuestionnaireRecording(parseQuestionnaireJson(text), templates, language);
}

export function parseQuestionnaireJson(text: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/u, "")); } catch { throw new ImportError("malformed"); }
  const data = record(parsed);
  if (!str(data.cq_uid).trim()) throw new ImportError("questionnaireTemplate");
  record(data.data);
  return data;
}

/** v1 labels repeated tokens as word, word_2, etc.; v2 stores whitespace-token positions. */
function legacyWordPositions(translation: string, delimiters: unknown): Map<string, number> {
  const separators = Array.isArray(delimiters) && delimiters.length && delimiters.every((item) => typeof item === "string" && item.length > 0)
    ? delimiters as string[] : [" ", ".", ",", ":", ";", "?", "!", "(", ")", "…"];
  const pattern = new RegExp(separators.map((item) => item.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|"), "u");
  const counts = new Map<string, number>(), positions = new Map<string, number>();
  sentenceWords(translation).forEach((word, position) => {
    for (const part of word.split(pattern)) {
      const normalized = part.replace(/^[.,:;?!()]+|[.,:;?!()]+$/gu, "").trim().normalize("NFC").toLowerCase();
      if (!normalized) continue;
      const count = (counts.get(normalized) ?? 0) + 1;
      counts.set(normalized, count);
      positions.set(count > 1 ? `${normalized}_${count}` : normalized, position);
    }
  });
  return positions;
}

export function importQuestionnaireRecording(data: Record<string, unknown>, templates: QuestionnaireTemplate[], language: string, fileIssues: QuestionnaireImportIssue[] = []): Source {
  const issues = [...fileIssues];
  const readText = (entry: Record<string, unknown>, field: string, max = 10000, row?: string): string => {
    const value = entry[field];
    if (value === undefined) return "";
    if (typeof value === "string" && value.length <= max) return value;
    issues.push({ reason: "invalidField", row, field });
    return "";
  };
  const template = templates.find((item) => item.uid === str(data.cq_uid).trim());
  if (!template) throw new ImportError("questionnaireTemplate");
  if (data["target language"] !== undefined && typeof data["target language"] !== "string") {
    issues.push({ reason: "invalidField", field: "target language" });
  }
  const targetLanguage = str(data["target language"]).trim();
  if (targetLanguage && targetLanguage.toLowerCase() !== "target language" && targetLanguage.normalize("NFC").toLowerCase() !== language.normalize("NFC").toLowerCase()) throw new ImportError("language");
  const source = startQuestionnaire(template, language);
  const recordings = record(data.data);
  if (!Object.keys(recordings).length) throw new ImportError("empty");
  if (Object.keys(recordings).length > maximumRows) throw new ImportError("questionnaireTooLarge");
  const byId = new Map<string, { entry: Record<string, unknown>; key: string }>();
  const displayedIndices = new Map<string, string[]>();
  for (const [id, entry] of Object.entries(template.dialog)) {
    const index = String(entry["legacy index"] || id).trim();
    displayedIndices.set(index, [...displayedIndices.get(index) ?? [], id]);
  }
  for (const [key, value] of Object.entries(recordings)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      issues.push({ reason: "invalidRow", row: key });
      continue;
    }
    const entry = value as Record<string, unknown>;
    const legacyIndex = entry["legacy index"];
    let id: string | undefined;
    if (legacyIndex !== undefined && legacyIndex !== null && legacyIndex !== "") {
      if (typeof legacyIndex !== "string" && typeof legacyIndex !== "number") {
        issues.push({ reason: "unknownRow", row: key });
        continue;
      }
      const candidates = displayedIndices.get(String(legacyIndex).trim()) ?? [];
      // A family album legitimately repeats legacy indices 23 and 29. Its
      // English prompts identify the distinct turns even in reordered files.
      const matching = candidates.filter((candidate) => template.dialog[candidate].text.trim().normalize("NFC") === str(entry.cq).trim().normalize("NFC"));
      id = candidates.length === 1 ? candidates[0] : matching.length === 1 ? matching[0] : !str(entry.cq) && candidates.includes(key) ? key : undefined;
    } else if (Object.hasOwn(template.dialog, key)) id = key;
    if (!id || byId.has(id)) {
      issues.push({ reason: id ? "duplicateRow" : "unknownRow", row: key });
      continue;
    }
    byId.set(id, { entry, key });
  }
  if (!byId.size) throw new ImportError("questionnaireRows");
  const delimiters = data.delimiters;
  if (delimiters !== undefined && (!Array.isArray(delimiters) || !delimiters.length || !delimiters.every((item) => typeof item === "string" && item.length > 0))) {
    issues.push({ reason: "invalidField", field: "delimiters" });
  }
  source.rows = source.rows.map((row) => {
    const match = byId.get(row.id);
    if (!match) return row;
    const { entry, key } = match;
    const translation = readText(entry, "translation", 10000, key);
    const positions = legacyWordPositions(translation, delimiters);
    // The questionnaire supplies the reference prompt; malformed annotations
    // never prevent the other fields on a matched turn from being imported.
    readText(entry, "cq", 10000, key);
    const concepts = new Set(row.concepts);
    const links: Sentence["links"] = [];
    const annotations = entry.concept_words;
    if (annotations !== undefined) {
      if (!annotations || typeof annotations !== "object" || Array.isArray(annotations)) {
        issues.push({ reason: "invalidField", row: key, field: "concept_words" });
      } else {
        let overLimit = false;
        for (const [concept, value] of Object.entries(annotations)) {
          const field = `concept_words.${concept}`;
          if (!concept.trim() || concept.length > 300) {
            issues.push({ reason: "invalidField", row: key, field: "concept_words", detail: concept });
            continue;
          }
          if (!concepts.has(concept) && concepts.size >= 200) { overLimit = true; continue; }
          concepts.add(concept);
          if (typeof value !== "string") {
            issues.push({ reason: "invalidField", row: key, field });
            continue;
          }
          const words: number[] = [], missing: string[] = [];
          for (const word of value.split("...").map((word) => word.trim()).filter(Boolean)) {
            const position = positions.get(word.normalize("NFC").toLowerCase());
            if (position === undefined) missing.push(word); else words.push(position);
          }
          if (missing.length) issues.push({ reason: "unmatchedWords", row: key, field, detail: [...new Set(missing)].join(", ") });
          links.push({ concept, words: [...new Set(words)].sort((a, b) => a - b) });
        }
        if (overLimit) issues.push({ reason: "conceptLimit", row: key });
      }
    }
    return { ...row, translation, comments: readText(entry, "comment", 10000, key), alternatePivot: readText(entry, "alternate_pivot", 10000, key), literalTranslation: readText(entry, "lebt", 10000, key),
      concepts: [...concepts], links,
      original: { instrument: row.original, recording: entry } };
  });
  source.author = readText(data, "interviewer", 1000);
  source.pivotLanguage = readText(data, "pivot language", 100) || "English";
  const importReport: QuestionnaireImportReport = { kind: "dcq", importedRows: byId.size, totalRows: Object.keys(recordings).length, issues };
  source.original = { template, recording: data, ...(issues.length ? { importReport } : {}) };
  source.originKind = "upload";
  validateQuestionnaireSource(source);
  return source;
}

export function validateQuestionnaireSource(source: Source) {
  if (!isSource(source)) throw new ImportError("malformed");
  // Leave room for the save request's version and source wrapper.
  if (new Blob([JSON.stringify(source)]).size > maximumSourceBytes - 1024) throw new ImportError("questionnaireTooLarge");
}

export async function readQuestionnaireFile(file: File): Promise<{ recording: Record<string, unknown>; attachment?: Source["attachment"]; issues?: QuestionnaireImportIssue[] }> {
  if (!/\.(json|xlsx)$/iu.test(file.name)) throw new ImportError("format");
  if (file.size > (/\.xlsx$/iu.test(file.name) ? maximumFileBytes : maximumSourceBytes)) throw new ImportError("questionnaireTooLarge");
  if (/\.json$/iu.test(file.name)) return { recording: parseQuestionnaireJson(await file.text()) };
  const { readQuestionnaireExcel } = await import("./questionnaire-excel");
  const issues: QuestionnaireImportIssue[] = [];
  return { recording: await readQuestionnaireExcel(file, issues), attachment: await readAttachment(file), issues };
}

export async function readAttachment(file: File): Promise<NonNullable<Source["attachment"]>> {
  if (file.size > maximumFileBytes) throw new ImportError("tooLarge");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: file.name, mediaType: file.type || "application/octet-stream", base64: btoa(binary) };
}

export async function importDocument(file: File, language: string): Promise<Source> {
  if (!/\.(pdf|docx|txt)$/iu.test(file.name)) throw new ImportError("format");
  const attachment = await readAttachment(file);
  return {
    ...newSource("documents", language, file.name.replace(/\.[^.]+$/u, "")),
    originKind: "upload", attachment,
    textPreview: /\.txt$/iu.test(file.name) ? (await file.text()).slice(0, 100000) : undefined,
  };
}

export function downloadJson(value: unknown, filename: string) {
  downloadBlob(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), filename);
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function downloadAttachment(attachment: NonNullable<Source["attachment"]>) {
  const data = Uint8Array.from(atob(attachment.base64), (char) => char.charCodeAt(0));
  downloadBlob(new Blob([data], { type: attachment.mediaType }), attachment.name);
}
