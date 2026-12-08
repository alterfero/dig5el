// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AdminAccessScreen } from "../../components/admin-access-screen";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
const fetchMock = vi.fn();
const response = (data: unknown) => new Response(JSON.stringify({ data }));
let resolveRefresh: (() => void) | undefined;
let pauseRefresh = false;
beforeEach(() => {
  localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); pauseRefresh = false; resolveRefresh = undefined;
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/auth/session") {
      if (pauseRefresh) await new Promise<void>((resolve) => { resolveRefresh = resolve; });
      return response({ session: { csrfToken: "s".repeat(43) } });
    }
    if (url === "/api/admin/projects") return response({ projects: [], systemAdministrator: true });
    if (url === "/api/admin/users") return response({ projects: [], users: [] });
    if (url === "/api/admin/grammar-seeds") return response({ seeds: { Negation: { guidance: "Original guidance" } }, version: 0 });
    if (url === "/api/admin/concept-names") return response({ names: [], persistent: true });
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });
it("loads admin tools on demand and retains grammar drafts across navigation and an in-flight page refresh", async () => {
  render(<LocaleProvider><AdminAccessScreen /></LocaleProvider>);
  await screen.findByRole("heading", { name: "Administration" });
  expect(fetchMock.mock.calls.some(([url]) => url === "/api/admin/grammar-seeds")).toBe(false);
  expect(fetchMock.mock.calls.some(([url]) => url.startsWith("/api/admin/vector-stores"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Grammar seeds" }));
  const guidance = await screen.findByRole("textbox", { name: "Seed guidance" });
  fireEvent.change(guidance, { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "People and access" }));
  expect(guidance).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Grammar seeds" }));
  expect(screen.getByRole("textbox", { name: "Seed guidance" })).toBe(guidance);
  expect(guidance).toHaveValue("Keep this draft");
  pauseRefresh = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh access" }));
  await waitFor(() => expect(resolveRefresh).toBeDefined());
  expect(screen.getByRole("textbox", { name: "Seed guidance" })).toBe(guidance);
  expect(guidance).toHaveValue("Keep this draft");
  resolveRefresh!();
  await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/projects")).toHaveLength(2));
  expect(screen.getByRole("textbox", { name: "Seed guidance" })).toHaveValue("Keep this draft");
  expect(fetchMock.mock.calls.filter(([url]) => url === "/api/admin/grammar-seeds")).toHaveLength(1);
});
