// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminVectorStores } from "../../components/admin-vector-stores";
import { LocaleProvider } from "../../components/locale-provider";
import { localeStorageKey } from "../../i18n/messages";
const fetchMock = vi.fn();
const store = { id: "vs_one", name: "Tahitian_documents", status: "completed", createdAt: 1, usageBytes: 0, files: { total: 0, completed: 0, failed: 0, inProgress: 0, cancelled: 0 } };
const response = (data: unknown) => new Response(JSON.stringify({ data }));
beforeEach(() => { localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetchMock.mockReset(); });
describe("vector-store administration interface", () => {
  it.each([
    ["en", "Vector-store management is not connected. Set OPENAI_API_KEY on the server, then restart DIG4EL. OPEN_AI_KEY is supported as a legacy v1 fallback."],
    ["fr", "La gestion des bases vectorielles n’est pas connectée. Définissez OPENAI_API_KEY sur le serveur, puis redémarrez DIG4EL. OPEN_AI_KEY reste pris en charge en repli pour la compatibilité v1."],
  ])("shows %s setup guidance without making an external-list request", async (locale, setup) => {
    localStorage.setItem(localeStorageKey, locale);
    fetchMock.mockResolvedValue(response({ configured: false }));
    render(<LocaleProvider><AdminVectorStores csrfToken="csrf" /></LocaleProvider>);
    expect((await screen.findByRole("status")).textContent).toBe(setup);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/vector-stores?status=1");
  });
  it("requires a reviewed server plan and exact confirmation before deleting", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("?status=1")) return response({ configured: true });
      if (init?.method === "POST") return response({ plan: { id: "plan", confirmation: "DELETE vs_one", stores: [store], expiresAt: "2099-01-01T00:00:00Z" } });
      if (init?.method === "DELETE") return response({ deleted: ["vs_one"], failed: [] });
      return response({ configured: true, stores: [store], snapshot: "snapshot" });
    });
    const onStoresLoaded = vi.fn();
    render(<LocaleProvider><AdminVectorStores csrfToken="csrf" onStoresLoaded={onStoresLoaded} /></LocaleProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Refresh vector stores" }));
    await screen.findByRole("rowheader", { name: "Tahitian_documents" });
    expect(onStoresLoaded).toHaveBeenLastCalledWith([store]);
    fireEvent.click(screen.getByRole("button", { name: "Prepare deletion by ID" }));
    const deleteButton = await screen.findByRole("button", { name: "Delete listed vector stores" });
    expect(deleteButton).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Type the confirmation exactly" }), { target: { value: "DELETE vs_one" } });
    expect(deleteButton).toBeEnabled();
    fireEvent.click(deleteButton);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Vector stores deleted: 1"));
    expect(onStoresLoaded).toHaveBeenLastCalledWith([]);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/vector-stores", expect.objectContaining({ method: "DELETE", headers: { "content-type": "application/json", "x-dig4el-csrf": "csrf" }, body: JSON.stringify({ planId: "plan", confirmation: "DELETE vs_one" }) }));
  });
});
