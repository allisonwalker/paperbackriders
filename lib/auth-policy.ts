import { deploymentTarget, type ProcessEnv } from "./database-isolation";

export type AuthEnv = ProcessEnv;

const PUBLIC_AUTH_ENV = [
  "NEXT_PUBLIC_BETTER_AUTH_URL",
  "NEXT_PUBLIC_BETTER_AUTH_SECRET",
  "NEXT_PUBLIC_DATABASE_URL",
  "NEXT_PUBLIC_RECORD_KEEPER_EMAIL",
  "NEXT_PUBLIC_RESEND_API_KEY",
  "PUBLIC_BETTER_AUTH_URL",
] as const;

export const AUTH_BASE_PATH = "/api/auth";

/**
 * The only Better Auth routes reachable over HTTP. Every other route, including
 * ones with a path parameter and ones a library upgrade adds, answers 404 before
 * Better Auth sees the request. The setup and reset stories add theirs here.
 */
export const OPEN_AUTH_ROUTES = [{ method: "POST", path: "/sign-in/email" }] as const;

/**
 * Better Auth matches these exactly, so they are a second lock behind
 * OPEN_AUTH_ROUTES, not the gate. Takeover and mailbox-link routes stay listed
 * until a story opens one on purpose.
 */
export const CLOSED_AUTH_PATHS = [
  "/sign-up/email",
  "/change-password",
  "/set-password",
  "/request-password-reset",
  "/reset-password",
  "/verify-password",
  "/send-verification-email",
  "/verify-email",
  "/sign-in/social",
  "/link-social",
  "/unlink-account",
  "/refresh-token",
  "/get-access-token",
  "/account-info",
  "/delete-user",
  "/delete-user/callback",
  "/change-email",
] as const;

export function isOpenAuthRoute(method: string, url: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  const prefix = `${AUTH_BASE_PATH}/`;
  if (!pathname.startsWith(prefix)) return false;
  const path = pathname.slice(AUTH_BASE_PATH.length);
  const verb = method.toUpperCase();
  return OPEN_AUTH_ROUTES.some((route) => route.method === verb && route.path === path);
}

export function normalizeEmail(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email || !email.includes("@") || email.startsWith("@") || email.endsWith("@")) return null;
  return email;
}

export function isRecordKeeperEmail(
  email: string | null | undefined,
  allowlisted: string | null | undefined,
): boolean {
  const candidate = normalizeEmail(email);
  const allowed = normalizeEmail(allowlisted);
  if (!candidate || !allowed) return false;
  return candidate === allowed;
}

export function allowUserCreate(user: { email?: unknown }, allowlisted: string | null | undefined): boolean {
  return typeof user.email === "string" && isRecordKeeperEmail(user.email, allowlisted);
}

export function allowUserUpdate(user: { email?: unknown }, allowlisted: string | null | undefined): boolean {
  if (user.email === undefined) return true;
  return typeof user.email === "string" && isRecordKeeperEmail(user.email, allowlisted);
}

/**
 * The production deployment passes BETTER_AUTH_URL through. Preview and local
 * ignore it, even if it was copied from production, so auth URLs use the
 * request host. VERCEL_URL is ignored.
 */
export function resolveAuthBaseURL(env: AuthEnv): string | undefined {
  if (deploymentTarget(env) !== "production") return undefined;
  const configured = env.BETTER_AUTH_URL?.trim();
  return configured || undefined;
}

/**
 * Hosts Better Auth may treat as its own when BETTER_AUTH_URL is unset.
 * A direct server-action call has no base URL until the request host is read.
 */
export const REQUEST_HOSTS = ["127.0.0.1:3000", "localhost:3000", "*.vercel.app"] as const;

export type AuthBaseURL =
  | string
  | {
      allowedHosts: string[];
      protocol: "auto";
    };

export function authBaseURL(env: AuthEnv): AuthBaseURL {
  return (
    resolveAuthBaseURL(env) ?? {
      allowedHosts: [...REQUEST_HOSTS],
      protocol: "auto",
    }
  );
}

