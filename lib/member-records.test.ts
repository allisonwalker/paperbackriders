import { describe, expect, test } from "vitest";
import { AdminRequiredError, MemberRequiredError } from "./members";
import {
  addMember,
  deactivateMember,
  listMembers,
  type MemberListStore,
  type MemberRow,
} from "./member-records";

function memoryStore(seed: MemberRow[] = []): MemberListStore & { rows: Map<string, MemberRow> } {
  const rows = new Map(seed.map((row) => [row.email, { ...row }]));
  return {
    rows,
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
  };
}

const adminSession = async () => ({ email: "keeper@example.com", userId: "admin-1" });
const memberSession = async () => ({ email: "member@example.com", userId: "user-1" });
const activeStore = { isActive: async () => true };

describe("listMembers", () => {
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

  test("refuses deactivating the admin email even when the UI is bypassed", async () => {
    const store = memoryStore([{ email: "keeper@example.com", active: true }]);
    await expect(
      deactivateMember("keeper@example.com", {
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
});
