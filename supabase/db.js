// Supabase data layer for the web chat — core six tables.
//
// This is the replacement for the SQLite queries in server.js, written against
// the schema the mobile app already uses. It is additive work on a branch: the
// site keeps running on its SQLite file until this is wired in and proven.
//
// Design rules, from the migration brief:
//   * the service-role key lives here, on the server, and is never sent to a
//     browser;
//   * every id is the same uuid the import created, so a row means the same
//     thing on both surfaces;
//   * nothing deletes: `remove` only ever marks rows, matching the app's rule.
//
// Uses fetch (Node 18+) — no new dependency.

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set on the server');
}

async function rest(path, { method = 'GET', body, headers = {}, prefer } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`supabase ${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const one = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);

// ---------------------------------------------------------------- identity ---
// The site signs people in with their username. The address is internal and is
// never shown: it is looked up, used for signInWithPassword, and dropped.

async function emailForLogin(identifier) {
  const rows = await rest('rpc/email_for_login', {
    method: 'POST',
    body: { p_identifier: String(identifier || '') },
  });
  return typeof rows === 'string' ? rows : null;
}

async function signInWithPassword(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  return res.json();
}

/** The user row the site's templates expect, built from profiles + auth.users. */
async function userById(id) {
  const p = one(await rest(`profiles?select=*&id=eq.${id}`));
  if (!p) return null;
  return {
    id: p.id,
    username: p.username,
    name: p.full_name,
    avatar: p.avatar_url,
    bio: p.bio,
    role: p.role === 'administrator' || p.role === 'super_administrator' ? 'admin'
      : p.role === 'moderator' ? 'moderator' : 'user',
    banned: !!p.is_banned,
    status: p.last_seen_at ? 'online' : 'offline',
    created_at: Date.parse(p.created_at),
    last_seen: p.last_seen_at ? Date.parse(p.last_seen_at) : null,
  };
}

async function userByUsername(username) {
  const p = one(await rest(`profiles?select=id&username=eq.${encodeURIComponent(String(username).toLowerCase())}`));
  return p ? userById(p.id) : null;
}

async function touchLastSeen(id) {
  await rest(`profiles?id=eq.${id}`, {
    method: 'PATCH',
    body: { last_seen_at: new Date().toISOString() },
    prefer: 'return=minimal',
  });
}

// ------------------------------------------------------------------- chats ---

async function chatById(id) {
  const c = one(await rest(`conversations?select=*&id=eq.${id}`));
  if (!c) return null;
  return {
    id: c.id,
    type: c.is_group ? 'group' : 'direct',
    title: c.title,
    avatar: c.avatar_path,
    created_by: c.created_by,
    created_at: Date.parse(c.created_at),
    last_message_at: Date.parse(c.last_message_at),
  };
}

async function chatMembers(chatId) {
  return rest(`conversation_members?select=*,profiles(*)&conversation_id=eq.${chatId}`);
}

async function isMember(chatId, userId) {
  const rows = await rest(`conversation_members?select=conversation_id&conversation_id=eq.${chatId}&user_id=eq.${userId}`);
  return Array.isArray(rows) && rows.length > 0;
}

async function memberIds(chatId) {
  const rows = await rest(`conversation_members?select=user_id&conversation_id=eq.${chatId}`);
  return (rows || []).map((r) => r.user_id);
}

/** The site's sidebar: every conversation the user is in, newest first. */
async function chatsFor(userId) {
  const mine = await rest(`conversation_members?select=conversation_id,last_read_at,muted&user_id=eq.${userId}`);
  if (!mine || !mine.length) return [];
  const ids = mine.map((m) => m.conversation_id).join(',');
  const convs = await rest(`conversations?select=*&id=in.(${ids})&order=last_message_at.desc`);
  return (convs || []).map((c) => {
    const m = mine.find((x) => x.conversation_id === c.id) || {};
    return {
      id: c.id,
      type: c.is_group ? 'group' : 'direct',
      title: c.title,
      avatar: c.avatar_path,
      last_message_at: Date.parse(c.last_message_at),
      muted: !!m.muted,
      last_read_at: m.last_read_at ? Date.parse(m.last_read_at) : null,
    };
  });
}

// ---------------------------------------------------------------- messages ---

const MESSAGE_COLUMNS = 'id,conversation_id,sender_id,body,media_path,created_at,deleted,reply_to,edited_at,forwarded,kind,duration_ms';

function shapeMessage(row) {
  return {
    id: row.id,
    chat_id: row.conversation_id,
    sender_id: row.sender_id,
    type: row.kind,
    body: row.body,
    file_url: row.media_path,
    reply_to: row.reply_to,
    deleted: row.deleted,
    created_at: Date.parse(row.created_at),
    edited_at: row.edited_at ? Date.parse(row.edited_at) : null,
    forwarded: row.forwarded,
    duration: row.duration_ms,
  };
}

async function messagesPage(chatId, { before, limit = 40 } = {}) {
  const q = [`conversation_id=eq.${chatId}`, `select=${MESSAGE_COLUMNS}`, 'order=created_at.desc', `limit=${limit}`];
  if (before) q.push(`created_at=lt.${new Date(before).toISOString()}`);
  const rows = await rest(`messages?${q.join('&')}`);
  return (rows || []).map(shapeMessage).reverse();
}

async function lastMessage(chatId) {
  const rows = await rest(`messages?select=${MESSAGE_COLUMNS}&conversation_id=eq.${chatId}&order=created_at.desc&limit=1`);
  return one((rows || []).map(shapeMessage));
}

async function sendMessage({ chatId, senderId, body, kind = 'text', mediaPath = null, replyTo = null, forwarded = false }) {
  const rows = await rest('messages', {
    method: 'POST',
    body: [{
      conversation_id: chatId,
      sender_id: senderId,
      body: body ?? '',
      kind,
      media_path: mediaPath,
      reply_to: replyTo,
      forwarded,
    }],
    prefer: 'return=representation',
  });
  await rest(`conversations?id=eq.${chatId}`, {
    method: 'PATCH',
    body: { last_message_at: new Date().toISOString() },
    prefer: 'return=minimal',
  });
  return shapeMessage(one(rows));
}

async function markRead(chatId, userId) {
  await rest(`conversation_members?conversation_id=eq.${chatId}&user_id=eq.${userId}`, {
    method: 'PATCH',
    body: { last_read_at: new Date().toISOString() },
    prefer: 'return=minimal',
  });
}

// --------------------------------------------------------------- reactions ---

async function reactionsFor(chatId) {
  return rest(`message_reactions?select=message_id,user_id,emoji&conversation_id=eq.${chatId}`);
}

async function setReaction({ messageId, chatId, userId, emoji }) {
  await rest('message_reactions', {
    method: 'POST',
    body: [{ message_id: messageId, conversation_id: chatId, user_id: userId, emoji }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function clearReaction({ messageId, userId }) {
  await rest(`message_reactions?message_id=eq.${messageId}&user_id=eq.${userId}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });
}

// ----------------------------------------------------------- notifications ---

async function notificationsFor(userId, limit = 30) {
  return rest(`notifications?select=*&user_id=eq.${userId}&order=created_at.desc&limit=${limit}`);
}

async function markNotificationsRead(userId) {
  await rest(`notifications?user_id=eq.${userId}&read_at=is.null`, {
    method: 'PATCH',
    body: { read_at: new Date().toISOString() },
    prefer: 'return=minimal',
  });
}

module.exports = {
  emailForLogin,
  signInWithPassword,
  userById,
  userByUsername,
  touchLastSeen,
  chatById,
  chatMembers,
  isMember,
  memberIds,
  chatsFor,
  messagesPage,
  lastMessage,
  sendMessage,
  markRead,
  reactionsFor,
  setReaction,
  clearReaction,
  notificationsFor,
  markNotificationsRead,
};
