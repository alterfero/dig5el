// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentIndexBadge, DocumentIndexPanel, DocumentIndexSummary } from "../../components/contribute/document-index-status";
import { useDocumentIndex, type DocumentIndexController } from "../../components/contribute/use-document-index";
import { LocaleProvider } from "../../components/locale-provider";
import { contributeEnglish as c, contributeFrench } from "../../i18n/contribute";
import { localeStorageKey } from "../../i18n/messages";
import type { DocumentIndexStatus } from "../../lib/contribute/document-index";
import { newSource, summarizeSource } from "../../lib/contribute/model";

function status(value: DocumentIndexStatus["status"], error: DocumentIndexStatus["error"] = null): DocumentIndexStatus {
  return { status: value, error, updatedAt: "2026-12-07T12:00:00Z", startedAt: "2026-12-07T11:59:00Z", completedAt: value === "ready" ? "2026-12-07T12:00:00Z" : null };
}
function controller(value?: DocumentIndexStatus): DocumentIndexController {
  return { snapshot: { configured: true, documents: value ? { doc: value } : {} }, loadError: false, starting: [], actionErrors: [], start: vi.fn(async () => undefined), refresh: vi.fn() };
}
function panel(index: DocumentIndexController, options: { saved?: boolean; canEdit?: boolean; french?: boolean } = {}) {
  return render(<LocaleProvider><DocumentIndexPanel id="doc" saved={options.saved ?? true} index={index} canEdit={options.canEdit ?? true} disabled={false} c={options.french ? contributeFrench : c} /></LocaleProvider>);
}
const response = (data: unknown, code = 200) => new Response(JSON.stringify({ data }), { status: code });
beforeEach(() => { localStorage.clear(); localStorage.setItem(localeStorageKey, "en"); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("document vectorization feedback", () => {
  it("distinguishes an unsaved document from a saved document that has never been indexed", () => {
    const index = controller();
    const view = panel(index, { saved: false });
    expect(screen.getByRole("status")).toHaveTextContent(c.indexUnsaved);
    expect(screen.getByText(c.indexUnsavedHelp)).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    view.unmount(); panel(index);
    expect(screen.getByRole("status")).toHaveTextContent(c.indexPending);
    fireEvent.click(screen.getByRole("button", { name: c.indexStart }));
    expect(index.start).toHaveBeenCalledWith("doc");
  });

  it.each([
    ["queued", c.indexQueued, c.indexStepQueued], ["uploading", c.indexUploading, c.indexStepUploading], ["indexing", c.indexIndexing, c.indexStepIndexing],
  ] as const)("shows %s as progress and never claims the file is ready", (state, title, step) => {
    panel(controller(status(state)));
    expect(screen.getByRole("status")).toHaveTextContent(title);
    expect(screen.getByText(step)).toHaveAttribute("aria-current", "step");
    expect(screen.queryByRole("button", { name: c.indexRetry })).not.toBeInTheDocument();
    expect(screen.queryByText(c.indexReady)).not.toBeInTheDocument();
  });

  it("shows completed vectorization with its completion time", () => {
    panel(controller(status("ready")));
    expect(screen.getByRole("status")).toHaveTextContent(c.indexReady);
    expect(screen.getByText(c.indexReadyHelp)).toBeVisible();
    expect(document.querySelector("time")).toHaveAttribute("datetime", "2026-12-07T12:00:00Z");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["rate_limit", c.indexRateLimitHelp], ["invalid_file", c.indexFileHelp], ["unsupported_file", c.indexFileHelp],
    ["timeout", c.indexTimeoutHelp], ["interrupted", c.indexInterruptedHelp], ["missing", c.indexMissingHelp], ["provider", c.indexFailedHelp],
  ] as const)("explains %s failures and offers a retry", (error, message) => {
    const index = controller(status("failed", error));
    panel(index);
    expect(screen.getByRole("status")).toHaveTextContent(c.indexFailed);
    expect(screen.getByText(message)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: c.indexRetry }));
    expect(index.start).toHaveBeenCalledWith("doc");
  });

  it("makes provider configuration failures actionable without offering a futile retry", () => {
    const index = controller(status("unavailable", "not_configured"));
    index.snapshot!.configured = false;
    panel(index);
    expect(screen.getByText(c.indexUnavailableHelp)).toBeVisible();
    expect(screen.queryByRole("button", { name: c.indexRetry })).not.toBeInTheDocument();
  });

  it("does not let readers start vectorization", () => {
    panel(controller(status("failed", "provider")), { canEdit: false });
    expect(screen.getByText(c.indexWriterHelp)).toBeVisible();
    expect(screen.queryByRole("button", { name: c.indexRetry })).not.toBeInTheDocument();
  });

  it("replaces cached readiness with an explicit unknown status when refresh fails", () => {
    const index = controller(status("ready")); index.loadError = true;
    panel(index);
    render(<DocumentIndexBadge id="doc" saved index={index} c={c} />);
    expect(screen.getByRole("status")).toHaveTextContent(c.indexUnknown);
    expect(screen.queryByText(c.indexReady)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: c.indexRefresh }));
    expect(index.refresh).toHaveBeenCalledOnce();
  });

  it("uses French status and recovery instructions", () => {
    localStorage.setItem(localeStorageKey, "fr");
    panel(controller(status("failed", "timeout")), { french: true });
    expect(screen.getByRole("status")).toHaveTextContent("Échec de la vectorisation");
    expect(screen.getByText(contributeFrench.indexTimeoutHelp)).toBeVisible();
    expect(screen.getByRole("button", { name: "Réessayer la vectorisation" })).toBeEnabled();
  });

  it("counts ready, processing, failed, and unsaved files separately", () => {
    const index = controller();
    index.snapshot!.documents = { ready: status("ready"), processing: status("indexing"), failed: status("failed", "provider") };
    const sources = ["ready", "processing", "failed", "unsaved"].map((id) => summarizeSource({ source: { ...newSource("documents", "Tahitian", id), id }, version: id === "unsaved" ? 0 : 1, updatedAt: "2026-12-07" }));
    render(<DocumentIndexSummary sources={sources} index={index} c={c} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 of 4 ready to search · 1 processing · 1 to check · 1 not saved");
  });
});

