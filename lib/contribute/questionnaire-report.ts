import type { Source } from "./model";

const issueReasons = ["unknownRow", "duplicateRow", "invalidRow", "invalidField", "unmatchedWords", "conceptLimit", "orphanRow", "conflictingField", "missingConcept"] as const;
export type QuestionnaireImportIssue = {
  reason: typeof issueReasons[number];
  /** Key in the JSON recording, or physical row in an Excel sheet. */
  row?: string;
  sheetRow?: number;
  field?: string;
  detail?: string;
};
export type QuestionnaireImportReport = {
  kind: "dcq";
  importedRows: number;
  totalRows: number;
  issues: QuestionnaireImportIssue[];
};

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Saved/downloaded sources can contain arbitrary original payloads. */
export function questionnaireImportReport(source: Source): QuestionnaireImportReport | undefined {
  if (source.kind !== "questionnaires" || !object(source.original)) return;
  const report = source.original.importReport;
  if (!object(report) || report.kind !== "dcq" ||
    !Number.isInteger(report.importedRows) || !Number.isInteger(report.totalRows) ||
    Number(report.importedRows) < 0 || Number(report.importedRows) > Number(report.totalRows) ||
    !Array.isArray(report.issues) || !report.issues.every((issue) => object(issue) &&
      issueReasons.some((reason) => issue.reason === reason) &&
      ["row", "field", "detail"].every((key) => issue[key] === undefined || typeof issue[key] === "string") &&
      (issue.sheetRow === undefined || (Number.isInteger(issue.sheetRow) && Number(issue.sheetRow) > 0)))) return;
  return report as QuestionnaireImportReport;
}
