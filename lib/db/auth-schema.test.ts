import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";
import { account, authTables, rateLimit, session, user, verification } from "./auth-schema";

describe("auth tables", () => {
  test("stores the session in Postgres and keeps auth tables separate from members", () => {
    expect(getTableName(user)).toBe("user");
    expect(getTableName(session)).toBe("session");
    expect(getTableName(account)).toBe("account");
    expect(getTableName(verification)).toBe("verification");
    expect(getTableName(rateLimit)).toBe("rate_limit");
    expect(Object.keys(authTables).sort()).toEqual(["account", "session", "user", "verification"]);
    expect(Object.keys(authTables)).not.toContain("members");
    expect(Object.keys(getTableColumns(session))).toContain("token");
    expect(Object.keys(getTableColumns(rateLimit))).toEqual(["key", "count", "lastRequest"]);
    expect(Object.keys(getTableColumns(user))).toEqual(
      expect.arrayContaining(["id", "name", "firstName", "lastName", "email"]),
    );
  });

  test("migrates the rate_limit table for Better Auth's Postgres limiter", () => {
    const migrations = path.resolve(import.meta.dirname, "../../drizzle");
    const creates = readdirSync(migrations)
      .filter((file) => file.endsWith(".sql"))
      .filter((file) => readFileSync(path.join(migrations, file), "utf8").includes('CREATE TABLE "rate_limit"'));
    expect(creates).toEqual(["0008_auth_rate_limit.sql"]);
  });

  test("lets the account row hold the password hash", () => {
    const names = getTableConfig(account).checks.map((constraint) => constraint.name);
    expect(names).not.toContain("account_password_unused");
    expect(getTableColumns(account).password.notNull).toBe(false);

    const migrations = path.resolve(import.meta.dirname, "../../drizzle");
    const drops = readdirSync(migrations)
      .filter((file) => file.endsWith(".sql"))
      .filter((file) =>
        readFileSync(path.join(migrations, file), "utf8").includes(
          'ALTER TABLE "account" DROP CONSTRAINT "account_password_unused"',
        ),
      );
    expect(drops).toEqual(["0007_account_password_hash.sql"]);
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
