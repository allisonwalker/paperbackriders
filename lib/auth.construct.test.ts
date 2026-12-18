import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { createAuth } from "./auth";
import {
  AUTH_BASE_PATH,
  CLOSED_AUTH_PATHS,
  SESSION_MAX_AGE_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
  SIGN_IN_RATE_LIMIT,
  isOpenAuthRoute,
} from "./auth-policy";
import { createMemoryRateLimitStorage } from "./auth-rate-limit";
import { GET, POST } from "../app/api/auth/[...all]/route";

const saved: Record<string, string | undefined> = {};
const testEnv = {
  DATABASE_URL: "postgres://127.0.0.1:1/paperbackriders",
  PRODUCTION_DATABASE_HOST: "ep-production.example.neon.tech",
};

beforeAll(() => {
  for (const name of ["DATABASE_URL", "PRODUCTION_DATABASE_HOST", "VERCEL", "VERCEL_ENV"]) {
    saved[name] = process.env[name];
  }
  Object.assign(process.env, testEnv);
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
});

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function buildAuth(nodeEnv: "test" | "production" = "test") {
  return createAuth({
    ...testEnv,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    RECORD_KEEPER_EMAIL: "keeper@example.com",
    NODE_ENV: nodeEnv,
    ...(nodeEnv === "production"
      ? { VERCEL: "1", VERCEL_ENV: "production", BETTER_AUTH_URL: "https://club.example" }
      : {}),
  });
}

type Endpoint = { path?: string; options?: { method?: string | string[] } };

function httpEndpoints(auth: ReturnType<typeof buildAuth>): Array<{ path: string; methods: string[] }> {
  return Object.values(auth.api as Record<string, Endpoint>)
    .filter((endpoint) => typeof endpoint.path === "string")
    .map((endpoint) => {
      const method = endpoint.options?.method ?? "GET";
      const methods = (Array.isArray(method) ? method : [method]).flatMap((value) =>
        value === "*" ? ["GET", "POST"] : [value],
      );
      return { path: endpoint.path as string, methods };
    });
}

function concrete(path: string): string {
  return path.replace(/:[^/]+/g, "x");
}

