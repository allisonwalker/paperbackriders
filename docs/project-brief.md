# Project Brief: Paperback Riders

## One-liner
A small website where the Paperback Riders book club can see the current pick, the next meeting, and a chronological record of what the club has already read, and can move from that catalog to the club's reading totals and meeting map.

## Problem
About twelve women keep the club's history in a group text and a spreadsheet. That record is not in one place, and it is not easy to open. This is a value-add, not a frequent pain: the text and spreadsheet are good enough day to day. The site is worthwhile because the current pick, the next meeting, and the reading history would live together.

The catalog and Analytics are both on the site. A member who opens the catalog cannot reach Analytics, because that page has no way to it. Analytics only offers the club name as a way back. Members need to see both without already knowing the address.

## Target users
Paperback Riders, a book club of about twelve women.

Allison keeps the records. In the first version she is the only person who enters picks and meetings. The other members look things up.

## Goals & success criteria
A member can open the site and, in the first minute:

- See the current month's pick. A pick is either one specific book or a prompt, such as "read a book from the year you were born." Until Allison chooses the next month's pick, the page keeps showing last month's pick.
- See the next meeting, including how many days remain until that date.
- See every month the club has done, books and prompt months, newest month first, with no extra digging through the group text or spreadsheet.

The first version is done when those three things are true, the back catalog has been loaded from the spreadsheet Allison supplies, and Allison can enter new records herself.

The next release is done when a member can open a separate page and, without leaving it:

- See how many specific books the club has read, how many pages those books add up to, and the top five genres.
- See one pin for each place the club has met, and from that pin see which books were read there.

Navigation is done when a member can move between those two public pages from either one. The catalog is the hero page: opening the site lands there, and it is the Catalog link. The other page is Analytics. Both pages show the same navigation pane by the header, and the links read Catalog and Analytics.

## Scope
**In scope (v1):**

- A public page in the masthead layout in `docs/architecture.md`. The name is the largest part of the header. The club illustration sits beside it, smaller, and under the name on a narrow screen.
- One pick for the month. That same pick is what the page features and what the next meeting will discuss.
- A pick is either a specific book or a prompt. A prompt month has no single title, author, cover, length, or genre. It has the prompt text.
- Until the next month's pick is chosen, the page shows last month's pick in that spot.
- Next meeting: date, time, place, and that pick, plus a count of days until that date. A prompt month still has a meeting.
- A bibliography of every month, newest first, including both specific books and prompt months.
- The existing history is loaded from the club spreadsheet Allison will provide. After that, Allison adds and edits picks and the next meeting. Other members view only.
- On the record-keeping page, those two jobs are separate tabs. **Picks** is the month list and the pick form, and it includes both specific books and prompt months. **Next meeting** is the existing next-meeting form only: date, time, place, and which month's pick the meeting discusses. There is no list of past meetings on that tab. The public page is unchanged: members still see the current pick and the next meeting together.
- A specific book shows title, author, publication year, cover, length, and genre.
- Those book details are pulled from Goodreads when a match exists. If several matches come back, Allison picks one. She can enter or correct the fields by hand when Goodreads has no match. Goodreads does not apply to a prompt month.

**Next, after the first version:**

- Its own page, named Analytics, separate from this month's pick. Anyone with the link can view it. Members open it when they want the bragging rights: how much the club has read, and where it has met.
- A navigation pane by the header on the catalog page and on the Analytics page. The pane has two links, named Catalog and Analytics. Catalog is the public page a member gets by opening the site. The club name stays the largest part of that page's header. Analytics is the reading totals and the meeting map.
- Three counts only. Number of specific books. Total pages. The genres.
- A prompt month is not a book. It is left out of all three counts.
- A specific book with no page count still counts as a book, and it adds nothing to the page total. A specific book with no genre still counts as a book and toward the page total when it has a page count, and it is left out of the genre list. These fields are expected to be filled. A missing value is skipped, not guessed.
- The genre chart shows every genre, however many there are.
- A map of meeting places. Allison loads a venue name for each past meeting from the club's history, and she records the venue for each meeting after that. Places are usually a public bar or park.
- The product matches that venue name to a real place, using a map service such as Google Maps. When the name matches several places, or none, Allison picks or corrects the place. A bad match must not invent a pin. The same venue is one pin, no matter how many months the club returned.
- Hovering a pin shows the covers of the books read there. Clicking the pin lists each visit: title, author, and the club month. A prompt month has no cover. Its hover image is an icon Allison will choose later. Until that icon exists, the visit still appears in the click list, with the prompt text and the club month.

