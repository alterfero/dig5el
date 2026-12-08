import { after } from "next/server";
import { sourceRoute } from "../../../../../../../server/contribute/routes";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ projectId: string; sourceId: string }> };
export async function GET(request: Request, context: Context) {
  const { projectId, sourceId } = await context.params;
  return sourceRoute(request, projectId, sourceId, after);
}
export async function PUT(request: Request, context: Context) {
  const { projectId, sourceId } = await context.params;
  return sourceRoute(request, projectId, sourceId, after);
}
export async function DELETE(request: Request, context: Context) {
  const { projectId, sourceId } = await context.params;
  return sourceRoute(request, projectId, sourceId, after);
}
