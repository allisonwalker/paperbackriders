import { parseSetCookieHeader, toCookieOptions } from "better-auth/cookies";
import { AUTH_BASE_PATH, logAuthFailure, resolveAuthBaseURL, type AuthEnv } from "@/lib/auth-policy";
import { safeReturnPath } from "@/lib/club-gate";

export type LoginFormState = {
  status: "idle" | "failed" | "rate-limited" | "error";
  message?: string;
  email?: string;
};

export type PasswordSignInOutcome =
  | { status: "signed-in"; next: string }
  | Exclude<LoginFormState, { status: "idle" }>;

export const SIGN_IN_FAILED_MESSAGE = "That email and password didn\u2019t work.";
export const SIGN_IN_RATE_LIMITED_MESSAGE = "Too many sign-in attempts. Wait 15 minutes and try again.";
export const SIGN_IN_UNAVAILABLE_MESSAGE = "Sign-in is unavailable right now. Please try again.";

export type CookieSetter = {
  set: (
    name: string,
    value: string,
    options?: ReturnType<typeof toCookieOptions>,
  ) => unknown;
};

export type SignInDeps = {
  authHandler: (request: Request) => Promise<Response>;
  incomingHeaders: Headers;
  cookieStore: CookieSetter;
  env?: AuthEnv;
};

const FORWARDED_HEADERS = [
  "host",
  "origin",
  "referer",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-for",
  "user-agent",
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-dest",
] as const;

function requestOrigin(incoming: Headers, env: AuthEnv): string {
  const configured = resolveAuthBaseURL(env);
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to incoming host headers.
    }
  }
  const host = incoming.get("x-forwarded-host") ?? incoming.get("host") ?? "localhost:3000";
  const proto = incoming.get("x-forwarded-proto") ?? (env.NODE_ENV === "production" ? "https" : "http");
  return `${proto}://${host}`;
}

function readSetCookieHeaders(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") {
    const list = headers.getSetCookie();
    if (list.length > 0) return list;
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export async function submitPasswordSignIn(
  input: { email: unknown; password: unknown; next: unknown },
  deps: SignInDeps,
): Promise<PasswordSignInOutcome> {
  const env = deps.env ?? process.env;
  const email = typeof input.email === "string" ? input.email.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const next = safeReturnPath(input.next);

  const origin = requestOrigin(deps.incomingHeaders, env);
  const requestHeaders = new Headers({ "content-type": "application/json" });
  for (const name of FORWARDED_HEADERS) {
    const value = deps.incomingHeaders.get(name);
    if (value) requestHeaders.set(name, value);
  }
  if (!requestHeaders.has("origin")) {
    requestHeaders.set("origin", origin);
  }

  const request = new Request(`${origin}${AUTH_BASE_PATH}/sign-in/email`, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify({ email, password, rememberMe: true }),
  });

  let response: Response;
  try {
    response = await deps.authHandler(request);
  } catch (error) {
    logAuthFailure(error, env);
    return { status: "error", message: SIGN_IN_UNAVAILABLE_MESSAGE, email };
  }

  if (response.ok) {
    for (const rawCookie of readSetCookieHeaders(response.headers)) {
      const parsed = parseSetCookieHeader(rawCookie);
      parsed.forEach((value, name) => {
        if (!name) return;
        deps.cookieStore.set(name, value.value, toCookieOptions(value));
      });
    }
    return { status: "signed-in", next };
  }

  if (response.status === 429) {
    return { status: "rate-limited", message: SIGN_IN_RATE_LIMITED_MESSAGE, email };
  }

  if (response.status === 400 || response.status === 401 || response.status === 403) {
    return { status: "failed", message: SIGN_IN_FAILED_MESSAGE, email };
  }

  logAuthFailure(new Error(`Password sign-in returned status ${response.status}`), env);
  return { status: "error", message: SIGN_IN_UNAVAILABLE_MESSAGE, email };
}
