'use strict';
// Staging server: the web chat on the shared Supabase database.
//
// This is the converted server. It speaks the same JSON as the old one so the
// pages in public/ do not change, but every read and write goes through
// supabase/db.js to the same tables the app uses.
//
// Converted so far: config, register, login, logout, me, users, chats, messages,
// read receipts, presence and the realtime relay. Everything not yet converted
// answers 501 with a clear message instead of quietly touching the old file.

const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const { WebSocketServer, WebSocket } = require('ws');
const data = require('./supabase/db');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3001;
const nowMs = () => Date.now();
const clampStr = (s, n) => String(s == null ? '' : s).slice(0, n);

/* ---------------- settings ---------------- */
const DEFAULT_SETTINGS = {
  appName: 'محادثات',
  tagline: 'رسايلك كلها في مكان واحد',
  brand: '#F4693C',
  icon: '',
  registrationOpen: '1',
  splashEnabled: '1',
  welcome: 'أهلاً بيك في محادثات',
  maintenance: '0',
  terms: '',
  privacy: '',
  bannedWords: '',
  rateLimit: '0',
};
let SETTINGS = { ...DEFAULT_SETTINGS };

async function loadSettings() {
  const all = await data.allSettings();
  SETTINGS = { ...DEFAULT_SETTINGS, ...all };
}
const getSetting = (k) => (SETTINGS[k] === undefined || SETTINGS[k] === null ? (DEFAULT_SETTINGS[k] ?? '') : SETTINGS[k]);
async function setSetting(k, v) {
  SETTINGS[k] = String(v ?? '');
  await data.setSetting(k, String(v ?? ''));
}

function publicConfig() {
  return {
    appName: getSetting('appName'),
    tagline: getSetting('tagline'),
    brand: getSetting('brand'),
    icon: getSetting('icon'),
    registrationOpen: getSetting('registrationOpen') === '1',
    splashEnabled: getSetting('splashEnabled') === '1',
    welcome: getSetting('welcome'),
    maintenance: getSetting('maintenance') === '1',
  };
}

/* ---------------- shapes ---------------- */
function userPublic(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    avatar: u.avatar,
    role: u.role,
    bio: u.bio || '',
    status: isOnline(u.id) ? 'online' : 'offline',
    lastSeen: u.hide_last_seen ? 0 : (u.last_seen || 0),
    hideLastSeen: !!u.hide_last_seen,
    hideRead: !!u.hide_read_receipts,
  };
}

const userCache = new Map();
async function getUser(id) {
  if (!id) return null;
  const hit = userCache.get(id);
  if (hit && Date.now() - hit.t < 5000) return hit.u;
  const u = await data.userById(id);
  if (userCache.size > 3000) userCache.clear();
  userCache.set(id, { u, t: Date.now() });
  return u;
}
const invalidateUser = (id) => userCache.delete(id);

const isMember = (chatId, userId) => data.isMember(chatId, userId);
const memberIds = (chatId) => data.memberIds(chatId);
async function blockedEither(a, b) {
  return (await data.isBlocked(a, b)) || (await data.isBlocked(b, a));
}

/** Sent / delivered / read for one message, from its per-member receipts. */
function receiptStatus(row) {
  const sender = row.sender_id;
  const readAt = row.read_at || {};
  const deliveredAt = row.delivered_at || {};
  const deliveredTo = Array.isArray(row.delivered_to) ? row.delivered_to : [];
  const othersRead = Object.keys(readAt).some((k) => k && k !== sender);
  if (othersRead) return 'read';
  const othersGot = Object.keys(deliveredAt).some((k) => k && k !== sender) ||
    deliveredTo.some((k) => k && k !== sender);
  return othersGot ? 'delivered' : 'sent';
}

async function messageOut(row) {
  if (!row) return null;
  const sender = row.sender_id ? await getUser(row.sender_id) : null;
  let reply = null;
  if (row.reply_to) {
    const r = await data.messageById(row.reply_to);
    if (r) {
      const rs = r.sender_id ? await getUser(r.sender_id) : null;
      reply = {
        id: r.id,
        body: r.deleted ? '' : (r.body || ''),
        sender: rs ? userPublic(rs) : { id: 0, name: 'النظام', avatar: null },
      };
    }
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    // The app stores voice notes as kind 'voice'; the site speaks 'audio'. Map here so
    // neither surface sees a voice note rendered as a plain file.
    type: row.type === 'voice' ? 'audio' : row.type,
    body: row.deleted ? '' : (row.body || ''),
    file: row.deleted || !row.file_url ? null : {
      url: row.file_url,
      name: row.file_name || null,
      size: row.file_size || null,
      mime: row.mime || null,
    },
    reply,
    deleted: !!row.deleted,
    forwarded: !!row.forwarded,
    sender: sender ? userPublic(sender) : { id: 0, name: 'النظام', avatar: null },
    createdAt: row.created_at,
    editedAt: row.edited_at || null,
    // Sent, delivered, read — the same three states the app draws, taken from
    // the per-member watermarks the database keeps for both surfaces.
    status: receiptStatus(row),
  };
}

async function chatForUser(chatId, userId) {
  const chat = await data.chatById(chatId);
  if (!chat) return null;
  if (!(await isMember(chatId, userId))) return null;
  const membersRaw = await data.chatMembers(chatId);
  const members = membersRaw.map((m) => ({
    ...userPublic({
      id: m.user_id,
      username: m.profiles?.username,
      name: m.profiles?.full_name,
      avatar: m.profiles?.avatar_url,
      role: m.profiles?.role === 'administrator' || m.profiles?.role === 'super_administrator' ? 'admin' : (m.profiles?.role || 'user'),
      bio: m.profiles?.bio,
      last_seen: m.profiles?.last_seen_at ? Date.parse(m.profiles.last_seen_at) : 0,
    }),
    muted: !!m.muted,
    member_role: m.role || 'member',
    joinedAt: m.joined_at ? Date.parse(m.joined_at) : 0,
  }));
  const mine = membersRaw.find((m) => m.user_id === userId) || {};
  const last = await data.lastMessage(chatId);
  const unread = await data.unreadCount(chatId, userId, mine.last_read_at);
  const other = chat.type === 'direct' ? members.find((m) => m.id !== userId) : null;
  return {
    id: chat.id,
    type: chat.type,
    title: chat.type === 'direct' ? (other ? other.name : 'محادثة') : (chat.title || 'جروب'),
    avatar: chat.type === 'direct' ? (other ? other.avatar : null) : chat.avatar,
    other: other ? userPublic(other) : null,
    members,
    muted: !!mine.muted,
    notify: mine.notify_tone || 'all',
    favorite: !!mine.pinned,
    archived: !!mine.archived,
    inviteCode: chat.invite_code || null,
    slowMode: 0,
    disappear: 0,
    handle: null,
    about: '',
    unread,
    lastMessage: await lastMessageOut(last),
    updatedAt: chat.last_message_at,
    createdAt: chat.created_at,
  };
}

/* ---------------- app ---------------- */
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

/* maintenance mode, before the routes */
app.use('/api', async (req, res, next) => {
  if (getSetting('maintenance') !== '1') return next();
  if (req.path.startsWith('/admin') || req.path === '/login' || req.path === '/register' || req.path === '/config') return next();
  const u = await authUser(req);
  if (u && (u.role === 'admin' || u.role === 'moderator')) return next();
  return res.status(503).json({ error: 'التطبيق في وضع الصيانة، جرب تاني بعد شوية', maintenance: true });
});

/* ---------------- auth ---------------- */
function tokenFrom(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  const c = req.headers.cookie || '';
  const m = c.match(/(?:^|;\s*)sid=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Every request reads the shared profile, so a ban or a role change made in the
// app bites here on the next request instead of waiting for the cookie to expire.
async function authUser(req) {
  const t = tokenFrom(req);
  if (!t) return null;
  const s = await data.sessionByToken(sha(t));
  if (!s) return null;
  const p = await data.profileState(s.user_id);
  if (!p) return null;
  if (p.is_banned || p.is_suspended || p.deleted_at) return null;
  return {
    id: p.id,
    username: p.username,
    name: p.full_name,
    avatar: p.avatar_url,
    bio: p.bio,
    role: p.role === 'administrator' || p.role === 'super_administrator' ? 'admin' : (p.role === 'moderator' ? 'moderator' : 'user'),
    banned: false,
    status: 'online',
    last_seen: p.last_seen_at ? Date.parse(p.last_seen_at) : 0,
  };
}

async function requireAuth(req, res, next) {
  try {
    const u = await authUser(req);
    if (!u) return res.status(401).json({ error: 'محتاج تسجل دخول' });
    req.user = u;
    if (!u.last_seen || nowMs() - u.last_seen > 60000) {
      data.touchLastSeen(u.id).catch(() => {});
    }
    next();
  } catch (e) {
    next(e);
  }
}
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'مش مسموح' });
  next();
}

const loginHits = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const arr = (loginHits.get(key) || []).filter((x) => t - x < windowMs);
  arr.push(t);
  loginHits.set(key, arr);
  return arr.length <= max;
}

function setSessionCookie(res, token) {
  const secure = (process.env.PUBLIC_HTTPS === '1') || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', 'sid=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (60 * 60 * 24 * 30) + (secure ? '; Secure' : ''));
}
async function issueToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  await data.sessionCreate({ token: sha(token), userId });
  return token;
}

app.post('/api/register', async (req, res, next) => {
  try {
    if (getSetting('registrationOpen') !== '1') return res.status(403).json({ error: 'التسجيل مقفول حالياً' });
    const ip = req.ip || 'x';
    if (!rateLimit('reg:' + ip, Number(process.env.REG_LIMIT) || 20, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'محاولات كتير، جرب بعد شوية' });
    }
    const username = clampStr(req.body.username, 32).trim().toLowerCase();
    const name = clampStr(req.body.name, 40).trim() || username;
    const pass = String(req.body.password || '');
    if (!/^[a-z0-9_.]{3,32}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم لازم ٣ حروف على الأقل وبحروف إنجليزي وأرقام بس' });
    if (pass.length < 6) return res.status(400).json({ error: 'الباسورد لازم ٦ حروف على الأقل' });
    if (await data.userByUsername(username)) return res.status(409).json({ error: 'اسم المستخدم ده محجوز، اختار غيره' });
    const made = await data.register({ username, name, password: pass });
    const token = await issueToken(made.id);
    setSessionCookie(res, token);
    res.json({ token, user: userPublic(await getUser(made.id)) });
  } catch (e) { next(e); }
});

