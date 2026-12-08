import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { PostgresMaintenanceStore, MaintenanceConflictError } from "../../../server/admin/maintenance-store";
import { PostgresAuthStore } from "../../../server/auth/postgres-auth-store";
import { PostgresContributionStore } from "../../../server/contribute/store";
import { PostgresInferenceStore } from "../../../server/inference/store";
import { newSource } from "../../../lib/contribute/model";
import { emptyInferenceState } from "../../../lib/inference/model";
import { maintenanceConfirmation, type MaintenanceAction, type MaintenanceProject } from "../../../lib/admin-maintenance";

function action(name: MaintenanceAction, projects: MaintenanceProject[]) {
  return { action: name, targets: projects.map(({ id, snapshot }) => ({ id, snapshot })), confirmation: maintenanceConfirmation(name, projects) };
}

// A private, uniquely named schema exercises the actual migration and triggers
// without replacing any live tables, functions, projects, or accounts.
describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL language maintenance", () => {
  it("preserves audits, blocks stale batch plans and post-deletion writes, and hides tombstoned projects", async () => {
    const schema = `maintenance_test_${crypto.randomUUID().replaceAll("-", "")}`;
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: `-c search_path=${schema},pg_catalog` });
    try {
      await pool.query(`CREATE SCHEMA ${schema}`);
      await pool.query(`SET search_path TO ${schema}, pg_catalog`);
      await pool.query(`
        CREATE TABLE dig4el_auth_users (id uuid PRIMARY KEY, email text, status text, deleted_at timestamptz, created_at timestamptz DEFAULT now(), activated_at timestamptz, display_name text DEFAULT '', failed_login_attempts integer DEFAULT 0);
        CREATE TABLE dig4el_system_administrators (user_id uuid PRIMARY KEY REFERENCES dig4el_auth_users(id));
        CREATE TABLE dig4el_language_projects (id uuid PRIMARY KEY, name text, language_key text, created_by_user_id uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
        CREATE TABLE dig4el_language_project_memberships (project_id uuid REFERENCES dig4el_language_projects(id), user_id uuid, role text, caretaker boolean, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), granted_by_user_id uuid);
        CREATE TABLE dig4el_contribution_sources (id uuid PRIMARY KEY, project_id uuid REFERENCES dig4el_language_projects(id), payload jsonb, version integer, created_by uuid, updated_by uuid, updated_at timestamptz DEFAULT now());
        CREATE TABLE dig4el_contribution_audit (source_id uuid, project_id uuid REFERENCES dig4el_language_projects(id), actor_id uuid, version integer, action text DEFAULT 'save', UNIQUE(source_id, version));
        CREATE TABLE dig4el_contribution_settings (project_id uuid PRIMARY KEY REFERENCES dig4el_language_projects(id), segmentation jsonb, version integer, updated_by uuid, updated_at timestamptz DEFAULT now());
        CREATE TABLE dig4el_inference (project_id uuid PRIMARY KEY REFERENCES dig4el_language_projects(id), state jsonb, updated_at timestamptz DEFAULT now());
        CREATE TABLE dig4el_inference_audit (project_id uuid REFERENCES dig4el_language_projects(id), actor_id uuid, action text, state jsonb);
        CREATE FUNCTION dig4el_reject_permission_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable history'; END; $$;
      `);
      const migration = await readFile("db/migrations/0015_language_maintenance.sql", "utf8");
      await pool.query(migration); await pool.query(migration);
      const grammarMigration = await readFile("db/migrations/0019_grammar_generation.sql", "utf8");
      await pool.query(grammarMigration); await pool.query(grammarMigration);
      const owner = crypto.randomUUID(), first = crypto.randomUUID(), second = crypto.randomUUID();
      await pool.query("INSERT INTO dig4el_auth_users (id, email, status) VALUES ($1,'owner@example.test','active')", [owner]);
      await pool.query("INSERT INTO dig4el_system_administrators VALUES ($1)", [owner]);
      await pool.query("INSERT INTO dig4el_language_projects (id,name,language_key,created_by_user_id) VALUES ($1,'Tahitian','catalog:Tahitian',$3),($2,'Other','catalog:Other',$3)", [first, second, owner]);
      for (const id of [first, second]) await pool.query("INSERT INTO dig4el_language_project_memberships (project_id,user_id,role,caretaker,granted_by_user_id) VALUES ($1,$2,'maintainer',true,$2)", [id, owner]);
      const store = new PostgresMaintenanceStore(pool), auth = new PostgresAuthStore(pool), sources = new PostgresContributionStore(pool), inference = new PostgresInferenceStore(pool);
      const initial = await store.list(owner);
      const grammar = { version: 1, runs: [{ id: crypto.randomUUID(), requestedBy: owner, status: "complete", output: { title: "Saved private lesson" } }] };
      await pool.query("INSERT INTO dig4el_grammar (project_id,state) VALUES ($1,$2)", [second, JSON.stringify(grammar)]);
      const grammarOnly = (await store.list(owner)).find((project) => project.id === second)!;
      expect(grammarOnly).toMatchObject({ empty: false, outputs: 0, grammarRuns: 1, grammarRunning: false });
      await expect(store.execute(action("deleteEmpty", [initial.find((project) => project.id === second)!]), owner, "stale-grammar")).rejects.toBeInstanceOf(MaintenanceConflictError);
      await expect(store.execute(action("deleteEmpty", [grammarOnly]), owner, "nonempty-grammar")).rejects.toBeInstanceOf(MaintenanceConflictError);
      const pair = newSource("pairs", "Tahitian", "Pair"), doc = newSource("documents", "Tahitian", "Document"), dcq = newSource("questionnaires", "Tahitian", "DCQ");
      for (const source of [pair, doc, dcq]) await sources.put(first, source, 0, owner);
      await expect(store.execute(action("deleteEmpty", initial), owner, "stale")).rejects.toBeInstanceOf(MaintenanceConflictError);
      expect(await store.list(owner)).toHaveLength(2);
      const firstSnapshot = (await store.list(owner)).find((project) => project.id === first)!;
      await store.execute(action("resetPairs", [firstSnapshot]), owner, "reset");
      expect((await sources.list(first)).map((source) => source.kind).sort()).toEqual(["documents", "questionnaires"]);
      expect((await pool.query("SELECT action FROM dig4el_contribution_audit WHERE source_id = $1 ORDER BY version", [pair.id])).rows).toEqual([{ action: "save" }, { action: "delete" }]);

      const state = { ...emptyInferenceState(), version: 1, corrections: { parameter: "value" }, run: { id: "run", status: "review" } };
      await pool.query("INSERT INTO dig4el_inference (project_id,state) VALUES ($1,$2)", [first, JSON.stringify(state)]);
      await pool.query("INSERT INTO dig4el_inference_audit (project_id,actor_id,action,state) VALUES ($1,$2,'complete',$3)", [first, owner, JSON.stringify(state)]);
      await pool.query("INSERT INTO dig4el_grammar (project_id,state) VALUES ($1,$2)", [first, JSON.stringify(grammar)]);
      await store.execute(action("resetOutputs", [(await store.list(owner)).find((project) => project.id === first)!]), owner, "outputs");
      expect((await pool.query("SELECT state FROM dig4el_inference WHERE project_id=$1", [first])).rows[0].state).toEqual({ ...state, version: 2, run: null });
      expect((await pool.query("SELECT state FROM dig4el_grammar WHERE project_id=$1", [first])).rows[0].state).toEqual(grammar);
      await store.execute(action("deleteProject", [(await store.list(owner)).find((project) => project.id === first)!]), owner, "delete");
      expect((await pool.query("SELECT state FROM dig4el_grammar WHERE project_id=$1", [first])).rows).toHaveLength(0);
      expect(await auth.findLanguageProject(first)).toBeNull();
      expect((await auth.listAccessibleLanguageProjects(owner, true)).map(({ project }) => project.id)).toEqual([second]);
      expect((await auth.listAccessibleLanguageProjects(owner, false)).map(({ project }) => project.id)).toEqual([second]);
      expect((await auth.listAdministrativeUsers())[0].caretakerProjectIds).toEqual([second]);
      expect((await pool.query("SELECT * FROM dig4el_inference_audit WHERE project_id=$1", [first])).rows).toHaveLength(1);
      expect((await pool.query("SELECT * FROM dig4el_contribution_audit WHERE project_id=$1", [first])).rows).toHaveLength(6);
      expect((await pool.query("SELECT * FROM dig4el_maintenance_audit WHERE project_id=$1", [first])).rows).toHaveLength(3);
      await expect(pool.query("DELETE FROM dig4el_maintenance_audit")).rejects.toThrow("immutable history");
      await expect(sources.put(first, newSource("pairs", "Tahitian", "Late save"), 0, owner)).rejects.toThrow("no longer available");
      await expect(inference.transact(first, false, (current) => ({ state: current, value: null }))).rejects.toThrow();
      await expect(pool.query("INSERT INTO dig4el_language_project_memberships (project_id,user_id,role,caretaker) VALUES ($1,$2,'reader',false)", [first, owner])).rejects.toThrow("no longer available");
      await expect(store.execute(action("deleteEmpty", await store.list(owner)), owner, "still-not-empty")).rejects.toBeInstanceOf(MaintenanceConflictError);
      await store.execute(action("deleteProject", await store.list(owner)), owner, "delete-grammar-space");
      expect(await store.list(owner)).toEqual([]);
    } finally {
      await pool.query("SET search_path TO public").catch(() => undefined);
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      await pool.end();
    }
  });
});
