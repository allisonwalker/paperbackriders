import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import {
  clearSecondBook,
  deletePick,
  insertPick,
  MEETING_BLOCKS_DELETE,
  savePick,
  updatePick,
  type PickStore,
  type StoredPick,
} from "./pick-records";
import { MemberRequiredError } from "./members";
import type { PickDraft } from "./validation";

const root = path.resolve(import.meta.dirname, "..");

function book(overrides: Record<string, unknown> = {}) {
  return {
    month: "2026-11",
    kind: "book",
    title: "The Left Hand of Darkness",
    author: "Ursula K. Le Guin",
    publishedYear: "",
    coverUrl: "",
    pageCount: "",
    genre: "",
    promptText: "This must not be stored on a book",
    ...overrides,
  };
}

function prompt(overrides: Record<string, unknown> = {}) {
  return {
    month: "2026-03",
    kind: "prompt",
    promptText: " Read a book from the year you were born. ",
    title: "Should not be stored",
    author: "Should not be stored",
    publishedYear: "1990",
    coverUrl: "https://covers.openlibrary.org/b/id/1-L.jpg",
    pageCount: "100",
    genre: "Memoir",
    ...overrides,
  };
}

function codedError(code: string, message = "database rejected the row"): Error {
  const error = new Error(message) as Error & { code?: string; cause?: unknown };
  error.code = code;
  return error;
}

function memoryStore(options?: {
  rows?: StoredPick[];
  blockedId?: string | null;
  insertError?: () => Error;
  clearError?: () => Error;
  deleteError?: () => Error;
}) {
  const rows = [...(options?.rows ?? [])];
  const calls = { insert: 0, update: 0, clearSecondBook: 0, delete: 0, find: 0 };
  let nextId = rows.length + 1;
  const store: PickStore = {
    async findByMonth(month) {
      calls.find += 1;
      return rows.find((row) => row.month === month) ?? null;
    },
    async insert(draft) {
      calls.insert += 1;
      if (options?.insertError) throw options.insertError();
      if (rows.some((row) => row.month === draft.month)) throw codedError("23505");
      const stored = toStored(`pick-${nextId}`, draft);
      nextId += 1;
      rows.push(stored);
      return stored;
    },
    async update(id, draft) {
      calls.update += 1;
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return null;
      const stored = toStored(id, draft);
      rows[index] = stored;
      return stored;
    },
    async clearSecondBook(id) {
      calls.clearSecondBook += 1;
      if (options?.clearError) throw options.clearError();
      return rows.find((row) => row.id === id) ?? null;
    },
    async deleteIfUnreferenced(id) {
      calls.delete += 1;
      if (options?.deleteError) throw options.deleteError();
      if (options?.blockedId === id) return "blocked";
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return "missing";
      rows.splice(index, 1);
      return "deleted";
    },
  };
  return { rows, calls, store };
}

function toStored(id: string, draft: PickDraft): StoredPick {
  return { ...draft, id };
}

function explodingStore(): PickStore {
  const fail = async () => {
    throw new Error("the store should not be touched");
  };
  return { findByMonth: fail, insert: fail, update: fail, clearSecondBook: fail, deleteIfUnreferenced: fail };
}

const member = async () => ({ email: "member@example.com", userId: "user-1" });
const nobody = async () => null;
const activeMembers = { isActive: async () => true };
const inactiveMembers = { isActive: async () => false };

function options(
  store: PickStore,
  readSession: typeof member | typeof nobody = member,
  memberStore: typeof activeMembers | typeof inactiveMembers = activeMembers,
) {
  return { store, readSession, memberStore };
}

