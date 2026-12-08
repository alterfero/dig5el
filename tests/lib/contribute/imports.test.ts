// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ImportError, parseDelimited, parsePairs, parseFlextext, previewRows, importQuestionnaire } from "../../../lib/contribute/imports";
import { changeTranslation, emptySentence, startQuestionnaire, type QuestionnaireTemplate } from "../../../lib/contribute/model";
import { isSource } from "../../../lib/contribute/validation";
import { contributeEnglish, contributeFrench } from "../../../i18n/contribute";

const template: QuestionnaireTemplate = { uid: "test", title: "Conversation", context: "A dialogue", speakers: { A: { name: "A" } }, dialog: { "1": { speaker: "A", text: "Prompt", intent: ["ASK"], concept: ["water"], graph: { original: true } } } };
const xml = `<?xml version="1.0"?><document><interlinear-text guid="doc-1"><item type="title">Field notes</item><paragraphs><paragraph><phrases><phrase guid="p-1"><item type="txt" lang="tah">E haere au.</item><item type="gls" lang="en">I go.</item><item type="gls" lang="fr">Je vais.</item><words><word><item type="txt" lang="tah">haere</item><morphemes><morph><item type="gls" lang="en">go</item></morph></morphemes></word></words></phrase></phrases></paragraph></paragraphs></interlinear-text></document>`;

