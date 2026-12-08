import { after } from "next/server";
import { documentIndexRoute } from "../../../../../../../../server/contribute/document-index-routes";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ projectId: string; sourceId: string }> };
export async function POST(request: Request, context: Context) {
  const { projectId, sourceId } = await context.params;
  return documentIndexRoute(request, projectId, sourceId, after);
}