app.post('/api/login', async (req, res, next) => {
  try {
    const username = clampStr(req.body.username, 32).trim().toLowerCase();
    const pass = String(req.body.password || '');
    if (!rateLimit('login:' + (req.ip || 'x'), Number(process.env.LOGIN_LIMIT) || 30, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'محاولات دخول كتير، جرب بعد ربع ساعة' });
    }
    if (username && !rateLimit('loginuser:' + username, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'محاولات دخول كتير على الحساب ده، جرب بعد ربع ساعة' });
    }
    const email = await data.emailForLogin(username);
    if (!email) return res.status(401).json({ error: 'اسم المستخدم أو الباسورد غلط' });
    const auth = await data.signInWithPassword(email, pass);
    if (!auth || !auth.user) return res.status(401).json({ error: 'اسم المستخدم أو الباسورد غلط' });
    const p = await data.profileState(auth.user.id);
    if (!p) return res.status(401).json({ error: 'اسم المستخدم أو الباسورد غلط' });
    if (p.is_banned || p.is_suspended) return res.status(403).json({ error: 'حسابك محظور. كلم الإدارة' });
    const token = await issueToken(p.id);
    await data.touchLastSeen(p.id);
    setSessionCookie(res, token);
    res.json({ token, user: userPublic(await getUser(p.id)) });
  } catch (e) { next(e); }
});

app.post('/api/logout', requireAuth, async (req, res, next) => {
  try {
    const t = tokenFrom(req);
    if (t) await data.sessionDestroy(sha(t));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: Object.assign(userPublic(req.user), { email: '' }), config: publicConfig() });
});

app.get('/api/config', (req, res) => res.json(publicConfig()));

app.post('/api/me', requireAuth, async (req, res, next) => {
  try {
    const name = clampStr(req.body.name, 40).trim();
    const bio = clampStr(req.body.bio, 120).trim();
    const avatar = req.body.avatar === undefined ? req.user.avatar : clampStr(req.body.avatar, 300);
    await data.updateProfile(req.user.id, { full_name: name || undefined, bio, avatar_url: avatar });
    invalidateUser(req.user.id);
    const u = userPublic(await getUser(req.user.id));
    emitTo([req.user.id], { type: 'user', user: u });
    res.json({ user: u });
  } catch (e) { next(e); }
});

/* ---------------- users ---------------- */
app.get('/api/users', requireAuth, async (req, res, next) => {
  try {
    const q = clampStr(req.query.q, 40).trim();
    const rows = await data.searchUsers(q, req.user.id);
    res.json({ users: rows.map(userPublic) });
  } catch (e) { next(e); }
});

app.get('/api/users/:id', requireAuth, async (req, res, next) => {
  try {
    const u = await data.userById(req.params.id);
    if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
    res.json({ user: userPublic(u) });
  } catch (e) { next(e); }
});

