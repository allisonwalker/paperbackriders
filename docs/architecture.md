# Architecture

Paperback Riders is a private Next.js site for one book club. This document is the architecture for membership on top of current production (`origin/main`: the catalog, Analytics, the record-keeping page, book lookup, the single upcoming meeting, and the meeting map). It is grounded in [the project brief](project-brief.md) and Linear stories ALL-184 through ALL-189.

It replaces the earlier architecture, which left the catalog and Analytics open to anyone with the link and let only Allison in, through an email link, to change records. Those production behaviors are the baseline this design changes. The meeting map is not one of them.

Where a story still says a person can save a password before the site has seen that they hold the inbox, the story should change. That decision is [Security] in the Backlog. The rest of this document is the source of truth for stack, data, and trust boundaries.

## Overview

About twelve members sign in with a password and then see what the club is reading, score books, nominate what to read next, and keep the picks, the next meeting, and the venues. Allison is one of those members. She is the only person who can add or remove an email. Removing an email locks that person out the next time they open the site, including a phone that was already signed in. Scores they gave, and their name on books they picked, stay.

The login page is the front door. It shows the club logo and the words "Riders log in here." The catalog, Analytics, nominations, a book's page, and record-keeping render only after a current member's session is confirmed. The meeting map stays the map production already has. It moves behind that door and gains no new pins, dates, or history.

A pick is still one club month: a book (with an optional second book) or a prompt. The current pick, the next meeting, the reading totals, and the pins follow the rules production already uses.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript | One language for the pages, the writes, and the one-time imports |
| App | Next.js (App Router) on the Node.js runtime | Pages are server-rendered. Writes are server actions. Fluid Compute is the default. Do not set the Edge runtime |
| Database | Postgres on Neon, via the Vercel Marketplace | The host has no durable disk. A decade of months and twelve members is a small database. Postgres is here for unique rows, foreign keys, and backups |
| Queries and migrations | Drizzle | SQL-shaped, and Better Auth already uses its Drizzle adapter |
| Auth | Better Auth, email and password, sessions in our Postgres | The library is already in production. It hashes passwords with scrypt. A second login vendor, or a password hash we write ourselves, adds risk for twelve people and no capability we lack |
| Email | Resend | Delivers the first-password link and the reset link. Nothing else sends mail |
| Book lookup | Open Library Search and Covers | Already how a pick is chosen. Nominations use the same adapter. The public pages do not call it, and neither does a signed-in page that is only displaying a stored book |
| Place lookup | Geoapify Geocoding API | Unchanged. The key stays on the server. Called only while a member is choosing a place |
| Map | MapLibre GL JS and OpenFreeMap tiles | Unchanged. The browser draws pins from coordinates we already stored |
| Hosting | Vercel | Production deploys from `main`. Preview URLs stay behind Vercel Authentication. Production does not |
| Tests | Vitest | Membership checks, score rules, and the nomination match sit beside the pick and auth rules that already have tests |

Still out on purpose: Redis, a cache layer, object storage, a queue, a separate books service, a hosted login product, a shared club password, and a second map.

## System diagram

```mermaid
flowchart TD
  member[Member browser]
  web[Next.js server on Vercel]
  db[(Postgres)]
  books[Open Library]
  geo[Geoapify geocoding]
  tiles[OpenFreeMap tiles]
  mail[Resend]

  member -->|email and password, or a one-time link| web
  web -->|session plus a current membership row| db
  web -->|read and write picks, scores, nominations, the meeting, and pins| db
  web -->|search while a member is choosing a book or a nomination| books
  web -->|search while a member is choosing a place| geo
  member -->|map tiles, no API key| tiles
  web -->|first password or reset only| mail
  mail -->|one link to that inbox| member
```

A signed-out request never reaches the catalog queries. Open Library and Geoapify stay on the search path. The browser asks OpenFreeMap for tiles only after Analytics has already sent the stored pins. The one-time imports never go through the website.

## Folder structure

What production has, and the pieces this design adds.

