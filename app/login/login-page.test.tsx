import { readFileSync } from "node:fs";
import path from "node:path";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createAuth } from "@/lib/auth";
import { SESSION_MAX_AGE_SECONDS } from "@/lib/auth-policy";
import { createMemoryRateLimitStorage } from "@/lib/auth-rate-limit";
import { MemberRequiredError } from "@/lib/members";
import { LoginPage } from "./login-page";
import {
  SIGN_IN_FAILED_MESSAGE,
  SIGN_IN_RATE_LIMITED_MESSAGE,
  SIGN_IN_UNAVAILABLE_MESSAGE,
  submitPasswordSignIn,
  type CookieSetter,
} from "./sign-in";

vi.mock("next/server", () => ({
  connection: vi.fn(async () => undefined),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("@/lib/members", async () => {
  const actual = await vi.importActual<typeof import("@/lib/members")>("@/lib/members");
  return {
    ...actual,
    requireMember: vi.fn(),
  };
});

import { redirect } from "next/navigation";
import { requireMember } from "@/lib/members";
import Page from "./page";

describe("login page view", () => {
  test("shows the club logo, Riders log in here, and the email/password form without nav or club data", () => {
    const html = renderToStaticMarkup(<LoginPage next="/analytics" />);

    expect(html).toContain('src="/paperback-riders-mark.jpg"');
    expect(html).toContain("Paperback");
    expect(html).toContain("Riders");
    expect(html).toContain("Riders log in here.");
    expect(html).toContain("<form");
    expect(html).toContain('name="email"');
    expect(html).toContain('type="email"');
    expect(html).toContain('name="password"');
    expect(html).toContain('type="password"');
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toContain('name="next"');
    expect(html).toContain('value="/analytics"');
    expect(html).toContain("Sign in");
    expect(html).toContain("First time here?");
    expect(html).toContain("Email me a setup link");
    expect(html).not.toContain("Catalog");
    expect(html).not.toContain("Analytics");
    expect(html).not.toContain("public-nav");
  });

  test("shows an availability error without the login form when auth storage cannot be checked", () => {
    const html = renderToStaticMarkup(<LoginPage unavailable />);
    expect(html).toContain("Riders log in here.");
    expect(html).toContain(SIGN_IN_UNAVAILABLE_MESSAGE);
    expect(html).not.toContain(SIGN_IN_FAILED_MESSAGE);
    expect(html).not.toContain("<form");
  });

  test("the route stays on Node and does not query club tables", () => {
    const source = readFileSync(path.join(import.meta.dirname, "page.tsx"), "utf8");
    expect(source).toContain('export const runtime = "nodejs"');
    expect(source).toContain("safeReturnPath");
    expect(source).not.toMatch(/loadFeaturedPick|loadHistory|loadReadingTotals|loadMeetingPins|loadEditorPicks/);
    expect(source).not.toMatch(/PublicNav|from ["']@\/lib\/picks|from ["']@\/lib\/visits/);
  });
});

describe("login route gate", () => {
  beforeEach(() => {
    vi.mocked(redirect).mockClear();
    vi.mocked(requireMember).mockReset();
  });

  test("signed-in members honor a relative next path", async () => {
    vi.mocked(requireMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });

    await expect(Page({ searchParams: Promise.resolve({ next: "/analytics" }) })).rejects.toThrow(
      "REDIRECT:/analytics",
    );
    expect(redirect).toHaveBeenCalledWith("/analytics");
  });

  test("signed-in members drop an absolute next path and land on the catalog", async () => {
    vi.mocked(requireMember).mockResolvedValue({ email: "member@example.com", userId: "user-1" });

    await expect(
      Page({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) }),
    ).rejects.toThrow("REDIRECT:/");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  test("signed-out visitors see the login form with a sanitized return path", async () => {
    vi.mocked(requireMember).mockRejectedValue(new MemberRequiredError());

    const relativeHtml = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ next: "/edit" }) }));
    expect(relativeHtml).toContain("Riders log in here.");
    expect(relativeHtml).toContain('value="/edit"');
    expect(redirect).not.toHaveBeenCalled();

    const absoluteHtml = renderToStaticMarkup(
      await Page({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) }),
    );
    expect(absoluteHtml).toContain('value="/"');
  });

  test("shows an error instead of wrong-password when the session store throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(requireMember).mockRejectedValue(new Error("connect ECONNREFUSED"));

    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(SIGN_IN_UNAVAILABLE_MESSAGE);
    expect(html).not.toContain(SIGN_IN_FAILED_MESSAGE);
    errorSpy.mockRestore();
  });
});

