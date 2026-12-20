import { describe, expect, test, vi } from "vitest";
import { CLUB_TIMEZONE } from "./club-date";
import {
  loadEditorPicks,
  loadFeaturedPick,
  loadHistory,
  mapPickRow,
  selectFeaturedPick,
  toHero,
  toHistory,
  type PickRecord,
} from "./picks";

function pick(month: string, overrides: Partial<PickRecord> = {}): PickRecord {
  return {
    id: month,
    month,
    kind: "book",
    promptText: null,
    title: `Title ${month}`,
    author: "Author",
    publishedYear: 2020,
    coverUrl: "https://covers.openlibrary.org/b/id/1-L.jpg",
    pageCount: 320,
    genre: "Fiction",
    lookupSource: null,
    lookupKey: null,
    alsoRead: null,
    ...overrides,
  };
}

const november = new Date("2026-11-08T20:00:00.000Z");

describe("featured pick", () => {
  test("chooses the pick for the current club month", () => {
    const rows = [pick("2026-09-01"), pick("2026-11-01"), pick("2026-12-01")];
    expect(selectFeaturedPick(rows, "2026-11-01")?.month).toBe("2026-11-01");
  });

  test("falls back to the latest earlier month", () => {
    const rows = [pick("2026-09-01"), pick("2026-10-01"), pick("2026-12-01")];
    expect(selectFeaturedPick(rows, "2026-11-01")?.month).toBe("2026-10-01");
  });

  test("does not feature a future month", () => {
    expect(selectFeaturedPick([pick("2026-12-01")], "2026-11-01")).toBeNull();
  });

  test("returns nothing when the club has no picks", () => {
    expect(selectFeaturedPick([], "2026-11-01")).toBeNull();
  });

  test("keeps an unmarked earlier month current when a later pick is saved", async () => {
    const state = await loadFeaturedPick({
      now: november,
      timeZone: CLUB_TIMEZONE,
      loadRows: async () => [pick("2026-10-01"), pick("2026-12-01")],
    });

    expect(state).toMatchObject({
      status: "ready",
      month: "2026-10-01",
      pickLabel: "Current pick",
      hero: { kind: "book", title: "Title 2026-10-01", monthLabel: "October 2026" },
    });
  });

  test("moves to the next saved pick once the earlier pick is marked happened", async () => {
    const state = await loadFeaturedPick({
      now: november,
      timeZone: CLUB_TIMEZONE,
      loadRows: async () => [pick("2026-10-01", { meetingSettled: "happened" }), pick("2026-12-01")],
    });

    expect(state).toMatchObject({
      status: "ready",
      month: "2026-12-01",
      pickLabel: "Current pick",
      hero: { kind: "book", title: "Title 2026-12-01", monthLabel: "December 2026" },
    });
  });

  test("says the page could not load when the query fails", async () => {
    const state = await loadFeaturedPick({
      now: november,
      timeZone: CLUB_TIMEZONE,
      loadRows: async () => {
        throw new Error("connection refused");
      },
    });

    expect(state).toEqual({ status: "error" });
  });

  test("is empty when the query succeeds and there is no pick", async () => {
    const state = await loadFeaturedPick({
      now: november,
      timeZone: CLUB_TIMEZONE,
      loadRows: async () => [],
    });

    expect(state).toEqual({ status: "empty" });
  });
});