```
app/
  login/                    the only signed-out page: logo and "Riders log in here."
  page.tsx                  Catalog, after the membership check
  analytics/                reading totals, then the existing map
  nominations/              the shared nomination list
  books/[pickId]/[slot]/    one stored book: main or also
  edit/                     picks, the next meeting, venues, and Allison's email list
  api/auth/[...all]/        Better Auth handler
  public-nav.tsx            Catalog, Analytics, Nominations, Records
lib/
  auth.ts                   Better Auth. Password on. Magic-link sign-in off
  auth-policy.ts            closed routes, cookie rules, redaction
  members.ts                the email list, requireMember, requireAdmin
  db/                       Drizzle schema and client. Auth tables stay here
  picks.ts                  featured pick, history, save
  meeting.ts                the single next meeting
  reading.ts                book count, page total, genre groups
  visits.ts                 confirmed places and pins
  ratings.ts                one score per member per book
  nominations.ts            the list, votes, and removal when a pick is saved
  books/lookup.ts           Open Library adapter
  places/lookup.ts          Geoapify adapter
drizzle/                    SQL migrations, including the membership tables
```

The logo files in `public/` stay branding, not data. The meeting map stays `app/analytics/meeting-map.tsx` and `lib/meeting-map.ts`.

The signed-in pages can share a layout for the nav. The login page stays outside that layout. The layout is not the authorization. Each page confirms the member before it queries, and each write confirms the member again.

## Data model

Production already stores a pick per club month, one upcoming meeting, a confirmed place, and one visit per month. This design adds membership, names, scores, who picked a book, and nominations. It does not add a books table, a meetings-history table, or a second pin model.

There is no `club_id`. This is one club.

### Pick, meeting, place, visit

These stay as they are in `lib/db/schema.ts`.

One pick row per club month. `month` is the first calendar day of that month in `America/Los_Angeles`, and it is unique. `kind` is `book` or `prompt`. A book has a title and an author. A prompt has prompt text and none of the book fields. A second book, when the month has one, lives on the same row in the `also_*` columns. A database check already enforces that split.

The second book is not a row of its own. Scores and "who picked" point at the month plus a slot, `main` or `also`, instead of a new book identity. A new table would rewrite the catalog, the totals, and the map for a case the schema already covers. The cost is that a score belongs to that slot of that month. Correcting a title keeps the scores. Deleting the month deletes them. Clearing the second book deletes the `also` scores and the `also` picker in that same write.

The meeting stays one row. Replacing the next meeting updates that row. Past dates and times are not stored. A visit stays one row per pick. A place stays one confirmed real location, and two months share a pin when they stored the same provider id. The browser still cannot submit its own coordinates. Saving a place still submits a candidate the server signed.

### Member and account

Two different facts. Mixing them up is how a removed person loses their scores, or a stranger creates an account.

`members` is the email list Allison edits.

| Field | Rule |
| --- | --- |
| `email` | primary key, stored in the normalized form the auth code already uses: trimmed, lowercase |
| `active` | required. `true` means they may sign in |
| `created_at`, `updated_at` | set by the write |

An email can be on the list before that person has a password. Removing an email sets `active` to false. It does not delete the row, and it does not delete the user. Adding the same email again sets `active` back to true and keeps the same account, password, scores, and name.

The Better Auth `user` and `account` tables stay. The check that forces `account.password` to stay null is dropped so Better Auth can store its scrypt hash. The hash is the only password value in the database. Pages never select it.

`user` gains `first_name` and `last_name`. Both are required once the account exists. `user.name` is those two names with a space between them, kept for the session, and is not a separate fact. A member changes their own names later. They cannot change their email. Email change, social login, and self-serve account deletion stay closed.

Allison's email is `RECORD_KEEPER_EMAIL` in server configuration. That value is the admin check. It is not a role column a member can write. If her address has no `members` row yet, the app inserts one active row for that address only. It does not insert anyone else, and it does not turn a removed row back on.

### Scores

`ratings` is one row per member per book.

| Field | Rule |
| --- | --- |
| `pick_id` | required, foreign key to `picks`. Deleting the pick deletes its ratings |
| `slot` | `main` or `also` |
| `user_id` | required, foreign key to `user`. Deleting a user is refused |
| `stars` | whole number from 1 to 5 |
| `updated_at` | set on every save |

`(pick_id, slot, user_id)` is unique. Changing a score updates that row. The average and the count are computed when the page renders. They are not stored. A prompt has no ratings. A month that is still waiting, including its second book, has no ratings. The current pick and every earlier book do, and the second book of a reached month has its own scores. "Reached" is the same rule the reading totals already use.

