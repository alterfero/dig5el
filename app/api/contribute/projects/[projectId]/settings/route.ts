import { languageSettingsRoute } from "../../../../../../server/contribute/routes";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  return languageSettingsRoute(request, (await context.params).projectId);
}
export async function PUT(request: Request, context: { params: Promise<{ projectId: string }> }) {
  return languageSettingsRoute(request, (await context.params).projectId);
}
