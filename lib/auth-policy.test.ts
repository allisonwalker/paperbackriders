import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { getCookies } from "better-auth/cookies";
import type { BetterAuthOptions } from "better-auth";
import { describe, expect, test } from "vitest";
import { hashPassword } from "better-auth/crypto";
import {
  AUTH_BASE_PATH,
  CLOSED_AUTH_PATHS,
  OPEN_AUTH_ROUTES,
  SESSION_MAX_AGE_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
  SIGN_IN_RATE_LIMIT,
  allowUserCreate,
  allowUserUpdate,
  assertServerOnlyAuthEnv,
  REQUEST_HOSTS,
  authBaseURL,
  authSecurityOptions,
  isOpenAuthRoute,
  isRecordKeeperEmail,
  redactAuthText,
  requireAuthSecret,
  resolveAuthBaseURL,
  safeAuthLog,
  sessionCookieAttributes,
} from "./auth-policy";

const keeper = "Keeper@Example.com";

describe("record keeper allowlist", () => {
  test("matches only the allowlisted address, ignoring case and surrounding space", () => {
    expect(isRecordKeeperEmail("  keeper@example.com ", keeper)).toBe(true);
    expect(isRecordKeeperEmail("someone@example.com", keeper)).toBe(false);
    expect(isRecordKeeperEmail("", keeper)).toBe(false);
    expect(isRecordKeeperEmail("keeper@example.com", "  ")).toBe(false);
    expect(isRecordKeeperEmail("keeper@example.com", undefined)).toBe(false);
  });

  test("creates a user only for the allowlisted address", () => {
    expect(allowUserCreate({ email: "keeper@example.com" }, keeper)).toBe(true);
    expect(allowUserCreate({ email: "member@example.com" }, keeper)).toBe(false);
    expect(allowUserCreate({}, keeper)).toBe(false);
  });

  test("refuses an update that changes the email away from the allowlist", () => {
    expect(allowUserUpdate({}, keeper)).toBe(true);
    expect(allowUserUpdate({ email: "keeper@example.com" }, keeper)).toBe(true);
    expect(allowUserUpdate({ email: "other@example.com" }, keeper)).toBe(false);
  });
});

describe("open auth routes", () => {
  const url = (path: string) => `https://club.example${AUTH_BASE_PATH}${path}`;

  test("only password sign-in is reachable over HTTP", () => {
    expect(OPEN_AUTH_ROUTES).toEqual([{ method: "POST", path: "/sign-in/email" }]);
    expect(isOpenAuthRoute("POST", url("/sign-in/email"))).toBe(true);
    expect(isOpenAuthRoute("post", url("/sign-in/email?x=1"))).toBe(true);
  });

  test("refuses takeover, mailbox-link, and parameter routes", () => {
    for (const path of [
      "/sign-up/email",
      "/sign-in/social",
      "/sign-in/magic-link",
      "/magic-link/verify",
      "/callback/google",
      "/link-social",
      "/change-email",
      "/change-password",
      "/delete-user",
      "/delete-user/callback",
      "/request-password-reset",
      "/reset-password",
      "/reset-password/some-token",
      "/verify-email",
      "/send-verification-email",
      "/update-user",
      "/get-session",
    ]) {
      expect(isOpenAuthRoute("POST", url(path)), path).toBe(false);
      expect(isOpenAuthRoute("GET", url(path)), path).toBe(false);
    }
  });

  test("does not open sign-in by another method, spelling, or prefix", () => {
    expect(isOpenAuthRoute("GET", url("/sign-in/email"))).toBe(false);
    expect(isOpenAuthRoute("POST", url("/sign-in/email/"))).toBe(false);
    expect(isOpenAuthRoute("POST", url("/Sign-In/email"))).toBe(false);
    expect(isOpenAuthRoute("POST", url("/sign-in%2Femail"))).toBe(false);
    expect(isOpenAuthRoute("POST", url("/sign-in/email/../../sign-up/email"))).toBe(false);
    expect(isOpenAuthRoute("POST", "https://club.example/other/api/auth/sign-in/email")).toBe(false);
    expect(isOpenAuthRoute("POST", "https://club.example/api/authx/sign-in/email")).toBe(false);
    expect(isOpenAuthRoute("POST", "not a url")).toBe(false);
  });
});