export function assertServerOnlyAuthEnv(env: AuthEnv): void {
  for (const name of PUBLIC_AUTH_ENV) {
    if (env[name]?.trim()) {
      throw new Error(`${name} must not be set`);
    }
  }

  const baseUrl = env.BASE_URL?.trim();
  if (!env.BETTER_AUTH_URL?.trim() && baseUrl && baseUrl !== "/" && /^https?:\/\//i.test(baseUrl)) {
    throw new Error("BASE_URL must not replace an unset BETTER_AUTH_URL");
  }
}

export function requireAuthSecret(env: AuthEnv): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET is not set");
  }
  return secret;
}

export function sessionCookieAttributes(nodeEnv: string | undefined): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
} {
  return {
    httpOnly: true,
    secure: nodeEnv === "production",
    sameSite: "lax",
  };
}

export const MIN_PASSWORD_LENGTH = 8;
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24;
export const SIGN_IN_RATE_LIMIT = {
  window: 15 * 60,
  max: 5,
} as const;

export function authSecurityOptions(env: AuthEnv) {
  return {
    baseURL: authBaseURL(env),
    basePath: AUTH_BASE_PATH,
    emailAndPassword: {
      enabled: true as const,
      disableSignUp: true as const,
      requireEmailVerification: false as const,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    emailVerification: {
      sendOnSignUp: false as const,
      sendOnSignIn: false as const,
      autoSignInAfterVerification: false as const,
    },
    user: {
      changeEmail: { enabled: false as const },
      deleteUser: { enabled: false as const },
    },
    account: { accountLinking: { enabled: false as const } },
    session: {
      expiresIn: SESSION_MAX_AGE_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      cookieCache: { enabled: false as const },
    },
    rateLimit: {
      enabled: true as const,
      customRules: {
        "/sign-in/email": {
          window: SIGN_IN_RATE_LIMIT.window,
          max: SIGN_IN_RATE_LIMIT.max,
        },
      },
    },
    advanced: {
      useSecureCookies: env.NODE_ENV === "production",
      defaultCookieAttributes: sessionCookieAttributes(env.NODE_ENV),
      crossSubDomainCookies: { enabled: false as const },
    },
  };
}

export function redactAuthText(value: string, secrets: Array<string | undefined>): string {
  let text = value;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 12) continue;
    text = text.split(trimmed).join("[redacted]");
  }
  text = text.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  // Better Auth's mailbox links carry their token in the path under the auth base path.
  text = text.replace(/(?:https?:\/\/[^\s/]*)?\/api\/auth\/\S*/gi, "[redacted]");
  // Better Auth's scrypt hash: 16-byte hex salt, colon, 64-byte hex key.
  text = text.replace(/\b[0-9a-f]{32}:[0-9a-f]{128}\b/gi, "[redacted]");
  text = text.replace(/(\b\w*(?:password|token)"?\s*[:=]\s*)("[^"]*"|[^\s,&;}]+)/gi, "$1[redacted]");
  text = text.replace(/Bearer\s+\S+/gi, "Bearer [redacted]");
  return text;
}

export function authSecretValues(env: AuthEnv): Array<string | undefined> {
  return [env.BETTER_AUTH_SECRET, env.DATABASE_URL, env.RESEND_API_KEY];
}

export function logAuthFailure(error: unknown, env: AuthEnv = process.env): void {
  const message = error instanceof Error ? error.message : "sign-in failed";
  console.error(redactAuthText(message, authSecretValues(env)));
}

/** Better Auth logger line. Objects are dropped because they can carry a user, an account, or a session. */
export function safeAuthLog(message: string, args: unknown[], env: AuthEnv): string {
  const extra = args.map((arg) => {
    if (typeof arg === "string") return arg;
    if (arg instanceof Error) return arg.message;
    return "";
  });
  return redactAuthText([message, ...extra].filter(Boolean).join(" "), authSecretValues(env));
}
