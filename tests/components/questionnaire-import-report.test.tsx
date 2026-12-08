// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { QuestionnaireImportReport } from "../../components/contribute/questionnaire-import-report";
import { contributeMessages } from "../../i18n/contribute";
import { newSource } from "../../lib/contribute/model";

afterEach(cleanup);

it.each([
  ["en", "Imported with issues", "Show import problems", "Entry 34", "Transcription sheet, row 4"],
  ["fr", "Importé avec des problèmes", "Afficher les problèmes d’importation", "Entrée 34", "Feuille Transcription, ligne 4"],
] as const)("renders recoverable import problems in %s", (locale, title, details, rowLabel, sheetLabel) => {
  const source = { ...newSource("questionnaires", "Tahitian", "Test"), original: { importReport: {
    kind: "dcq", importedRows: 33, totalRows: 34, issues: [
      { reason: "unknownRow", row: "34" }, { reason: "conflictingField", sheetRow: 4, field: "translation" },
    ],
  } } };
  render(<QuestionnaireImportReport source={source} c={contributeMessages[locale]} />);
  expect(screen.getByRole("region", { name: title })).toBeVisible();
  fireEvent.click(screen.getByText(details));
  expect(screen.getByText(new RegExp(rowLabel))).toBeVisible();
  expect(screen.getByText(new RegExp(sheetLabel))).toBeVisible();
});

it("ignores malformed reports in restored sources and hides warnings for clean imports", () => {
  const source = newSource("questionnaires", "Tahitian", "Test");
  const view = render(<QuestionnaireImportReport source={source} c={contributeMessages.en} />);
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  for (const importReport of [null, { kind: "dcq", importedRows: 1, totalRows: 2, issues: [{ reason: "unknownRow", row: {} }] }, { kind: "dcq", importedRows: 1, totalRows: 2, issues: [{ reason: "unexpected" }] }]) {
    view.rerender(<QuestionnaireImportReport source={{ ...source, original: { importReport } }} c={contributeMessages.en} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  }
});
