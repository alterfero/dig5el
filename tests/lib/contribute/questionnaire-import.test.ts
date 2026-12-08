// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { importQuestionnaire, importQuestionnaireRecording, maximumFileBytes, readQuestionnaireFile, validateQuestionnaireSource } from "../../../lib/contribute/imports";
import { parseQuestionnaireSheets } from "../../../lib/contribute/questionnaire-excel";
import { isSource } from "../../../lib/contribute/validation";
import { questionnaireTemplates } from "../../../server/contribute/templates";
import type { QuestionnaireTemplate } from "../../../lib/contribute/model";
import { questionnaireImportReport, type QuestionnaireImportIssue } from "../../../lib/contribute/questionnaire-report";

const template: QuestionnaireTemplate = { uid: "test", title: "Test", context: "", speakers: {}, dialog: {
  "1": { speaker: "A", text: "First", "legacy index": "6a" },
  "2": { speaker: "B", text: "Second", "legacy index": "6b" },
} };
const header = ["Index", "English", "Pivot (if not English)", "Sentence in Tahitian", "Literal English Back-Translation", "Concept item", "Word(s) contributing to this concept item", "Notes"];
const info = { sheet: "Info", data: [["Conversational Questionnaire"], ["Test"], ["UID:test"], ["Target language", "Tahitian"]] };

