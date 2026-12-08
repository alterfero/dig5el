import { requireAdminMutationRoute, requireAdminReadRoute } from "../../../../server/admin/admin-route";
import { requireSystemAdministrator } from "../../../../server/admin/guards";
import { AdminValidationError } from "../../../../server/admin/errors";
import { adminFileStore, type FileVersion } from "../../../../server/admin/storage-store";
import { maximumStorageFileBytes, maximumStorageArchiveBytes, readStorageArchive, StorageConflictError, storageIndex, storageListing, validateStoragePath } from "../../../../server/admin/storage-service";
import { storageZip } from "../../../../server/admin/storage-zip";
import { responseWithAuthenticatedSession, runLocalAuthRoute } from "../../../../server/auth/route-utils";
import { apiError } from "../../../../server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) throw new AdminValidationError();
  const reader = request.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 15 * 1024 * 1024) { await reader.cancel(); throw new AdminValidationError(); } chunks.push(part.value); } }
  finally { reader.releaseLock(); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString("utf8")); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new AdminValidationError(); }
}
function download(content: Buffer, name: string, type: string) {
  return new Response(new Uint8Array(content), { headers: { "content-type": type, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
export async function GET(request: Request) {
  return runLocalAuthRoute(request, "/api/admin/storage", async (context) => {
    const auth = await requireAdminReadRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, auth.session.user.id);
    const url = new URL(request.url); const path = url.searchParams.get("path") ?? ""; validateStoragePath(path);
    const action = url.searchParams.get("action") ?? "list";
    if (!["list", "archive", "backup", "download", "content"].includes(action)) throw new AdminValidationError();
    try {
      const index = await storageIndex(context.runtime, auth.session.user.id, path, action === "backup" ? "backup" : action === "list" || action === "archive" ? "list" : "file");
      if (action === "list") return responseWithAuthenticatedSession(storageListing(index, path, context.runtime.persistence.persistent), auth);
      if (action === "archive" || action === "backup") return download(storageZip(await readStorageArchive(index.files, action === "archive")), action === "backup" ? "dig4el_storage_backup.zip" : "dig4el_folder.zip", "application/zip");
      const file = index.files.find((f) => f.path === path);
      if (!file) return apiError("NOT_FOUND", context.requestId);
      if (file.size > maximumStorageArchiveBytes) throw new AdminValidationError();
      if (action === "download") return download(await file.read(), file.name, "application/octet-stream");
      if (action === "content" && file.name.toLowerCase().endsWith(".json")) return responseWithAuthenticatedSession({ content: (await file.read()).toString("utf8"), version: file.version }, auth);
      throw new AdminValidationError();
    } catch (error) { if (error instanceof StorageConflictError) return apiError("CONFLICT", context.requestId); throw error; }
  });
}
export async function PUT(request: Request) {
  return runLocalAuthRoute(request, "/api/admin/storage", async (context) => {
    const auth = await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, auth.session.user.id);
    const body = await readBody(request); validateStoragePath(body.path, true);
    if (!Number.isSafeInteger(body.version) || (body.version as number) < 0 || typeof body.base64 !== "string" || typeof body.overwrite !== "boolean" || typeof body.json !== "boolean"
      || Object.keys(body).sort().join(",") !== "base64,json,overwrite,path,version") throw new AdminValidationError();
    if ((body.version as number) > 0 && !body.overwrite) return apiError("CONFLICT", context.requestId);
    const content = Buffer.from(body.base64, "base64");
    if (content.length > maximumStorageFileBytes || content.toString("base64") !== body.base64) throw new AdminValidationError();
    if (body.json) { if (!body.path.toLowerCase().endsWith(".json")) throw new AdminValidationError(); try { JSON.parse(content.toString("utf8")); } catch { throw new AdminValidationError(); } }
    const saved = await adminFileStore(context.runtime).put(body.path, content, body.version as number, auth.session.user.id);
    return saved ? responseWithAuthenticatedSession({ saved: true }, auth) : apiError("CONFLICT", context.requestId);
  });
}
export async function DELETE(request: Request) {
  return runLocalAuthRoute(request, "/api/admin/storage", async (context) => {
    const auth = await requireAdminMutationRoute(context, request);
    await requireSystemAdministrator(context.runtime.persistence.store, auth.session.user.id);
    const body = await readBody(request);
    if (!Array.isArray(body.files) || body.files.length > 10_000 || typeof body.confirmation !== "string" || (body.folder !== null && typeof body.folder !== "string")
      || Object.keys(body).sort().join(",") !== "confirmation,files,folder") throw new AdminValidationError();
    const files: FileVersion[] = body.files.map((f: unknown) => {
      if (!f || typeof f !== "object") throw new AdminValidationError(); const file = f as Record<string, unknown>; validateStoragePath(file.path, true);
      if (!Number.isSafeInteger(file.version) || (file.version as number) < 1) throw new AdminValidationError(); return { path: file.path, version: file.version as number };
    });
    if (new Set(files.map((f) => f.path)).size !== files.length) throw new AdminValidationError();
    if (body.folder !== null) { validateStoragePath(body.folder); if (body.folder !== "files" && !body.folder.startsWith("files/")) throw new AdminValidationError(); }
    const phrase = body.folder === null ? `DELETE ${files.length === 1 ? files[0].path.split("/").at(-1) : ""}` : `DELETE FILES IN ${body.folder}`;
    if (body.confirmation !== phrase || (body.folder === null && files.length !== 1)) throw new AdminValidationError();
    const removed = await adminFileStore(context.runtime).remove(files, auth.session.user.id, body.folder ?? undefined);
    return removed ? responseWithAuthenticatedSession({ deleted: files.length }, auth) : apiError("CONFLICT", context.requestId);
  });
}