app.post('/api/users/:id/block', requireAuth, async (req, res, next) => {
  try {
    if (req.body.blocked === false) await data.unblockUser(req.user.id, req.params.id);
    else await data.blockUser(req.user.id, req.params.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------- chats ---------------- */
app.get('/api/chats', requireAuth, async (req, res, next) => {
  try {
    const list = await data.chatsFor(req.user.id);
    const chats = [];
    for (const c of list) {
      const full = await chatForUser(c.id, req.user.id);
      if (full) chats.push(full);
    }
    chats.sort((a, b) => b.updatedAt - a.updatedAt);
    res.json({ chats });
  } catch (e) { next(e); }
});

app.post('/api/chats', requireAuth, async (req, res, next) => {
  try {
    const type = req.body.type === 'group' ? 'group' : 'direct';
    let ids = Array.isArray(req.body.memberIds) ? req.body.memberIds.filter((x) => x && x !== req.user.id) : [];
    ids = [...new Set(ids)];
    const known = [];
    for (const id of ids) if (await data.userById(id)) known.push(id);
    ids = known;
    if (!ids.length) return res.status(400).json({ error: 'اختار حد تبدأ معاه محادثة' });
    if (type === 'direct') {
      if (ids.length > 1) return res.status(400).json({ error: 'المحادثة الفردية لشخص واحد' });
      const other = ids[0];
      if (await blockedEither(req.user.id, other)) return res.status(403).json({ error: 'مش ممكن تبدأ محادثة مع الشخص ده' });
      const existing = await data.findDirect(req.user.id, other);
      if (existing) {
        await data.addMember(existing.id, req.user.id);
        await data.addMember(existing.id, other);
        return res.json({ chat: await chatForUser(existing.id, req.user.id) });
      }
      const chatId = await data.createChat({ isGroup: false, createdBy: req.user.id });
      await data.addMember(chatId, req.user.id);
      await data.addMember(chatId, other);
      const chat = await chatForUser(chatId, req.user.id);
      emitTo([other], { type: 'chat-new', chat: await chatForUser(chatId, other) });
      return res.json({ chat });
    }
    const title = clampStr(req.body.title || req.body.name, 60).trim() || 'جروب جديد';
    const chatId = await data.createChat({ isGroup: true, title, createdBy: req.user.id });
    await data.addMember(chatId, req.user.id, 'owner');
    for (const id of ids) await data.addMember(chatId, id);
    for (const id of [req.user.id, ...ids]) emitTo([id], { type: 'chat-new', chat: await chatForUser(chatId, id) });
    res.json({ chat: await chatForUser(chatId, req.user.id) });
  } catch (e) { next(e); }
});

app.get('/api/chats/:id', requireAuth, async (req, res, next) => {
  try {
    const chat = await chatForUser(req.params.id, req.user.id);
    if (!chat) return res.status(404).json({ error: 'المحادثة مش موجودة' });
    res.json({ chat });
  } catch (e) { next(e); }
});

app.get('/api/chats/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    const before = req.query.before ? Number(req.query.before) : 0;
    const limit = Math.min(Number(req.query.limit) || 40, 100);
    const rows = await data.messagesPage(chatId, { before: before || undefined, limit });
    const polls = await data.pollsForChat(chatId);
    const games = await data.gamesForChat(chatId);
    const out = [];
    for (const r of rows) {
      const m = await messageOut(r);
      if (polls[r.id]) m.type = 'poll';
      else if (games.has(String(r.body || ''))) m.type = 'game';
      out.push(m);
    }
    res.json({ messages: out });
  } catch (e) { next(e); }
});

const sendHits = new Map();
app.post('/api/chats/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    const rl = Number(getSetting('rateLimit')) || 0;
    if (rl > 0 && req.user.role === 'user') {
      const nowT = Date.now();
      const arr = (sendHits.get(req.user.id) || []).filter((x) => nowT - x < 60000);
      if (arr.length >= rl) return res.status(429).json({ error: 'بتبعت بسرعة — استنى شوية' });
      arr.push(nowT);
      sendHits.set(req.user.id, arr);
    }
    const banned = String(getSetting('bannedWords') || '').split(',').map((w) => w.trim()).filter(Boolean);
    if (banned.length && req.user.role === 'user') {
      const txt = String(req.body.body || '');
      if (banned.some((w) => txt.includes(w))) return res.status(400).json({ error: 'الرسالة فيها كلمة ممنوعة' });
    }
    const chat = await data.chatById(chatId);
    if (!chat) return res.status(404).json({ error: 'المحادثة مش موجودة' });
    if (chat.type === 'direct') {
      const other = (await memberIds(chatId)).find((id) => id !== req.user.id);
      if (other && (await blockedEither(req.user.id, other))) return res.status(403).json({ error: 'مش ممكن تبعت رسالة في المحادثة دي' });
    }
    let type = String(req.body.type || 'text');
    if (!['text', 'image', 'video', 'audio', 'file'].includes(type)) type = 'text';
    // The database's kind check allows 'voice', not 'audio'.
    if (type === 'audio') type = 'voice';
    const body = clampStr(req.body.body, 4000);
    const fileUrl = req.body.fileUrl ? clampStr(req.body.fileUrl, 400) : null;
    if (!body && !fileUrl) return res.status(400).json({ error: 'الرسالة فاضية' });
    if (fileUrl && !/^(\/uploads\/|\/storage\/|https?:\/\/)[a-z0-9._:\/-]+$/i.test(fileUrl)) return res.status(400).json({ error: 'ملف غير صالح' });
    let replyTo = req.body.replyTo || null;
    if (replyTo) {
      const rm = await data.messageById(replyTo);
      if (!rm || rm.chat_id !== chatId) replyTo = null;
    }
    const clientId = clampStr(req.body.clientId, 80).trim() || null;
    if (clientId) {
      const dup = await data.messageByClientId(chatId, req.user.id, clientId);
      if (dup) return res.json({ message: await messageOut(dup), duplicate: true });
    }
    const row = await data.sendMessage({
      chatId, senderId: req.user.id, body, kind: type, mediaPath: fileUrl,
      replyTo, fileName: clampStr(req.body.fileName, 200) || null,
      fileSize: Number(req.body.fileSize) || null, mime: clampStr(req.body.mime, 100) || null,
      clientId,
    });
    if (fileUrl) {
      data.uploadClaim(fileUrl.split('/').pop(), { chatId, ownerId: req.user.id }).catch(() => {});
    }
    const msg = await messageOut(row);
    for (const uid of await memberIds(chatId)) {
      emitTo([uid], { type: 'message', chatId, message: msg });
      if (uid !== req.user.id) notifyUser(uid, chatId, msg, chat).catch(() => {});
    }
    res.json({ message: msg });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/read', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    await data.markRead(chatId, req.user.id);
    await data.markMessagesRead(chatId, req.user.id).catch(() => {});
    // The sender's ticks move to "read" without a refresh.
    const at = Date.now();
    for (const uid of await memberIds(chatId)) {
      if (uid !== req.user.id) emitTo([uid], { type: 'receipts', chatId, userId: req.user.id, at });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function notifyUser(uid, chatId, msg, chat) {
  const members = await data.chatMembers(chatId);
  const m = members.find((x) => x.user_id === uid);
  if (m && (m.muted || m.notify_tone === 'none')) return;
  const chatView = await chatForUser(chatId, uid);
  emitTo([uid], { type: 'notify', chat: chatView, message: msg });
  // The stored notification and the push are written by the database's own
  // trigger on messages (messages_notify -> notifications_push), which fires for
  // every message whatever surface wrote it. Inserting one here as well gave the
  // recipient two rows and two pushes for one message.
}


/* ---------------- presence bridge ----------------
 * The app keeps its online list on the Supabase realtime channel
 * `presence:global`. The site joins the same channel so each surface can see
 * who is on the other, instead of two separate online lists.
 */
const appOnline = new Set();
let presenceSocket = null;
const webPresence = new Map(); // userId -> socket announcing that user

function presenceUrl() {
  return `${process.env.SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${process.env.SUPABASE_SERVICE_ROLE_KEY}&vsn=1.0.0`;
}

function startPresenceReader() {
  if (!process.env.SUPABASE_URL) return;
  presenceSocket = new WebSocket(presenceUrl());
  let ref = 1;
  presenceSocket.on('open', () => {
    presenceSocket.send(JSON.stringify({
      topic: 'realtime:presence:global',
      event: 'phx_join',
      payload: { config: { presence: { key: 'site-reader' } } },
      ref: String(ref++),
    }));
    setInterval(() => {
      if (presenceSocket && presenceSocket.readyState === 1) {
        presenceSocket.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(ref++) }));
      }
    }, 25000).unref?.();
  });
  presenceSocket.on('message', (raw) => {
    let env = null;
    try { env = JSON.parse(String(raw)); } catch (e) { return; }
    if (env.event === 'presence_state' && env.payload) {
      appOnline.clear();
      for (const key of Object.keys(env.payload)) if (key !== 'site-reader') appOnline.add(key);
    } else if (env.event === 'presence_diff' && env.payload) {
      for (const key of Object.keys(env.payload.joins || {})) if (key !== 'site-reader') appOnline.add(key);
      for (const key of Object.keys(env.payload.leaves || {})) appOnline.delete(key);
    }
  });
  presenceSocket.on('close', () => setTimeout(startPresenceReader, 5000));
  presenceSocket.on('error', () => { try { presenceSocket.close(); } catch (e) {} });
}

/** Announce one web user on the app's channel while their socket is open. */
function trackWebUser(userId) {
  if (!process.env.SUPABASE_URL) return;
  if (webPresence.has(userId)) return;
  if (webPresence.size >= 50) return; // a cap, so one server cannot open hundreds of sockets
  const ws = new WebSocket(presenceUrl());
  let ref = 1;
  ws.on('open', () => {
    ws.send(JSON.stringify({
      topic: 'realtime:presence:global',
      event: 'phx_join',
      payload: { config: { presence: { key: userId } } },
      ref: String(ref++),
    }));
  });
  ws.on('message', (raw) => {
    let env = null;
    try { env = JSON.parse(String(raw)); } catch (e) { return; }
    if (env.event === 'phx_reply' && env.payload && env.payload.status === 'ok' && !ws.tracked) {
      ws.tracked = true;
      ws.send(JSON.stringify({
        topic: 'realtime:presence:global',
        event: 'presence',
        payload: { type: 'presence', event: 'track', payload: { uid: userId } },
        ref: String(ref++),
      }));
    }
  });
  ws.on('error', () => { try { ws.close(); } catch (e) {} });
  ws.on('close', () => { webPresence.delete(userId); });
  webPresence.set(userId, ws);
}

function untrackWebUser(userId) {
  const ws = webPresence.get(userId);
  if (!ws) return;
  webPresence.delete(userId);
  try { ws.close(); } catch (e) {}
}

function isOnline(userId) {
  return online.has(userId) || appOnline.has(userId);
}

/* ---------------- websocket ---------------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const online = new Map();

wss.on('connection', async (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const token = url.searchParams.get('token') || (req.headers.cookie || '').match(/sid=([^;]+)/)?.[1];
  let user = null;
  if (token) {
    const s = await data.sessionByToken(sha(decodeURIComponent(token)));
    if (s) user = await data.profileState(s.user_id);
  }
  if (!user) { ws.close(4001, 'auth'); return; }
  ws.userId = user.id;
  if (!online.has(user.id)) online.set(user.id, new Set());
  online.get(user.id).add(ws);
  trackWebUser(user.id);
  emitTo([user.id], { type: 'hello', userId: user.id });
  ws.on('close', () => {
    const set = online.get(user.id);
    if (set) { set.delete(ws); if (!set.size) { online.delete(user.id); untrackWebUser(user.id); } }
  });
  ws.on('message', async (raw) => {
    let m = null;
    try { m = JSON.parse(String(raw)); } catch (e) { return; }
    if (!m) return;
    if (m.type === 'ping') { try { ws.send(JSON.stringify({ type: 'pong' })); } catch (e) {} return; }
    if (m.type === 'typing' && m.chatId) {
      const chatId = String(m.chatId);
      try {
        if (!(await isMember(chatId, user.id))) return;
        const members = await data.chatMembers(chatId);
        const others = members.map((x) => x.user_id).filter((id) => id !== user.id);
        emitTo(others, { type: 'typing', chatId, typing: !!m.typing, name: user.name || '' });
        if (m.typing) publishTyping(chatId, user.id);
      } catch (e) {}
    }
  });
});

/* Publish "typing" on the app's own Realtime topic so an app user sees a site
 * user typing. The app listens on the private broadcast channel `typing:<id>`
 * with payload {uid}; it clears itself on a timer, so only the start is sent. */
async function publishTyping(chatId, uid) {
  try {
    await fetch(`${process.env.SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ messages: [{ topic: `typing:${chatId}`, event: 'typing', payload: { uid }, private: true }] }),
    });
  } catch (e) { /* typing is best-effort */ }
}

function emitTo(userIds, obj) {
  const text = JSON.stringify(obj);
  for (const id of userIds) {
    const set = online.get(id);
    if (!set) continue;
    for (const ws of set) { try { ws.send(text); } catch (e) {} }
  }
}

/* ---------------- realtime relay ----------------
 * One server-side subscription to the shared database, pushed down the sockets
 * this server already holds. A message written by the app therefore appears on
 * the site without the browser asking for anything.
 */
const RT_URL = `${process.env.SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${process.env.SUPABASE_SERVICE_ROLE_KEY}&vsn=1.0.0`;
let rtRef = 1;
let rtSocket = null;
const seenMessages = new Set();
const memberCache = new Map();
async function membersCached(chatId) {
  const hit = memberCache.get(chatId);
  if (hit && Date.now() - hit.t < 30000) return hit.ids;
  const ids = await data.memberIds(chatId);
  memberCache.set(chatId, { ids, t: Date.now() });
  return ids;
}

/** One place that turns a database change into the event the browser expects. */
async function relayChange(table, kind, rec, old) {
  const row = Object.keys(rec).length ? rec : old;
  if (!row) return;

  if (table === 'games') {
    // A game row is a card both surfaces draw and an invitation that can be
    // accepted from either side, so every change goes to the conversation.
    const g = await data.gameById(row.id);
    if (g) await emitGame(g);
    return;
  }

  if (table === 'messages') {
    if (kind === 'INSERT') {
      if (seenMessages.has(row.id)) return;
      seenMessages.add(row.id);
      if (seenMessages.size > 2000) seenMessages.clear();
      const shaped = {
        id: row.id, chat_id: row.conversation_id, sender_id: row.sender_id,
        body: row.body, type: row.kind, file_url: row.media_path, reply_to: row.reply_to,
        deleted: !!row.deleted, forwarded: !!row.forwarded,
        created_at: Date.parse(row.created_at), edited_at: row.edited_at ? Date.parse(row.edited_at) : null,
        read_at: row.read_at || {}, delivered_at: row.delivered_at || {}, delivered_to: row.delivered_to || [],
      };
      const msg = await messageOut(shaped);
      for (const uid of await membersCached(row.conversation_id)) {
        emitTo([uid], { type: 'message', chatId: row.conversation_id, message: msg });
      }
      return;
    }
    // edit, delete, pin, or a receipt landing on the row
    const m = await data.messageById(row.id);
    if (!m) return;
    const msg = await messageOut(m);
    for (const uid of await membersCached(m.chat_id)) {
      emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
    }
    return;
  }

  if (table === 'message_reactions') {
    const m = await data.messageById(row.message_id);
    if (!m) return;
    const msg = await messageOut(m);
    for (const uid of await membersCached(m.chat_id)) {
      emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
    }
    return;
  }

  if (table === 'conversations') {
    for (const uid of await membersCached(row.id)) {
      const view = await chatForUser(row.id, uid);
      if (view) emitTo([uid], { type: 'chat-new', chat: view });
    }
    return;
  }

  if (table === 'conversation_members') {
    const view = await chatForUser(row.conversation_id, row.user_id);
    if (view) emitTo([row.user_id], { type: 'chat-new', chat: view });
    return;
  }

  if (table === 'channel_posts') {
    const subs = await data.channelSubscribers(row.channel_id);
    for (const sub of subs) {
      emitTo([sub.user_id], { type: 'channel-post', channelId: row.channel_id, post: {
        id: row.id, body: row.body, createdAt: row.created_at, views: row.view_count || 0,
      } });
    }
    return;
  }

  if (table === 'channel_subscribers') {
    emitTo([row.user_id], { type: 'channel-sub', channelId: row.channel_id });
    return;
  }

  if (table === 'stories') {
    if (kind === 'INSERT') emitTo([...online.keys()], { type: 'story-new', storyId: row.id, authorId: row.author_id });
    return;
  }

  if (table === 'story_views') {
    emitTo([row.author_id].filter(Boolean), { type: 'story-view', storyId: row.story_id, viewerId: row.viewer_id });
    return;
  }

  if (table === 'notifications') {
    emitTo([row.user_id], { type: 'notification', notification: row });
    return;
  }

  if (table === 'profiles') {
    // Someone changed their name or avatar: every open page updates in place.
    emitTo([...online.keys()], { type: 'user-update', user: userPublic({
      id: row.id, username: row.username, name: row.full_name, avatar: row.avatar_url,
      bio: row.bio, role: row.role, last_seen: row.last_seen_at, hide_last_seen: row.hide_last_seen,
    }) });
    return;
  }

  if (table === 'blocks') {
    for (const uid of [row.blocker_id, row.blocked_id].filter(Boolean)) {
      emitTo([uid], { type: 'block-update', userId: uid === row.blocker_id ? row.blocked_id : row.blocker_id });
    }
  }
}

const RT_TABLES = [
  'messages', 'message_reactions', 'conversation_members', 'conversations',
  'channel_posts', 'channel_subscribers', 'stories', 'story_views',
  'notifications', 'profiles', 'blocks', 'games',
];

function startRealtime() {
  if (!process.env.SUPABASE_URL) return;
  rtSocket = new WebSocket(RT_URL);
  rtSocket.on('open', () => {
    rtSocket.send(JSON.stringify({
      topic: 'realtime:lamma',
      event: 'phx_join',
      payload: {
        config: {
          postgres_changes: RT_TABLES.flatMap((table) => ([
            { event: 'INSERT', schema: 'public', table },
            { event: 'UPDATE', schema: 'public', table },
            { event: 'DELETE', schema: 'public', table },
          ])),
        },
      },
      ref: String(rtRef++),
    }));
    setInterval(() => {
      if (rtSocket && rtSocket.readyState === 1) {
        rtSocket.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(rtRef++) }));
      }
    }, 25000).unref?.();
  });
  rtSocket.on('message', async (raw) => {
    let env = null;
    try { env = JSON.parse(String(raw)); } catch (e) { return; }
    if (!env || env.event !== 'postgres_changes') return;
    const d = env.payload?.data || env.payload || {};
    const rec = d.record || {};
    const old = d.old_record || {};
    const table = d.table || (env.payload?.table);
    try {
      await relayChange(table, d.type || d.eventType || '', rec, old);
    } catch (e) { /* a relay miss must never take the server down */ }
  });
rtSocket.on('close', () => setTimeout(startRealtime, 3000));
  rtSocket.on('error', () => { try { rtSocket.close(); } catch (e) {} });
}


/* ---------------- message actions ---------------- */
app.post('/api/messages/:id/delete', requireAuth, async (req, res, next) => {
  try {
    const row = await data.messageById(req.params.id);
    if (!row) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    const chat = await data.chatById(row.chat_id);
    const canDelete = row.sender_id === req.user.id || (chat && chat.created_by === req.user.id) || req.user.role === 'admin';
    if (!canDelete) return res.status(403).json({ error: 'مش ممكن تحذف الرسالة دي' });
    const updated = await data.updateMessage(row.id, { deleted: true, body: '', media_path: null });
    const msg = await messageOut({ ...row, deleted: true, body: '', file_url: null });
    for (const uid of await memberIds(row.chat_id)) emitTo([uid], { type: 'message-update', chatId: row.chat_id, message: msg });
    res.json({ ok: true, message: msg });
  } catch (e) { next(e); }
});

app.post('/api/messages/:id/forward', requireAuth, async (req, res, next) => {
  try {
    const m = await data.messageById(req.params.id);
    if (!m || m.deleted) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    if (!(await isMember(m.chat_id, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    let ids = Array.isArray(req.body.chatIds) ? [...new Set(req.body.chatIds)] : [];
    const allowed = [];
    for (const cid of ids) if (await isMember(cid, req.user.id)) allowed.push(cid);
    if (!allowed.length) return res.status(400).json({ error: 'اختار محادثة الأول' });
    const out = [];
    for (const cid of allowed) {
      const chat = await data.chatById(cid);
      if (!chat) continue;
      const row = await data.sendMessage({
        chatId: cid, senderId: req.user.id, body: m.body, kind: m.type,
        mediaPath: m.file_url, forwarded: true,
      });
      const msg = await messageOut(row);
      for (const uid of await memberIds(cid)) {
        emitTo([uid], { type: 'message', chatId: cid, message: msg });
        if (uid !== req.user.id) notifyUser(uid, cid, msg, chat).catch(() => {});
      }
      out.push({ chatId: cid, message: msg });
    }
    res.json({ forwarded: out.length, messages: out });
  } catch (e) { next(e); }
});

app.post('/api/messages/:id/react', requireAuth, async (req, res, next) => {
  try {
    const m = await data.messageById(req.params.id);
    if (!m) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    if (!(await isMember(m.chat_id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const emoji = clampStr(req.body.emoji, 8) || '👍';
    const mine = (await data.reactionsFor(m.chat_id)).find((r) => r.message_id === m.id && r.user_id === req.user.id);
    if (mine && mine.emoji === emoji) await data.clearReaction({ messageId: m.id, userId: req.user.id });
    else await data.setReaction({ messageId: m.id, chatId: m.chat_id, userId: req.user.id, emoji });
    const msg = await messageOut(m);
    for (const uid of await memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
    res.json({ ok: true, message: msg });
  } catch (e) { next(e); }
});

app.post('/api/messages/:id/edit', requireAuth, async (req, res, next) => {
  try {
    const m = await data.messageById(req.params.id);
    if (!m) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    if (m.sender_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'مش ممكن تعدل الرسالة دي' });
    const body = clampStr(req.body.body, 4000).trim();
    if (!body) return res.status(400).json({ error: 'الرسالة فاضية' });
    const row = await data.updateMessage(m.id, { body, edited_at: new Date().toISOString() });
    const msg = await messageOut({ ...m, body, edited_at: Date.now() });
    for (const uid of await memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
    res.json({ ok: true, message: msg });
  } catch (e) { next(e); }
});

/* Remind me about this message. The row is the app's own reminder, so it shows
 * up in the app's reminders list as well as here. */
app.post('/api/messages/:id/remind', requireAuth, async (req, res, next) => {
  try {
    const m = await data.messageById(req.params.id);
    if (!m || m.deleted) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    if (!(await isMember(m.chat_id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const minutes = Number(req.body.minutes);
    const atMs = Number(req.body.at);
    let remindAt = null;
    if (atMs && atMs > Date.now() + 60000) remindAt = new Date(atMs);
    else if (minutes > 0 && minutes <= 60 * 24 * 365) remindAt = new Date(Date.now() + minutes * 60000);
    if (!remindAt) return res.status(400).json({ error: 'اختار وقت للتذكير' });
    await data.reminderCreate({
      userId: req.user.id,
      messageId: m.id,
      chatId: m.chat_id,
      preview: clampStr(m.body, 120) || null,
      remindAt: remindAt.toISOString(),
    });
    res.json({ ok: true, remindAt: remindAt.toISOString() });
  } catch (e) { next(e); }
});

app.post('/api/messages/:id/pin', requireAuth, async (req, res, next) => {
  try {
    const m = await data.messageById(req.params.id);
    if (!m) return res.status(404).json({ error: 'الرسالة مش موجودة' });
    if (!(await isMember(m.chat_id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const pin = req.body.pinned !== false;
    await data.updateMessage(m.id, pin ? { pinned_at: new Date().toISOString(), pinned_by: req.user.id } : { pinned_at: null, pinned_by: null });
    const msg = await messageOut(m);
    for (const uid of await memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/chats/:id/pins', requireAuth, async (req, res, next) => {
  try {
    if (!(await isMember(req.params.id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const rows = await data.pinnedMessages(req.params.id);
    const out = [];
    for (const r of rows) out.push(await messageOut(r));
    res.json({ pins: out, messages: out });
  } catch (e) { next(e); }
});

/* ---------------- chat settings ---------------- */
function flagRoute(path, patchOf) {
  app.post(path, requireAuth, async (req, res, next) => {
    try {
      const chatId = req.params.id;
      if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
      await data.setMemberFlags(chatId, req.user.id, patchOf(req.body));
      res.json({ chat: await chatForUser(chatId, req.user.id) });
    } catch (e) { next(e); }
  });
}
flagRoute('/api/chats/:id/mute', (b) => ({ muted: !!b.muted }));
flagRoute('/api/chats/:id/archive', (b) => ({ archived: !!b.archived }));
flagRoute('/api/chats/:id/favorite', (b) => ({ pinned: !!b.favorite }));
flagRoute('/api/chats/:id/notify', (b) => ({ notify_tone: String(b.notify || 'all') }));

app.post('/api/chats/:id/members', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    const chat = await data.chatById(chatId);
    if (!chat || !(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    if (chat.type !== 'group') return res.status(400).json({ error: 'الجروبات بس' });
    const ids = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
    for (const id of ids) if (await data.userById(id)) await data.addMember(chatId, id);
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: await chatForUser(chatId, uid) });
    res.json({ chat: await chatForUser(chatId, req.user.id) });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/info', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    const chat = await data.chatById(chatId);
    if (!chat || !(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    if (chat.type !== 'group') return res.status(400).json({ error: 'ده مش جروب' });
    const members = await data.chatMembers(chatId);
    const mine = members.find((m) => m.user_id === req.user.id) || {};
    if (!(mine.role === 'admin' || mine.role === 'owner' || chat.created_by === req.user.id)) return res.status(403).json({ error: 'التعديل ده للأدمن بس' });
    const title = req.body.title !== undefined ? clampStr(req.body.title, 60).trim() : chat.title;
    if (!title) return res.status(400).json({ error: 'اسم الجروب مطلوب' });
    const patch = { title };
    if (req.body.about !== undefined) patch.web_about = clampStr(req.body.about, 200).trim();
    if (req.body.avatar !== undefined) patch.avatar_path = clampStr(req.body.avatar, 400) || null;
    await data.updateChat(chatId, patch);
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-update', chatId, chat: await chatForUser(chatId, uid) });
    data.adminLog(req.user.id, 'chat-info', chatId, title).catch(() => {});
    res.json({ chat: await chatForUser(chatId, req.user.id) });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/leave', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    await data.removeMember(chatId, req.user.id);
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: await chatForUser(chatId, uid) });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/role', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    const chat = await data.chatById(chatId);
    if (!chat) return res.status(404).json({ error: 'المحادثة مش موجودة' });
    const members = await data.chatMembers(chatId);
    const mine = members.find((m) => m.user_id === req.user.id) || {};
    if (!(mine.role === 'owner' || chat.created_by === req.user.id || req.user.role === 'admin')) return res.status(403).json({ error: 'مش مسموح' });
    const role = req.body.role === 'admin' ? 'admin' : 'member';
    await data.setMemberFlags(chatId, req.body.userId, { role });
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-update', chatId, chat: await chatForUser(chatId, uid) });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/kick', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    const chat = await data.chatById(chatId);
    if (!chat) return res.status(404).json({ error: 'المحادثة مش موجودة' });
    const members = await data.chatMembers(chatId);
    const mine = members.find((m) => m.user_id === req.user.id) || {};
    if (!(mine.role === 'owner' || mine.role === 'admin' || chat.created_by === req.user.id || req.user.role === 'admin')) return res.status(403).json({ error: 'مش مسموح' });
    await data.removeMember(chatId, req.body.userId);
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: await chatForUser(chatId, uid) });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------- search ---------------- */
app.get('/api/search', requireAuth, async (req, res, next) => {
  try {
    const q = clampStr(req.query.q, 60).trim();
    if (!q) return res.json({ messages: [], users: [] });
    const rows = await data.searchMessages(req.user.id, q);
    const messages = [];
    for (const r of rows) {
      const chat = await data.chatById(r.chat_id);
      messages.push({ ...(await messageOut(r)), chatTitle: chat && chat.type === 'group' ? chat.title : null });
    }
    const users = (await data.searchUsers(q, req.user.id)).map(userPublic);
    res.json({ messages, users });
  } catch (e) { next(e); }
});

/* ---------------- notifications ---------------- */
app.get('/api/notifications', requireAuth, async (req, res, next) => {
  try {
    const rows = await data.notificationsFor(req.user.id, 50);
    res.json({
      notifications: rows.map((n) => ({
        id: n.id, user_id: n.user_id, kind: n.type, title: '', body: '',
        chat_id: n.conversation_id, read: n.read ? 1 : 0,
        created_at: Date.parse(n.created_at),
      })),
    });
  } catch (e) { next(e); }
});
app.post('/api/notifications/read', requireAuth, async (req, res, next) => {
  try {
    await data.markNotificationsRead(req.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------- reports ---------------- */
app.post('/api/reports', requireAuth, async (req, res, next) => {
  try {
    const reason = clampStr(req.body.reason, 300).trim() || 'بدون سبب';
    const r = await data.reportCreate({
      reporterId: req.user.id,
      messageId: req.body.messageId || null,
      targetUserId: req.body.userId || null,
      reason,
    });
    res.json({ ok: true, id: r.id });
  } catch (e) { next(e); }
});

/* ---------------- admin ---------------- */
app.get('/api/admin/stats', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const stats = await data.adminStats();
    const everyone = new Set([...online.keys(), ...appOnline]);
    res.json({ ...stats, online: everyone.size, reports: stats.reports });
  } catch (e) { next(e); }
});

app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ users: await data.adminUsers() });
  } catch (e) { next(e); }
});

app.post('/api/admin/users/:id/ban', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const banned = req.body.banned !== false;
    await data.setProfileFlags(req.params.id, {
      is_banned: banned,
      moderation_reason: banned ? clampStr(req.body.reason, 200) : null,
      moderated_at: banned ? new Date().toISOString() : null,
    });
    await data.adminLog(req.user.id, banned ? 'ban' : 'unban', req.params.id, clampStr(req.body.reason, 200)).catch(() => {});
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/admin/users/:id/make-admin', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const role = req.body.role === 'admin' ? 'administrator' : 'user';
    await data.setProfileFlags(req.params.id, { role });
    await data.adminLog(req.user.id, 'role', req.params.id, role).catch(() => {});
    res.json({ ok: true, role });
  } catch (e) { next(e); }
});

app.get('/api/admin/reports', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ reports: await data.reportsList(100) });
  } catch (e) { next(e); }
});

app.post('/api/admin/reports/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await data.reportResolve(req.params.id, { status: req.body.status === 'open' ? 'open' : 'resolved', by: req.user.id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/admin/settings', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ settings: await data.allSettings() });
  } catch (e) { next(e); }
});

app.post('/api/admin/settings', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    for (const [k, v] of Object.entries(body)) await setSetting(k, v);
    await data.adminLog(req.user.id, 'settings', '', Object.keys(body).join(',')).catch(() => {});
    res.json({ ok: true, settings: SETTINGS });
  } catch (e) { next(e); }
});


/* ---------------- invites ---------------- */
app.post('/api/chats/:id/invite', requireAuth, async (req, res, next) => {
  try {
    const chat = await data.chatById(req.params.id);
    if (!chat || chat.type !== 'group') return res.status(400).json({ error: 'الجروبات بس' });
    if (!(await isMember(req.params.id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    let code = chat.invite_code;
    if (!code) {
      code = crypto.randomBytes(6).toString('hex');
      await data.updateChat(req.params.id, { invite_code: code });
    }
    res.json({ code, link: '/?join=' + code });
  } catch (e) { next(e); }
});

app.post('/api/join', requireAuth, async (req, res, next) => {
  try {
    const code = clampStr(req.body.code, 40).trim();
    const chat = await data.chatByInvite(code);
    if (!chat) return res.status(404).json({ error: 'لينك الدعوة مش صحيح' });
    if (!(await isMember(chat.id, req.user.id))) {
      await data.addMember(chat.id, req.user.id);
      for (const uid of await memberIds(chat.id)) emitTo([uid], { type: 'chat-new', chat: await chatForUser(chat.id, uid) });
    }
    res.json({ chat: await chatForUser(chat.id, req.user.id) });
  } catch (e) { next(e); }
});

/* ---------------- polls ---------------- */
app.post('/api/chats/:id/poll', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const question = clampStr(req.body.question, 200).trim();
    const options = (Array.isArray(req.body.options) ? req.body.options : [])
      .map((o) => clampStr(o, 80).trim()).filter(Boolean).slice(0, 10);
    if (!question || options.length < 2) return res.status(400).json({ error: 'اكتب سؤال واختيارين على الأقل' });
    // the app has no poll kind, so the message is text and the poll row carries the
    // options; the site marks it as a poll when it renders
    const row = await data.sendMessage({ chatId, senderId: req.user.id, body: question, kind: 'text' });
    await data.pollCreate({
      chatId, messageId: row.id, question, options, multi: !!req.body.multi, createdBy: req.user.id,
    });
    const msg = { ...(await messageOut(row)), type: 'poll' };
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'message', chatId, message: msg });
    res.json({ message: msg });
  } catch (e) { next(e); }
});

app.post('/api/polls/:id/vote', requireAuth, async (req, res, next) => {
  try {
    const poll = await data.pollById(req.params.id);
    if (!poll) return res.status(404).json({ error: 'الاستطلاع مش موجود' });
    if (!(await isMember(poll.chat_id, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    await data.pollVote({ pollId: poll.id, userId: req.user.id, opt: Number(req.body.opt) || 0 });
    const m = await data.messageById(poll.message_id);
    const msg = m ? await messageOut(m) : null;
    if (msg) for (const uid of await memberIds(poll.chat_id)) emitTo([uid], { type: 'message-update', chatId: poll.chat_id, message: msg });
    res.json({ message: msg });
  } catch (e) { next(e); }
});

/* ---------------- scheduled sends ---------------- */
app.post('/api/chats/:id/schedule', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const body = clampStr(req.body.body, 4000).trim();
    const sendAt = Number(req.body.sendAt);
    if (!body) return res.status(400).json({ error: 'الرسالة فاضية' });
    if (!sendAt || sendAt < nowMs() + 30000) return res.status(400).json({ error: 'اختار وقت بعد ٣٠ ثانية على الأقل' });
    await data.scheduledCreate({ chatId, senderId: req.user.id, body, sendAt });
    res.json({ ok: true, sendAt });
  } catch (e) { next(e); }
});

app.get('/api/scheduled', requireAuth, async (req, res, next) => {
  try {
    const rows = await data.scheduledFor(req.user.id);
    res.json({
      scheduled: rows.map((s) => ({
        id: s.id, chat_id: s.chat_id, sender_id: s.sender_id, body: s.body,
        send_at: s.send_at, sent: s.sent, title: s.title, type: s.type,
      })),
    });
  } catch (e) { next(e); }
});

async function dispatchScheduled() {
  try {
    for (const s of await data.scheduledDue(Date.now())) {
      if (!(await isMember(s.chat_id, s.sender_id))) { await data.scheduledMark(s.id, 2); continue; }
      const row = await data.sendMessage({ chatId: s.chat_id, senderId: s.sender_id, body: s.body, kind: 'text' });
      await data.scheduledMark(s.id, 1);
      const msg = await messageOut(row);
      const chat = await data.chatById(s.chat_id);
      for (const uid of await memberIds(s.chat_id)) {
        emitTo([uid], { type: 'message', chatId: s.chat_id, message: msg });
        if (uid !== s.sender_id) notifyUser(uid, s.chat_id, msg, chat).catch(() => {});
      }
    }
  } catch (e) { console.error('[schedule]', e.message); }
}

/* ---------------- folders ---------------- */
app.get('/api/folders', requireAuth, async (req, res, next) => {
  try {
    const rows = await data.foldersFor(req.user.id);
    res.json({ folders: rows.map((f) => ({ id: f.id, name: f.name, emoji: f.emoji, chatIds: JSON.parse(f.chat_ids || '[]') })) });
  } catch (e) { next(e); }
});

app.post('/api/folders', requireAuth, async (req, res, next) => {
  try {
    const name = clampStr(req.body.name, 40).trim();
    if (!name) return res.status(400).json({ error: 'اكتب اسم المجلد' });
    const f = await data.folderCreate({
      userId: req.user.id, name, emoji: clampStr(req.body.emoji, 8),
      chatIds: (Array.isArray(req.body.chatIds) ? req.body.chatIds : []).slice(0, 200),
    });
    res.json({ folder: { id: f.id, name: f.name, emoji: f.emoji, chatIds: JSON.parse(f.chat_ids || '[]') } });
  } catch (e) { next(e); }
});

app.post('/api/folders/:id', requireAuth, async (req, res, next) => {
  try {
    const f = await data.folderUpdate(req.params.id, req.user.id, {
      name: req.body.name !== undefined ? clampStr(req.body.name, 40).trim() : undefined,
      emoji: req.body.emoji !== undefined ? clampStr(req.body.emoji, 8) : undefined,
      chatIds: Array.isArray(req.body.chatIds) ? req.body.chatIds.slice(0, 200) : undefined,
    });
    if (!f) return res.status(404).json({ error: 'المجلد مش موجود' });
    res.json({ folder: { id: f.id, name: f.name, emoji: f.emoji, chatIds: JSON.parse(f.chat_ids || '[]') } });
  } catch (e) { next(e); }
});

app.post('/api/folders/:id/delete', requireAuth, async (req, res, next) => {
  try {
    await data.folderDelete(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------- stories ---------------- */
app.post('/api/stories', requireAuth, async (req, res, next) => {
  try {
    const url = clampStr(req.body.mediaUrl, 400);
    if (!/^(\/uploads\/|\/storage\/|https?:\/\/)[a-z0-9._:\/-]+$/i.test(url)) return res.status(400).json({ error: 'ارفع صورة أو فيديو الأول' });
    const s = await data.storyCreate({
      userId: req.user.id, mediaUrl: url, caption: clampStr(req.body.caption, 200),
      expiresAt: Date.now() + 24 * 3600 * 1000,
    });
    res.json({ id: s.id });
  } catch (e) { next(e); }
});

app.get('/api/stories', requireAuth, async (req, res, next) => {
  try {
    const list = await data.storiesActive(req.user.id);
    const byUser = {};
    for (const s of list) {
      byUser[s.user_id] = byUser[s.user_id] || { user: { id: s.user_id, name: s.name, avatar: s.avatar }, items: [] };
      byUser[s.user_id].items.push({ id: s.id, url: s.media_url, type: s.media_type, caption: s.caption, createdAt: s.created_at, seen: !!s.seen });
    }
    res.json({ stories: Object.values(byUser) });
  } catch (e) { next(e); }
});

app.post('/api/stories/:id/view', requireAuth, async (req, res, next) => {
  try {
    await data.storyView(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/stories/:id/views', requireAuth, async (req, res, next) => {
  try {
    const st = await data.storyById(req.params.id);
    if (!st || st.user_id !== req.user.id) return res.status(403).json({ error: 'مش مسموح' });
    const viewers = await data.storyViewers(st.id);
    res.json({ viewers: viewers.map((v) => v.name) });
  } catch (e) { next(e); }
});

app.post('/api/stories/:id/delete', requireAuth, async (req, res, next) => {
  try {
    const st = await data.storyById(req.params.id);
    if (!st || (st.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(403).json({ error: 'مش مسموح' });
    await data.storyHide(st.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------------- broadcast ---------------- */
app.post('/api/admin/broadcast', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const text = clampStr(req.body.body || req.body.message, 300).trim();
    if (!text) return res.status(400).json({ error: 'اكتب الرسالة' });
    const ids = await data.allUserIds();
    for (const id of ids) await data.notify(id, { type: 'broadcast', title: text });
    res.json({ ok: true, sent: ids.length });
  } catch (e) { next(e); }
});


/* ---------------- uploads ----------------
 * Files live on Cloudinary, the same cloud and unsigned preset the app uses.
 * The row in web_uploads is only the ownership record.
 */
const CLD_CLOUD = process.env.CLOUDINARY_CLOUD_NAME || 'jqx6rf3f';
const CLD_PRESET = process.env.CLOUDINARY_UPLOAD_PRESET || 'lamma_unsigned';
const ALLOWED_MIME = /^(image\/|video\/|audio\/|application\/pdf|application\/zip|application\/x-zip|application\/msword|application\/vnd\.|text\/plain|application\/octet-stream)/i;
const uploadMw = multer({ dest: os.tmpdir(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

app.post('/api/upload', requireAuth, (req, res) => {
  uploadMw.single('file')(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'الملف أكبر من ٢٥ ميجا' : 'مشكلة في رفع الملف' });
      if (!req.file) return res.status(400).json({ error: 'مفيش ملف' });
      if (!ALLOWED_MIME.test(req.file.mimetype || '')) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'نوع الملف مش مدعوم' });
      }
      if (!req.file.size) { fs.unlink(req.file.path, () => {}); return res.status(400).json({ error: 'الملف فاضي' }); }
      const isImage = /^image\//i.test(req.file.mimetype || '');
      if (isImage && req.file.size > 10 * 1024 * 1024) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({ error: 'الصورة أكبر من ١٠ ميجا، صغّرها وجرب تاني' });
      }
      const name = Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + (path.extname(req.file.originalname || '') || '').toLowerCase().slice(0, 10);
      const form = new FormData();
      form.append('upload_preset', CLD_PRESET);
      form.append('public_id', 'chatapp/' + name.replace(/\.[^.]+$/, ''));
      form.append('file', new Blob([fs.readFileSync(req.file.path)], { type: req.file.mimetype || 'application/octet-stream' }), name);
      const up = await fetch(`https://api.cloudinary.com/v1_1/${CLD_CLOUD}/auto/upload`, { method: 'POST', body: form });
      fs.unlink(req.file.path, () => {});
      if (!up.ok) {
        const txt = await up.text().catch(() => '');
        console.error('[cloudinary]', up.status, txt.slice(0, 160));
        return res.status(502).json({ error: 'الرفع فشل، جرب تاني' });
      }
      const out = await up.json();
      await data.uploadAdd({
        name, ownerId: req.user.id, publicId: out.public_id,
        resourceType: out.resource_type, mime: req.file.mimetype, size: req.file.size, url: out.secure_url,
      });
      res.json({ url: out.secure_url, name: req.file.originalname || name, size: req.file.size, mime: req.file.mimetype });
    } catch (e) {
      console.error('[upload]', e.message);
      res.status(500).json({ error: 'الرفع فشل، جرب تاني' });
    }
  });
});