async function fixture(name: string) {
  const buffer = await readFile(`tests/fixtures/contribute/${name}`);
  const bytes = Uint8Array.from(buffer);
  return { name, size: bytes.length, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", arrayBuffer: async () => bytes.buffer } as File;
}

describe("v1 DCQ import", () => {
  it("reads a real completed v1 workbook and retains all editable fields, original bytes and review state", async () => {
    const file = await fixture("family-album-completed.xlsx");
    const { recording, attachment } = await readQuestionnaireFile(file);
    expect(recording).toMatchObject({ cq_uid: "1716852912", "target language": "Tahitian", interviewee: "Test speaker", location: "Tahiti", date: "2026-09-25" });
    const source = importQuestionnaireRecording(recording, questionnaireTemplates, "Tahitian");
    source.attachment = attachment;
    expect(source).toMatchObject({ referenceLanguage: "English", pivotLanguage: "French", author: "Test interviewer", originKind: "upload" });
    expect(source.rows[0]).toMatchObject({ translation: "ʻIa ora, ora!", alternatePivot: "As-tu vu ma famille ?", literalTranslation: "Hello again", comments: "First note\nSecond note", checked: false });
    expect(source.rows[0].links).toContainEqual({ concept: "Intent: ASK", words: [2] });
    expect(source.rows[0].links).toContainEqual({ concept: "Ref_addressee", words: [0, 1] });
    expect(Buffer.from(attachment!.base64, "base64")).toEqual(Buffer.from(await file.arrayBuffer()));
    expect(source.rows.every((row) => !row.checked)).toBe(true);
    expect(isSource(source)).toBe(true);
    expect(() => validateQuestionnaireSource(source)).not.toThrow();
    expect(() => importQuestionnaireRecording(recording, questionnaireTemplates, "Nafsan")).toThrow("language");
  });

  it("accepts an unfilled v1 workbook in the selected language space", async () => {
    const { recording } = await readQuestionnaireFile(await fixture("family-album-v1.xlsx"));
    const source = importQuestionnaireRecording(recording, questionnaireTemplates, "Tahitian");
    expect(source.rows).toHaveLength(Object.keys(questionnaireTemplates.find((item) => item.uid === "1716852912")!.dialog).length);
    expect(source.rows.every((row) => row.translation === "")).toBe(true);
  });

  it("matches reordered and partial Excel rows by legacy index, including numeric indices and continuation rows", () => {
    const recording = parseQuestionnaireSheets([info, { sheet: "Transcription", data: [header,
      ["6b", "Second", "", "Piti piti!", "Two two", "number", "piti_2", "note"],
      [null, null, null, null, null, "first", "piti", "another note"],
    ] }]);
    const source = importQuestionnaireRecording(recording, [template], "Tahitian");
    expect(source.rows[0].translation).toBe("");
    expect(source.rows[1]).toMatchObject({ translation: "Piti piti!", literalTranslation: "Two two", comments: "note\nanother note", links: [{ concept: "number", words: [1] }, { concept: "first", words: [0] }] });
    const numeric = parseQuestionnaireSheets([info, { sheet: "Transcription", data: [header, [1, "First", null, "One"]] }]);
    expect((numeric.data as Record<string, unknown>)["1"]).toMatchObject({ "legacy index": "1" });
  });

  it("imports JSON BOMs, annotations and metadata without trusting imported review flags", () => {
    const recording = { cq_uid: "test", "target language": " tahitian ", "pivot language": "French", data: { "2": { translation: "E e!", alternate_pivot: "Oui", lebt: "Yes", comment: "Note", concept_words: { second: "e_2", missing: "absent" }, checked: true } } };
    const source = importQuestionnaire(`\uFEFF${JSON.stringify(recording)}`, [template], "Tahitian");
    expect(source.rows[1]).toMatchObject({ translation: "E e!", alternatePivot: "Oui", literalTranslation: "Yes", comments: "Note", checked: false, links: [{ concept: "second", words: [1] }, { concept: "missing", words: [] }] });
    expect(source.original).toMatchObject({ template, recording });
    expect(questionnaireImportReport(source)?.issues).toEqual([{ reason: "unmatchedWords", row: "2", field: "concept_words.missing", detail: "absent" }]);
    expect(source.referenceLanguage).toBe("English");
  });

  it("imports the New Year dialogue when an export has an extra empty entry 34", () => {
    const newYear = questionnaireTemplates.find((item) => item.uid === "1716403492")!;
    // Reproduce the supplied export's shape without adding contributed language data.
    const data = Object.fromEntries(Object.entries(newYear.dialog).map(([id, row]) => [id, {
      "legacy index": row["legacy index"], cq: row.text, translation: `Example ${id}`,
    }]));
    data["34"] = { "legacy index": "", cq: newYear.dialog["33"].text, translation: "" };
    const recording = { cq_uid: newYear.uid, "target language": "Tahitian", data };
    const source = importQuestionnaire(JSON.stringify(recording), [newYear], "Tahitian");
    expect(source.rows).toHaveLength(33);
    expect(source.rows.every((row) => row.translation === `Example ${row.id}` && !row.checked)).toBe(true);
    expect(questionnaireImportReport(source)).toEqual({ kind: "dcq", importedRows: 33, totalRows: 34, issues: [{ reason: "unknownRow", row: "34" }] });
    expect(source.original).toMatchObject({ recording });
    expect(isSource(source)).toBe(true);
  });

  it("continues past unknown, duplicate and malformed entries while preserving all original data", () => {
    const recording = { cq_uid: "test", data: {
      "1": { "legacy index": "6a", translation: "First valid" },
      "2": null,
      "3": { "legacy index": "missing", translation: "Unknown" },
      "4": { "legacy index": "6a", translation: "Conflicting duplicate" },
      "5": { "legacy index": "6b", translation: "Second valid" },
      "6": { "legacy index": { toString: "invalid" }, translation: "Malformed index" },
    } };
    const source = importQuestionnaireRecording(recording, [template], "Tahitian");
    expect(source.rows.map((row) => row.translation)).toEqual(["First valid", "Second valid"]);
    expect(questionnaireImportReport(source)).toEqual({ kind: "dcq", importedRows: 2, totalRows: 6, issues: [
      { reason: "invalidRow", row: "2" }, { reason: "unknownRow", row: "3" }, { reason: "duplicateRow", row: "4" },
      { reason: "unknownRow", row: "6" },
    ] });
    expect(source.original).toMatchObject({ recording });
    expect(isSource(source)).toBe(true);
  });

  it("keeps valid fields and word links when other fields, metadata or annotations are invalid", () => {
    const recording = { cq_uid: "test", interviewer: 7, "pivot language": ["French"], delimiters: [null], data: {
      "1": { translation: "One two", comment: ["Invalid"], alternate_pivot: "Un deux", cq: null, concept_words: { good: "one...absent...two", bad: 5, empty: "" } },
      "2": { translation: false, comment: "Keep this note", lebt: "x".repeat(10001), concept_words: [] },
    } };
    const source = importQuestionnaireRecording(recording, [template], "Tahitian");
    expect(source).toMatchObject({ author: "", pivotLanguage: "English" });
    expect(source.rows[0]).toMatchObject({ translation: "One two", comments: "", alternatePivot: "Un deux", links: [{ concept: "good", words: [0, 1] }, { concept: "empty", words: [] }] });
    expect(source.rows[0].concepts).toContain("bad");
    expect(source.rows[1]).toMatchObject({ translation: "", comments: "Keep this note", literalTranslation: "", links: [] });
    expect(questionnaireImportReport(source)?.issues).toEqual(expect.arrayContaining([
      { reason: "invalidField", field: "interviewer" }, { reason: "invalidField", field: "pivot language" },
      { reason: "invalidField", row: "1", field: "cq" }, { reason: "invalidField", row: "1", field: "concept_words.bad" },
      { reason: "unmatchedWords", row: "1", field: "concept_words.good", detail: "absent" },
      { reason: "invalidField", row: "2", field: "lebt" }, { reason: "invalidField", row: "2", field: "concept_words" },
    ]));
    expect(source.original).toMatchObject({ recording });
    expect(isSource(source)).toBe(true);
  });

  it("skips oversized values and excess concepts without making the valid source unsaveable", () => {
    const concept_words = Object.fromEntries(Array.from({ length: 201 }, (_, index) => [`meaning${index}`, "word"]));
    concept_words["x".repeat(301)] = "word";
    const source = importQuestionnaireRecording({ cq_uid: "test", interviewer: "x".repeat(1001), data: {
      "1": { translation: "word", concept_words }, "2": { translation: "x".repeat(10001), comment: "Keep" },
    } }, [template], "Tahitian");
    expect(source.rows[0].translation).toBe("word");
    expect(source.rows[0].concepts).toHaveLength(200);
    expect(source.rows[0].links).toHaveLength(200);
    expect(source.rows[1]).toMatchObject({ translation: "", comments: "Keep" });
    expect(questionnaireImportReport(source)?.issues).toContainEqual({ reason: "conceptLimit", row: "1" });
    expect(() => validateQuestionnaireSource(source)).not.toThrow();
  });

  it("does not guess between repeated legacy indices with no matching prompt", () => {
    const repeated = { ...template, dialog: { ...template.dialog, "3": { ...template.dialog["2"] } } };
    const source = importQuestionnaireRecording({ cq_uid: "test", data: {
      "1": { translation: "Keep" }, "2": { "legacy index": "6b", cq: "Ambiguous", translation: "Unknown" },
    } }, [repeated], "Tahitian");
    expect(source.rows.map((row) => row.translation)).toEqual(["Keep", "", ""]);
    expect(questionnaireImportReport(source)?.issues).toContainEqual({ reason: "unknownRow", row: "2" });
  });

  it("rejects unknown UIDs, unreadable containers and recordings with no matching entries", () => {
    expect(() => importQuestionnaire("{", [template], "Tahitian")).toThrow("malformed");
    expect(() => importQuestionnaire(JSON.stringify({ cq_uid: "unknown", data: {} }), [template], "Tahitian")).toThrow("questionnaireTemplate");
    for (const data of [{ "99": { translation: "Lost" } }, { "1": null }]) {
      expect(() => importQuestionnaireRecording({ cq_uid: "test", data }, [template], "Tahitian")).toThrow("questionnaireRows");
    }
    for (const data of [[], null, "invalid"]) {
      expect(() => importQuestionnaireRecording({ cq_uid: "test", data }, [template], "Tahitian")).toThrow();
    }
    expect(() => importQuestionnaireRecording({ cq_uid: "test", data: {} }, [template], "Tahitian")).toThrow("empty");
  });

  it("rejects malformed or empty workbook layouts", () => {
    expect(() => parseQuestionnaireSheets([info])).toThrow("questionnaireSheets");
    expect(() => parseQuestionnaireSheets([info, { sheet: "Transcription", data: [["wrong header"]] }])).toThrow("questionnaireSheets");
    expect(() => parseQuestionnaireSheets([info, { sheet: "Transcription", data: [header] }])).toThrow("empty");
  });

  it("recovers valid Excel content around orphan rows, conflicting fields and connections without concepts", () => {
    const issues: QuestionnaireImportIssue[] = [];
    const recording = parseQuestionnaireSheets([info, { sheet: "Transcription", data: [header,
      [null, null, null, null, null, "orphan"],
      ["6a", "First", "", "One", "", "good", "one"],
      [null, null, "Pivot", "Different", "Literal", "bad", "different", "Note"],
      [null, null, null, null, null, null, "unassigned"],
      ["6b", "Second", "", "Two"],
    ] }], issues);
    const source = importQuestionnaireRecording(recording, [template], "Tahitian", issues);
    expect(source.rows[0]).toMatchObject({ translation: "One", alternatePivot: "Pivot", literalTranslation: "Literal", comments: "Note", links: [{ concept: "good", words: [0] }] });
    expect(source.rows[1].translation).toBe("Two");
    expect(questionnaireImportReport(source)?.issues).toEqual([
      { reason: "orphanRow", sheetRow: 2 }, { reason: "conflictingField", sheetRow: 4, field: "translation" },
      { reason: "invalidField", sheetRow: 4, field: "concept_words" }, { reason: "missingConcept", sheetRow: 5, field: "concept_words" },
    ]);
    expect(isSource(source)).toBe(true);
  });

  it("enforces formats and size limits before reading files, and rejects corrupt workbooks", async () => {
    await expect(readQuestionnaireFile({ name: "test.xls", size: 1 } as File)).rejects.toThrow("format");
    for (const name of ["test.xlsx", "test.json"]) await expect(readQuestionnaireFile({ name, size: maximumFileBytes * 2 + 1 } as File)).rejects.toThrow("questionnaireTooLarge");
    await expect(readQuestionnaireFile({ name: "broken.xlsx", size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as File)).rejects.toThrow("malformed");
  });
});
