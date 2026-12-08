import { documentIndexRoute } from "../../../../../../../server/contribute/document-index-routes";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;
type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, context: Context) {
  return documentIndexRoute(request, (await context.params).projectId, undefined, after);
}
import { after } from "next/server";
