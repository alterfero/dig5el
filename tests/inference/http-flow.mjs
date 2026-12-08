/** Real Next -> PostgreSQL -> Python -> review flow in a disposable DB schema.
 * Run after npm run build:
 * node --env-file=.env.local tests/inference/http-flow.mjs
 * INFERENCE_PREVIEW=1 serves the build with local development auth settings
 * and keeps the fixture open
 * for browser inspection until Ctrl-C. No existing accounts/sources are changed.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const schema = `inference_test_${randomBytes(6).toString("hex")}`;
const port = process.env.INFERENCE_PREVIEW ? 3306 : 3307;
// Keep browser fixture cookies separate from the user's localhost workspace.
const address = `http://127.0.0.1:${port}`;
const origin = process.env.INFERENCE_PREVIEW ? address : "https://inference.example.test";
const connection = new URL(process.env.DATABASE_URL);
connection.searchParams.set("options", `-c search_path=${schema}`);
const admin = new Client({ connectionString: process.env.DATABASE_URL });
const database = new Client({ connectionString: connection.toString() });
const userId = randomUUID(), readerId = randomUUID(), projectId = randomUUID(), sourceId = randomUUID();
const password = "Inference-fixture-2026!";
const salt = randomBytes(16);
const digest = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const passwordHash = ["scrypt-v1", "32768", "8", "1", salt.toString("base64url"), digest.toString("base64url")].join("$");
let server, serverLog = "";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stop = new Promise((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
async function login(email) {
  const response = await fetch(`${address}/api/auth/login`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  assert.equal(response.status, 200, "fixture login");
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const data = (await (await fetch(`${address}/api/auth/session`, { headers: { cookie } })).json()).data;
  return { cookie, csrfToken: data.session.csrfToken };
}
async function call(session, action, version, corrections = {}) {
  const response = await fetch(`${address}/api/generate/projects/${projectId}/inference`, { method: action ? "POST" : "GET", headers: { cookie: session.cookie, origin, "content-type": "application/json", "x-dig4el-csrf": session.csrfToken }, body: action ? JSON.stringify({ action, version, corrections }) : undefined });
  return { status: response.status, ...(await response.json()) };
}
async function complete(session) {
  const deadline = Date.now() + 240_000;
  let stage;
  while (Date.now() < deadline) {
    const { status, data } = await call(session);
    assert.equal(status, 200);
    if (data.run.status !== "running") { assert.equal(data.run.status, "review", `worker finished with ${data.run.error}`); return data; }
    const current = data.run.progress.at(-1);
    if (JSON.stringify(current) !== stage) { stage = JSON.stringify(current); console.log("Progress:", current.stage, current.cycle ?? "", current.iteration ?? ""); }
    await sleep(1000);
  }
  throw new Error("Inference timeout");
}

try {
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await database.connect();
  for (const file of (await readdir("db/migrations")).filter((file) => file.endsWith(".sql")).sort()) await database.query(await readFile(`db/migrations/${file}`, "utf8"));
  for (const [id, email] of [[userId, "caretaker@inference.example.test"], [readerId, "reader@inference.example.test"]]) await database.query(`INSERT INTO dig4el_auth_users (id, email, password_hash, status, activated_at, created_at, updated_at) VALUES ($1, $2, $3, 'active', now(), now(), now())`, [id, email, passwordHash]);
  await database.query("INSERT INTO dig4el_language_projects (id, name, created_by_user_id, created_at, updated_at) VALUES ($1, 'DCQ verification language', $2, now(), now())", [projectId, userId]);
  for (const [id, caretaker, role] of [[userId, true, "maintainer"], [readerId, false, "reader"]]) await database.query("INSERT INTO dig4el_language_project_memberships VALUES ($1, $2, $3, $4, $5, now(), now())", [projectId, id, role, caretaker, userId]);
  const template = JSON.parse(await readFile("data/contribute/questionnaires/cq_A family album_1716852912.json", "utf8"));
  const [rowId, sentence] = Object.entries(template.dialog).find(([, value]) => value.text === "They died before I was born.");
  const source = { id: sourceId, kind: "questionnaires", title: template.title, author: "", origin: "DIG4EL · DCQ", usage: "", referenceLanguage: "English", targetLanguage: "DCQ verification language", context: template.context, originKind: "manual", original: template,
    rows: [{ id: rowId, reference: sentence.text, translation: "ils meurent", speaker: "A", comments: "", description: "", concepts: ["Ref_2_people", "dying"], links: [{ concept: "Ref_2_people", words: [0] }, { concept: "dying", words: [1] }], checked: false }] };
  await database.query("INSERT INTO dig4el_contribution_sources (id, project_id, payload, version, created_by, updated_by) VALUES ($1, $2, $3, 1, $4, $4)", [sourceId, projectId, JSON.stringify(source), userId]);
  const preview = !!process.env.INFERENCE_PREVIEW;
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--port", String(port)], { env: { ...process.env,
    NODE_ENV: preview ? "development" : "production", DIG4EL_ENVIRONMENT: preview ? "development" : "production", DIG4EL_APP_ORIGIN: origin,
    DATABASE_URL: connection.toString(), DIG4EL_AUTH_MODE: "local-password", SESSION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    DIG4EL_INFERENCE_PYTHON: ".venv-inference/bin/python", DIG4EL_LOG_LEVEL: "silent", DIG4EL_TRUST_PROXY: "false", PLAID_AUTH_MODE: "disabled", NEXT_TELEMETRY_DISABLED: "1",
  }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (chunk) => { serverLog += chunk; }); server.stderr.on("data", (chunk) => { serverLog += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error("Fixture server exited");
    try { if ((await fetch(`${address}/api/health/live`)).ok) { ready = true; break; } } catch { /* Starting */ }
    await sleep(500);
  }
  assert(ready, "fixture server started");
  const caretaker = await login("caretaker@inference.example.test");
  const reader = await login("reader@inference.example.test");
  assert.equal((await call(reader, "start", 0)).status, 403);
  assert.equal((await call(caretaker, "start", 0)).status, 202);
  let view = await complete(caretaker);
  assert(view.upToDate);
  assert.equal(view.run.progress.filter((event) => event.stage === "propagation").length, 9);
  assert.equal(view.run.result.parameters.find((item) => item.name === "Order of Subject and Verb").winner, "390");
  assert.equal((await call(reader, "accept", view.version)).status, 403);
  assert.equal((await call(caretaker, "correct", view.version, { "Order of Subject and Verb": "391" })).status, 200);
  view = (await call(caretaker)).data;
  assert(!view.upToDate);
  assert.equal((await call(caretaker, "start", view.version)).status, 202);
  view = await complete(caretaker);
  assert(view.upToDate);
  const corrected = view.run.result.parameters.find((item) => item.name === "Order of Subject and Verb");
  assert.equal(corrected.winner, "391"); assert.equal(corrected.knownFrom, "Caretaker"); assert.equal(corrected.confidence, 100);
  assert.equal((await call(caretaker, "accept", view.version)).status, 200);
  view = (await call(caretaker)).data;
  assert.equal(view.run.status, "accepted");
  assert(view.run.acceptedResult.grammar_priors.some((item) => item.Parameter === "Order of Subject and Verb" && item.Winner === "VS"));
  const page = await fetch(`${address}/generate`, { headers: { cookie: caretaker.cookie } });
  assert.equal(page.status, 200); assert((await page.text()).includes("DCQ verification language"));
  console.log("HTTP workflow passed: actual Python observations, nine propagation iterations, correction, recomputation, acceptance and reader denial.");
  if (preview) {
    console.log(`Preview ready: ${address}/login · caretaker@inference.example.test · ${password}`);
    await stop;
  }
} catch (error) {
  console.error(error.message);
  console.error(serverLog.slice(-3000));
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => server.once("exit", resolve)), sleep(5000)]);
  }
  await database.end().catch(() => undefined);
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
  await admin.end();
}