A half star is not stored. The column is an integer until that open question is settled. Settling it before anyone has scored is a small migration. Settling it afterward is a data migration.

### Who picked a book

`book_attributions` is at most one row per book.

| Field | Rule |
| --- | --- |
| `pick_id`, `slot` | together unique. The slot must be a book that exists on that pick |
| `user_id` | set when a member picked it |
| `chosen_by_group` | true when the group picked it |

A check requires exactly one of those two outcomes: a member, or the group. No row means the book shows no name. A prompt cannot have a row. The write refuses a prompt, an empty second-book slot, and a `user_id` that is not a real user. The menu of people a member can name is the active list. A person who was already the picker and has since left still displays, because the user row and the attribution stay. The menu does not offer them for a new choice.

### Nominations and votes

A nomination is not a pick and not a month.

| Field | Rule |
| --- | --- |
| `title`, `author` | required, trimmed, length-capped the way pick fields already are |
| `lookup_source`, `lookup_key` | set when the member chose an Open Library match. The key has to be a work id the pick form would accept. Empty when they typed the book |
| `nominated_by` | required, foreign key to `user`. Deleting a user is refused |
| `created_at` | set once |

`votes` is one row per member per nomination. `(nomination_id, user_id)` is unique. Deleting a nomination deletes its votes. Deleting a user is refused, so a departed member's vote can remain.

The list is not pinned to a month. Saving a pick removes matching nominations in that same transaction. A match is the same Open Library work id, when both sides have one, or else the same title and author after trimming and lowercasing. The main book and the second book are checked separately. A prompt save removes nothing. Every nomination that matches is removed. A nomination that was removed is not put back if the pick is later edited away from that book.

Whether the same book may be nominated twice is open, so this schema has no unique title. The removal rule still clears every match.

### How a page chooses what to show

All date logic stays in `America/Los_Angeles`.

**Current pick and history.** Unchanged. The current pick stays until its meeting has happened or been skipped, then the next saved pick takes its place. History is every pick, newest month first, with a second book as the next row. A prompt row has no cover and no scores. The waiting sentence stays "The next book hasn't been selected. Watch this space."

**Next meeting.** Unchanged. One row. Scheduled means a date, a time, and a place together. Unscheduled means those are unknown together. Days remaining are the meeting's calendar date minus today in the club timezone.

**Reading totals.** Unchanged, and still computed at render from reached picks. A prompt is in none of the counts. A database error is an error, not a zero.

**Pins.** Unchanged. One pin per confirmed place that has a visit on a reached pick. Hover shows stored covers. Click lists the books or prompts for that place, newest month first. This design adds no pin, no past meeting time, and no second map.

**Scores on the catalog.** For each reached book, the page shows the average to one decimal, how many members scored it, and a marker when the signed-in member has no row yet. The marker's appearance is open. The fact is this member's missing row. Future months and prompts show neither the average nor the marker. Setting or changing a score from the catalog and from the book page writes the same row, and the next render reads it back.

**Book page.** Address `/books/{pickId}/main` or `/books/{pickId}/also`. A prompt, a missing pick, or an empty `also` slot has no page. The page shows the stored book, who picked it, and, when the month is reached, the score control plus each member's name and stars. It does not show emails. It does not call Open Library.

**Nominations.** Address `/nominations`. The leading line of each row is the book, the nominator's name, and the vote count. Voter names are in that same response so the page can reveal them, and they are not the leading line. The order of the list is open. Until it is settled, the page sorts by vote count descending, then oldest first, so the order is stable.

**Names.** Scores, picker lines, and nominations show first and last name. They never show the email.

## External services

| Service | When it is called | If it is down |
| --- | --- | --- |
| Neon Postgres | Every membership check, page view, and save | A signed-in page shows a load error. It does not show an empty history, zero books, or the login form. The login page shows an error, not "wrong password" |
| Open Library | Only while a signed-in member searches for a pick or a nomination | They type the title and author. Search failure does not block the save. Displaying a stored book does not call Open Library |
| Geoapify | Only while a signed-in member searches for a venue | The meeting's words can still be saved. No new pin is written. Stored pins still render |
| OpenFreeMap | The member's browser requests tiles while Analytics is open | The totals still render. The map area says it could not load. The server does not see the tile request |
| Resend | The first-password email, and a reset email | The member cannot finish that step. A member who already has a password still signs in. No other page sends mail |

