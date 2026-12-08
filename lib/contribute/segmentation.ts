export type WordSegmentation = { splitOnWhitespace: boolean; separators: string[] };
export type LanguageSettings = { segmentation: WordSegmentation; version: number };

// Keep existing annotations compatible until a language explicitly changes this.
export const defaultWordSegmentation: WordSegmentation = { splitOnWhitespace: true, separators: [] };
export function defaultLanguageSettings(): LanguageSettings {
  return { segmentation: { splitOnWhitespace: true, separators: [] }, version: 0 };
}

export function isWordSegmentation(value: unknown): value is WordSegmentation {
  if (!value || typeof value !== "object" || !("splitOnWhitespace" in value) || !("separators" in value)) return false;
  return typeof value.splitOnWhitespace === "boolean" && Array.isArray(value.separators) && value.separators.length <= 50 &&
    value.separators.every((item) => typeof item === "string" && item.length > 0 && item.length <= 20 && item.trim() === item && !/[\s\p{Cc}]/u.test(item)) &&
    new Set(value.separators).size === value.separators.length;
}

export function sameSegmentation(a = defaultWordSegmentation, b = defaultWordSegmentation): boolean {
  return a.splitOnWhitespace === b.splitOnWhitespace && a.separators.length === b.separators.length && a.separators.every((separator) => b.separators.includes(separator));
}

/** Literal delimiters, longest first; never interpret user input as a regex. */
export function splitWords(text: string, settings = defaultWordSegmentation): string[] {
  const patterns = [...settings.separators].sort((a, b) => b.length - a.length).map((item) => item.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (settings.splitOnWhitespace) patterns.push("\\s+");
  const words = patterns.length ? text.split(new RegExp(patterns.join("|"), "u")) : [text];
  return words.map((word) => word.trim()).filter(Boolean);
}
