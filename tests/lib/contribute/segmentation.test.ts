import { describe, expect, it } from "vitest";
import { changeWordSegmentation, emptySentence, newSource, sentenceWords } from "../../../lib/contribute/model";
import { isWordSegmentation, sameSegmentation } from "../../../lib/contribute/segmentation";
import { isSource } from "../../../lib/contribute/validation";

describe("language word separators", () => {
  it("keeps legacy whitespace positions, Unicode and apostrophes by default", () => {
    expect(sentenceWords("  ʻIa\tora,\nora!  ")).toEqual(["ʻIa", "ora,", "ora!"]);
    expect(sentenceWords("l’eau, tēnā-koe", { splitOnWhitespace: true, separators: [",", "-"] })).toEqual(["l’eau", "tēnā", "koe"]);
  });
  it("handles repeated delimiters, regex characters, multicharacter and Unicode separators literally", () => {
    const settings = { splitOnWhitespace: true, separators: [".*", "[", "]", "\\", "||", "|", "。"] };
    expect(sentenceWords("甲。乙||乙.*[γ]\\δ  ", settings)).toEqual(["甲", "乙", "乙", "γ", "δ"]);
    expect(sentenceWords(".*|||[]\\。", settings)).toEqual([]);
    expect(sentenceWords("one two|three", { splitOnWhitespace: false, separators: ["|"] })).toEqual(["one two", "three"]);
    expect(sentenceWords("one two", { splitOnWhitespace: false, separators: [] })).toEqual(["one two"]);
  });
  it("bounds and validates custom separators", () => {
    for (const separators of [[""], [" "], ["a\nb"], ["a\u0000"], ["a", "a"], ["a".repeat(21)], Array.from({ length: 51 }, (_, i) => String(i))]) {
      expect(isWordSegmentation({ splitOnWhitespace: true, separators })).toBe(false);
    }
    expect(isWordSegmentation({ splitOnWhitespace: "true", separators: [] })).toBe(false);
    expect(sameSegmentation({ splitOnWhitespace: true, separators: ["-", "."] }, { splitOnWhitespace: true, separators: [".", "-"] })).toBe(true);
  });
  it("clears only affected links/review, retains original text and validates the new token positions", () => {
    const unchanged = { ...emptySentence(), reference: "hello", translation: "ʻIa ora", checked: true, links: [{ concept: "greeting", words: [1] }] };
    const changed = { ...emptySentence(), reference: "again", translation: "ora,ora!", checked: true, links: [{ concept: "repeat", words: [0] }], original: { preserved: true } };
    const source = { ...newSource("pairs", "Tahitian", "Examples"), rows: [unchanged, changed] };
    const updated = changeWordSegmentation(source, { splitOnWhitespace: true, separators: [",", "!"] });
    expect(updated.rows[0]).toEqual(unchanged);
    expect(updated.rows[1]).toEqual({ ...changed, checked: false, links: [] });
    updated.rows[1].links = [{ concept: "repeat", words: [1] }];
    expect(isSource(updated)).toBe(true);
    expect(isSource(JSON.parse(JSON.stringify(updated)))).toBe(true);
    expect(isSource({ ...updated, wordSegmentation: undefined })).toBe(false);
    updated.rows[1].links[0].words = [2];
    expect(isSource(updated)).toBe(false);
    expect(source.rows[1]).toEqual(changed);
  });
});
