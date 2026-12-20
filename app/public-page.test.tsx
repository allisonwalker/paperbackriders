import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { NO_UPCOMING_MEETING, type MeetingView } from "@/lib/meeting";
import type { FeaturedPickState, HistoryEntry, HistoryState } from "@/lib/picks";
import { ratingKey, type RatingSummaries } from "@/lib/rating-summary";
import { PublicPage } from "./public-page";

const book: FeaturedPickState = {
  status: "ready",
  month: "2026-10-01",
  pickLabel: "November\u2019s pick",
  hero: {
    kind: "book",
    monthLabel: "October 2026",
    title: "The Prestige",
    author: "Christopher Priest",
    publishedYear: 1995,
    pageCount: 404,
    genre: "Fiction",
    coverUrl: "https://covers.openlibrary.org/b/id/42-L.jpg",
  },
};

const none: MeetingView = { status: "none" };

const upcoming: MeetingView = {
  status: "upcoming",
  daysRemaining: 10,
  lead: "Meets in 10 days",
  dateLabel: "Wednesday, November 18, 2026",
  timeLabel: "7:00 PM",
  place: "Priya's house",
  discussing: "The Prestige by Christopher Priest",
};

const noHistory: HistoryState = { status: "ready", entries: [] };

function render(
  featured: FeaturedPickState,
  meeting: MeetingView = none,
  history: HistoryState = noHistory,
  ratings: RatingSummaries = {},
): string {
  return renderToStaticMarkup(<PublicPage featured={featured} meeting={meeting} history={history} ratings={ratings} />);
}

