import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { CLUB_TIMEZONE } from "./club-date";
import type { CurrentMeeting } from "./current-pick";
import { MemberRequiredError } from "./members";
import {
  isRateable,
  parseRatingInput,
  saveRating,
  type RatingPick,
  type RatingRow,
  type RatingStore,
} from "./rating-records";

const OCT = "0c70be70-0000-4000-8000-000000000010";
const SEP = "5e970000-0000-4000-8000-000000000009";
const DEC = "dec00000-0000-4000-8000-000000000012";
const MAR = "3a700000-0000-4000-8000-000000000003";
const MISSING = "00000000-0000-4000-8000-000000000000";

/** November 8, 2026 in the club timezone. October's meeting is still ahead, so October is current. */
const now = new Date("2026-11-08T20:00:00.000Z");

const roster: RatingPick[] = [
  { id: MAR, month: "2026-03-01", kind: "prompt", hasSecondBook: false, meetingSettled: "happened" },
  { id: SEP, month: "2026-09-01", kind: "book", hasSecondBook: false, meetingSettled: "happened" },
  { id: OCT, month: "2026-10-01", kind: "book", hasSecondBook: true, meetingSettled: null },
  { id: DEC, month: "2026-12-01", kind: "book", hasSecondBook: true, meetingSettled: null },
];

const octoberMeeting: CurrentMeeting = { pickId: OCT, meetingDay: "2026-11-18" };

type StoredRating = RatingRow & { id: string };

function memoryStore(options?: { picks?: RatingPick[]; meeting?: CurrentMeeting | null }) {
  const rows = new Map<string, StoredRating>();
  let nextId = 1;
  const store: RatingStore = {
    async listPicks() {
      return (options?.picks ?? roster).map((pick) => ({ ...pick }));
    },
    async loadMeeting() {
      return options?.meeting === undefined ? octoberMeeting : options.meeting;
    },
    async upsert(row) {
      const key = `${row.pickId}:${row.slot}:${row.userId}`;
      const existing = rows.get(key);
      const saved = { ...row, id: existing?.id ?? `rating-${nextId++}` };
      rows.set(key, saved);
      return { stars: saved.stars };
    },
  };
  return { store, rows: () => [...rows.values()] };
}

function explodingStore(): RatingStore {
  const fail = async () => {
    throw new Error("the store should not be touched");
  };
  return { listPicks: fail, loadMeeting: fail, upsert: fail };
}

const member = async () => ({ email: "member@example.com", userId: "user-1" });
const otherMember = async () => ({ email: "other@example.com", userId: "user-2" });
const nobody = async () => null;
const activeMembers = { isActive: async () => true };
const inactiveMembers = { isActive: async () => false };

function options(
  store: RatingStore,
  readSession: () => Promise<{ email: string; userId: string } | null> = member,
  memberStore = activeMembers,
) {
  return { store, readSession, memberStore, now, timeZone: CLUB_TIMEZONE };
}

