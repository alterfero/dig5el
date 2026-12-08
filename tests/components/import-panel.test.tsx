// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contributeEnglish, contributeFrench } from "../../i18n/contribute";
import { ImportError } from "../../lib/contribute/imports";
import { importErrorMessage, ImportPanel } from "../../components/contribute/import-panel";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import { readFileSync } from "node:fs";

function uploadFile(name: string, content: string) {
  const bytes = new TextEncoder().encode(content);
  const file = new File([bytes.buffer], name);
  Object.defineProperties(file, { text: { value: async () => content }, arrayBuffer: { value: async () => bytes.buffer } });
  fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [file] } });
}
function renderPanel() {
  const onAdd = vi.fn();
  render(<LocaleProvider><ImportPanel kind="pairs" language="Tahitian" onAdd={onAdd} onCancel={vi.fn()} /></LocaleProvider>);
  return onAdd;
}
beforeEach(() => { localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(["en", "fr"] as const)("explains a document batch limit in %s, keeps valid files, and accepts the remainder separately", async (locale) => {
  localStorage.setItem(localeStorageKey, locale);
  const c = locale === "en" ? contributeEnglish : contributeFrench;
  const onAdd = vi.fn();
  render(<LocaleProvider><ImportPanel kind="documents" language="Tahitian" onAdd={onAdd} onCancel={vi.fn()} /></LocaleProvider>);
  const files = Array.from({ length: 21 }, (_, index) => {
    const content = `Reference document ${index + 1}`;
    const bytes = new TextEncoder().encode(content);
    const file = new File([bytes.buffer], `reference-${index + 1}.txt`);
    Object.defineProperties(file, { text: { value: async () => content }, arrayBuffer: { value: async () => bytes.buffer } });
    return file;
  });
  fireEvent.change(screen.getByLabelText(c.chooseFile), { target: { files } });
  expect(await screen.findByRole("alert")).toHaveTextContent(c.importErrorDocumentBatch);
  expect(screen.queryByText(c.importErrorTooLarge)).not.toBeInTheDocument();
  expect(screen.getAllByRole("textbox")).toHaveLength(20);
  fireEvent.click(screen.getByRole("button", { name: c.finish }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  expect(onAdd.mock.calls[0][0].map((source: { attachment: { name: string } }) => source.attachment.name)).toEqual(files.slice(0, 20).map((file) => file.name));
  fireEvent.change(screen.getByLabelText(c.chooseFile), { target: { files: files.slice(20) } });
  await screen.findByDisplayValue("reference-21");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: c.finish }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
  expect(onAdd.mock.calls[1][0]).toMatchObject([{ attachment: { name: "reference-21.txt" } }]);
});

it("previews glossed sentences and imports their structured glosses with the original export", async () => {
  const onAdd = vi.fn();
  render(<LocaleProvider><ImportPanel kind="plaid" language="Test" onAdd={onAdd} onCancel={vi.fn()} /></LocaleProvider>);
  const xml = readFileSync("tests/fixtures/contribute/glossed.flextext", "utf8");
  uploadFile("glossed.flextext", xml);
  await screen.findAllByRole("region", { name: "Glossed text" });
  expect(screen.getAllByText("PL")).toHaveLength(2);
  expect(screen.getAllByRole("region", { name: "Glossed text" }).every((region) => !region.querySelector("input, textarea, [contenteditable]"))).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "Translation language in the export" }), { target: { value: "fr" } });
  expect(screen.getByText("Les chats dorment ici.")).toBeVisible();
  expect(screen.getByText("cats")).toBeVisible(); // English glosses survive a French free translation.
  fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  expect(onAdd.mock.calls[0][0][0]).toMatchObject({ originKind: "plaid-export", attachment: { name: "glossed.flextext" }, rows: [
    { reference: "Les chats dorment ici.", glosses: { baseline: "Cats sleep here.", words: [{ text: "Cats" }, { text: "sleep" }, { text: "here" }, { text: "." }] } },
  ] });
});

