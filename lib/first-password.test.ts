import { createHash } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SETUP_EMAIL_RATE_LIMIT, SETUP_TOKEN_TTL_SECONDS, resolveSetupOrigin } from "./auth-policy";
import { createMemoryRateLimitStorage } from "./auth-rate-limit";
import {
  SETUP_CREATED_SIGN_IN_MESSAGE,
  SETUP_LINK_INVALID_MESSAGE,
  SETUP_REQUEST_INVALID_EMAIL_MESSAGE,
  SETUP_REQUEST_SENT_MESSAGE,
  SETUP_REQUEST_UNAVAILABLE_MESSAGE,
  completeFirstPasswordSetup,
  hashSetupToken,
  inspectFirstPasswordToken,
  requestFirstPasswordLink,
  type FirstPasswordStore,
  type MemberPasswordState,
} from "./first-password";
import { buildFirstPasswordLink, deliverFirstPasswordLink } from "./first-password-mail";

const LOCAL_ENV = { NODE_ENV: "test", RESEND_API_KEY: "re_test_key_123456", RESEND_FROM: "club@example.com" };
const LOCAL_HEADERS = new Headers({ host: "localhost:3000" });
const START = Date.UTC(2026, 11, 1, 12);

type StoredToken = { email: string; expiresAt: Date; usedAt: Date | null };

/** Mirrors dbFirstPasswordStore: single-use, expiring, active members without a password. */
function memoryStore(members: Record<string, { active: boolean; password?: string }>) {
  const tokens = new Map<string, StoredToken>();
  const accounts = new Map<string, { passwordHash: string; firstName: string; lastName: string }>();

  const stateOf = (email: string): MemberPasswordState => {
    const member = members[email];
    if (!member) return "not-found";
    if (!member.active) return "inactive";
    return member.password || accounts.has(email) ? "has-password" : "needs-password";
  };

  const store: FirstPasswordStore = {
    getMemberPasswordState: async (email) => stateOf(email),
    storeToken: async ({ tokenHash, email, expiresAt }) => {
      tokens.set(tokenHash, { email, expiresAt, usedAt: null });
    },
    deleteToken: async (tokenHash) => {
      tokens.delete(tokenHash);
    },
    isTokenUsable: async (tokenHash, now) => {
      const token = tokens.get(tokenHash);
      return Boolean(token && !token.usedAt && token.expiresAt > now && stateOf(token.email) === "needs-password");
    },
    consumeAndCreateAccount: async ({ tokenHash, now, passwordHash, firstName, lastName }) => {
      const token = tokens.get(tokenHash);
      if (!token || token.usedAt || token.expiresAt <= now) return { ok: false, reason: "invalid-token" };
      token.usedAt = now;
      if (stateOf(token.email) !== "needs-password") return { ok: false, reason: "invalid-token" };
      accounts.set(token.email, { passwordHash, firstName, lastName });
      for (const other of tokens.values()) if (other.email === token.email) other.usedAt ??= now;
      return { ok: true, email: token.email, userId: `user-${token.email}` };
    },
  };

  return { store, tokens, accounts };
}

function harness(members: Record<string, { active: boolean; password?: string }> = {}) {
  let clock = START;
  const memory = memoryStore(members);
  const sent: Array<{ email: string; link: string }> = [];
  const deps = {
    incomingHeaders: LOCAL_HEADERS,
    env: LOCAL_ENV,
    store: memory.store,
    rateLimitStorage: createMemoryRateLimitStorage(() => clock),
    deliver: async ({ email, link }: { email: string; link: string }) => {
      sent.push({ email, link });
    },
    now: () => clock,
  };
  return {
    ...memory,
    sent,
    deps,
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
  };
}

