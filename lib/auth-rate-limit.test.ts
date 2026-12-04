import { describe, expect, test } from "vitest";
import {
  createMemoryRateLimitStorage,
  extractSignInEmail,
  resolveRateLimitKey,
} from "./auth-rate-limit";

describe("extractSignInEmail", () => {
  test("extracts and normalizes email from JSON sign-in requests", async () => {
    const request = new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "  Rider@Example.com ", password: "secret" }),
    });
    expect(await extractSignInEmail(request)).toBe("rider@example.com");
    // Original body remains readable after extraction because the request was cloned.
    expect(await request.json()).toEqual({ email: "  Rider@Example.com ", password: "secret" });
  });

  test("extracts email from form-urlencoded sign-in requests", async () => {
    const request = new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "email=Rider%40Example.com&password=secret",
    });
    expect(await extractSignInEmail(request)).toBe("rider@example.com");
  });

  test("returns null for malformed bodies or non-sign-in paths", async () => {
    const badJson = new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const otherPath = new Request("http://localhost:3000/api/auth/get-session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "rider@example.com" }),
    });
    expect(await extractSignInEmail(badJson)).toBeNull();
    expect(await extractSignInEmail(otherPath)).toBeNull();
  });
});

describe("resolveRateLimitKey", () => {
  test("scopes password sign-in keys by hashed normalized email without leaking the raw address", () => {
    const first = resolveRateLimitKey("127.0.0.1|/sign-in/email", "  Rider@Example.com ");
    const second = resolveRateLimitKey("203.0.113.9|/sign-in/email", "rider@example.com");
    const other = resolveRateLimitKey("127.0.0.1|/sign-in/email", "other@example.com");

    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(first).toMatch(/^email:[0-9a-f]{64}\|\/sign-in\/email$/);
    expect(first).not.toContain("rider@example.com");
  });

  test("falls back to Better Auth's IP key when email is absent or invalid", () => {
    expect(resolveRateLimitKey("127.0.0.1|/sign-in/email", null)).toBe("127.0.0.1|/sign-in/email");
    expect(resolveRateLimitKey("127.0.0.1|/sign-in/email", "not-an-email")).toBe("127.0.0.1|/sign-in/email");
    expect(resolveRateLimitKey("127.0.0.1|/other", "rider@example.com")).toBe("127.0.0.1|/other");
  });
});

describe("memory rate-limit storage", () => {
  test("allows up to max attempts in the window, rejects the next, and resets after window elapses", async () => {
    let clock = 1_000_000;
    const storage = createMemoryRateLimitStorage(() => clock);
    const rule = { window: 900, max: 5 };

    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await storage.consume("email:rider@example.com|/sign-in/email", rule)).toEqual({
        allowed: true,
        retryAfter: null,
      });
    }

    const blocked = await storage.consume("email:rider@example.com|/sign-in/email", rule);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBe(900);

    clock += 900 * 1000;
    expect(await storage.consume("email:rider@example.com|/sign-in/email", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
  });
});
