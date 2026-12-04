import { eq } from "drizzle-orm";
import { isRecordKeeperEmail, normalizeEmail } from "./auth-policy";
import { user } from "./db/auth-schema";
import { getDb } from "./db/client";
import { members } from "./db/schema";

/**
 * Authorization for club pages and writes. Call inside the page or write.
 * A layout or cookie check is not authorization.
 */
export class MemberRequiredError extends Error {
  constructor() {
    super("An active member session is required.");
    this.name = "MemberRequiredError";
  }
}

export class AdminRequiredError extends Error {
  constructor() {
    super("An admin member session is required.");
    this.name = "AdminRequiredError";
  }
}

export type SessionUser = {
  email: string | null | undefined;
  userId: string | null | undefined;
};

export type MemberIdentity = {
  email: string;
  userId: string;
};

export type MemberStore = {
  isActive: (email: string) => Promise<boolean>;
  isActiveUser: (userId: string) => Promise<boolean>;
  insertRecordKeeperIfAbsent: (email: string) => Promise<"inserted" | "exists">;
};

export function memberDisplayName(firstName: string, lastName: string): string {
  return `${firstName.trim()} ${lastName.trim()}`.trim();
}

/** Derive required names when Better Auth only has a display name. */
export function namesForAccount(input: {
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  email?: string | null;
}): { firstName: string; lastName: string; name: string } {
  const first = typeof input.firstName === "string" ? input.firstName.trim() : "";
  const last = typeof input.lastName === "string" ? input.lastName.trim() : "";
  if (first && last) {
    return { firstName: first, lastName: last, name: memberDisplayName(first, last) };
  }

  const full = typeof input.name === "string" ? input.name.trim() : "";
  if (full) {
    const space = full.indexOf(" ");
    if (space > 0) {
      const fromNameFirst = full.slice(0, space).trim();
      const fromNameLast = full.slice(space + 1).trim();
      if (fromNameFirst && fromNameLast) {
        return {
          firstName: fromNameFirst,
          lastName: fromNameLast,
          name: memberDisplayName(fromNameFirst, fromNameLast),
        };
      }
    }
    return { firstName: full, lastName: full, name: memberDisplayName(full, full) };
  }

  const email = normalizeEmail(input.email);
  const local = email?.split("@")[0]?.trim() || "Member";
  return { firstName: local, lastName: local, name: memberDisplayName(local, local) };
}

export async function requireMember(
  readSession: () => Promise<SessionUser | null> = readSessionUser,
  store: Pick<MemberStore, "isActive"> = dbMemberStore(),
): Promise<MemberIdentity> {
  const session = await readSession();
  const email = normalizeEmail(session?.email);
  const userId = typeof session?.userId === "string" ? session.userId.trim() : "";
  if (!email || !userId) {
    throw new MemberRequiredError();
  }
  if (!(await store.isActive(email))) {
    throw new MemberRequiredError();
  }
  return { email, userId };
}

export async function requireAdmin(
  readSession: () => Promise<SessionUser | null> = readSessionUser,
  store: Pick<MemberStore, "isActive"> = dbMemberStore(),
  allowlisted: string | null | undefined = process.env.RECORD_KEEPER_EMAIL,
): Promise<MemberIdentity> {
  const member = await requireMember(readSession, store);
  if (!isRecordKeeperEmail(member.email, allowlisted)) {
    throw new AdminRequiredError();
  }
  return member;
}

/**
 * Boot/migrate path: insert Allison's address once when missing.
 * Never inserts any other address. Never reactivates an existing row.
 */
export async function ensureRecordKeeperMember(
  allowlisted: string | null | undefined = process.env.RECORD_KEEPER_EMAIL,
  store: Pick<MemberStore, "insertRecordKeeperIfAbsent"> = dbMemberStore(),
): Promise<"inserted" | "exists" | "skipped"> {
  const email = normalizeEmail(allowlisted);
  if (!email) return "skipped";
  return store.insertRecordKeeperIfAbsent(email);
}

export function dbMemberStore(): MemberStore {
  return {
    async isActive(email: string) {
      const rows = await getDb()
        .select({ active: members.active })
        .from(members)
        .where(eq(members.email, email))
        .limit(1);
      return rows[0]?.active === true;
    },
    async isActiveUser(userId: string) {
      const id = userId.trim();
      if (!id) return false;
      const rows = await getDb()
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, id))
        .limit(1);
      const email = normalizeEmail(rows[0]?.email);
      if (!email) return false;
      return this.isActive(email);
    },
    async insertRecordKeeperIfAbsent(email: string) {
      const now = new Date();
      const rows = await getDb()
        .insert(members)
        .values({ email, active: true, createdAt: now, updatedAt: now })
        .onConflictDoNothing({ target: members.email })
        .returning({ email: members.email });
      return rows.length > 0 ? "inserted" : "exists";
    },
  };
}

async function readSessionUser(): Promise<SessionUser | null> {
  const { headers } = await import("next/headers");
  const { getAuth } = await import("./auth");
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user) return null;
  return { email: session.user.email, userId: session.user.id };
}