Open Library and Geoapify stay behind one adapter each. The server does not choose the first search hit. Place candidates stay server-signed. Book matches stay ordinary fields the member can correct before save, which is how picks already work. A nomination stores the title and author, plus the work id when they chose a match. It does not store a cover, a year, or a genre.

Goodreads stays out. Google Maps stays out. The map's tile style stays `https://tiles.openfreemap.org/styles/liberty`. A dead tile host does not move a pin. The coordinates are in our database.

## Auth & authz

Reads and writes both require a current member. The catalog is no longer anonymous.

### Login page

`/login` is the only page that renders without a session. It shows the club logo and "Riders log in here." It does not show the nav, the catalog, Analytics, nominations, a book, the records, or the map, and it does not query them.

Every other route, and every server action that reads or writes club data, confirms the member first. A missing or inactive session redirects to `/login`. The return path is a relative path on this site. A full URL is ignored, and the member lands on the catalog.

The login form is an email and a password. The failure message is the same when the email is unknown, the email is inactive, the person has no password yet, or the password is wrong. The page does not say which of those happened.

### First password

Allison adds the email. The person requests a setup link from the login page. The page always answers that if the address is on the list, a message is on its way. The server sends the message only when that address is active and has no password yet.

The link is single-use, expires in one hour, and the token is stored hashed. Opening it shows a form for a password, then a first and last name. The password is at least 8 characters. Better Auth hashes it with scrypt. The account is created in that submit, with both names. If they never open the link, there is no account. They can request a new link.

The password is collected after the inbox is proven. Saving a password from the login form for any address the requester typed would let someone who merely knows a member's email claim that account, score books under their name, and hold the session until the real person notices. Twelve people know each other's emails. The extra email happens once. Later visits are the password.

A forgotten password uses the same kind of link. The page gives the same answer whether or not the address is on the list. Choosing the new password deletes that user's other sessions.

### Staying signed in, and lockout

The session cookie is httpOnly, Secure in production, and SameSite=Lax. The session row lives in Postgres. It lasts 30 days and is renewed when the member uses the site, so a monthly visit does not start with an email. The cookie cache stays off. A cached cookie would skip the membership row and leave a removed member signed in.

Signing in checks the password and then checks that `members.active` is true for that email. Every later request does the membership check again. Removing an email sets `active` false and deletes that user's session rows in the same write. The next request has nothing to renew. Deleting the sessions and re-checking the list are both required. Either one alone fails if the other is skipped.

The user row stays. Scores and picker names point at it.

### Two checks

`requireMember()` reads the session from Postgres and requires an active membership. It runs at the start of every club page and inside every write: picks, the meeting, venues, scores, nominations, votes, and who-picked. The function that renders a page is not the authorization. A write that skips `requireMember()` is not authorized.

`requireAdmin()` is `requireMember()` plus an email that matches `RECORD_KEEPER_EMAIL`. It runs on every read or write of the email list. The list is loaded only on that path. A member's record-keeping page does not receive the addresses, in the HTML or in the data attached to it. Asking for an "email list" tab still returns the records they are allowed to edit, without the addresses.

The write that removes or deactivates an email refuses when the address is `RECORD_KEEPER_EMAIL`. That refusal is the only thing standing between a mistake and a club with no one who can edit the list.

### Routes that stay closed

Password sign-in and the two email links are the only auth routes. These stay disabled, as they are in production: public sign-up, social sign-in, change-email, and delete-user. Magic-link sign-in is removed so a mailbox link cannot bypass the password. The first-password link and the reset link are the only messages Resend sends.

Sign-in attempts are limited to 5 per email per 15 minutes. Setup and reset emails are limited to 3 per address per hour. Use Better Auth's limiter. Do not add Redis for this.

### Trust boundaries

