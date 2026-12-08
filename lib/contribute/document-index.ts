/** Provider-independent progress returned to contributors. Provider IDs stay server-side. */
export type DocumentIndexError = "not_configured" | "authentication" | "rate_limit" | "unsupported_file" | "invalid_file" | "timeout" | "interrupted" | "missing" | "provider";
export type DocumentIndexStatus = {
  status: "queued" | "uploading" | "indexing" | "ready" | "failed" | "unavailable";
  error: DocumentIndexError | null;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
};
export type DocumentIndexView = { configured: boolean; documents: Record<string, DocumentIndexStatus> };
export type DocumentRetrievalIndex = { vectorStoreId: string; files: { sourceId: string; fileId: string; filename: string }[] };
export const documentIndexActive = (status: DocumentIndexStatus["status"]) => status === "queued" || status === "uploading" || status === "indexing";
