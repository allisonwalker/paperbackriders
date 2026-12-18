import { asc, eq } from "drizzle-orm";
import { isRecordKeeperEmail, normalizeEmail } from "./auth-policy";
import { session, user } from "./db/auth-schema";
import { getDb } from "./db/client";
import { members } from "./db/schema";
import { requireAdmin, type MemberIdentity, type MemberStore, type SessionUser } from "./members";

/**
 * Admin-only email list reads and writes. requireAdmin runs inside each
 * function. Deactivate sets active=false and deletes that user's sessions in
 * the same transaction; the user row stays so ratings and attributions remain.
 *
 * The list and the account are different rows (see docs/architecture.md,
 * Known constraints & tradeoffs):
 * - Re-adding the same address flips members.active back to true, preserving
 *   the existing user row, password, and history keyed by user_id.
 * - Adding a different address inserts a separate members row (a new
 *   membership/account path) and never renames or moves an existing user.
 * - No admin email-rename or email-correction write exists here.
 */

export type MemberRow = {
  email: string;
  active: boolean;
};

export type MemberListStore = {
  list(): Promise<MemberRow[]>;
  find(email: string): Promise<MemberRow | null>;
  insertActive(email: string, now: Date): Promise<void>;
  setActive(email: string, active: boolean, now: Date): Promise<void>;
  /** Sets active=false and deletes that email's sessions in one write. */
  deactivate(email: string, now: Date): Promise<void>;
};

export type MemberWriteOptions = {
  readSession?: () => Promise<SessionUser | null>;
  memberStore?: Pick<MemberStore, "isActive">;
  allowlisted?: string | null | undefined;
  store?: MemberListStore;
  now?: Date;
};

export type ListMembersResult =
  | { status: "ready"; members: MemberRow[] }
  | { status: "error" };

export type AddMemberResult =
  | { status: "added"; email: string }
  | { status: "reactivated"; email: string }
  | { status: "already-active"; email: string }
  | { status: "invalid"; message: string }
  | { status: "error" };

export type DeactivateMemberResult =
  | { status: "deactivated"; email: string }
  | { status: "already-inactive"; email: string }
  | { status: "refused"; message: string }
  | { status: "missing"; message: string }
  | { status: "invalid"; message: string }
  | { status: "error" };

const INVALID_EMAIL = "Enter an email address.";
const ADMIN_REFUSED = "The admin email cannot be removed from the list.";
const MISSING_MEMBER = "That email is not on the list.";

export async function listMembers(options?: MemberWriteOptions): Promise<ListMembersResult> {
  await requireAdmin(options?.readSession, options?.memberStore, options?.allowlisted);
  const store = options?.store ?? dbMemberListStore();
  try {
    const rows = await store.list();
    return { status: "ready", members: rows };
  } catch {
    return { status: "error" };
  }
}

export async function addMember(rawEmail: unknown, options?: MemberWriteOptions): Promise<AddMemberResult> {
  await requireAdmin(options?.readSession, options?.memberStore, options?.allowlisted);
  const email = normalizeEmail(typeof rawEmail === "string" ? rawEmail : null);
  if (!email) return { status: "invalid", message: INVALID_EMAIL };

  const store = options?.store ?? dbMemberListStore();
  const now = options?.now ?? new Date();
  try {
    const existing = await store.find(email);
    if (existing?.active) return { status: "already-active", email };
    if (existing) {
      await store.setActive(email, true, now);
      return { status: "reactivated", email };
    }
    await store.insertActive(email, now);
    return { status: "added", email };
  } catch {
    return { status: "error" };
  }
}

export async function deactivateMember(
  rawEmail: unknown,
  options?: MemberWriteOptions,
): Promise<DeactivateMemberResult> {
  await requireAdmin(options?.readSession, options?.memberStore, options?.allowlisted);
  const email = normalizeEmail(typeof rawEmail === "string" ? rawEmail : null);
  if (!email) return { status: "invalid", message: INVALID_EMAIL };

  // Architecture: refuse RECORD_KEEPER_EMAIL inside the write. Hiding the
  // admin row in the form is not enough — a crafted submit must still fail
  // and leave the only admin row active.
  const allowlisted = options?.allowlisted ?? process.env.RECORD_KEEPER_EMAIL;
  if (isRecordKeeperEmail(email, allowlisted)) {
    return { status: "refused", message: ADMIN_REFUSED };
  }

  const store = options?.store ?? dbMemberListStore();
  const now = options?.now ?? new Date();
  try {
    const existing = await store.find(email);
    if (!existing) return { status: "missing", message: MISSING_MEMBER };
    if (!existing.active) return { status: "already-inactive", email };
    await store.deactivate(email, now);
    return { status: "deactivated", email };
  } catch {
    return { status: "error" };
  }
}

export function dbMemberListStore(): MemberListStore {
  return {
    async list() {
      return getDb()
        .select({ email: members.email, active: members.active })
        .from(members)
        .orderBy(asc(members.email));
    },
    async find(email) {
      const rows = await getDb()
        .select({ email: members.email, active: members.active })
        .from(members)
        .where(eq(members.email, email))
        .limit(1);
      return rows[0] ?? null;
    },
    async insertActive(email, now) {
      await getDb().insert(members).values({
        email,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    },
    async setActive(email, active, now) {
      await getDb()
        .update(members)
        .set({ active, updatedAt: now })
        .where(eq(members.email, email));
    },
    async deactivate(email, now) {
      // Membership flip and session delete must commit together. Either alone
      // fails open: an inactive row with a live session, or a deleted session
      // that sign-in can renew while still active.
      await getDb().transaction(async (tx) => {
        await tx
          .update(members)
          .set({ active: false, updatedAt: now })
          .where(eq(members.email, email));

        const users = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(user.email, email))
          .limit(1);
        const userId = users[0]?.id;
        if (!userId) return;

        await tx.delete(session).where(eq(session.userId, userId));
      });
    },
  };
}

export type { MemberIdentity };
