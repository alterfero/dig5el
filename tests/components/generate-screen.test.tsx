// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GenerateScreen } from "../../components/generate/generate-screen";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
import type { InferenceView } from "../../lib/inference/model";

const project = { id: "p1", name: "Tahitian", role: "writer" as const, caretaker: true };
let view: InferenceView;
let other: InferenceView;
const fetchMock = vi.fn();
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
function renderScreen(caretaker = true) { return render(<LocaleProvider><GenerateScreen projects={[{ ...project, caretaker }, { ...project, id: "p2", name: "French" }]} csrfToken="csrf" /></LocaleProvider>); }
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en");
  view = { version: 2, corrections: {}, caretaker: true, upToDate: true, dataCurrent: true, dcqCount: 2, persistent: true,
    run: { id: "run", status: "review", inputFingerprint: "hash", corrections: {}, seed: 1, requestedBy: "caretaker", startedAt: "2026-10-01T10:00:00Z", heartbeatAt: "2026-10-01T10:00:00Z", completedAt: "2026-10-01T10:01:00Z", acceptedAt: null, acceptedBy: null, acceptedResult: null,
      inputs: { engineVersion: "v1", sources: [], settingsVersion: 0 }, progress: [{ stage: "complete" }], error: null,
      result: { parameters: [{ id: "wals:82", name: "Order of Subject and Verb", origin: "Observed", knownFrom: null, winner: "390", confidence: 95, entropy: .05, locked: true,
        values: [{ id: "390", name: "SV", probability: .99 }, { id: "391", name: "VS", probability: .01 }], history: [{ "390": .99, "391": .01 }] }], observations: [], sentences: [], discovery: { observed: 1, knownWals: 0, knownGrambank: 0, corrected: 0, strongValues: 1, candidates: 1, parameters: 1 } },
    },
  };
  other = { ...structuredClone(view), run: null, upToDate: false, dataCurrent: false };
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/session") return response({ session: { csrfToken: "fresh-csrf", user: { email: "caretaker@test", systemAdministrator: false } } });
    if (url.includes("/p2/")) return response(other);
    if (init?.method === "POST") {
      const action = JSON.parse(String(init.body));
      view.version++;
      if (action.action === "correct") { view.corrections = { ...view.corrections, ...action.corrections }; view.upToDate = false; }
      if (action.action === "start") { view.run!.status = "running"; view.run!.result = null; view.run!.progress = [{ stage: "observations" }]; }
      if (action.action === "accept") { view.run!.status = "accepted"; view.run!.acceptedAt = new Date().toISOString(); view.run!.acceptedBy = "caretaker"; }
    }
    return response(view);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });

describe("Generate review flow", () => {
  it("separates computation freshness from explicit caretaker acceptance", async () => {
    renderScreen();
    expect(await screen.findByText("Bayesian processing is up to date")).toBeVisible();
    expect(screen.getByText("Caretaker review required")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept results" }));
    expect(await screen.findByText("Results accepted by a caretaker")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/inference"), expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "x-dig4el-csrf": "fresh-csrf" }) }));
  });
  it("saves a correction and offers recomputation with real progress", async () => {
    renderScreen();
    fireEvent.change(await screen.findByRole("combobox", { name: "Value: Order of Subject and Verb" }), { target: { value: "391" } });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Value: Order of Subject and Verb" })).toHaveValue("391"));
    expect(screen.getByText("Bayesian processing is out of date")).toBeVisible();
    expect(screen.getByText(/Corrections are saved as known values/)).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: "Recompute?" })[0]);
    expect(await screen.findByText("Computing inferences…")).toBeVisible();
    expect(screen.getAllByText("Making observations…").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Accept results" })).not.toBeInTheDocument();
  });
  it("renders read-only results for readers/writers without caretaker capability", async () => {
    view.caretaker = false;
    renderScreen(false);
    expect(await screen.findByRole("cell", { name: "SV" })).toBeVisible();
    expect(screen.getByText(/Only a language caretaker/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Accept results" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Value: Order of Subject and Verb" })).not.toBeInTheDocument();
  });
  it("blocks stale-data acceptance and switches language without carrying results across", async () => {
    view.dataCurrent = false; view.upToDate = false;
    renderScreen();
    expect(await screen.findByRole("button", { name: "Accept results" })).toBeDisabled();
    expect(screen.getByText(/DCQs or word separators have changed/)).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), { target: { value: "p2" } });
    expect(await screen.findByText("Not computed yet")).toBeVisible();
    expect(screen.queryByText("Order of Subject and Verb")).not.toBeInTheDocument();
  });
  it("makes low-confidence parameters available for correction without silently approving them", async () => {
    view.run!.result!.parameters[0].confidence = 65;
    renderScreen();
    expect(await screen.findByText(/No parameters have confidence above 80/)).toBeVisible();
    fireEvent.click(screen.getByRole("checkbox", { name: /Show all parameters/ }));
    expect(screen.getByRole("combobox", { name: "Value: Order of Subject and Verb" })).toBeEnabled();
    expect(screen.getByText("65%")).toBeVisible();
  });
});