describe("reading history", () => {
  test("orders every month newest first, including a future month, and marks the featured month", () => {
    const entries = toHistory(
      [
        pick("2026-09-01", { title: "September", pageCount: null }),
        pick("2026-12-01", { title: "December", pageCount: 180 }),
        pick("2026-11-01", { title: "November" }),
      ],
      "2026-10-01",
    );

    expect(entries.map((entry) => entry.month)).toEqual(["2026-12-01", "2026-11-01", "2026-09-01"]);
    expect(entries.every((entry) => entry.marked === false)).toBe(true);

    const marked = toHistory(
      [pick("2026-11-01"), pick("2026-12-01"), pick("2026-10-01", { title: "Fallback" })],
      "2026-11-01",
    );
    expect(marked.find((entry) => entry.month === "2026-11-01")?.marked).toBe(true);
    expect(marked.find((entry) => entry.month === "2026-12-01")?.marked).toBe(false);
  });

  test("keeps a book to its cover, author, page count, and genre, and a prompt to its text", () => {
    const entries = toHistory(
      [
        pick("2026-10-01", {
          title: "The Prestige",
          author: "Christopher Priest",
          pageCount: 404,
          publishedYear: 1995,
          genre: "Fiction",
          coverUrl: "https://covers.openlibrary.org/b/id/42-L.jpg",
        }),
        pick("2026-03-01", {
          kind: "prompt",
          promptText: "  Read a book from the year you were born.  ",
          title: null,
          author: null,
          publishedYear: null,
          coverUrl: null,
          pageCount: null,
          genre: null,
        }),
      ],
      null,
    );

    expect(entries).toEqual([
      {
        kind: "book",
        pickId: "2026-10-01",
        slot: "main",
        month: "2026-10-01",
        monthLabel: "October 2026",
        title: "The Prestige",
        author: "Christopher Priest",
        pageCount: 404,
        genre: "Fiction",
        coverUrl: "https://covers.openlibrary.org/b/id/42-M.jpg",
        marked: false,
        entryKey: "2026-10-01",
      },
      {
        kind: "prompt",
        month: "2026-03-01",
        monthLabel: "March 2026",
        promptText: "Read a book from the year you were born.",
        marked: false,
        entryKey: "2026-03-01",
      },
    ]);
  });

  test("lists an additional book immediately after that month's main book", () => {
    const entries = toHistory(
      [
        pick("2026-10-01", {
          title: "Somebody is Walking on Your Grave",
          author: "Mariana Enriquez",
          alsoRead: {
            title: "The Wicker Husband",
            author: "Ursula Wills",
            publishedYear: null,
            coverUrl: "https://covers.openlibrary.org/b/id/99-L.jpg",
            pageCount: 336,
            genre: "Romance",
          },
        }),
        pick("2026-09-01", { title: "The Prestige" }),
      ],
      "2026-10-01",
    );

    expect(entries.map((entry) => (entry.kind === "book" ? entry.title : entry.promptText))).toEqual([
      "Somebody is Walking on Your Grave",
      "The Wicker Husband",
      "The Prestige",
    ]);
    expect(entries.map((entry) => entry.month)).toEqual(["2026-10-01", "2026-10-01", "2026-09-01"]);
    expect(entries.map((entry) => entry.entryKey)).toEqual(["2026-10-01", "2026-10-01:also", "2026-09-01"]);
    expect(entries.map((entry) => (entry.kind === "book" ? [entry.pickId, entry.slot] : null))).toEqual([
      ["2026-10-01", "main"],
      ["2026-10-01", "also"],
      ["2026-09-01", "main"],
    ]);
    expect(entries.filter((entry) => entry.month === "2026-10-01").every((entry) => entry.marked)).toBe(true);
    expect(entries[1]).toMatchObject({
      pageCount: 336,
      genre: "Romance",
      coverUrl: "https://covers.openlibrary.org/b/id/99-M.jpg",
    });
    expect(entries[1]).not.toHaveProperty("publishedYear");
  });

  test("keeps the stored genre, including a parenthetical the chart shortens", () => {
    const entries = toHistory(
      [
        pick("2024-06-01", {
          title: "Shadow of the Wind",
          author: "Carlos Ruiz Zafon",
          genre: "Gothic mystery / historical fiction",
          pageCount: null,
          publishedYear: 2001,
        }),
      ],
      null,
    );

    expect(entries).toEqual([
      {
        kind: "book",
        pickId: "2024-06-01",
        slot: "main",
        month: "2024-06-01",
        monthLabel: "June 2024",
        title: "Shadow of the Wind",
        author: "Carlos Ruiz Zafon",
        pageCount: null,
        genre: "Gothic mystery / historical fiction",
        coverUrl: "https://covers.openlibrary.org/b/id/1-M.jpg",
        marked: false,
        entryKey: "2024-06-01",
      },
    ]);
  });

  test("is an empty list when the club has no picks", () => {
    expect(toHistory([], null)).toEqual([]);
  });

  test("returns every pick for the editor and does not call a failed load empty", async () => {
    const rows = [pick("2026-11-01"), pick("2026-10-01")];
    await expect(loadEditorPicks({ loadRows: async () => rows })).resolves.toEqual({
      status: "ready",
      picks: rows,
    });

    await expect(
      loadEditorPicks({
        loadRows: async () => {
          throw new Error("connection refused");
        },
      }),
    ).resolves.toEqual({ status: "error" });
  });

  test("says the history could not load when the query fails", async () => {
    const state = await loadHistory({
      loadRows: async () => {
        throw new Error("connection refused");
      },
    });

    expect(state).toEqual({ status: "error" });
  });

  test("returns every stored pick when the query succeeds", async () => {
    const state = await loadHistory({
      markedMonth: "2026-11-01",
      loadRows: async () => [pick("2026-11-01"), pick("2026-12-01")],
    });

    expect(state.status).toBe("ready");
    if (state.status !== "ready") {
      return;
    }
    expect(state.entries.map((entry) => entry.month)).toEqual(["2026-12-01", "2026-11-01"]);
    expect(state.entries[1]?.marked).toBe(true);
  });
});

