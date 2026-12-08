import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { GrammarScreen } from "../../../components/grammar/grammar-screen";
import { getLocalAuthRuntime } from "../../../server/auth/auth-runtime";
import { getSessionCookieName } from "../../../server/auth/cookies";
import { AuthenticationRequiredError, requireAuthenticatedSession } from "../../../server/auth/guards";
import { createAdminRuntime } from "../../../server/admin/admin-runtime";
import { projectListDto } from "../../../server/admin/api-dto";
import "../../contribute/contribute.css";
import "./grammar.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Grammar generation | DIG4EL" };

export default async function GrammarPage() {
  let props;
  try {
    const runtime = getLocalAuthRuntime();
    const cookieStore = await cookies();
    const session = await requireAuthenticatedSession(runtime.sessions, cookieStore.get(getSessionCookieName(runtime.secureCookies))?.value ?? null);
    const result = await createAdminRuntime(runtime).service.listAccessibleProjects(session.user.id);
    props = { csrfToken: session.csrfToken, projects: projectListDto(result.projects, result.systemAdministrator) };
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) redirect(error.code === "SESSION_EXPIRED" ? "/login?reason=expired" : "/login");
    throw error;
  }
  return <GrammarScreen {...props} />;
}
