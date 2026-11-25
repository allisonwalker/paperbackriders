import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";
import { account, authTables, session, user, verification } from "./auth-schema";

describe("auth tables", () => {
  test("stores the session in Postgres and keeps auth tables separate from members", () => {
    expect(getTableName(user)).toBe("user");
    expect(getTableName(session)).toBe("session");
    expect(getTableName(account)).toBe("account");
    expect(getTableName(verification)).toBe("verification");
    expect(Object.keys(authTables).sort()).toEqual(["account", "session", "user", "verification"]);
    expect(Object.keys(authTables)).not.toContain("members");
    expect(Object.keys(getTableColumns(session))).toContain("token");
    expect(Object.keys(getTableColumns(user))).toEqual(
      expect.arrayContaining(["id", "name", "firstName", "lastName", "email"]),
    );
  });

  test("refuses to store a password", () => {
    const dialect = new PgDialect();
    const checks = getTableConfig(account).checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));
    const password = checks.find((constraint) => constraint.name === "account_password_unused");
    expect(password?.sql).toContain("password");
    expect(password?.sql.toLowerCase()).toContain("is null");
  });

  test("requires first and last name on the user row", () => {
    const dialect = new PgDialect();
    const checks = getTableConfig(user).checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));
    expect(checks.find((constraint) => constraint.name === "user_first_name_present")?.sql).toContain("first_name");
    expect(checks.find((constraint) => constraint.name === "user_last_name_present")?.sql).toContain("last_name");
  });
});