describe("save a rating", () => {
  test("a caller without an active membership cannot score, and the store is never touched", async () => {
    const input = { pickId: OCT, slot: "main", stars: "4" };

    await expect(saveRating(input, options(explodingStore(), nobody))).rejects.toBeInstanceOf(MemberRequiredError);
    await expect(saveRating(input, options(explodingStore(), member, inactiveMembers))).rejects.toBeInstanceOf(
      MemberRequiredError,
    );
  });

  test("requireMember runs inside the write, before any input or row is read", () => {
    const source = readFileSync(new URL("./rating-records.ts", import.meta.url), "utf8");
    const body = source.slice(
      source.indexOf("export async function saveRating"),
      source.indexOf("export function parseRatingInput"),
    );

    expect(body.indexOf("requireMember(")).toBeGreaterThan(-1);
    expect(body.indexOf("requireMember(")).toBeLessThan(body.indexOf("parseRatingInput("));
    expect(body.indexOf("requireMember(")).toBeLessThan(body.indexOf("listPicks("));
    expect(body).toContain("userId: member.userId");
    expect(body).not.toContain("input.userId");
    expect(body).not.toContain("getDb(");
  });

  test("sets stars on a reached main book under the session's user id", async () => {
    const memory = memoryStore();

    const result = await saveRating({ pickId: OCT, slot: "main", stars: "4" }, options(memory.store));

    expect(result).toEqual({ status: "saved", pickId: OCT, slot: "main", stars: 4 });
    expect(memory.rows()).toEqual([
      { id: "rating-1", pickId: OCT, slot: "main", userId: "user-1", stars: 4, updatedAt: now },
    ]);
  });

  test("a browser-submitted user id is ignored", async () => {
    const memory = memoryStore();
    const forged = { pickId: OCT, slot: "main", stars: "2", userId: "user-2" } as Parameters<typeof saveRating>[0];

    await saveRating(forged, options(memory.store));

    expect(memory.rows().map((row) => row.userId)).toEqual(["user-1"]);
  });

  test("changing a score updates the same row instead of adding another", async () => {
    const memory = memoryStore();

    await saveRating({ pickId: OCT, slot: "main", stars: "4" }, options(memory.store));
    const changed = await saveRating({ pickId: OCT, slot: "main", stars: "2" }, options(memory.store));

    expect(changed).toMatchObject({ status: "saved", stars: 2 });
    expect(memory.rows()).toHaveLength(1);
    expect(memory.rows()[0]).toMatchObject({ id: "rating-1", stars: 2 });
  });

  test("each member has their own row, and main and also are separate books", async () => {
    const memory = memoryStore();

    await saveRating({ pickId: OCT, slot: "main", stars: "5" }, options(memory.store));
    await saveRating({ pickId: OCT, slot: "also", stars: "3" }, options(memory.store));
    await saveRating({ pickId: OCT, slot: "main", stars: "1" }, options(memory.store, otherMember));

    expect(memory.rows().map((row) => [row.slot, row.userId, row.stars])).toEqual([
      ["main", "user-1", 5],
      ["also", "user-1", 3],
      ["main", "user-2", 1],
    ]);
  });

  test("an earlier book can be scored", async () => {
    const memory = memoryStore();

    await expect(saveRating({ pickId: SEP, slot: "main", stars: "3" }, options(memory.store))).resolves.toMatchObject({
      status: "saved",
    });
  });

  test("refuses a future month, including its second book", async () => {
    const memory = memoryStore();

    await expect(saveRating({ pickId: DEC, slot: "main", stars: "3" }, options(memory.store))).resolves.toEqual({
      status: "refused",
    });
    await expect(saveRating({ pickId: DEC, slot: "also", stars: "3" }, options(memory.store))).resolves.toEqual({
      status: "refused",
    });
    expect(memory.rows()).toEqual([]);
  });

  test("refuses a prompt month, an empty second-book slot, and a pick that does not exist", async () => {
    const memory = memoryStore();

    for (const input of [
      { pickId: MAR, slot: "main", stars: "3" },
      { pickId: SEP, slot: "also", stars: "3" },
      { pickId: MISSING, slot: "main", stars: "3" },
    ]) {
      await expect(saveRating(input, options(memory.store))).resolves.toEqual({ status: "refused" });
    }
    expect(memory.rows()).toEqual([]);
  });

  test("once October's meeting has happened and nothing later is current, every saved book is reached", async () => {
    const memory = memoryStore({
      picks: roster.filter((pick) => pick.id !== DEC).map((pick) => ({ ...pick, meetingSettled: "happened" })),
      meeting: null,
    });

    await expect(saveRating({ pickId: OCT, slot: "also", stars: "5" }, options(memory.store))).resolves.toMatchObject({
      status: "saved",
    });
  });

  test("rejects anything other than a whole star from 1 to 5, a known slot, and a pick id", async () => {
    const memory = memoryStore();

    for (const input of [
      { pickId: OCT, slot: "main", stars: "0" },
      { pickId: OCT, slot: "main", stars: "6" },
      { pickId: OCT, slot: "main", stars: "2.5" },
      { pickId: OCT, slot: "main", stars: "" },
      { pickId: OCT, slot: "main", stars: null },
      { pickId: OCT, slot: "third", stars: "3" },
      { pickId: "not-a-uuid", slot: "main", stars: "3" },
      { pickId: null, slot: "main", stars: "3" },
    ]) {
      await expect(saveRating(input, options(memory.store))).resolves.toEqual({ status: "invalid" });
    }
    expect(memory.rows()).toEqual([]);
  });

  test("a database check refusing the slot reads as refused; any other failure is an error logged by pick id only", async () => {
    const refusing = memoryStore();
    refusing.store.upsert = async () => {
      throw Object.assign(new Error("Prompt months cannot store ratings"), { code: "23514" });
    };
    await expect(saveRating({ pickId: OCT, slot: "main", stars: "3" }, options(refusing.store))).resolves.toEqual({
      status: "refused",
    });

    const failing = memoryStore();
    failing.store.upsert = async () => {
      throw new Error("connect failed for postgres://secret@host/db");
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(saveRating({ pickId: OCT, slot: "main", stars: "3" }, options(failing.store))).resolves.toEqual({
        status: "error",
      });
      expect(log).toHaveBeenCalledWith("saving a rating failed", { pickId: OCT, code: undefined });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/postgres:\/\/|user-1|member@example\.com/);
    } finally {
      log.mockRestore();
    }
  });

  test("the database write is an upsert on the one unique row per member per book", () => {
    const source = readFileSync(new URL("./rating-records.ts", import.meta.url), "utf8");

    expect(source).toContain("onConflictDoUpdate");
    expect(source).toContain("target: [ratings.pickId, ratings.slot, ratings.userId]");
  });
});

describe("rating input and reach rules", () => {
  test("parses whole stars from a form string or a number", () => {
    expect(parseRatingInput({ pickId: ` ${OCT} `, slot: "also", stars: " 5 " })).toEqual({
      pickId: OCT,
      slot: "also",
      stars: 5,
    });
    expect(parseRatingInput({ pickId: OCT, slot: "main", stars: 1 })).toEqual({ pickId: OCT, slot: "main", stars: 1 });
    expect(parseRatingInput({ pickId: OCT, slot: "main", stars: 1.5 })).toBeNull();
    expect(parseRatingInput({ pickId: OCT, slot: "main", stars: "05" })).toBeNull();
  });

  test("a month is reached when it is on or before the boundary, or when every pick is reached", () => {
    const october = roster.find((pick) => pick.id === OCT);
    const december = roster.find((pick) => pick.id === DEC);

    expect(isRateable(october, "main", "2026-10-01")).toBe(true);
    expect(isRateable(december, "main", "2026-10-01")).toBe(false);
    expect(isRateable(december, "main", null)).toBe(true);
    expect(isRateable(october, "main", "0001-01-01")).toBe(false);
    expect(isRateable(undefined, "main", null)).toBe(false);
  });
});
