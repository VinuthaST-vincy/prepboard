# PrepBoard

Campus interview-experience platform (MERN). Students share interview experiences, readers ask round-specific questions, authors reply with a verified badge, and everyone can save posts into custom prep folders.

## Status

| Step | Scope | State |
|---|---|---|
| 1 | Server foundation: config, logging, security middleware, error handling, health checks | Done |
| 2 | Auth: college-email OTP signup, login, sessions, roles, lockout, password reset, audit log | Done |
| 3 | Posts: structured experiences with rounds, anonymous option, feed, search, filters, moderation delete | Done (see "Testing") |
| 4 | Round-wise Q&A threads with the Verified Author Reply badge | Done (see "Testing") |
| 5 | Prep folders, bookmarks, helpful votes | Done (see "Testing") |
| 6 | Company hubs (with merging of name variants) and the question bank | Done (see "Testing") |
| 7 | In-app notifications | Done (see "Testing") |
| 8 | Moderation: reports, moderator queue, restore, admin account tools | Done (see "Testing") |
| 9 | Hardening: per-user rate limiter, CI (GitHub Actions), demo seed data | Done (see "Testing") |
| 10 | React frontend: setup, API client, login, signup, email verification, password reset | Done (see "Run the web app") |
| 11 | Frontend: interview feed, post page and write-a-post form | Done |
| 12a | Frontend: Q&A threads, helpful votes, save to folders, library, reporting | Done |
| 12b | Frontend: notifications bell, company pages and question bank | Done |
| 13 | Frontend: moderator and admin screens | Done |
| 14 | Deployment (Render, Vercel, Atlas, Gmail email): files and guide ready, see DEPLOY.md | In progress |

## Run the server

Requires Node 20+ and a MongoDB (local, or a free Atlas M0 cluster).

```bash
cd server
cp .env.example .env     # then fill in MONGO_URI and the two secrets
npm install
npm run dev              # http://localhost:5000/api/health
```

Generate each secret with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` (run it twice; the two values must differ).

In development, leave `SMTP_*` empty: the 6-digit code is printed in the server console instead of emailed.

### No Atlas needed for development

If Atlas is unreachable from your network (some campus and home networks block its port, and Atlas only accepts allowed IP addresses), run the API against a local database instead:

```powershell
cd server
npm run dev:local
```

It reuses the MongoDB program the flow tests download, keeps its data in `server/.local-db` (accounts and posts survive restarts) and uses port 27018, so it never touches Atlas or a MongoDB you installed yourself. Stop it with Ctrl+C. To start over with an empty database, stop it and delete the `.local-db` folder. Use `npm run dev` when you want Atlas. Deployment is unaffected: a hosted server is not on your network, so the campus block does not apply there.

## Run the web app

Needs the server running first (see above). In a second terminal:

```powershell
cd client
npm install
npm run dev          # http://localhost:5173
npm test             # 50 tests, no server needed
npm run build        # production build into client/dist
```

The page only ever calls relative `/api/...` addresses. In development Vite forwards them to `http://localhost:5000` (change with `VITE_DEV_API_TARGET`). Open the site at **http://localhost:5173**, not at port 5000, so the login cookies belong to one site. Without an email provider configured, the signup code is printed in the **server** console.

## Demo data (development only)

```powershell
cd server
npm run seed            # shows which database it would touch, then stops
npm run seed -- --yes   # creates 6 demo accounts, 6 posts, questions with replies, helpful votes
npm run seed:clear -- --yes
```

All demo accounts are `seed.<name>@rvce.edu.in` (asha, ravi, neha, karthik, meera, and `seed.mod` who is a moderator) with the password `Passw0rd123`. Running the seed again replaces the previous demo data; clearing removes only those accounts and what is attached to their posts, never real students' data. The script refuses to run when `NODE_ENV=production` or when the database name contains "prod", and it never prints database credentials.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on every pull request: `npm ci`, the unit tests, the flow tests (real in-memory MongoDB, MongoDB binary cached between runs) on Node 20 and 22, and `npm audit --omit=dev --audit-level=high`. It needs no secrets and never touches Atlas.

## Testing

| Command | What it runs | Needs |
|---|---|---|
| `npm run test:unit` | Validation, security rules, query building, the anonymity presenter, the post, comment, library, company and notification and moderation services' permission rules, the rate limiter, the seed safety guards (with faked models), HTTP guards | Nothing |
| `npm run test:flow` | Full auth, post, Q&A, library, company hub, question bank, notification, moderation and demo-seed flows against a throwaway in-memory MongoDB | Internet on first run (downloads a MongoDB binary once). Never touches Atlas. |
| `npm test` | Both, one file at a time | As above |

