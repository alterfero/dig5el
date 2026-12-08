import { requireAdminMutationRoute, requireAdminReadRoute } from "../../../../server/admin/admin-route";
import { requireSystemAdministrator } from "../../../../server/admin/guards";
import { grammarSeedStore, parseSeedChange } from "../../../../server/admin/grammar-seeds";
import { readJsonObject, responseWithAuthenticatedSession, runLocalAuthRoute } from "../../../../server/auth/route-utils";
import { apiError } from "../../../../server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: Request) {
  return runLocalAuthRoute(request, "/api/admin/grammar-seeds", async (context) => {
    const authenticated = await requireAdminReadRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    return responseWithAuthenticatedSession(await grammarSeedStore(context.runtime).get(), authenticated);
  });
}
export async function POST(request: Request) {
  return runLocalAuthRoute(request, "/api/admin/grammar-seeds", async (context) => {
    const authenticated = await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, authenticated.session.user.id);
    const change = parseSeedChange(await readJsonObject(request, ["action", "topic", "version"], ["guidance", "nextTopic", "overwrite", "confirmation"], 512_000));
    const saved = await grammarSeedStore(context.runtime).change(change, authenticated.session.user.id);
    return saved ? responseWithAuthenticatedSession(saved, authenticated) : apiError("CONFLICT", context.requestId);
  });
}
