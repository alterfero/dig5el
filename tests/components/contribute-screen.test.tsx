// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { ContributeScreen, type TemplateSummary } from "../../components/contribute/contribute-screen";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import { changeWordSegmentation, newSource, emptySentence, summarizeSource, type ContributionProject, type Source } from "../../lib/contribute/model";
import { defaultLanguageSettings, type LanguageSettings } from "../../lib/contribute/segmentation";
import { questionnaireTemplates } from "../../server/contribute/templates";
import { parseFlextext } from "../../lib/contribute/imports";
import { questionnaireImportReport } from "../../lib/contribute/questionnaire-report";
import type { DocumentIndexStatus } from "../../lib/contribute/document-index";

const project: ContributionProject = { id: "00000000-0000-4000-8000-000000000101", name: "Tahitian", role: "writer", caretaker: false };
let source: Source;
let failSave = false;
let deleted = false;
let deleteStatus = 200;
let settings: LanguageSettings;
let sourceVersion: number;
let conceptNames: Record<string, string> | undefined;
let documentStatuses: Record<string, DocumentIndexStatus>;
const fetchMock = vi.fn();
const result = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status, headers: { "content-type": "application/json" } });
function renderWorkspace(projects = [project], templates: TemplateSummary[] = []) { return render(<LocaleProvider><ContributeScreen projects={projects} csrfToken={"a".repeat(43)} templates={templates} /></LocaleProvider>); }
const dcq = questionnaireTemplates.find((item) => item.uid === "1716852912")!;
const templateSummaries = [{ uid: dcq.uid, title: dcq.title, context: dcq.context, count: Object.keys(dcq.dialog).length }];
function uploadFile(name: string, content: string | Uint8Array) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : Uint8Array.from(content);
  const file = new File([bytes.buffer], name);
  Object.defineProperties(file, { text: { value: async () => new TextDecoder().decode(bytes) }, arrayBuffer: { value: async () => bytes.buffer } });
  return file;
}
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  source = { ...newSource("pairs", "Tahitian", "Fieldwork notes"), rows: [{ ...emptySentence(), reference: "Reference example", translation: "Original example" }] };
  failSave = false;
  deleted = false; deleteStatus = 200;
  conceptNames = undefined; documentStatuses = {};
  settings = defaultLanguageSettings(); sourceVersion = 1;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/session") return result({ session: { csrfToken: "a".repeat(43), user: { systemAdministrator: false } } });
    if (url.endsWith("/documents/indexing")) return result({ configured: true, documents: documentStatuses });
    if (url === `/api/contribute/questionnaires/${dcq.uid}`) return result({ template: dcq });
    if (url.endsWith("/sources")) return result({ sources: deleted ? [] : [summarizeSource({ source, version: sourceVersion, updatedAt: new Date().toISOString() })], persistent: true, conceptNames, settings: url.includes(project.id) ? settings : defaultLanguageSettings() });
    if (url.endsWith("/settings")) {
      if (init?.method === "PUT") {
        if (failSave) return result({}, 409);
        settings = { segmentation: JSON.parse(String(init.body)).segmentation, version: settings.version + 1 };
        source = changeWordSegmentation(source, settings.segmentation); sourceVersion++;
        return result({ settings, sources: [summarizeSource({ source, version: sourceVersion, updatedAt: new Date().toISOString() })] });
      }
      return result(settings);
    }
    if (init?.method === "DELETE") {
      if (deleteStatus !== 200) return result({}, deleteStatus);
      deleted = true;
      return result({ deleted: true });
    }
    if (init?.method === "PUT") {
      if (failSave) return result({}, 409);
      source = JSON.parse(String(init.body)).source;
      if (source.kind === "documents") documentStatuses[source.id] = { status: "queued", error: null, updatedAt: new Date().toISOString(), startedAt: null, completedAt: null };
      return result({ source, version: ++sourceVersion, updatedAt: new Date().toISOString() });
    }
    return result({ source, version: sourceVersion, updatedAt: new Date().toISOString() });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); fetchMock.mockReset(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function openPairs() {
  fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
  fireEvent.click(await screen.findByRole("button", { name: /^Fieldwork notes/ }));
  return await screen.findByRole("textbox", { name: "Tahitian" });
}
describe("Contribute workspace", () => {
  it("refreshes vectorization after saving a document and keeps status separate from unsaved metadata", async () => {
    source = { ...newSource("documents", "Tahitian", "Reference grammar"), attachment: { name: "grammar.txt", mediaType: "text/plain", base64: btoa("Reference grammar") } };
    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: /Reference documents/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Reference grammar/ }));
    const panel = await screen.findByRole("region", { name: "Document vectorization" });
    await waitFor(() => expect(within(panel).getByRole("status")).toHaveTextContent("Saved · not vectorized"));
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Updated grammar" } });
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    expect(within(panel).getByRole("status")).toHaveTextContent("Saved · not vectorized");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(within(panel).getByRole("status")).toHaveTextContent("Queued for vectorization"));
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Updated grammar");
    expect(screen.getByText("Saved in DIG4EL", { selector: ".contribute-save-status" })).toBeVisible();
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/documents/indexing")).length).toBeGreaterThanOrEqual(2);
  });

  it("explains vectorization before saving an imported document", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: /Reference documents/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Add documents" }))[0]);
    expect(screen.getByText("Saving sends the document to OpenAI for vectorization and search during grammar generation.")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [uploadFile("grammar.txt", "Reference text")] } });
    fireEvent.click(await screen.findByRole("button", { name: "Add to workspace" }));
    const panel = await screen.findByRole("region", { name: "Document vectorization" });
    expect(within(panel).getByRole("status")).toHaveTextContent("Save to start vectorization");
    expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === "PUT" || options?.method === "POST")).toBe(false);
  });

  it.each([
    ["questionnaires", "Questionnaires"], ["pairs", "Sentence pairs"], ["documents", "Reference documents"], ["plaid", "PLAID"],
  ])("lets caretakers delete a source directly from a %s card", async (tab, label) => {
    if (tab === "plaid") source.originKind = "plaid-export";
    else source.kind = tab as Source["kind"];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(label) }));
    const remove = await screen.findByRole("button", { name: "Delete source: Fieldwork notes" });
    expect(remove.closest(".contribute-source-card")).toContainElement(screen.getByRole("button", { name: /^Fieldwork notes/ }));
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete source: Fieldwork notes" })).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Fieldwork notes"));
    expect(screen.getByRole("tab", { name: new RegExp(label) })).toHaveTextContent("0");
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")!;
    expect(call[0]).toBe(`/api/contribute/projects/${project.id}/sources/${source.id}`);
    expect(JSON.parse(call[1].body)).toEqual({ version: 1 });
    expect(call[1].headers["x-dig4el-csrf"]).toBe("a".repeat(43));
    expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith(`/sources/${source.id}`) && !init?.method)).toBe(false);
    cleanup(); renderWorkspace([{ ...project, caretaker: true }]);
    await screen.findAllByText("No sources here yet");
    expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument();
  });
  it("cancels deletion without changing or submitting an edited source", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.change(await openPairs(), { target: { value: "Keep my draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep my draft");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it("clears the selected source and drafts from both its source tab and PLAID", async () => {
    source.originKind = "plaid-export";
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.change(await openPairs(), { target: { value: "Discard these edits" } });
    fireEvent.click(screen.getByRole("tab", { name: /PLAID/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Fieldwork notes/ }));
    await screen.findByRole("textbox", { name: "Tahitian" });
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Tahitian" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
    expect(screen.queryByRole("textbox", { name: "Tahitian" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Sentence pairs/ })).toHaveTextContent("0");
    expect(screen.getByRole("tab", { name: /PLAID/ })).toHaveTextContent("0");
    const beforeUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(false);
  });
  it.each([500, 409, 401])("preserves edits when deletion returns %s and allows retry", async (status) => {
    deleteStatus = status;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.change(await openPairs(), { target: { value: "Keep my draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    await screen.findByText(status === 409 ? /This source has changed/ : /We couldn’t confirm that this source was deleted/);
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep my draft");
    expect(screen.getByRole("button", { name: "Delete source: Fieldwork notes" })).toBeEnabled();
    if (status === 401) expect(screen.getByRole("link", { name: "Sign in again" })).toBeVisible();
    deleteStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Tahitian" })).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Sign in again" })).not.toBeInTheDocument();
  });
  it.each(["reader", "writer", "maintainer"] as const)("hides deletion for a %s without caretaker access", async (role) => {
    renderWorkspace([{ ...project, role }]);
    await openPairs();
    expect(screen.queryByRole("button", { name: /Delete source/ })).not.toBeInTheDocument();
  });
  it("discards an unsaved questionnaire locally without a deletion request", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }], templateSummaries);
    await screen.findByLabelText("Import a DCQ translation");
    fireEvent.click(screen.getAllByRole("button", { name: "Start a questionnaire" })[0]);
    fireEvent.click(screen.getByRole("button", { name: /A family album/ }));
    await screen.findByRole("textbox", { name: "Tahitian" });
    fireEvent.click(screen.getByRole("button", { name: /Delete source: A family album/ }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Tahitian" })).not.toBeInTheDocument());
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Discard the unsaved draft"));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it("disables editing and repeated deletion across tabs while deletion is pending", async () => {
    source.originKind = "plaid-export";
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.change(await openPairs(), { target: { value: "Changed" } });
    const implementation = fetchMock.getMockImplementation()!;
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation((url, init) => init?.method === "DELETE" ? new Promise<Response>((resolve) => { finish = resolve; }) : implementation(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    await screen.findByRole("status", { name: "Deleting…" });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: /PLAID/ }));
    expect(screen.getByRole("button", { name: "Delete source: Fieldwork notes" })).toBeDisabled();
    await act(async () => finish(result({ deleted: true })));
    expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });
  it.each([200, 404])("does not restore a deleted source or show an error when an earlier open request finishes with %s", async (status) => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const implementation = fetchMock.getMockImplementation()!;
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation((url, init) => url.endsWith(`/sources/${source.id}`) && !init?.method ? new Promise<Response>((resolve) => { finish = resolve; }) : implementation(url, init));
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Fieldwork notes/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete source: Fieldwork notes" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument());
    await act(async () => finish(result({ source, version: 1, updatedAt: new Date().toISOString() }, status)));
    expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Tahitian" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("localizes the delete action and confirmation in French", async () => {
    localStorage.setItem(localeStorageKey, "fr");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWorkspace([{ ...project, caretaker: true }]);
    fireEvent.click(screen.getByRole("tab", { name: /Paires de phrases/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Supprimer la source: Fieldwork notes" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Fieldwork notes/ })).not.toBeInTheDocument());
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("Supprimer « Fieldwork notes » du corpus"));
  });
  it("displays saved glosses in both source views, preserves them on save and supports readers", async () => {
    source.originKind = "plaid-export";
    source.rows = parseFlextext(await readFile("tests/fixtures/contribute/glossed.flextext", "utf8")).rows;
    const glosses = structuredClone(source.rows[0].glosses);
    const view = renderWorkspace();
    await openPairs();
    const glossRegion = screen.getByRole("region", { name: "Glossed text" });
    expect(within(glossRegion).getByText("cats")).toBeVisible();
    expect(glossRegion.querySelector("input, textarea, [contenteditable]")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes and observations" }), { target: { value: "Local note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows[0].glosses).toEqual(glosses);
    fireEvent.click(screen.getByRole("tab", { name: /PLAID/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Fieldwork notes/ }));
    expect(within(screen.getByRole("region", { name: "Glossed text" })).getByText("cats")).toBeVisible();
    view.unmount();
    renderWorkspace([{ ...project, role: "reader" }]);
    fireEvent.click(await screen.findByRole("button", { name: /Fieldwork notes/ }));
    expect(within(await screen.findByRole("region", { name: "Glossed text" })).getByText("cats")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });
  it("shows v1 and administrator labels while saving original DCQ concept IDs", async () => {
    source.kind = "questionnaires";
    source.rows[0].concepts = ["Ref_speaker", "ref_addressee", "unmapped_concept"];
    renderWorkspace();
    fireEvent.click(await screen.findByRole("button", { name: /Fieldwork notes/ }));
    const speaker = await screen.findByRole("button", { name: "A reference to the speaker." });
    expect(screen.getByRole("button", { name: "unmapped_concept" })).toBeVisible();
    fireEvent.click(speaker);
    fireEvent.click(screen.getByRole("button", { name: "Original (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "A reference to the addressee." }));
    fireEvent.click(screen.getByRole("button", { name: "example (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows[0].links).toEqual([{ concept: "Ref_speaker", words: [0] }, { concept: "ref_addressee", words: [1] }]);
    cleanup();
    conceptNames = { ref_speaker: "The person speaking", ref_addressee: "The listener" };
    renderWorkspace();
    fireEvent.click(await screen.findByRole("button", { name: /Fieldwork notes/ }));
    expect(await screen.findByRole("button", { name: "The person speaking" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Disconnect Original (1) from The person speaking" })).toBeVisible();
  });
  it("uses the language's saved separators for new imports and their saved word positions", async () => {
    settings = { segmentation: { splitOnWhitespace: true, separators: [",", "!"] }, version: 1 };
    renderWorkspace();
    await openPairs();
    fireEvent.click(screen.getByRole("button", { name: "Add sentence pairs" }));
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [uploadFile("new.csv", 'source,target\nHello,"ora,ora!"\n')] } });
    await screen.findByRole("cell", { name: "ora,ora!" });
    fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
    expect(await screen.findByRole("button", { name: "ora (2)" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Add a meaning" }), { target: { value: "again" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "ora (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Save to language space" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source).toMatchObject({ wordSegmentation: settings.segmentation, rows: [{ translation: "ora,ora!", links: [{ concept: "again", words: [1] }] }] });
  });
  it("previews literal separators and applies saved settings to open drafts and concept buttons", async () => {
    source.rows[0] = { ...source.rows[0], translation: "ʻIa ora,ora!", checked: true, concepts: ["greeting"], links: [{ concept: "greeting", words: [1] }] };
    renderWorkspace();
    await openPairs();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes and observations" }), { target: { value: "Keep draft notes" } });
    fireEvent.click(await screen.findByText("Word separators"));
    fireEvent.click(screen.getByRole("button", { name: "Separator: ," }));
    fireEvent.click(screen.getByRole("button", { name: "Separator: !" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Custom separator" }), { target: { value: ".*" } });
    fireEvent.click(screen.getByRole("button", { name: "Add separator" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Try a sentence" }), { target: { value: "ʻIa.*ora,ora!" } });
    expect(screen.getByLabelText("Resulting words").textContent).toBe("ʻIaoraora");
    expect(screen.getByRole("button", { name: "ora,ora! (2)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save word separators" }));
    const second = await screen.findByRole("button", { name: "ora (3)" });
    expect(second).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("textbox", { name: "Notes and observations" })).toHaveValue("Keep draft notes");
    expect(screen.getByRole("button", { name: "Save word separators" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "greeting" }));
    fireEvent.click(second);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows[0]).toMatchObject({ translation: "ʻIa ora,ora!", comments: "Keep draft notes", checked: false, links: [{ concept: "greeting", words: [2] }] });
    const save = fetchMock.mock.calls.find(([url, init]) => !url.endsWith("/settings") && init?.method === "PUT")!;
    expect(JSON.parse(save[1].body).version).toBe(2);
    expect(source.wordSegmentation).toEqual(settings.segmentation);
    cleanup(); renderWorkspace();
    fireEvent.click(await screen.findByText("Word separators"));
    expect(screen.getByRole("button", { name: "Separator: .*" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps separator drafts separate per language and disables editing for readers", async () => {
    const other = { ...project, id: "00000000-0000-4000-8000-000000000102", name: "Nafsan", role: "reader" as const };
    renderWorkspace([project, other]);
    fireEvent.click(await screen.findByText("Word separators"));
    fireEvent.click(screen.getByRole("button", { name: "Separator: -" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Language space" }), { target: { value: other.id } });
    await waitFor(() => expect(screen.getAllByText("Word separators")).toHaveLength(2));
    fireEvent.click(screen.getAllByText("Word separators")[1]);
    expect(screen.getByRole("button", { name: "Separator: -" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Separator: -" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save word separators" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Language space" }), { target: { value: project.id } });
    expect(screen.getByRole("button", { name: "Separator: -" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Save word separators" })).toBeEnabled();
  });

  it("retains separator choices and source annotations when saving settings fails", async () => {
    failSave = true; renderWorkspace();
    await openPairs();
    fireEvent.click(await screen.findByText("Word separators"));
    fireEvent.click(screen.getByRole("button", { name: "Separator: ," }));
    fireEvent.click(screen.getByRole("button", { name: "Save word separators" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed these language settings");
    expect(screen.getByRole("button", { name: "Separator: ," })).toHaveAttribute("aria-pressed", "true");
    expect(source.wordSegmentation).toBeUndefined();
    expect(screen.getByRole("button", { name: "Reload word separators" })).toBeEnabled();
  });
  it("imports and saves a source/target CSV with empty spreadsheet columns", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
    await screen.findByRole("button", { name: /Fieldwork notes/ });
    fireEvent.click(screen.getAllByRole("button", { name: "Add sentence pairs" })[0]);
    const content = 'source,target,,\r\n"Reference, sentence","ʻIa ora, ora!",,\r\n';
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [uploadFile("dig4el_sentence_pairs.csv", content)] } });
    await screen.findByRole("cell", { name: "ʻIa ora, ora!" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to workspace" }));
    expect(await screen.findByRole("textbox", { name: "Tahitian" })).toHaveValue("ʻIa ora, ora!");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save to language space" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows).toHaveLength(1);
    expect(source.rows[0]).toMatchObject({ reference: "Reference, sentence", translation: "ʻIa ora, ora!" });
    expect(source.attachment?.name).toBe("dig4el_sentence_pairs.csv");
    expect(Buffer.from(source.attachment!.base64, "base64").toString("utf8")).toBe(content);
  });

  it("keeps editing, search and selection when switching tabs, and only reports saved after a successful request", async () => {
    renderWorkspace();
    const translation = await openPairs();
    fireEvent.change(translation, { target: { value: "Changed example" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Find a source…" }), { target: { value: "Field" } });
    fireEvent.click(screen.getByRole("tab", { name: /PLAID/ }));
    expect(screen.getByText("Preview an exported PLAID file here before adding it to DIG4EL.")).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Changed example");
    expect(screen.getByRole("textbox", { name: "Find a source…" })).toHaveValue("Field");
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Saved in DIG4EL")).toBeVisible());
    expect(source.rows[0].translation).toBe("Changed example");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT" && init.headers["x-dig4el-csrf"])).toBe(true);
    expect(localStorage.length).toBe(2); // locale and active tab; no corpus in browser storage
  });
  it("preserves edits and offers recovery on a version conflict", async () => {
    failSave = true; renderWorkspace();
    fireEvent.change(await openPairs(), { target: { value: "Keep my changes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Someone changed this source/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep my changes");
    expect(screen.queryByRole("button", { name: "Download a copy" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload saved version" })).toBeEnabled();
  });
  it("supports keyboard tabs and read-only project access", async () => {
    renderWorkspace([{ ...project, role: "reader" }]);
    await screen.findByText("Start with a conversation");
    expect(screen.queryByLabelText("Import a DCQ translation")).not.toBeInTheDocument();
    const firstTab = screen.getByRole("tab", { name: /Questionnaires/ }); firstTab.focus();
    fireEvent.keyDown(firstTab, { key: "End" });
    expect(screen.getByRole("tab", { name: /PLAID/ })).toHaveFocus();
    expect(screen.getByRole("tab", { name: /PLAID/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("button", { name: /Import a PLAID export/ }).every((button) => button.hasAttribute("disabled"))).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: /Sentence pairs/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fieldwork notes/ }));
    expect(await screen.findByRole("textbox", { name: "Tahitian" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });
  it("preserves work on session expiry and retries with refreshed session credentials", async () => {
    renderWorkspace();
    fireEvent.change(await openPairs(), { target: { value: "Keep this after expiry" } });
    fetchMock.mockResolvedValueOnce(result({}, 401));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("link", { name: "Sign in again" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep this after expiry");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Saved in DIG4EL")).toBeVisible());
    expect(screen.queryByRole("link", { name: "Sign in again" })).not.toBeInTheDocument();
  });
  it("clears the contribution view on sign-out and localizes the workspace", async () => {
    localStorage.setItem(localeStorageKey, "fr"); renderWorkspace();
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("heading", { level: 1, name: "Contribuer aux connaissances en Tahitian" })).toBeVisible();
    await screen.findByText("Commencer par une conversation");
    fireEvent(window, new Event("dig4el:signed-out"));
    expect(await screen.findByRole("link", { name: "Se reconnecter" })).toBeVisible();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it.each(["json", "xlsx"])("imports a DCQ %s from the tab, opens an editable draft and saves only on request", async (format) => {
    renderWorkspace([project], templateSummaries);
    const input = await screen.findByLabelText("Import a DCQ translation");
    expect(input).toHaveAttribute("accept", ".json,.xlsx");
    const recording = { cq_uid: dcq.uid, "target language": "Tahitian", "pivot language": "French", data: { "1": { translation: "ʻIa ora, ora!", alternate_pivot: "As-tu vu ma famille ?", lebt: "Hello again", comment: "First note", concept_words: { "Intent: ASK": "ora_2" }, checked: true } } };
    const content = format === "json" ? JSON.stringify(recording) : await readFile("tests/fixtures/contribute/family-album-completed.xlsx");
    fireEvent.change(input, { target: { files: [uploadFile(`dcq.${format}`, content)] } });
    expect(await screen.findByRole("textbox", { name: "Tahitian" })).toHaveValue("ʻIa ora, ora!");
    expect(screen.getByRole("textbox", { name: "Pivot translation · French" })).toHaveValue("As-tu vu ma famille ?");
    expect(screen.getByRole("textbox", { name: "Literal English back-translation" })).toHaveValue("Hello again");
    expect(screen.getByRole("button", { name: "Download original file" })).toBeEnabled();
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Notes and observations" }), { target: { value: "Checked the import" } });
    fireEvent.click(screen.getByRole("button", { name: "Save to language space" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows[0]).toMatchObject({ comments: "Checked the import", checked: false });
    expect(source.rows[0].links).toContainEqual({ concept: "Intent: ASK", words: [2] });
    expect(source.attachment?.name).toBe(format === "xlsx" ? "dcq.xlsx" : undefined);
    const save = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(JSON.parse(save[1].body).version).toBe(0);
  });

  it("shows partial DCQ import problems, saves the recovered content and retains the report when reopened", async () => {
    const view = renderWorkspace([project], templateSummaries);
    const input = await screen.findByLabelText("Import a DCQ translation");
    const recording = { cq_uid: dcq.uid, "target language": "Tahitian", data: {
      "1": { translation: "Keep these words", comment: 42, concept_words: { meaning: "keep...missing" } },
      "2": null,
      "999": { translation: "Unmatched" },
    } };
    fireEvent.change(input, { target: { files: [uploadFile("partial.json", JSON.stringify(recording))] } });
    expect(await screen.findByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep these words");
    const report = screen.getByRole("region", { name: "Imported with issues" });
    expect(within(report).getByRole("status")).toHaveTextContent("Loaded 1 of 3 recording entries. Problems to review: 4.");
    fireEvent.click(within(report).getByText("Show import problems"));
    expect(within(report).getByText(/Entry 2: Skipped: this entry/)).toBeVisible();
    expect(within(report).getByText(/Entry 999: Skipped: no unambiguous match/)).toBeVisible();
    expect(within(report).getByText(/Entry 1: Ignored invalid or oversized data in comment/)).toBeVisible();
    expect(within(report).getByText(/Some words in concept_words.meaning were not found/)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save to language space" }));
    await screen.findByText("Saved in DIG4EL");
    expect(source.rows[0]).toMatchObject({ translation: "Keep these words", comments: "", checked: false, links: [{ concept: "meaning", words: [0] }] });
    expect(source.original).toMatchObject({ recording });
    expect(questionnaireImportReport(source)?.issues).toHaveLength(4);
    view.unmount();
    renderWorkspace([project], templateSummaries);
    fireEvent.click(await screen.findByRole("button", { name: /^A family album/ }));
    expect(await screen.findByRole("region", { name: "Imported with issues" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep these words");
    expect(screen.getByRole("button", { name: "Download original file" })).toBeEnabled();
  });

  it("offers the Excel templates and reports an invalid import without replacing the current draft", async () => {
    renderWorkspace([project], templateSummaries);
    await screen.findByLabelText("Import a DCQ translation");
    fireEvent.click(screen.getAllByRole("button", { name: "Start a questionnaire" })[0]);
    expect(screen.getByRole("link", { name: "Download Excel templates (ZIP)" })).toHaveAttribute("href", "/contribute/dcq-excel-templates.zip");
    fireEvent.click(screen.getByRole("button", { name: /A family album/ }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Tahitian" }), { target: { value: "Keep this draft" } });
    const input = screen.getByLabelText("Import a DCQ translation");
    fireEvent.change(input, { target: { files: [uploadFile("wrong.json", JSON.stringify({ cq_uid: dcq.uid, "target language": "Nafsan", data: { "1": { translation: "Wrong language" } } }))] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("This recording belongs to a different language");
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep this draft");
    fireEvent.change(input, { target: { files: [uploadFile("invalid.json", "{")] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("We couldn’t read this file"));
    expect(screen.getByRole("textbox", { name: "Tahitian" })).toHaveValue("Keep this draft");
  });
});
