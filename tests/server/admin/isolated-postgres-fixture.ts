import { Pool } from "pg";
import { readdir, readFile } from "node:fs/promises";
import { PostgresAuthStore } from "../../../server/auth/postgres-auth-store";

/** Every connection stays inside this test's private schema, including reconnects. */
export async function isolatedPostgresFixture() {
  const schema = `admin_test_${crypto.randomUUID().replaceAll("-", "")}`;
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, options: `-c search_path=${schema},pg_catalog` });
  async function close() {
    try { await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await pool.end(); }
  }
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    const migrations = (await readdir("db/migrations")).filter((file) => file.endsWith(".sql")).sort();
    for (const file of migrations) await pool.query(await readFile(`db/migrations/${file}`, "utf8"));
    const store = new PostgresAuthStore(pool), ownerId = crypto.randomUUID(), now = new Date();
    await store.createUser({ id: ownerId, email: "owner@example.test", now, status: "active", passwordHash: "unused-test-hash" });
    await store.bootstrapSystemAdministrator({ targetEmail: "owner@example.test", requestId: "fixture-bootstrap", now });
    return { pool, store, ownerId, close };
  } catch (error) { await close(); throw error; }
}
