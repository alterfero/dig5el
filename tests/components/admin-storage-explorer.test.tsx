// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminStorageExplorer } from "../../components/admin-storage-explorer";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";

const fetchMock = vi.fn(); const csrf = "test-csrf";
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
    if (init?.method === "PUT") return response({}, 409);
    const url = new URL(input, "http://localhost");
    if (url.searchParams.get("action") === "content") return response({ content: '{"original":true}', version: 3 });
    if (url.searchParams.get("path") === "files") return response({ path: "files", directories: [], persistent: true, files: [{ path: "files/settings.json", name: "settings.json", size: 17, version: 3, updatedAt: null, writable: true }] });
    return response({ path: "", directories: [{ path: "files", name: "files" }], files: [], persistent: true });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); fetchMock.mockReset(); });

it("validates edits, preserves rejected drafts through filtering and confirms navigation", async () => {
  render(<LocaleProvider><AdminStorageExplorer csrfToken={csrf} /></LocaleProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "files" }));
  const summary = await screen.findByText("settings.json · 17 B"); fireEvent.click(summary); summary.closest("details")?.setAttribute("open", "");
  fireEvent.click(screen.getByRole("button", { name: "Open JSON" }));
  const editor = await screen.findByRole("textbox", { name: "JSON content: settings.json" });
  fireEvent.change(editor, { target: { value: "invalid" } }); fireEvent.click(screen.getByRole("button", { name: "Save JSON" }));
  expect(screen.getByText("Invalid JSON. Check double quotes, commas and matching brackets, then validate again. No save request was sent.")).toBeInTheDocument();
  expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "PUT")).toHaveLength(0);
  fireEvent.change(editor, { target: { value: '{"edited":true}' } }); fireEvent.click(screen.getByRole("button", { name: "Save JSON" }));
  await screen.findByText(/file or folder changed elsewhere/);
  expect(fetchMock).toHaveBeenCalledWith("/api/admin/storage", expect.objectContaining({ method: "PUT", headers: expect.objectContaining({ "x-dig4el-csrf": csrf }), body: expect.stringContaining('"version":3') }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } }); fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  expect(screen.getByRole("textbox", { name: "JSON content: settings.json" })).toHaveValue('{"edited":true}');
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: "Go to root" }));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith("Discard unsaved JSON changes?"));
  expect(screen.getByRole("textbox", { name: "JSON content: settings.json" })).toHaveValue('{"edited":true}');
});

it("requires an exact phrase before enabling file and folder deletion", async () => {
  render(<LocaleProvider><AdminStorageExplorer csrfToken={csrf} /></LocaleProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "files" }));
  const summary = await screen.findByText("settings.json · 17 B"); summary.closest("details")?.setAttribute("open", "");
  const single = screen.getByRole("button", { name: "Delete file" }); expect(single).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Type this phrase to confirm: DELETE settings.json" }), { target: { value: "DELETE settings.json" } }); expect(single).toBeEnabled();
  const bulk = screen.getByRole("button", { name: "Delete all direct files" }); expect(bulk).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Type this phrase to confirm: DELETE FILES IN files" }), { target: { value: "DELETE FILES IN files" } }); expect(bulk).toBeEnabled();
});