async function buildMemoryAuth(options?: {
  nodeEnv?: "test" | "production";
  clock?: () => number;
}) {
  const now = new Date();
  const passwordHash = await hashPassword("correct horse battery");
  const db = {
    user: [
      {
        id: "user-active",
        email: "active@example.com",
        name: "Active Rider",
        firstName: "Active",
        lastName: "Rider",
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-inactive",
        email: "inactive@example.com",
        name: "Former Rider",
        firstName: "Former",
        lastName: "Rider",
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "user-no-password",
        email: "nopass@example.com",
        name: "Pending Rider",
        firstName: "Pending",
        lastName: "Rider",
        emailVerified: false,
        image: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    account: [
      {
        id: "acc-active",
        accountId: "user-active",
        providerId: "credential",
        userId: "user-active",
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "acc-inactive",
        accountId: "user-inactive",
        providerId: "credential",
        userId: "user-inactive",
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "acc-no-password",
        accountId: "user-no-password",
        providerId: "credential",
        userId: "user-no-password",
        password: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    session: [] as Array<Record<string, unknown>>,
    verification: [] as Array<Record<string, unknown>>,
  };

  const activeUsers = new Set(["user-active", "user-no-password"]);
  const nodeEnv = options?.nodeEnv ?? "test";
  const auth = createAuth(
    {
      ...testEnv,
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
      RECORD_KEEPER_EMAIL: "keeper@example.com",
      NODE_ENV: nodeEnv,
      ...(nodeEnv === "production"
        ? { VERCEL: "1", VERCEL_ENV: "production", BETTER_AUTH_URL: "https://club.example" }
        : {}),
    },
    {
      database: memoryAdapter(db),
      memberStore: {
        isActiveUser: async (userId) => activeUsers.has(userId),
      },
      rateLimitStorage: createMemoryRateLimitStorage(options?.clock),
    },
  );

  const origin = nodeEnv === "production" ? "https://club.example" : "http://localhost:3000";
  const signInRequest = (email: string, password: string, extraHeaders: Record<string, string> = {}) =>
    new Request(`${origin}${AUTH_BASE_PATH}/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        ...extraHeaders,
      },
      body: JSON.stringify({ email, password, rememberMe: true }),
    });

  return { auth, db, activeUsers, signInRequest, origin };
}

describe("auth instance", () => {
  test("exposes password sign-in and no magic-link endpoints", () => {
    const auth = buildAuth();
    const api = auth.api as Record<string, unknown>;
    expect(typeof auth.api.signInEmail).toBe("function");
    expect(typeof auth.api.getSession).toBe("function");
    expect(typeof auth.api.signOut).toBe("function");
    expect(Object.keys(api).filter((name) => /magic/i.test(name))).toEqual([]);
    expect(httpEndpoints(auth).filter((endpoint) => /magic/i.test(endpoint.path))).toEqual([]);
  });

  test("keeps sign-up, social sign-in, email change, and deletion off in the options", () => {
    const options: BetterAuthOptions = buildAuth().options;
    expect(options.emailAndPassword).toMatchObject({ enabled: true, disableSignUp: true, minPasswordLength: 8 });
    expect(options.emailAndPassword?.password).toBeUndefined();
    expect(options.socialProviders).toBeUndefined();
    expect(options.user?.changeEmail?.enabled).toBe(false);
    expect(options.user?.deleteUser?.enabled).toBe(false);
    expect(options.account?.accountLinking?.enabled).toBe(false);
    expect(options.emailVerification?.sendVerificationEmail).toBeUndefined();
    expect(options.emailVerification?.autoSignInAfterVerification).toBe(false);
    expect(options.session).toMatchObject({
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      cookieCache: { enabled: false },
    });
    expect(options.rateLimit?.enabled).toBe(true);
    expect(options.rateLimit?.customRules?.["/sign-in/email"]).toEqual(SIGN_IN_RATE_LIMIT);
    expect(options.plugins?.map((plugin) => plugin.id)).toEqual(["next-cookies"]);
  });

  test("stores Better Auth's scrypt hash for a password", async () => {
    const context = await buildAuth().$context;
    const hash = await context.password.hash("correct horse battery");
    expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(await verifyPassword({ hash, password: "correct horse battery" })).toBe(true);
    expect(await context.password.verify({ hash, password: "wrong horse battery" })).toBe(false);
    expect(context.password.config.minPasswordLength).toBe(8);
  });

  test("refuses every verification row, so no mailbox link can be issued yet", async () => {
    const options: BetterAuthOptions = buildAuth().options;
    const hook = options.databaseHooks?.verification?.create?.before;
    expect(hook).toBeTypeOf("function");
    const now = new Date();
    for (const identifier of ["reset-password:token", "magic-link:token", "email-verification:token"]) {
      const result = await hook?.(
        { id: "v1", identifier, value: "user-1", expiresAt: now, createdAt: now, updatedAt: now },
        null,
      );
      expect(result, identifier).toBe(false);
    }
  });

  test("refuses to create a user for an address other than the record keeper", async () => {
    const options: BetterAuthOptions = buildAuth().options;
    const hook = options.databaseHooks?.user?.create?.before;
    const now = new Date();
    const base = { id: "u1", name: "Some One", emailVerified: false, createdAt: now, updatedAt: now };
    expect(await hook?.({ ...base, email: "member@example.com" }, null)).toBe(false);
  });
});

describe("password sign-in, 30-day renewing sessions, and limiter", () => {
  test("signs in an active member with a 30-day session, sets secure cookie attributes, and renews on use", async () => {
    const { auth, db, signInRequest } = await buildMemoryAuth({ nodeEnv: "production" });

    const before = Date.now();
    const response = await auth.handler(signInRequest("active@example.com", "correct horse battery"));
    expect(response.status).toBe(200);
    expect(db.session).toHaveLength(1);

    const created = db.session[0];
    const expiresAt = created.expiresAt as Date;
    const lifetimeSeconds = (expiresAt.getTime() - before) / 1000;
    expect(lifetimeSeconds).toBeGreaterThanOrEqual(SESSION_MAX_AGE_SECONDS - 5);
    expect(lifetimeSeconds).toBeLessThanOrEqual(SESSION_MAX_AGE_SECONDS + 5);

    const setCookies = response.headers.getSetCookie();
    expect(setCookies).toHaveLength(1);
    const cookie = setCookies[0];
    expect(cookie).toContain("__Secure-better-auth.session_token=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
    expect(setCookies.join("\n")).not.toContain("session_data");

    // Simulate a return visit 10 days later (past the 1-day updateAge threshold) and confirm renewal.
    const agedExpiry = new Date(Date.now() + (SESSION_MAX_AGE_SECONDS - 10 * 86400) * 1000);
    created.expiresAt = agedExpiry;
    const cookiePair = cookie.split(";")[0];
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: cookiePair }),
    });
    expect(session?.user.email).toBe("active@example.com");

    const renewed = db.session[0].expiresAt as Date;
    expect(renewed.getTime()).toBeGreaterThan(agedExpiry.getTime() + 9 * 86400 * 1000);
  });

  test("returns the exact same 401 response and creates no session for wrong password, unknown email, inactive email, and no password yet", async () => {
    const { auth, db, signInRequest } = await buildMemoryAuth();

    const cases = [
      ["wrong password", "active@example.com", "wrong horse battery"],
      ["unknown email", "nobody@example.com", "correct horse battery"],
      ["inactive member with correct password", "inactive@example.com", "correct horse battery"],
      ["no password yet", "nopass@example.com", "correct horse battery"],
    ] as const;

    const results: Array<{ label: string; status: number; body: unknown; cookies: string[] }> = [];
    for (const [label, email, password] of cases) {
      const response = await auth.handler(signInRequest(email, password));
      results.push({
        label,
        status: response.status,
        body: await response.json(),
        cookies: response.headers.getSetCookie(),
      });
    }

    for (const result of results) {
      expect(result.status, result.label).toBe(401);
      expect(result.body, result.label).toEqual(results[0].body);
      expect(result.cookies, result.label).toEqual([]);
    }
    expect(db.session).toHaveLength(0);
  });

  test("rejects more than 5 attempts per email within 15 minutes across IPs without blocking another email", async () => {
    let clock = 10_000_000;
    const { auth, signInRequest } = await buildMemoryAuth({ clock: () => clock });

    for (let attempt = 1; attempt <= 5; attempt++) {
      const response = await auth.handler(
        signInRequest("active@example.com", "wrong password", { "x-forwarded-for": `203.0.113.${attempt}` }),
      );
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }

    // 6th attempt for the same email (different casing/whitespace and new IP, even with right password) is limited.
    const sixth = await auth.handler(
      signInRequest("  ACTIVE@Example.com ", "correct horse battery", { "x-forwarded-for": "203.0.113.99" }),
    );
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get("x-retry-after"))).toBeGreaterThan(0);

    // Another email from the same IP is not blocked by active@example.com's attempts.
    const otherEmail = await auth.handler(
      signInRequest("nobody@example.com", "wrong password", { "x-forwarded-for": "203.0.113.99" }),
    );
    expect(otherEmail.status).toBe(401);

    // After 15 minutes elapse, active@example.com can sign in again.
    clock += SIGN_IN_RATE_LIMIT.window * 1000;
    const afterWindow = await auth.handler(signInRequest("active@example.com", "correct horse battery"));
    expect(afterWindow.status).toBe(200);
  });

  test("deactivating then reactivating preserves user id and password hash for sign-in, while a new email stays separate", async () => {
    const { auth, db, activeUsers, signInRequest } = await buildMemoryAuth();
    const originalHash = db.account.find((row) => row.userId === "user-active")?.password;

    const first = await auth.handler(signInRequest("active@example.com", "correct horse battery"));
    expect(first.status).toBe(200);
    expect(db.session[0]?.userId).toBe("user-active");

    // Simulate deactivation: membership inactive and sessions deleted, user/account rows remain.
    activeUsers.delete("user-active");
    db.session.length = 0;

    const whileInactive = await auth.handler(signInRequest("active@example.com", "correct horse battery"));
    expect(whileInactive.status).toBe(401);
    expect(db.session).toHaveLength(0);

    // A different email does not inherit the deactivated user's account or password.
    const differentEmail = await auth.handler(signInRequest("new-address@example.com", "correct horse battery"));
    expect(differentEmail.status).toBe(401);
    expect(db.user.some((row) => row.email === "new-address@example.com")).toBe(false);

    // Reactivating the same email lets them sign in with the same password and user id.
    activeUsers.add("user-active");
    const afterReactivate = await auth.handler(signInRequest("active@example.com", "correct horse battery"));
    expect(afterReactivate.status).toBe(200);
    expect(db.session).toHaveLength(1);
    expect(db.session[0]?.userId).toBe("user-active");
    expect(db.account.find((row) => row.userId === "user-active")?.password).toBe(originalHash);
    expect(db.user.filter((row) => row.email === "active@example.com")).toHaveLength(1);
  });
});

describe("auth HTTP routes", () => {
  test("every Better Auth endpoint except password sign-in answers 404 from the route handler", async () => {
    const endpoints = httpEndpoints(buildAuth());
    expect(endpoints.length).toBeGreaterThan(20);

    for (const { path, methods } of endpoints) {
      const url = `http://localhost:3000${AUTH_BASE_PATH}${concrete(path)}`;
      for (const method of methods) {
        if (isOpenAuthRoute(method, url)) {
          expect(`${method} ${path}`).toBe("POST /sign-in/email");
          continue;
        }
        const handle = method === "GET" ? GET : POST;
        const response = await handle(new Request(url, { method: method === "GET" ? "GET" : "POST" }));
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  test("Better Auth itself also refuses the listed takeover paths", async () => {
    const auth = buildAuth();
    for (const path of CLOSED_AUTH_PATHS) {
      const response = await auth.handler(
        new Request(`http://localhost:3000${AUTH_BASE_PATH}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: "{}",
        }),
      );
      expect(response.status, path).toBe(404);
    }
  });

  test("direct sign-up through the server API is refused", async () => {
    await expect(
      buildAuth().api.signUpEmail({
        headers: new Headers({ host: "localhost:3000" }),
        body: {
          email: "keeper@example.com",
          password: "correct horse battery",
          name: "Keeper Person",
          firstName: "Keeper",
          lastName: "Person",
        },
      }),
    ).rejects.toThrow("Email and password sign up is not enabled");
  });
});
