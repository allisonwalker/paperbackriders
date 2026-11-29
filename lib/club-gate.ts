import { redirect } from "next/navigation";
import { MemberRequiredError, requireMember, type MemberIdentity } from "./members";

/**
 * Same-site return path after login. Absolute URLs and protocol-relative
 * paths are dropped so the member lands on the catalog.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return "/";
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  if (trimmed.includes("://") || trimmed.includes("\\") || /[\r\n\0]/.test(trimmed)) return "/";
  return trimmed;
}

/** Login URL that remembers a relative return path. */
export function loginHref(returnTo?: string | null): string {
  const path = safeReturnPath(returnTo);
  if (path === "/") return "/login";
  return `/login?next=${encodeURIComponent(path)}`;
}

/**
 * Confirms an active member before a club page queries. Layout is not
 * authorization — call this inside the page. Missing or inactive sessions
 * redirect to /login with a safe return path.
 */
export async function requireClubMember(returnTo: string): Promise<MemberIdentity> {
  try {
    return await requireMember();
  } catch (error) {
    if (!(error instanceof MemberRequiredError)) throw error;
  }
  redirect(loginHref(returnTo));
}