describe("session cookie", () => {
  test("is httpOnly, Secure, and SameSite in production", () => {
    const attributes = sessionCookieAttributes("production");
    const cookies = getCookies({
      baseURL: "https://club.example",
      secret: "test-secret-test-secret-test-secret",
      advanced: {
        useSecureCookies: true,
        defaultCookieAttributes: attributes,
        crossSubDomainCookies: { enabled: false },
      },
      session: { cookieCache: { enabled: false } },
    } as BetterAuthOptions);

    expect(attributes).toEqual({ httpOnly: true, secure: true, sameSite: "lax" });
    expect(cookies.sessionToken.attributes.httpOnly).toBe(true);
    expect(cookies.sessionToken.attributes.secure).toBe(true);
    expect(cookies.sessionToken.attributes.sameSite).toBe("lax");
    expect(cookies.sessionToken.name.startsWith("__Secure-")).toBe(true);
    expect(cookies.sessionToken.attributes.domain).toBeUndefined();
  });

  test("stays httpOnly on local http without the Secure prefix", () => {
    const cookies = getCookies({
      secret: "test-secret-test-secret-test-secret",
      advanced: {
        useSecureCookies: false,
        defaultCookieAttributes: sessionCookieAttributes("development"),
      },
    } as BetterAuthOptions);

    expect(cookies.sessionToken.attributes.httpOnly).toBe(true);
    expect(cookies.sessionToken.attributes.secure).toBe(false);
    expect(cookies.sessionToken.attributes.sameSite).toBe("lax");
    expect(cookies.sessionToken.name.startsWith("__Secure-")).toBe(false);
  });
});

describe("auth configuration", () => {
  test("turns password sign-in on with sign-up off, and does not cache the session away from Postgres", () => {
    const security = authSecurityOptions({
      NODE_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
      BETTER_AUTH_URL: "https://club.example",
    });
    expect(security.baseURL).toBe("https://club.example");
    expect(security.basePath).toBe("/api/auth");
    expect(security.emailAndPassword).toEqual({
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
    });
    expect(security.session).toEqual({
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    });
    expect(SESSION_MAX_AGE_SECONDS).toBe(60 * 60 * 24 * 30);
    expect(SESSION_UPDATE_AGE_SECONDS).toBe(60 * 60 * 24);
    expect(SIGN_IN_RATE_LIMIT).toEqual({ window: 900, max: 5 });
    expect(security.rateLimit).toEqual({
      enabled: true,
      customRules: {
        "/sign-in/email": { window: 900, max: 5 },
      },
    });
    expect(security.advanced.crossSubDomainCookies.enabled).toBe(false);
    expect(security.advanced.useSecureCookies).toBe(true);
  });

  test("keeps email change, account deletion, account linking, and link sign-in off", () => {
    const security = authSecurityOptions({});
    expect(security.user.changeEmail.enabled).toBe(false);
    expect(security.user.deleteUser.enabled).toBe(false);
    expect(security.account.accountLinking.enabled).toBe(false);
    expect(security.emailVerification).toEqual({
      sendOnSignUp: false,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
    });
  });

  test("still lists the takeover routes as disabled, and not password sign-in", () => {
    for (const path of [
      "/sign-up/email",
      "/sign-in/social",
      "/link-social",
      "/change-email",
      "/change-password",
      "/delete-user",
      "/delete-user/callback",
      "/request-password-reset",
      "/reset-password",
      "/send-verification-email",
      "/verify-email",
    ]) {
      expect(CLOSED_AUTH_PATHS, path).toContain(path);
    }
    expect(CLOSED_AUTH_PATHS).not.toContain("/sign-in/email");
  });

  test("uses BETTER_AUTH_URL only on the production deployment", () => {
    expect(
      resolveAuthBaseURL({
        VERCEL: "1",
        VERCEL_ENV: "production",
        BETTER_AUTH_URL: " https://club.example ",
      }),
    ).toBe("https://club.example");
    expect(
      resolveAuthBaseURL({
        VERCEL: "1",
        VERCEL_ENV: "preview",
        BETTER_AUTH_URL: "https://club.example",
        VERCEL_URL: "preview.vercel.app",
      }),
    ).toBeUndefined();
    expect(
      resolveAuthBaseURL({
        BETTER_AUTH_URL: "https://club.example",
        VERCEL_URL: "preview.vercel.app",
        NEXT_PUBLIC_BETTER_AUTH_URL: "https://club.example",
        BASE_URL: "https://club.example",
      }),
    ).toBeUndefined();
  });

  test("reads the request host when preview has no auth URL, or one copied from production", () => {
    const requestHost = {
      allowedHosts: [...REQUEST_HOSTS],
      protocol: "auto" as const,
    };
    expect(
      authBaseURL({
        VERCEL: "1",
        VERCEL_ENV: "preview",
        VERCEL_URL: "preview.vercel.app",
        BASE_URL: "https://club.example",
      }),
    ).toEqual(requestHost);
    expect(
      authBaseURL({
        VERCEL: "1",
        VERCEL_ENV: "preview",
        BETTER_AUTH_URL: "https://club.example",
      }),
    ).toEqual(requestHost);
  });

  test("rejects public auth env and a BASE_URL standing in for an unset auth URL", () => {
    expect(() => assertServerOnlyAuthEnv({ NEXT_PUBLIC_DATABASE_URL: "postgres://db.example/app" })).toThrow(
      /NEXT_PUBLIC_DATABASE_URL/,
    );
    expect(() => assertServerOnlyAuthEnv({ BASE_URL: "https://club.example" })).toThrow(/BASE_URL/);
    expect(() =>
      assertServerOnlyAuthEnv({ BETTER_AUTH_URL: "https://club.example", BASE_URL: "https://other.example" }),
    ).not.toThrow();
  });

  test("refuses to start without a secret and does not echo one", () => {
    expect(() => requireAuthSecret({})).toThrow("BETTER_AUTH_SECRET is not set");
    const secret = "super-secret-value";
    expect(requireAuthSecret({ BETTER_AUTH_SECRET: secret })).toBe(secret);
    try {
      requireAuthSecret({ BETTER_AUTH_SECRET: "" });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain(secret);
    }
  });
});