## Layout

```
server/src
  config/        env validation (zod), db connection
  models/        User, Otp, RefreshToken, AuditLog, Post, Comment, Folder, Bookmark, HelpfulVote, Company, Notification, Report
  validators/    zod schemas (strict: unknown fields are rejected)
  middleware/    sanitize, rate limits, csrf guard, authenticate/requireRole, validate, validateQuery, validateObjectId, validateSlug, error handler
  services/      auth, otp, mail, audit, post, comment, folder, bookmark, helpful, viewerFlags, company, question, notification, report, moderation, adminUser  (business logic, no Express)
  controllers/   thin HTTP layer
  routes/        health, auth, posts, comments, folders, bookmarks, companies, questions, notifications, admin
  seed/          demo data and its safety guards (used by scripts/seed.js)
  utils/         logger, AppError, password, tokens, cookies, roles, emailDomain, text, postQuery, postPresenter, postRounds, commentPresenter, libraryLimits, questionBank, companyStats, notificationPresenter, requestContext
  app.js         builds the Express app (no listen, so tests can import it)
  server.js      connects DB, listens, graceful shutdown
```

## API

Every state-changing request (POST/PUT/PATCH/DELETE) must send the header `X-Requested-With: prepboard`. The frontend sets it once in its API client.
Errors always look like `{ "error": { "code", "message", "details?" } }`.

### Auth

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | /api/health | - | Liveness |
| GET | /api/ready | - | Readiness (503 until MongoDB is connected) |
| POST | /api/auth/register | - | `{name, email, password, batch?}`. College email only. Emails a 6-digit code. Always answers 202. |
| POST | /api/auth/resend-verification | - | `{email}`. Always 202. 60 s cooldown, max 5 per hour per email. |
| POST | /api/auth/verify-email | - | `{email, code}`. Verifies and logs in (sets cookies). |
| POST | /api/auth/login | - | `{email, password}`. Sets cookies. 5 failures lock the account for 15 min. |
| POST | /api/auth/refresh | cookie | Rotates the refresh token, issues a new access token. |
| POST | /api/auth/logout | - | Revokes this session, clears cookies (204). |
| POST | /api/auth/logout-all | yes | Revokes every session of this user (204). |
| GET | /api/auth/me | yes | Current user. |
| POST | /api/auth/forgot-password | - | `{email}`. Always 202. |
| POST | /api/auth/reset-password | - | `{email, code, newPassword}`. Signs out all sessions. |

### Posts (all require login)

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | /api/posts | any student | Feed of compact cards. Filters below. |
| GET | /api/posts/mine | any student | My own posts, anonymous ones included. Same filters. |
| POST | /api/posts | any student | Create a post (201). |
| GET | /api/posts/:id | any student | Full post with every round and question. |
| PATCH | /api/posts/:id | the author only | Change any subset of fields. `rounds`, if sent, replaces all rounds. |
| DELETE | /api/posts/:id | the author, or a moderator/admin | Soft delete (204). |

**Feed query parameters** (all optional): `q` (search text), `company` (name or slug), `outcome` (`selected|rejected|waitlisted|not_disclosed`), `difficulty` (`easy|medium|hard`), `drive` (`on_campus|off_campus|pool_campus`), `roundType` (`online_assessment|aptitude|coding|technical|managerial|hr|group_discussion|case_study|other`), `year`, `topic`, `sort` (`relevance|latest|oldest|helpful`), `page` (1-200), `limit` (1-50, default 20). Filters combine with AND. Response: `{ items, page, limit, total, hasNext }`.

**Create body:**

```json
{
  "company": "TCS Digital", "role": "Digital Associate", "outcome": "selected", "difficulty": "medium",
  "year": 2026, "ctcLpa": 7, "drive": "on_campus", "isAnonymous": false,
  "summary": "At least 20 characters.", "overallTips": "optional",
  "rounds": [
    { "type": "online_assessment", "description": "10+ characters, or add questions",
      "questions": [ { "text": "Reverse a linked list", "topics": ["linked list", "dsa"] } ] },
    { "type": "hr", "description": "Tell me about yourself." }
  ]
}
```

Limits: 1 to 10 rounds, up to 20 questions per round, up to 8 topics per question. Clients cannot set `author`, `status`, `helpfulCount`, `commentCount`, `companySlug` or `topics`: such a request is rejected with 400.