describe("member writes", () => {
  test("a caller without an active membership cannot insert, update, or delete", async () => {
    const memory = memoryStore();
    const denied = [
      options(explodingStore(), nobody),
      options(explodingStore(), member, inactiveMembers),
      options(explodingStore(), async () => ({ email: "member@example.com", userId: "" }), activeMembers),
    ];

    for (const opts of denied) {
      await expect(insertPick(book(), opts)).rejects.toBeInstanceOf(MemberRequiredError);
      await expect(updatePick(book(), opts)).rejects.toBeInstanceOf(MemberRequiredError);
      await expect(clearSecondBook({ month: "2026-11" }, opts)).rejects.toBeInstanceOf(MemberRequiredError);
      await expect(deletePick({ month: "2026-11" }, opts)).rejects.toBeInstanceOf(MemberRequiredError);
      await expect(savePick(book(), opts)).rejects.toBeInstanceOf(MemberRequiredError);
    }

    expect(memory.calls).toEqual({ insert: 0, update: 0, clearSecondBook: 0, delete: 0, find: 0 });
  });

  test("saving a prompt clears the second-book columns", () => {
    const source = readFileSync(path.join(root, "lib/pick-records.ts"), "utf8");
    const start = source.indexOf("function rowValues");
    const body = source.slice(start, source.indexOf("function toStored"));

    expect(body).toContain('draft.kind === "prompt"');
    for (const column of [
      "alsoTitle",
      "alsoAuthor",
      "alsoPublishedYear",
      "alsoCoverUrl",
      "alsoPageCount",
      "alsoGenre",
      "alsoLookupSource",
      "alsoLookupKey",
    ]) {
      expect(body).toContain(`${column}: null`);
    }
  });

  test("each write function calls requireMember", () => {
    const source = readFileSync(path.join(root, "lib/pick-records.ts"), "utf8");
    for (const name of ["insertPick", "updatePick", "clearSecondBook", "deletePick", "savePick"]) {
      expect(functionBody(source, name)).toContain("requireMember(");
    }
  });

  test("saves a book by hand with manual lookup and empty optional fields", async () => {
    const memory = memoryStore();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));

    try {
      const result = await savePick(book(), options(memory.store));
      expect(result).toMatchObject({ status: "saved", month: "2026-11-01", coverDropped: false });
      expect(memory.calls.insert).toBe(1);
      expect(memory.rows).toHaveLength(1);
      expect(memory.rows[0]).toMatchObject({
        month: "2026-11-01",
        kind: "book",
        title: "The Left Hand of Darkness",
        author: "Ursula K. Le Guin",
        publishedYear: null,
        coverUrl: null,
        pageCount: null,
        genre: null,
        promptText: null,
        lookupSource: "manual",
        lookupKey: null,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("stores a chosen Open Library work without calling Open Library again", async () => {
    const memory = memoryStore();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));

    try {
      const result = await savePick(
        book({
          lookupSource: "open_library",
          lookupKey: "OL45883W",
          publishedYear: "1969",
          pageCount: "304",
          genre: "Science fiction",
          coverUrl: "https://covers.openlibrary.org/b/id/8739161-L.jpg",
        }),
        options(memory.store),
      );

      expect(result).toMatchObject({ status: "saved", coverDropped: false });
      expect(memory.rows[0]).toMatchObject({
        lookupSource: "open_library",
        lookupKey: "OL45883W",
        publishedYear: 1969,
        pageCount: 304,
        genre: "Science fiction",
        coverUrl: "https://covers.openlibrary.org/b/id/8739161-L.jpg",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("a forged lookup key is stored as a hand entry and still saves", async () => {
    const memory = memoryStore();
    const result = await savePick(
      book({ lookupSource: "open_library", lookupKey: "https://evil.example/works/OL1W", title: "Typed" }),
      options(memory.store),
    );

    expect(result).toMatchObject({ status: "saved" });
    expect(memory.rows[0]).toMatchObject({ title: "Typed", lookupSource: "manual", lookupKey: null });
  });

  test("drops a foreign cover and still saves the book", async () => {
    const memory = memoryStore();
    const result = await savePick(book({ coverUrl: "https://example.com/cover.jpg", title: "Kept" }), options(memory.store));

    expect(result).toMatchObject({ status: "saved", coverDropped: true });
    expect(memory.rows[0]).toMatchObject({ title: "Kept", coverUrl: null, lookupSource: "manual" });
  });

  test("saves a prompt with no book fields", async () => {
    const memory = memoryStore();
    const result = await savePick(prompt(), options(memory.store));

    expect(result).toMatchObject({ status: "saved", month: "2026-03-01", coverDropped: false });
    expect(memory.rows[0]).toEqual({
      id: memory.rows[0]?.id,
      month: "2026-03-01",
      kind: "prompt",
      promptText: "Read a book from the year you were born.",
      title: null,
      author: null,
      publishedYear: null,
      coverUrl: null,
      pageCount: null,
      genre: null,
      lookupSource: null,
      lookupKey: null,
    });
  });

  test("a second save of the same month updates that row", async () => {
    const memory = memoryStore();
    const opts = options(memory.store);
    const first = await savePick(book({ month: "2026-11" }), opts);
    const second = await savePick(book({ month: "2026-11-15", title: "Corrected" }), opts);

    expect(first).toMatchObject({ status: "saved" });
    expect(second).toMatchObject({ status: "saved", month: "2026-11-01" });
    expect(memory.calls.insert).toBe(1);
    expect(memory.calls.update).toBe(1);
    expect(memory.rows).toHaveLength(1);
    expect(memory.rows[0]).toMatchObject({ title: "Corrected", month: "2026-11-01" });
    if (first.status === "saved") expect(memory.rows[0]?.id).toBe(first.id);
  });

  test("changing book to prompt clears the book fields, and prompt to book clears the prompt", async () => {
    const memory = memoryStore();
    const opts = options(memory.store);
    const created = await savePick(book({ month: "2026-04", publishedYear: "1969", genre: "Fiction" }), opts);
    await savePick(prompt({ month: "2026-04" }), opts);

    expect(memory.rows).toHaveLength(1);
    expect(memory.rows[0]).toMatchObject({
      kind: "prompt",
      promptText: "Read a book from the year you were born.",
      title: null,
      author: null,
      publishedYear: null,
      coverUrl: null,
      pageCount: null,
      genre: null,
      lookupSource: null,
      lookupKey: null,
    });
    if (created.status === "saved") expect(memory.rows[0]?.id).toBe(created.id);

    await savePick(book({ month: "2026-04", title: "Now a book" }), opts);
    expect(memory.rows[0]).toMatchObject({
      kind: "book",
      title: "Now a book",
      promptText: null,
      lookupSource: "manual",
      lookupKey: null,
    });
    expect(memory.rows).toHaveLength(1);
  });

  test("does not write when the form is invalid", async () => {
    const result = await savePick(book({ author: "  " }), options(explodingStore()));
    expect(result).toMatchObject({ status: "invalid", errors: { author: "Enter an author." } });
  });

  test("an insert that loses a unique race updates the existing month", async () => {
    const seeded: StoredPick = {
      id: "pick-1",
      month: "2026-11-01",
      kind: "book",
      title: "Old",
      author: "Old Author",
      promptText: null,
      publishedYear: null,
      coverUrl: null,
      pageCount: null,
      genre: null,
      lookupSource: "manual",
      lookupKey: null,
    };
    const memory = memoryStore({ rows: [seeded], insertError: () => codedError("23505") });
    const result = await insertPick(book({ title: "New" }), options(memory.store));

    expect(result).toMatchObject({ status: "saved", id: "pick-1" });
    expect(memory.calls).toMatchObject({ insert: 1, update: 1 });
    expect(memory.rows).toHaveLength(1);
    expect(memory.rows[0]?.title).toBe("New");
  });

  test("a check failure is not saved and the log omits the database url", async () => {
    const databaseUrl = "postgres://user:password@db.example/paperback";
    const memory = memoryStore({ insertError: () => codedError("23514", `failed ${databaseUrl}`) });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const result = await savePick(book(), options(memory.store));
      expect(result).toEqual({ status: "error" });
      expect(memory.rows).toHaveLength(0);
      expect(spy.mock.calls.flat().join(" ")).not.toContain(databaseUrl);
    } finally {
      spy.mockRestore();
    }
  });

  test("refuses to delete a pick the meeting points at, and the pick remains", async () => {
    const seeded: StoredPick = {
      id: "pick-9",
      month: "2026-11-01",
      kind: "book",
      title: "Held",
      author: "Author",
      promptText: null,
      publishedYear: null,
      coverUrl: null,
      pageCount: null,
      genre: null,
      lookupSource: "manual",
      lookupKey: null,
    };
    const memory = memoryStore({ rows: [seeded], blockedId: "pick-9" });
    const result = await deletePick({ month: "2026-11" }, options(memory.store));

    expect(result).toEqual({ status: "blocked", message: MEETING_BLOCKS_DELETE });
    expect(memory.rows).toEqual([seeded]);
    expect(memory.calls.insert).toBe(0);
    expect(memory.calls.update).toBe(0);
  });

  test("a foreign-key refusal also leaves the pick in place", async () => {
    const seeded: StoredPick = {
      id: "pick-9",
      month: "2026-11-01",
      kind: "book",
      title: "Held",
      author: "Author",
      promptText: null,
      publishedYear: null,
      coverUrl: null,
      pageCount: null,
      genre: null,
      lookupSource: "manual",
      lookupKey: null,
    };
    const wrapped = new Error("wrapped");
    wrapped.cause = codedError("23503");
    const memory = memoryStore({ rows: [seeded], deleteError: () => wrapped });
    const result = await deletePick({ month: "2026-11-01" }, options(memory.store));

    expect(result).toEqual({ status: "blocked", message: MEETING_BLOCKS_DELETE });
    expect(memory.rows).toEqual([seeded]);
  });

  test("deletes a month the meeting does not point at", async () => {
    const memory = memoryStore();
    const opts = options(memory.store);
    await savePick(book(), opts);
    const result = await deletePick({ month: "2026-11-01" }, opts);

    expect(result).toEqual({ status: "deleted", month: "2026-11-01" });
    expect(memory.rows).toHaveLength(0);
  });

  test("clearSecondBook validates the month, reports missing, clears a saved month, and returns error on failure", async () => {
    const memory = memoryStore();
    const opts = options(memory.store);

    await expect(clearSecondBook({ month: "not-a-month" }, opts)).resolves.toEqual({
      status: "invalid",
      message: "Choose a saved month.",
    });
    await expect(clearSecondBook({ month: "2026-11" }, opts)).resolves.toEqual({
      status: "missing",
      message: "That month is not saved.",
    });

    const saved = await savePick(book({ month: "2026-11" }), opts);
    expect(saved.status).toBe("saved");
    const cleared = await clearSecondBook({ month: "2026-11-20" }, opts);
    expect(cleared).toMatchObject({ status: "cleared", month: "2026-11-01" });
    expect(memory.calls.clearSecondBook).toBe(1);

    const failing = memoryStore({ rows: memory.rows, clearError: () => codedError("40001") });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(clearSecondBook({ month: "2026-11" }, options(failing.store))).resolves.toEqual({
        status: "error",
        message: "The second book could not be cleared.",
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("defaultStore clears also-slot ratings and attributions in one transaction and preserves scores when editing a book title", () => {
    const source = readFileSync(path.join(root, "lib/pick-records.ts"), "utf8");
    const updateStart = source.indexOf("async update(id, draft)");
    const clearStart = source.indexOf("async clearSecondBook(id)");
    const deleteStart = source.indexOf("async deleteIfUnreferenced(id)");

    const updateBody = source.slice(updateStart, clearStart);
    const clearBody = source.slice(clearStart, deleteStart);

    // Prompt conversion clears both slots' ratings and attributions in one transaction.
    expect(updateBody).toContain('if (draft.kind === "prompt")');
    expect(updateBody).toContain("getDb().transaction");
    expect(updateBody).toContain("tx.delete(ratings).where(eq(ratings.pickId, id))");
    expect(updateBody).toContain("tx.delete(bookAttributions).where(eq(bookAttributions.pickId, id))");

    // Book update (e.g. editing a title) runs outside the prompt branch and does not delete ratings or attributions.
    const bookBranch = updateBody.slice(updateBody.indexOf("return row ? toStored(row) : null;\n        });"));
    expect(bookBranch).not.toContain(".delete(");

    // Clearing the second book deletes only slot = "also" ratings and attributions in one transaction with clearing also_*.
    expect(clearBody).toContain("getDb().transaction");
    expect(clearBody).toContain('tx.delete(ratings).where(and(eq(ratings.pickId, id), eq(ratings.slot, "also")))');
    expect(clearBody).toContain('tx.delete(bookAttributions).where(and(eq(bookAttributions.pickId, id), eq(bookAttributions.slot, "also")))');
    expect(clearBody).not.toContain('"main"');
    for (const column of [
      "alsoTitle",
      "alsoAuthor",
      "alsoPublishedYear",
      "alsoCoverUrl",
      "alsoPageCount",
      "alsoGenre",
      "alsoLookupSource",
      "alsoLookupKey",
    ]) {
      expect(clearBody).toContain(`${column}: null`);
    }
  });
});

describe("this story does not call a catalog", () => {
  test("the write path does not call Goodreads or Open Library", () => {
    const files = [
      "lib/validation.ts",
      "lib/pick-records.ts",
      "app/edit/pick-actions.ts",
      "app/edit/pick-form.tsx",
      "app/edit/book-search.tsx",
      "app/edit/lookup-action.ts",
      "app/edit/edit-screen.tsx",
      "app/edit/page.tsx",
      "app/edit/editor-query.ts",
    ];

    for (const file of files) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source.toLowerCase()).not.toContain("goodreads");
      expect(source).not.toMatch(/openlibrary\.org\/search/);
      expect(source).not.toMatch(/\bfetch\s*\(/);
    }
  });

  test("the editor render is not the write, and the action does not touch the database itself", () => {
    const page = readFileSync(path.join(root, "app/edit/page.tsx"), "utf8");
    const screen = readFileSync(path.join(root, "app/edit/edit-screen.tsx"), "utf8");
    const form = readFileSync(path.join(root, "app/edit/pick-form.tsx"), "utf8");
    const actions = readFileSync(path.join(root, "app/edit/pick-actions.ts"), "utf8");

    expect(page).toContain("clubMonthStart");
    expect(page).toContain("clubTimeZone");
    expect(page).not.toContain("requireRecordKeeper");
    expect(screen).not.toContain("requireRecordKeeper");
    expect(screen).not.toContain("getDb");
    expect(form).not.toContain("requireRecordKeeper");
    expect(form).not.toContain("getDb");
    expect(form).not.toMatch(/alsoTitle|alsoAuthor|also_title|also_author/);
    expect(actions).toContain("savePick");
    expect(actions).toContain("deletePick");
    expect(actions).toContain("MemberRequiredError");
    expect(actions).toContain("redirect(");
    expect(actions).not.toContain("getDb(");
    expect(actions).not.toContain(".insert(");
    expect(actions).not.toContain(".update(");
    expect(actions).not.toContain(".delete(");
  });
});

function functionBody(source: string, name: string): string {
  const marker = `export async function ${name}`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`missing ${name}`);
  const rest = source.slice(start + marker.length);
  const next = rest.search(/\nexport async function |\nfunction storeFrom/);
  return next === -1 ? rest : rest.slice(0, next);
}
