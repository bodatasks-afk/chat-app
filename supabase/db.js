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
    hide_last_seen: !!p.hide_last_seen,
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
    type: c.web_is_public ? 'channel' : (c.is_group ? 'group' : 'direct'),
    is_public: !!c.web_is_public,
    handle: c.web_handle,
    about: c.web_about || '',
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
  // Public channels are channels now (the app's model, shown in the channels
  // sheet); their old conversation rows stay in the database but no longer
  // belong in the chat list, or every channel would appear twice.
  return (convs || []).filter((c) => !c.web_is_public).map((c) => {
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

const MESSAGE_COLUMNS = 'id,conversation_id,sender_id,body,media_path,created_at,deleted,reply_to,edited_at,forwarded,kind,duration_ms,read_at,delivered_at,delivered_to';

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
    // The app's own receipt fields: a map of member id -> time for read and
    // delivered, plus the plain delivered_to list.
    read_at: row.read_at || {},
    delivered_at: row.delivered_at || {},
    delivered_to: row.delivered_to || [],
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

async function sendMessage({ chatId, senderId, body, kind = 'text', mediaPath = null, replyTo = null, forwarded = false, fileName = null, fileSize = null, mime = null, clientId = null }) {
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
      web_file_name: fileName,
      web_file_size: fileSize,
      web_mime: mime,
      web_client_id: clientId,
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

/* Reading a chat on the site must also mark the messages themselves, because the
 * app draws its ticks from messages.read_at (not from last_read_at). This calls
 * the same logic the app uses (mark_read), with the user passed explicitly
 * because this server talks to the database with the service role. */
async function markMessagesRead(chatId, userId) {
  await rest('rpc/site_mark_read', {
    method: 'POST',
    body: { p_cid: chatId, p_uid: userId },
  });
}

/* Delivery is the same fact as reading, one step earlier: the message reached
 * this person's device. The app writes it from the push handler with no UI
 * open; the site writes it from its own socket and from the service worker's
 * push, through these two functions. */
async function markMessagesDelivered(chatId, userId) {
  await rest('rpc/site_mark_delivered', {
    method: 'POST',
    body: { p_cid: chatId, p_uid: userId },
  });
}

async function ackMessageDelivered(messageId, userId) {
  await rest('rpc/site_ack_delivered', {
    method: 'POST',
    body: { p_message: messageId, p_uid: userId },
  });
}

// ---------------------------------------------------------------- reminders ---
// The app's reminder row: the user, the message, the chat, a preview, and when.
async function reminderCreate({ userId, messageId, chatId, preview, remindAt }) {
  const rows = await rest('message_reminders', {
    method: 'POST',
    body: {
      user_id: userId,
      message_id: messageId,
      conversation_id: chatId,
      preview: preview || null,
      remind_at: remindAt,
    },
    prefer: 'return=representation',
  });
  return one(rows);
}

// ----------------------------------------------------------------- channels ---
// The app owns the channel model: channels + channel_posts + channel_admins +
// channel_subscribers. The site reads and writes those same tables so a channel
// made on one surface exists on the other.

async function channelsList(limit = 60) {
  return rest(`channels?select=id,owner_id,name,description,username,created_at,is_hidden&is_hidden=is.false&order=created_at.desc&limit=${limit}`);
}

async function channelById(id) {
  return one(await rest(`channels?select=*&id=eq.${id}`));
}

async function channelByUsername(username) {
  return one(await rest(`channels?select=*&username=eq.${encodeURIComponent(username)}`));
}

async function channelSubscribers(channelId) {
  return rest(`channel_subscribers?select=user_id&channel_id=eq.${channelId}`);
}

async function channelAdmins(channelId) {
  return rest(`channel_admins?select=user_id&channel_id=eq.${channelId}`);
}

async function channelSubscribe(channelId, userId) {
  await rest('channel_subscribers?on_conflict=channel_id,user_id', {
    method: 'POST', body: [{ channel_id: channelId, user_id: userId }], prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function channelMakeAdmin(channelId, userId) {
  await rest('channel_admins?on_conflict=channel_id,user_id', {
    method: 'POST', body: [{ channel_id: channelId, user_id: userId }], prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function channelCreate({ ownerId, name, description, username }) {
  const rows = await rest('channels', {
    method: 'POST',
    body: { owner_id: ownerId, name, description: description || '', username: username || null },
    prefer: 'return=representation',
  });
  return one(rows);
}

async function channelPosts(channelId, limit = 100) {
  return rest(`channel_posts?select=*&channel_id=eq.${channelId}&order=created_at.desc&limit=${limit}`);
}

async function channelAddPost(channelId, body) {
  const rows = await rest('channel_posts', {
    method: 'POST', body: { channel_id: channelId, body }, prefer: 'return=representation',
  });
  return one(rows);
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
  // The shared notifications table marks read with a boolean `read`, not a
  // timestamp; patching a read_at column made this route fail outright.
  await rest(`notifications?user_id=eq.${userId}&read=is.false`, {
    method: 'PATCH',
    body: { read: true },
    prefer: 'return=minimal',
  });
}

// ---------------------------------------------------------------- uploads ---
// One row per stored file, keyed by the file name the site already uses in URLs.
// The bytes stay on Cloudinary; this table only records who owns what.

function shapeUpload(r) {
  if (!r) return null;
  return {
    name: r.name,
    owner_id: r.user_id,
    chat_id: r.chat_id,
    public_id: r.public_id,
    resource_type: r.resource_type,
    url: r.url,
    created_at: Date.parse(r.created_at),
  };
}

async function uploadAdd({ name, ownerId = null, chatId = null, publicId = null, resourceType = null, mime = null, size = null, url = null }) {
  await rest('web_uploads?on_conflict=id', {
    method: 'POST',
    body: [{
      id: name, name, user_id: ownerId, chat_id: chatId, public_id: publicId,
      resource_type: resourceType, mime, size_bytes: size, url, forgotten: false,
    }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function uploadByName(name) {
  return shapeUpload(one(await rest(`web_uploads?select=*&name=eq.${encodeURIComponent(name)}&forgotten=is.false&limit=1`)));
}

/** The site's COALESCE(owner_id, ?): keep the first owner, attach the chat. */
async function uploadClaim(name, { chatId, ownerId }) {
  const row = one(await rest(`web_uploads?select=user_id&name=eq.${encodeURIComponent(name)}&limit=1`));
  const patch = { chat_id: chatId };
  if (row && !row.user_id && ownerId) patch.user_id = ownerId;
  await rest(`web_uploads?name=eq.${encodeURIComponent(name)}`, {
    method: 'PATCH', body: patch, prefer: 'return=minimal',
  });
}

/** A failed upload is marked, never deleted. */
async function uploadForget(name) {
  await rest(`web_uploads?name=eq.${encodeURIComponent(name)}`, {
    method: 'PATCH', body: { forgotten: true }, prefer: 'return=minimal',
  });
}

async function uploadNames() {
  const rows = await rest('web_uploads?select=name&forgotten=is.false&order=created_at.desc');
  return (rows || []).map((r) => r.name);
}

// ----------------------------------------------------------------- blocks ---

async function isBlocked(blockerId, blockedId) {
  const rows = await rest(`blocks?select=blocker_id&blocker_id=eq.${blockerId}&blocked_id=eq.${blockedId}&limit=1`);
  return Array.isArray(rows) && rows.length > 0;
}

async function blockedIds(userId) {
  const rows = await rest(`blocks?select=blocked_id&blocker_id=eq.${userId}`);
  return (rows || []).map((r) => r.blocked_id);
}

async function blockedUsers(userId) {
  const rows = await rest(`blocks?select=blocked_id,created_at,blocked:profiles!blocks_blocked_id_fkey(*)&blocker_id=eq.${userId}`);
  return (rows || []).map((r) => {
    const p = r.blocked || {};
    return {
      id: p.id, username: p.username, name: p.full_name, avatar: p.avatar_url,
      bio: p.bio, role: p.role, banned: !!p.is_banned,
      created_at: Date.parse(p.created_at),
      last_seen: p.last_seen_at ? Date.parse(p.last_seen_at) : null,
      blocked_at: Date.parse(r.created_at),
    };
  });
}

async function blockUser(blockerId, blockedId) {
  await rest('blocks?on_conflict=blocker_id,blocked_id', {
    method: 'POST',
    body: [{ blocker_id: blockerId, blocked_id: blockedId }],
    prefer: 'resolution=ignore-duplicates,return=minimal',
  });
}

/** Unblocking is the user's own action, so the row goes: a block only exists
 *  while it is in force, and a flag would keep the app filtering the person. */
async function unblockUser(blockerId, blockedId) {
  await rest(`blocks?blocker_id=eq.${blockerId}&blocked_id=eq.${blockedId}`, {
    method: 'DELETE', prefer: 'return=minimal',
  });
}

// ---------------------------------------------------------------- stories ---

const VIDEO_RE = /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i;

function shapeStory(r) {
  const p = r.author || {};
  return {
    id: r.id,
    user_id: r.author_id,
    media_url: r.media_path,
    media_type: VIDEO_RE.test(r.media_path || '') ? 'video' : 'image',
    caption: r.text_body || '',
    created_at: Date.parse(r.created_at),
    expires_at: Date.parse(r.expires_at),
    name: p.full_name ?? null,
    avatar: p.avatar_url ?? null,
  };
}

async function storyCreate({ userId, mediaUrl, caption = '', expiresAt }) {
  const rows = await rest('stories', {
    method: 'POST',
    body: [{
      author_id: userId,
      media_path: mediaUrl,
      text_body: String(caption || '').slice(0, 500),
      expires_at: new Date(expiresAt).toISOString(),
    }],
    prefer: 'return=representation',
  });
  return shapeStory(one(rows));
}

/** The site's feed: live stories from people the viewer has not blocked, with a
 *  seen flag. */
async function storiesActive(viewerId) {
  const rows = await rest(`stories?select=*,author:profiles!stories_author_id_fkey(full_name,avatar_url)&is_hidden=is.false&expires_at=gt.${new Date().toISOString()}&order=created_at.desc`);
  const blocked = new Set(await blockedIds(viewerId));
  const list = (rows || []).filter((r) => !blocked.has(r.author_id)).map(shapeStory);
  if (!list.length) return list;
  const seen = await rest(`story_views?select=story_id&viewer_id=eq.${viewerId}&story_id=in.(${list.map((s) => s.id).join(',')})`);
  const set = new Set((seen || []).map((r) => r.story_id));
  return list.map((s) => ({ ...s, seen: set.has(s.id) }));
}

async function storyById(id) {
  const r = one(await rest(`stories?select=*,author:profiles!stories_author_id_fkey(full_name,avatar_url)&id=eq.${id}`));
  return r ? shapeStory(r) : null;
}

async function storyView(storyId, userId) {
  await rest('story_views?on_conflict=story_id,viewer_id', {
    method: 'POST',
    body: [{ story_id: storyId, viewer_id: userId }],
    prefer: 'resolution=ignore-duplicates,return=minimal',
  });
}

async function storyViewers(storyId) {
  const rows = await rest(`story_views?select=viewer_id,viewed_at,viewer:profiles!story_views_viewer_id_fkey(full_name)&story_id=eq.${storyId}`);
  return (rows || []).map((r) => ({ user_id: r.viewer_id, name: r.viewer?.full_name ?? null, created_at: Date.parse(r.viewed_at) }));
}

/** A story is hidden, never deleted: the row is the record that it existed. */
async function storyHide(id) {
  await rest(`stories?id=eq.${id}`, {
    method: 'PATCH', body: { is_hidden: true }, prefer: 'return=minimal',
  });
}

// ---------------------------------------------------------------- reports ---

function shapeReport(r) {
  return {
    id: r.id,
    reporter_id: r.reporter_id,
    reporter_name: r.reporter?.full_name ?? null,
    message_id: r.message_id ?? null,
    target_user_id: r.user_id ?? null,
    reason: r.reason,
    status: r.status,
    created_at: Date.parse(r.created_at),
    resolved_at: r.resolved_at ? Date.parse(r.resolved_at) : null,
  };
}

const REPORT_JOIN = '*,reporter:profiles!reports_reporter_id_fkey(full_name,username)';

/** A report on a message is a report on its author; the message id is kept so
 *  the admin panel can still show what was reported. */
async function reportCreate({ reporterId, messageId = null, targetUserId = null, reason }) {
  let target = targetUserId;
  if (messageId && !target) {
    const m = one(await rest(`messages?select=sender_id&id=eq.${messageId}`));
    target = m ? m.sender_id : null;
  }
  if (!target && !messageId) throw new Error('report needs a message or a user');
  const body = {
    reporter_id: reporterId,
    reason: String(reason || '').slice(0, 500),
    status: 'open',
  };
  if (target) body.user_id = target;
  if (messageId) body.message_id = messageId;
  const rows = await rest('reports', { method: 'POST', body: [body], prefer: 'return=representation' });
  return shapeReport(one(rows));
}

async function reportsList(limit = 100) {
  const rows = await rest(`reports?select=${REPORT_JOIN}&order=created_at.desc&limit=${limit}`);
  return (rows || []).map(shapeReport);
}

async function reportById(id) {
  const r = one(await rest(`reports?select=${REPORT_JOIN}&id=eq.${id}`));
  return r ? shapeReport(r) : null;
}

async function reportResolve(id, { status = 'resolved', by = null, note = null } = {}) {
  await rest(`reports?id=eq.${id}`, {
    method: 'PATCH',
    body: {
      status: status === 'open' ? 'open' : status === 'dismissed' ? 'dismissed' : 'resolved',
      resolved_by: by,
      resolved_at: new Date().toISOString(),
      resolution_note: note,
    },
    prefer: 'return=minimal',
  });
}

async function reportsOpenCount() {
  const rows = await rest('reports?select=id&status=eq.open');
  return (rows || []).length;
}

// ---------------------------------------------------------------- folders ---

function shapeFolder(r) {
  return {
    id: r.id,
    user_id: r.user_id,
    name: r.name,
    emoji: r.emoji || '',
    chat_ids: JSON.stringify(r.chat_ids || []),
    position: r.position,
    created_at: Date.parse(r.created_at),
  };
}

async function foldersFor(userId) {
  const rows = await rest(`chat_folders?select=*&user_id=eq.${userId}&deleted_at=is.null&order=position.asc`);
  return (rows || []).map(shapeFolder);
}

async function folderCreate({ userId, name, emoji = '', chatIds = [] }) {
  const rows = await rest('chat_folders', {
    method: 'POST',
    body: [{ user_id: userId, name, emoji, chat_ids: chatIds }],
    prefer: 'return=representation',
  });
  return shapeFolder(one(rows));
}

async function folderUpdate(id, userId, { name, emoji, chatIds }) {
  const body = {};
  if (name !== undefined) body.name = name;
  if (emoji !== undefined) body.emoji = emoji;
  if (chatIds !== undefined) body.chat_ids = chatIds;
  const rows = await rest(`chat_folders?id=eq.${id}&user_id=eq.${userId}`, {
    method: 'PATCH', body, prefer: 'return=representation',
  });
  const r = one(rows);
  return r ? shapeFolder(r) : null;
}

/** A folder is the user's own list; removing it marks it, so nothing is lost. */
async function folderDelete(id, userId) {
  await rest(`chat_folders?id=eq.${id}&user_id=eq.${userId}`, {
    method: 'PATCH', body: { deleted_at: new Date().toISOString() }, prefer: 'return=minimal',
  });
}

// -------------------------------------------------------------- scheduled ---
// The site's `scheduled` rows are messages written but not yet sent. They live in
// `message_reminders` with web_scheduled = true; remind_at is required there, so
// it mirrors send_at.

function shapeScheduled(r) {
  const c = r.conversations || {};
  return {
    id: r.id,
    chat_id: r.conversation_id,
    sender_id: r.user_id,
    body: r.preview,
    send_at: Date.parse(r.send_at),
    sent: r.web_sent,
    title: c.title ?? null,
    type: c.is_group === undefined ? null : (c.is_group ? 'group' : 'direct'),
  };
}

async function scheduledCreate({ chatId, senderId, body, sendAt }) {
  const iso = new Date(sendAt).toISOString();
  const rows = await rest('message_reminders', {
    method: 'POST',
    body: [{
      user_id: senderId, conversation_id: chatId, remind_at: iso, send_at: iso,
      preview: body, web_scheduled: true, web_sent: 0,
    }],
    prefer: 'return=representation',
  });
  return shapeScheduled(one(rows));
}

async function scheduledFor(userId) {
  const rows = await rest(`message_reminders?select=*,conversations(title,is_group)&user_id=eq.${userId}&web_scheduled=is.true&web_sent=eq.0&order=send_at.asc`);
  return (rows || []).map(shapeScheduled);
}

async function scheduledDue(now = Date.now()) {
  const rows = await rest(`message_reminders?select=*,conversations(title,is_group)&web_scheduled=is.true&web_sent=eq.0&send_at=lte.${new Date(now).toISOString()}`);
  return (rows || []).map(shapeScheduled);
}

/** sent: 1 = went out, 2 = dropped because the sender left the chat. */
async function scheduledMark(id, sent) {
  await rest(`message_reminders?id=eq.${id}`, {
    method: 'PATCH', body: { web_sent: sent }, prefer: 'return=minimal',
  });
}

// ------------------------------------------------------------------- push ---

async function pushDeviceSave({ token, userId, platform = 'web' }) {
  await rest('user_devices?on_conflict=user_id,fcm_token', {
    method: 'POST',
    body: [{ user_id: userId, fcm_token: token, platform, last_seen_at: new Date().toISOString() }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function pushDevicesFor(userId) {
  const rows = await rest(`user_devices?select=fcm_token&user_id=eq.${userId}`);
  return (rows || []).map((r) => r.fcm_token);
}

/** A token the push service reported gone is removed: it can never deliver
 *  again, and keeping it would fail on every send. */
async function pushDeviceRemove(token) {
  await rest(`user_devices?fcm_token=eq.${encodeURIComponent(token)}`, {
    method: 'DELETE', prefer: 'return=minimal',
  });
}

/** The trigger's own push settings, so the site can call the same dispatcher
 *  the trigger calls instead of carrying a second copy of the logic. */
async function pushConfig() {
  const rows = await rest('push_config?select=name,value');
  const m = {};
  for (const r of rows || []) m[r.name] = r.value;
  return { url: m.project_url || '', anon: m.anon_key || '', secret: m.push_webhook_secret || '' };
}

async function pushSubSave({ userId, endpoint, p256dh, auth }) {
  await rest('web_push_subs?on_conflict=endpoint', {
    method: 'POST',
    body: [{ user_id: userId, endpoint, p256dh, auth }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function pushSubsFor(userId) {
  return (await rest(`web_push_subs?select=*&user_id=eq.${userId}`)) || [];
}

async function pushSubRemove(id) {
  await rest(`web_push_subs?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });
}

// ------------------------------------------------------------------ polls ---
// Chat polls are the site's; the app's `poll_options`/`poll_votes` are tied to
// feed posts, so chat polls keep their options on the poll row and votes in
// `web_poll_votes`.

function shapePoll(r) {
  return {
    id: r.id,
    chat_id: r.conversation_id,
    message_id: r.message_id,
    question: r.question,
    options: JSON.stringify(r.options || []),
    multi: r.multiple ? 1 : 0,
    created_by: r.created_by,
    created_at: Date.parse(r.created_at),
    closed_at: r.closed_at ? Date.parse(r.closed_at) : null,
  };
}

async function pollCreate({ chatId, messageId = null, question, options = [], multi = false, createdBy }) {
  const rows = await rest('polls', {
    method: 'POST',
    body: [{
      conversation_id: chatId, message_id: messageId, question,
      options, multiple: !!multi, created_by: createdBy,
    }],
    prefer: 'return=representation',
  });
  return shapePoll(one(rows));
}

async function pollByMessage(messageId) {
  const r = one(await rest(`polls?select=*&message_id=eq.${messageId}&limit=1`));
  return r ? shapePoll(r) : null;
}

async function pollById(id) {
  const r = one(await rest(`polls?select=*&id=eq.${id}`));
  return r ? shapePoll(r) : null;
}

async function pollVotes(pollId) {
  const rows = await rest(`web_poll_votes?select=user_id,opt,created_at&poll_id=eq.${pollId}`);
  return (rows || []).map((r) => ({ poll_id: pollId, user_id: r.user_id, opt: r.opt, created_at: Date.parse(r.created_at) }));
}

/** Tapping the same option again takes the vote back, as the site does. */
async function pollVote({ pollId, userId, opt }) {
  const cur = one(await rest(`web_poll_votes?select=opt&poll_id=eq.${pollId}&user_id=eq.${userId}&limit=1`));
  if (cur && cur.opt === opt) {
    await rest(`web_poll_votes?poll_id=eq.${pollId}&user_id=eq.${userId}`, {
      method: 'DELETE', prefer: 'return=minimal',
    });
    return null;
  }
  await rest('web_poll_votes?on_conflict=poll_id,user_id', {
    method: 'POST',
    body: [{ poll_id: pollId, user_id: userId, opt }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return { poll_id: pollId, user_id: userId, opt };
}

// ------------------------------------------------------------------ games ---
// Same two kinds the app plays. The site's own state object goes in `state`
// untouched, so a game started on one surface is readable on the other.

function shapeGame(r) {
  return {
    id: r.id,
    chatId: r.conversation_id,
    kind: r.kind,
    state: r.state || {},
    createdBy: r.created_by,
    createdAt: Date.parse(r.created_at),
    updatedAt: Date.parse(r.updated_at),
  };
}

/** Accept or decline a game invitation: the rules and the state live in the
 *  database functions, the same ones the app calls. */
async function gameAccept(gameId, userId) {
  await rest('rpc/site_game_join', { method: 'POST', body: { p_game: gameId, p_uid: userId } });
}

async function gameDecline(gameId, userId) {
  await rest('rpc/site_game_decline', { method: 'POST', body: { p_game: gameId, p_uid: userId } });
}

async function gameCreate({ chatId, kind, state = {}, createdBy }) {
  const rows = await rest('games', {
    method: 'POST',
    body: [{
      conversation_id: chatId,
      kind: kind === 'categories' ? 'categories' : 'xo',
      state,
      status: 'active',
      created_by: createdBy,
    }],
    prefer: 'return=representation',
  });
  return shapeGame(one(rows));
}

async function gameById(id) {
  const r = one(await rest(`games?select=*&id=eq.${id}`));
  return r ? shapeGame(r) : null;
}

async function gameSaveState(id, state) {
  const done = state && (state.status === 'finished' || state.status === 'done' || !!state.winner);
  const rows = await rest(`games?id=eq.${id}`, {
    method: 'PATCH',
    body: { state, status: done ? 'finished' : 'active', updated_at: new Date().toISOString() },
    prefer: 'return=representation',
  });
  return shapeGame(one(rows));
}

// --------------------------------------------------------------- settings ---
// The site's settings are flat key/value strings; `app_settings` stores jsonb.
// Strings go in as JSON strings and come back as the same string.

async function getSetting(key) {
  const r = one(await rest(`app_settings?select=value&key=eq.${encodeURIComponent(key)}&limit=1`));
  if (!r) return null;
  return typeof r.value === 'string' ? r.value : JSON.stringify(r.value);
}

async function setSetting(key, value, by = null) {
  await rest('app_settings?on_conflict=key', {
    method: 'POST',
    body: [{ key, value, updated_by: by, updated_at: new Date().toISOString() }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

/** Fill in the site's keys on first boot without touching ones already set. */
async function seedSettings(defaults) {
  for (const [key, value] of Object.entries(defaults || {})) {
    const cur = await getSetting(key);
    if (cur === null) await setSetting(key, value);
  }
}

async function allSettings() {
  const rows = await rest('app_settings?select=key,value');
  const out = {};
  for (const r of rows || []) out[r.key] = typeof r.value === 'string' ? r.value : JSON.stringify(r.value);
  return out;
}

// -------------------------------------------------------------- admin log ---

async function adminLog(adminId, action, target = '', detail = '') {
  await rest('admin_audit_log', {
    method: 'POST',
    body: [{
      admin_id: adminId,
      action,
      target_id: String(target || ''),
      details: { detail: String(detail || '') },
    }],
    prefer: 'return=minimal',
  });
}

async function adminLogList(limit = 200) {
  const rows = await rest(`admin_audit_log?select=*,admin:profiles!admin_audit_log_admin_id_fkey(full_name,username)&order=created_at.desc&limit=${limit}`);
  return (rows || []).map((r) => ({
    id: r.id,
    admin_id: r.admin_id,
    admin_name: r.admin?.full_name ?? null,
    action: r.action,
    target: r.target_id,
    detail: r.details?.detail ?? '',
    created_at: Date.parse(r.created_at),
  }));
}

// --------------------------------------------------------------- sessions ---
// The site's login cookie. Rows live server-side in `web_sessions`; the browser
// only ever holds the token.

async function sessionCreate({ token, userId, userAgent = null, ip = null, days = 30 }) {
  const expires = new Date(Date.now() + days * 86400000).toISOString();
  await rest('web_sessions?on_conflict=id', {
    method: 'POST',
    body: [{ id: token, user_id: userId, expires_at: expires, user_agent: userAgent, ip }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function sessionByToken(token) {
  const r = one(await rest(`web_sessions?select=*&id=eq.${encodeURIComponent(token)}&limit=1`));
  if (!r) return null;
  if (Date.parse(r.expires_at) <= Date.now()) return null;
  return { token: r.id, user_id: r.user_id, created_at: Date.parse(r.created_at), last_seen: r.last_seen ? Date.parse(r.last_seen) : null };
}

async function sessionTouch(token) {
  await rest(`web_sessions?id=eq.${encodeURIComponent(token)}`, {
    method: 'PATCH', body: { last_seen: new Date().toISOString() }, prefer: 'return=minimal',
  });
}

/** Signing out ends that one session, as the site's logout does. */
async function sessionDestroy(token) {
  await rest(`web_sessions?id=eq.${encodeURIComponent(token)}`, {
    method: 'DELETE', prefer: 'return=minimal',
  });
}

async function sessionsForUser(userId) {
  const rows = await rest(`web_sessions?select=*&user_id=eq.${userId}&expires_at=gt.${new Date().toISOString()}`);
  return (rows || []).map((r) => ({ token: r.id, user_id: r.user_id, created_at: Date.parse(r.created_at), ip: r.ip, ua: r.user_agent }));
}

// ---------------------------------------------------------------- devices ---
// The device list on a profile: the last few places the account signed in.

async function deviceTouch(userId, ip, ua) {
  await rest('web_devices', {
    method: 'POST',
    body: [{ user_id: userId, ip: ip || null, ua: ua || null }],
    prefer: 'return=minimal',
  });
}

async function devicesFor(userId, limit = 6) {
  const rows = await rest(`web_devices?select=ip,ua,last_seen&user_id=eq.${userId}&order=last_seen.desc&limit=60`);
  const seen = new Map();
  for (const r of rows || []) {
    const key = `${r.ip}|${r.ua}`;
    if (!seen.has(key)) seen.set(key, { ip: r.ip, ua: r.ua, lastSeen: Date.parse(r.last_seen) });
  }
  return [...seen.values()].slice(0, limit);
}

// ----------------------------------------------------------- account close ---
// The site's admin delete-user endpoint. It is the one place this layer does not
// copy the site: the site hard-deletes the person's messages and memberships,
// which would take away history the other people in those chats still have. Here
// the profile is marked deleted and suspended, the person's own rows are cleared,
// and messages and memberships stay.

async function purgeUser(userId) {
  const now = new Date().toISOString();
  const del = (path) => rest(path, { method: 'DELETE', prefer: 'return=minimal' });
  const patch = (path, body) => rest(path, { method: 'PATCH', body, prefer: 'return=minimal' });

  await del(`message_reactions?user_id=eq.${userId}`);
  await del(`web_poll_votes?user_id=eq.${userId}`);
  await del(`web_sessions?user_id=eq.${userId}`);
  await del(`web_devices?user_id=eq.${userId}`);
  await del(`web_push_subs?user_id=eq.${userId}`);
  await del(`user_devices?user_id=eq.${userId}`);
  await del(`blocks?or=(blocker_id.eq.${userId},blocked_id.eq.${userId})`);
  await patch(`stories?author_id=eq.${userId}`, { is_hidden: true });
  await patch(`chat_folders?user_id=eq.${userId}`, { deleted_at: now });
  await patch(`message_reminders?user_id=eq.${userId}&web_scheduled=is.true`, { web_sent: 2 });
  await patch(`reports?reporter_id=eq.${userId}`, { status: 'dismissed' });
  await patch(`profiles?id=eq.${userId}`, { deleted_at: now, is_suspended: true });
}

// ----------------------------------------------------- site-side additions ---
// Small pieces the converted server needs that the app never asked for.

/** The live state of one account: role, ban, suspension, deletion. Read on every
 *  request so a change made in the app applies here immediately. */
async function setPassword(id, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
    method: 'PUT',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`set password failed ${res.status} ${t.slice(0, 160)}`);
  }
  return true;
}

async function profileState(id) {
  return one(await rest(`profiles?select=id,username,full_name,avatar_url,bio,role,is_banned,is_suspended,deleted_at,last_seen_at,hide_last_seen,moderation_reason,web_pin_hash,web_lock_enabled,web_webauthn_id,web_perms,web_contact_email&id=eq.${id}`));
}

async function updateProfile(id, patch) {
  const body = {};
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) body[k] = v;
  if (!Object.keys(body).length) return null;
  body.updated_at = new Date().toISOString();
  const rows = await rest(`profiles?id=eq.${id}`, { method: 'PATCH', body, prefer: 'return=representation' });
  return one(rows);
}

/** Sign-up through Supabase Auth, then the profile row the app reads. */
async function register({ username, name, password }) {
  const email = `${String(username).toLowerCase()}@lamma.local`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, data: { username: String(username).toLowerCase(), full_name: name } }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`signup failed ${res.status} ${t.slice(0, 160)}`);
  }
  const out = await res.json();
  const id = out.user?.id || out.id;
  if (!id) throw new Error('signup returned no user');
  // the trigger creates the profile; make sure the name and username are set
  await rest(`profiles?id=eq.${id}`, {
    method: 'PATCH',
    body: { username: String(username).toLowerCase(), full_name: name },
    prefer: 'return=minimal',
  }).catch(() => {});
  return { id, email };
}

async function searchUsers(q, exceptId) {
  const term = String(q || '').trim();
  let path = 'profiles?select=id,username,full_name,avatar_url,bio,role,last_seen_at&is_banned=is.false&deleted_at=is.null';
  if (term) path += `&or=(username.ilike.*${encodeURIComponent(term)}*,full_name.ilike.*${encodeURIComponent(term)}*)`;
  if (exceptId) path += `&id=neq.${exceptId}`;
  path += '&order=full_name.asc&limit=50';
  const rows = await rest(path);
  return (rows || []).map((p) => ({
    id: p.id, username: p.username, name: p.full_name, avatar: p.avatar_url, bio: p.bio,
    role: p.role, banned: false,
    last_seen: p.last_seen_at ? Date.parse(p.last_seen_at) : null,
  }));
}

async function messageById(id) {
  const r = one(await rest(`messages?select=${MESSAGE_COLUMNS},web_file_name,web_mime,web_file_size&id=eq.${id}`));
  if (!r) return null;
  const m = shapeMessage(r);
  m.file_name = r.web_file_name;
  m.mime = r.web_mime;
  m.file_size = r.web_file_size;
  return m;
}

async function messageByClientId(chatId, senderId, clientId) {
  const r = one(await rest(`messages?select=${MESSAGE_COLUMNS}&conversation_id=eq.${chatId}&sender_id=eq.${senderId}&web_client_id=eq.${encodeURIComponent(clientId)}&limit=1`));
  return r ? shapeMessage(r) : null;
}

/** The direct chat between two people, if it exists. */
async function findDirect(a, b) {
  const mine = await rest(`conversation_members?select=conversation_id&user_id=eq.${a}`);
  if (!mine || !mine.length) return null;
  const ids = mine.map((m) => m.conversation_id).join(',');
  const theirs = await rest(`conversation_members?select=conversation_id&user_id=eq.${b}&conversation_id=in.(${ids})`);
  if (!theirs || !theirs.length) return null;
  for (const t of theirs) {
    const c = one(await rest(`conversations?select=id,is_group&id=eq.${t.conversation_id}`));
    if (c && !c.is_group) return chatById(c.id);
  }
  return null;
}

async function createChat({ isGroup, title = null, createdBy, isPublic = false, handle = null, about = '' }) {
  const rows = await rest('conversations', {
    method: 'POST',
    body: [{
      is_group: !!isGroup, title, created_by: createdBy,
      last_message_at: new Date().toISOString(),
      web_is_public: !!isPublic, web_handle: handle, web_about: about,
    }],
    prefer: 'return=representation',
  });
  return one(rows).id;
}

async function publicChannels(limit = 60) {
  const rows = await rest(`conversations?select=*&web_is_public=is.true&order=last_message_at.desc&limit=${limit}`);
  return (rows || []).map((c) => ({ id: c.id, title: c.title, handle: c.web_handle, about: c.web_about || '' }));
}

async function chatByHandle(handle) {
  const c = one(await rest(`conversations?select=id&web_handle=eq.${encodeURIComponent(handle)}&limit=1`));
  return c ? chatById(c.id) : null;
}

async function searchMessagesAdvanced(userId, { q, from, to, type, sender, chatId, limit = 80 }) {
  const mine = await rest(`conversation_members?select=conversation_id&user_id=eq.${userId}`);
  if (!mine || !mine.length) return [];
  let ids = mine.map((m) => m.conversation_id);
  if (chatId) ids = ids.filter((id) => id === chatId);
  if (!ids.length) return [];
  let path = `messages?select=${MESSAGE_COLUMNS}&conversation_id=in.(${ids.join(',')})&deleted=is.false`;
  if (q) path += `&body=ilike.*${encodeURIComponent(q)}*`;
  if (from) path += `&created_at=gte.${new Date(from).toISOString()}`;
  if (to) path += `&created_at=lte.${new Date(to).toISOString()}`;
  if (type) path += `&kind=eq.${encodeURIComponent(type)}`;
  if (sender) path += `&sender_id=eq.${sender}`;
  path += `&order=created_at.desc&limit=${limit}`;
  const rows = await rest(path);
  return (rows || []).map(shapeMessage);
}

async function addMember(chatId, userId, role = 'member') {
  // the app allows only admin and member; the site's "owner" is the app's admin
  const mapped = role === 'owner' ? 'admin' : role === 'admin' ? 'admin' : 'member';
  await rest('conversation_members?on_conflict=conversation_id,user_id', {
    method: 'POST',
    body: [{ conversation_id: chatId, user_id: userId, role: mapped, last_read_at: new Date().toISOString() }],
    prefer: 'resolution=ignore-duplicates,return=minimal',
  });
}

async function unreadCount(chatId, userId, since) {
  let path = `messages?select=id&conversation_id=eq.${chatId}&deleted=is.false&sender_id=neq.${userId}`;
  if (since) path += `&created_at=gt.${new Date(since).toISOString()}`;
  const rows = await rest(path);
  return (rows || []).length;
}

async function notify(userId, { type = 'message', conversationId = null, messageId = null, title = '' } = {}) {
  await rest('notifications', {
    method: 'POST',
    body: [{ user_id: userId, type, conversation_id: conversationId, message_id: messageId }],
    prefer: 'return=minimal',
  }).catch(() => {});
}

// ------------------------------------------------------- message + chat ops ---

async function updateMessage(id, patch) {
  const body = { ...patch };
  const rows = await rest(`messages?id=eq.${id}`, { method: 'PATCH', body, prefer: 'return=representation' });
  return one(rows);
}

async function pinnedMessages(chatId) {
  const rows = await rest(`messages?select=${MESSAGE_COLUMNS}&conversation_id=eq.${chatId}&pinned_at=not.is.null&order=pinned_at.desc`);
  return (rows || []).map(shapeMessage);
}

async function searchMessages(userId, term, limit = 40) {
  const mine = await rest(`conversation_members?select=conversation_id&user_id=eq.${userId}`);
  if (!mine || !mine.length) return [];
  const ids = mine.map((m) => m.conversation_id).join(',');
  const q = encodeURIComponent(term);
  const rows = await rest(`messages?select=${MESSAGE_COLUMNS}&conversation_id=in.(${ids})&deleted=is.false&body=ilike.*${q}*&order=created_at.desc&limit=${limit}`);
  return (rows || []).map(shapeMessage);
}

async function setMemberFlags(chatId, userId, patch) {
  const rows = await rest(`conversation_members?conversation_id=eq.${chatId}&user_id=eq.${userId}`, {
    method: 'PATCH', body: patch, prefer: 'return=representation',
  });
  return one(rows);
}

async function removeMember(chatId, userId) {
  await rest(`conversation_members?conversation_id=eq.${chatId}&user_id=eq.${userId}`, {
    method: 'DELETE', prefer: 'return=minimal',
  });
}

async function updateChat(id, patch) {
  const body = { ...patch };
  const rows = await rest(`conversations?id=eq.${id}`, { method: 'PATCH', body, prefer: 'return=representation' });
  return one(rows);
}

async function adminUsers() {
  const rows = await rest('profiles?select=id,username,full_name,avatar_url,role,is_banned,is_suspended,created_at,last_seen_at&order=created_at.desc&limit=500');
  return (rows || []).map((p) => ({
    id: p.id, username: p.username, name: p.full_name, avatar: p.avatar_url,
    role: p.role, banned: !!p.is_banned, suspended: !!p.is_suspended,
    created_at: Date.parse(p.created_at), last_seen: p.last_seen_at ? Date.parse(p.last_seen_at) : null,
  }));
}

async function setProfileFlags(id, patch) {
  const body = { ...patch, updated_at: new Date().toISOString() };
  const rows = await rest(`profiles?id=eq.${id}`, { method: 'PATCH', body, prefer: 'return=representation' });
  return one(rows);
}

async function countOf(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: 'HEAD',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'count=exact' },
  });
  const range = res.headers.get('content-range') || '';
  const n = Number(range.split('/')[1]);
  return Number.isFinite(n) ? n : 0;
}

async function adminStats() {
  const day = 24 * 3600 * 1000;
  const now = Date.now();
  const since = (ms) => new Date(ms).toISOString();
  const [users, banned, activeToday, newToday, messages, messagesToday, chats, groups, fileRows, reports] = await Promise.all([
    countOf('profiles?select=id'),
    countOf('profiles?select=id&is_banned=is.true'),
    countOf(`profiles?select=id&last_seen_at=gt.${since(now - day)}`),
    countOf(`profiles?select=id&created_at=gt.${since(now - day)}`),
    countOf('messages?select=id'),
    countOf(`messages?select=id&created_at=gt.${since(now - day)}`),
    countOf('conversations?select=id'),
    countOf('conversations?select=id&is_group=is.true'),
    rest('messages?select=web_file_size&media_path=not.is.null'),
    countOf('reports?select=id&status=eq.open'),
  ]);
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const from = now - (i + 1) * day;
    const to = now - i * day;
    const c = await countOf(`messages?select=id&created_at=gte.${since(from)}&created_at=lt.${since(to)}`);
    last7.push({ d: new Date(to).toISOString().slice(0, 10), c });
  }
  return {
    users, banned, online: 0, activeToday, newToday, messages, messagesToday, chats, groups,
    files: { c: (fileRows || []).length, s: (fileRows || []).reduce((a, f) => a + (Number(f.web_file_size) || 0), 0) },
    reports, last7,
  };
}

async function adminUserDetail(id) {
  const u = await profileState(id);
  if (!u) return null;
  const [msgs, files, chats, sessions, devices, recent, attachments] = await Promise.all([
    rest(`messages?select=id&sender_id=eq.${id}`),
    rest(`messages?select=web_file_size&sender_id=eq.${id}&media_path=not.is.null`),
    rest(`conversation_members?select=conversation_id&user_id=eq.${id}`),
    rest(`web_sessions?select=id&user_id=eq.${id}`),
    rest(`web_devices?select=ip,ua,last_seen&user_id=eq.${id}&order=last_seen.desc&limit=60`),
    rest(`messages?select=${MESSAGE_COLUMNS},conversations(title,is_group)&sender_id=eq.${id}&order=created_at.desc&limit=30`),
    rest(`messages?select=${MESSAGE_COLUMNS},web_file_name,web_mime,web_file_size,conversations(title)&sender_id=eq.${id}&media_path=not.is.null&order=created_at.desc&limit=30`),
  ]);
  const seen = new Map();
  for (const d of devices || []) {
    const k = `${d.ip}|${d.ua}`;
    if (!seen.has(k)) seen.set(k, { ip: d.ip, ua: d.ua, lastSeen: Date.parse(d.last_seen) });
  }
  const fileBytes = (files || []).reduce((a, f) => a + (Number(f.web_file_size) || 0), 0);
  return {
    user: u,
    stats: {
      messages: (msgs || []).length, files: (files || []).length, fileBytes,
      chats: (chats || []).length, sessions: (sessions || []).length, devices: seen.size,
    },
    devices: [...seen.values()].slice(0, 6),
    recent: (recent || []).map((r) => ({
      ...shapeMessage(r), file_name: r.web_file_name, mime: r.web_mime, file_size: r.web_file_size,
      chatTitle: r.conversations ? (r.conversations.is_group ? r.conversations.title : 'محادثة') : null,
    })),
    attachments: (attachments || []).map((r) => ({
      id: r.id, file_url: r.media_path, file_name: r.web_file_name, file_size: r.web_file_size,
      mime: r.web_mime, created_at: Date.parse(r.created_at),
      chatTitle: r.conversations ? r.conversations.title : null,
    })),
  };
}

async function gamesForChat(chatId) {
  const rows = await rest(`games?select=id&conversation_id=eq.${chatId}`);
  return new Set((rows || []).map((r) => r.id));
}

async function pollsForChat(chatId) {
  const rows = await rest(`polls?select=id,message_id,question,options,multiple,created_at&conversation_id=eq.${chatId}`);
  const out = {};
  for (const r of rows || []) if (r.message_id) out[r.message_id] = r;
  return out;
}

async function chatByInvite(code) {
  const c = one(await rest(`conversations?select=id&invite_code=eq.${encodeURIComponent(code)}&limit=1`));
  return c ? chatById(c.id) : null;
}

async function allUserIds() {
  const rows = await rest('profiles?select=id&deleted_at=is.null&is_banned=is.false');
  return (rows || []).map((r) => r.id);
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
  reminderCreate,
  channelsList,
  channelById,
  channelByUsername,
  channelSubscribers,
  channelAdmins,
  channelSubscribe,
  channelMakeAdmin,
  channelCreate,
  channelPosts,
  channelAddPost,
  markMessagesRead,
  markMessagesDelivered,
  ackMessageDelivered,
  reactionsFor,
  setReaction,
  clearReaction,
  notificationsFor,
  markNotificationsRead,

  uploadAdd,
  uploadByName,
  uploadClaim,
  uploadForget,
  uploadNames,

  isBlocked,
  blockedIds,
  blockedUsers,
  blockUser,
  unblockUser,

  storyCreate,
  storiesActive,
  storyById,
  storyView,
  storyViewers,
  storyHide,

  reportCreate,
  reportsList,
  reportById,
  reportResolve,
  reportsOpenCount,

  foldersFor,
  folderCreate,
  folderUpdate,
  folderDelete,

  scheduledCreate,
  scheduledFor,
  scheduledDue,
  scheduledMark,

  pushDeviceSave,
  pushDevicesFor,
  pushDeviceRemove,
  pushSubSave,
  pushConfig,
  pushSubsFor,
  pushSubRemove,

  pollCreate,
  pollByMessage,
  pollById,
  pollVotes,
  pollVote,

  gameCreate,
  gameAccept,
  gameDecline,
  gameById,
  gameSaveState,

  getSetting,
  setSetting,
  seedSettings,
  allSettings,

  adminLog,
  adminLogList,

  profileState,
  setPassword,
  updateProfile,
  updateMessage,
  pinnedMessages,
  searchMessages,
  setMemberFlags,
  removeMember,
  updateChat,
  adminUsers,
  setProfileFlags,
  adminStats,
  adminUserDetail,
  chatByInvite,
  pollsForChat,
  gamesForChat,
  allUserIds,
  register,
  searchUsers,
  messageById,
  messageByClientId,
  findDirect,
  createChat,
  publicChannels,
  chatByHandle,
  searchMessagesAdvanced,
  addMember,
  unreadCount,
  notify,

  sessionCreate,
  sessionByToken,
  sessionTouch,
  sessionDestroy,
  sessionsForUser,

  deviceTouch,
  devicesFor,

  purgeUser,
};