describe("password sign-in submission", () => {
  async function createHarness(nodeEnv: "test" | "production" = "test") {
    const now = new Date();
    const passwordHash = await hashPassword("correct horse battery");
    const db = {
      user: [
        {
          id: "u-active",
          email: "active@example.com",
          name: "Active Member",
          firstName: "Active",
          lastName: "Member",
          emailVerified: true,
          image: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "u-inactive",
          email: "inactive@example.com",
          name: "Inactive Member",
          firstName: "Inactive",
          lastName: "Member",
          emailVerified: true,
          image: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "u-nopass",
          email: "nopass@example.com",
          name: "Pending Member",
          firstName: "Pending",
          lastName: "Member",
          emailVerified: false,
          image: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      account: [
        {
          id: "a-active",
          accountId: "u-active",
          providerId: "credential",
          userId: "u-active",
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "a-inactive",
          accountId: "u-inactive",
          providerId: "credential",
          userId: "u-inactive",
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "a-nopass",
          accountId: "u-nopass",
          providerId: "credential",
          userId: "u-nopass",
          password: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      session: [] as Array<Record<string, unknown>>,
      verification: [] as Array<Record<string, unknown>>,
    };

    const env = {
      DATABASE_URL: "postgres://127.0.0.1:1/paperbackriders",
      PRODUCTION_DATABASE_HOST: "ep-production.example.neon.tech",
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
      RECORD_KEEPER_EMAIL: "keeper@example.com",
      NODE_ENV: nodeEnv,
      ...(nodeEnv === "production"
        ? { VERCEL: "1", VERCEL_ENV: "production", BETTER_AUTH_URL: "https://club.example" }
        : {}),
    };

    const auth = createAuth(env, {
      database: memoryAdapter(db),
      memberStore: { isActiveUser: async (userId) => userId !== "u-inactive" },
      rateLimitStorage: createMemoryRateLimitStorage(),
    });

    const writtenCookies: Array<{
      name: string;
      value: string;
      options: Parameters<CookieSetter["set"]>[2];
    }> = [];
    const cookieStore: CookieSetter = {
      set(name, value, options) {
        writtenCookies.push({ name, value, options });
      },
    };
    const incomingHeaders = new Headers(
      nodeEnv === "production"
        ? { host: "club.example", "x-forwarded-proto": "https", origin: "https://club.example" }
        : { host: "localhost:3000", origin: "http://localhost:3000" },
    );

    return { auth, db, env, writtenCookies, cookieStore, incomingHeaders };
  }

  test("signs in an active member, writes the 30-day session cookie, and honors only relative return paths", async () => {
    const { auth, env, writtenCookies, cookieStore, incomingHeaders } = await createHarness("production");

    const result = await submitPasswordSignIn(
      { email: " Active@Example.com ", password: "correct horse battery", next: "/analytics?view=1" },
      { authHandler: (req) => auth.handler(req), incomingHeaders, cookieStore, env },
    );
    expect(result).toEqual({ status: "signed-in", next: "/analytics?view=1" });
    expect(writtenCookies).toHaveLength(1);
    expect(writtenCookies[0].name).toBe("__Secure-better-auth.session_token");
    expect(writtenCookies[0].options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    const absoluteResult = await submitPasswordSignIn(
      { email: "active@example.com", password: "correct horse battery", next: "https://evil.example/steal" },
      { authHandler: (req) => auth.handler(req), incomingHeaders, cookieStore, env },
    );
    expect(absoluteResult).toEqual({ status: "signed-in", next: "/" });
  });

  test("shows the exact same failure message for wrong password, unknown email, inactive email, and no password yet", async () => {
    const { auth, db, env, writtenCookies, cookieStore, incomingHeaders } = await createHarness();

    const attempts = [
      { email: "active@example.com", password: "wrong password" },
      { email: "stranger@example.com", password: "correct horse battery" },
      { email: "inactive@example.com", password: "correct horse battery" },
      { email: "nopass@example.com", password: "correct horse battery" },
    ];

    for (const attempt of attempts) {
      const outcome = await submitPasswordSignIn(
        { ...attempt, next: "/" },
        { authHandler: (req) => auth.handler(req), incomingHeaders, cookieStore, env },
      );
      expect(outcome).toEqual({ status: "failed", message: SIGN_IN_FAILED_MESSAGE, email: attempt.email });
    }
    expect(writtenCookies).toEqual([]);
    expect(db.session).toEqual([]);
  });

  test("returns the rate-limit message after 5 failed attempts for one email", async () => {
    const { auth, env, cookieStore, incomingHeaders } = await createHarness();

    for (let i = 0; i < 5; i++) {
      const outcome = await submitPasswordSignIn(
        { email: "active@example.com", password: "wrong password", next: "/" },
        { authHandler: (req) => auth.handler(req), incomingHeaders, cookieStore, env },
      );
      expect(outcome).toEqual({
        status: "failed",
        message: SIGN_IN_FAILED_MESSAGE,
        email: "active@example.com",
      });
    }

    const sixth = await submitPasswordSignIn(
      { email: "active@example.com", password: "correct horse battery", next: "/" },
      { authHandler: (req) => auth.handler(req), incomingHeaders, cookieStore, env },
    );
    expect(sixth).toEqual({
      status: "rate-limited",
      message: SIGN_IN_RATE_LIMITED_MESSAGE,
      email: "active@example.com",
    });
  });

  test("shows an availability error rather than wrong-password when Postgres fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const outcome = await submitPasswordSignIn(
      { email: "active@example.com", password: "correct horse battery", next: "/" },
      {
        authHandler: async () => {
          throw new Error("connect ECONNREFUSED postgres://secret@db.example/app");
        },
        incomingHeaders: new Headers({ host: "localhost:3000" }),
        cookieStore: { set: vi.fn() },
      },
    );
    expect(outcome).toEqual({
      status: "error",
      message: SIGN_IN_UNAVAILABLE_MESSAGE,
      email: "active@example.com",
    });
    expect("message" in outcome ? outcome.message : undefined).not.toBe(SIGN_IN_FAILED_MESSAGE);
    expect(errorSpy.mock.calls[0]?.[0]).not.toContain("secret@db.example");
    errorSpy.mockRestore();
  });
});
