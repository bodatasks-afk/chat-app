# Moving the web chat onto the app's Supabase database

Branch `migration/supabase-core`. Nothing here is wired into `server.js` yet, so
this branch changes no behaviour and can be merged or dropped safely.

## Why

The site keeps its whole store in a SQLite file (`app.db`) that it restores from a
Postgres blob on boot. The app reads and writes Supabase. They are two separate
stores: anything sent on the site after the 00:55 import is not in the app, and
anything sent in the app never appears on the site.

The mobile app cannot read a SQLite file on a server, so the direction is one way:
the site moves onto Supabase.

## What is ready

- `supabase/db.js` — the whole data layer, not just the chat core. Every table the
  site touches has a replacement, and every function returns the shape `server.js`
  and its templates already expect (`chat_id`, `file_url`, integer `created_at`,
  `type` for the message kind), so the UI does not change. The service key is read
  from the environment on the server only and never reaches a browser.
- Migrations applied to the project, all additive: the new tables `web_sessions`,
  `web_devices`, `web_push_subs`, `chat_folders`, `polls`, `web_poll_votes`,
  `web_uploads`, and new columns on existing tables (listed below). No table was
  dropped, no column removed, no type changed, and every new column has a default.

## Coverage

`server.js` makes 241 database calls touching 248 table references. All 248 have a
replacement; the only two not carried are `sqlite_master` reads, which are the
site's own `CREATE TABLE` bootstrap — Supabase migrations do that job now.

| Table (site) | Calls | Now | Status |
| --- | --- | --- | --- |
| `messages` | 64 | `messages` | covered |
| `users` | 39 | `profiles` + auth | covered |
| `chat_members` | 34 | `conversation_members` | covered |
| `chats` | 31 | `conversations` | covered |
| `sessions` | 9 | `web_sessions` | covered |
| `uploads` | 7 | `web_uploads` | covered |
| `blocks` | 6 | `blocks` | covered |
| `reports` | 6 | `reports` | covered |
| `stories` | 6 | `stories` | covered |
| `scheduled` | 5 | `message_reminders` | covered |
| `folders` | 5 | `chat_folders` | covered |
| `reactions` | 4 | `message_reactions` | covered |
| `poll_votes` | 4 | `web_poll_votes` | covered |
| `notifications` | 4 | `notifications` | covered |
| `settings` | 3 | `app_settings` | covered |
| `polls` | 3 | `polls` | covered |
| `push_devices` | 3 | `user_devices` | covered |
| `push_subs` | 3 | `web_push_subs` | covered |
| `games` | 3 | `games` | covered |
| `story_views` | 3 | `story_views` | covered |
| `devices` | 2 | `web_devices` | covered |
| `admin_log` | 2 | `admin_audit_log` | covered |
| `sqlite_master` | 2 | — | not carried (schema bootstrap) |

### Notes per group

- **uploads** — `web_uploads` records who owns a file and which chat it was posted
  in. The bytes stay on Cloudinary, the same cloud and preset the app already uses.
  A file whose upload failed is marked `forgotten`, not deleted.
- **stories / story_views** — `stories` has no media-type column, so the type is
  read from the file extension. A story whose URL has no extension shows as an
  image. Expired and hidden stories stay as rows.
- **blocks** — a block row exists only while the block is in force, so unblocking
  removes it, exactly as the site does and as the app expects.
- **reports** — a report on a message records the author as the target and keeps
  the message id in a new column, so the admin panel can still show what was
  reported.
- **folders** — `chat_folders` gained `emoji` and `deleted_at`; removing a folder
  marks it.
- **scheduled** — `message_reminders` gained `web_sent`; `remind_at` mirrors
  `send_at` because the table requires it.
- **push** — device tokens go to `user_devices`, browser subscriptions to
  `web_push_subs` with the same endpoint/p256dh/auth. The VAPID keys move into
  `app_settings` unchanged.
- **polls** — chat polls keep their options on the poll row and their votes in
  `web_poll_votes`, because the app's `poll_options`/`poll_votes` are tied to feed
  posts. Tapping the same option again takes the vote back, as the site does.
- **games** — the same two kinds the app plays, with the site's state object kept
  whole, so a game started on one surface is readable on the other.
- **settings** — the site's flat string values go into `app_settings` as JSON
  strings and come back as the same strings.
- **admin log** — target and detail go into `target_id` and `details`.

## One deliberate difference: admin "delete user"

This is a change from the old behaviour, decided before go-live, not an
oversight.

What the site does today: the admin delete-user button hard-deletes the person's
messages and their chat memberships.

What this layer does instead: it marks the profile deleted and suspended, clears
the person's own rows (votes, reactions, sessions, devices, push subscriptions,
blocks, folders, stories, scheduled sends), and leaves their messages and
memberships alone.

Why: the owner's standing instruction is that nothing is deleted without his
explicit permission, and the other people in those chats must not lose their
history because one account was removed. Messages stay readable, the profile
shows as deleted, and the account cannot sign in again.

## What has to happen before this branch is merged

1. **The gap read.** Rows written on the site after 00:55 live only in the live
   `app.db`. They have to be read (site backup endpoint or the chat app's blob)
   and inserted with `sync_from_sqlite.py` before the site stops writing to SQLite.
2. **The service key** for the site's environment, approved by the owner.
3. **The two-way proof**: a message sent on the site visible in Supabase and in the
   app, and a message sent in the app visible on the site.
4. Only then a push to the deploy branch, which restarts the live site.

## Verification so far

- `node --check supabase/db.js` passes.
- Every write path in the layer was run against the live schema inside a
  transaction that was rolled back: inserts, conflict targets, foreign keys and
  check constraints all accepted, and no row was left behind.
- Not yet verified: the PostgREST round trip itself, which needs the service key.

## Go-live note: what changes for the site

Short, plain list for the owner when this goes live. Nothing here is a surprise
found later.

1. **Everyone signs in once more.** The site's own session cookies are not carried
   over. Same username and password as before, through Supabase Auth.
2. **Admin "delete user" no longer deletes messages.** The account is marked
   deleted and suspended and its own rows are cleared; its messages and chat
   memberships stay so other people keep their history. This is a deliberate
   change from the old behaviour, per the owner's rule that nothing is deleted
   without his explicit permission.
3. **The site and the app become one store.** A message sent on the site appears
   in the app, and a message sent in the app appears on the site.
4. **A story whose file URL has no extension shows as an image**, because the
   stories table has no media-type column and the type is read from the URL.
5. **Chat polls keep their options on the poll row.** The app's own poll tables are
   for feed posts, so chat polls are readable but the app has no poll screen yet.
6. **Old game states are history only.** A game in progress when the move happens
   cannot be resumed; finished games keep their record.