describe("logs", () => {
  test("redacts the magic link, the session token, the auth secret, and the database URL", () => {
    const secret = "auth-secret-value";
    const databaseUrl = "postgres://user:password@db.example/paperback";
    const apiKey = "resend-api-key-value";
    const link = "https://club.example/api/auth/magic-link/verify?token=session-token-value&callbackURL=%2Fedit";
    const text = redactAuthText(
      `failed ${link} bearer ${secret} db ${databaseUrl} key ${apiKey} Authorization: Bearer ${apiKey}`,
      [secret, databaseUrl, apiKey],
    );

    expect(text).not.toContain(secret);
    expect(text).not.toContain(databaseUrl);
    expect(text).not.toContain(apiKey);
    expect(text).not.toContain("session-token-value");
    expect(text).not.toContain("magic-link/verify");
    expect(text).toContain("[redacted]");
  });

  test("redacts reset and verify links with the token in the path or the query", () => {
    const text = redactAuthText(
      [
        "reset https://club.example/api/auth/reset-password/reset-token-value?callbackURL=%2Flogin",
        "relative /api/auth/reset-password/relative-token-value",
        "verify https://club.example/api/auth/verify-email?token=verify-token-value",
        "setup https://club.example/setup?token=setup-token-value",
      ].join(" "),
      [],
    );
    expect(text).not.toMatch(/reset-token-value|relative-token-value|verify-token-value|setup-token-value/);
    expect(text).not.toContain("/api/auth/");
  });

  test("redacts a scrypt hash, a password field, and a session cookie", async () => {
    const hash = await hashPassword("correct horse battery");
    const text = redactAuthText(
      [
        `Failed query: insert into "account" params: user-1,credential,${hash}`,
        '{"email":"member@example.com","password":"plain-password-value"}',
        "newPassword=other-password-value&currentPassword=old-password-value",
        "Cookie: better-auth.session_token=cookie-token-value.signature; theme=dark",
        '{"token":"json-token-value"}',
      ].join(" "),
      [],
    );
    expect(text).not.toContain(hash);
    expect(text).not.toContain(hash.split(":")[1]);
    expect(text).not.toMatch(/plain-password-value|other-password-value|old-password-value/);
    expect(text).not.toMatch(/cookie-token-value|json-token-value/);
    expect(text).toContain("member@example.com");
    expect(text).toContain("theme=dark");
  });

  test("the Better Auth logger drops objects and redacts strings and errors", () => {
    const env = { BETTER_AUTH_SECRET: "auth-secret-value-long" };
    const line = safeAuthLog(
      "sign-in failed",
      [
        { account: { password: "a".repeat(32) + ":" + "b".repeat(128) } },
        new Error(`boom ${env.BETTER_AUTH_SECRET}`),
        "token=string-token-value",
      ],
      env,
    );
    expect(line).not.toContain("b".repeat(128));
    expect(line).not.toContain("[object Object]");
    expect(line).not.toContain(env.BETTER_AUTH_SECRET);
    expect(line).not.toContain("string-token-value");
    expect(line).toContain("sign-in failed");
  });
});

