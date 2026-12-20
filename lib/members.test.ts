import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { members } from "./db/schema";
import { user } from "./db/auth-schema";
import {
  AdminRequiredError,
  MemberRequiredError,
  ensureRecordKeeperMember,
  memberDisplayName,
  namesForAccount,
  requireAdmin,
  requireMember,
} from "./members";

describe("members table", () => {
  test("stores a normalized email as the primary key with an active flag", () => {
    expect(getTableName(members)).toBe("members");
    expect(Object.keys(getTableColumns(members))).toEqual(["email", "active", "createdAt", "updatedAt"]);

    const dialect = new PgDialect();
    const config = getTableConfig(members);
    const checks = config.checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));

    expect(config.foreignKeys).toEqual([]);
    expect(checks.find((constraint) => constraint.name === "members_email_normalized")?.sql).toContain("lower");
    expect(checks.find((constraint) => constraint.name === "members_email_has_at")?.sql).toContain("@");
  });

  test("is independent of the Better Auth user table so deactivating keeps both rows", () => {
    expect(getTableConfig(members).foreignKeys).toEqual([]);
    expect(getTableName(user)).toBe("user");
    expect(Object.keys(getTableColumns(members))).not.toContain("userId");
    expect(Object.keys(getTableColumns(user))).toContain("firstName");
    expect(Object.keys(getTableColumns(user))).toContain("lastName");
  });
});

describe("namesForAccount", () => {
  test("keeps first and last name and writes name as those two with a space", () => {
    expect(namesForAccount({ firstName: " Ada ", lastName: " Lovelace " })).toEqual({
      firstName: "Ada",
      lastName: "Lovelace",
      name: "Ada Lovelace",
    });
    expect(memberDisplayName("Ada", "Lovelace")).toBe("Ada Lovelace");
  });

  test("splits a display name when first and last are missing", () => {
    expect(namesForAccount({ name: "Ada Lovelace" })).toEqual({
      firstName: "Ada",
      lastName: "Lovelace",
      name: "Ada Lovelace",
    });
    expect(namesForAccount({ name: "Cher", email: "cher@example.com" })).toEqual({
      firstName: "Cher",
      lastName: "Cher",
      name: "Cher Cher",
    });
  });
});

describe("requireMember", () => {
  test("fails closed with no session", async () => {
    await expect(
      requireMember(async () => null, { isActive: async () => true }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("fails closed when the session has no user id", async () => {
    await expect(
      requireMember(async () => ({ email: "member@example.com", userId: "" }), {
        isActive: async () => true,
      }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("fails closed when there is no active membership", async () => {
    await expect(
      requireMember(async () => ({ email: "member@example.com", userId: "user-1" }), {
        isActive: async () => false,
      }),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("fails closed when membership is inactive even if a session exists", async () => {
    const store = {
      async isActive(email: string) {
        return email === "gone@example.com" ? false : true;
      },
    };
    await expect(
      requireMember(async () => ({ email: "gone@example.com", userId: "user-2" }), store),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("returns the normalized email and user id for an active member", async () => {
    await expect(
      requireMember(async () => ({ email: " Member@Example.com ", userId: "user-3" }), {
        isActive: async (email) => email === "member@example.com",
      }),
    ).resolves.toEqual({ email: "member@example.com", userId: "user-3" });
  });
});

describe("requireAdmin", () => {
  test("succeeds only for an active member whose email matches RECORD_KEEPER_EMAIL", async () => {
    const store = { isActive: async () => true };
    await expect(
      requireAdmin(
        async () => ({ email: "keeper@example.com", userId: "admin-1" }),
        store,
        "keeper@example.com",
      ),
    ).resolves.toEqual({ email: "keeper@example.com", userId: "admin-1" });

    await expect(
      requireAdmin(
        async () => ({ email: "member@example.com", userId: "user-4" }),
        store,
        "keeper@example.com",
      ),
    ).rejects.toBeInstanceOf(AdminRequiredError);
  });

  test("still fails closed when the allowlisted address is inactive", async () => {
    await expect(
      requireAdmin(
        async () => ({ email: "keeper@example.com", userId: "admin-2" }),
        { isActive: async () => false },
        "keeper@example.com",
      ),
    ).rejects.toBeInstanceOf(MemberRequiredError);
  });

  test("admin check is email === RECORD_KEEPER_EMAIL, not a mutable role field", () => {
    const gate = readFileSync(new URL("./members.ts", import.meta.url), "utf8");
    expect(gate).toContain("isRecordKeeperEmail(member.email, allowlisted)");
    expect(gate).toContain("process.env.RECORD_KEEPER_EMAIL");
    expect(gate).not.toMatch(/\brole\b/);
    expect(Object.keys(getTableColumns(members))).not.toContain("role");
  });
});

describe("ensureRecordKeeperMember", () => {
  test("inserts only the allowlisted address when missing", async () => {
    const inserted: string[] = [];
    const result = await ensureRecordKeeperMember("  Keeper@Example.com ", {
      insertRecordKeeperIfAbsent: async (email) => {
        inserted.push(email);
        return "inserted";
      },
    });
    expect(result).toBe("inserted");
    expect(inserted).toEqual(["keeper@example.com"]);
  });

  test("does not insert when the allowlisted address is unset", async () => {
    let called = false;
    const result = await ensureRecordKeeperMember("  ", {
      insertRecordKeeperIfAbsent: async () => {
        called = true;
        return "inserted";
      },
    });
    expect(result).toBe("skipped");
    expect(called).toBe(false);
  });

  test("does not reactivate an existing row on boot", async () => {
    const rows = new Map<string, { active: boolean }>([["keeper@example.com", { active: false }]]);
    const result = await ensureRecordKeeperMember("keeper@example.com", {
      insertRecordKeeperIfAbsent: async (email) => {
        if (rows.has(email)) return "exists";
        rows.set(email, { active: true });
        return "inserted";
      },
    });
    expect(result).toBe("exists");
    expect(rows.get("keeper@example.com")).toEqual({ active: false });
  });

  test("never inserts an address other than the allowlist", async () => {
    const inserted: string[] = [];
    await ensureRecordKeeperMember("keeper@example.com", {
      insertRecordKeeperIfAbsent: async (email) => {
        inserted.push(email);
        return "inserted";
      },
    });
    expect(inserted).toEqual(["keeper@example.com"]);
    expect(inserted).not.toContain("other@example.com");
  });
});

describe("membership migration and cookie cache", () => {
  test("migration adds members and user name columns without dropping rows", () => {
    const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    const sql = readFileSync(new URL("../drizzle/0006_blue_talkback.sql", import.meta.url), "utf8");

    expect(journal.entries.map((entry) => entry.tag)).toContain("0006_blue_talkback");
    expect(sql).toContain('CREATE TABLE "members"');
    expect(sql).toContain('"active" boolean NOT NULL');
    expect(sql).toContain('ADD COLUMN "first_name"');
    expect(sql).toContain('ADD COLUMN "last_name"');
    expect(sql).toContain("UPDATE \"user\"");
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain('DELETE FROM "user"');
    expect(sql).not.toContain('DELETE FROM "members"');
  });

  test("boot instrumentation ensures the record keeper member and stays on Node", () => {
    const source = readFileSync(new URL("../instrumentation.ts", import.meta.url), "utf8");
    expect(source).toContain("ensureRecordKeeperMember");
    expect(source).toContain('NEXT_RUNTIME !== "nodejs"');
  });
});