describe("Contribute file imports", () => {
  it("handles Unicode, BOMs, quoted commas, CRLF, escaped quotes and multiline cells", () => {
    expect(parseDelimited('\uFEFFsource,target\r\n"a, b","tā\n""h"""\r\n')).toEqual([["source", "target"], ["a, b", 'tā\n"h"']]);
    expect(() => parseDelimited('a,b\n"unterminated,x')).toThrow();
    expect(parsePairs("source,target\na,b,c", "test.csv").rows[0]).toMatchObject({ reference: "a", translation: "b" });
  });
  it("requires explicit column mapping when headers differ and flags duplicates without discarding them", () => {
    expect(parsePairs("English,Tahitian\none,hoê", "test.csv").rows).toHaveLength(0);
    const parsed = parsePairs("English,Tahitian\none,hoê\none,hoê\ntwo,", "test.csv", "English", "Tahitian");
    const preview = previewRows(parsed.rows);
    expect(preview.map((item) => item.issue)).toEqual([null, "duplicate", "missing"]);
    expect(preview.map((item) => item.included)).toEqual([true, false, false]);
    expect(preview).toHaveLength(3);
  });
  it.each([
    ["comma", 'source,target\n"Reference, sentence",Target sentence\n'],
    ["semicolon", 'source;target\r\n"Reference, sentence";Target sentence\r\n'],
    ["tab", 'source\ttarget\r\n"Reference, sentence"\tTarget sentence\r\n'],
    ["separator declaration", 'sep=,\r\nsource,target\r\n"Reference, sentence",Target sentence\r\n'],
    ["blank spreadsheet columns", 'source,target,,\r\n"Reference, sentence",Target sentence,,\r\n'],
    ["BOM and semicolon declaration", '\uFEFFsep=;\r\n"source";"target"\r\n"Reference, sentence";Target sentence\r\n'],
    ["blank columns between languages", ',source,,target,\r\n,"Reference, sentence",,Target sentence,\r\n'],
  ])("recognizes the source/target template in a CSV saved with %s", (_, text) => {
    const parsed = parsePairs(text, "dig4el_sentence_pairs.csv");
    expect(parsed.columns).toEqual(["source", "target"]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ reference: "Reference, sentence", translation: "Target sentence" });
    expect(parsed.original).toBe(text);
  });
  it("ignores additional spreadsheet columns without shifting the selected text", () => {
    const padded = parsePairs('source,target,,\nReference,Target\nNext,Translation,,\n', "pairs.csv");
    expect(padded.rows.map(({ reference, translation }) => [reference, translation])).toEqual([["Reference", "Target"], ["Next", "Translation"]]);
    expect(padded.rows[1].original).toEqual(["Next", "Translation", "", ""]);
    expect(parsePairs('source,target\nReference,Target,,', "pairs.csv").rows[0]).toMatchObject({ reference: "Reference", translation: "Target" });
    expect(parsePairs('source,target,\nReference,Target,Keep this', "pairs.csv").rows[0]).toMatchObject({ reference: "Reference", translation: "Target" });
    expect(parsePairs('source,target\nReference,Target,Keep this', "pairs.csv").rows[0]).toMatchObject({ reference: "Reference", translation: "Target" });
    expect(() => parsePairs('source,target\nReference', "pairs.csv")).toThrow("malformed");
    expect(parsePairs('source,target,target\nReference,First,Second', "pairs.csv").rows[0]).toMatchObject({ reference: "Reference", translation: "First" });
  });
  it("ignores named extra columns even when they are repeated or absent from rows", () => {
    const parsed = parsePairs("source,target,notes,notes\none,hoê\ntwo,piti,comment,other,extra", "pairs.csv");
    expect(parsed.rows.map(({ reference, translation }) => [reference, translation])).toEqual([["one", "hoê"], ["two", "piti"]]);
  });
  it("uses the selected column positions with interspersed unnamed data", () => {
    const text = "notes,English,,Tahitian,extra\nignore,one,ignore,hoê\nignore,two,ignore,piti,ignore,ignore";
    expect(parsePairs(text, "pairs.csv").rows).toHaveLength(0);
    expect(parsePairs(text, "pairs.csv", "English", "Tahitian").rows.map(({ reference, translation }) => [reference, translation])).toEqual([["one", "hoê"], ["two", "piti"]]);
  });
  it("detects separators from headers without splitting quoted punctuation or multiline sentences", () => {
    const text = '"source";"target"\r\n"Reference, with; punctuation\nand ""quotes""";"ʻIa ora, ora!"\r\n';
    expect(parsePairs(text, "pairs.csv").rows[0]).toMatchObject({ reference: 'Reference, with; punctuation\nand "quotes"', translation: "ʻIa ora, ora!" });
    expect(parsePairs('"English; prompt","Tahitian, text"\nReference,Target', "pairs.csv", "English; prompt", "Tahitian, text").rows[0]).toMatchObject({ reference: "Reference", translation: "Target" });
    expect(() => parsePairs('source;target\n"Unclosed;Target', "pairs.csv")).toThrow("malformed");
  });
  it.each([
    ["single column", "English|Tahitian\none|hoê", { reason: "singleColumn", line: 1, actual: 1 }],
    ["short row", "source,target\none", { reason: "rowWidth", line: 2, expected: 2, actual: 1 }],
    ["unclosed quote", '\nsep=,\nsource,target\n"one\ntwo,a', { reason: "unclosedQuote", line: 4, column: 1 }],
    ["quote inside unquoted text", 'source,target\none,ho"ê', { reason: "unexpectedQuote", line: 2, column: 2 }],
    ["text after closing quote", 'source,target\none,"hoê"oops', { reason: "afterQuote", line: 2, column: 2 }],
    ["header only", "\nsource,target\n", { reason: "headerOnly", line: 2 }],
    ["null bytes", "s\0o\0u\0r\0c\0e", { reason: "encoding" }],
  ])("reports actionable diagnostics for %s", (_, content, diagnostic) => {
    try {
      parsePairs(content, "pairs.csv");
      expect.fail("Expected an import error");
    } catch (error) {
      expect(error).toBeInstanceOf(ImportError);
      expect((error as ImportError).diagnostic).toEqual(diagnostic);
    }
  });
  it("identifies the JSON item with missing or non-text language fields", () => {
    expect(() => parsePairs('[{"source":"one","target":"hoê"},{"source":2}]', "pairs.json"))
      .toThrow(expect.objectContaining({ diagnostic: { reason: "jsonFields", line: 2 } }));
  });
  it("maps FLEx baseline to the documented language and chooses the translation language explicitly", () => {
    const parsed = parseFlextext(xml, "fr");
    expect(parsed.translationLanguages).toEqual(["en", "fr"]);
    expect(parsed.baselineLanguages).toEqual(["tah"]);
    expect(parsed.rows[0]).toMatchObject({ translation: "E haere au.", reference: "Je vais.", checked: false });
    expect(parsed.rows[0].original).toContain("morphemes");
    expect(parsed.title).toBe("Field notes");
    expect(() => parseFlextext('<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///etc/passwd">]><document/>')).toThrow();
    expect(() => parseFlextext("<document><broken>")).toThrow();
  });
  it("retains the canonical instrument and legacy recording, and rejects the wrong language", () => {
    const source = startQuestionnaire(template, "Tahitian");
    expect(isSource(source)).toBe(true);
    expect(source.rows[0].original).toEqual(template.dialog["1"]);
    const recording = { cq_uid: "test", "target language": "Tahitian", data: { "1": { translation: "test", concept_words: { water: "test" } } } };
    const imported = importQuestionnaire(JSON.stringify(recording), [template], "Tahitian");
    expect(imported.original).toEqual({ template, recording });
    expect(imported.rows[0].translation).toBe("test");
    expect(() => importQuestionnaire(JSON.stringify(recording), [template], "Nafsan")).toThrow();
  });
  it("invalidates word positions and review when the translation changes", () => {
    const row = { ...emptySentence(), translation: "one one", checked: true, links: [{ concept: "second", words: [1] }] };
    expect(changeTranslation(row, "one one")).toBe(row);
    expect(changeTranslation(row, "one")).toMatchObject({ checked: false, links: [] });
  });
  it("keeps both interface translations complete", () => {
    expect(Object.keys(contributeFrench).sort()).toEqual(Object.keys(contributeEnglish).sort());
  });
});