### Q&A threads (all require login)

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | /api/posts/:id/comments | any student | Questions (oldest first), each with its replies nested. Query: `roundId`, `page` (1-200), `limit` (1-50, default 20). Response: `{ items, page, limit, total, hasNext }`; `total` and paging count questions, not replies. |
| POST | /api/posts/:id/comments | any student | Ask a question or reply (201, `{ comment }`). |
| PATCH | /api/comments/:commentId | the writer only | Edit the text, within 15 minutes of posting. |
| DELETE | /api/comments/:commentId | the writer, or a moderator/admin | Soft delete (204). |

**Create body:** `{ "body": "2-2000 characters", "roundId": "optional", "parentId": "optional", "isAnonymous": false }`. A question may name a `roundId` of that post (or none, for a post-level question). A reply names a `parentId` and inherits its question's round, so it must not also send `roundId`. Clients cannot send `author`, `post`, `status` or `byPostAuthor`: such a request is rejected with 400.

**Comment shape:** `{ id, postId, roundId, parentId, body, isAnonymous, isPostAuthor, isMine, author, createdAt, editedAt, roundMissing?, replies? }`. `isPostAuthor` is the Verified Author Reply badge.

### Library: folders, bookmarks, helpful votes (all require login, all private to the student)

| Method | Path | Purpose |
|---|---|---|
| GET | /api/folders | My folders (A-Z) with `bookmarkCount`, plus `unsortedCount`. |
| POST | /api/folders | Create a folder `{ name, description? }` (201). Names are unique per student, ignoring case (409 `FOLDER_EXISTS`). Max 30 (409 `FOLDER_LIMIT`). |
| PATCH | /api/folders/:folderId | Rename or change the description. |
| DELETE | /api/folders/:folderId | Delete the folder. Its posts move to Unsorted. Response `{ movedToUnsorted, mergedDuplicates }`. |
| PUT | /api/posts/:id/bookmark | Save a post `{ folderId?, note? }` (`folderId` omitted or null = Unsorted). 201 when new, 200 when it was already there (a sent `note` replaces the old one). |
| GET | /api/bookmarks | My saved posts, newest saved first. Query: `folderId` (a folder id, `unsorted`, or omit for all), `page`, `limit`. Each item: `{ id, folderId, note, createdAt, post, postRemoved }`. |
| PATCH | /api/bookmarks/:bookmarkId | Move to another folder (`folderId`, null = Unsorted) and/or change `note`. 409 `BOOKMARK_EXISTS` if the post is already in that folder. |
| DELETE | /api/bookmarks/:bookmarkId | Remove a bookmark (204). |
| PUT | /api/posts/:id/helpful | Mark a post helpful. Returns `{ postId, isHelpful, helpfulCount }`. Marking twice changes nothing. |
| DELETE | /api/posts/:id/helpful | Remove my vote. Same response shape. |

Every post card and post page now also carries the viewer's own state: `isHelpful` and `isBookmarked`. The post page (GET/POST/PATCH `/api/posts/:id`) additionally has `myBookmarks: [{ id, folderId }]`, so the client can show which folders hold the post and remove it from one.

### Company hubs and the question bank (all require login)

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | /api/companies | any student | Hubs that have at least one published post. Query: `q` (name, merged variant or slug), `sort` (`popular` default, `name`), `page`, `limit`. Item: `{ slug, name, posts, selected, latestYear, latestAt, isMerged, aliases }`. |
| GET | /api/companies/:slug | any student | One hub: `{ company, stats, truncated }`. Works with a merged variant's slug too (it answers with the hub's own). 404 if the hub has no published posts and no merge record. |
| POST | /api/companies | moderator/admin | Merge variants into one hub: `{ name, aliases? }` (201). Max 10 aliases. 409 `COMPANY_CONFLICT` if any of the names already belongs to a hub. |
| PATCH | /api/companies/:slug | moderator/admin | Rename and/or replace the variants: `{ name?, aliases? }`. The slug never changes. |
| DELETE | /api/companies/:slug | moderator/admin | Un-merge (204). Only the hub record is removed; posts are untouched. |
| GET | /api/questions | any student | Every question of every published post, newest first. Query: `company`, `roundType`, `topic`, `year`, `q` (text), `page`, `limit`. Item: `{ id, text, topics, roundType, roundId, postId, company, companySlug, year, outcome, difficulty, createdAt }`. |
| GET | /api/questions/frequent | any student | Questions asked in several different posts, most-asked first. Query: `company`, `roundType`, `topic`, `year`, `minCount` (default 2), `limit`. Item: `{ text, count, lastYear, companies, topics, postIds }`. |

**Hub statistics** (`stats`): `postCount`, `outcomes`, `selectionRate` (whole percent of selected among known results, `null` until one is known), `difficulty`, `drives`, `avgCtcLpa` (mean over selected posts that state a CTC, `null` if none), `years`, `roundTypes` (posts per round type), `topTopics` (posts per topic) and `frequentQuestions` (top 10 repeats).