describe("hero fields", () => {
  test("shows a book's filled fields and omits the empty ones", () => {
    const hero = toHero(
      pick("2026-10-01", {
        publishedYear: null,
        pageCount: null,
        genre: "  ",
        coverUrl: null,
      }),
    );

    expect(hero).toEqual({
      kind: "book",
      monthLabel: "October 2026",
      title: "Title 2026-10-01",
      author: "Author",
      publishedYear: null,
      pageCount: null,
      genre: null,
      coverUrl: null,
    });
  });

  test("drops a cover whose host is not covers.openlibrary.org", () => {
    const row = pick("2026-10-01", { coverUrl: "https://example.com/cover.jpg" });
    const hero = toHero(row);
    expect(hero).toMatchObject({ kind: "book", coverUrl: null });
    expect(toHistory([row], null)[0]).toMatchObject({ kind: "book", coverUrl: null });
  });

  test("keeps a stored Open Library id on the record and does not ask Open Library to draw it", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    try {
      const record = mapPickRow({
        id: "pick-1",
        month: "2026-11-01",
        kind: "book",
        promptText: null,
        title: "The Left Hand of Darkness",
        author: "Ursula K. Le Guin",
        publishedYear: 1969,
        coverUrl: "https://covers.openlibrary.org/b/id/8739161-L.jpg",
        pageCount: 304,
        genre: "Science fiction",
        lookupSource: "open_library",
        lookupKey: "OL45883W",
        alsoTitle: null,
        alsoAuthor: null,
        alsoPublishedYear: null,
        alsoCoverUrl: null,
        alsoPageCount: null,
        alsoGenre: null,
        alsoLookupSource: null,
        alsoLookupKey: null,
        meetingSettled: null,
      });

      expect(record.lookupSource).toBe("open_library");
      expect(record.alsoRead).toBeNull();
      expect(record.lookupKey).toBe("OL45883W");
      expect(toHero(record)).toEqual({
        kind: "book",
        monthLabel: "November 2026",
        title: "The Left Hand of Darkness",
        author: "Ursula K. Le Guin",
        publishedYear: 1969,
        pageCount: 304,
        genre: "Science fiction",
        coverUrl: "https://covers.openlibrary.org/b/id/8739161-L.jpg",
      });
      expect(toHero(record)).not.toHaveProperty("lookupKey");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("shows prompt text and none of the book fields", () => {
    const hero = toHero(
      pick("2026-03-01", {
        kind: "prompt",
        promptText: "  Read a book from the year you were born.  ",
        title: "Should not show",
        author: "Should not show",
        publishedYear: 1990,
        coverUrl: "https://covers.openlibrary.org/b/id/9-L.jpg",
        pageCount: 100,
        genre: "Memoir",
      }),
    );

    expect(hero).toEqual({
      kind: "prompt",
      monthLabel: "March 2026",
      promptText: "Read a book from the year you were born.",
    });
  });
});
