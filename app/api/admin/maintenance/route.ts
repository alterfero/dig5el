import { requireAdminMutationRoute, requireAdminReadRoute } from "../../../../server/admin/admin-route";
import { requireSystemAdministrator } from "../../../../server/admin/guards";
import { MaintenanceConflictError, maintenanceStore } from "../../../../server/admin/maintenance-store";
import { AuthRequestValidationError, readJsonObject, responseWithAuthenticatedSession, runLocalAuthRoute } from "../../../../server/auth/route-utils";
import { apiError } from "../../../../server/http";
import type { MaintenanceRequest, MaintenanceTarget } from "../../../../lib/admin-maintenance";
import { indexService } from "../../../../server/contribute/document-index";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  return runLocalAuthRoute(request, "/api/admin/maintenance", async (context) => {
    const authenticated = await requireAdminReadRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    after(() => indexService(context.runtime).sweepDeletedProjects().catch(() => undefined));
    return responseWithAuthenticatedSession({ projects: await maintenanceStore(context.runtime).list(authenticated.session.user.id), persistent: context.runtime.persistence.persistent }, authenticated);
  });
}

export async function POST(request: Request): Promise<Response> {
  return runLocalAuthRoute(request, "/api/admin/maintenance", async (context) => {
    const authenticated = await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    const body = await readJsonObject(request, ["action", "targets", "confirmation"], [], 64 * 1024);
    if (!["resetPairs", "resetOutputs", "deleteProject", "deleteEmpty"].includes(body.action as string)
      || typeof body.confirmation !== "string" || !Array.isArray(body.targets) || body.targets.length < 1 || body.targets.length > 200
      || (body.action !== "deleteEmpty" && body.targets.length !== 1)) throw new AuthRequestValidationError();
    const ids = new Set<string>();
    for (const target of body.targets) {
      if (!target || typeof target !== "object" || Object.keys(target).some((key) => key !== "id" && key !== "snapshot")
        || typeof target.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(target.id)
        || typeof target.snapshot !== "string" || !/^[0-9a-f]{64}$/u.test(target.snapshot) || ids.has(target.id)) throw new AuthRequestValidationError();
      ids.add(target.id);
    }
    const input: MaintenanceRequest = { action: body.action as MaintenanceRequest["action"], targets: body.targets as MaintenanceTarget[], confirmation: body.confirmation };
    try {
      await maintenanceStore(context.runtime).execute(input, authenticated.session.user.id, context.requestId);
      if (input.action === "deleteProject" || input.action === "deleteEmpty") {
        after(async () => {
          for (const target of input.targets) await indexService(context.runtime).removeProject(target.id).catch(() => undefined);
        });
      }
      return responseWithAuthenticatedSession({ completed: input.action, affected: input.targets.length }, authenticated);
    } catch (error) {
      if (error instanceof MaintenanceConflictError) return apiError("CONFLICT", context.requestId);
      throw error;
    }
  });
}
import { after } from "next/server";
