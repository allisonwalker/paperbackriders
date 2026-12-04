import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { BetterAuthOptions } from "better-auth";
import { verifyPassword } from "better-auth/crypto";
import { createAuth } from "./auth";
import { AUTH_BASE_PATH, CLOSED_AUTH_PATHS, isOpenAuthRoute } from "./auth-policy";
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

function buildAuth() {
  return createAuth({
    ...testEnv,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    RECORD_KEEPER_EMAIL: "keeper@example.com",
    NODE_ENV: "test",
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