/* Old links: /uploads/<name> keeps working, pointed at where the file now lives. */
app.get('/uploads/:name', async (req, res, next) => {
  try {
    const u = await data.uploadByName(req.params.name);
    if (u && u.url) return res.redirect(302, u.url);
    return res.status(404).json({ error: 'الملف مش موجود', name: req.params.name });
  } catch (e) { next(e); }
});


/* ---------------- small remaining pages ---------------- */
app.get('/healthz', (req, res) => res.json({ ok: true, store: 'supabase', up: Math.round(process.uptime()) }));

app.get('/api/pages', (req, res) => res.json({
  terms: getSetting('terms'), privacy: getSetting('privacy'), maintenance: getSetting('maintenance') === '1',
}));

app.get('/api/blocks', requireAuth, async (req, res, next) => {
  try {
    res.json({ blocked: (await data.blockedUsers(req.user.id)).map(userPublic) });
  } catch (e) { next(e); }
});

app.post('/api/me/privacy', requireAuth, async (req, res, next) => {
  try {
    const patch = {};
    if (req.body.hideLastSeen !== undefined) patch.hide_last_seen = !!req.body.hideLastSeen;
    if (req.body.hideRead !== undefined) patch.hide_read_receipts = !!req.body.hideRead;
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'مفيش تغيير' });
    await data.updateProfile(req.user.id, patch);
    invalidateUser(req.user.id);
    const u = await getUser(req.user.id);
    emitTo([req.user.id], { type: 'user', user: userPublic(u) });
    res.json({ ok: true, user: userPublic(u) });
  } catch (e) { next(e); }
});

