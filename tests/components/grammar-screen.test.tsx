// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrammarScreen } from "../../components/grammar/grammar-screen";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import { selectedProjectStorageKey } from "../../components/use-selected-project";
import type { ContributionProject } from "../../lib/contribute/model";
import type { GrammarFeedback, GrammarOptions, GrammarOutput, GrammarRun, GrammarView } from "../../lib/grammar/model";

const projects: ContributionProject[] = [
  { id: "p1", name: "Tahitian", role: "reader", caretaker: false },
  { id: "p2", name: "Nafsan", role: "writer", caretaker: true },
];
const originalCsrf = "o".repeat(43), freshCsrf = "f".repeat(43);
const endpoint = (projectId = "p1") => `/api/generate/projects/${projectId}/grammar`;
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
const options: GrammarOptions = {
  format: "lesson", audience: "Adults", readerLanguage: "English", topic: "Negation", polish: false,
  sources: { parameters: true, cqs: true, pseudoGloss: true, documents: true, pairs: true },
};
const output: GrammarOutput = {
  title: "Saying no in Tahitian", introduction: "Learn to say **no** with familiar examples.",
  sections: [{ focus: "A simple negative", description: "Use the attested pattern.", example: [{ target_sentence: "ʻAita vau e haere.", source_sentence: "I am not going.", description: "The example expresses negation." }] }],
  conclusion: "Remember the pattern.", translation_drills: [{ target: "ʻAita.", source: "No." }],
  sources: { cqs: ["Family album"], documents: ["Reference grammar"], pairs: ["Everyday speech"] },
  date: "2026-12-07T10:00:00Z", version: "v1:test",
};
function run(overrides: Partial<GrammarRun> = {}): GrammarRun {
  return {
    id: "run-1", requestedBy: "teacher", options: structuredClone(options), status: "complete",
    startedAt: "2026-12-07T10:00:00Z", heartbeatAt: "2026-12-07T10:01:00Z", completedAt: "2026-12-07T10:01:00Z", sharedAt: null,
    progress: [{ stage: "preparing", at: "2026-12-07T10:00:00Z" }, { stage: "complete", at: "2026-12-07T10:01:00Z" }],
    output: structuredClone(output), trace: { parameters: [] }, error: null, ...overrides,
  };
}
function view(): GrammarView {
  return { version: 1, runs: [], availability: { parameters: 3, cqs: 4, documents: 2, pairs: 7 }, topics: ["Negation", "Questions"],
    inference: { status: "accepted", parameterCount: 3, sentenceCount: 4 },
    canGenerate: true, canShare: true, administrator: false, configured: true, persistent: true };
}
let views: Record<string, GrammarView>;
let sessionStatus: number;
let csrf: string;
const fetchMock = vi.fn();
function renderScreen(available = projects) { return render(<LocaleProvider><GrammarScreen projects={available} csrfToken={originalCsrf} /></LocaleProvider>); }
function mutations() { return fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/grammar") && init?.method === "POST"); }
function lastPayload() { return JSON.parse(String(mutations().at(-1)?.[1]?.body)); }
async function loadForm() { renderScreen(); await screen.findByRole("combobox", { name: "Suggested topic" }); }
function selectTopic(topic = "Negation") { fireEvent.change(screen.getByRole("combobox", { name: "Suggested topic" }), { target: { value: topic } }); }
function openSources() { fireEvent.click(screen.getByText("Choose which resources to use")); }
async function openLibraryRun(title = "Saying no in Tahitian") {
  fireEvent.click(await screen.findByRole("button", { name: /Saved & recent/ }));
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
}
function assertMutation(payload: unknown, projectId = "p1") {
  expect(lastPayload()).toEqual(payload);
  expect(mutations().at(-1)).toEqual([endpoint(projectId), expect.objectContaining({
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "content-type": "application/json", "x-dig4el-csrf": freshCsrf },
    body: expect.any(String),
  })]);
}
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  views = { p1: view(), p2: { ...view(), topics: ["Nafsan nouns"], availability: { parameters: 0, cqs: 0, documents: 0, pairs: 2 }, inference: { status: "missing", parameterCount: 0, sentenceCount: 0 } } };
  sessionStatus = 200; csrf = freshCsrf;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/session") return response({ session: { csrfToken: csrf, user: { systemAdministrator: false } } }, sessionStatus);
    const projectId = url.includes("/p2/") ? "p2" : "p1";
    const current = views[projectId];
    if (url.includes("?runId=")) return new Response("download", { headers: { "content-type": "application/json" } });
    if (url !== endpoint(projectId)) throw new Error(`Unexpected request: ${url}`);
    if (init?.method === "POST") {
      const payload = JSON.parse(String(init.body));
      current.version++;
      if (payload.action === "start") current.runs.unshift(run({ id: `run-${current.version}`, options: payload.options, status: "running", completedAt: null, output: null, progress: [{ stage: "preparing", at: "2026-12-07T10:00:00Z" }] }));
      if (payload.action === "share") current.runs.find((item) => item.id === payload.runId)!.sharedAt = "2026-12-07T10:02:00Z";
    }
    return response(current);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); fetchMock.mockReset(); });

