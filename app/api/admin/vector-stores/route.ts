import { requireAdminMutationRoute, requireAdminReadRoute } from "../../../../server/admin/admin-route";
import { requireSystemAdministrator } from "../../../../server/admin/guards";
import { vectorStoreAdmin, VectorStoreError } from "../../../../server/admin/vector-stores";
import { AuthRequestValidationError, readJsonObject, responseWithAuthenticatedSession, runLocalAuthRoute } from "../../../../server/auth/route-utils";
import { apiError } from "../../../../server/http";
import type { VectorDeleteRequest } from "../../../../lib/admin/vector-stores";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const path = "/api/admin/vector-stores";

async function handle(request: Request, action: "read" | "prepare" | "delete") {
  return runLocalAuthRoute(request, path, async (context) => {
    const authenticated = action === "read" ? await requireAdminReadRoute(context, request) : await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    const service = vectorStoreAdmin(context.runtime);
    try {
      if (action === "read") {
        const query = new URL(request.url).searchParams;
        if (query.get("status") === "1" || !service.configured) return responseWithAuthenticatedSession({ configured: service.configured }, authenticated);
        const id = query.get("files");
        return responseWithAuthenticatedSession(id ? { configured: true, id, files: await service.files(id) } : { configured: true, ...await service.list() }, authenticated);
      }
      if (action === "prepare") {
        const body = await readJsonObject(request, ["scope", "id", "name", "keepId", "snapshot"]);
        if (Object.values(body).some((value) => typeof value !== "string")) throw new AuthRequestValidationError();
        return responseWithAuthenticatedSession({ plan: await service.prepare(body as VectorDeleteRequest, authenticated.session.user.id) }, authenticated);
      }
      const body = await readJsonObject(request, ["planId", "confirmation"]);
      if (typeof body.planId !== "string" || typeof body.confirmation !== "string") throw new AuthRequestValidationError();
      return responseWithAuthenticatedSession(await service.remove(body.planId, body.confirmation, authenticated.session.user.id), authenticated);
    } catch (error) {
      if (error instanceof VectorStoreError) return apiError(error.code, context.requestId);
      throw error;
    }
  });
}
export function GET(request: Request) { return handle(request, "read"); }
export function POST(request: Request) { return handle(request, "prepare"); }
export function DELETE(request: Request) { return handle(request, "delete"); }
