import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { authSecurityOptions } from "./auth-policy";
import { AdminRequiredError, MemberRequiredError, requireMember } from "./members";
import {
  addMember,
  deactivateMember,
  listMembers,
  type MemberListStore,
  type MemberRow,
} from "./member-records";

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "member-records.ts"), "utf8");

function memoryStore(
  seed: MemberRow[] = [],
  options?: { sessionsByEmail?: Map<string, string[]>; usersByEmail?: Map<string, string> },
): MemberListStore & {
  rows: Map<string, MemberRow>;
  sessionsByEmail: Map<string, string[]>;
  usersByEmail: Map<string, string>;
} {
  const rows = new Map(seed.map((row) => [row.email, { ...row }]));
  const sessionsByEmail = options?.sessionsByEmail ?? new Map<string, string[]>();
  const usersByEmail = options?.usersByEmail ?? new Map<string, string>();
  return {
    rows,
    sessionsByEmail,
    usersByEmail,
    async list() {
      return [...rows.values()].sort((left, right) => left.email.localeCompare(right.email));
    },
    async find(email) {
      const row = rows.get(email);
      return row ? { ...row } : null;
    },
    async insertActive(email) {
      if (rows.has(email)) throw new Error("duplicate");
      rows.set(email, { email, active: true });
    },
    async setActive(email, active) {
      const row = rows.get(email);
      if (!row) throw new Error("missing");
      rows.set(email, { email, active });
    },
    async deactivate(email) {
      const row = rows.get(email);
      if (!row) throw new Error("missing");
      rows.set(email, { email, active: false });
      // User row stays; only sessions for that account are cleared.
      sessionsByEmail.set(email, []);
    },
  };
}

const adminSession = async () => ({ email: "keeper@example.com", userId: "admin-1" });
const memberSession = async () => ({ email: "member@example.com", userId: "user-1" });
const activeStore = { isActive: async () => true };