app.post('/api/me/status', requireAuth, async (req, res, next) => {
  try {
    const about = clampStr(req.body.about, 120);
    await data.updateProfile(req.user.id, { bio: about });
    invalidateUser(req.user.id);
    const u = userPublic(await getUser(req.user.id));
    emitTo([req.user.id], { type: 'user', user: u });
    res.json({ user: u });
  } catch (e) { next(e); }
});

app.post('/api/me/password', requireAuth, async (req, res, next) => {
  try {
    const oldPass = String(req.body.oldPassword || '');
    const newPass = String(req.body.newPassword || '');
    if (newPass.length < 6) return res.status(400).json({ error: 'الباسورد الجديد لازم ٦ حروف على الأقل' });
    const email = await data.emailForLogin(req.user.username);
    const ok = await data.signInWithPassword(email, oldPass);
    if (!ok) return res.status(400).json({ error: 'الباسورد القديم غلط' });
    await data.setPassword(req.user.id, newPass);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/chats/:id/disappear', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    const chat = await data.chatById(chatId);
    if (!chat || !(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const secs = Math.max(0, Math.min(Number(req.body.seconds) || 0, 7 * 24 * 3600));
    await data.updateChat(chatId, { disappear_seconds: secs });
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'chat-update', chatId, chat: await chatForUser(chatId, uid) });
    res.json({ chat: await chatForUser(chatId, req.user.id) });
  } catch (e) { next(e); }
});