describe("public page", () => {
  test("shows the club name and the smaller mark, with the pick label out of the header", () => {
    const html = render({ status: "empty" });
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));

    const heading = header.slice(header.indexOf("<h1"), header.indexOf("</h1>"));
    expect(heading).toContain("Paperback");
    expect(heading).toContain("Riders");
    expect(heading).toContain("<br/>");
    expect(heading).not.toContain("<a");
    expect(header).toContain('src="/paperback-riders-mark.jpg"');
    expect(header.match(/<h1/g)).toHaveLength(1);
    expect(header).not.toContain("pick");
    expect(header).not.toContain("public-nav");
    expect(header).not.toContain(">Catalog</a>");
    const nav = html.slice(html.indexOf('class="public-nav"'), html.indexOf("<section"));
    expect(html.indexOf("</header>")).toBeLessThan(html.indexOf('class="public-nav"'));
    expect(nav).toContain(">Catalog</a>");
    expect(nav).toContain(">Analytics</a>");
    expect(nav).toContain('href="/"');
    expect(nav).toContain('href="/analytics"');
    expect(nav).toMatch(/<a(?=[^>]*href="\/")(?=[^>]*aria-current="page")[^>]*>/);
    expect(nav).not.toMatch(/<a(?=[^>]*href="\/analytics")(?=[^>]*aria-current="page")[^>]*>/);
    expect(nav).not.toContain("/edit");
  });

  test("puts the current month label immediately above the cover and the facts on one line", () => {
    const html = render(book);
    const labelAt = html.indexOf("November’s pick");
    const coverAt = html.indexOf('<img src="https://covers.openlibrary.org/b/id/42-L.jpg"');
    const titleAt = html.indexOf("The Prestige");

    expect(labelAt).toBeGreaterThan(-1);
    expect(labelAt).toBeLessThan(coverAt);
    expect(coverAt).toBeLessThan(titleAt);
    expect(html).toContain("<h2>The Prestige</h2>");
    expect(html).toContain("Christopher Priest");
    expect(html).toContain("1995 · 404 pages · Fiction");
    expect(html).not.toContain("October 2026");
  });

  test("omits an empty book field from that line", () => {
    const html = render({
      status: "ready",
      month: "2026-10-01",
      pickLabel: "November\u2019s pick",
      hero: {
        kind: "book",
        monthLabel: "October 2026",
        title: "The Prestige",
        author: "Christopher Priest",
        publishedYear: null,
        pageCount: null,
        genre: null,
        coverUrl: null,
      },
    });

    expect(html).toContain("November’s pick");
    expect(html).not.toContain("pages");
    expect(html).not.toContain("1995");
    expect(html.indexOf("<img")).toBe(html.lastIndexOf("<img"));
  });

  test("renders a prompt without book fields", () => {
    const html = render({
      status: "ready",
      month: "2026-03-01",
      pickLabel: "November\u2019s pick",
      hero: {
        kind: "prompt",
        monthLabel: "March 2026",
        promptText: "Read a book from the year you were born.",
      },
    });

    expect(html).toContain("November’s pick");
    expect(html).toContain("<h2>Read a book from the year you were born.</h2>");
    expect(html).not.toContain("pages");
    expect(html.indexOf("<img")).toBe(html.lastIndexOf("<img"));
  });

  test("does not render a cover from another host", () => {
    const html = render({
      status: "ready",
      month: "2026-10-01",
      pickLabel: "November\u2019s pick",
      hero: {
        kind: "book",
        monthLabel: "October 2026",
        title: "The Prestige",
        author: "Christopher Priest",
        publishedYear: null,
        pageCount: null,
        genre: null,
        coverUrl: null,
      },
    });

    expect(html).not.toContain("example.com");
  });

  test("says the next book has not been selected", () => {
    const html = render({ status: "unselected" });

    expect(html).toContain("The next book hasn&#x27;t been selected. Watch this space.");
    expect(html).toContain('class="unselected-pick"');
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("could not load");

    const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
    const rule = css.slice(css.indexOf(".unselected-pick {"), css.indexOf(".unselected-pick {") + 400);
    expect(rule).toContain("var(--font-fraunces)");
    expect(rule).toContain("text-wrap: balance");
    expect(rule).toMatch(/font-size:\s*clamp\(1\.35rem,\s*[\d.]+vw,\s*2rem\)/);
    expect(css).toMatch(/h2\s*\{[^}]*font-size:\s*clamp\(2\.4rem,\s*5\.4vw,\s*4\.2rem\)/);
  });

  test("shows an unscheduled meeting without a date or a place", () => {
    const html = render(book, {
      status: "unscheduled",
      lead: "Date and place to come",
      discussing: "The Prestige by Christopher Priest",
    });

    expect(html).toContain("Date and place to come");
    expect(html).toContain("discussing The Prestige by Christopher Priest");
    expect(html).not.toContain("Meets in");
    expect(html).not.toContain("Priya");
  });

  test("leaves the hero empty when there is no pick and still says there is no meeting", () => {
    const html = render({ status: "empty" });
    expect(html).toContain('aria-label="Current pick"');
    expect(html).not.toContain("<h2");
    expect(html).not.toContain("could not load");
    expect(html).not.toContain("’s pick");
    expect(html).toContain(NO_UPCOMING_MEETING);
    expect(html).not.toContain("Meets");
  });

  test("says the page could not load, which is different from an empty club or an unset meeting", () => {
    const html = render({ status: "error" }, upcoming);
    expect(html).toContain("This page could not load.");
    expect(html).not.toContain("This month&#x27;s pick");
    expect(html).not.toContain("<h2");
    expect(html).not.toContain(NO_UPCOMING_MEETING);
    expect(html).not.toContain("Meets in 10 days");
    expect(html).toContain('src="/paperback-riders-mark.jpg"');
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/analytics"');
    expect(html).toContain('class="public-nav"');
    expect(html).not.toContain("/edit");
  });

  test("puts the meeting dateline under the featured title", () => {
    const html = render(book, upcoming);
    const titleAt = html.indexOf("The Prestige");
    const leadAt = html.indexOf("Meets in 10 days");
    const whenAt = html.indexOf("Wednesday, November 18, 2026, 7:00 PM");
    const placeAt = html.indexOf("Priya&#x27;s house · discussing The Prestige by Christopher Priest");

    expect(titleAt).toBeGreaterThan(-1);
    expect(leadAt).toBeGreaterThan(titleAt);
    expect(whenAt).toBeGreaterThan(leadAt);
    expect(placeAt).toBeGreaterThan(whenAt);
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("maps.");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Save meeting");
    expect(html).not.toContain('name="place"');
    expect(html).not.toContain(">Picks<");
    expect(html).not.toContain(">Next meeting<");
    expect(html).not.toContain("tab=meeting");
  });

  test("names the meeting's own pick when it is not the featured book", () => {
    const html = render(book, {
      ...upcoming,
      discussing: "Piranesi by Susanna Clarke",
    });

    expect(html).toContain("The Prestige");
    expect(html).toContain("discussing Piranesi by Susanna Clarke");
  });

  test("names a prompt meeting by the prompt text", () => {
    const html = render(
      {
        status: "ready",
        month: "2026-03-01",
        pickLabel: "November\u2019s pick",
        hero: {
          kind: "prompt",
          monthLabel: "March 2026",
          promptText: "Read a book from the year you were born.",
        },
      },
      {
        ...upcoming,
        lead: "Meets in 1 day",
        discussing: "Book Exchange",
      },
    );

    const featuredAt = html.indexOf("Read a book from the year you were born.");
    const leadAt = html.indexOf("Meets in 1 day");
    expect(featuredAt).toBeGreaterThan(-1);
    expect(leadAt).toBeGreaterThan(featuredAt);
    expect(html).toContain("discussing Book Exchange");
  });

  test("shows the empty sentence with no date, place, or day count", () => {
    const html = render(book, none);
    expect(html).toContain(NO_UPCOMING_MEETING);
    expect(html).not.toContain("Meets");
    expect(html).not.toContain("Wednesday");
    expect(html).not.toContain("7:00");
    expect(html).not.toContain("Priya");
    expect(html).not.toContain("discussing");
  });

  test("lists every month newest first under the pick, marking the featured month", () => {
    const entries: HistoryEntry[] = [
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2026-12-01",
        monthLabel: "December 2026",
        title: "Piranesi",
        author: "Susanna Clarke",
        pageCount: 272,
        genre: "Fantasy",
        coverUrl: "https://covers.openlibrary.org/b/id/42-M.jpg",
        marked: false,
        entryKey: "2026-12-01",
      },
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2026-10-01",
        monthLabel: "October 2026",
        title: "The Prestige",
        author: "Christopher Priest",
        pageCount: 404,
        genre: null,
        coverUrl: null,
        marked: true,
        entryKey: "2026-10-01",
      },
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "also",
        month: "2026-10-01",
        monthLabel: "October 2026",
        title: "The Wicker Husband",
        author: "Ursula Wills",
        pageCount: 336,
        genre: "Romance",
        coverUrl: "/covers/the-wicker-husband.png",
        marked: true,
        entryKey: "2026-10-01:also",
      },
      {
        kind: "prompt",
        month: "2026-03-01",
        monthLabel: "March 2026",
        promptText: "Read a book from the year you were born.",
        marked: false,
        entryKey: "2026-03-01",
      },
    ];
    const html = render(book, none, { status: "ready", entries });
    const heroAt = html.indexOf("<h2>The Prestige</h2>");
    const futureAt = html.indexOf('aria-label="Future months"');
    const decemberAt = html.indexOf("December 2026");
    const currentAt = html.indexOf('aria-label="Currently reading"');
    const historyAt = html.indexOf('aria-label="Reading history"');
    const octoberAt = html.indexOf("October 2026");
    const marchAt = html.indexOf("March 2026");
    const future = html.slice(futureAt, currentAt);
    const current = html.slice(currentAt, historyAt);
    const list = html.slice(historyAt);

    expect(html).toContain("Future months");
    expect(html).toContain("Currently reading");
    expect(html).toContain("Already read");
    expect(futureAt).toBeGreaterThan(heroAt);
    expect(decemberAt).toBeGreaterThan(futureAt);
    expect(currentAt).toBeGreaterThan(decemberAt);
    expect(octoberAt).toBeGreaterThan(currentAt);
    expect(historyAt).toBeGreaterThan(octoberAt);
    expect(marchAt).toBeGreaterThan(historyAt);
    expect(future).toContain("Piranesi");
    expect(current).not.toContain("Piranesi");
    expect(list).not.toContain("Piranesi");
    expect(future).toContain('<span class="author">Susanna Clarke</span>');
    expect(future).not.toContain("Susanna Clarke ·");
    expect(future).toContain("272 pages");
    expect(future).toContain("Fantasy");
    expect(future).toContain('<img src="https://covers.openlibrary.org/b/id/42-M.jpg"');
    expect(current.indexOf("The Prestige")).toBeLessThan(current.indexOf("The Wicker Husband"));
    expect(list).not.toContain("The Prestige");
    expect(current).toContain('<span class="author">Christopher Priest</span>');
    expect(current).toContain("404 pages");
    expect(current).toContain('<img src="/covers/the-wicker-husband.png"');
    expect(current).toContain("336 pages");
    expect(current).toContain("Romance");
    expect(current).toContain('aria-current="true"');
    expect(list).toContain("<em");
    expect(list).toContain("Read a book from the year you were born.");
    const promptAt = list.indexOf("Read a book from the year you were born.");
    const promptRow = list.slice(list.lastIndexOf("<li", promptAt), list.indexOf("</li>", promptAt));
    expect(promptRow).toContain("<em");
    expect(promptRow).not.toContain("<img");
    expect(list).not.toContain('aria-current="true"');
    expect(list).not.toContain("1995");
    expect(list).not.toContain("Fiction");
    expect(list).not.toContain("<select");
    expect(list).not.toContain("<input");
    expect(list).not.toContain("example.com");
  });

  test("lists later months soonest first and keeps an extra book with its month", () => {
    const entries: HistoryEntry[] = [
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2027-02-01",
        monthLabel: "February 2027",
        title: "Later",
        author: "Second",
        pageCount: null,
        genre: null,
        coverUrl: null,
        marked: false,
        entryKey: "2027-02-01",
      },
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2026-12-01",
        monthLabel: "December 2026",
        title: "Soon",
        author: "First",
        pageCount: null,
        genre: null,
        coverUrl: null,
        marked: false,
        entryKey: "2026-12-01",
      },
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "also",
        month: "2026-12-01",
        monthLabel: "December 2026",
        title: "Also soon",
        author: "Extra",
        pageCount: null,
        genre: null,
        coverUrl: null,
        marked: false,
        entryKey: "2026-12-01:also",
      },
    ];
    const html = render(book, none, { status: "ready", entries });
    const future = html.slice(html.indexOf('aria-label="Future months"'), html.indexOf('aria-label="Reading history"'));

    expect(future.indexOf("Soon")).toBeLessThan(future.indexOf("Also soon"));
    expect(future.indexOf("Also soon")).toBeLessThan(future.indexOf("Later"));
    expect(html.indexOf('aria-label="Future months"')).toBeLessThan(html.indexOf('aria-label="Reading history"'));
  });

  test("leaves out future months when every saved month is the current pick or earlier", () => {
    const html = render(book, none, {
      status: "ready",
      entries: [
        {
          kind: "book",
          pickId: "11111111-1111-4111-8111-111111111111",
          slot: "main",
          month: "2026-10-01",
          monthLabel: "October 2026",
          title: "The Prestige",
          author: "Christopher Priest",
          pageCount: 404,
          genre: null,
          coverUrl: null,
          marked: true,
          entryKey: "2026-10-01",
        },
      ],
    });

    const current = html.slice(html.indexOf('aria-label="Currently reading"'), html.indexOf('aria-label="Reading history"'));

    expect(html).not.toContain("Future months");
    expect(current).toContain("The Prestige");
    expect(html.slice(html.indexOf('aria-label="Reading history"'))).not.toContain("The Prestige");
  });

  test("shows the stored genre and omits a missing page count or genre", () => {
    const entries: HistoryEntry[] = [
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2024-06-01",
        monthLabel: "June 2024",
        title: "Shadow of the Wind",
        author: "Carlos Ruiz Zafon",
        pageCount: null,
        genre: "Gothic mystery / historical fiction",
        coverUrl: "https://covers.openlibrary.org/b/id/77-M.jpg",
        marked: false,
        entryKey: "2024-06-01",
      },
      {
        kind: "book",
        pickId: "11111111-1111-4111-8111-111111111111",
        slot: "main",
        month: "2024-05-01",
        monthLabel: "May 2024",
        title: "Untitled book",
        author: "No Facts",
        pageCount: null,
        genre: null,
        coverUrl: null,
        marked: false,
        entryKey: "2024-05-01",
      },
      {
        kind: "prompt",
        month: "2024-03-01",
        monthLabel: "March 2024",
        promptText: "A book with a green cover.",
        marked: false,
        entryKey: "2024-03-01",
      },
    ];
    const html = render(book, none, { status: "ready", entries });
    const list = html.slice(html.indexOf('aria-label="Reading history"'));
    const shadowAt = list.indexOf("Shadow of the Wind");
    const shadowRow = list.slice(list.lastIndexOf("<li", shadowAt), list.indexOf("</li>", shadowAt));
    const emptyAt = list.indexOf("Untitled book");
    const emptyRow = list.slice(list.lastIndexOf("<li", emptyAt), list.indexOf("</li>", emptyAt));
    const promptAt = list.indexOf("A book with a green cover.");
    const promptRow = list.slice(list.lastIndexOf("<li", promptAt), list.indexOf("</li>", promptAt));

    expect(shadowRow).toContain('<img src="https://covers.openlibrary.org/b/id/77-M.jpg"');
    expect(shadowRow).toContain("June 2024");
    expect(shadowRow.indexOf("Shadow of the Wind")).toBeLessThan(shadowRow.indexOf("Carlos Ruiz Zafon"));
    expect(shadowRow).toContain('<span class="author">Carlos Ruiz Zafon</span>');
    expect(shadowRow).toContain("Gothic mystery / historical fiction");
    expect(shadowRow).not.toContain("Historical fiction");
    expect(shadowRow).not.toContain("pages");
    expect(shadowRow).not.toContain("2001");
    expect(emptyRow).not.toContain("pages");
    expect(emptyRow).not.toContain("genre");
    expect(promptRow).not.toContain("<img");
    expect(promptRow).not.toContain("pages");
    expect(promptRow).not.toContain("genre");
  });

  test("shows the history region with no months when the club has no picks", () => {
    const html = render({ status: "empty" });
    const list = html.slice(html.indexOf('aria-label="Reading history"'));
    expect(list).toContain("<ol");
    expect(list).not.toContain("<li");
    expect(html).not.toContain("could not load");
  });

  test("does not show an empty history when the page could not load", () => {
    const html = render({ status: "error" }, none, { status: "error" });
    expect(html).toContain("This page could not load.");
    expect(html).not.toContain("Reading history");
    expect(html).not.toContain("Already read");
  });

  test("renders the place as text, including an address that looks like contact details", () => {
    const html = render(book, {
      ...upcoming,
      lead: "Meets today",
      place: "Ada's porch <script>alert(1)</script> ada@example.com",
    });

    expect(html).toContain("Meets today");
    expect(html).toContain("Ada&#x27;s porch &lt;script&gt;alert(1)&lt;/script&gt; ada@example.com");
    const datelineStart = html.indexOf('class="dateline"');
    const dateline = html.slice(datelineStart, html.indexOf("</p>", datelineStart));
    expect(dateline).not.toContain("<script>alert");
    expect(dateline).not.toContain("mailto:");
    expect(dateline).not.toContain("<a ");
  });

  describe("scores on the catalog", () => {
    const octoberId = "0c70be70-0000-4000-8000-000000000010";
    const septemberId = "5e970000-0000-4000-8000-000000000009";
    const decemberId = "dec00000-0000-4000-8000-000000000012";

    function bookEntry(
      pickId: string,
      slot: "main" | "also",
      month: string,
      monthLabel: string,
      title: string,
      marked = false,
    ): HistoryEntry {
      return {
        kind: "book",
        pickId,
        slot,
        month,
        monthLabel,
        title,
        author: "Author",
        pageCount: null,
        genre: null,
        coverUrl: null,
        marked,
        entryKey: slot === "also" ? `${month}:also` : month,
      };
    }

    const entries: HistoryEntry[] = [
      bookEntry(decemberId, "main", "2026-12-01", "December 2026", "Piranesi"),
      bookEntry(octoberId, "main", "2026-10-01", "October 2026", "The Prestige", true),
      bookEntry(octoberId, "also", "2026-10-01", "October 2026", "The Wicker Husband", true),
      bookEntry(septemberId, "main", "2026-09-01", "September 2026", "Mexican Gothic"),
      {
        kind: "prompt",
        month: "2026-03-01",
        monthLabel: "March 2026",
        promptText: "Read a book from the year you were born.",
        marked: false,
        entryKey: "2026-03-01",
      },
    ];

    const ratings: RatingSummaries = {
      [ratingKey(octoberId, "main")]: { count: 3, average: 4.3, viewerStars: 5 },
      [ratingKey(octoberId, "also")]: { count: 1, average: 2, viewerStars: null },
      [ratingKey(decemberId, "main")]: { count: 2, average: 3.5, viewerStars: 3 },
    };

    function rowFor(html: string, text: string): string {
      const at = html.indexOf(text);
      expect(at, text).toBeGreaterThan(-1);
      return html.slice(html.lastIndexOf("<li", at), html.indexOf("</li>", at));
    }

    test("shows the average to one decimal, the count, and this member's own stars on a reached main book", () => {
      const html = render(book, none, { status: "ready", entries }, ratings);
      const row = rowFor(html, '<span class="title">The Prestige</span>');

      expect(row).toContain('<span class="rating-average">4.3</span>');
      expect(row).toContain("3 scores");
      expect(row).not.toContain("Not scored by you");
      expect(row).toContain('name="pickId" value="0c70be70-0000-4000-8000-000000000010"');
      expect(row).toContain('name="slot" value="main"');
      expect(row.match(/name="stars"/g)).toHaveLength(5);
      expect(row).toMatch(/<button(?=[^>]*value="5")(?=[^>]*aria-pressed="true")[^>]*>/);
      expect(row).toMatch(/<button(?=[^>]*value="4")(?=[^>]*aria-pressed="false")[^>]*>/);
      expect(row).toContain("Your score for The Prestige");
    });

    test("scores the second book of a reached month on its own slot and marks it unscored for this member", () => {
      const html = render(book, none, { status: "ready", entries }, ratings);
      const row = rowFor(html, '<span class="title">The Wicker Husband</span>');

      expect(row).toContain('<span class="rating-average">2.0</span>');
      expect(row).toContain("1 score");
      expect(row).not.toContain("1 scores");
      expect(row).toContain("Not scored by you");
      expect(row).toContain('name="slot" value="also"');
      expect(row).not.toMatch(/aria-pressed="true"/);
    });

    test("an earlier book nobody has scored says so and still offers the control", () => {
      const html = render(book, none, { status: "ready", entries }, ratings);
      const row = rowFor(html, '<span class="title">Mexican Gothic</span>');

      expect(row).toContain("No scores yet");
      expect(row).toContain("Not scored by you");
      expect(row).not.toContain("rating-average");
      expect(row.match(/name="stars"/g)).toHaveLength(5);
    });

    test("future months and prompts show no average, no marker, and no control", () => {
      const html = render(book, none, { status: "ready", entries }, ratings);
      const future = rowFor(html, '<span class="title">Piranesi</span>');
      const prompt = rowFor(html, "Read a book from the year you were born.");

      for (const row of [future, prompt]) {
        expect(row).not.toContain('class="rating"');
        expect(row).not.toContain("3.5");
        expect(row).not.toContain("score");
        expect(row).not.toContain("Not scored by you");
        expect(row).not.toContain("<form");
        expect(row).not.toContain('name="stars"');
      }
    });

    test("with no current pick selected, every saved book is reached and can be scored", () => {
      const html = render({ status: "unselected" }, none, { status: "ready", entries }, ratings);
      const december = rowFor(html, '<span class="title">Piranesi</span>');

      expect(december).toContain('<span class="rating-average">3.5</span>');
      expect(december).toContain('name="stars"');
      expect(rowFor(html, "Read a book from the year you were born.")).not.toContain('name="stars"');
    });

    test("the form never carries a member or user id; the session decides who is scoring", () => {
      const html = render(book, none, { status: "ready", entries }, ratings);
      const forms = html.match(/<form[\s\S]*?<\/form>/g) ?? [];

      expect(forms.length).toBe(3);
      for (const form of forms) {
        expect(form).not.toMatch(/name="(user|userId|user_id|member|memberId|email)"/i);
        expect(form).not.toContain("@");
      }
    });
  });

  test("shares the catalog lockup, with the mark left of the name until 720px", () => {
    const page = readFileSync(new URL("./public-page.tsx", import.meta.url), "utf8");
    const analytics = readFileSync(new URL("./analytics/analytics-page.tsx", import.meta.url), "utf8");
    const masthead = readFileSync(new URL("./public-masthead.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
    const narrow = css.slice(css.indexOf("@media (max-width: 720px)"));

    expect(page).toContain("<PublicMasthead />");
    expect(analytics).toContain("<PublicMasthead />");
    expect(page).toContain('<PublicNav current="catalog" />');
    expect(analytics).toContain('<PublicNav current="analytics" />');
    expect(masthead.indexOf("<img")).toBeLessThan(masthead.indexOf("<h1>"));
    expect(masthead).not.toContain("next/link");
    expect(masthead).not.toContain("public-nav");
    expect(css).toMatch(/\.logo h1 \{[^}]*font-size: clamp\(2\.7rem, 6\.6vw, 5rem\)/);
    expect(css).toMatch(/\.public-nav a \{[^}]*font-size: 0\.95rem/);
    expect(css).toMatch(/\.public-nav \{[^}]*border-top: 3px solid var\(--ink\)/);
    expect(css).toMatch(/\.public-nav a\[aria-current="page"\] \{[^}]*background: var\(--ink\)/);
    expect(css).toMatch(/\.public-nav a\[aria-current="page"\] \{[^}]*color: var\(--paper\)/);
    expect(css).not.toMatch(/\.public-nav[^}]*box-shadow/);
    expect(css).not.toMatch(/\.public-nav[^}]*--shirt/);
    expect(css).toMatch(/main > \.public-nav \+ section[\s\S]*border-top: 0/);
    expect(css).toMatch(/main section\.shelf \+ section\.shelf \{[^}]*border-top: 0/);
    expect(narrow).toContain("flex-direction: column");
    expect(narrow).toContain("order: -1");
    expect(narrow).toMatch(/\.public-nav \{[^}]*flex-wrap: nowrap/);
    expect(narrow).toMatch(/\.logo h1 \{[^}]*font-size: clamp\(2\.2rem, 12vw, 3\.1rem\)/);
  });
});
