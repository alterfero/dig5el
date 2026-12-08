// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminAccessScreen } from "../../components/admin-access-screen";
import { ContributeScreen } from "../../components/contribute/contribute-screen";
import { GenerateScreen } from "../../components/generate/generate-screen";
import { LocaleProvider } from "../../components/locale-provider";
import { selectedProjectStorageKey } from "../../components/use-selected-project";
import { localeStorageKey } from "../../i18n/messages";
import type { ContributionProject } from "../../lib/contribute/model";
import type { InferenceView } from "../../lib/inference/model";

const projects: ContributionProject[] = [
  { id: "tahitian", name: "Tahitian", role: "reader", caretaker: false },
  { id: "nafsan", name: "Nafsan", role: "reader", caretaker: false },
];
const csrfToken = "s".repeat(43);
const fetchMock = vi.fn();
const response = (data: unknown) => new Response(JSON.stringify({ data }));
const inference: InferenceView = {
  version: 0, corrections: {}, caretaker: false, upToDate: false,
  dataCurrent: false, dcqCount: 0, persistent: true, run: null,
};

function page(name: "contribute" | "generate" | "admin", available = projects) {
  return <LocaleProvider>{name === "contribute"
    ? <ContributeScreen projects={available} csrfToken={csrfToken} templates={[]} />
    : name === "generate"
      ? <GenerateScreen projects={available} csrfToken={csrfToken} />
      : <AdminAccessScreen />}</LocaleProvider>;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(localeStorageKey, "en");
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/auth/session") return response({ session: { csrfToken, user: { systemAdministrator: false } } });
    if (url === "/api/admin/projects") return response({ projects: projects.map((project) => ({ ...project, canManageAccess: false })), systemAdministrator: false });
    if (url.endsWith("/sources")) return response({ sources: [], persistent: true });
    if (url.endsWith("/inference")) return response(inference);
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("language space persistence", () => {
  it("shares choices in both directions across Contribute, inference, and access pages", async () => {
    const view = render(page("contribute"));
    fireEvent.change(screen.getByRole("combobox", { name: "Language space" }), { target: { value: projects[1].id } });
    expect(localStorage.getItem(selectedProjectStorageKey)).toBe(projects[1].id);

    view.rerender(page("generate"));
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveValue(projects[1].id);
    await screen.findByText("Not computed yet");
    expect(fetchMock).toHaveBeenCalledWith(`/api/generate/projects/${projects[1].id}/inference`, expect.anything());
    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: projects[0].id } });

    view.rerender(page("admin"));
    expect(await screen.findByRole("combobox", { name: "Language space" })).toHaveValue(projects[0].id);
    fireEvent.change(screen.getByRole("combobox", { name: "Language space" }), { target: { value: projects[1].id } });

    view.rerender(page("contribute"));
    expect(screen.getByRole("combobox", { name: "Language space" })).toHaveValue(projects[1].id);
    expect(screen.getByRole("tab", { name: /Questionnaires/ })).toHaveAttribute("id", `tab-${projects[1].id}-questionnaires`);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/contribute/projects/${encodeURIComponent(projects[1].id)}/sources`, expect.anything()));
  });

  it.each(["contribute", "generate"] as const)("restores a saved choice on a fresh %s mount", async (name) => {
    // Seed storage without an in-memory selection, as on a full reload.
    localStorage.setItem(selectedProjectStorageKey, projects[1].id);
    render(page(name, [...projects].reverse()));
    expect(screen.getByRole("combobox", { name: /^Language/ })).toHaveValue(projects[1].id);
    cleanup();
    render(page(name));
    expect(screen.getByRole("combobox", { name: /^Language/ })).toHaveValue(projects[1].id);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });

  it("falls back to an accessible space and handles an empty list without losing the preference", async () => {
    localStorage.setItem(selectedProjectStorageKey, projects[1].id);
    const view = render(page("contribute", []));
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(localStorage.getItem(selectedProjectStorageKey)).toBe(projects[1].id);

    view.rerender(page("contribute"));
    expect(screen.getByRole("combobox", { name: "Language space" })).toHaveValue(projects[1].id);
    view.rerender(page("contribute", [projects[0]]));
    expect(screen.getByRole("combobox", { name: "Language space" })).toHaveValue(projects[0].id);
    expect(document.getElementById(`tab-${projects[1].id}-questionnaires`)).not.toBeInTheDocument();

    cleanup();
    fetchMock.mockClear();
    render(page("generate", [projects[0]]));
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveValue(projects[0].id);
    await screen.findByText("Not computed yet");
    expect(fetchMock.mock.calls.some(([url]) => url.includes(projects[1].id))).toBe(false);
  });

  it("keeps the choice across page changes when saving preferences is blocked", async () => {
    localStorage.setItem(selectedProjectStorageKey, projects[0].id);
    const save = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Storage blocked", "SecurityError"); });
    const view = render(page("contribute"));
    fireEvent.change(screen.getByRole("combobox", { name: "Language space" }), { target: { value: projects[1].id } });
    view.rerender(page("generate"));
    try {
      expect(screen.getByRole("combobox", { name: "Language" })).toHaveValue(projects[1].id);
      await screen.findByText("Not computed yet");
    } finally {
      save.mockRestore();
      fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: projects[0].id } });
    }
  });
});