app.get('/api/chats/:id/export', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const rows = await data.messagesPage(chatId, { limit: 100 });
    const out = [];
    for (const r of rows) out.push(await messageOut(r));
    res.setHeader('Content-Disposition', `attachment; filename="chat-${chatId}.json"`);
    res.json({ chat: await chatForUser(chatId, req.user.id), messages: out });
  } catch (e) { next(e); }
});

/* push: the browser subscription and the app token are stored; delivery is the
   same web-push/FCM path the site already used and is not changed here */
app.get('/api/push/key', (req, res) => res.json({ key: getSetting('vapidPublic') || '' }));

app.post('/api/push/device', requireAuth, async (req, res, next) => {
  try {
    const token = clampStr(req.body.token, 400);
    if (!token) return res.status(400).json({ error: 'مفيش توكن' });
    await data.pushDeviceSave({ token, userId: req.user.id, platform: clampStr(req.body.platform, 20) || 'web' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/push/subscribe', requireAuth, async (req, res, next) => {
  try {
    const sub = req.body.subscription || req.body;
    const endpoint = clampStr(sub.endpoint, 600);
    const keys = sub.keys || {};
    if (!endpoint || !keys.p256dh || !keys.auth) return res.status(400).json({ error: 'اشتراك غير مكتمل' });
    await data.pushSubSave({ userId: req.user.id, endpoint, p256dh: clampStr(keys.p256dh, 200), auth: clampStr(keys.auth, 100) });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* A test notification for the person asking: it goes through the same
   dispatcher the database trigger calls, so what it returns is what a real
   notification does for this account, on every surface it has. */
app.post('/api/push/test', requireAuth, async (req, res, next) => {
  try {
    if (!rateLimit('pushtest:' + req.user.id, 5, 60 * 1000)) return res.status(429).json({ error: 'استنى شوية وجرب تاني' });
    const cfg = await data.pushConfig();
    if (!cfg.url || !cfg.secret) return res.status(400).json({ error: 'إعدادات الإشعارات مش مظبوطة على السيرفر' });
    const r = await fetch(cfg.url + '/functions/v1/send-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-push-secret': cfg.secret,
        Authorization: 'Bearer ' + cfg.anon,
      },
      body: JSON.stringify({
        user_id: req.user.id,
        record: { type: 'push_test' },
        data: { type: 'push_test', preview: 'الإشعارات شغالة على المتصفح ده' },
      }),
    });
    const j = await r.json().catch(function () { return {}; });
    res.json(Object.assign({ ok: r.ok }, j));
  } catch (e) { next(e); }
});

/* Delivered receipts. Two callers: an open page after it received a message,
   and the service worker after a push, which is the case where the tab is
   closed. Both are the recipient proving itself with its own session. */
app.post('/api/chats/:id/delivered', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    await data.markMessagesDelivered(chatId, req.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/push/ack', requireAuth, async (req, res, next) => {
  try {
    const id = String(req.body.messageId || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'message id مطلوب' });
    await data.ackMessageDelivered(id, req.user.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.get('/api/admin/log', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ log: await data.adminLogList(200) });
  } catch (e) { next(e); }
});


/* ---------------- admin: one user ---------------- */
app.get('/api/admin/users/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const d = await data.adminUserDetail(req.params.id);
    if (!d) return res.status(404).json({ error: 'المستخدم مش موجود' });
    const recent = [];
    for (const r of d.recent) recent.push(await messageOut(r));
    res.json({
      user: {
        id: d.user.id, username: d.user.username, name: d.user.full_name, email: '',
        bio: d.user.bio || '', avatar: d.user.avatar_url || null, role: d.user.role,
        perms: '', banned: !!d.user.is_banned, banReason: d.user.moderation_reason || '',
        createdAt: d.user.created_at ? Date.parse(d.user.created_at) : 0,
        lastSeen: d.user.last_seen_at ? Date.parse(d.user.last_seen_at) : 0,
        lastLogin: d.user.last_seen_at ? Date.parse(d.user.last_seen_at) : 0,
      },
      stats: d.stats,
      devices: d.devices,
      recent,
      attachments: d.attachments,
    });
  } catch (e) { next(e); }
});

app.post('/api/admin/users/:id/reset-password', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const p = await data.profileState(req.params.id);
    if (!p) return res.status(404).json({ error: 'المستخدم مش موجود' });
    const isAdmin = ['administrator', 'super_administrator'].includes(p.role);
    if (isAdmin && p.id !== req.user.id) return res.status(403).json({ error: 'مش ممكن تعيد تعيين باسورد أدمن تاني' });
    const tmp = 'tmp-' + crypto.randomBytes(4).toString('hex');
    await data.setPassword(p.id, tmp);
    // sign that person out everywhere, as the old site did
    const sessions = await data.sessionsForUser(p.id);
    for (const s of sessions) await data.sessionDestroy(s.token);
    await data.adminLog(req.user.id, 'reset-password', p.id, '').catch(() => {});
    res.json({ password: tmp });
  } catch (e) { next(e); }
});

