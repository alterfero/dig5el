import { describe, expect, it } from "vitest";
import { LocalAuthService } from "../../../server/auth/local-auth-service";
import { AuthRateLimiter } from "../../../server/auth/rate-limit";
import { SessionManager } from "../../../server/auth/session-manager";
import { hashPassword } from "../../../server/auth/passwords";
import { mintAuthActionToken, hashAuthActionToken } from "../../../server/auth/action-tokens";
import { isolatedPostgresFixture } from "./isolated-postgres-fixture";

describe.skipIf(!process.env.DATABASE_URL)("PostgreSQL account details and initial caretaker assignments", () => {
  it("creates profile, setup token and caretaker access in one transaction and rolls back invalid requests", async () => {
    const fixture = await isolatedPostgresFixture();
    const { pool, store, ownerId } = fixture;
    try {
      const now = new Date(), first = crypto.randomUUID(), second = crypto.randomUUID();
      for (const [id, name] of [[first, "First"], [second, "Second"]]) await store.createLanguageProject({ id, name, languageKey: `catalog:${name}`, actorUserId: ownerId, now, requestId: "create-space" });
      const secret = Buffer.alloc(32, 7), service = new LocalAuthService({ store, limiter: new AuthRateLimiter(store, secret), sessions: new SessionManager(store, secret) });
      const created = await service.createPendingAccount({ actorUserId: ownerId, email: "New@Example.test", displayName: "  Teva  ", caretakerProjectIds: [first, second], requestId: "provision" });
      expect(created.user).toMatchObject({ email: "new@example.test", displayName: "Teva", status: "pending_activation" });
      expect((await store.listAdministrativeUsers()).find((user) => user.id === created.user.id)).toMatchObject({ displayName: "Teva", failedLoginAttempts: 0, caretakerProjectIds: [first, second].sort() });
      for (const projectId of [first, second]) expect(await store.findProjectMembership(projectId, created.user.id)).toMatchObject({ role: "writer", caretaker: true });
      const tokens = (await pool.query("SELECT token_hash FROM dig4el_auth_action_tokens WHERE user_id=$1", [created.user.id])).rows;
      expect(tokens).toEqual([{ token_hash: hashAuthActionToken("account_registration", created.setupToken.token) }]);
      expect((await pool.query("SELECT * FROM dig4el_auth_account_audit WHERE target_user_id=$1", [created.user.id])).rows).toHaveLength(2);
      expect((await pool.query("SELECT * FROM dig4el_permission_audit WHERE target_user_id=$1", [created.user.id])).rows).toHaveLength(2);
      expect(JSON.stringify(await store.listAdministrativeUsers())).not.toContain(created.setupToken.token);

      for (const invalid of [
        { displayName: " " }, { displayName: "bad\u0000name" }, { displayName: "x".repeat(161) },
        { caretakerProjectIds: [first, first] }, { caretakerProjectIds: ["invalid"] }, { caretakerProjectIds: [crypto.randomUUID()] },
      ]) {
        await expect(service.createPendingAccount({ actorUserId: ownerId, email: "invalid@example.test", displayName: "Valid", caretakerProjectIds: [first], requestId: "invalid", ...invalid })).rejects.toThrow();
        expect(await store.findUserByEmail("invalid@example.test")).toBeNull();
      }
      await pool.query("UPDATE dig4el_language_projects SET deleted_at=now() WHERE id=$1", [second]);
      await expect(service.createPendingAccount({ actorUserId: ownerId, email: "deleted-space@example.test", displayName: "Valid", caretakerProjectIds: [second], requestId: "deleted-space" })).rejects.toThrow();
      expect(await store.findUserByEmail("deleted-space@example.test")).toBeNull();

      // Bypass service validation to force a SQL error after user and token
      // insertion and the first assignment, proving the store transaction.
      const doomedId = crypto.randomUUID(), minted = mintAuthActionToken("account_registration", doomedId, ownerId, now);
      await expect(store.createPendingAccountWithRegistrationToken({ action: minted.stored, actorUserId: ownerId, email: "rollback@example.test", displayName: "Rollback", id: doomedId, now, caretakerProjectIds: [first, first], requestId: "rollback" })).rejects.toThrow();
      expect(await store.findUserById(doomedId)).toBeNull();
      expect((await pool.query("SELECT * FROM dig4el_auth_action_tokens WHERE user_id=$1", [doomedId])).rows).toEqual([]);
      expect((await pool.query("SELECT * FROM dig4el_language_project_memberships WHERE user_id=$1", [doomedId])).rows).toEqual([]);
      expect((await pool.query("SELECT * FROM dig4el_permission_audit WHERE target_user_id=$1", [doomedId])).rows).toEqual([]);
      expect((await pool.query("SELECT * FROM dig4el_auth_account_audit WHERE target_user_id=$1", [doomedId])).rows).toEqual([]);
    } finally { await fixture.close(); }
  });

  it("increments failed-login counters atomically and resets them after successful password sign-in", async () => {
    const fixture = await isolatedPostgresFixture();
    const { pool, store } = fixture;
    try {
      const id = crypto.randomUUID(), password = "test-password-appropriate-length", now = new Date();
      await store.createUser({ id, email: "signin@example.test", now, status: "active", passwordHash: await hashPassword(password) });
      const secret = Buffer.alloc(32, 8), service = new LocalAuthService({ store, limiter: new AuthRateLimiter(store, secret), sessions: new SessionManager(store, secret) });
      await expect(service.login({ email: "signin@example.test", password: "wrong-password", ip: "127.0.0.1" })).rejects.toThrow();
      expect((await store.listAdministrativeUsers()).find((user) => user.id === id)?.failedLoginAttempts).toBe(1);
      await Promise.all(Array.from({ length: 12 }, () => store.recordLoginAttempt(id, false)));
      expect((await store.findUserById(id))?.failedLoginAttempts).toBe(13);
      await service.login({ email: "signin@example.test", password, ip: "127.0.0.1" });
      expect((await store.findUserById(id))?.failedLoginAttempts).toBe(0);
      await pool.query("UPDATE dig4el_auth_users SET failed_login_attempts=2147483647 WHERE id=$1", [id]);
      await store.recordLoginAttempt(id, false);
      expect((await store.findUserById(id))?.failedLoginAttempts).toBe(2147483647);
    } finally { await fixture.close(); }
  });
});
