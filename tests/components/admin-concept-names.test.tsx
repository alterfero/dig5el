// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminConceptNames } from "../../components/admin-concept-names";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { ConceptName } from "../../lib/contribute/concept-names";

const fetchMock = vi.fn();
const csrfToken = "s".repeat(43);
let names: ConceptName[];
let failSave: boolean;
const result = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
const renderTable = () => render(<LocaleProvider><AdminConceptNames csrfToken={csrfToken} /></LocaleProvider>);
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  names = [{ concept: "Ref_speaker", displayName: "A reference to the speaker.", version: 0 }];
  failSave = false;
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") return result({ names, persistent: true });
    if (failSave) return result({}, 409);
    const entry = JSON.parse(String(init.body));
    const saved = { ...entry, version: entry.version + 1 };
    names = [...names.filter((item) => item.concept !== entry.concept), saved];
    return result({ name: saved });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });

describe("administrator concept-name table", () => {
  it("edits and reloads saved labels and adds mappings without renaming concepts", async () => {
    renderTable();
    const field = await screen.findByRole("textbox", { name: "Display name: Ref_speaker" });
    fireEvent.change(field, { target: { value: "The speaker" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name: Ref_speaker" }));
    await screen.findByText("Saved");
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/concept-names", expect.objectContaining({
      method: "PUT", headers: { "content-type": "application/json", "x-dig4el-csrf": csrfToken },
      body: JSON.stringify({ concept: "Ref_speaker", displayName: "The speaker", version: 0 }),
    }));
    cleanup(); renderTable();
    expect(await screen.findByRole("textbox", { name: "Display name: Ref_speaker" })).toHaveValue("The speaker");
    fireEvent.change(screen.getByRole("textbox", { name: "Concept" }), { target: { value: "ref_SPEAKER" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Display name" }), { target: { value: "Duplicate" } });
    fireEvent.click(screen.getByRole("button", { name: "Add name" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already has a row");
    fireEvent.change(screen.getByRole("textbox", { name: "Concept" }), { target: { value: "new_meaning" } });
    fireEvent.click(screen.getByRole("button", { name: "Add name" }));
    expect(await screen.findByRole("textbox", { name: "Display name: new_meaning" })).toHaveValue("Duplicate");
  });

  it("keeps a rejected edit across search and reload so administrators can resolve a conflict", async () => {
    failSave = true;
    renderTable();
    fireEvent.change(await screen.findByRole("textbox", { name: "Display name: Ref_speaker" }), { target: { value: "My edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save name: Ref_speaker" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed elsewhere");
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.getByText("No matching concepts.")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "speaker" } });
    expect(screen.getByRole("textbox", { name: "Display name: Ref_speaker" })).toHaveValue("My edit");
    names = [{ ...names[0], displayName: "Someone else’s edit", version: 1 }];
    fireEvent.click(screen.getByRole("button", { name: "Reload concept names" }));
    expect(await screen.findByText("Someone else’s edit")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Display name: Ref_speaker" })).toHaveValue("My edit");
    failSave = false;
    fireEvent.click(screen.getByRole("button", { name: "Save name: Ref_speaker" }));
    await waitFor(() => expect(names[0]).toEqual({ concept: "Ref_speaker", displayName: "My edit", version: 2 }));
  });
});