describe("listMembers", () => {
  test("list reads and writes call requireAdmin before touching the store", () => {
    for (const name of ["listMembers", "addMember", "deactivateMember"] as const) {
      const start = source.indexOf(`export async function ${name}`);
      expect(start).toBeGreaterThanOrEqual(0);
      const nextExport = source.indexOf("\nexport ", start + 1);
      const body = source.slice(start, nextExport === -1 ? undefined : nextExport);
      const adminAt = body.indexOf("await requireAdmin(");
      const storeAt = body.indexOf("options?.store ?? dbMemberListStore");
      expect(adminAt).toBeGreaterThanOrEqual(0);
      expect(storeAt).toBeGreaterThan(adminAt);
    }
  });

  test("requires an admin session before reading the list", async () => {
    const store = memoryStore([{ email: "a@example.com", active: true }]);
    await expect(
      listMembers({
        readSession: memberSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).rejects.toBeInstanceOf(AdminRequiredError);

    await expect(
      listMembers({
        readSession: async () => null,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("returns every membership row for the admin, sorted by email", async () => {
    const store = memoryStore([
      { email: "zoe@example.com", active: false },
      { email: "ada@example.com", active: true },
    ]);
    await expect(
      listMembers({
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({
      status: "ready",
      members: [
        { email: "ada@example.com", active: true },
        { email: "zoe@example.com", active: false },
      ],
    });
  });
});

describe("addMember", () => {
  test("requires admin and stores a normalized active email", async () => {
    const store = memoryStore();
    await expect(
      addMember(" New.Rider@Example.com ", {
        readSession: memberSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).rejects.toBeInstanceOf(AdminRequiredError);

    await expect(
      addMember(" New.Rider@Example.com ", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "added", email: "new.rider@example.com" });
    expect(store.rows.get("new.rider@example.com")).toEqual({
      email: "new.rider@example.com",
      active: true,
    });
  });

  test("reactivates an inactive row for the same address", async () => {
    const store = memoryStore([{ email: "gone@example.com", active: false }]);
    await expect(
      addMember("gone@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "reactivated", email: "gone@example.com" });
    expect(store.rows.get("gone@example.com")?.active).toBe(true);
  });

  test("leaves an already-active row alone", async () => {
    const store = memoryStore([{ email: "rider@example.com", active: true }]);
    await expect(
      addMember("rider@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "already-active", email: "rider@example.com" });
  });

  test("rejects an address that is not an email", async () => {
    const store = memoryStore();
    await expect(
      addMember("not-an-email", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "invalid", message: "Enter an email address." });
    expect(store.rows.size).toBe(0);
  });
});

describe("deactivateMember", () => {
  test("requires admin and marks the address inactive", async () => {
    const store = memoryStore([{ email: "rider@example.com", active: true }]);
    await expect(
      deactivateMember("rider@example.com", {
        readSession: memberSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).rejects.toBeInstanceOf(AdminRequiredError);

    await expect(
      deactivateMember(" Rider@Example.com ", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "deactivated", email: "rider@example.com" });
    expect(store.rows.get("rider@example.com")?.active).toBe(false);
  });

  test("sets active=false and deletes that user's sessions in one write", async () => {
    const store = memoryStore([{ email: "rider@example.com", active: true }], {
      sessionsByEmail: new Map([
        ["rider@example.com", ["sess-phone", "sess-laptop"]],
        ["other@example.com", ["sess-other"]],
      ]),
      usersByEmail: new Map([
        ["rider@example.com", "user-rider"],
        ["other@example.com", "user-other"],
      ]),
    });

    await expect(
      deactivateMember("rider@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "deactivated", email: "rider@example.com" });

    expect(store.rows.get("rider@example.com")).toEqual({
      email: "rider@example.com",
      active: false,
    });
    expect(store.sessionsByEmail.get("rider@example.com")).toEqual([]);
    expect(store.sessionsByEmail.get("other@example.com")).toEqual(["sess-other"]);
    // User identity stays so ratings and attributions keep pointing at it.
    expect(store.usersByEmail.get("rider@example.com")).toBe("user-rider");
  });

  test("deactivates an address with no account yet without inventing a user", async () => {
    const store = memoryStore([{ email: "invitee@example.com", active: true }], {
      sessionsByEmail: new Map(),
      usersByEmail: new Map(),
    });

    await expect(
      deactivateMember("invitee@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "deactivated", email: "invitee@example.com" });

    expect(store.rows.get("invitee@example.com")?.active).toBe(false);
    expect(store.usersByEmail.has("invitee@example.com")).toBe(false);
    expect(store.sessionsByEmail.get("invitee@example.com")).toEqual([]);
  });

  test("after deactivate, requireMember fails so the next club request reaches only /login", async () => {
    const store = memoryStore([{ email: "rider@example.com", active: true }], {
      sessionsByEmail: new Map([["rider@example.com", ["sess-1"]]]),
      usersByEmail: new Map([["rider@example.com", "user-rider"]]),
    });

    await deactivateMember("rider@example.com", {
      readSession: adminSession,
      memberStore: activeStore,
      allowlisted: "keeper@example.com",
      store,
    });

    // Sessions are gone — nothing to renew.
    expect(store.sessionsByEmail.get("rider@example.com")).toEqual([]);

    // Even a stale cookie with a user id fails the membership re-check.
    await expect(
      requireMember(async () => ({ email: "rider@example.com", userId: "user-rider" }), {
        isActive: async (email) => store.rows.get(email)?.active === true,
      }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("reactivating the same email restores membership for the same user row", async () => {
    const store = memoryStore([{ email: "rider@example.com", active: true }], {
      sessionsByEmail: new Map([["rider@example.com", ["sess-old"]]]),
      usersByEmail: new Map([["rider@example.com", "user-rider"]]),
    });

    await deactivateMember("rider@example.com", {
      readSession: adminSession,
      memberStore: activeStore,
      allowlisted: "keeper@example.com",
      store,
    });
    await expect(
      addMember("rider@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "reactivated", email: "rider@example.com" });

    expect(store.rows.get("rider@example.com")?.active).toBe(true);
    expect(store.usersByEmail.get("rider@example.com")).toBe("user-rider");
    await expect(
      requireMember(async () => ({ email: "rider@example.com", userId: "user-rider" }), {
        isActive: async (email) => store.rows.get(email)?.active === true,
      }),
    ).resolves.toEqual({ email: "rider@example.com", userId: "user-rider" });
  });

  test("refuses deactivating RECORD_KEEPER_EMAIL even when the UI is bypassed", async () => {
    const store = memoryStore([{ email: "keeper@example.com", active: true }], {
      sessionsByEmail: new Map([["keeper@example.com", ["sess-admin"]]]),
    });
    let deactivateCalls = 0;
    const guarded: MemberListStore = {
      ...store,
      async deactivate(email, now) {
        deactivateCalls += 1;
        return store.deactivate(email, now);
      },
    };

    await expect(
      deactivateMember("keeper@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store: guarded,
      }),
    ).resolves.toEqual({
      status: "refused",
      message: "The admin email cannot be removed from the list.",
    });
    expect(store.rows.get("keeper@example.com")?.active).toBe(true);
    expect(store.sessionsByEmail.get("keeper@example.com")).toEqual(["sess-admin"]);
    expect(deactivateCalls).toBe(0);
  });

  test("refuses the admin address after normalizing case and whitespace", async () => {
    const store = memoryStore([{ email: "keeper@example.com", active: true }]);
    await expect(
      deactivateMember("  Keeper@Example.com ", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({
      status: "refused",
      message: "The admin email cannot be removed from the list.",
    });
    expect(store.rows.get("keeper@example.com")?.active).toBe(true);
  });

  test("still deactivates other member emails after an admin refusal check", async () => {
    const store = memoryStore([
      { email: "keeper@example.com", active: true },
      { email: "rider@example.com", active: true },
    ]);
    await expect(
      deactivateMember("rider@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "deactivated", email: "rider@example.com" });
    expect(store.rows.get("rider@example.com")?.active).toBe(false);
    expect(store.rows.get("keeper@example.com")?.active).toBe(true);
  });

  test("admin refusal is a server check next to requireAdmin, not only UI", () => {
    expect(source).toContain("await requireAdmin(");
    expect(source).toContain("isRecordKeeperEmail(email, allowlisted)");
    expect(source).toContain("The admin email cannot be removed from the list.");
    expect(source).toMatch(/if \(isRecordKeeperEmail\(email, allowlisted\)\) \{\s*return \{ status: "refused"/);
  });

  test("reports a missing address without writing", async () => {
    const store = memoryStore();
    await expect(
      deactivateMember("missing@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({
      status: "missing",
      message: "That email is not on the list.",
    });
  });

  test("db deactivate commits membership flip and session delete together and never deletes the user", () => {
    expect(source).toContain("transaction");
    expect(source).toContain(".delete(session)");
    expect(source).toContain("eq(session.userId, userId)");
    expect(source).not.toMatch(/\.delete\(\s*user\s*\)/);
    expect(source).toContain("active: false");
  });

  test("deactivating an email and adding a different email creates a separate membership without touching the prior user", async () => {
    const store = memoryStore([{ email: "old@example.com", active: true }], {
      sessionsByEmail: new Map([["old@example.com", ["sess-old"]]]),
      usersByEmail: new Map([["old@example.com", "user-old"]]),
    });

    await deactivateMember("old@example.com", {
      readSession: adminSession,
      memberStore: activeStore,
      allowlisted: "keeper@example.com",
      store,
    });
    await expect(
      addMember("new@example.com", {
        readSession: adminSession,
        memberStore: activeStore,
        allowlisted: "keeper@example.com",
        store,
      }),
    ).resolves.toEqual({ status: "added", email: "new@example.com" });

    expect(store.rows.get("old@example.com")).toEqual({ email: "old@example.com", active: false });
    expect(store.rows.get("new@example.com")).toEqual({ email: "new@example.com", active: true });
    expect(store.rows.size).toBe(2);
    expect(store.usersByEmail.get("old@example.com")).toBe("user-old");
    expect(store.usersByEmail.has("new@example.com")).toBe(false);
    await expect(
      requireMember(async () => ({ email: "old@example.com", userId: "user-old" }), {
        isActive: async (email) => store.rows.get(email)?.active === true,
      }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("exposes no admin write that renames members.email or user.email", () => {
    expect(source).not.toMatch(/\.update\(\s*user\s*\)/);
    expect(source).not.toMatch(/\.set\(\s*\{[^}]*\bemail\b/);
    expect(source).not.toMatch(/import\s*\{[^}]*\baccount\b/);
    const exportedFunctions = [...source.matchAll(/export (?:async )?function (\w+)/g)].map((match) => match[1]);
    expect(exportedFunctions).toEqual(["listMembers", "addMember", "deactivateMember", "dbMemberListStore"]);

    const actionsSource = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../app/edit/member-actions.ts"),
      "utf8",
    );
    const exportedActions = [...actionsSource.matchAll(/export (?:async )?function (\w+)/g)].map((match) => match[1]);
    expect(exportedActions).toEqual(["addMemberAction", "deactivateMemberAction"]);
  });

  test("cookie cache stays off so membership is re-checked from Postgres", () => {
    const security = authSecurityOptions({
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    });
    expect(security.session.cookieCache.enabled).toBe(false);
  });
});