function tokenFrom(link: string): string {
  const token = new URL(link).searchParams.get("token");
  if (!token) throw new Error("link has no token");
  return token;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("requesting a setup link", () => {
  test("gives the same sentence for every address and mails only an active member with no password", async () => {
    const h = harness({
      "new@example.com": { active: true },
      "set@example.com": { active: true, password: "hash" },
      "gone@example.com": { active: false },
    });

    for (const email of ["new@example.com", "set@example.com", "gone@example.com", "stranger@example.com"]) {
      const outcome = await requestFirstPasswordLink({ email }, h.deps);
      expect(outcome).toEqual({ status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email });
    }

    expect(h.sent.map((mail) => mail.email)).toEqual(["new@example.com"]);
  });

  test("normalizes the address before checking the list", async () => {
    const h = harness({ "new@example.com": { active: true } });
    await requestFirstPasswordLink({ email: "  New@Example.COM " }, h.deps);
    expect(h.sent.map((mail) => mail.email)).toEqual(["new@example.com"]);
  });

  test("stores only the SHA-256 hash of the token, with a one-hour expiry", async () => {
    const h = harness({ "new@example.com": { active: true } });
    await requestFirstPasswordLink({ email: "new@example.com" }, h.deps);

    const raw = tokenFrom(h.sent[0].link);
    expect(new URL(h.sent[0].link).pathname).toBe("/login/setup");
    expect([...h.tokens.keys()]).toEqual([createHash("sha256").update(raw).digest("hex")]);
    expect([...h.tokens.keys()]).not.toContain(raw);
    expect(h.tokens.get(hashSetupToken(raw))?.expiresAt.getTime()).toBe(START + SETUP_TOKEN_TTL_SECONDS * 1000);
  });

  test("sends at most 3 setup emails per address per hour, with no change to the answer", async () => {
    const h = harness({ "new@example.com": { active: true } });

    for (let i = 0; i < SETUP_EMAIL_RATE_LIMIT.max + 2; i++) {
      const outcome = await requestFirstPasswordLink({ email: "new@example.com" }, h.deps);
      expect(outcome.message).toBe(SETUP_REQUEST_SENT_MESSAGE);
      h.advance(60 * 1000);
    }
    expect(h.sent).toHaveLength(SETUP_EMAIL_RATE_LIMIT.max);

    h.advance(SETUP_EMAIL_RATE_LIMIT.window * 1000);
    await requestFirstPasswordLink({ email: "new@example.com" }, h.deps);
    expect(h.sent).toHaveLength(SETUP_EMAIL_RATE_LIMIT.max + 1);
  });

  test("answers before the mail is sent when delivery is deferred", async () => {
    const h = harness({ "new@example.com": { active: true } });
    const deferred: Array<() => Promise<void>> = [];

    const outcome = await requestFirstPasswordLink(
      { email: "new@example.com" },
      { ...h.deps, defer: (task) => deferred.push(task) },
    );
    expect(outcome.status).toBe("sent");
    expect(h.sent).toEqual([]);

    await deferred[0]();
    expect(h.sent).toHaveLength(1);
  });

  test("a failed send drops the token, keeps the same answer, and does not log the link", async () => {
    const h = harness({ "new@example.com": { active: true } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let link = "";

    const outcome = await requestFirstPasswordLink(
      { email: "new@example.com" },
      {
        ...h.deps,
        deliver: async (input) => {
          link = input.link;
          throw new Error(`Resend refused ${input.link}`);
        },
      },
    );

    expect(outcome).toEqual({ status: "sent", message: SETUP_REQUEST_SENT_MESSAGE, email: "new@example.com" });
    expect(h.tokens.size).toBe(0);
    const logged = errors.mock.calls.flat().join(" ");
    expect(logged).not.toContain(link);
    expect(logged).not.toContain(tokenFrom(link));
  });

  test("rejects a malformed address", async () => {
    const h = harness();
    const outcome = await requestFirstPasswordLink({ email: "not-an-email" }, h.deps);
    expect(outcome).toEqual({ status: "invalid", message: SETUP_REQUEST_INVALID_EMAIL_MESSAGE, email: "not-an-email" });
  });

  test("says links are unavailable when mail is not configured, for every address alike", async () => {
    const h = harness({ "new@example.com": { active: true } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deliver: _deliver, ...withoutDeliver } = h.deps;

    for (const email of ["new@example.com", "stranger@example.com"]) {
      const outcome = await requestFirstPasswordLink({ email }, { ...withoutDeliver, env: { NODE_ENV: "test" } });
      expect(outcome.message).toBe(SETUP_REQUEST_UNAVAILABLE_MESSAGE);
    }
    expect(h.tokens.size).toBe(0);
  });
});

describe("the setup link origin", () => {
  const production = {
    NODE_ENV: "production",
    VERCEL: "1",
    VERCEL_ENV: "production",
    BETTER_AUTH_URL: "https://club.example",
  };

  test("production always uses BETTER_AUTH_URL, whatever host the request claims", () => {
    const forged = new Headers({ host: "evil.example", "x-forwarded-host": "evil.example" });
    expect(resolveSetupOrigin(forged, production)).toBe("https://club.example");
  });

  test("production without BETTER_AUTH_URL sends no link", () => {
    const { BETTER_AUTH_URL: _url, ...unset } = production;
    expect(resolveSetupOrigin(new Headers({ host: "club.example" }), unset)).toBeNull();
  });

  test("local and preview accept only localhost and vercel.app hosts", () => {
    expect(resolveSetupOrigin(new Headers({ host: "localhost:3000" }), { NODE_ENV: "development" })).toBe(
      "http://localhost:3000",
    );
    expect(resolveSetupOrigin(new Headers({ host: "riders-git-x.vercel.app" }), { VERCEL_ENV: "preview" })).toBe(
      "https://riders-git-x.vercel.app",
    );
    expect(resolveSetupOrigin(new Headers({ host: "evil.example" }), { VERCEL_ENV: "preview" })).toBeNull();
  });
});

describe("opening and completing a setup link", () => {
  async function issuedLink() {
    const h = harness({ "new@example.com": { active: true } });
    await requestFirstPasswordLink({ email: "new@example.com" }, h.deps);
    return { ...h, token: tokenFrom(h.sent[0].link) };
  }

  function completeDeps(h: Awaited<ReturnType<typeof issuedLink>>, signIn = vi.fn(async () => true)) {
    return { env: LOCAL_ENV, store: h.store, now: h.now, signInNewMember: signIn };
  }

  const fields = { password: "correct horse battery", firstName: " Ada ", lastName: "Lovelace" };

  test("opening the link checks it without using it up", async () => {
    const h = await issuedLink();
    expect(await inspectFirstPasswordToken(h.token, { store: h.store, now: h.now })).toBe("valid");
    expect(await inspectFirstPasswordToken(h.token, { store: h.store, now: h.now })).toBe("valid");
    expect(await inspectFirstPasswordToken("x".repeat(43), { store: h.store, now: h.now })).toBe("invalid");
    expect(await inspectFirstPasswordToken("short", { store: h.store, now: h.now })).toBe("invalid");
  });

  test("creates the account with a scrypt hash and both names, signs in, and lands on the catalog", async () => {
    const h = await issuedLink();
    const signIn = vi.fn(async () => true);

    const outcome = await completeFirstPasswordSetup({ token: h.token, ...fields }, completeDeps(h, signIn));

    expect(outcome).toEqual({ status: "completed", next: "/" });
    const created = h.accounts.get("new@example.com");
    expect(created).toMatchObject({ firstName: "Ada", lastName: "Lovelace" });
    expect(created?.passwordHash).not.toContain(fields.password);
    expect(await verifyPassword({ hash: created?.passwordHash ?? "", password: fields.password })).toBe(true);
    expect(signIn).toHaveBeenCalledWith("new@example.com", fields.password);
  });

  test("the link works once", async () => {
    const h = await issuedLink();
    await completeFirstPasswordSetup({ token: h.token, ...fields }, completeDeps(h));

    const again = await completeFirstPasswordSetup(
      { token: h.token, ...fields, password: "another password" },
      completeDeps(h),
    );
    expect(again).toEqual({ status: "invalid-token", message: SETUP_LINK_INVALID_MESSAGE });
    expect(await inspectFirstPasswordToken(h.token, { store: h.store, now: h.now })).toBe("invalid");
  });

  test("the link expires after one hour", async () => {
    const h = await issuedLink();
    h.advance(SETUP_TOKEN_TTL_SECONDS * 1000);

    expect(await inspectFirstPasswordToken(h.token, { store: h.store, now: h.now })).toBe("invalid");
    const outcome = await completeFirstPasswordSetup({ token: h.token, ...fields }, completeDeps(h));
    expect(outcome).toEqual({ status: "invalid-token", message: SETUP_LINK_INVALID_MESSAGE });
    expect(h.accounts.size).toBe(0);
  });

  test("requires a password of at least 8 characters and both names, and keeps the names typed", async () => {
    const h = await issuedLink();
    const outcome = await completeFirstPasswordSetup(
      { token: h.token, password: "short", firstName: "Ada", lastName: "  " },
      completeDeps(h),
    );

    expect(outcome).toMatchObject({
      status: "invalid-input",
      firstName: "Ada",
      lastName: "",
      errors: { password: expect.stringContaining("8"), lastName: expect.any(String) },
    });
    expect(h.accounts.size).toBe(0);
    expect(await inspectFirstPasswordToken(h.token, { store: h.store, now: h.now })).toBe("valid");
  });

  test("there is no way to set a first password without a valid link", async () => {
    const h = await issuedLink();
    for (const token of [undefined, "", "not a token", "a".repeat(43)]) {
      const outcome = await completeFirstPasswordSetup({ token, ...fields }, completeDeps(h));
      expect(outcome.status).toBe("invalid-token");
    }
    expect(h.accounts.size).toBe(0);
  });

  test("when sign-in after setup fails, the account stays and the member is sent to the login page", async () => {
    const h = await issuedLink();
    const outcome = await completeFirstPasswordSetup(
      { token: h.token, ...fields },
      completeDeps(
        h,
        vi.fn(async () => false),
      ),
    );
    expect(outcome).toEqual({ status: "created-sign-in-required", message: SETUP_CREATED_SIGN_IN_MESSAGE });
    expect(h.accounts.has("new@example.com")).toBe(true);
  });

  test("a storage failure logs without the password or its hash", async () => {
    const h = await issuedLink();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let seenHash = "";

    await completeFirstPasswordSetup(
      { token: h.token, ...fields },
      {
        ...completeDeps(h),
        store: {
          ...h.store,
          consumeAndCreateAccount: async (input) => {
            seenHash = input.passwordHash;
            throw new Error(`insert failed password="${fields.password}" ${input.passwordHash}`);
          },
        },
      },
    );

    const logged = errors.mock.calls.flat().join(" ");
    expect(logged).not.toContain(fields.password);
    expect(logged).not.toContain(seenHash);
  });
});

describe("the setup email", () => {
  test("carries the link to /login/setup and nothing else secret", async () => {
    const link = buildFirstPasswordLink("https://club.example", "t".repeat(43));
    expect(link).toBe(`https://club.example/login/setup?token=${"t".repeat(43)}`);

    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await deliverFirstPasswordLink({ email: "New@Example.com", link, env: LOCAL_ENV, fetch });

    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.to).toEqual(["new@example.com"]);
    expect(body.from).toBe("club@example.com");
    expect(body.text).toContain(link);
    expect(body.text).toContain("expires in one hour");
  });

  test("a rejected send is logged by status only", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const link = buildFirstPasswordLink("https://club.example", "t".repeat(43));
    const fetch = vi.fn(async () => new Response("bad", { status: 422 }));

    await expect(deliverFirstPasswordLink({ email: "new@example.com", link, env: LOCAL_ENV, fetch })).rejects.toThrow(
      "The setup email could not be sent.",
    );
    const logged = errors.mock.calls.flat().join(" ");
    expect(logged).toContain("422");
    expect(logged).not.toContain(link);
    expect(logged).not.toContain(LOCAL_ENV.RESEND_API_KEY);
  });
});
