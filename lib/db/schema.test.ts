import { readFileSync } from "node:fs";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, test } from "vitest";
import { user } from "./auth-schema";
import * as schema from "./schema";
import { bookAttributions, meetings, members, picks, places, ratings, visits } from "./schema";

describe("pick table", () => {
  test("is a pick table and has no current-pick flag", () => {
    expect(Object.keys(schema)).toEqual([
      "picks",
      "meetings",
      "places",
      "visits",
      "members",
      "ratings",
      "bookAttributions",
    ]);
    expect(getTableName(picks)).toBe("picks");

    const columns = Object.keys(getTableColumns(picks));
    expect(columns).toEqual([
      "id",
      "month",
      "kind",
      "promptText",
      "title",
      "author",
      "publishedYear",
      "coverUrl",
      "pageCount",
      "genre",
      "lookupSource",
      "lookupKey",
      "alsoTitle",
      "alsoAuthor",
      "alsoPublishedYear",
      "alsoCoverUrl",
      "alsoPageCount",
      "alsoGenre",
      "alsoLookupSource",
      "alsoLookupKey",
      "meetingSettled",
    ]);
    expect(columns).not.toContain("isCurrent");
    expect(columns).not.toContain("currentPick");
  });

  test("constrains a month to the first day and a row to one book or one prompt", () => {
    const dialect = new PgDialect();
    const checks = getTableConfig(picks).checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));

    const month = checks.find((constraint) => constraint.name === "picks_month_is_first_day");
    const shape = checks.find((constraint) => constraint.name === "picks_book_or_prompt");
    const also = checks.find((constraint) => constraint.name === "picks_also_book");
    const settled = checks.find((constraint) => constraint.name === "picks_meeting_settled");

    expect(month?.sql).toContain("extract(day from");
    expect(shape?.sql).toContain("kind");
    expect(shape?.sql).toContain("'book'");
    expect(shape?.sql).toContain("'prompt'");
    expect(shape?.sql).toContain("prompt_text");
    expect(shape?.sql).toContain("title");
    expect(shape?.sql).toContain("author");
    expect(shape?.sql).toContain("published_year");
    expect(shape?.sql).toContain("cover_url");
    expect(shape?.sql).toContain("page_count");
    expect(shape?.sql).toContain("genre");
    expect(shape?.sql).toContain("lookup_source");
    expect(shape?.sql).toContain("lookup_key");
    expect(shape?.sql).toContain("'manual'");
    expect(shape?.sql).toContain("'open_library'");
    expect(shape?.sql).toContain("prompt_text\" is null");
    expect(shape?.sql).toContain("title\" is null");
    expect(also?.sql).toContain("also_title");
    expect(also?.sql).toContain("also_author");
    expect(also?.sql).toContain("also_published_year");
    expect(also?.sql).toContain("also_cover_url");
    expect(also?.sql).toContain("also_page_count");
    expect(also?.sql).toContain("also_genre");
    expect(also?.sql).toContain("also_lookup_source");
    expect(also?.sql).toContain("also_lookup_key");
    expect(also?.sql).toContain("'book'");
    expect(also?.sql).toContain("'open_library'");
    expect(also?.sql).toContain("'manual'");
    expect(settled?.sql).toContain("meeting_settled");
    expect(settled?.sql).toContain("'skipped'");
    expect(settled?.sql).toContain("'happened'");
  });

  test("the second-book migration follows the meeting migration", () => {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    const tags = journal.entries.map((entry) => entry.tag);
    const sql = readFileSync(new URL("../../drizzle/0005_perpetual_fixer.sql", import.meta.url), "utf8");

    expect(tags).toContain("0004_square_prodigy");
    expect(tags).toContain("0005_perpetual_fixer");
    expect(tags.indexOf("0005_perpetual_fixer")).toBeGreaterThan(tags.indexOf("0004_square_prodigy"));
    expect(sql).toContain('ADD COLUMN "also_title"');
    expect(sql).toContain('ADD COLUMN "also_lookup_key"');
    expect(sql).toContain("picks_also_book");
    expect(sql).not.toContain("meeting_settled");
  });

  test("the page stays on the Node.js runtime and confirms membership before catalog queries", () => {
    const source = readFileSync(new URL("../../app/page.tsx", import.meta.url), "utf8");
    expect(source).toContain('export const runtime = "nodejs"');
    expect(source).toContain("requireClubMember");
    expect(source).toContain("loadNextMeeting");
    expect(source).not.toMatch(/better-auth|requireRecordKeeper|cookies\(/);
    expect(source).not.toMatch(/openlibrary\.org\/search/);
    expect(source).not.toMatch(/\.delete\(/);
  });
});

