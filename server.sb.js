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
    status: u.status || 'online',
    lastSeen: u.last_seen || 0,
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
    type: row.type,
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
    lastMessage: last ? await messageOut(last) : null,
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
    const out = [];
    for (const r of rows) {
      const m = await messageOut(r);
      if (polls[r.id]) m.type = 'poll';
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
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function notifyUser(uid, chatId, msg, chat) {
  const members = await data.chatMembers(chatId);
  const m = members.find((x) => x.user_id === uid);
  if (m && (m.muted || m.notify_tone === 'none')) return;
  const chatView = await chatForUser(chatId, uid);
  emitTo([uid], { type: 'notify', chat: chatView, message: msg });
  if (online.has(uid)) return;
  await data.notify(uid, {
    type: 'message',
    conversationId: chatId,
    messageId: msg.id,
    title: chat.type === 'group' ? (chat.title || 'جروب') : msg.sender.name,
  });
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
  emitTo([user.id], { type: 'hello', userId: user.id });
  ws.on('close', () => {
    const set = online.get(user.id);
    if (set) { set.delete(ws); if (!set.size) online.delete(user.id); }
  });
  ws.on('message', (raw) => {
    let m = null;
    try { m = JSON.parse(String(raw)); } catch (e) { return; }
    if (m && m.type === 'ping') { try { ws.send(JSON.stringify({ type: 'pong' })); } catch (e) {} }
  });
});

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

function startRealtime() {
  if (!process.env.SUPABASE_URL) return;
  rtSocket = new WebSocket(RT_URL);
  rtSocket.on('open', () => {
    rtSocket.send(JSON.stringify({
      topic: 'realtime:lamma',
      event: 'phx_join',
      payload: { config: { postgres_changes: [{ event: 'INSERT', schema: 'public', table: 'messages' }] } },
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
    const rec = env.payload?.data?.record || env.payload?.record;
    if (!rec || !rec.id) return;
    if (seenMessages.has(rec.id)) return;
    seenMessages.add(rec.id);
    if (seenMessages.size > 2000) seenMessages.clear();
    try {
      // build the message from the change itself: no extra read before the push
      const row = {
        id: rec.id, chat_id: rec.conversation_id, sender_id: rec.sender_id,
        body: rec.body, type: rec.kind, file_url: rec.media_path, reply_to: rec.reply_to,
        deleted: !!rec.deleted, forwarded: !!rec.forwarded,
        created_at: Date.parse(rec.created_at), edited_at: rec.edited_at ? Date.parse(rec.edited_at) : null,
      };
      const msg = await messageOut(row);
      for (const uid of await membersCached(row.chat_id)) {
        emitTo([uid], { type: 'message', chatId: row.chat_id, message: msg });
      }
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
    res.json({ messages: out });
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
    res.json({ ...stats, reports: stats.reports });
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

app.get('/api/admin/log', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    res.json({ log: await data.adminLogList(200) });
  } catch (e) { next(e); }
});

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
    setInterval(dispatchScheduled, 20000);
  });
})().catch((e) => { console.error('boot failed', e.message); process.exit(1); });
