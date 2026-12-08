import { isSource, maximumSourceBytes, uuidPattern } from "../../lib/contribute/validation";
import { apiError } from "../http";
import { AuthRequestValidationError, requireAuthenticatedCsrf, requireAuthenticatedRoute, requireSameOrigin, responseWithAuthenticatedSession, runLocalAuthRoute, type AuthenticatedRouteContext } from "../auth/route-utils";
import { AuthorizationError } from "../auth/guards";
import { contributionStore } from "./store";
import type { Source } from "../../lib/contribute/model";
import { isWordSegmentation, sameSegmentation } from "../../lib/contribute/segmentation";
import { conceptNameLookup } from "../../lib/contribute/concept-names";
import { conceptNameStore } from "./concept-name-store";
import { indexService } from "./document-index";

export async function authorizeContribution(context: AuthenticatedRouteContext, projectId: string, write: boolean) {
  if (!uuidPattern.test(projectId)) throw new AuthRequestValidationError();
  const store = context.runtime.persistence.store;
  const membership = await store.findProjectMembership(projectId, context.session.user.id);
  const admin = await store.isSystemAdministrator(context.session.user.id);
  if (write ? !membership || membership.role === "reader" : !membership && !admin) throw new AuthorizationError();
  return membership;
}

async function readJson(request: Request, maximumBytes: number): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) throw new AuthRequestValidationError();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximumBytes) { await reader.cancel(); throw new AuthRequestValidationError(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new AuthRequestValidationError(); }
}

async function readBody(request: Request): Promise<{ source: Source; version: number }> {
  const body = await readJson(request, maximumSourceBytes);
  if (!body || typeof body !== "object" || !("source" in body) || !("version" in body) || !isSource(body.source) || typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 0) throw new AuthRequestValidationError();
  return { source: body.source, version: body.version };
}

export function sourceRoute(request: Request, projectId: string, sourceId?: string, schedule?: (work: () => Promise<void>) => void): Promise<Response> {
  return runLocalAuthRoute(request, "/api/contribute/projects/:projectId/sources", async (context) => {
    const deleting = request.method === "DELETE";
    const write = request.method === "PUT" || deleting;
    if (write) requireSameOrigin(context, request);
    const authenticated = await requireAuthenticatedRoute(context, request);
    if (write) requireAuthenticatedCsrf(authenticated, request);
    const membership = await authorizeContribution(authenticated, projectId, write);
    if (deleting && !membership?.caretaker) throw new AuthorizationError();
    if (sourceId && !uuidPattern.test(sourceId)) throw new AuthRequestValidationError();
    const store = contributionStore(context.runtime);
    if (deleting) {
      if (!sourceId) throw new AuthRequestValidationError();
      const body = await readJson(request, 1024);
      if (!body || typeof body !== "object" || !("version" in body) || typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 1) throw new AuthRequestValidationError();
      const deleted = await store.remove(projectId, sourceId, body.version, authenticated.session.user.id);
      if (deleted && schedule) schedule(() => indexService(context.runtime).remove(projectId, sourceId!).catch(() => undefined));
      return deleted ? responseWithAuthenticatedSession({ deleted: true }, authenticated) : apiError("CONFLICT", context.requestId);
    }
    if (!sourceId) return responseWithAuthenticatedSession({ sources: await store.list(projectId), settings: await store.settings(projectId), conceptNames: conceptNameLookup(await conceptNameStore(context.runtime).list()), persistent: context.runtime.persistence.persistent }, authenticated);
    const previous = await store.get(projectId, sourceId);
    if (!write) return previous ? responseWithAuthenticatedSession(previous, authenticated) : apiError("NOT_FOUND", context.requestId);
    const { source, version } = await readBody(request);
    if (source.id !== sourceId) throw new AuthRequestValidationError();
    if (source.targetLanguage !== (await context.runtime.persistence.store.findLanguageProject(projectId))?.name) throw new AuthRequestValidationError();
    if (previous && (previous.source.kind !== source.kind || previous.source.originKind !== source.originKind)) throw new AuthRequestValidationError();
    if (!sameSegmentation(source.wordSegmentation, (await store.settings(projectId)).segmentation)) return apiError("CONFLICT", context.requestId);
    const oldRows = new Map(previous?.source.rows.map((row) => [row.id, row]) ?? []);
    if (source.rows.some((row) => row.checked && !oldRows.get(row.id)?.checked) && !membership?.caretaker) throw new AuthorizationError();
    // Imported originals stay immutable; edits apply only to DIG4EL's working copy.
    if (previous) { source.original = previous.source.original; source.attachment = previous.source.attachment; }
    for (const row of source.rows) {
      const old = oldRows.get(row.id);
      if (old) {
        row.original = old.original;
        // Glosses are imported evidence. Corrections belong in PLAID and a new export.
        row.glosses = old.glosses;
        if (old.checked && JSON.stringify({ ...old, checked: false }) !== JSON.stringify({ ...row, checked: false })) row.checked = false;
      }
    }
    // A lost response may be retried safely without creating a second source/revision.
    const saved = previous && JSON.stringify(previous.source) === JSON.stringify(source)
      ? previous : await store.put(projectId, source, version, authenticated.session.user.id);
    if (saved && source.kind === "documents") {
      // Saving originals is independent of provider availability. A failed
      // indexing request is visible/retryable without asking for another upload.
      try {
        const service = indexService(context.runtime);
        const status = await service.queue(projectId, saved);
        if (status.status === "queued" && schedule) schedule(() => service.run(projectId, sourceId).catch(() => undefined));
      } catch { /* The indexing endpoint can retry from the saved original. */ }
    }
    return saved ? responseWithAuthenticatedSession(saved, authenticated, saved !== previous && version === 0 ? 201 : 200) : apiError("CONFLICT", context.requestId);
  });
}

export function languageSettingsRoute(request: Request, projectId: string): Promise<Response> {
  return runLocalAuthRoute(request, "/api/contribute/projects/:projectId/settings", async (context) => {
    const write = request.method === "PUT";
    if (write) requireSameOrigin(context, request);
    const authenticated = await requireAuthenticatedRoute(context, request);
    if (write) requireAuthenticatedCsrf(authenticated, request);
    await authorizeContribution(authenticated, projectId, write);
    const store = contributionStore(context.runtime);
    if (!write) return responseWithAuthenticatedSession(await store.settings(projectId), authenticated);
    const body = await readJson(request, 8192);
    if (!body || typeof body !== "object" || !("segmentation" in body) || !isWordSegmentation(body.segmentation) || !("version" in body) || typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 0) throw new AuthRequestValidationError();
    const settings = await store.putSettings(projectId, body.segmentation, body.version, authenticated.session.user.id);
    return settings ? responseWithAuthenticatedSession({ settings, sources: await store.list(projectId) }, authenticated) : apiError("CONFLICT", context.requestId);
  });
}