describe("document vectorization polling", () => {
  it("polls active processing every two seconds, slows after completion, and stops on tab exit", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValueOnce(response({ configured: true, documents: { doc: status("indexing") } }))
      .mockImplementation(async () => response({ configured: true, documents: { doc: status("ready") } }));
    vi.stubGlobal("fetch", fetcher);
    const expired = vi.fn();
    const { result, rerender } = renderHook(({ active }) => useDocumentIndex("project", active, "csrf", expired), { initialProps: { active: true } });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.snapshot?.documents.doc.status).toBe("indexing");
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.snapshot?.documents.doc.status).toBe("ready");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(14_999));
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetcher).toHaveBeenCalledTimes(3);
    rerender({ active: false });
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("refreshes statuses after an explicit retry using a current CSRF token", async () => {
    const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === "/api/auth/session") return response({ session: { csrfToken: "fresh-csrf" } });
      if (options?.method === "POST") return response({ status: status("queued") });
      return response({ configured: true, documents: { doc: status("failed", "provider") } });
    });
    vi.stubGlobal("fetch", fetcher);
    const expired = vi.fn();
    const { result } = renderHook(() => useDocumentIndex("project", true, "old-csrf", expired));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await result.current.start("doc"); });
    const post = fetcher.mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(post[0]).toBe("/api/contribute/projects/project/documents/doc/indexing");
    expect(post[1]?.headers).toMatchObject({ "x-dig4el-csrf": "fresh-csrf" });
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/documents/indexing"))).toHaveLength(2);
    expect(result.current.actionErrors).toEqual([]);
  });

  it("retains the saved status but reports a status-check error and recovers on refresh", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ configured: true, documents: { doc: status("ready") } }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(response({ configured: true, documents: { doc: status("ready") } }));
    vi.stubGlobal("fetch", fetcher);
    const expired = vi.fn();
    const { result } = renderHook(() => useDocumentIndex("project", true, "csrf", expired));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { result.current.refresh(); });
    expect(result.current.loadError).toBe(true);
    await act(async () => { result.current.refresh(); });
    expect(result.current.loadError).toBe(false);
    expect(result.current.snapshot?.documents.doc.status).toBe("ready");
  });

  it("reports failed retry requests without changing the document status", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/auth/session"
      ? response({}, 401) : response({ configured: true, documents: { doc: status("failed", "provider") } })));
    const expired = vi.fn();
    const { result } = renderHook(() => useDocumentIndex("project", true, "csrf", expired));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await result.current.start("doc"); });
    expect(result.current.actionErrors).toEqual(["doc"]);
    expect(result.current.snapshot?.documents.doc.status).toBe("failed");
    expect(expired).toHaveBeenCalledOnce();
  });
});
