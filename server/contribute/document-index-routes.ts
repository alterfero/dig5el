import { uuidPattern } from "../../lib/contribute/validation";
import { AuthRequestValidationError, requireAuthenticatedCsrf, requireAuthenticatedRoute, requireSameOrigin, responseWithAuthenticatedSession, runLocalAuthRoute } from "../auth/route-utils";
import { apiError } from "../http";
import { indexService } from "./document-index";
import { authorizeContribution } from "./routes";
import { contributionStore } from "./store";

export function documentIndexRoute(request: Request, projectId: string, sourceId?: string, schedule?: (work: () => Promise<void>) => void): Promise<Response> {
  return runLocalAuthRoute(request, "/api/contribute/projects/:projectId/documents/indexing", async (context) => {
    const write = request.method === "POST";
    if (request.method !== "GET" && !write) return apiError("METHOD_NOT_ALLOWED", context.requestId);
    if (write) requireSameOrigin(context, request);
    const authenticated = await requireAuthenticatedRoute(context, request);
    if (write) requireAuthenticatedCsrf(authenticated, request);
    await authorizeContribution(authenticated, projectId, write);
    if (sourceId && !uuidPattern.test(sourceId)) throw new AuthRequestValidationError();
    const service = indexService(context.runtime);
    if (!write) {
      if (sourceId) throw new AuthRequestValidationError();
      const sources = await contributionStore(context.runtime).list(projectId);
      const view = await service.list(projectId, sources.filter((source) => source.kind === "documents").map((source) => source.id));
      if (schedule) schedule(() => service.sweep(projectId).catch(() => undefined));
      return responseWithAuthenticatedSession(view, authenticated);
    }
    if (!sourceId) throw new AuthRequestValidationError();
    const saved = await contributionStore(context.runtime).get(projectId, sourceId);
    if (!saved || saved.source.kind !== "documents") return apiError("NOT_FOUND", context.requestId);
    const status = await service.queue(projectId, saved, { retry: true });
    if (status.status === "queued" && schedule) schedule(() => service.run(projectId, sourceId).catch(() => undefined));
    return responseWithAuthenticatedSession({ status }, authenticated, status.status === "queued" ? 202 : 200);
  });
}