it("reports exact baseline tags, item counts and bounded locations across texts", () => {
  const xml = `<document><interlinear-text><item type="title">First</item>
    ${Array.from({ length: 4 }, (_, i) => `<phrase><item type="txt" lang="lez">Sentence ${i}</item><item type="gls" lang="en">English</item><words><word><item type="txt" lang="ignored">Word</item></word></words></phrase>`).join("")}
    </interlinear-text><interlinear-text><item type="title">Second</item><phrase><item type="segnum">7</item><words>
    <word><item type="txt">Missing</item><morphemes><morph><item type="gls" lang="fr">gloss</item></morph></morphemes></word>
    <word><item type="txt" lang="">Empty</item></word><word><item type="txt" lang="lez ">Variant</item></word>
    </words></phrase></interlinear-text></document>`;
  const parsed = parseFlextext(xml);
  expect(parsed.baselineLanguages).toEqual(["lez", "", "lez "]);
  expect(parsed.baselineDiagnostics[0]).toMatchObject({ language: "lez", phraseItems: 4, wordItems: 0 });
  expect(parsed.baselineDiagnostics[0].samples).toHaveLength(3);
  expect(parsed.baselineDiagnostics[1]).toMatchObject({ language: "", phraseItems: 0, wordItems: 2,
    samples: [{ textNumber: 2, title: "Second", phraseNumber: 1, segment: "7", level: "word", value: "Missing" },
      { textNumber: 2, title: "Second", phraseNumber: 1, segment: "7", level: "word", value: "Empty" }] });
});

it("imports one parallel writing system without mixing scripts and reports incomplete words", () => {
  const xml = `<document><interlinear-text><phrase><item type="gls" lang="en">Our teacher</item><words>
    <word><item type="txt" lang="und">Чи</item><item type="txt" lang="lez-lat">çi</item></word>
    <word><item type="txt" lang="und">муаллим</item></word>
    <word><item type="punct" lang="und">.</item></word>
  </words></phrase><phrase><item type="txt" lang="und">Only Cyrillic</item></phrase></interlinear-text></document>`;
  const primary = parseFlextext(xml);
  expect(primary.selectedBaseline).toBe("und");
  expect(primary.rows[0].translation).toBe("Чи муаллим .");
  expect(primary.issues).toEqual([{ phrase: 2, missingWords: 0, missingBaseline: false, missingTranslation: true }]);
  const latin = parseFlextext(xml, "en", "lez-lat");
  expect(latin.rows[0].translation).toBe("çi □ .");
  expect(latin.rows[1].translation).toBe("");
  expect(latin.issues).toEqual([
    { phrase: 1, missingWords: 1, missingBaseline: false, missingTranslation: false },
    { phrase: 2, missingWords: 0, missingBaseline: true, missingTranslation: true },
  ]);
  expect(latin.rows[0].original).toContain("муаллим");
});
