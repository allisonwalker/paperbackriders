import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export const picks = pgTable(
  "picks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    month: date("month", { mode: "string" }).notNull().unique(),
    kind: text("kind").notNull(),
    promptText: text("prompt_text"),
    title: text("title"),
    author: text("author"),
    publishedYear: integer("published_year"),
    coverUrl: text("cover_url"),
    pageCount: integer("page_count"),
    genre: text("genre"),
    lookupSource: text("lookup_source"),
    lookupKey: text("lookup_key"),
    alsoTitle: text("also_title"),
    alsoAuthor: text("also_author"),
    alsoPublishedYear: integer("also_published_year"),
    alsoCoverUrl: text("also_cover_url"),
    alsoPageCount: integer("also_page_count"),
    alsoGenre: text("also_genre"),
    alsoLookupSource: text("also_lookup_source"),
    alsoLookupKey: text("also_lookup_key"),
    meetingSettled: text("meeting_settled"),
  },
  () => [
    check("picks_month_is_first_day", sql`extract(day from "month") = 1`),
    check(
      "picks_also_book",
      sql`(
        "also_title" is null
        and "also_author" is null
        and "also_published_year" is null
        and "also_cover_url" is null
        and "also_page_count" is null
        and "also_genre" is null
        and "also_lookup_source" is null
        and "also_lookup_key" is null
      ) or (
        "kind" = 'book'
        and "also_title" is not null
        and btrim("also_title") <> ''
        and "also_author" is not null
        and btrim("also_author") <> ''
        and ("also_lookup_source" is null or "also_lookup_source" in ('open_library', 'manual'))
      )`,
    ),
    check(
      "picks_book_or_prompt",
      sql`(
        "kind" = 'book'
        and "prompt_text" is null
        and "title" is not null
        and btrim("title") <> ''
        and "author" is not null
        and btrim("author") <> ''
        and ("lookup_source" is null or "lookup_source" in ('open_library', 'manual'))
      ) or (
        "kind" = 'prompt'
        and "prompt_text" is not null
        and btrim("prompt_text") <> ''
        and "title" is null
        and "author" is null
        and "published_year" is null
        and "cover_url" is null
        and "page_count" is null
        and "genre" is null
        and "lookup_source" is null
        and "lookup_key" is null
      )`,
    ),
    check(
      "picks_meeting_settled",
      sql`"meeting_settled" is null or "meeting_settled" in ('skipped', 'happened')`,
    ),
  ],
);

export const meetings = pgTable(
  "meetings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pickId: uuid("pick_id")
      .notNull()
      .references(() => picks.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }),
    place: text("place"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    singleton: boolean("singleton").notNull().default(true),
  },
  (table) => [
    unique("meetings_one_row").on(table.singleton),
    check("meetings_is_singleton", sql`${table.singleton} = true`),
    check(
      "meetings_scheduled_or_unscheduled",
      sql`(
        ${table.startsAt} is not null
        and ${table.place} is not null
        and btrim(${table.place}) <> ''
      ) or (
        ${table.startsAt} is null
        and ${table.place} is null
      )`,
    ),
  ],
);

export const places = pgTable(
  "places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    label: text("label").notNull(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    provider: text("provider").notNull(),
    providerId: text("provider_id").notNull(),
  },
  (table) => [
    unique("places_provider_identity").on(table.provider, table.providerId),
    check("places_label_present", sql`btrim(${table.label}) <> ''`),
    check("places_provider_present", sql`btrim(${table.provider}) <> ''`),
    check("places_provider_id_present", sql`btrim(${table.providerId}) <> ''`),
    check("places_latitude_range", sql`${table.latitude} >= -90 and ${table.latitude} <= 90`),
    check("places_longitude_range", sql`${table.longitude} >= -180 and ${table.longitude} <= 180`),
  ],
);

export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pickId: uuid("pick_id")
      .notNull()
      .unique()
      .references(() => picks.id, { onDelete: "cascade" }),
    enteredName: text("entered_name").notNull(),
    placeId: uuid("place_id").references(() => places.id, { onDelete: "restrict" }),
  },
  (table) => [check("visits_entered_name_present", sql`btrim(${table.enteredName}) <> ''`)],
);

/**
 * Club email list. Independent of Better Auth `user`: an address can be active
 * before an account exists, and deactivating keeps this row and any user row.
 */
export const members = pgTable(
  "members",
  {
    email: text("email").primaryKey(),
    active: boolean("active").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    check("members_email_normalized", sql`${table.email} = lower(btrim(${table.email}))`),
    check("members_email_has_at", sql`${table.email} like '%@%' and ${table.email} not like '@%' and ${table.email} not like '%@'`),
  ],
);

export type BookSlot = "main" | "also";

/**
 * One score per member per book slot (`main` or `also`).
 * Averages and counts are computed on render, never stored.
 */
export const ratings = pgTable(
  "ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pickId: uuid("pick_id")
      .notNull()
      .references(() => picks.id, { onDelete: "cascade" }),
    slot: text("slot").$type<BookSlot>().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    stars: integer("stars").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    unique("ratings_pick_slot_user").on(table.pickId, table.slot, table.userId),
    check("ratings_slot_valid", sql`${table.slot} in ('main', 'also')`),
    check("ratings_stars_range", sql`${table.stars} >= 1 and ${table.stars} <= 5`),
  ],
);

/**
 * At most one "who picked" row per book slot (`main` or `also`):
 * either a member (`user_id`) or the group (`chosen_by_group`), never both or neither.
 */
export const bookAttributions = pgTable(
  "book_attributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pickId: uuid("pick_id")
      .notNull()
      .references(() => picks.id, { onDelete: "cascade" }),
    slot: text("slot").$type<BookSlot>().notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "restrict" }),
    chosenByGroup: boolean("chosen_by_group").notNull().default(false),
  },
  (table) => [
    unique("book_attributions_pick_slot").on(table.pickId, table.slot),
    check("book_attributions_slot_valid", sql`${table.slot} in ('main', 'also')`),
    check(
      "book_attributions_member_or_group",
      sql`(${table.userId} is not null and ${table.chosenByGroup} = false) or (${table.userId} is null and ${table.chosenByGroup} = true)`,
    ),
  ],
);
