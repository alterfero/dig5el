// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLanguageMaintenance } from "../../components/admin-language-maintenance";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { MaintenanceProject } from "../../lib/admin-maintenance";

const project: MaintenanceProject = { id: "00000000-0000-4000-8000-000000000001", name: "Tahitian", pairs: 0, pairSources: 0, questionnaires: 0, documents: 0, outputs: 0, grammarRuns: 0, grammarRunning: false, corrections: 0, running: false, empty: true, snapshot: "a".repeat(64) };
const fetchMock = vi.fn();
let status = 200;
beforeEach(() => {
  status = 200; localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  fetchMock.mockImplementation(async (_url, options) => new Response(JSON.stringify({ data: { projects: [project], persistent: true } }), { status: options?.method === "POST" ? status : 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });
describe("language maintenance confirmation", () => {
  it("counts grammar history separately and keeps inference reset unavailable without inference", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: { projects: [{ ...project, grammarRuns: 2, grammarRunning: true, empty: false }], persistent: true } })));
    render(<LocaleProvider><AdminLanguageMaintenance csrfToken="csrf" /></LocaleProvider>);
    await screen.findByRole("option", { name: "Tahitian" });
    expect(screen.getByText("Grammar generation history").nextElementSibling).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "Reset outputs" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Grammar generation is running");
    fireEvent.click(screen.getByRole("button", { name: "Scan for languages with no data" }));
    expect(await screen.findByText("No empty language spaces were found.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete scanned empty spaces" })).not.toBeInTheDocument();
  });

  it("shows only explicitly loaded matching vector-store counts without making external calls", async () => {
    const { rerender } = render(<LocaleProvider><AdminLanguageMaintenance csrfToken="csrf" /></LocaleProvider>);
    await screen.findByRole("option", { name: "Tahitian" });
    expect(screen.getByText("Not loaded")).toBeInTheDocument();
    rerender(<LocaleProvider><AdminLanguageMaintenance csrfToken="csrf" vectorStores={[{ name: "Tahitian_documents" }, { name: "Other_documents" }, { name: "Tahitian_documents" }]} /></LocaleProvider>);
    expect(screen.getByText("Cached vector stores").nextElementSibling).toHaveTextContent("2");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("requires the exact phrase and submits the displayed snapshot and CSRF proof", async () => {
    const changed = vi.fn();
    render(<LocaleProvider><AdminLanguageMaintenance csrfToken="csrf" onProjectsChanged={changed} /></LocaleProvider>);
    await screen.findByRole("option", { name: "Tahitian" });
    fireEvent.click(screen.getByRole("button", { name: "Delete language space" }));
    const confirm = screen.getByRole("button", { name: "Confirm action" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "DELETE Tahitian" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/maintenance", expect.objectContaining({ method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": "csrf" }, body: JSON.stringify({ action: "deleteProject", targets: [{ id: project.id, snapshot: project.snapshot }], confirmation: "DELETE Tahitian" }) }));
  });
  it("refreshes the empty scan and retains confirmation when the server reports a concurrent change", async () => {
    status = 409;
    render(<LocaleProvider><AdminLanguageMaintenance csrfToken="csrf" /></LocaleProvider>);
    await screen.findByRole("option", { name: "Tahitian" });
    fireEvent.click(screen.getByRole("button", { name: "Scan for languages with no data" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete scanned empty spaces" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "DELETE 1 EMPTY LANGUAGES" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("changed since it was shown");
    expect(screen.getByRole("textbox")).toHaveValue("DELETE 1 EMPTY LANGUAGES");
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method !== "POST")).toHaveLength(2);
  });
});
