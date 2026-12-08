"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { documentIndexActive, type DocumentIndexStatus, type DocumentIndexView } from "../../lib/contribute/document-index";

class IndexRequestError extends Error { constructor(readonly status: number) { super(String(status)); } }

async function read<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
  if (!response.ok) throw new IndexRequestError(response.status);
  const body = await response.json();
  if (!body.data) throw new IndexRequestError(500);
  return body.data as T;
}

export function useDocumentIndex(projectId: string, active: boolean, csrfToken: string, onExpired: () => void) {
  const [snapshot, setSnapshot] = useState<DocumentIndexView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [starting, setStarting] = useState<string[]>([]);
  const [actionErrors, setActionErrors] = useState<string[]>([]);
  const pending = useRef(new Set<string>());
  const endpoint = `/api/contribute/projects/${encodeURIComponent(projectId)}/documents`;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      let delay = 15_000;
      try {
        const data = await read<DocumentIndexView>(`${endpoint}/indexing`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (typeof data.configured !== "boolean" || !data.documents || typeof data.documents !== "object" || Array.isArray(data.documents)) throw new IndexRequestError(500);
        setSnapshot(data); setLoadError(false);
        setActionErrors((current) => current.filter((id) => !data.documents[id] || (data.documents[id].status !== "ready" && !documentIndexActive(data.documents[id].status))));
        if (Object.values(data.documents).some((item) => documentIndexActive(item.status))) delay = 2000;
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoadError(true);
        if (error instanceof IndexRequestError && error.status === 401) { onExpired(); return; }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => { void poll(); }, delay);
    }
    void poll();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
  }, [active, endpoint, onExpired, revision]);

  async function start(sourceId: string) {
    if (pending.current.has(sourceId)) return;
    pending.current.add(sourceId); setStarting([...pending.current]);
    setActionErrors((current) => current.filter((id) => id !== sourceId));
    try {
      const session = await read<{ session: { csrfToken: string } }>("/api/auth/session");
      const data = await read<{ status: DocumentIndexStatus }>(`${endpoint}/${encodeURIComponent(sourceId)}/indexing`, {
        method: "POST", headers: { "content-type": "application/json", "x-dig4el-csrf": session.session.csrfToken || csrfToken }, body: "{}",
      });
      setSnapshot((current) => current ? { ...current, documents: { ...current.documents, [sourceId]: data.status } } : current);
      window.dispatchEvent(new Event("dig4el:session-restored"));
      refresh();
    } catch (error) {
      setActionErrors((current) => [...current.filter((id) => id !== sourceId), sourceId]);
      if (error instanceof IndexRequestError && error.status === 401) onExpired();
    } finally {
      pending.current.delete(sourceId); setStarting([...pending.current]);
    }
  }

  return { snapshot, loadError, starting, actionErrors, refresh, start };
}

export type DocumentIndexController = ReturnType<typeof useDocumentIndex>;