describe("Sentence-pair imports", () => {
  it("imports the completed CSV downloaded from the page without remapping its columns", async () => {
    const onAdd = renderPanel();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:sentence-pair-template");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    let filename = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
    fireEvent.click(screen.getByRole("button", { name: "Download CSV template" }));
    expect(filename).toBe("dig4el_sentence_pairs.csv");
    const template = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(createObjectURL.mock.calls[0][0]);
    });
    expect(template.trim()).toBe("source,target");
    uploadFile(filename, `${template}"Reference, sentence","ʻIa ora, ora!"\r\n`);
    await screen.findByRole("cell", { name: "ʻIa ora, ora!" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Column with the language being documented" })).toHaveValue("target");
    expect(screen.getByRole("combobox", { name: "Column with the translation" })).toHaveValue("source");
    fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0][0][0]).toMatchObject({ attachment: { name: filename }, rows: [{ reference: "Reference, sentence", translation: "ʻIa ora, ora!" }] });
  });

  it.each([
    ["separator declaration", "sep=,\r\nsource,target\r\nReference sentence,Target sentence\r\n"],
    ["empty spreadsheet columns", "source,target,,\r\nReference sentence,Target sentence,,\r\n"],
  ])("automatically previews the source/target CSV with %s", async (_, content) => {
    const onAdd = renderPanel();
    uploadFile("dig4el_sentence_pairs.csv", content);
    await screen.findByRole("cell", { name: "Target sentence" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0][0][0]).toMatchObject({ rows: [{ reference: "Reference sentence", translation: "Target sentence" }] });
  });

  it.each([
    ["csv", "English,Tahitian\nReference sentence,Target sentence"],
    ["tsv", "English\tTahitian\nReference sentence\tTarget sentence"],
  ])("previews and imports mapped language columns in %s", async (extension, content) => {
    const onAdd = renderPanel();
    uploadFile(`pairs.${extension}`, content);
    const target = await screen.findByRole("combobox", { name: "Column with the language being documented" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const add = screen.getByRole("button", { name: "Add to workspace" });
    expect(add).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Choose a column for each language");
    fireEvent.change(target, { target: { value: "Tahitian" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Column with the translation" }), { target: { value: "English" } });
    expect(screen.getByRole("cell", { name: "Target sentence" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Reference sentence" })).toBeVisible();
    expect(add).toBeEnabled();
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(add);
    await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
    expect(onAdd.mock.calls[0][0][0]).toMatchObject({ referenceLanguage: "English", targetLanguage: "Tahitian", attachment: { name: `pairs.${extension}`, base64: btoa(content) }, rows: [{ reference: "Reference sentence", translation: "Target sentence" }] });
  });

  it("clears a previous preview when both selections use the same column, and lets the user recover", async () => {
    const onAdd = renderPanel();
    uploadFile("pairs.csv", "source,target\nReference sentence,Target sentence\n");
    await screen.findByRole("cell", { name: "Target sentence" });
    const target = screen.getByRole("combobox", { name: "Column with the language being documented" });
    const add = screen.getByRole("button", { name: "Add to workspace" });
    fireEvent.change(target, { target: { value: "source" } });
    expect(screen.queryByRole("cell", { name: "Target sentence" })).not.toBeInTheDocument();
    expect(add).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Both languages use the same column");
    fireEvent.click(add);
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.change(target, { target: { value: "target" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Target sentence" })).toBeVisible();
    expect(add).toBeEnabled();
  });
});

 it("shows the exact header problem and recovers after a replacement upload", async () => {
   const onAdd = renderPanel();
   uploadFile("pairs.csv", "source\none");
   expect(await screen.findByRole("alert")).toHaveTextContent("Found 1 named column(s) in the header on line 1");
   expect(onAdd).not.toHaveBeenCalled();
   uploadFile("fixed.csv", "source,target\none,hoê");
   await screen.findByRole("cell", { name: "hoê" });
   expect(screen.queryByRole("alert")).not.toBeInTheDocument();
   expect(screen.getByRole("button", { name: "Add to workspace" })).toBeEnabled();
 });
 it("formats diagnostics in the selected interface language without altering header text", () => {
   const error = new ImportError("columns", { reason: "duplicateHeader", line: 1, column: 3, name: "{line} <target>" });
   expect(importErrorMessage(error, contributeEnglish)).toContain("“{line} <target>”");
   expect(importErrorMessage(error, contributeFrench)).toContain("colonne 3, ligne 1");
 });

it("imports source and target while ignoring populated unnamed extra columns", async () => {
  const onAdd = renderPanel();
  uploadFile("pairs.csv", "source,target,\none,hoê\ntwo,piti,ignored,also ignored");
  await screen.findByRole("cell", { name: "piti" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  expect(onAdd.mock.calls[0][0][0].rows).toMatchObject([{ reference: "one", translation: "hoê" }, { reference: "two", translation: "piti" }]);
});

it("previews mixed PLAID tags with diagnostics and clears them on a replacement file", async () => {
  const onAdd = vi.fn();
  render(<LocaleProvider><ImportPanel kind="plaid" language="Lezgi" onAdd={onAdd} onCancel={vi.fn()} /></LocaleProvider>);
  uploadFile("lezgi.flextext", `<document><interlinear-text><item type="title">Story A</item><paragraphs><paragraph><phrases>
    <phrase><item type="txt" lang="lez">First sentence</item><item type="gls" lang="en">Translation</item></phrase>
    <phrase><item type="segnum">2a</item><words><word><item type="txt">Untagged word</item></word></words></phrase>
  </phrases></paragraph></paragraphs></interlinear-text></document>`);
  await screen.findByRole("cell", { name: "First sentence" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Detected writing systems and examples"));
  expect(screen.getByText('"lez"')).toBeVisible();
  expect(screen.getByText("Missing or empty lang attribute", { selector: "strong" })).toBeVisible();
  expect(screen.getByText(/Text 1, phrase 2/)).toHaveTextContent("Story A · segment 2a · word text");
  expect(screen.getByText("Untagged word")).toBeVisible();
  expect(screen.getByRole("button", { name: "Add to workspace" })).toBeEnabled();
  expect(onAdd).not.toHaveBeenCalled();
  uploadFile("fixed.flextext", '<document><interlinear-text><phrase><item type="txt" lang="lez">Sentence</item><item type="gls" lang="en">Translation</item></phrase></interlinear-text></document>');
  await screen.findByRole("cell", { name: "Sentence" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText("Missing or empty lang attribute")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add to workspace" })).toBeEnabled();
});

it("switches writing systems, reports missing words, and imports selected rows with the original and report", async () => {
  const onAdd = vi.fn();
  render(<LocaleProvider><ImportPanel kind="plaid" language="Lezgi" onAdd={onAdd} onCancel={vi.fn()} /></LocaleProvider>);
  uploadFile("lezgi.flextext", `<document><interlinear-text><phrase><item type="gls" lang="en">Our teacher</item><words>
    <word><item type="txt" lang="und">Чи</item><item type="txt" lang="lez-lat">çi</item></word>
    <word><item type="txt" lang="und">муаллим</item></word></words></phrase>
    <phrase><item type="txt" lang="und">Complete</item><item type="txt" lang="lez-lat">Complete Latin</item><item type="gls" lang="en">Complete translation</item></phrase>
  </interlinear-text></document>`);
  await screen.findByRole("cell", { name: "Чи муаллим" });
  fireEvent.change(screen.getByRole("combobox", { name: "Writing system to import" }), { target: { value: "lez-lat" } });
  expect(screen.getByRole("cell", { name: "çi □" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("1 of 2 examples selected; 1 will not become editable examples");
  fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
  await waitFor(() => expect(onAdd).toHaveBeenCalledOnce());
  expect(onAdd.mock.calls[0][0][0]).toMatchObject({ rows: [{ translation: "Complete Latin" }], attachment: { name: "lezgi.flextext" }, original: { importReport: { baselineLanguage: "lez-lat", includedPhrases: [2], excludedPhrases: [1], issues: [{ phrase: 1, missingWords: 1 }] } } });
});
