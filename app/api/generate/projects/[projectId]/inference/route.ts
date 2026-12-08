import { after } from "next/server";
import { inferenceRoute } from "../../../../../../server/inference/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 900;
type Context = { params: Promise<{ projectId: string }> };
export async function GET(request: Request, context: Context) { return inferenceRoute(request, (await context.params).projectId, after); }
export async function POST(request: Request, context: Context) { return inferenceRoute(request, (await context.params).projectId, after); }
