import { isConceptName } from "../../../../lib/contribute/concept-names";
import { requireAdminMutationRoute, requireAdminReadRoute } from "../../../../server/admin/admin-route";
import { requireSystemAdministrator } from "../../../../server/admin/guards";
import { AuthRequestValidationError, readJsonObject, responseWithAuthenticatedSession, runLocalAuthRoute } from "../../../../server/auth/route-utils";
import { conceptNameStore } from "../../../../server/contribute/concept-name-store";
import { apiError } from "../../../../server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return runLocalAuthRoute(request, "/api/admin/concept-names", async (context) => {
    const authenticated = await requireAdminReadRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    return responseWithAuthenticatedSession({ names: await conceptNameStore(context.runtime).list(), persistent: context.runtime.persistence.persistent }, authenticated);
  });
}

export async function PUT(request: Request): Promise<Response> {
  return runLocalAuthRoute(request, "/api/admin/concept-names", async (context) => {
    const authenticated = await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    const body = await readJsonObject(request, ["concept", "displayName", "version"]);
    if (!isConceptName(body)) throw new AuthRequestValidationError();
    const saved = await conceptNameStore(context.runtime).put({ concept: body.concept.trim(), displayName: body.displayName.trim(), version: body.version }, authenticated.session.user.id);
    return saved ? responseWithAuthenticatedSession({ name: saved }, authenticated) : apiError("CONFLICT", context.requestId);
  });
}