**Out of scope / later:**

- Member-only access limited to the club's email addresses. Until that exists, anyone with the link can view the site. Analytics stays public in that same way.
- The navigation pane on the record-keeping page. That page stays the editor's screen.
- Letting any member recommend a future book.
- Letting any member create events. Past meetings are in scope only as the venue, the month, and the pick already on record. No other event history.
- Sorting and filtering the history by author, genre, title, year, or length.
- Any reading statistic beyond the three counts above. No trends over time, no charts of pace, no author rankings.
- The finished prompt-month icon. Allison will supply it later.
- A member-facing spreadsheet upload. Supplying the spreadsheet, and the list of past venues, are one-time handoffs, not features of the site.
- A deadline, a budget cap, or a phone-only requirement. None was set.

## Constraints & assumptions
- Allison is the only editor in v1. Everyone else is a viewer.
- The site is on the web and can be opened on a phone or a computer. It does not have to be an app.
- The club name is the prominent mark. The supplied illustration sits with it, smaller than the name.
- The current month's pick and the meeting's pick are the same record.
- Allison edits them on two tabs of the record-keeping page, not on one stacked screen. Opening that page shows the Picks tab. The Next meeting tab does not become a history of past meetings.
- Some months are a prompt instead of a specific book. The prompt text is the whole pick.
- A prompt month still has a date, a time, and a place.
- Goodreads is the preferred source for a specific book's details, not a gate. Allison chooses among multiple matches. A missing or wrong match must not block adding a book.
- "Length" means the page count Goodreads (or Allison) provides. It does not apply to a prompt month.
- Analytics is public: anyone with the link can view it.
- The two public pages share one navigation pane by the header. The links are named Catalog and Analytics. Catalog is the hero page. The catalog masthead still reads Paperback Riders.
- Allison is the only person who records a venue and the only person who chooses among place matches.
- "When we visited" means the club month.
- No deadline and no budget cap.

## What already exists
The club's current record is a group text plus a spreadsheet. Allison will provide that spreadsheet so the back catalog can be loaded, and a separate list of past venue names. A logo image exists for the group.

The site is no longer a blank repo. The public catalog page shows the masthead, the current pick, the next meeting, and the bibliography. The record-keeping page has the Picks and Next meeting tabs. Analytics is a separate page with the reading totals and the meeting map. Its header is the title Book analytics, and the club name there links back to the catalog. The catalog page has no link to Analytics. Neither page has a navigation pane.

## Decisions
- The club timezone is America/Los_Angeles. "Today" and "this month" use that calendar.
- When no upcoming meeting is set, or the stored meeting date has already passed, the meeting region stays on the page and reads "No upcoming meeting is set." It shows no date, time, place, or day count.
- Book details for a specific book come from Open Library. The Goodreads wording earlier in this brief is superseded by `docs/architecture.md`.
- The record-keeping page has two tabs, **Picks** and **Next meeting**. Picks holds every month, book or prompt. Next meeting holds only the upcoming meeting. The Picks tab is the one shown when Allison opens the page.
- The two public pages are Catalog and Analytics. Catalog is the hero page. Both pages show the same navigation pane by the header, with links named Catalog and Analytics. The visible name is Analytics. The earlier names Book analytics and Paperback Rider Stats are retired.

## Open questions
- How the navigation pane sits with the centered masthead on a narrow screen.
- Whether the pane marks the page the member is on.
- Which map service matches a venue name to a place. Allison asked for Google Maps or something similar. That choice belongs to the architecture.