The feed's `company` filter (`GET /api/posts?company=...`) now follows merges: filtering by any variant returns the posts of the whole hub.

### Notifications (all require login, all private to the recipient)

| Method | Path | Purpose |
|---|---|---|
| GET | /api/notifications | My notifications, newest first. Query: `unread=true` (only unread), `page`, `limit`. Response: `{ items, unreadCount, page, limit, total, hasNext }`; `unreadCount` is always the total unread, whatever filter or page is shown. |
| GET | /api/notifications/unread-count | `{ unreadCount }`: the cheap call for a badge. |
| PATCH | /api/notifications/:id/read | Mark one read (idempotent; the first read time is kept). |
| POST | /api/notifications/read-all | Mark all mine read. Response `{ updated }`. |
| DELETE | /api/notifications/:id | Delete one of mine (204). |

**Item:** `{ id, type, message, postId, commentId, roundId, company, byPostAuthor, read, createdAt }`.

| `type` | Who gets it | When |
|---|---|---|
| `new_question` | the post's author | someone asks a question on their post |
| `reply_to_you` | the writer of the question | someone replies to it (`byPostAuthor: true` when the reply is the Verified Author Reply) |
| `post_removed` | the post's author | a moderator removed their post |
| `comment_removed` | the comment's writer | a moderator removed their comment |
| `post_restored` | the post's author | a moderator restored their post |
| `comment_restored` | the comment's writer | a moderator restored their comment |

### Moderation (all require login)

**Any student**

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | /api/posts/:id/report | `{ reason, detail? }` | `reason`: `spam|abusive|misleading|privacy|other` (`other` needs `detail`, 5-500 chars). 201 with `{ report: { id, reason, status, createdAt } }` only. 403 on your own post, 404 on a missing or removed one, 409 `ALREADY_REPORTED` on a second report. |
| POST | /api/comments/:commentId/report | same | Same rules for comments. |

**Moderators and admins** (`/api/admin`, role checked before anything else; students get 403)

| Method | Path | Notes |
|---|---|---|
| GET | /api/admin/reports | Query: `status` (`open` default, `resolved`, `dismissed`), `targetType`, `page`, `limit`. Open reports come oldest first. Each item: reporter, reason, detail, `openReportsOnTarget`, a snapshot of the target with its real author (staff see through anonymity), and resolution info. |
| POST | /api/admin/reports/:reportId/resolve | `{ action: "remove"\|"dismiss", note? }`. `remove` takes the content down (writer is notified), `dismiss` keeps it. Either way every open report on the same target is closed. 409 `ALREADY_RESOLVED` if decided. |
| GET | /api/admin/removed | Query: `type` (`posts` default, `comments`), `page`, `limit`. Each item says `removedByStaff` and `canRestore`. |
| POST | /api/admin/posts/:id/restore | Staff-removed posts only. 403 `NOT_RESTORABLE` if the writer deleted it, 409 `NOT_REMOVED`. |
| POST | /api/admin/comments/:commentId/restore | Same, plus 409 `POST_REMOVED` / `PARENT_REMOVED`. Restores the replies removed together with the question and fixes `commentCount`. |

**Admins only**

| Method | Path | Notes |
|---|---|---|
| GET | /api/admin/users | Query: `q` (literal match on name or email), `role`, `suspended`, `page`, `limit`. |
| PATCH | /api/admin/users/:userId/role | `{ role: "student"\|"moderator" }`. Never `admin`. Survives the next login. |
| POST | /api/admin/users/:userId/suspend | `{ reason? }`. Signs the person out everywhere; they cannot log in or refresh. |
| POST | /api/admin/users/:userId/unsuspend | Lifts it. |

## Design decisions (Step 3)