describe("server-only env in the repo", () => {
  test("does not publish auth secrets or point preview at VERCEL_URL", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const files = sourceFiles(root);

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/process\.env\.NEXT_PUBLIC_/);
      expect(source, file).not.toMatch(/NEXT_PUBLIC_[A-Z0-9_]+\s*=/);
    }

    const authSource = readFileSync(path.join(root, "lib/auth.ts"), "utf8");
    expect(authSource).not.toContain("VERCEL_URL");
    expect(authSource).toContain('provider: "pg"');
    expect(authSource).toContain("nextCookies()");
    expect(authSource).toContain("firstName");
    expect(authSource).toContain("lastName");
    expect(authSource).toContain("session: security.session");
    expect(authSource).toContain("plugins: [nextCookies()]");
    expect(authSource).not.toMatch(/magic|better-auth\/plugins|socialProviders/i);

    const security = authSecurityOptions({ NODE_ENV: "production" });
    expect(security.session.cookieCache.enabled).toBe(false);

    const example = readFileSync(path.join(root, ".env.example"), "utf8");
    expect(example).toContain("BETTER_AUTH_URL=");
    expect(example).not.toContain("NEXT_PUBLIC_");
    expect(example).not.toContain("VERCEL_URL");
  });

  test("no magic-link sign-in remains in the app", () => {
    const root = path.resolve(import.meta.dirname, "..");
    for (const file of sourceFiles(root)) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/magicLink|magic-link|signInMagicLink/);
    }
  });

  test("only the auth wiring touches the account table, so no page query selects the password hash", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const authWiring = new Set(
      ["lib/auth.ts", "lib/db/auth-schema.ts", "lib/db/client.ts", "lib/first-password.ts"].map((file) =>
        path.join(root, file),
      ),
    );
    const files = [...sourceFiles(root), ...walkFrom(path.join(root, "scripts"))];
    for (const file of files) {
      if (authWiring.has(file)) continue;
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/import\s*\{[^}]*\b(?:account|authTables)\b[^}]*\}\s*from\s*["'][^"']*auth-schema["']/);
      expect(source, file).not.toMatch(/\bquery\.account\b|from\s+"?account"?\b|\baccount\.password\b/i);
    }
    const client = readFileSync(path.join(root, "lib/db/client.ts"), "utf8");
    expect(client).not.toMatch(/\.select\(|\.from\(/);
  });
});

function walkFrom(directory: string): string[] {
  const found: string[] = [];
  walk(directory, found);
  return found;
}

function sourceFiles(root: string): string[] {
  const found: string[] = [];
  for (const directory of ["app", "lib"]) {
    walk(path.join(root, directory), found);
  }
  found.push(path.join(root, ".env.example"), path.join(root, "next.config.ts"), path.join(root, "vercel.ts"));
  return found;
}

function walk(directory: string, found: string[]) {
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) {
      walk(full, found);
      continue;
    }
    if (/\.test\.(ts|tsx)$/.test(entry)) continue;
    if (/\.(ts|tsx|css)$/.test(entry)) found.push(full);
  }
}