describe("meeting table", () => {
  test("stores one meeting that points at a pick", () => {
    expect(getTableName(meetings)).toBe("meetings");
    expect(Object.keys(getTableColumns(meetings))).toEqual([
      "id",
      "pickId",
      "startsAt",
      "place",
      "updatedAt",
      "singleton",
    ]);

    const dialect = new PgDialect();
    const config = getTableConfig(meetings);
    const checks = config.checks.map((constraint) => dialect.sqlToQuery(constraint.value).sql);
    const uniques = config.uniqueConstraints.map((constraint) => constraint.name);
    const foreignKey = config.foreignKeys[0];

    expect(foreignKey).toBeDefined();
    expect(foreignKey?.onDelete).toBe("restrict");
    expect(checks.join("\n")).toContain("singleton");
    expect(checks.join("\n")).toContain("btrim");
    expect(uniques).toContain("meetings_one_row");
    expect(Object.keys(getTableColumns(meetings)).join(" ")).not.toMatch(/phone|email|latitude|longitude/i);
  });
});

describe("members table", () => {
  test("is the email list and does not point at a user row", () => {
    expect(getTableName(members)).toBe("members");
    expect(Object.keys(getTableColumns(members))).toEqual(["email", "active", "createdAt", "updatedAt"]);
    expect(getTableConfig(members).foreignKeys).toEqual([]);
  });
});

describe("place and visit tables", () => {
  test("stores one confirmed place per provider id, with real coordinates", () => {
    expect(getTableName(places)).toBe("places");
    expect(Object.keys(getTableColumns(places))).toEqual([
      "id",
      "label",
      "latitude",
      "longitude",
      "provider",
      "providerId",
    ]);

    const dialect = new PgDialect();
    const config = getTableConfig(places);
    const checks = config.checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));
    const uniques = config.uniqueConstraints.map((constraint) => constraint.columns.map((column) => column.name).join(","));

    expect(checks.find((constraint) => constraint.name === "places_latitude_range")?.sql).toContain(">=");
    expect(checks.map((constraint) => constraint.sql).join("\n")).toContain("-90");
    expect(checks.map((constraint) => constraint.sql).join("\n")).toContain("180");
    expect(checks.map((constraint) => constraint.sql).join("\n")).toContain("btrim");
    expect(uniques).toContain("provider,provider_id");
  });

  test("stores one visit per pick and leaves the place empty until it is confirmed", () => {
    expect(getTableName(visits)).toBe("visits");
    expect(Object.keys(getTableColumns(visits))).toEqual(["id", "pickId", "enteredName", "placeId"]);

    const config = getTableConfig(visits);
    const pickKey = config.foreignKeys.find((key) => key.onDelete === "cascade");
    const placeKey = config.foreignKeys.find((key) => key.onDelete === "restrict");
    const placeColumn = config.columns.find((column) => column.name === "place_id");
    const pickColumn = config.columns.find((column) => column.name === "pick_id");

    expect(pickKey?.onDelete).toBe("cascade");
    expect(placeKey?.onDelete).toBe("restrict");
    expect(placeColumn?.notNull).toBe(false);
    expect(pickColumn?.isUnique).toBe(true);
  });
});