- **Login required to read.** This is campus-only content, so the feed is not public.
- **Anonymity is decided in one place** (`utils/postPresenter.js`). For an anonymous post, students get `author: null`; the author gets `isMine: true`; moderators and admins also get `authorForModeration`. The real author is always stored, which is what makes the Verified Author badge possible in Step 4.
- **The feed cannot be filtered by author.** That would let someone unmask anonymous posts. Only `/posts/mine` filters by author, and only by the logged-in user.
- **Frontend rule: render post text as plain text.** The API stores and returns text exactly as written (so code like `if (i < n)` survives) and never returns HTML. In React, `{post.summary}` is safe; never use `dangerouslySetInnerHTML` on it. If markdown is added later, sanitise it with DOMPurify when rendering.
- **Company grouping:** `companySlug` is derived from the name (`"L&T Infotech"` becomes `l-and-t-infotech`). Variants like "TCS" and "TCS Digital" are separate companies for now; the company hubs in a later step can merge them with aliases.
- **Questions live inside posts**, each with its own id and topic tags. The question bank (later step) reads them with an aggregation, so there is no migration.
- **Search** uses MongoDB text search with no stemming. It matches whole words in company, role, topics, summary, round titles and question text. It does not match part of a word ("info" does not find "Infosys"). Better matching, if needed, comes with the company hub step.
- **Deleting is soft:** removed posts vanish from every response except for moderators, and stay in the database. Edits are by the author only (not moderators). Every removal is written to the audit log.
- **Write limit:** 30 creates/edits/deletes per hour per logged-in user.
- **Request size:** the JSON body limit is 100 kb, so an extreme post (10 rounds each full of maximum-length text) is rejected with 413 before validation.

## Design decisions (Step 4)

- **The badge is computed by the server.** `byPostAuthor` is set at write time by comparing the writer with the post's author. A client cannot send it, and nobody else can ever get it.
- **Anonymity is decided in one place** (`utils/commentPresenter.js`). A comment hides its writer if the comment is anonymous, or if the post author is replying on an anonymous post. In the second case the badge stays and the name does not. Moderators additionally get `authorForModeration`; the writer always gets `isMine: true`.
- **Two levels only:** a question and its replies. Replying to a reply is rejected, which keeps threads readable and queries simple.
- **Replies inherit the question's round.** Filtering by round therefore returns whole conversations.
- **Deleting a question removes its replies** (soft delete). The post's `commentCount` drops by 1 plus the number of replies removed, and the removal is audited (`comment_deleted`, or `comment_removed_by_staff` for moderators).
- **Edit window:** the writer can edit for 15 minutes. Moderators cannot edit anyone's words, only remove.
- **Rounds keep their identity across post edits.** `PATCH /api/posts/:id` with `rounds` replaces all rounds, but a round sent back with its existing `id` keeps that id and so keeps its comments. A round sent without an id (or with an unknown one) is new. If a round is dropped, its comments stay visible and are flagged `roundMissing: true`. The frontend edit form must send each existing round's `id` back.
- **Removed posts:** their threads return 404 to students, and nobody can add to them. Moderators can still read them.
- **Write limit:** 60 comment writes per hour per logged-in user. Anonymous asking is on; every anonymous comment still records its writer, so moderators can act on abuse.
- **No notifications yet.** They arrive with the later notifications step.

## Design decisions (Step 5)

- **Everything here is private.** Every query is scoped to the logged-in student. Someone else's folder or bookmark answers exactly like one that does not exist (404), moderators included.
- **A bookmark is one saved post in one place.** The same post may sit in several folders (one bookmark each) but only once per folder; a unique index enforces it. `folderId: null` is "Unsorted".
- **Saving is idempotent**, so a double click or retry is harmless. Two identical requests racing are settled by the unique index and both succeed.
- **Deleting a folder never deletes saved posts.** They move to Unsorted; a post already there is not duplicated.
- **A removed post stays in the list** as `{ post: null, postRemoved: true }`, so the list never silently shrinks and `total` is exact. If moderators ever restore a post, the bookmarks are still there.
- **Anonymous posts stay anonymous inside a library.** Cards go through the same presenter as the feed.
- **Helpful votes can never inflate.** One vote per student per post (unique index). The counter moves only when a vote is actually created or deleted, never below zero. You cannot vote for your own post.
- **Viewer flags cost two queries per page**, not one per post, and read only the viewer's own rows.
- **Limits:** 30 folders, 500 bookmarks, 500-character notes, 120 library actions per hour per student.

## Design decisions (Step 6)

