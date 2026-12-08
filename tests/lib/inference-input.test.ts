import { describe, expect, it } from "vitest";
import { fingerprint, workerInput, type InputSnapshot } from "../../server/inference/input";
import { questionnaireTemplates } from "../../server/contribute/templates";
import { startQuestionnaire, newSource } from "../../lib/contribute/model";
import { defaultLanguageSettings } from "../../lib/contribute/segmentation";

describe("DCQ evidence boundary", () => {
  it("uses trusted canonical graphs and current positional links, including repeated tokens", () => {
    const source = startQuestionnaire(questionnaireTemplates[0], "Test");
    const row = source.rows[0];
    row.translation = "Mot,mot fin!";
    row.links = [{ concept: "Ref_speaker", words: [1] }, { concept: "seeing", words: [0, 2] }];
    row.original = { graph: { forged: true } };
    const settings = { segmentation: { splitOnWhitespace: true, separators: [","] }, version: 3 };
    const input: InputSnapshot = { language: "Test", sources: [{ id: source.id, version: 4 }], settings, records: [{ source, version: 4, updatedAt: "2026-01-01" }] };
    const result = workerInput(input, {}, 17);
    expect(result.tokensByTranslation[row.translation]).toEqual(["mot", "mot_2", "fin"]);
    expect(result.kg["0"]).toMatchObject({ sentence_data: questionnaireTemplates[0].dialog[row.id], recording_data: { concept_words: { Ref_speaker: "mot_2", seeing: "mot...fin" } }, provenance: { sourceId: source.id, rowId: row.id } });
    expect(JSON.stringify(result)).not.toContain("forged");
  });
  it("does not infer from changed canonical prompts, blank translations, or other source types", () => {
    const source = startQuestionnaire(questionnaireTemplates[0], "Test");
    source.rows[0].reference = "Custom sentence"; source.rows[0].translation = "Test";
    const input: InputSnapshot = { language: "Test", settings: defaultLanguageSettings(), sources: [], records: [source, newSource("pairs", "Test", "Pairs")].map((item) => ({ source: item, version: 1, updatedAt: "2026-01-01" })) };
    expect(workerInput(input, {}, 1).kg).toEqual({});
  });
  it("fingerprints all saved DCQ revisions, separator settings and engine identity deterministically", () => {
    const input: InputSnapshot = { language: "Test", settings: defaultLanguageSettings(), sources: [{ id: "b", version: 1 }, { id: "a", version: 2 }], records: [] };
    expect(fingerprint(input)).toBe(fingerprint({ ...input, sources: [...input.sources].reverse() }));
    expect(fingerprint(input)).not.toBe(fingerprint({ ...input, sources: [...input.sources, { id: "c", version: 1 }] }));
    expect(fingerprint(input)).not.toBe(fingerprint({ ...input, settings: { ...input.settings, version: 1 } }));
  });
});
