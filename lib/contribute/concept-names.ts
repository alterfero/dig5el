import legacyNames from "../../data/contribute/concept-names.json";

export type ConceptName = { concept: string; displayName: string; version: number };
export type ConceptNames = Record<string, string>;

export function conceptKey(concept: string): string { return concept.trim().toLowerCase(); }

export const defaultConceptNames: ConceptName[] = Object.entries(legacyNames).map(([concept, displayName]) => ({ concept, displayName, version: 0 }));

export function conceptNameLookup(names: ConceptName[]): ConceptNames {
  return Object.fromEntries(names.map(({ concept, displayName }) => [conceptKey(concept), displayName]));
}

export const defaultConceptNameLookup = conceptNameLookup(defaultConceptNames);

/** Labels are presentation only. Never replace a saved concept or link key. */
export function conceptDisplayName(concept: string, names: ConceptNames = defaultConceptNameLookup): string {
  const key = conceptKey(concept);
  return Object.hasOwn(names, key) ? names[key] : concept;
}

export function isConceptName(value: unknown): value is ConceptName {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.concept === "string" && item.concept.trim().length > 0 && item.concept.length <= 300
    && typeof item.displayName === "string" && item.displayName.trim().length > 0 && item.displayName.length <= 1000
    && Number.isSafeInteger(item.version) && (item.version as number) >= 0;
}
