import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { languageSettingsRoute, sourceRoute } from "../../server/contribute/routes";
import { contributionStore, MemoryContributionStore } from "../../server/contribute/store";
import { conceptNameStore } from "../../server/contribute/concept-name-store";
import { getLocalAuthRuntime, resetLocalAuthRuntimeForTests } from "../../server/auth/auth-runtime";
import { emptySentence, newSource, type Source } from "../../lib/contribute/model";

const projectId = "00000000-0000-4000-8000-000000000101";
const otherProjectId = "00000000-0000-4000-8000-000000000102";
const userIds = { owner: "00000000-0000-4000-8000-000000000201", writer: "00000000-0000-4000-8000-000000000202", reader: "00000000-0000-4000-8000-000000000203", outsider: "00000000-0000-4000-8000-000000000204" };
type Session = { cookieValue: string; csrfToken: string };
let sessions: Record<keyof typeof userIds, Session>;
let source: Source;
const keys = ["DIG4EL_APP_ORIGIN", "DIG4EL_AUTH_MODE", "DIG4EL_ENVIRONMENT", "DIG4EL_LOG_LEVEL", "DIG4EL_TRUST_PROXY", "PLAID_AUTH_MODE", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "AUTH_SESSION_TTL_SECONDS"];
const originalEnvironment = new Map<string, string | undefined>();

