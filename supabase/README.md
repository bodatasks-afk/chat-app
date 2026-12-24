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

- `supabase/db.js` — the core data layer for the six tables that carry the chat:
  `users`/`profiles`, `chats`/`conversations`, `chat_members`/`conversation_members`,
  `messages`, `reactions`/`message_reactions`, `notifications`.
  It keeps the shape `server.js` expects (`chat_id`, `file_url`, integer
  `created_at`, `type` for the message kind) so the templates and the client do
  not change. The service key is read from the environment on the server only.
- Migrations already applied to the project (additive, nothing altered):
  `web_sessions`, `web_push_subs`, `chat_folders`, `polls`, `web_uploads`, plus
  `send_at` and `web_scheduled` on `message_reminders`.

## The 243 query sites in `server.js`

`supabase/db.js` covers the chat core. What each remaining group needs:

| Area | Sites | Status |
| --- | --- | --- |
| users / auth lookup | ~31 | covered by `userById`, `userByUsername`, `emailForLogin`, `signInWithPassword`; the session cookie moves to `web_sessions` |
| chats, members | ~34 | covered by `chatById`, `chatMembers`, `isMember`, `memberIds`, `chatsFor` |
| messages | ~56 | covered by `messagesPage`, `lastMessage`, `sendMessage`, `markRead`; receipts become the member watermarks the app already uses |
| reactions | 4 | covered |
| notifications | 2 | covered |
| uploads | 6 | `web_uploads` table exists; the write path moves to Cloudinary like the app's |
| stories, story_views | 8 | map to `stories`, `story_views`; not written yet |
| blocks, reports | 10 | map to `blocks`, `reports`; not written yet |
| folders | 4 | `chat_folders` exists; not written yet |
| scheduled | 3 | `message_reminders.send_at` exists; not written yet |
| push_subs, push_devices | 5 | `web_push_subs` and `user_devices` exist; not written yet |
| polls, poll_votes | 6 | `polls` exists; not written yet |
| games | 1 | maps to `games`; the old state format is history only |
| settings | 2 | maps to `app_settings` with the site's keys added |
| admin_log | 1 | maps to `admin_audit_log` |
| app_blobs | 2 | dropped by design; the SQLite file stays as rollback |

## What has to happen before this branch is merged

1. **The gap read.** Rows written on the site after 00:55 live only in the live
   `app.db`. They have to be read (site backup endpoint or the chat app's blob)
   and inserted with `sync_from_sqlite.py` before the site stops writing to SQLite.
2. **The service key** for the site's environment, approved by the owner.
3. **The two-way proof**: a message sent on the site visible in Supabase and in the
   app, and a message sent in the app visible on the site.
4. Only then a push to the deploy branch, which restarts the live site.

## Not carried

- The site's own `sessions` rows (they expire; everyone signs in again through
  Supabase Auth with the same username and password).
- `app_blobs`, the SQLite-in-Postgres persistence.
- The old game state format: playable games do not survive, the history does.
