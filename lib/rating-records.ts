import { clubCalendarDate, clubMonthStart, clubTimeZone } from "./club-date";
import { reachThrough, type CurrentMeeting, type MeetingSettlement } from "./current-pick";
import { getDb } from "./db/client";
import { picks, ratings, type BookSlot } from "./db/schema";
import { loadMeetingAnchor } from "./meeting-settlement";
import { MemberRequiredError, requireMember, type MemberStore, type SessionUser } from "./members";

/**
 * Set or change the signed-in member's score on one book slot.
 * Reads stay in ratings.ts. saveRating calls requireMember before it touches
 * a row, and the user id on the row is always the session's, never the form's.
 */

export type RatingInput = {
  pickId: unknown;
  slot: unknown;
  stars: unknown;
};

export type RatingDraft = {
  pickId: string;
  slot: BookSlot;
  stars: number;
};

export type RatingPick = {
  id: string;
  month: string;
  kind: "book" | "prompt";
  hasSecondBook: boolean;
  meetingSettled: MeetingSettlement | null;
};

export type RatingRow = RatingDraft & {
  userId: string;
  updatedAt: Date;
};

export type RatingStore = {
  listPicks(): Promise<RatingPick[]>;
  loadMeeting(now: Date, timeZone: string): Promise<CurrentMeeting | null>;
  upsert(row: RatingRow): Promise<{ stars: number }>;
};

export type RatingWriteOptions = {
  readSession?: () => Promise<SessionUser | null>;
  memberStore?: Pick<MemberStore, "isActive">;
  store?: RatingStore;
  now?: Date;
  timeZone?: string;
};

export type SaveRatingResult =
  | { status: "saved"; pickId: string; slot: BookSlot; stars: number }
  | { status: "invalid" }
  | { status: "refused" }
  | { status: "error" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveRating(input: RatingInput, options?: RatingWriteOptions): Promise<SaveRatingResult> {
  const member = await requireMember(options?.readSession, options?.memberStore);

  const draft = parseRatingInput(input);
  if (!draft) return { status: "invalid" };

  const store = options?.store ?? defaultStore();
  const now = options?.now ?? new Date();
  const timeZone = options?.timeZone ?? clubTimeZone();
  try {
    const [roster, meeting] = await Promise.all([store.listPicks(), store.loadMeeting(now, timeZone)]);
    const reachedThrough = reachThrough(roster, {
      today: clubCalendarDate(now, timeZone),
      calendarMonth: clubMonthStart(now, timeZone),
      meeting,
    });
    const target = roster.find((pick) => pick.id === draft.pickId);
    if (!isRateable(target, draft.slot, reachedThrough)) return { status: "refused" };

    const saved = await store.upsert({ ...draft, userId: member.userId, updatedAt: now });
    return { status: "saved", pickId: draft.pickId, slot: draft.slot, stars: saved.stars };
  } catch (error) {
    if (error instanceof MemberRequiredError) throw error;
    const code = postgresCode(error);
    if (code === "23514" || code === "23503") return { status: "refused" };
    logRatingWriteFailure(error, draft.pickId);
    return { status: "error" };
  }
}

export function parseRatingInput(input: RatingInput): RatingDraft | null {
  const pickId = typeof input.pickId === "string" ? input.pickId.trim() : "";
  if (!UUID.test(pickId)) return null;

  const slot = input.slot;
  if (slot !== "main" && slot !== "also") return null;

  const stars = parseStars(input.stars);
  if (stars === null) return null;

  return { pickId, slot, stars };
}

/** Whole stars only. "2.5", "05", and "4 stars" are refused rather than rounded. */
function parseStars(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
  if (typeof value === "string" && /^[1-5]$/.test(value.trim())) return Number(value.trim());
  return null;
}

/**
 * A book slot can be scored once its month is reached: the current pick or earlier,
 * or any saved pick while the catalog is unselected. Prompts and an empty
 * second-book slot have nothing to score.
 */
export function isRateable(pick: RatingPick | undefined, slot: BookSlot, reachedThrough: string | null): boolean {
  if (!pick || pick.kind !== "book") return false;
  if (slot === "also" && !pick.hasSecondBook) return false;
  return reachedThrough === null || pick.month <= reachedThrough;
}

function defaultStore(): RatingStore {
  return {
    async listPicks() {
      const rows = await getDb()
        .select({
          id: picks.id,
          month: picks.month,
          kind: picks.kind,
          alsoTitle: picks.alsoTitle,
          meetingSettled: picks.meetingSettled,
        })
        .from(picks);
      return rows.map((row) => ({
        id: row.id,
        month: row.month,
        kind: row.kind === "prompt" ? "prompt" : "book",
        hasSecondBook: row.alsoTitle != null && row.alsoTitle.trim() !== "",
        meetingSettled: row.meetingSettled === "skipped" || row.meetingSettled === "happened" ? row.meetingSettled : null,
      }));
    },
    async loadMeeting(now, timeZone) {
      return loadMeetingAnchor(now, timeZone);
    },
    async upsert(row) {
      const rows = await getDb()
        .insert(ratings)
        .values({
          pickId: row.pickId,
          slot: row.slot,
          userId: row.userId,
          stars: row.stars,
          updatedAt: row.updatedAt,
        })
        .onConflictDoUpdate({
          target: [ratings.pickId, ratings.slot, ratings.userId],
          set: { stars: row.stars, updatedAt: row.updatedAt },
        })
        .returning({ stars: ratings.stars });
      const saved = rows[0];
      if (!saved) throw new Error(`Pick ${row.pickId} rating save did not return a row`);
      return saved;
    },
  };
}

function postgresCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && typeof current.code === "string" && /^\d{5}$/.test(current.code)) {
      return current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return null;
}

function logRatingWriteFailure(error: unknown, pickId: string): void {
  console.error("saving a rating failed", { pickId, code: postgresCode(error) ?? undefined });
}
