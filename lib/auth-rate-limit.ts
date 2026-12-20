import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { BetterAuthOptions } from "better-auth";
import { eq, lt, sql } from "drizzle-orm";
import { AUTH_BASE_PATH, normalizeEmail } from "./auth-policy";
import { rateLimit } from "./db/auth-schema";
import { getDb } from "./db/client";

export type AuthRateLimitStorage = NonNullable<NonNullable<BetterAuthOptions["rateLimit"]>["customStorage"]>;

const SIGN_IN_PATH = "/sign-in/email";
const PRUNE_AGE_MS = 60 * 60 * 1000;

const rateLimitEmailContext = new AsyncLocalStorage<string | null>();

function isSignInRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== "POST") return false;
  try {
    const { pathname } = new URL(request.url);
    return pathname === `${AUTH_BASE_PATH}${SIGN_IN_PATH}`;
  } catch {
    return false;
  }
}

export async function extractSignInEmail(request: Request): Promise<string | null> {
  if (!isSignInRequest(request)) return null;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  try {
    const cloned = request.clone();
    if (contentType.includes("application/json")) {
      const body: unknown = await cloned.json();
      if (body && typeof body === "object" && "email" in body) {
        const value = (body as { email?: unknown }).email;
        return typeof value === "string" ? normalizeEmail(value) : null;
      }
      return null;
    }
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(await cloned.text());
      return normalizeEmail(params.get("email"));
    }
  } catch {
    return null;
  }
  return null;
}

export function hashedEmailRateLimitKey(email: string, path: string): string | null {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const digest = createHash("sha256").update(normalized).digest("hex");
  return `email:${digest}|${path}`;
}

/**
 * Replaces Better Auth's default IP bucket with a hashed per-email bucket on
 * password sign-in so attempts are limited per email address (5 per 15 minutes)
 * even across IPs, without locking out another member on the same network or
 * putting raw member emails into rate-limit keys or error logs.
 */
export function resolveRateLimitKey(defaultKey: string, email: string | null | undefined): string {
  if (typeof email === "string" && defaultKey.endsWith(`|${SIGN_IN_PATH}`)) {
    const key = hashedEmailRateLimitKey(email, SIGN_IN_PATH);
    if (key) return key;
  }
  return defaultKey;
}

export async function withSignInRateLimitEmail<T>(request: Request, run: () => Promise<T>): Promise<T> {
  if (!isSignInRequest(request)) return run();
  const email = await extractSignInEmail(request);
  return rateLimitEmailContext.run(email, run);
}

export function createEmailScopedRateLimitStorage(backing: AuthRateLimitStorage): AuthRateLimitStorage {
  return {
    consume(key, rule) {
      const effectiveKey = resolveRateLimitKey(key, rateLimitEmailContext.getStore());
      return backing.consume(effectiveKey, rule);
    },
  };
}

export function createMemoryRateLimitStorage(now: () => number = () => Date.now()): AuthRateLimitStorage {
  const entries = new Map<string, { count: number; lastRequest: number }>();

  return {
    async consume(key, rule) {
      const currentTime = now();
      const windowMs = rule.window * 1000;
      const existing = entries.get(key);

      if (!existing || currentTime - existing.lastRequest >= windowMs) {
        entries.set(key, { count: 1, lastRequest: currentTime });
        return { allowed: true, retryAfter: null };
      }

      if (existing.count < rule.max) {
        entries.set(key, { count: existing.count + 1, lastRequest: currentTime });
        return { allowed: true, retryAfter: null };
      }

      const retryAfter = Math.max(1, Math.ceil((existing.lastRequest + windowMs - currentTime) / 1000));
      return { allowed: false, retryAfter };
    },
  };
}

export function createPostgresRateLimitStorage(now: () => number = () => Date.now()): AuthRateLimitStorage {
  return {
    async consume(key, rule) {
      const currentTime = now();
      const windowMs = rule.window * 1000;
      const db = getDb();

      const updated = await db
        .insert(rateLimit)
        .values({ key, count: 1, lastRequest: currentTime })
        .onConflictDoUpdate({
          target: rateLimit.key,
          set: {
            count: sql`case when ${currentTime} - ${rateLimit.lastRequest} >= ${windowMs} then 1 else ${rateLimit.count} + 1 end`,
            lastRequest: currentTime,
          },
          setWhere: sql`${currentTime} - ${rateLimit.lastRequest} >= ${windowMs} or ${rateLimit.count} < ${rule.max}`,
        })
        .returning({ count: rateLimit.count, lastRequest: rateLimit.lastRequest });

      if (updated.length > 0) {
        if (updated[0]?.count === 1) {
          const cutoff = currentTime - Math.max(windowMs, PRUNE_AGE_MS);
          await db
            .delete(rateLimit)
            .where(lt(rateLimit.lastRequest, cutoff))
            .catch(() => undefined);
        }
        return { allowed: true, retryAfter: null };
      }

      const rows = await db
        .select({ lastRequest: rateLimit.lastRequest })
        .from(rateLimit)
        .where(eq(rateLimit.key, key))
        .limit(1);

      const lastRequest = rows[0]?.lastRequest;
      if (lastRequest === undefined) {
        return { allowed: false, retryAfter: rule.window };
      }
      const retryAfter = Math.max(1, Math.ceil((lastRequest + windowMs - currentTime) / 1000));
      return { allowed: false, retryAfter };
    },
  };
}