function req(method: string, session?: Session, body?: unknown, csrf = true) {
  return new Request(`http://localhost:3000/api/contribute/projects/${projectId}/sources/${source.id}`, {
    method, headers: { origin: "http://localhost:3000", "content-type": "application/json", ...(session ? { cookie: `dig4el_session=${session.cookieValue}` } : {}), ...(csrf && session ? { "x-dig4el-csrf": session.csrfToken } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(async () => {
  await resetLocalAuthRuntimeForTests();
  keys.forEach((key) => originalEnvironment.set(key, process.env[key]));
  Object.assign(process.env, { DIG4EL_APP_ORIGIN: "http://localhost:3000", DIG4EL_AUTH_MODE: "local-password", DIG4EL_ENVIRONMENT: "development", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", SESSION_ENCRYPTION_KEY: "f".repeat(64) });
  delete process.env.DATABASE_URL; delete process.env.AUTH_SESSION_TTL_SECONDS;
  const runtime = getLocalAuthRuntime(), store = runtime.persistence.store, now = new Date();
  sessions = {} as typeof sessions;
  for (const [name, id] of Object.entries(userIds)) {
    await store.createUser({ activatedAt: now, email: `${name}@example.test`, id, now, passwordHash: "unused-test-hash", status: "active" });
    sessions[name as keyof typeof userIds] = await runtime.sessions.issue(id);
  }
  await store.bootstrapSystemAdministrator({ now, requestId: "test-bootstrap", targetEmail: "owner@example.test" });
  await store.createLanguageProject({ actorUserId: userIds.owner, id: projectId, languageKey: "catalog:Tahitian", name: "Tahitian", now, requestId: "test-create" });
  await store.createLanguageProject({ actorUserId: userIds.owner, id: otherProjectId, languageKey: "catalog:Nafsan", name: "Nafsan", now, requestId: "test-create-other" });
  for (const role of ["writer", "reader"] as const) await store.grantProjectMembership({ actorUserId: userIds.owner, caretaker: false, projectId, role, targetEmail: `${role}@example.test`, now, requestId: `test-${role}` });
  source = { ...newSource("pairs", "Tahitian", "Test collection"), rows: [{ ...emptySentence(), reference: "one", translation: "test" }], original: { keep: "unchanged" } };
});
afterEach(async () => {
  await resetLocalAuthRuntimeForTests();
  for (const [key, value] of originalEnvironment) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  originalEnvironment.clear();
});

describe("independent DIG4EL source routes", () => {
  it("allows only a current project caretaker to delete with same-origin CSRF protection", async () => {
    await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    const body = { version: 1 };
    expect((await sourceRoute(req("DELETE", undefined, body), projectId, source.id)).status).toBe(401);
    for (const session of [sessions.writer, sessions.reader, sessions.outsider]) {
      expect((await sourceRoute(req("DELETE", session, body), projectId, source.id)).status).toBe(403);
    }
    expect((await sourceRoute(req("DELETE", sessions.owner, body, false), projectId, source.id)).status).toBe(403);
    const foreign = req("DELETE", sessions.owner, body);
    foreign.headers.set("origin", "https://other.example");
    expect((await sourceRoute(foreign, projectId, source.id)).status).toBe(403);
    // A source ID from another space cannot delete the original source.
    expect((await sourceRoute(req("DELETE", sessions.owner, body), otherProjectId, source.id)).status).toBe(200);
    expect((await sourceRoute(req("GET", sessions.reader), projectId, source.id)).status).toBe(200);
    await getLocalAuthRuntime().persistence.store.changeProjectMembership({ actorUserId: userIds.owner, caretaker: false, projectId, role: "maintainer", targetUserId: userIds.owner, now: new Date(), requestId: "remove-caretaker" });
    expect((await sourceRoute(req("DELETE", sessions.owner, body), projectId, source.id)).status).toBe(403);
  });
  it.each(["questionnaires", "pairs", "documents"] as const)("deletes %s from the corpus, retains audit, and safely retries without resurrection", async (kind) => {
    source.kind = kind;
    if (kind === "documents") source.rows = [];
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id)).status).toBe(201);
    const deleted = await sourceRoute(req("DELETE", sessions.owner, { version: 1 }), projectId, source.id);
    expect(deleted.status).toBe(200);
    expect((await deleted.json()).data).toEqual({ deleted: true });
    expect((await sourceRoute(req("GET", sessions.reader), projectId, source.id)).status).toBe(404);
    expect((await (await sourceRoute(req("GET", sessions.reader), projectId)).json()).data.sources).toEqual([]);
    expect((await sourceRoute(req("DELETE", sessions.owner, { version: 1 }), projectId, source.id)).status).toBe(200);
    for (const version of [0, 1]) expect((await sourceRoute(req("PUT", sessions.writer, { source, version }), projectId, source.id)).status).toBe(409);
    const store = contributionStore(getLocalAuthRuntime()) as MemoryContributionStore;
    expect(store.audit).toHaveLength(2);
    expect(store.audit[1]).toEqual({ projectId, sourceId: source.id, actorId: userIds.owner, version: 2, action: "delete" });
  });
  it("validates deletion versions and rejects deletion when another member changed the source", async () => {
    await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    for (const body of [undefined, {}, { version: 0 }, { version: -1 }, { version: 1.5 }, { version: "1" }]) {
      expect((await sourceRoute(req("DELETE", sessions.owner, body), projectId, source.id)).status).toBe(400);
    }
    expect((await sourceRoute(req("DELETE", sessions.owner, { version: 1 }), projectId, "invalid")).status).toBe(400);
    expect((await sourceRoute(req("DELETE", sessions.owner, { version: 1 }), projectId)).status).toBe(400);
    await sourceRoute(req("PUT", sessions.writer, { source: { ...source, title: "Someone else's update" }, version: 1 }), projectId, source.id);
    expect((await sourceRoute(req("DELETE", sessions.owner, { version: 1 }), projectId, source.id)).status).toBe(409);
    expect((await (await sourceRoute(req("GET", sessions.reader), projectId, source.id)).json()).data.source.title).toBe("Someone else's update");
  });
  it("saves gloss evidence with pairs and keeps it immutable through subsequent edits", async () => {
    source.originKind = "plaid-export";
    const glosses = { baseline: "test", baselineLanguage: "tah", words: [{ text: "test", glosses: [{ language: "en", text: "one" }], morphemes: [] }] };
    source.rows[0].glosses = glosses;
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id)).status).toBe(201);
    const read = await (await sourceRoute(req("GET", sessions.reader), projectId, source.id)).json();
    expect(read.data.source.rows[0].glosses).toEqual(glosses);
    const edited = structuredClone(source);
    edited.rows[0].comments = "A local note";
    edited.rows[0].glosses!.words[0].glosses[0].text = "changed";
    const response = await sourceRoute(req("PUT", sessions.writer, { source: edited, version: 1 }), projectId, source.id);
    expect(response.status).toBe(200);
    expect((await response.json()).data.source.rows[0]).toMatchObject({ comments: "A local note", glosses });
    delete edited.rows[0].glosses;
    const omitted = await sourceRoute(req("PUT", sessions.writer, { source: edited, version: 2 }), projectId, source.id);
    expect(omitted.status).toBe(200);
    expect((await omitted.json()).data.source.rows[0].glosses).toEqual(glosses);
  });
  it("loads shared concept labels without rewriting stored connections", async () => {
    source.rows[0].concepts = ["Ref_speaker"];
    source.rows[0].links = [{ concept: "Ref_speaker", words: [0] }];
    await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    await conceptNameStore(getLocalAuthRuntime()).put({ concept: "Ref_speaker", displayName: "The person speaking", version: 0 }, userIds.owner);
    const first = await (await sourceRoute(req("GET", sessions.reader), projectId)).json();
    const other = await (await sourceRoute(req("GET", sessions.owner), otherProjectId)).json();
    expect(first.data.conceptNames.ref_speaker).toBe("The person speaking");
    expect(other.data.conceptNames.ref_speaker).toBe("The person speaking");
    const stored = await (await sourceRoute(req("GET", sessions.reader), projectId, source.id)).json();
    expect(stored.data.source.rows[0].links).toEqual([{ concept: "Ref_speaker", words: [0] }]);
    expect(stored.data.version).toBe(1);
  });
  it("authorizes, validates and isolates language separator settings", async () => {
    const body = { segmentation: { splitOnWhitespace: true, separators: [",", "!"] }, version: 0 };
    expect((await languageSettingsRoute(req("GET"), projectId)).status).toBe(401);
    expect((await languageSettingsRoute(req("GET", sessions.outsider), projectId)).status).toBe(403);
    expect((await languageSettingsRoute(req("PUT", sessions.reader, body), projectId)).status).toBe(403);
    expect((await languageSettingsRoute(req("PUT", sessions.writer, body, false), projectId)).status).toBe(403);
    expect((await languageSettingsRoute(req("PUT", sessions.writer, body), otherProjectId)).status).toBe(403);
    expect((await languageSettingsRoute(req("PUT", sessions.writer, { ...body, segmentation: { ...body.segmentation, separators: [""] } }), projectId)).status).toBe(400);
    expect((await languageSettingsRoute(req("PUT", sessions.writer, body), projectId)).status).toBe(200);
    expect((await (await languageSettingsRoute(req("GET", sessions.reader), projectId)).json()).data).toEqual({ ...body, version: 1 });
    expect((await (await languageSettingsRoute(req("GET", sessions.owner), otherProjectId)).json()).data).toEqual({ segmentation: { splitOnWhitespace: true, separators: [] }, version: 0 });
    expect((await languageSettingsRoute(req("PUT", sessions.writer, { ...body, segmentation: { splitOnWhitespace: false, separators: [] } }), projectId)).status).toBe(409);
  });
  it("resegments saved sources, preserves unaffected review, and rejects stale source writes", async () => {
    source.rows[0] = { ...source.rows[0], translation: "ora,ora!", checked: true, links: [{ concept: "repeat", words: [0] }] };
    source.rows.push({ ...emptySentence(), reference: "hello", translation: "ʻIa ora", checked: true, links: [{ concept: "greeting", words: [1] }] });
    await sourceRoute(req("PUT", sessions.owner, { source, version: 0 }), projectId, source.id);
    const segmentation = { splitOnWhitespace: true, separators: [",", "!"] };
    const response = await languageSettingsRoute(req("PUT", sessions.writer, { segmentation, version: 0 }), projectId);
    expect(response.status).toBe(200);
    expect((await response.json()).data.sources[0]).toMatchObject({ version: 2, linkedCount: 1, checkedCount: 1 });
    const read = await (await sourceRoute(req("GET", sessions.reader), projectId, source.id)).json();
    expect(read.data.source.wordSegmentation).toEqual(segmentation);
    expect(read.data.source.rows[0]).toMatchObject({ translation: "ora,ora!", checked: false, links: [] });
    expect(read.data.source.rows[1]).toEqual(source.rows[1]);
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 1 }), projectId, source.id)).status).toBe(409);
    source = read.data.source;
    source.rows[0].links = [{ concept: "repeat", words: [1] }];
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 2 }), projectId, source.id)).status).toBe(200);
    const store = contributionStore(getLocalAuthRuntime()) as MemoryContributionStore;
    expect(store.audit).toHaveLength(3);
    expect(store.settingsAudit).toMatchObject([{ actorId: userIds.writer, version: 1, segmentation }]);
  });
  it("requires authentication, project membership, write permission, and CSRF", async () => {
    expect((await sourceRoute(req("GET"), projectId)).status).toBe(401);
    expect((await sourceRoute(req("GET", sessions.outsider), projectId)).status).toBe(403);
    expect((await sourceRoute(req("PUT", sessions.reader, { source, version: 0 }), projectId, source.id)).status).toBe(403);
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }, false), projectId, source.id)).status).toBe(403);
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), otherProjectId, source.id)).status).toBe(403);
    expect((await sourceRoute(req("GET", sessions.reader), projectId)).status).toBe(200);
  });
  it("saves and reloads sources, audits once on retry, and rejects stale edits", async () => {
    const saved = await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id);
    expect(saved.status).toBe(201);
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id)).status).toBe(200);
    const list = await (await sourceRoute(req("GET", sessions.reader), projectId)).json();
    expect(list.data.sources[0]).toMatchObject({ title: "Test collection", version: 1, translatedCount: 1 });
    expect(list.data.sources[0].original).toBeUndefined();
    const read = await (await sourceRoute(req("GET", sessions.reader), projectId, source.id)).json();
    expect(read.data.source.original).toEqual({ keep: "unchanged" });
    const edited = { ...source, title: "Updated", original: { injected: true } };
    expect((await sourceRoute(req("PUT", sessions.writer, { source: edited, version: 1 }), projectId, source.id)).status).toBe(200);
    const stale = await sourceRoute(req("PUT", sessions.writer, { source: { ...source, title: "Stale" }, version: 1 }), projectId, source.id);
    expect(stale.status).toBe(409);
    const store = contributionStore(getLocalAuthRuntime()) as MemoryContributionStore;
    expect(store.audit).toHaveLength(2);
    expect((await store.get(projectId, source.id))?.source.original).toEqual({ keep: "unchanged" });
  });
  it("does not inherit PLAID review or allow a writer to approve their own import", async () => {
    source.rows[0].checked = true;
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id)).status).toBe(403);
    expect((await sourceRoute(req("PUT", sessions.owner, { source, version: 0 }), projectId, source.id)).status).toBe(201);
    source.rows[0].translation = "edited";
    const response = await sourceRoute(req("PUT", sessions.writer, { source, version: 1 }), projectId, source.id);
    expect(response.status).toBe(200);
    expect((await response.json()).data.source.rows[0].checked).toBe(false);
  });
  it("validates source identity, language, and annotation positions", async () => {
    const wrongLanguage = { ...source, targetLanguage: "Nafsan" };
    expect((await sourceRoute(req("PUT", sessions.writer, { source: wrongLanguage, version: 0 }), projectId, source.id)).status).toBe(400);
    source.rows[0].links = [{ concept: "invalid position", words: [200] }];
    expect((await sourceRoute(req("PUT", sessions.writer, { source, version: 0 }), projectId, source.id)).status).toBe(400);
  });
});
