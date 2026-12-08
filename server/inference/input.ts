import { createHash } from "node:crypto";
import { sentenceWords, type SavedSource } from "../../lib/contribute/model";
import type { Corrections } from "../../lib/inference/model";
import type { LanguageSettings } from "../../lib/contribute/segmentation";
import { questionnaireTemplates } from "../contribute/templates";
import manifest from "../../inference/v1/manifest.json";

const instrumentsDigest = createHash("sha256").update(JSON.stringify(questionnaireTemplates)).digest("hex");
export const engineVersion = `v1:${manifest.revision}:${manifest.bundleSha256}:${instrumentsDigest}:adapter-1`;
export type InputSnapshot = { language: string; settings: LanguageSettings; sources: { id: string; version: number }[]; records: SavedSource[] };
export function fingerprint(input: InputSnapshot): string {
  return createHash("sha256").update(JSON.stringify({ engineVersion, language: input.language, settings: input.settings,
    sources: [...input.sources].sort((a, b) => a.id.localeCompare(b.id)) })).digest("hex");
}
export function sameCorrections(a: Corrections, b: Corrections): boolean {
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([name, value]) => b[name] === value);
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Rebuild legacy KG entries from trusted instruments and the current editable rows. */
export function workerInput(input: InputSnapshot, corrections: Corrections, seed: number) {
  const kg: Record<string, unknown> = {};
  const tokensByTranslation: Record<string, string[]> = Object.create(null);
  let entryIndex = 0;
  for (const saved of [...input.records].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.source.id.localeCompare(b.source.id))) {
    const source = saved.source;
    if (source.kind !== "questionnaires") continue;
    const original = record(source.original);
    const uid = original.uid ?? record(original.template).uid ?? record(original.recording).cq_uid;
    const template = questionnaireTemplates.find((item) => item.uid === uid);
    if (!template) throw new Error("DCQ instrument is unavailable");
    for (const row of source.rows) {
      const sentence = template.dialog[row.id];
      if (!sentence || sentence.text !== row.reference || !row.translation.trim()) continue;
      const occurrences = new Map<string, number>();
      const words = sentenceWords(row.translation, input.settings.segmentation).map((word) => {
        const normalized = word.replace(/^[.,:;?!()]+|[.,:;?!()]+$/gu, "").trim().toLowerCase();
        const count = (occurrences.get(normalized) ?? 0) + 1;
        occurrences.set(normalized, count);
        return count > 1 ? `${normalized}_${count}` : normalized;
      });
      tokensByTranslation[row.translation] = words;
      const speaker = record(template.speakers[sentence.speaker === "A" ? "A" : "B"]);
      const listener = record(template.speakers[sentence.speaker === "A" ? "B" : "A"]);
      kg[String(entryIndex++)] = {
        speaker_gender: speaker.gender, speaker_age: speaker.age, listener_gender: listener.gender, listener_age: listener.age,
        sentence_data: sentence, language: input.language,
        recording_data: { cq: row.reference, translation: row.translation, comment: row.comments,
          concept_words: Object.fromEntries(row.links.map((link) => [link.concept, link.words.map((index) => words[index]).filter(Boolean).join("...")])) },
        provenance: { sourceId: source.id, rowId: row.id },
      };
    }
  }
  return { language: input.language, kg, tokensByTranslation, corrections, seed };
}
export type WorkerInput = ReturnType<typeof workerInput>;