// Delete follows the agreed rule: the profile is marked deleted and suspended, the
// person's own rows are cleared, messages and memberships stay so nobody loses history.
app.post('/api/admin/users/:id/delete', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const p = await data.profileState(req.params.id);
    if (!p) return res.status(404).json({ error: 'المستخدم مش موجود' });
    if (p.id === req.user.id) return res.status(400).json({ error: 'مش ممكن تحذف نفسك' });
    if (['administrator', 'super_administrator'].includes(p.role)) return res.status(403).json({ error: 'مش ممكن تحذف أدمن' });
    await data.purgeUser(p.id);
    await data.adminLog(req.user.id, 'delete-user', p.id, p.username || '').catch(() => {});
    res.json({ ok: true, soft: true });
  } catch (e) { next(e); }
});

app.post('/api/admin/users/:id/role', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const role = ['user', 'moderator', 'administrator', 'super_administrator'].includes(req.body.role) ? req.body.role : 'user';
    if (req.user.role === 'admin' && role === 'super_administrator') {
      const me = await data.profileState(req.user.id);
      if (!me || me.role !== 'super_administrator') return res.status(403).json({ error: 'ده للسوبر أدمن بس' });
    }
    await data.setProfileFlags(req.params.id, { role });
    await data.adminLog(req.user.id, 'role', req.params.id, role).catch(() => {});
    res.json({ ok: true, role });
  } catch (e) { next(e); }
});

app.post('/api/admin/reports/:id/decision', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    await data.reportResolve(req.params.id, {
      status: req.body.status === 'dismissed' ? 'dismissed' : 'resolved',
      by: req.user.id, note: clampStr(req.body.note, 300) || null,
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});


/* ---------------- games ----------------
 * Same two kinds the app plays, same state object, same table, so a game started
 * on either surface is the same game.
 */
const XO_LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const GAME_LETTERS = ['أ','ب','ت','ج','ح','خ','د','ر','س','ش','ص','ط','ع','ف','ق','ك','ل','م','ن','هـ','و','ي'];
const GAME_CATS = ['اسم', 'حيوان', 'نبات', 'جماد', 'بلاد'];

function normAr(s) {
  return String(s || '').trim().toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}
function xoWinner(board) {
  for (const [a, b, c] of XO_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { symbol: board[a], line: [a, b, c] };
  }
  return board.every(Boolean) ? { symbol: null, line: null } : null;
}
function newGameState(kind, userId, name) {
  if (kind === 'xo') {
    return { board: new Array(9).fill(null), players: [{ id: userId, name, symbol: 'X' }], turn: null, status: 'waiting', winner: null, line: null, invitedBy: userId, invitedAt: nowMs() };
  }
  return {
    letter: GAME_LETTERS[Math.floor(Math.random() * GAME_LETTERS.length)],
    categories: GAME_CATS.slice(), round: 1, maxRounds: 3, endsAt: 0, reviewEndsAt: 0, reviews: {},
    answers: {}, scores: { [userId]: 0 }, players: [{ id: userId, name }],
    status: 'waiting', lastRound: null, invitedBy: userId, invitedAt: nowMs(),
  };
}
function scoreRound(state) {
  const norm = {};
  for (const p of state.players) {
    const a = state.answers[p.id] || {};
    norm[p.id] = {};
    for (const c of state.categories) norm[p.id][c] = normAr(a[c]);
  }
  const otherOf = (id) => state.players.find((p) => p.id !== id);
  const marked = (ownerId, cat) => {
    const other = otherOf(ownerId);
    const rev = other && state.reviews ? state.reviews[other.id] : null;
    return !!(rev && rev.marks && rev.marks[cat] === true);
  };
  const detail = {};
  for (const c of state.categories) {
    const [p1, p2] = state.players.map((p) => p.id);
    const a1 = norm[p1] ? norm[p1][c] : '';
    const a2 = p2 && norm[p2] ? norm[p2][c] : '';
    const valid1 = a1 && a1.startsWith(normAr(state.letter)) && marked(p1, c);
    const valid2 = a2 && a2.startsWith(normAr(state.letter)) && marked(p2, c);
    let s1 = 0, s2 = 0;
    if (valid1 && valid2 && a1 === a2) { s1 = 0; s2 = 0; }
    else { if (valid1) s1 = 10; if (valid2) s2 = 10; }
    state.scores[p1] = (state.scores[p1] || 0) + s1;
    if (p2) state.scores[p2] = (state.scores[p2] || 0) + s2;
    detail[c] = {
      [p1]: { answer: (state.answers[p1] || {})[c] || '', score: s1, ok: !!valid1 },
      ...(p2 ? { [p2]: { answer: (state.answers[p2] || {})[c] || '', score: s2, ok: !!valid2 } } : {}),
    };
  }
  state.lastRound = { letter: state.letter, detail };
  state.status = 'scoring';
  state.endsAt = 0;
  state.reviewEndsAt = 0;
  return state;
}

/* A game is a message whose body is the game's id. The chat list must not show
   that id as the last thing said, so the row is labelled as a game. */
const ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function lastMessageOut(last) {
  if (!last) return null;
  const out = await messageOut(last);
  const body = String(out.body || '');
  if (ID_SHAPE.test(body)) {
    const g = await data.gameById(body);
    if (g) out.type = 'game';
  }
  return out;
}

async function emitGame(g) {
  for (const uid of await membersCached(g.chatId)) emitTo([uid], { type: 'game', chatId: g.chatId, game: g });
}

app.post('/api/chats/:id/games', requireAuth, async (req, res, next) => {
  try {
    const chatId = req.params.id;
    if (!(await isMember(chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو في المحادثة' });
    const kind = req.body.kind === 'categories' ? 'categories' : 'xo';
    const state = newGameState(kind, req.user.id, req.user.name);
    const g = await data.gameCreate({ chatId, kind, state, createdBy: req.user.id });
    const row = await data.sendMessage({ chatId, senderId: req.user.id, body: g.id, kind: 'text' });
    const msg = { ...(await messageOut(row)), type: 'game' };
    for (const uid of await memberIds(chatId)) emitTo([uid], { type: 'message', chatId, message: msg });
    await emitGame(g);
    res.json({ game: g, message: msg });
  } catch (e) { next(e); }
});

app.post('/api/games/:id/accept', requireAuth, async (req, res, next) => {
  try {
    const g = await data.gameById(req.params.id);
    if (!g) return res.status(404).json({ error: 'اللعبة مش موجودة' });
    if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    await data.gameAccept(g.id, req.user.id);
    const fresh = await data.gameById(g.id);
    await emitGame(fresh);
    res.json({ game: fresh });
  } catch (e) { next(e); }
});

app.post('/api/games/:id/decline', requireAuth, async (req, res, next) => {
  try {
    const g = await data.gameById(req.params.id);
    if (!g) return res.status(404).json({ error: 'اللعبة مش موجودة' });
    if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    await data.gameDecline(g.id, req.user.id);
    const fresh = await data.gameById(g.id);
    await emitGame(fresh);
    res.json({ game: fresh });
  } catch (e) { next(e); }
});

app.get('/api/games/:id', requireAuth, async (req, res, next) => {
  try {
    let g = await data.gameById(req.params.id);
    if (!g) return res.status(404).json({ error: 'اللعبة مش موجودة' });
    if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const st = g.state;
    if (g.kind === 'categories' && st.status === 'answering' && st.endsAt && nowMs() > st.endsAt) {
      st.status = 'review';
      st.reviews = {};
      st.reviewEndsAt = nowMs() + 45000;
      st.endsAt = 0;
      st.stoppedBy = null;
      g = await data.gameSaveState(g.id, st);
    }
    if (g.kind === 'categories' && st.status === 'review' && st.reviewEndsAt && nowMs() > st.reviewEndsAt) {
      g = await data.gameSaveState(g.id, scoreRound(st));
    }
    res.json({ game: g });
  } catch (e) { next(e); }
});

app.post('/api/games/:id/join', requireAuth, async (req, res, next) => {
  try {
    const g = await data.gameById(req.params.id);
    if (g && (g.state || {}).status === 'waiting') {
      if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
      await data.gameAccept(g.id, req.user.id);
      const fresh = await data.gameById(g.id);
      await emitGame(fresh);
      return res.json({ game: fresh });
    }
    if (!g) return res.status(404).json({ error: 'اللعبة مش موجودة' });
    if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    const st = g.state;
    if (st.players.some((p) => p.id === req.user.id)) return res.json({ game: g });
    if (st.players.length >= 2) return res.status(400).json({ error: 'اللعبة كاملة' });
    if (g.kind === 'xo') {
      st.players.push({ id: req.user.id, name: req.user.name, symbol: 'O' });
      st.status = 'playing';
      st.turn = st.players[0].id;
    } else {
      st.players.push({ id: req.user.id, name: req.user.name });
      st.scores[req.user.id] = st.scores[req.user.id] || 0;
      st.status = 'answering';
      st.endsAt = nowMs() + 60000;
    }
    const saved = await data.gameSaveState(g.id, st);
    await emitGame(saved);
    res.json({ game: saved });
  } catch (e) { next(e); }
});

app.post('/api/games/:id/move', requireAuth, async (req, res, next) => {
  try {
    const g = await data.gameById(req.params.id);
    if (!g) return res.status(404).json({ error: 'اللعبة مش موجودة' });
    if (!(await isMember(g.chatId, req.user.id))) return res.status(403).json({ error: 'مش عضو' });
    let st = g.state;
    const action = String(req.body.action || 'move');
    const save = async () => { const s = await data.gameSaveState(g.id, st); await emitGame(s); return s; };

    if (g.kind === 'xo') {
      if (st.status !== 'playing') return res.status(400).json({ error: 'اللعبة مش شغالة' });
      if (st.turn !== req.user.id) return res.status(400).json({ error: 'مش دورك' });
      const i = Number(req.body.index);
      if (!(i >= 0 && i <= 8)) return res.status(400).json({ error: 'مكان غلط' });
      if (st.board[i]) return res.status(400).json({ error: 'المكان مشغول' });
      const me = st.players.find((p) => p.id === req.user.id);
      st.board[i] = me.symbol;
      const w = xoWinner(st.board);
      if (w) {
        st.status = w.symbol ? 'won' : 'draw';
        st.winner = w.symbol || null;
        st.line = w.line || null;
      } else {
        st.turn = st.players.find((p) => p.id !== req.user.id).id;
      }
      return res.json({ game: await save() });
    }

    if (action === 'submit') {
      if (st.status !== 'answering') return res.status(400).json({ error: 'الجولة مش مفتوحة' });
      const answers = req.body.answers || {};
      const mine = {};
      for (const c of st.categories) mine[c] = clampStr(answers[c], 40);
      st.answers[req.user.id] = mine;
      const stopped = req.body.stop === true;
      const everyone = st.players.every((p) => st.answers[p.id]);
      if (stopped || everyone) {
        st.status = 'review';
        st.reviews = {};
        st.reviewEndsAt = nowMs() + 45000;
        st.endsAt = 0;
        st.stoppedBy = stopped ? req.user.id : null;
      }
      return res.json({ game: await save() });
    }
    if (action === 'review') {
      if (st.status !== 'review') return res.status(400).json({ error: 'المراجعة مش مفتوحة' });
      const other = st.players.find((p) => p.id !== req.user.id);
      if (!other) return res.status(400).json({ error: 'مفيش لاعب تاني' });
      const marks = req.body.marks || {};
      const clean = {};
      for (const c of st.categories) clean[c] = marks[c] === true;
      st.reviews = st.reviews || {};
      st.reviews[req.user.id] = { target: other.id, marks: clean };
      const all = st.players.every((p) => st.reviews[p.id]);
      if (all) st = scoreRound(st);
      return res.json({ game: await save() });
    }
    if (action === 'next') {
      if (st.status !== 'scoring') return res.status(400).json({ error: 'لسه فيه حد ماسلمش' });
      if (st.round >= st.maxRounds) { st.status = 'done'; return res.json({ game: await save() }); }
      st.round += 1;
      st.letter = GAME_LETTERS[Math.floor(Math.random() * GAME_LETTERS.length)];
      st.answers = {};
      st.status = 'answering';
      st.endsAt = nowMs() + 60000;
      st.lastRound = st.lastRound || null;
      return res.json({ game: await save() });
    }
    res.status(400).json({ error: 'حركة غير معروفة' });
  } catch (e) { next(e); }
});


/* ---------------- advanced search ---------------- */
app.get('/api/search/advanced', requireAuth, async (req, res, next) => {
  try {
    const rows = await data.searchMessagesAdvanced(req.user.id, {
      q: clampStr(req.query.q, 80).trim(),
      from: Number(req.query.from) || 0,
      to: Number(req.query.to) || 0,
      type: clampStr(req.query.type, 12),
      sender: clampStr(req.query.sender, 64) || '',
      chatId: clampStr(req.query.chatId, 64) || '',
    });
    const out = [];
    for (const r of rows) {
      const chat = await data.chatById(r.chat_id);
      out.push({ ...(await messageOut(r)), chatTitle: chat ? (chat.type === 'direct' ? 'محادثة' : chat.title) : null });
    }
    res.json({ messages: out });
  } catch (e) { next(e); }
});

/* ---------------- channels ---------------- */
/* Channels use the app's model: a channel row, its admins and subscribers, and
 * posts. The site reads and writes those tables, so a channel exists on both
 * surfaces instead of being a private conversation on the web only. */
async function channelView(c, viewerId) {
  const [subs, admins] = await Promise.all([data.channelSubscribers(c.id), data.channelAdmins(c.id)]);
  return {
    id: c.id,
    title: c.name,
    handle: c.username || '',
    about: c.description || '',
    members: subs.length,
    joined: subs.some((x) => x.user_id === viewerId),
    admin: admins.some((x) => x.user_id === viewerId) || c.owner_id === viewerId,
    ownerId: c.owner_id,
    createdAt: c.created_at,
  };
}

app.get('/api/channels', requireAuth, async (req, res, next) => {
  try {
    const list = await data.channelsList(60);
    const channels = [];
    for (const c of list) channels.push(await channelView(c, req.user.id));
    res.json({ channels });
  } catch (e) { next(e); }
});

app.post('/api/channels', requireAuth, async (req, res, next) => {
  try {
    const name = clampStr(req.body.title, 60).trim();
    let username = clampStr(req.body.handle, 30).trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!name) return res.status(400).json({ error: 'اسم القناة مطلوب' });
    if (username && (await data.channelByUsername(username))) return res.status(409).json({ error: 'الاسم ده محجوز' });
    const c = await data.channelCreate({
      ownerId: req.user.id, name, description: clampStr(req.body.about, 200), username: username || null,
    });
    await data.channelMakeAdmin(c.id, req.user.id);
    await data.channelSubscribe(c.id, req.user.id);
    res.json({ channel: await channelView(c, req.user.id) });
  } catch (e) { next(e); }
});

app.get('/api/channels/:id/posts', requireAuth, async (req, res, next) => {
  try {
    const c = await data.channelById(req.params.id);
    if (!c) return res.status(404).json({ error: 'القناة مش موجودة' });
    const posts = (await data.channelPosts(c.id, 100)).map((p) => ({
      id: p.id, body: p.body, createdAt: p.created_at, views: p.view_count || 0,
    }));
    res.json({ channel: await channelView(c, req.user.id), posts });
  } catch (e) { next(e); }
});

app.post('/api/channels/:id/posts', requireAuth, async (req, res, next) => {
  try {
    const c = await data.channelById(req.params.id);
    if (!c) return res.status(404).json({ error: 'القناة مش موجودة' });
    const admins = await data.channelAdmins(c.id);
    const canPost = c.owner_id === req.user.id || admins.some((x) => x.user_id === req.user.id) || req.user.role === 'admin';
    if (!canPost) return res.status(403).json({ error: 'النشر للإدارة بس' });
    const body = clampStr(req.body.body, 4000).trim();
    if (!body) return res.status(400).json({ error: 'اكتب حاجة الأول' });
    const post = await data.channelAddPost(c.id, body);
    res.json({ post: { id: post.id, body: post.body, createdAt: post.created_at, views: 0 } });
  } catch (e) { next(e); }
});

app.post('/api/channels/:id/join', requireAuth, async (req, res, next) => {
  try {
    const c = await data.channelById(req.params.id);
    if (!c) return res.status(404).json({ error: 'القناة مش موجودة' });
    await data.channelSubscribe(c.id, req.user.id);
    res.json({ channel: await channelView(c, req.user.id) });
  } catch (e) { next(e); }
});


/* ---------------- app lock (PIN / WebAuthn) ---------------- */
app.get('/api/me/lock', requireAuth, async (req, res, next) => {
  try {
    const p = await data.profileState(req.user.id);
    res.json({ lockEnabled: !!p.web_lock_enabled, hasBio: !!p.web_webauthn_id, bioId: p.web_webauthn_id || '' });
  } catch (e) { next(e); }
});

app.post('/api/me/lock', requireAuth, async (req, res, next) => {
  try {
    const enabled = !!req.body.enabled;
    const pin = String(req.body.pin || '');
    if (enabled && !/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: 'الرقم السري ٤ لـ ٨ أرقام' });
    await data.updateProfile(req.user.id, {
      web_pin_hash: enabled ? bcrypt.hashSync('pin:' + pin, 10) : '',
      web_lock_enabled: enabled,
    });
    res.json({ lockEnabled: enabled });
  } catch (e) { next(e); }
});

app.post('/api/me/unlock', requireAuth, async (req, res, next) => {
  try {
    const p = await data.profileState(req.user.id);
    if (!p.web_lock_enabled) return res.json({ ok: true });
    if (!rateLimit('unlock:' + p.id, 6, 10 * 60 * 1000)) return res.status(429).json({ error: 'محاولات كتير، استنى ١٠ دقايق' });
    const pin = String(req.body.pin || '');
    const stored = String(p.web_pin_hash || '');
    const ok = stored.startsWith('$2') ? bcrypt.compareSync('pin:' + pin, stored) : (sha('pin:' + pin) === stored);
    if (!ok) return res.status(400).json({ error: 'الرقم غلط' });
    if (!stored.startsWith('$2')) {
      await data.updateProfile(req.user.id, { web_pin_hash: bcrypt.hashSync('pin:' + pin, 10) });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/me/webauthn', requireAuth, async (req, res, next) => {
  try {
    if (req.body.remove) {
      await data.updateProfile(req.user.id, { web_webauthn_id: '' });
      return res.json({ ok: true, hasBio: false });
    }
    const id = clampStr(req.body.credentialId, 400);
    if (!id) return res.status(400).json({ error: 'بيانات ناقصة' });
    await data.updateProfile(req.user.id, { web_webauthn_id: id });
    res.json({ ok: true, hasBio: true });
  } catch (e) { next(e); }
});

/* ---------------- admin media tools ---------------- */
app.get('/api/admin/schema', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const stats = await data.adminStats();
    res.json({
      store: 'supabase',
      note: 'the site and the app share one Postgres database; there is no local file any more',
      counts: stats,
    });
  } catch (e) { next(e); }
});

app.get('/api/admin/cloudinary', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const names = await data.uploadNames();
    res.json({ cloudinary: true, files: names.length, note: 'every file already lives on Cloudinary; nothing local to move' });
  } catch (e) { next(e); }
});