- **Hubs are derived, merges are records.** Posts keep their own `companySlug` and are never rewritten. A hub exists for every company that has posts. A moderator only creates a `Company` record to say "these slugs belong together" (for example TCS, TCS Digital and Tata Consultancy Services). Un-merging deletes that record and nothing else.
- **One merge applies everywhere at once:** the hubs list, the hub page, the feed's company filter and the question bank all resolve a company through the same function (`resolveCompanySlugs`).
- **A name can belong to one hub only.** Creating or changing a hub fails with 409 if any of its names (the hub's own or a variant) is already used by another hub. A hub's slug is set once from its name and never changes, so links stay stable; the display name can be renamed.
- **Staff only to manage hubs** (moderator or admin). The role check runs before validation, so a student learns nothing about the body rules. Every create, change and un-merge is written to the audit log (`company_created`, `company_updated`, `company_deleted`).
- **The question bank never shows who wrote a question.** Its pipelines never select an author, and results are built field by field, so anonymous posts stay anonymous. A question appears with its company, year, round and post id.
- **"Same question" is deliberately simple:** case, punctuation and extra spaces are ignored ("Explain ACID properties?" equals "explain  acid properties"); `+` and `#` are kept ("C++" is not "C"). Different wording counts as a different question. A repeat is counted once per post, so one post cannot inflate it.
- **Search text is matched literally** (regex characters are escaped), so no client-supplied pattern ever reaches the database.
- **Statistics are computed on read, with caps:** at most 2000 posts per hub and 5000 questions per repeat count. Responses say `truncated: true` if a cap is reached. At campus scale this is far away; if it ever matters, the numbers can be precomputed.
- **Only published posts count,** everywhere. Removing a post removes it from hub counts, statistics and the question bank; a hub with no published posts and no merge record disappears.

## Design decisions (Step 7)

- **A notification never contains a person.** The stored record has no field for who caused it, and the presenter builds responses field by field. It carries only facts the recipient may know: which post, which comment, which round, and whether the reply came from the post's author (`byPostAuthor`). An anonymous question, an anonymous post, or a moderator's identity can therefore never be unmasked through an inbox.
- **At most one notification per comment, and none for your own actions.** A new question tells the post author. A reply tells the person replied to, not the post author again. Asking on your own post, or replying to yourself, tells nobody.
- **Creating a notification can never break the action that caused it.** It is best effort: a failure is logged and swallowed, so a comment is posted even if the notification could not be written.
- **Moderator removals are announced without naming the moderator** ("A moderator removed your comment on the TCS post"). A removal of your own post or comment tells nobody.
- **Everything is scoped to the recipient in the query itself.** Someone else's notification answers 404, exactly like one that does not exist.
- **Notifications expire after 90 days** (a MongoDB expiry index), so the collection cannot grow without bound.
- **Messages are plain text.** Clients must render `message` and `company` as text, never as HTML (the same rule as post text).
- **Polling:** there is no push yet. A client should call `unread-count` on navigation and at most about once a minute. The general API limiter (Step 9) allows 300 requests per 15 minutes per logged-in user, so polling once a minute uses well under a third of it.
- **Not built, on purpose:** email or push notifications, per-type muting, and "helpful vote" notifications. Each is easy to add later on this base.

## Design decisions (Step 8)

- **Reports are private to staff.** A reporter only ever gets their own report back. Authors, other students and the post itself never reveal that a report exists or who made it, and a report alone notifies nobody.
- **One report per student per target** (a unique index), and you cannot report your own content. Reports are not counted publicly.
- **No automatic hiding after N reports.** A threshold would let a few accounts take down any post. Reports only feed the queue; a human decides.
- **Resolving closes every open report on that target together**, so a decided case never reappears. Removal runs first through the same staff path as a normal removal (audited, writer notified); if it fails, the reports stay open.
- **Only staff removals can be restored.** If the writer deleted their own post or comment, that stays their decision. Restoring a question brings back only the replies removed together with it, never replies their writers deleted earlier, and keeps `commentCount` correct.
- **`admin` can never be granted through the API.** Admins come from `ADMIN_EMAILS` only. Admins cannot be changed or suspended through the API, and nobody can change or suspend themselves.
- **`roleLocked`:** changing a role by hand sets it, so the `ADMIN_EMAILS` / `MODERATOR_EMAILS` bootstrap at login can no longer overwrite it (including demotions).
- **Suspension takes effect at once.** The user is loaded on every request, so a suspended person's existing session stops working immediately; refresh tokens are revoked; login is refused with `ACCOUNT_SUSPENDED` only after a correct password (a wrong password learns nothing). Their content stays.
- **Every staff action is audited:** `report_resolved`, `post_restored`, `comment_restored`, `user_role_changed`, `user_suspended`, `user_unsuspended` (plus the removal events that already existed).
- **Not built, on purpose:** appeals, bulk actions, and moderator notes visible to students.

## Design decisions (Step 9)

- **The general limiter counts people, not addresses.** A request with a valid login cookie counts against that user (300 per 15 minutes), anonymous requests against their IP. A whole campus behind one public IP no longer shares one budget, and a student on phone and laptop shares one budget across both.
- **The login cookie is verified, not just read.** The limiter checks the token's signature (a cheap HMAC, no database). A forged, expired or tampered token falls back to the IP, so nobody can use a fake token to spend or dodge someone else's budget.
- **An IP backstop stays on top** (3000 per 15 minutes per IP): high enough for a campus, low enough that one machine cannot flood the server by rotating many accounts. Login and signup keep their own per-IP limit plus the per-account lockouts.
- **The limiter state lives in the server's memory.** That is correct for one server (the free Render plan) and resets on restart. Running several servers would need a shared store such as Redis; not needed yet.
- **The seed script cannot hurt real data.** It refuses production and production-named databases, requires `--yes` after printing the target, never prints credentials, finds demo accounts by their exact emails, and builds data through the real services after checking every demo post against the real input rules, so the demo data can never drift from what the API accepts.
- **CI installs from the lockfile (`npm ci`) and uses read-only permissions.** A newer push cancels an older run of the same branch.

## Design decisions (Step 10)

- **One site, not two.** The browser calls only relative `/api/...` paths. In development Vite proxies them; in production the host (Vercel) will forward them to the API (Step 14). The login cookies are then first-party cookies. Calling a different domain from the page would make them third-party cookies, which Safari and, increasingly, Chrome block, and people would appear to be logged out for no visible reason.
- **Tokens never touch JavaScript.** Login state lives in the server's httpOnly cookies. The page keeps only the public profile (name, role) in memory, nothing in localStorage, so a script injected into the page cannot steal a session.
- **One place talks to the API** (`client/src/api/http.js`): it adds the CSRF header, turns every failure into a safe message (a gateway error page is never shown raw), and renews an expired login once and retries once. Requests that fail together share a single renewal, because the server rotates refresh tokens and treats a reused one as theft. A wrong password is never "renewed" or retried.
- **"Server down" is not "logged out".** On start the app asks who you are. Only a 401 means logged out; an outage shows "Can't reach PrepBoard" with a retry button, so a flaky connection never dumps anyone to the login page.
- **The server stays the authority.** The screens repeat the rules (college email, password strength, 6-digit code) only to save a round trip and explain problems early. The server's field errors are placed on the matching field, and its messages are shown as they are.
- **The same answer for the same question.** Forgot-password and signup behave identically whether or not an account exists, exactly as the server does.
- **Every form blocks a double submit,** including two submits in the same instant (Enter plus click), and keeps what you typed after a failure.
- **Redirects stay inside the app.** After login the app returns you to the page you wanted, but only to a path on this site, never to a full address.
- **Accessible by default:** every input has a label, errors are linked with `aria-describedby` and announced, focus outlines are visible, and light and dark themes follow the system setting.
- **Not built yet, on purpose:** the feed, posts and everything after login (Steps 11-13), and the production rewrite to the API (Step 14).

## Design decisions (Step 11)

- **The address bar is the filter state.** Search, company, outcome, difficulty, drive, round type, year, topic, sort and page live in the URL (`/?company=TCS&outcome=selected`). A filtered feed can be bookmarked, shared and used with the Back button; topic chips on a post link straight to it.
- **Stale answers are ignored.** If you change a filter while a request is in flight, the older response can never overwrite the newer one; the old list is dimmed while the new one loads.
- **The write form checks early, the server decides.** Local checks mirror the server's rules to save a round trip. Server field errors (including nested ones such as `rounds.0.questions.1.text`) are placed on the matching field, the first problem gets keyboard focus, and nothing typed is lost.
- **Blank rows are dropped, not rejected.** Empty optional fields and blank question rows are left out of the request. A round needs a description or at least one question.
- **Editing sends round ids.** Each round keeps its identity so existing Q&A threads stay attached when the text changes. Clearing the package on edit sends `null`, so an author can remove a figure.
- **Anonymous means anonymous to readers.** Moderators can still see the author; the form says so before you publish.
- **Only the author edits or deletes.** Someone else's post, or a removed one, sends you to the read-only page. Staff see a moderator view and can remove a post.
- **Unsaved work is protected** with a browser warning when closing the tab with a changed form.
- **Not built yet, on purpose:** Q&A threads, helpful and bookmarks, notifications, company hubs (Step 12), moderator screens (Step 13).

## Design decisions (Step 12a)

- **Questions live under the post.** Anyone can ask about the whole post or about one round; replies go one level deep (the server enforces this and the screen hides "Reply" on replies). The "Show" menu filters by round, and "Show more" adds pages without repeating a comment.
- **"Verified author reply" comes only from the server.** The badge appears when the server saw that the writer is the post's real author. It never shows who that is, so an author replying under their own anonymous post stays anonymous.
- **Anonymous comments** are an opt-in tick box per comment. Moderators still see who wrote it.
- **Edit window:** a comment can be edited for 15 minutes. The page does not guess; if the server refuses, its reason is shown and the editor stays open.
- **Helpful and save show the server's answer,** not a guess: the count comes back from the server, and a refusal (for example, voting on your own post) leaves the old state in place with the reason.
- **Saving defaults to Unsorted.** If the folder list fails to load, saving still works. A post can sit in several folders; each place has its own Remove.
- **The library keeps the folder in the address** (`/library?folder=...`), so Back works. Deleting a folder never deletes posts; they move to Unsorted. A saved post that was later removed is explained instead of vanishing.
- **Reporting** asks for a reason; "Something else" needs a few words. You cannot report your own post or comment, and the server's duplicate-report message is shown as it is.
- **Not built yet, on purpose:** the notifications bell and company hubs (Step 12b), moderator screens (Step 13).

## Design decisions (Step 12b)

- **The bell is a courtesy.** It checks the unread count about once a minute, only while the tab is visible, immediately when you return to the tab, and right after you read or delete something on the notifications page. A failed check keeps the old number; it never shows an error or blocks the page.
- **Opening a notification marks it read, quietly.** If marking fails, the link still works.
- **Notifications contain no people.** The server sends only a message and the post, so nothing here can reveal who replied to an anonymous post.
- **Company pages count merged names together** (for example "TCS" and "Tata Consultancy Services"). Percentages and averages are shown only when there is data behind them; a zero row is left out instead of printing "0".
- **The question bank has two views:** every question, or the ones two or more different students were asked ("Asked most often"). Filters live in the address, and switching view keeps them (except the text search, which only the full list supports). Questions never show who wrote the post.
- **One list never draws with the other's layout.** While switching views, rows from the old view are not rendered (a real crash found by the tests).
- **Not built yet, on purpose:** moderator and admin screens (Step 13) and deployment (Step 14).

## Design decisions (Step 13)

- **The server is the real gate.** The staff pages only appear for moderators and admins, and a student who types the address sees "You don't have access", with no admin request made. Even if someone got past the screen, every admin endpoint checks the role again.
- **Reports are decided per item, not per report.** Removing or dismissing closes every open report on the same post or comment, and the confirmation says how many were closed. Both actions ask first and take an optional note that is kept in the record.
- **Staff can see who wrote an anonymous post,** and the screen says plainly that readers cannot. This is the one place that information is shown.
- **Restore is only offered when the server allows it.** Content the writer deleted themselves is explained, not restorable. The writer is notified of a restore.
- **People (admins only):** make moderator or student, suspend with an optional reason, and unsuspend. Admin accounts show no buttons: they are granted only in the server settings (`ADMIN_EMAILS`), never through the screen.
- **A refusal from the server is shown on the item it concerns** (for example "already resolved" when two moderators act together), and the card stays so nothing is lost.
- **Not built yet, on purpose:** deployment (Step 14).

## Design decisions (Step 14)

- **One address for the browser.** Vercel forwards `/api/*` to Render, so login cookies are first-party and now `SameSite=Lax` (they were `None`, which was only needed if the website and server had different addresses). Safer: other sites can never make the browser attach them.
- **The proxy count is configured and checked, not guessed.** Rate limits count per client address; with two proxies (Vercel, Render) trusting the wrong number would make every student look like one address. `TRUST_PROXY_HOPS` sets it and the temporary `/api/ip-check` (off by default) confirms it. See `DEPLOY.md`, Part F.
- **No secrets in the repository.** `render.yaml` lists names only; Render generates the two token secrets itself, and the rest are typed into its dashboard. A test fails if a connection string or password appears in the file.
- **Free-tier honesty.** The free Render server sleeps after 15 minutes idle (about a minute to wake); a free uptime pinger avoids that. Atlas allows `0.0.0.0/0` because the free host has no fixed address; the protection is the generated password and TLS.
- **Email through plain SMTP** (a dedicated Gmail with an App Password). Changing provider later is only a settings change.

## Troubleshooting

- **`npm test` crashes with "JavaScript heap out of memory"** before any test runs: the machine ran out of free memory while starting many test processes at once. The client now starts at most two (`maxWorkers` in `client/vite.config.js`). Close heavy programs (browser tabs, other dev servers) and run it again; `npx vitest run --maxWorkers=1` is the most gentle.
- **`npm install` in `server` prints vulnerabilities:** they come from `mongodb-memory-server`, the local test database, which is not part of the deployed server. Check what ships with `npm audit --omit=dev` (it should say 0).

## Conventions

- Plain JavaScript, ES modules.
- Config is validated at boot; the server refuses to start on a bad config or an unreachable DB.
- Responses never reveal whether an email has an account (register, resend, forgot-password always answer the same way).
- No secrets in the repo. `.env` is gitignored; `.env.example` documents every variable.