describe("grammar creation choices", () => {
  it("shows computed evidence awaiting acceptance, then enables it on refresh without accepting automatically", async () => {
    views.p1.availability = { parameters: 0, cqs: 0, documents: 2, pairs: 7 };
    views.p1.inference = { status: "review", parameterCount: 232, sentenceCount: 217 };
    await loadForm();
    const resources = within(screen.getByRole("complementary", { name: "Your language resources" }));
    expect(resources.getByText("232 computed · awaiting acceptance")).toBeVisible();
    expect(resources.getByText("217 computed · awaiting acceptance")).toBeVisible();
    expect(resources.getByRole("link", { name: "Review and accept results" })).toHaveAttribute("href", "/generate");
    openSources();
    expect(resources.getByRole("checkbox", { name: "Inferred GPs" })).toBeDisabled();
    expect(resources.getByRole("checkbox", { name: "CQs" })).toBeDisabled();
    expect(resources.getByRole("checkbox", { name: "Inferred GPs" })).not.toBeChecked();
    expect(resources.getByRole("checkbox", { name: "CQs" })).not.toBeChecked();
    expect(mutations()).toHaveLength(0);

    // Accepting inference changes its own state, not the grammar-library version.
    views.p1.inference = { status: "accepted", parameterCount: 232, sentenceCount: 217 };
    views.p1.availability = { ...views.p1.availability, parameters: 232, cqs: 217 };
    fireEvent(window, new Event("focus"));
    expect(await resources.findByText("232 available")).toBeVisible();
    expect(resources.getByText("217 available")).toBeVisible();
    expect(resources.queryByText(/awaiting acceptance/)).not.toBeInTheDocument();
    expect(resources.getByRole("checkbox", { name: "Inferred GPs" })).toBeEnabled();
    expect(resources.getByRole("checkbox", { name: "CQs" })).toBeEnabled();
    expect(resources.getByRole("checkbox", { name: "Inferred GPs" })).toBeChecked();
    expect(resources.getByRole("checkbox", { name: "CQs" })).toBeChecked();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/inference"))).toBe(false);
  });

  it.each([
    { status: "missing", count: 0, parameters: "Not computed yet", cqs: "Not computed yet", link: "Review grammar knowledge" },
    { status: "running", count: 232, parameters: "Computing…", cqs: "Computing…", link: "Review grammar knowledge" },
    { status: "stale", count: 232, parameters: "232 computed · update needed", cqs: "217 computed · update needed", link: "Update the inferences" },
    { status: "failed", count: 232, parameters: "Computation did not finish", cqs: "Computation did not finish", link: "Review grammar knowledge" },
    { status: "accepted", count: 0, parameters: "No GPs above 80% confidence", cqs: "No questionnaire examples in this computation", link: "Review grammar knowledge" },
  ] as const)("explains $status inference evidence without presenting it as usable", async ({ status, count, parameters, cqs, link }) => {
    views.p1.availability = { parameters: 0, cqs: 0, documents: 2, pairs: 7 };
    views.p1.inference = { status, parameterCount: count, sentenceCount: count ? 217 : 0 };
    await loadForm();
    const resources = within(screen.getByRole("complementary", { name: "Your language resources" }));
    const rows = within(resources.getByRole("list")).getAllByRole("listitem");
    expect(within(rows[0]).getByText(parameters)).toBeVisible();
    expect(within(rows[1]).getByText(cqs)).toBeVisible();
    expect(resources.getByRole("link", { name: link })).toHaveAttribute("href", "/generate");
    openSources();
    expect(resources.getByRole("checkbox", { name: "Inferred GPs" })).toBeDisabled();
    expect(resources.getByRole("checkbox", { name: "CQs" })).toBeDisabled();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
  });

  it("submits the v1 lesson defaults for a reader using a freshly renewed CSRF proof", async () => {
    await loadForm();
    expect(screen.getByRole("button", { name: "Create my draft" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Who is it for?" })).toHaveValue("Adults");
    expect(screen.getByRole("combobox", { name: "Write the explanation in" })).toHaveValue("English");
    expect(within(screen.getByRole("combobox", { name: "Write the explanation in" })).getAllByRole("option")).toHaveLength(11);
    const readerLanguage = within(screen.getByRole("combobox", { name: "Write the explanation in" }));
    expect(readerLanguage.getByRole("option", { name: "Bislama" })).toBeInTheDocument();
    expect(readerLanguage.getByRole("option", { name: "Tahitian" })).toBeInTheDocument();
    selectTopic();
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options });
    expect(mutations()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Save to the shared library" })).not.toBeInTheDocument();
  });

  it("submits sketches for linguists and keeps only available, selected source types", async () => {
    views.p1.availability = { parameters: 0, cqs: 4, documents: 0, pairs: 7 };
    await loadForm();
    fireEvent.click(screen.getByRole("radio", { name: /^Grammar sketch/ }));
    expect(screen.getByRole("combobox", { name: /Who is it for/ })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: /Who is it for/ })).toHaveValue("Linguists");
    selectTopic("Personal Pronouns");
    fireEvent.change(screen.getByRole("combobox", { name: "Write the explanation in" }), { target: { value: "Japanese" } });
    openSources();
    expect(screen.getByRole("checkbox", { name: "Inferred GPs" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Documents" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "CQs" }));
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: { ...options, format: "sketch", audience: "Linguists", readerLanguage: "Japanese", topic: "Personal Pronouns", sources: { parameters: false, cqs: false, pseudoGloss: true, documents: false, pairs: true } } });
  });

  it("requires pseudo-gloss analysis when questionnaires are the only selected evidence", async () => {
    views.p1.availability = { parameters: 0, cqs: 4, documents: 0, pairs: 0 };
    await loadForm(); selectTopic(); openSources();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Use pseudo-gloss/ }));
    expect(screen.getByRole("button", { name: "Create my draft" })).toBeDisabled();
    expect(screen.getByText("Choose at least one available resource to create your draft.")).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Use pseudo-gloss/ }));
    expect(screen.getByRole("button", { name: "Create my draft" })).toBeEnabled();
  });

  it("normalizes custom topics and exposes the additional polishing pass only to administrators", async () => {
    views.p1.administrator = true;
    await loadForm();
    fireEvent.click(screen.getByRole("button", { name: "Write my own topic" }));
    const topic = screen.getByRole("textbox", { name: /^Your topic or question/ });
    expect(topic).toHaveAttribute("maxlength", "500");
    fireEvent.change(topic, { target: { value: "  How do we ask about yesterday?  " } });
    fireEvent.click(screen.getByText("Additional options"));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Polish the lesson after writing/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Who is it for?" }), { target: { value: "Teenagers" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: { ...options, audience: "Teenagers", topic: "How do we ask about yesterday?", polish: true } });
  });

  it("tracks refreshed source availability without sending a source that is no longer usable", async () => {
    await loadForm(); selectTopic();
    views.p1.version++;
    views.p1.availability = { parameters: 0, cqs: 0, documents: 2, pairs: 7 };
    fireEvent(window, new Event("focus"));
    openSources();
    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Inferred GPs" })).toBeDisabled());
    expect(screen.getByRole("checkbox", { name: "CQs" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: { ...options, sources: { ...options.sources, parameters: false, cqs: false } } });
  });

  it("keeps generation disabled when service setup or usable evidence is missing", async () => {
    views.p1.configured = false;
    views.p1.availability = { parameters: 0, cqs: 0, documents: 0, pairs: 0 };
    await loadForm(); selectTopic();
    expect(screen.getByText(/Generation is not set up yet/)).toBeVisible();
    expect(screen.getByText(/This language needs some source material first/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create my draft" })).toBeDisabled();
    expect(screen.queryByText("Additional options")).not.toBeInTheDocument();
    expect(mutations()).toHaveLength(0);
  });

  it("uses French interface labels and French reader-language defaults while keeping API enums stable", async () => {
    localStorage.setItem(localeStorageKey, "fr");
    renderScreen();
    expect(await screen.findByRole("heading", { name: "Créer une leçon de grammaire" })).toBeVisible();
    const topic = await screen.findByRole("combobox", { name: "Thème proposé" });
    fireEvent.change(topic, { target: { value: "Negation" } });
    expect(screen.getByRole("combobox", { name: "Langue des explications" })).toHaveValue("French");
    fireEvent.click(screen.getByRole("button", { name: "Créer mon brouillon" }));
    await screen.findByRole("heading", { name: "Votre brouillon prend forme" });
    assertMutation({ action: "start", options: { ...options, readerLanguage: "French" } });
  });
});

describe("grammar progress and recovery", () => {
  it("explains the failed stage, specific reason, next step and support references", async () => {
    views.p1.runs = [run({ status: "failed", output: null, error: "failed", progress: [{ stage: "pairs", at: "2026-12-07T10:00:30Z" }],
      failure: { reason: "invalidSelection", stage: "pairs", providerRequestId: "req_selection_123", httpStatus: 200 } })];
    await loadForm(); await openLibraryRun("Negation");
    const failure = screen.getByRole("status", { name: "We couldn’t finish this draft" });
    expect(failure).toHaveTextContent("Stopped atChoosing helpful sentence pairs");
    expect(failure).toHaveTextContent("selected evidence that could not be matched to the saved sources");
    expect(failure).toHaveTextContent("review the source material or disable the affected resource type");
    expect(within(failure).getByText("run-1")).toBeVisible();
    expect(within(failure).getByText("req_selection_123")).toBeVisible();
    expect(within(failure).getByRole("link", { name: "Check saved sources" })).toHaveAttribute("href", "/contribute");
  });

  it("does not invent a cause for historical generic failures", async () => {
    views.p1.runs = [run({ status: "failed", output: null, error: "failed", progress: [{ stage: "pairs", at: "2026-12-07T10:00:30Z" }] })];
    await loadForm(); await openLibraryRun("Negation");
    const failure = screen.getByRole("status", { name: "We couldn’t finish this draft" });
    expect(failure).toHaveTextContent("This attempt did not record a detailed reason");
    expect(failure).toHaveTextContent("it does not establish the cause");
    expect(failure).toHaveTextContent("review the saved sentence pairs or turn off Pairs");
    expect(failure).not.toHaveTextContent("selected evidence that could not be matched");
  });

  it("shows saving as an unfinished stage instead of declaring a draft ready", async () => {
    views.p1.runs = [run({ status: "running", completedAt: null, output: null, progress: [{ stage: "saving", at: "2026-12-07T10:00:30Z" }] })];
    renderScreen();
    const progress = await screen.findByRole("progressbar", { name: "Generation progress" });
    expect(progress).toHaveAttribute("value", "6");
    expect(progress).toHaveAttribute("max", "7");
    expect(screen.getByRole("status")).toHaveTextContent("Saving your draft");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("localizes a storage failure with the saving stage and a concrete recovery step", async () => {
    localStorage.setItem(localeStorageKey, "fr");
    views.p1.runs = [run({ status: "failed", output: null, error: "failed", failure: { reason: "storage", stage: "saving" } })];
    renderScreen();
    fireEvent.click(await screen.findByRole("button", { name: /Bibliothèque et brouillons/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Negation/ }));
    const failure = screen.getByRole("status", { name: "La création n’a pas abouti" });
    expect(failure).toHaveTextContent("Enregistrement du brouillon");
    expect(failure).toHaveTextContent("L’application n’a pas pu lire ou enregistrer les données de cette génération");
    expect(failure).toHaveTextContent("vérifier le stockage de la base avant de réessayer");
  });

  it("restores an active run, polls for progress, and displays the completed private draft", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    views.p1.runs = [run({ status: "running", completedAt: null, output: null, progress: [{ stage: "cqs", at: "2026-12-07T10:00:30Z" }] })];
    renderScreen();
    const progress = await screen.findByRole("progressbar", { name: "Generation progress" });
    expect(progress).toHaveAttribute("value", "2");
    expect(progress).toHaveAttribute("max", "7");
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Reading questionnaire word links");
    expect(interval).toHaveBeenCalledWith(expect.any(Function), 1500);
    views.p1.version++; views.p1.runs = [run()];
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("article", { name: output.title })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Your private draft" })).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(mutations()).toHaveLength(0);
  });

  it("retries a failed run with the original settings and a new CSRF proof", async () => {
    const failedOptions = { ...options, topic: "Asking a question", sources: { ...options.sources, parameters: false } };
    views.p1.runs = [run({ status: "failed", output: null, options: failedOptions, error: "documents" })];
    await loadForm(); await openLibraryRun("Asking a question");
    expect(screen.getByText(/We couldn’t search the reference documents/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try this draft again" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: failedOptions });
  });

  it("lets the teacher change a failed run's choices without resubmitting automatically", async () => {
    views.p1.runs = [run({ status: "failed", output: null, error: "interrupted", options: { ...options, topic: "Custom topic", readerLanguage: "Swedish" } })];
    await loadForm(); await openLibraryRun("Custom topic");
    fireEvent.click(screen.getByRole("button", { name: "Change my choices" }));
    expect(screen.getByRole("textbox", { name: /^Your topic or question/ })).toHaveValue("Custom topic");
    expect(screen.getByRole("combobox", { name: "Write the explanation in" })).toHaveValue("Swedish");
    expect(mutations()).toHaveLength(0);
  });
});

describe("grammar library, sharing and feedback", () => {
  it("preserves custom draft choices through a library visit and explains an unmatched search", async () => {
    views.p1.runs = [run()];
    await loadForm();
    fireEvent.click(screen.getByRole("button", { name: "Write my own topic" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Your topic or question/ }), { target: { value: "Talking about tomorrow" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Who is it for?" }), { target: { value: "Teenagers" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Write the explanation in" }), { target: { value: "French" } });
    openSources();
    fireEvent.click(screen.getByRole("checkbox", { name: "Documents" }));
    fireEvent.click(screen.getByRole("button", { name: /Saved & recent/ }));
    expect(screen.queryByRole("textbox", { name: /^Your topic or question/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a topic" }), { target: { value: "unmatched lesson topic" } });
    expect(screen.getByText("No materials match that topic. Try another word or clear the search.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Saying no in Tahitian/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create something new" }));
    expect(screen.getByRole("textbox", { name: /^Your topic or question/ })).toHaveValue("Talking about tomorrow");
    expect(screen.getByRole("combobox", { name: "Who is it for?" })).toHaveValue("Teenagers");
    expect(screen.getByRole("combobox", { name: "Write the explanation in" })).toHaveValue("French");
    expect(screen.getByRole("checkbox", { name: "Documents" })).not.toBeChecked();
    expect(mutations()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: { ...options, topic: "Talking about tomorrow", audience: "Teenagers", readerLanguage: "French", sources: { ...options.sources, documents: false } } });
  });

  it("opens and filters saved results, then shares only after an explicit teacher action", async () => {
    views.p1.runs = [run(), run({ id: "run-2", options: { ...options, topic: "Questions" }, output: { ...output, title: "Asking questions" }, sharedAt: "2026-12-07T10:03:00Z" })];
    await loadForm();
    fireEvent.click(screen.getByRole("button", { name: /Saved & recent/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a topic" }), { target: { value: "saying no" } });
    expect(screen.queryByRole("button", { name: /Asking questions/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Saying no in Tahitian/ }));
    expect(screen.getByRole("heading", { name: "Your private draft" })).toBeVisible();
    expect(mutations()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Save to the shared library" }));
    expect(await screen.findByRole("heading", { name: "Shared with this language space" })).toBeVisible();
    assertMutation({ action: "share", runId: "run-1" });
    expect(screen.queryByRole("button", { name: "Save to the shared library" })).not.toBeInTheDocument();
  });

  it("submits all five v1 feedback scales and comments for the selected output", async () => {
    views.p1.runs = [run({ sharedAt: "2026-12-07T10:02:00Z" })];
    await loadForm(); await openLibraryRun();
    fireEvent.click(screen.getByText("How helpful is this draft?"));
    const expected: GrammarFeedback = { errors: 2, completeness: 8, clarity: 7, usefulness: 9, confidence: 6, comments: "Add another classroom example." };
    for (const [label, key] of [["Errors", "errors"], ["Topic coverage", "completeness"], ["Clarity", "clarity"], ["Usefulness for teaching", "usefulness"], ["Confidence using this material", "confidence"]] as const) {
      const slider = screen.getByRole("slider", { name: new RegExp(`^${label}`) });
      expect(slider).toHaveAttribute("min", key === "errors" ? "0" : "1");
      expect(slider).toHaveAttribute("max", "9");
      fireEvent.change(slider, { target: { value: expected[key] } });
    }
    fireEvent.change(screen.getByRole("textbox", { name: "What would you improve? (optional)" }), { target: { value: expected.comments } });
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    expect(await screen.findByText("Thank you. Your feedback has been saved.")).toBeVisible();
    assertMutation({ action: "feedback", runId: "run-1", feedback: expected });
  });

  it("downloads the selected lesson through its authenticated endpoint and keeps sketch exports JSON-only", async () => {
    const createObjectURL = vi.fn(() => "blob:grammar"), revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    views.p1.runs = [run(), run({ id: "sketch-1", options: { ...options, format: "sketch", audience: "Linguists", topic: "Nouns" }, output: { ...output, title: "Tahitian nouns" } })];
    await loadForm(); await openLibraryRun();
    fireEvent.click(screen.getByRole("button", { name: "Download Word" }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith(`${endpoint()}?runId=run-1&format=docx`, { cache: "no-store", credentials: "same-origin" });
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ size: 8, type: "application/json" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to library" }));
    fireEvent.click(screen.getByRole("button", { name: /Tahitian nouns/ }));
    expect(screen.queryByRole("button", { name: "Download Word" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();
    expect(mutations()).toHaveLength(0);
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:grammar"), { timeout: 2000 });
  });
});

describe("grammar authorization and language isolation", () => {
  it("gives a load-specific error with the request reference and clears it after recovery", async () => {
    const prior = fetchMock.getMockImplementation()!;
    let fail = true;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === endpoint() && fail
      ? Promise.resolve(new Response(JSON.stringify({ error: { code: "INTERNAL_ERROR", requestId: "request-load-123", message: "private internal detail" } }), { status: 500 })) : prior(url, init));
    renderScreen();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t load the generation workspace");
    expect(alert).toHaveTextContent("request-load-123");
    expect(alert).not.toHaveTextContent("private internal detail");
    fail = false; fireEvent.click(within(alert).getByRole("button", { name: "Reload resources" }));
    await screen.findByRole("combobox", { name: "Suggested topic" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("checks for an already-started run after a lost start response instead of submitting twice", async () => {
    await loadForm(); selectTopic();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const value = await prior(url, init);
      if (url === endpoint() && init?.method === "POST") throw new TypeError("Connection dropped");
      return value;
    });
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t confirm that your draft started");
    expect(alert).toHaveTextContent("check whether a draft has already started");
    expect(screen.getByRole("combobox", { name: "Suggested topic" })).toHaveValue("Negation");
    fireEvent.click(within(alert).getByRole("button", { name: "Reload resources" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    expect(mutations()).toHaveLength(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps entered draft choices across session expiry and recovery", async () => {
    await loadForm();
    fireEvent.click(screen.getByRole("button", { name: "Write my own topic" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Your topic or question/ }), { target: { value: "Future questions" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Write the explanation in" }), { target: { value: "French" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Who is it for?" }), { target: { value: "Teenagers" } });
    openSources(); fireEvent.click(screen.getByRole("checkbox", { name: "Documents" }));
    sessionStatus = 401;
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute("target", "_blank");
    expect(screen.queryByRole("textbox", { name: /^Your topic or question/ })).not.toBeInTheDocument();
    sessionStatus = 200;
    fireEvent.click(within(alert).getByRole("button", { name: "Reload resources" }));
    expect(await screen.findByRole("textbox", { name: /^Your topic or question/ })).toHaveValue("Future questions");
    expect(screen.getByRole("combobox", { name: "Write the explanation in" })).toHaveValue("French");
    expect(screen.getByRole("combobox", { name: "Who is it for?" })).toHaveValue("Teenagers");
    openSources(); expect(screen.getByRole("checkbox", { name: "Documents" })).not.toBeChecked();
  });

  it("reports sharing errors separately while retaining the saved draft", async () => {
    views.p1.runs = [run()]; await loadForm(); await openLibraryRun();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === endpoint() && init?.method === "POST"
      ? Promise.resolve(new Response(JSON.stringify({ error: { code: "INTERNAL_ERROR", requestId: "request-share" } }), { status: 500 })) : prior(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Save to the shared library" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t confirm that your draft was shared");
    expect(alert).toHaveTextContent("check whether it was shared");
    expect(alert).toHaveTextContent("request-share");
    expect(screen.getByRole("article")).toBeVisible();
    fireEvent.click(within(alert).getByRole("button", { name: "Reload resources" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("preserves feedback ratings and comments after an expired-session submission", async () => {
    views.p1.runs = [run()]; await loadForm(); await openLibraryRun();
    fireEvent.click(screen.getByText("How helpful is this draft?"));
    fireEvent.change(screen.getByRole("slider", { name: /^Clarity/ }), { target: { value: 8 } });
    fireEvent.change(screen.getByRole("textbox", { name: "What would you improve? (optional)" }), { target: { value: "Keep this comment" } });
    sessionStatus = 401;
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t save your feedback");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    sessionStatus = 200; fireEvent.click(within(alert).getByRole("button", { name: "Reload resources" }));
    await screen.findByRole("article");
    fireEvent.click(screen.getByText("How helpful is this draft?"));
    expect(screen.getByRole("slider", { name: /^Clarity/ })).toHaveValue("8");
    expect(screen.getByRole("textbox", { name: "What would you improve? (optional)" })).toHaveValue("Keep this comment");
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByText("Thank you. Your feedback has been saved.");
    expect(lastPayload().feedback).toMatchObject({ clarity: 8, comments: "Keep this comment" });
  });

  it("explains a failed download with a request reference and keeps the draft available", async () => {
    views.p1.runs = [run()]; await loadForm(); await openLibraryRun();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url.includes("?runId=")
      ? Promise.resolve(new Response(JSON.stringify({ error: { code: "RATE_LIMITED" } }), { status: 429, headers: { "x-request-id": "request-download" } })) : prior(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn’t download this draft");
    expect(alert).toHaveTextContent("Wait a little, then try again");
    expect(alert).toHaveTextContent("use Download Word or Download JSON again");
    expect(alert).toHaveTextContent("request-download");
    expect(screen.getByRole("article")).toBeVisible();
  });

  it.each([401, 403])("clears results after a %s on refresh", async (status) => {
    views.p1.runs = [run()];
    await loadForm(); await openLibraryRun();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === endpoint() ? Promise.resolve(response(null, status)) : prior(url, init));
    fireEvent(window, new Event("focus"));
    expect(await screen.findByRole("alert")).toHaveTextContent(status === 401 ? /Your session has ended/ : /Your access to this language space has changed/);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download Word" })).not.toBeInTheDocument();
    if (status === 401) expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("does not send a generation request when renewing the session fails", async () => {
    await loadForm(); selectTopic(); sessionStatus = 401;
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Your session has ended/);
    expect(mutations()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Create my draft" })).not.toBeInTheDocument();
  });

  it("distinguishes full library capacity from an ordinary concurrent-edit conflict", async () => {
    await loadForm(); selectTopic();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === endpoint() && init?.method === "POST"
      ? Promise.resolve(new Response(JSON.stringify({ error: { code: "GRAMMAR_CAPACITY" } }), { status: 409 })) : prior(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/library is full/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/Another request changed/);
    expect(screen.getByRole("combobox", { name: "Suggested topic" })).toHaveValue("Negation");
    expect(mutations()).toHaveLength(1);
  });

  it.each([401, 403])("clears restricted output after a %s download response", async (status) => {
    views.p1.runs = [run()];
    await loadForm(); await openLibraryRun();
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url.includes("?runId=") ? Promise.resolve(response(null, status)) : prior(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Download JSON" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save to the shared library" })).not.toBeInTheDocument();
  });

  it("handles an empty language list without requesting project data", async () => {
    renderScreen([]);
    expect(await screen.findByRole("heading", { name: "No language space is available yet." })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Language to teach" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/projects/"))).toBe(false);
  });

  it("isolates late fetches and draft choices when switching language spaces", async () => {
    let release!: (value: Response) => void;
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === endpoint() && !init?.method
      ? new Promise<Response>((resolve) => { release = resolve; }) : prior(url, init));
    renderScreen();
    fireEvent.change(screen.getByRole("combobox", { name: "Language to teach" }), { target: { value: "p2" } });
    const topics = await screen.findByRole("combobox", { name: "Suggested topic" });
    expect(within(topics).getByRole("option", { name: "Nafsan nouns" })).toBeInTheDocument();
    await act(async () => release(response({ ...views.p1, runs: [run()] })));
    expect(within(topics).queryByRole("option", { name: "Negation" })).not.toBeInTheDocument();
    expect(screen.queryByText(output.title)).not.toBeInTheDocument();
    expect(localStorage.getItem(selectedProjectStorageKey)).toBe("p2");
    fireEvent.change(topics, { target: { value: "Nafsan nouns" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    await screen.findByRole("heading", { name: "Your draft is taking shape" });
    assertMutation({ action: "start", options: { ...options, topic: "Nafsan nouns", sources: { parameters: false, cqs: false, pseudoGloss: true, documents: false, pairs: true } } }, "p2");
  });

  it("does not submit an old language's pending action after switching projects during session renewal", async () => {
    await loadForm(); selectTopic();
    let release!: (value: Response) => void;
    const prior = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => url === "/api/auth/session"
      ? new Promise<Response>((resolve) => { release = resolve; }) : prior(url, init));
    fireEvent.click(screen.getByRole("button", { name: "Create my draft" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Language to teach" }), { target: { value: "p2" } });
    await screen.findByRole("option", { name: "Nafsan nouns" });
    await act(async () => release(response({ session: { csrfToken: freshCsrf } })));
    expect(mutations()).toHaveLength(0);
    expect(screen.getByRole("combobox", { name: "Suggested topic" })).toHaveValue("");
  });

  it("removes the workspace immediately on sign-out", async () => {
    views.p1.runs = [run()];
    await loadForm(); await openLibraryRun();
    fireEvent(window, new Event("dig4el:signed-out"));
    expect(screen.getByRole("alert")).toHaveTextContent(/Your session has ended/);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Language to teach" })).not.toBeInTheDocument();
  });
});