describe("ratings and book_attributions tables", () => {
  test("ratings is keyed by (pick_id, slot, user_id), stores whole stars 1-5, and has no stored average", () => {
    expect(getTableName(ratings)).toBe("ratings");
    const columns = Object.keys(getTableColumns(ratings));
    expect(columns).toEqual(["id", "pickId", "slot", "userId", "stars", "updatedAt"]);
    expect(columns.join(" ")).not.toMatch(/average|avg|count/i);

    const dialect = new PgDialect();
    const config = getTableConfig(ratings);
    const checks = config.checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));
    const uniques = config.uniqueConstraints.map((constraint) => constraint.columns.map((column) => column.name).join(","));
    const pickKey = config.foreignKeys.find((key) => key.reference().columns[0]?.name === "pick_id");
    const userKey = config.foreignKeys.find((key) => key.reference().columns[0]?.name === "user_id");

    expect(uniques).toContain("pick_id,slot,user_id");
    expect(checks.find((constraint) => constraint.name === "ratings_slot_valid")?.sql).toContain("'main', 'also'");
    expect(checks.find((constraint) => constraint.name === "ratings_stars_range")?.sql).toContain(">= 1");
    expect(checks.find((constraint) => constraint.name === "ratings_stars_range")?.sql).toContain("<= 5");
    expect(config.columns.find((column) => column.name === "stars")?.dataType).toBe("number");
    expect(config.columns.find((column) => column.name === "stars")?.columnType).toBe("PgInteger");
    expect(pickKey?.reference().foreignTable).toBe(picks);
    expect(pickKey?.onDelete).toBe("cascade");
    expect(userKey?.reference().foreignTable).toBe(user);
    expect(userKey?.onDelete).toBe("restrict");
  });

  test("book_attributions is unique on (pick_id, slot) and requires either a member or the group", () => {
    expect(getTableName(bookAttributions)).toBe("book_attributions");
    const columns = Object.keys(getTableColumns(bookAttributions));
    expect(columns).toEqual(["id", "pickId", "slot", "userId", "chosenByGroup"]);

    const dialect = new PgDialect();
    const config = getTableConfig(bookAttributions);
    const checks = config.checks.map((constraint) => ({
      name: constraint.name,
      sql: dialect.sqlToQuery(constraint.value).sql,
    }));
    const uniques = config.uniqueConstraints.map((constraint) => constraint.columns.map((column) => column.name).join(","));
    const pickKey = config.foreignKeys.find((key) => key.reference().columns[0]?.name === "pick_id");
    const userKey = config.foreignKeys.find((key) => key.reference().columns[0]?.name === "user_id");

    expect(uniques).toContain("pick_id,slot");
    expect(checks.find((constraint) => constraint.name === "book_attributions_slot_valid")?.sql).toContain("'main', 'also'");
    const xor = checks.find((constraint) => constraint.name === "book_attributions_member_or_group")?.sql ?? "";
    expect(xor).toContain("user_id");
    expect(xor).toContain("chosen_by_group");
    expect(xor).toContain("= false");
    expect(xor).toContain("= true");
    expect(config.columns.find((column) => column.name === "user_id")?.notNull).toBe(false);
    expect(config.columns.find((column) => column.name === "chosen_by_group")?.notNull).toBe(true);
    expect(pickKey?.reference().foreignTable).toBe(picks);
    expect(pickKey?.onDelete).toBe("cascade");
    expect(userKey?.reference().foreignTable).toBe(user);
    expect(userKey?.onDelete).toBe("restrict");
  });

  test("migration 0009 creates ratings and book_attributions with triggers blocking prompts and empty also slots", () => {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags).toContain("0009_ratings_and_attributions");
    expect(tags.indexOf("0009_ratings_and_attributions")).toBeGreaterThan(tags.indexOf("0008_auth_rate_limit"));

    const sql = readFileSync(new URL("../../drizzle/0009_ratings_and_attributions.sql", import.meta.url), "utf8");
    expect(sql).toContain('CREATE TABLE "ratings"');
    expect(sql).toContain('CREATE TABLE "book_attributions"');
    expect(sql).toContain("ON DELETE cascade");
    expect(sql).toContain("ON DELETE restrict");
    expect(sql).toContain('CREATE FUNCTION "public"."enforce_pick_slot_has_book"()');
    expect(sql).toContain('CREATE TRIGGER "ratings_require_book_slot"');
    expect(sql).toContain('CREATE TRIGGER "book_attributions_require_book_slot"');
    expect(sql).toContain("pick_kind <> 'book'");
    expect(sql).toContain("NEW.\"slot\" = 'also' AND pick_also_title IS NULL");
    expect(sql).toContain('CREATE TRIGGER "picks_no_orphaned_slot_rows"');
  });
});