| Boundary | Rule |
| --- | --- |
| Signed-out browser | The login page only. No catalog query, no pin payload, no email list |
| Return path | A same-site path. An absolute URL is dropped |
| Member browser to server | Names, titles, prompts, and venue names are plain text. React renders them as text, including the map popup. The score is an integer 1 through 5. The user id on a score is the session, never a field the browser submits for "who am I" |
| Who a member may name | An active member, or the group. The server checks the id. A departed member's existing attribution still renders |
| Server to database | `requireMember()` or `requireAdmin()` inside the write. A place row is still written only from a signed candidate. Clearing a second book deletes its scores and its attribution in that transaction. Saving a pick deletes matching nominations in that transaction |
| Server to Open Library | The documented search and cover hosts, and only from a signed-in member's search |
| Server to Geoapify | The geocoding host only, key on the server, signed-in search only |
| Browser to OpenFreeMap | Tiles for the existing map. The request reveals the viewer's IP and the area on screen to that host. No geocoder key is attached |
| Cover images | The image allowlist stays the Open Library cover host. Any other cover URL is not fetched. The Wicker Husband cover stays a file on this site |
| Email list | Queried only after `requireAdmin()`. Not logged |
| Secrets | `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (production only), `RECORD_KEEPER_EMAIL`, `RESEND_API_KEY`, and `GEOAPIFY_API_KEY` stay on the server. None of them are `NEXT_PUBLIC_` |
| Logs | Log a failure with the pick id. Do not log a password, a password hash, a reset or setup link, a session token, the auth secret, the database URL, the geocoder key, or the membership list |

A confirmed pin is a precise coordinate. Members can see it because they can see Analytics. It is no longer world-readable. The place should still be a public bar, park, or similar. The confirm step can keep saying so.

## Key data flows

### Sign in on a later visit

The member opens the site. A request without a session redirects to `/login` before any club query. They enter the email and password. The server checks the scrypt hash and the active membership, renews the session, and sends them to the page they asked for, or the catalog. A wrong password and an email that is not on the list look the same.

### First visit, and a forgotten password

They ask for the setup link. The server emails it only when the address is active and has no password. They open the link, choose a password, and enter a first and last name. That submit creates the user. They land on the catalog. A forgotten password is the same link and the same page, and it ends the other sessions.

### Allison removes an email

On the record-keeping page she sees the list. A member does not. She marks an address inactive. The write checks `requireAdmin()`, refuses her own address, sets `active` false, and deletes that user's sessions. Their next request reaches only the login page. Their ratings and any book they picked still show their name. Adding the same address later lets that same password back in.

### Score a book

A signed-in member sets a star value on a reached book, from the catalog or the book page. The server takes the user id from the session, checks the month is reached and the slot exists, and inserts or updates that one rating. The following render computes the average and the count from the rows. A future month and a prompt have no control. The book page lists each name and the stars they gave.

### Nominate, vote, and save the pick

A member opens Nominations and searches Open Library, or types a title and author. The server checks the session and stores the nomination under their user id. Another member votes by adding a vote row. One vote per member per nomination.

Any member then saves that book as a month's pick, or as the second book. The pick write and the nomination removal commit together. The nomination leaves the list. The pick rules, including prompt months and the second book, stay the production rules.

### Who picked it

Any signed-in member sets the attribution: themselves, another active member, or the group. They can change it. Until the row exists, the catalog and the book page show no name. A second book has its own row. A prompt has none.

### Keep the records

Any signed-in member opens `/edit` and does the work that page already does: add or correct a month, set the next meeting, store a venue name, and confirm a place. Each of those writes calls `requireMember()` instead of the single-editor check production uses today. Place confirmation still requires a signed candidate. Allison's email list is the only extra block, and only her request loads it.

### The map

A signed-in member opens Analytics. The server loads the same totals and the same pins, and the same map component draws them. Nothing in this flow writes a past meeting time or a new kind of pin.

## Infrastructure & deployment

- Production deploys from `main` on Vercel. The build runs the unit tests and the Next.js build.
- Preview deployments and local development use their own Neon branch. The app opens `DATABASE_URL` only after the existing check: a Vercel production deployment may use the production host, and every other runtime refuses that host. The one-time import stays the local exception, against production only, after a named non-production restore.
- Preview URLs stay on Vercel Authentication, deployment type `preview`. Production does not use that switch. Members are not Vercel users. Turning protection on for all deployments would lock the club out of a site that now has its own login. The comment in `vercel.ts` currently says production stays readable with no sign-in. That sentence is no longer true, and it should not be followed into a project setting.
- The public-read deploy and the membership deploy are the same release. After it, the catalog is private. Allison's address is inserted if it is missing, she sets her password, and she adds everyone else. There is no anonymous grace period.
- Pages stay rendered per request. Do not add ISR, a cache tag, or Redis. The day count, a score just saved, a removed member, and a pin just confirmed have to match the database. Twelve readers do not create a hot path.
- The new tables are in the same Postgres. Neon's backups cover them. No new backup product.
- Observability stays Vercel function logs plus the existing database-error state. No new monitoring product.
- Expected spend stays the free tier of Vercel, Neon, Resend, and Geoapify. The new mail is a setup link and the occasional reset. The cost risk is a map billed per view, a second login vendor, or a cache. It is not the rating rows.

Environment is unchanged. `RECORD_KEEPER_EMAIL` is now the admin identity, not the only person who may sign in. The member list is not an environment variable.

| Name | Where |
| --- | --- |
| `DATABASE_URL` | server, different value per production, preview, and local |
| `PRODUCTION_DATABASE_HOST` | server. Preview and local refuse this host |
| `CATALOG_RESTORE_HOST` | the import machine. A non-production host |
| `BETTER_AUTH_SECRET` | server |
| `BETTER_AUTH_URL` | production domain only. Preview and local ignore it |
| `RECORD_KEEPER_EMAIL` | server. Admin check, and the one address the app may insert |
| `RESEND_API_KEY` | server |
| `GEOAPIFY_API_KEY` | server |
| `CLUB_TIMEZONE` | server, `America/Los_Angeles` |
| `CLUB_PLACE_BIAS` | server, not a secret |

## Open decisions

These do not change the tables above. They need a product answer before the page copy is final. The brief already lists them.

- **Taking a vote back, or withdrawing a nomination.** The rows can be deleted by the member who created them. Whether the page offers that is open. A departed member's nominations and votes stay in the database either way. Whether the list hides them is open. The recommendation is to keep showing them, under the same rule as scores and picker names: they were in the club when they did it.
- **The same book nominated twice.** No unique constraint yet. If the answer is no, add one on the work id, and on the normalized title and author when there is no work id. Saving a pick already removes every match.
- **List order.** The page sorts by vote count, then oldest, until this is settled. Changing the sort does not change the schema.
- **Half stars.** The score is an integer from 1 to 5. A yes means that column changes before scores are stored.
- **Where a member edits their name.** The write updates their own `first_name` and `last_name` only. Which page holds the form is open.
- **How "who voted" and the unscored marker look.** Both facts are in the page data. The leading nomination line is the book, the nominator, and the count.

## Known constraints & tradeoffs

- **Better Auth, not a password we hash ourselves.** The library already holds the session and now holds the scrypt hash. A shared club password would end up in the group text. A second hosted login would put twelve accounts somewhere else for no gain. The first-password email is the part worth a second look: it adds one message the brief did not spell out, and it is what keeps a known address from becoming someone else's account.
- **The list and the account are different rows.** Deactivating the list locks the door. Keeping the user keeps the history. Re-adding the email opens the same account. A different email is a different account. Correcting an address after they have signed up is not remove-and-add, and it is not self-serve. That correction is out of scope until a story adds an admin write that changes both rows together.
- **Allison is an environment value.** A role column on the user would be one bad update away from a member editing the list. She signs in through the same page because her address is also a member row. She cannot remove that address.
- **The slot stays on the pick.** A books table would be a cleaner foreign key and a rewrite of every current read. The month row is the identity the meeting, the visit, and the map already use. Scores hang off the slot. Clearing the second book clears that slot's scores. Deleting a mistaken month clears its scores. Editing the title does not.
- **The map stays.** Analytics already pins each confirmed place and lists what the club read there. Past meeting dates and times are still out of scope. The only change is that a signed-out request never receives the pins.
- **Any member can edit the records.** The brief asks for that. A member who can change a pick can also change a title that already has scores. The scores stay with the slot. Delete remains the way to drop a month that was entered by mistake.
- **Averages are a query.** A stored average would drift from the rows. The table is a few dozen scores.
- **No cache.** The day count, a new score, a lockout, and a new pin are the values just written.
- **Single tenant.** One club, one database, no tenant key.
- **Insert-only imports.** The history and venue scripts, when they exist, still insert rows that are not already stored, still run outside the site, and still do not call Geoapify.
