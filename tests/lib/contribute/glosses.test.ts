// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFlextext } from "../../../lib/contribute/imports";
import { changeTranslation, changeWordSegmentation, newSource } from "../../../lib/contribute/model";
import { isSource } from "../../../lib/contribute/validation";

const xml = readFileSync("tests/fixtures/contribute/glossed.flextext", "utf8");
const imported = () => ({ ...newSource("pairs", "Test", "Glosses"), rows: parseFlextext(xml).rows });

describe("Imported sentence glosses", () => {
  it("retains word and morpheme alignment, all gloss languages, gaps and punctuation", () => {
    const { rows } = parseFlextext(xml, "fr");
    expect(rows[0].reference).toBe("Les chats dorment ici.");
    expect(rows[0].glosses).toEqual({
      baseline: "Cats sleep here.", baselineLanguage: "test", words: [
        { text: "Cats", glosses: [{ language: "en", text: "cats" }, { language: "fr", text: "chats" }], morphemes: [
          { type: "stem", forms: [{ language: "test", text: "cat" }], glosses: [{ language: "en", text: "cat" }, { language: "fr", text: "chat" }] },
          { type: "suffix", forms: [{ language: "test", text: "-s" }], glosses: [{ language: "en", text: "PL" }, { language: "fr", text: "PL" }] },
        ] },
        { text: "sleep", glosses: [{ language: "en", text: "sleep" }], morphemes: [] },
        { text: "here", glosses: [], morphemes: [{ type: "", forms: [{ language: "test", text: "here" }], glosses: [] }] },
        { text: ".", glosses: [], morphemes: [] },
      ],
    });
    expect(rows[0].glosses).toEqual(parseFlextext(xml, "en").rows[0].glosses);
    expect(rows[0]).toMatchObject({ checked: false, links: [] });
    expect(rows[0].original).toContain('type="suffix"');
  });

  it("does not mistake a free translation or an empty gloss for interlinear evidence", () => {
    const { rows } = parseFlextext(xml);
    expect(rows[1].glosses).toBeUndefined();
    expect(rows[2].reference).toBe("");
    expect(rows[2].glosses?.words[0].morphemes).toEqual([{ type: "", forms: [], glosses: [{ language: "", text: "NEG" }] }]);
  });

  it("respects the selected writing system without shifting missing word positions", () => {
    const alternate = xml.replace('<item type="txt" lang="test">Cats</item>', '<item type="txt" lang="test">Cats</item><item type="txt" lang="alt">Chats</item>');
    const row = parseFlextext(alternate, "en", "alt").rows[0];
    expect(row.translation).toBe("Chats □ □ .");
    expect(row.glosses?.words.map((word) => word.text)).toEqual(["Chats", "", "", "."]);
    expect(row.glosses?.words[0].morphemes[0].forms).toEqual([{ language: "test", text: "cat" }]);
    expect(row.glosses?.baseline).toBe(row.translation);
  });

  it("round-trips as validated source JSON and keeps the original baseline through local edits", () => {
    const source = imported();
    const copy = JSON.parse(JSON.stringify(source));
    expect(isSource(copy)).toBe(true);
    expect(copy.rows[0].glosses).toEqual(source.rows[0].glosses);
    expect(changeTranslation(copy.rows[0], "Edited").glosses).toEqual(source.rows[0].glosses);
    expect(changeWordSegmentation(copy, { splitOnWhitespace: true, separators: ["."] }).rows[0].glosses).toEqual(source.rows[0].glosses);
    delete copy.rows[0].glosses;
    expect(isSource(copy)).toBe(true);
  });

  it.each([
    null,
    { baseline: "text", baselineLanguage: "en", words: "wrong" },
    { baseline: "text", baselineLanguage: "en", words: [{ text: "word", glosses: [{ language: "en", text: 12 }], morphemes: [] }] },
    { baseline: "text", baselineLanguage: "en", words: [{ text: "word", glosses: [], morphemes: [{ forms: [], glosses: [], type: [] }] }] },
  ])("rejects malformed gloss data in saves and restored copies", (glosses) => {
    const source = imported();
    expect(isSource({ ...source, rows: [{ ...source.rows[0], glosses }] })).toBe(false);
  });
});
