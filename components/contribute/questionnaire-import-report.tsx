import type { ContributeCopy } from "../../i18n/contribute";
import type { Source } from "../../lib/contribute/model";
import { questionnaireImportReport, type QuestionnaireImportIssue } from "../../lib/contribute/questionnaire-report";

function issueMessage(issue: QuestionnaireImportIssue, c: ContributeCopy): string {
  const messages: Record<QuestionnaireImportIssue["reason"], string> = {
    unknownRow: c.questionnaireIssueUnknownRow,
    duplicateRow: c.questionnaireIssueDuplicateRow,
    invalidRow: c.questionnaireIssueInvalidRow,
    invalidField: c.questionnaireIssueInvalidField,
    unmatchedWords: c.questionnaireIssueUnmatchedWords,
    conceptLimit: c.questionnaireIssueConceptLimit,
    orphanRow: c.questionnaireIssueOrphanRow,
    conflictingField: c.questionnaireIssueConflictingField,
    missingConcept: c.questionnaireIssueMissingConcept,
  };
  const location = issue.sheetRow !== undefined ? c.questionnaireIssueSheetRow.replace("{row}", String(issue.sheetRow))
    : issue.row !== undefined ? c.questionnaireIssueRow.replace("{row}", issue.row) : c.details;
  return `${location}: ${messages[issue.reason].replace(/\{(field|detail)\}/gu, (_, key: "field" | "detail") => issue[key] ?? "")}`;
}

export function QuestionnaireImportReport({ source, c }: { source: Source; c: ContributeCopy }) {
  const report = questionnaireImportReport(source);
  if (!report?.issues.length) return null;
  return <section className="contribute-questionnaire-report" aria-label={c.questionnaireImportReport}>
    <p role="status"><strong>{c.questionnaireImportReport}</strong>{" "}{c.questionnaireImportSummary
      .replace("{imported}", String(report.importedRows)).replace("{total}", String(report.totalRows)).replace("{count}", String(report.issues.length))}</p>
    <p>{c.questionnaireImportPreserved}</p>
    <details>
      <summary>{c.questionnaireImportDetails}</summary>
      <ul>{report.issues.map((issue, index) => <li key={index}>{issueMessage(issue, c)}</li>)}</ul>
    </details>
  </section>;
}
