// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminGrammarSeeds } from "../../components/admin-grammar-seeds";
import { LocaleProvider, useLocale } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { SeedSnapshot } from "../../server/admin/grammar-seeds";

const fetchMock = vi.fn();
let data: SeedSnapshot;
let rejectChanges = false;
function response(payload: unknown, status = 200) { return new Response(JSON.stringify({ data: payload }), { status }); }
function LanguageControl() { const { setLocale } = useLocale(); return <button onClick={() => setLocale("fr")}>French</button>; }
function renderEditor() { return render(<LocaleProvider><LanguageControl /><AdminGrammarSeeds csrfToken="csrf" /></LocaleProvider>); }
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); rejectChanges = false;
  data = { seeds: { Negation: { guidance: "Explain negation." }, Questions: { guidance: "Explain questions." } }, version: 0 };
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return response(data);
    if (rejectChanges) return response({}, 409);
    const body = JSON.parse(String(init.body));
    if (body.version !== data.version) return response({}, 409);
    if (body.action === "rename") {
      if (Object.hasOwn(data.seeds, body.nextTopic)) return response({}, 409);
      data.seeds[body.nextTopic] = data.seeds[body.topic]; delete data.seeds[body.topic];
    } else if (body.action === "delete") {
      if (body.confirmation !== `delete ${body.topic}`) return response({}, 400);
      delete data.seeds[body.topic];
    } else {
      if (Object.hasOwn(data.seeds, body.topic) && !body.overwrite) return response({}, 409);
      data.seeds[body.topic] = { guidance: body.guidance };
    }
    data.version++; return response(data);
  });
  vi.stubGlobal("fetch", fetchMock); vi.stubGlobal("confirm", vi.fn(() => true));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });

describe("grammar seed editor", () => {
  it("saves edited guidance, renames its topic and requires the exact deletion phrase", async () => {
    renderEditor();
    const guidance = await screen.findByRole("textbox", { name: "Seed guidance" });
    fireEvent.change(guidance, { target: { value: "Describe every negation pattern." } });
    fireEvent.click(screen.getByRole("button", { name: "Save edited seed" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save edited seed" })).toBeDisabled());
    expect(data.seeds.Negation.guidance).toBe("Describe every negation pattern.");
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/grammar-seeds", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": "csrf" }, body: JSON.stringify({ action: "save", topic: "Negation", guidance: "Describe every negation pattern.", overwrite: true, version: 0 }) }));
    fireEvent.change(screen.getByRole("textbox", { name: "New topic name" }), { target: { value: "Polarity" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename seed" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Select a topic to edit" })).toHaveValue("Polarity"));
    expect(screen.getByRole("textbox", { name: "Seed guidance" })).toHaveValue("Describe every negation pattern.");
    const deletion = screen.getByRole("button", { name: "Delete seed" });
    expect(deletion).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: /Type this phrase to confirm/ }), { target: { value: "delete Polarity" } });
    fireEvent.click(deletion);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Select a topic to edit" })).toHaveValue("Questions"));
    expect(data.seeds.Polarity).toBeUndefined();
  });

  it("preserves creation fields on duplicate conflict and permits explicit overwrite", async () => {
    renderEditor(); await screen.findByRole("textbox", { name: "Seed guidance" });
    fireEvent.change(screen.getByRole("textbox", { name: "New topic" }), { target: { value: "Negation" } });
    fireEvent.change(screen.getByRole("textbox", { name: "New seed guidance" }), { target: { value: "Replacement guidance." } });
    fireEvent.click(screen.getByRole("button", { name: "Create topic" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed or that topic already exists");
    expect(screen.getByRole("textbox", { name: "New seed guidance" })).toHaveValue("Replacement guidance.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Overwrite if the topic already exists" }));
    fireEvent.click(screen.getByRole("button", { name: "Create topic" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Seed guidance" })).toHaveValue("Replacement guidance."));
    expect(screen.getByRole("textbox", { name: "New topic" })).toHaveValue("");
  });

  it("preserves unsaved guidance through conflicts, cancelled reloads and locale changes", async () => {
    renderEditor();
    fireEvent.change(await screen.findByRole("textbox", { name: "Seed guidance" }), { target: { value: "Unsaved draft" } });
    rejectChanges = true;
    fireEvent.click(screen.getByRole("button", { name: "Save edited seed" }));
    await screen.findByRole("alert");
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Reload saved seeds" }));
    expect(screen.getByRole("textbox", { name: "Seed guidance" })).toHaveValue("Unsaved draft");
    const getsBefore = fetchMock.mock.calls.filter(([, init]) => init?.method !== "POST").length;
    fireEvent.click(screen.getByRole("button", { name: "French" }));
    expect(await screen.findByRole("textbox", { name: "Consignes du sujet" })).toHaveValue("Unsaved draft");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== "POST")).toHaveLength(getsBefore);
  });
});