app.get('/api/admin/chat-avatars', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const list = await data.publicChannels(100);
    res.json({ chats: list.map((c) => ({ id: c.id, title: c.title, avatar: null })) });
  } catch (e) { next(e); }
});

/* ---------------- web manifest ---------------- */
app.get('/manifest.webmanifest', (req, res) => {
  const cfg = publicConfig();
  const icon = cfg.icon || '/icons/icon-512.png';
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    id: '/?source=pwa', name: cfg.appName, short_name: cfg.appName,
    description: cfg.tagline || cfg.appName, start_url: '/?source=pwa', scope: '/',
    display: 'standalone', background_color: '#0f1115', theme_color: cfg.brand || '#F4693C',
    icons: [{ src: icon, sizes: '512x512', type: icon.endsWith('.svg') ? 'image/svg+xml' : 'image/png', purpose: 'any' }],
  });
});

/* ---------------- links that open the app ---------------- */
// Android reads this file to hand our https links straight to the app instead
// of the browser. express.static skips dot-folders, so it is served by hand.
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.type('application/json').sendFile(path.join(ROOT, 'public', '.well-known', 'assetlinks.json'));
});

// A shared link: the page offers to open the app, and to install it when the
// app is not on the phone. The link keeps working for people who never install.
for (const prefix of ['post', 'u', 'q', 'chat', 'channel']) {
  app.get(`/${prefix}/:id`, (req, res) => res.sendFile(path.join(ROOT, 'public', 'open.html')));
}

/* ---------------- boot ---------------- */
app.use(express.static(path.join(ROOT, 'public')));

app.use((req, res) => res.status(501).json({ error: 'الشاشة دي لسه ما اتحولتش على قاعدة البيانات المشتركة', notConverted: true, path: req.path }));
app.use((err, req, res, next) => {
  console.error('[site]', err.message);
  res.status(500).json({ error: 'حصل خطأ، جرب تاني' });
});

(async () => {
  await loadSettings();
  await data.seedSettings(DEFAULT_SETTINGS);
  await loadSettings();
  server.listen(PORT, () => {
    console.log('site up on', PORT, 'settings', Object.keys(SETTINGS).length);
    startRealtime();
    startPresenceReader();
    setInterval(dispatchScheduled, 20000);
  });
})().catch((e) => { console.error('boot failed', e.message); process.exit(1); });
