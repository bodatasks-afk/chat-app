'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { WebSocketServer } = require('ws');
const { DatabaseSync } = require('node:sqlite');
const { Pool } = require('pg');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'app.db');

/* ---------- تخزين دائم خارجي (Postgres blobs) ---------- */
const PG_URL = process.env.DATABASE_URL || '';
const pool = PG_URL ? new Pool({ connectionString: PG_URL, ssl: { rejectUnauthorized: false }, max: 2 }) : null;
async function blobGet(key) {
  if (!pool) return null;
  const r = await pool.query('SELECT data FROM app_blobs WHERE key = $1', [key]);
  return r.rows.length ? r.rows[0].data : null;
}
async function blobPut(key, buf) {
  if (!pool) return false;
  await pool.query(
    'INSERT INTO app_blobs(key, data, updated_at) VALUES($1,$2,now()) ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated_at = now()',
    [key, buf]
  );
  return true;
}
async function blobInit() {
  if (!pool) return;
  await pool.query('CREATE TABLE IF NOT EXISTS app_blobs(key text PRIMARY KEY, data bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
}
async function restoreDb() {
  if (!pool) return;
  try {
    const buf = await blobGet('app.db');
    if (buf && buf.length > 100) {
      fs.writeFileSync(DB_FILE, buf);
      console.log('[persist] restored app.db from Postgres (' + buf.length + ' bytes)');
    }
  } catch (e) { console.error('[persist] restore failed:', e.message); }
}

let db = null;
function openDb() {
db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

/* أي كتابة في الداتابيز تعلم إن فيه تغيير محتاج نسخة احتياطية */
const _prepare = db.prepare.bind(db);
db.prepare = function (sql) {
  const st = _prepare(sql);
  const origRun = st.run.bind(st);
  st.run = function (...a) {
    const r = origRun(...a);
    if (!/^\s*(SELECT|PRAGMA)/i.test(sql)) markDirty();
    return r;
  };
  return st;
};
}

let dirty = false, snapTimer = null, snapshotting = false;
function markDirty() {
  dirty = true;
  if (snapTimer || snapshotting) return;
  snapTimer = setTimeout(function () { snapTimer = null; flushSnapshot(); }, 2500);
}
async function flushSnapshot() {
  if (!pool || !db || !dirty || snapshotting) return;
  snapshotting = true;
  dirty = false;
  try {
    const tmp = path.join(DATA_DIR, 'snap.db');
    try { fs.unlinkSync(tmp); } catch (e) {}
    db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
    const buf = fs.readFileSync(tmp);
    await blobPut('app.db', buf);
    try { fs.unlinkSync(tmp); } catch (e) {}
  } catch (e) {
    console.error('[persist] snapshot failed:', e.message);
    dirty = true;
  } finally {
    snapshotting = false;
  }
}
setInterval(function () { if (dirty) flushSnapshot(); }, 12000);

function initSchema() {
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  pass TEXT NOT NULL,
  avatar TEXT,
  bio TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  banned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS chats(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT,
  avatar TEXT,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  direct_key TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS chat_members(
  chat_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  muted INTEGER NOT NULL DEFAULT 0,
  last_read_at INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY(chat_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  sender_id INTEGER,
  type TEXT NOT NULL DEFAULT 'text',
  body TEXT,
  file_url TEXT,
  file_name TEXT,
  file_size INTEGER,
  mime TEXT,
  reply_to INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);
CREATE TABLE IF NOT EXISTS blocks(
  blocker_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER,
  message_id INTEGER,
  target_user_id INTEGER,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  kind TEXT,
  title TEXT,
  body TEXT,
  chat_id INTEGER,
  read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS push_subs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`);
}

const now = () => Date.now();

/* ---------------- settings ---------------- */
const DEFAULT_SETTINGS = {
  appName: 'محادثات',
  tagline: 'رسايلك كلها في مكان واحد',
  brand: '#F4693C',
  icon: '',
  registrationOpen: '1',
  splashEnabled: '1',
  welcome: 'أهلاً بيك في محادثات'
};
function getSetting(k) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
  return row ? row.value : (DEFAULT_SETTINGS[k] ?? '');
}
function setSetting(k, v) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(k, String(v ?? ''));
}
function publicConfig() {
  return {
    appName: getSetting('appName'),
    tagline: getSetting('tagline'),
    brand: getSetting('brand'),
    icon: getSetting('icon'),
    registrationOpen: getSetting('registrationOpen') === '1',
    splashEnabled: getSetting('splashEnabled') === '1',
    welcome: getSetting('welcome')
  };
}
function initSettings() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k) === undefined) setSetting(k, v);
  }
}

/* ---------------- push keys ---------------- */
let webpush = null;
try { webpush = require('web-push'); } catch (e) { webpush = null; }
let vapid = { publicKey: '', privateKey: '' };
function initPush() {
if (!webpush) return;
vapid = { publicKey: getSetting('vapidPublic'), privateKey: getSetting('vapidPrivate') };
if (webpush) {
  if (!vapid.publicKey || !vapid.privateKey) {
    const keys = webpush.generateVAPIDKeys();
    vapid = { publicKey: keys.publicKey, privateKey: keys.privateKey };
    setSetting('vapidPublic', keys.publicKey);
    setSetting('vapidPrivate', keys.privateKey);
  }
  webpush.setVapidDetails('mailto:admin@example.com', vapid.publicKey, vapid.privateKey);
}
}

/* ---------------- helpers ---------------- */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nowMs = now;

function userPublic(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, name: u.name, avatar: u.avatar, role: u.role, bio: u.bio || '' };
}
function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}
function getUserByName(name) {
  return db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(name);
}
function isMember(chatId, userId) {
  return !!db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, userId);
}
function memberIds(chatId) {
  return db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId).map((r) => r.user_id);
}
function isBlocked(a, b) {
  return !!db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(a, b);
}
function blockedEither(a, b) {
  return isBlocked(a, b) || isBlocked(b, a);
}
function safeJSON(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function clampStr(s, n) { return String(s == null ? '' : s).slice(0, n); }

/* ---------------- app ---------------- */
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname || '') || '').toLowerCase().slice(0, 10).replace(/[^.a-z0-9]/g, '');
      cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + ext);
    }
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 }
});

const ALLOWED_MIME = /^(image\/|video\/|audio\/|application\/pdf|application\/zip|application\/x-zip|application\/msword|application\/vnd\.|text\/plain|application\/octet-stream)/i;

/* ---------------- auth ---------------- */
function tokenFrom(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  const c = req.headers.cookie || '';
  const m = c.match(/(?:^|;\s*)sid=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function authUser(req) {
  const t = tokenFrom(req);
  if (!t) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ?').get(sha(t));
  if (!s) return null;
  const u = getUser(s.user_id);
  if (!u || u.banned) return null;
  return u;
}
function requireAuth(req, res, next) {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: 'محتاج تسجل دخول' });
  req.user = u;
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(nowMs(), u.id);
  next();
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

app.post('/api/register', (req, res) => {
  if (getSetting('registrationOpen') !== '1') return res.status(403).json({ error: 'التسجيل مقفول حالياً' });
  const ip = req.ip || 'x';
  if (!rateLimit('reg:' + ip, 20, 60 * 60 * 1000)) return res.status(429).json({ error: 'محاولات كتير، جرب بعد شوية' });
  const username = clampStr(req.body.username, 32).trim().toLowerCase();
  const name = clampStr(req.body.name, 40).trim() || username;
  const pass = String(req.body.password || '');
  if (!/^[a-z0-9_.]{3,32}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم لازم ٣ حروف على الأقل وبحروف إنجليزي وأرقام بس' });
  if (pass.length < 6) return res.status(400).json({ error: 'الباسورد لازم ٦ حروف على الأقل' });
  if (getUserByName(username)) return res.status(409).json({ error: 'اسم المستخدم ده محجوز، اختار غيره' });
  const r = db.prepare('INSERT INTO users(username,name,pass,role,created_at,last_seen) VALUES(?,?,?,?,?,?)')
    .run(username, name, bcrypt.hashSync(pass, 10), 'user', nowMs(), nowMs());
  const id = Number(r.lastInsertRowid);
  const token = issueToken(id);
  setSessionCookie(res, token);
  res.json({ token, user: userPublic(getUser(id)) });
});

function setSessionCookie(res, token) {
  const secure = (process.env.PUBLIC_HTTPS === '1') || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', 'sid=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (60 * 60 * 24 * 30) + (secure ? '; Secure' : ''));
}
function issueToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id,created_at,last_seen) VALUES(?,?,?,?)')
    .run(sha(token), userId, nowMs(), nowMs());
  return token;
}

app.post('/api/login', (req, res) => {
  const username = clampStr(req.body.username, 32).trim().toLowerCase();
  const pass = String(req.body.password || '');
  if (!rateLimit('login:' + (req.ip || 'x'), 30, 15 * 60 * 1000)) return res.status(429).json({ error: 'محاولات دخول كتير، جرب بعد ربع ساعة' });
  const u = getUserByName(username);
  if (!u || !bcrypt.compareSync(pass, u.pass)) return res.status(401).json({ error: 'اسم المستخدم أو الباسورد غلط' });
  if (u.banned) return res.status(403).json({ error: 'حسابك محظور. كلم الإدارة' });
  const token = issueToken(u.id);
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(nowMs(), u.id);
  setSessionCookie(res, token);
  res.json({ token, user: userPublic(u) });
});

app.post('/api/logout', requireAuth, (req, res) => {
  const t = tokenFrom(req);
  if (t) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(t));
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: userPublic(req.user), config: publicConfig() });
});

app.get('/api/config', (req, res) => {
  res.json(publicConfig());
});

app.post('/api/me', requireAuth, (req, res) => {
  const name = clampStr(req.body.name, 40).trim();
  const bio = clampStr(req.body.bio, 120).trim();
  const avatar = req.body.avatar === undefined ? req.user.avatar : clampStr(req.body.avatar, 300);
  if (name) db.prepare('UPDATE users SET name = ?, bio = ?, avatar = ? WHERE id = ?').run(name, bio, avatar, req.user.id);
  else db.prepare('UPDATE users SET bio = ?, avatar = ? WHERE id = ?').run(bio, avatar, req.user.id);
  const u = userPublic(getUser(req.user.id));
  emitTo([req.user.id], { type: 'user', user: u });
  res.json({ user: u });
});

app.post('/api/me/password', requireAuth, (req, res) => {
  const oldPass = String(req.body.oldPassword || '');
  const newPass = String(req.body.newPassword || '');
  if (!bcrypt.compareSync(oldPass, req.user.pass)) return res.status(400).json({ error: 'الباسورد القديم غلط' });
  if (newPass.length < 6) return res.status(400).json({ error: 'الباسورد الجديد لازم ٦ حروف على الأقل' });
  db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(bcrypt.hashSync(newPass, 10), req.user.id);
  res.json({ ok: true });
});

/* ---------------- users ---------------- */
app.get('/api/users', requireAuth, (req, res) => {
  const q = clampStr(req.query.q, 40).trim();
  let rows;
  if (q) {
    rows = db.prepare("SELECT * FROM users WHERE (lower(name) LIKE ? OR lower(username) LIKE ?) AND id != ? ORDER BY name LIMIT 30")
      .all('%' + q.toLowerCase() + '%', '%' + q.toLowerCase() + '%', req.user.id);
  } else {
    rows = db.prepare('SELECT * FROM users WHERE id != ? ORDER BY last_seen DESC LIMIT 30').all(req.user.id);
  }
  const blocked = db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?').all(req.user.id).map((r) => r.blocked_id);
  res.json({ users: rows.map(userPublic).map((u) => ({ ...u, blocked: blocked.includes(u.id) })) });
});

app.get('/api/users/:id', requireAuth, (req, res) => {
  const u = getUser(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  res.json({ user: userPublic(u), blocked: isBlocked(req.user.id, u.id), blockedMe: isBlocked(u.id, req.user.id) });
});

app.post('/api/users/:id/block', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'مش ممكن تحظر نفسك' });
  if (req.body.blocked === false) {
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, id);
    return res.json({ blocked: false });
  }
  db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id,created_at) VALUES(?,?,?)').run(req.user.id, id, nowMs());
  res.json({ blocked: true });
});

/* ---------------- chats ---------------- */
function chatForUser(chatId, userId) {
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || !isMember(chatId, userId)) return null;
  const members = db.prepare(`SELECT u.*, m.role AS member_role, m.muted, m.last_read_at FROM chat_members m
    JOIN users u ON u.id = m.user_id WHERE m.chat_id = ?`).all(chatId);
  const mine = members.find((m) => m.id === userId) || {};
  const last = db.prepare(`SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1`).get(chatId);
  const unread = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND id > ? AND sender_id != ?')
    .get(chatId, mine.last_read_at || 0, userId).c;
  const other = chat.type === 'direct' ? members.find((m) => m.id !== userId) : null;
  return {
    id: chat.id,
    type: chat.type,
    title: chat.type === 'direct' ? (other ? other.name : 'محادثة') : (chat.title || 'جروب'),
    avatar: chat.type === 'direct' ? (other ? other.avatar : null) : chat.avatar,
    other: other ? userPublic(other) : null,
    members: members.map((m) => ({ ...userPublic(m), muted: !!m.muted })),
    muted: !!mine.muted,
    unread,
    lastMessage: last ? messageOut(last) : null,
    updatedAt: chat.updated_at,
    createdAt: chat.created_at
  };
}

function messageOut(row) {
  if (!row) return null;
  const sender = row.sender_id ? getUser(row.sender_id) : null;
  let reply = null;
  if (row.reply_to) {
    const r = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.reply_to);
    if (r) {
      const rs = r.sender_id ? getUser(r.sender_id) : null;
      reply = {
        id: r.id,
        senderName: rs ? rs.name : 'محذوف',
        type: r.deleted ? 'deleted' : r.type,
        body: r.deleted ? 'رسالة محذوفة' : (r.body || ''),
        file_name: r.file_name || null
      };
    }
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    type: row.deleted ? 'deleted' : row.type,
    body: row.deleted ? '' : (row.body || ''),
    file: row.deleted || !row.file_url ? null : { url: row.file_url, name: row.file_name, size: row.file_size, mime: row.mime },
    reply,
    deleted: !!row.deleted,
    sender: sender ? userPublic(sender) : { id: 0, name: 'النظام', avatar: null },
    createdAt: row.created_at
  };
}

app.get('/api/chats', requireAuth, (req, res) => {
  const ids = db.prepare('SELECT chat_id FROM chat_members WHERE user_id = ?').all(req.user.id).map((r) => r.chat_id);
  const chats = ids.map((id) => chatForUser(id, req.user.id)).filter(Boolean);
  chats.sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ chats });
});

app.post('/api/chats', requireAuth, (req, res) => {
  const type = req.body.type === 'group' ? 'group' : 'direct';
  let ids = Array.isArray(req.body.memberIds) ? req.body.memberIds.map(Number).filter((n) => n && n !== req.user.id) : [];
  ids = [...new Set(ids)].filter((id) => getUser(id));
  if (!ids.length) return res.status(400).json({ error: 'اختار حد تبدأ معاه محادثة' });
  if (type === 'direct') {
    if (ids.length > 1) return res.status(400).json({ error: 'المحادثة الفردية لشخص واحد' });
    const other = ids[0];
    if (blockedEither(req.user.id, other)) return res.status(403).json({ error: 'مش ممكن تبدأ محادثة مع الشخص ده' });
    const key = [req.user.id, other].sort((a, b) => a - b).join(':');
    const existing = db.prepare('SELECT * FROM chats WHERE direct_key = ?').get(key);
    if (existing) return res.json({ chat: chatForUser(existing.id, req.user.id) });
    const t = nowMs();
    const r = db.prepare('INSERT INTO chats(type,created_by,created_at,updated_at,direct_key) VALUES(?,?,?,?,?)')
      .run('direct', req.user.id, t, t, key);
    const chatId = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)');
    ins.run(chatId, req.user.id, 'member', t, t);
    ins.run(chatId, other, 'member', t, 0);
    const chat = chatForUser(chatId, req.user.id);
    emitTo([other], { type: 'chat-new', chat: chatForUser(chatId, other) });
    return res.json({ chat });
  }
  const title = clampStr(req.body.title, 60).trim() || 'جروب جديد';
  const t = nowMs();
  const r = db.prepare('INSERT INTO chats(type,title,created_by,created_at,updated_at) VALUES(?,?,?,?,?)')
    .run('group', title, req.user.id, t, t);
  const chatId = Number(r.lastInsertRowid);
  const ins = db.prepare('INSERT INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)');
  ins.run(chatId, req.user.id, 'owner', t, t);
  for (const id of ids) ins.run(chatId, id, 'member', t, 0);
  const all = [req.user.id, ...ids];
  for (const id of all) emitTo([id], { type: 'chat-new', chat: chatForUser(chatId, id) });
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.get('/api/chats/:id', requireAuth, (req, res) => {
  const chat = chatForUser(Number(req.params.id), req.user.id);
  if (!chat) return res.status(404).json({ error: 'المحادثة مش موجودة' });
  res.json({ chat });
});

app.get('/api/chats/:id/messages', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
  const before = Number(req.query.before) || 0;
  const q = clampStr(req.query.q, 60).trim();
  const limit = Math.min(Number(req.query.limit) || 40, 100);
  let rows;
  if (q) {
    rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND deleted = 0 AND body LIKE ? ORDER BY id DESC LIMIT 60')
      .all(chatId, '%' + q + '%').reverse();
  } else if (before) {
    rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(chatId, before, limit).reverse();
  } else {
    rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(chatId, limit).reverse();
  }
  res.json({ messages: rows.map(messageOut) });
});

app.post('/api/chats/:id/messages', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (chat.type === 'direct') {
    const other = memberIds(chatId).find((id) => id !== req.user.id);
    if (other && blockedEither(req.user.id, other)) return res.status(403).json({ error: 'مش ممكن تبعت رسالة في المحادثة دي' });
  }
  let type = String(req.body.type || 'text');
  if (!['text', 'image', 'video', 'audio', 'file'].includes(type)) type = 'text';
  const body = clampStr(req.body.body, 4000);
  const fileUrl = req.body.fileUrl ? clampStr(req.body.fileUrl, 400) : null;
  if (!body && !fileUrl) return res.status(400).json({ error: 'الرسالة فاضية' });
  if (fileUrl && !/^\/uploads\/[a-z0-9.-]+$/i.test(fileUrl)) return res.status(400).json({ error: 'ملف غير صالح' });
  const replyTo = Number(req.body.replyTo) || null;
  const t = nowMs();
  const r = db.prepare(`INSERT INTO messages(chat_id,sender_id,type,body,file_url,file_name,file_size,mime,reply_to,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(chatId, req.user.id, type, body, fileUrl, clampStr(req.body.fileName, 200) || null,
      Number(req.body.fileSize) || null, clampStr(req.body.mime, 100) || null, replyTo, t);
  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(t, chatId);
  db.prepare('UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?').run(t, chatId, req.user.id);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
  const ids = memberIds(chatId);
  for (const uid of ids) {
    emitTo([uid], { type: 'message', chatId, message: msg });
    if (uid === req.user.id) continue;
    notifyUser(uid, chatId, msg, chat);
  }
  res.json({ message: msg });
});

function notifyUser(uid, chatId, msg, chat) {
  const m = db.prepare('SELECT muted FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, uid);
  if (m && m.muted) return;
  const chatView = chatForUser(chatId, uid);
  emitTo([uid], { type: 'notify', chat: chatView, message: msg });
  if (online.has(uid)) return; // already has the app open
  const title = chat.type === 'group' ? (chat.title || 'جروب') : msg.sender.name;
  const body = msg.type === 'text' ? msg.body : (msg.type === 'image' ? '📷 صورة' : msg.type === 'video' ? '🎬 فيديو' : msg.type === 'audio' ? '🎤 رسالة صوتية' : '📎 ملف');
  db.prepare('INSERT INTO notifications(user_id,kind,title,body,chat_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(uid, 'message', title, clampStr(body, 160), chatId, nowMs());
  pushTo(uid, { title, body, chatId });
}

app.post('/api/messages/:id/delete', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'الرسالة مش موجودة' });
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(row.chat_id);
  const canDelete = row.sender_id === req.user.id || (chat && chat.created_by === req.user.id) || req.user.role === 'admin';
  if (!canDelete) return res.status(403).json({ error: 'مش ممكن تحذف الرسالة دي' });
  db.prepare('UPDATE messages SET deleted = 1, body = ?, file_url = NULL WHERE id = ?').run('', id);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  for (const uid of memberIds(row.chat_id)) emitTo([uid], { type: 'message-update', chatId: row.chat_id, message: msg });
  res.json({ ok: true, message: msg });
});

app.post('/api/chats/:id/read', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  db.prepare('UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?').run(nowMs(), chatId, req.user.id);
  for (const uid of memberIds(chatId)) if (uid !== req.user.id) emitTo([uid], { type: 'read', chatId, userId: req.user.id });
  res.json({ ok: true });
});

app.post('/api/chats/:id/mute', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  db.prepare('UPDATE chat_members SET muted = ? WHERE chat_id = ? AND user_id = ?').run(req.body.muted ? 1 : 0, chatId, req.user.id);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.post('/api/chats/:id/members', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || !isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  if (chat.type !== 'group') return res.status(400).json({ error: 'الجروبات بس' });
  const ids = (Array.isArray(req.body.memberIds) ? req.body.memberIds : []).map(Number).filter((n) => getUser(n));
  const t = nowMs();
  const ins = db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)');
  for (const id of ids) ins.run(chatId, id, 'member', t, 0);
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: chatForUser(chatId, uid) });
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.post('/api/chats/:id/leave', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(chatId, req.user.id);
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: chatForUser(chatId, uid) });
  res.json({ ok: true });
});

/* ---------------- search ---------------- */
app.get('/api/search', requireAuth, (req, res) => {
  const q = clampStr(req.query.q, 60).trim();
  if (!q) return res.json({ messages: [], users: [] });
  const rows = db.prepare(`SELECT m.*, c.type AS chat_type, c.title AS chat_title FROM messages m
    JOIN chats c ON c.id = m.chat_id
    JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
    WHERE m.deleted = 0 AND m.body LIKE ? ORDER BY m.id DESC LIMIT 40`).all(req.user.id, '%' + q + '%');
  const users = db.prepare("SELECT * FROM users WHERE lower(name) LIKE ? OR lower(username) LIKE ? LIMIT 20")
    .all('%' + q.toLowerCase() + '%', '%' + q.toLowerCase() + '%').map(userPublic);
  res.json({
    messages: rows.map((r) => ({ ...messageOut(r), chatTitle: r.chat_type === 'group' ? r.chat_title : null })),
    users
  });
});

/* ---------------- uploads ---------------- */
app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'الملف أكبر من ٢٥ ميجا' : 'مشكلة في رفع الملف' });
    if (!req.file) return res.status(400).json({ error: 'مفيش ملف' });
    if (!ALLOWED_MIME.test(req.file.mimetype || '')) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'نوع الملف مش مدعوم' });
    }
    try { fs.readFileSync(req.file.path); } catch (e) {}
    blobPut('media/' + req.file.filename, fs.readFileSync(req.file.path)).catch(function (e) { console.error('[persist] media', e.message); });
    res.json({
      url: '/uploads/' + req.file.filename,
      name: req.file.originalname || req.file.filename,
      size: req.file.size,
      mime: req.file.mimetype
    });
  });
});

/* ---------------- notifications ---------------- */
app.get('/api/notifications', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json({ notifications: rows });
});
app.post('/api/notifications/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

/* ---------------- reports ---------------- */
app.post('/api/reports', requireAuth, (req, res) => {
  const messageId = Number(req.body.messageId) || null;
  const reason = clampStr(req.body.reason, 300).trim() || 'بدون سبب';
  let targetUser = null;
  if (messageId) {
    const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
    if (m) targetUser = m.sender_id;
  }
  db.prepare('INSERT INTO reports(reporter_id,message_id,target_user_id,reason,created_at) VALUES(?,?,?,?,?)')
    .run(req.user.id, messageId, targetUser, reason, nowMs());
  res.json({ ok: true });
});

/* ---------------- push ---------------- */
app.get('/api/push/key', (req, res) => res.json({ key: vapid.publicKey || '' }));

app.post('/api/push/subscribe', requireAuth, (req, res) => {
  const sub = req.body || {};
  if (!sub.endpoint || !sub.keys) return res.status(400).json({ error: 'بيانات ناقصة' });
  db.prepare('INSERT INTO push_subs(user_id,endpoint,p256dh,auth,created_at) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id')
    .run(req.user.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth, nowMs());
  res.json({ ok: true });
});

function pushTo(userId, payload) {
  if (!webpush) return;
  const subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId);
  for (const s of subs) {
    webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload))
      .catch((err) => {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) db.prepare('DELETE FROM push_subs WHERE id = ?').run(s.id);
      });
  }
}

/* ---------------- admin ---------------- */
app.get('/api/admin/stats', requireAuth, requireAdmin, (req, res) => {
  const day = 24 * 60 * 60 * 1000;
  const t = nowMs();
  res.json({
    users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    banned: db.prepare('SELECT COUNT(*) c FROM users WHERE banned = 1').get().c,
    online: online.size,
    activeToday: db.prepare('SELECT COUNT(*) c FROM users WHERE last_seen > ?').get(t - day).c,
    newToday: db.prepare('SELECT COUNT(*) c FROM users WHERE created_at > ?').get(t - day).c,
    messages: db.prepare('SELECT COUNT(*) c FROM messages').get().c,
    messagesToday: db.prepare('SELECT COUNT(*) c FROM messages WHERE created_at > ?').get(t - day).c,
    chats: db.prepare('SELECT COUNT(*) c FROM chats').get().c,
    groups: db.prepare("SELECT COUNT(*) c FROM chats WHERE type = 'group'").get().c,
    files: db.prepare('SELECT COUNT(*) c, COALESCE(SUM(file_size),0) s FROM messages WHERE file_url IS NOT NULL').get(),
    reports: db.prepare("SELECT COUNT(*) c FROM reports WHERE status = 'open'").get().c,
    last7: db.prepare(`SELECT strftime('%Y-%m-%d', created_at/1000, 'unixepoch') d, COUNT(*) c FROM messages
      WHERE created_at > ? GROUP BY d ORDER BY d`).all(t - 7 * day)
  });
});

app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const q = clampStr(req.query.q, 40).trim().toLowerCase();
  const rows = q
    ? db.prepare("SELECT * FROM users WHERE lower(name) LIKE ? OR lower(username) LIKE ? ORDER BY id DESC LIMIT 200").all('%' + q + '%', '%' + q + '%')
    : db.prepare('SELECT * FROM users ORDER BY id DESC LIMIT 200').all();
  res.json({ users: rows.map((u) => ({ ...userPublic(u), banned: !!u.banned, createdAt: u.created_at, lastSeen: u.last_seen })) });
});

app.post('/api/admin/users/:id/ban', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  if (u.role === 'admin') return res.status(400).json({ error: 'مش ممكن تحظر أدمن' });
  db.prepare('UPDATE users SET banned = ? WHERE id = ?').run(req.body.banned ? 1 : 0, id);
  if (req.body.banned) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    for (const ws of (online.get(id) || [])) try { ws.close(); } catch (e) {}
  }
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/make-admin', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(req.body.admin ? 'admin' : 'user', id);
  res.json({ ok: true });
});

app.get('/api/admin/reports', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare(`SELECT r.*, u.name AS reporter_name FROM reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.id DESC LIMIT 100`).all();
  const out = rows.map((r) => {
    const m = r.message_id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(r.message_id) : null;
    const sender = m ? getUser(m.sender_id) : null;
    return {
      id: r.id,
      reason: r.reason,
      status: r.status,
      createdAt: r.created_at,
      reporter: r.reporter_name,
      message: m ? { id: m.id, body: m.body, type: m.type } : null,
      sender: sender ? sender.name : null
    };
  });
  res.json({ reports: out });
});

app.post('/api/admin/reports/:id', requireAuth, requireAdmin, (req, res) => {
  db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(req.body.status === 'open' ? 'open' : 'resolved', Number(req.params.id));
  res.json({ ok: true });
});

app.get('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  res.json({ settings: publicConfig() });
});

app.post('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  const b = req.body || {};
  if (b.appName !== undefined) setSetting('appName', clampStr(b.appName, 40));
  if (b.tagline !== undefined) setSetting('tagline', clampStr(b.tagline, 80));
  if (b.brand !== undefined && /^#[0-9a-fA-F]{6}$/.test(b.brand)) setSetting('brand', b.brand);
  if (b.icon !== undefined) setSetting('icon', clampStr(b.icon, 400));
  if (b.registrationOpen !== undefined) setSetting('registrationOpen', b.registrationOpen ? '1' : '0');
  if (b.splashEnabled !== undefined) setSetting('splashEnabled', b.splashEnabled ? '1' : '0');
  if (b.welcome !== undefined) setSetting('welcome', clampStr(b.welcome, 200));
  broadcast({ type: 'config', config: publicConfig() });
  res.json({ settings: publicConfig() });
});

app.post('/api/admin/broadcast', requireAuth, requireAdmin, (req, res) => {
  const title = clampStr(req.body.title, 80).trim() || getSetting('appName');
  const body = clampStr(req.body.body, 400).trim();
  if (!body) return res.status(400).json({ error: 'اكتب نص الإشعار' });
  const users = db.prepare('SELECT id FROM users WHERE banned = 0').all();
  const ins = db.prepare('INSERT INTO notifications(user_id,kind,title,body,created_at) VALUES(?,?,?,?,?)');
  for (const u of users) {
    ins.run(u.id, 'broadcast', title, body, nowMs());
    emitTo([u.id], { type: 'notification', title, body });
    pushTo(u.id, { title, body });
  }
  res.json({ ok: true, count: users.length });
});

/* ---------------- websocket ---------------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const online = new Map(); // userId -> Set(ws)

function emitTo(userIds, obj) {
  const data = JSON.stringify(obj);
  for (const id of userIds) {
    const set = online.get(Number(id));
    if (!set) continue;
    for (const ws of set) if (ws.readyState === 1) ws.send(data);
  }
}
function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const set of online.values()) for (const ws of set) if (ws.readyState === 1) ws.send(data);
}
function presenceList() {
  return [...online.keys()];
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const token = url.searchParams.get('token');
  const s = token ? db.prepare('SELECT * FROM sessions WHERE token = ?').get(sha(token)) : null;
  const u = s ? getUser(s.user_id) : null;
  if (!u || u.banned) { try { ws.send(JSON.stringify({ type: 'error', error: 'auth' })); } catch (e) {} return ws.close(); }
  ws.userId = u.id;
  if (!online.has(u.id)) online.set(u.id, new Set());
  online.get(u.id).add(ws);
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(nowMs(), u.id);
  broadcast({ type: 'presence', online: presenceList() });
  ws.send(JSON.stringify({ type: 'hello', userId: u.id, online: presenceList() }));

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (m.type === 'typing' && m.chatId) {
      const ids = memberIds(Number(m.chatId)).filter((id) => id !== u.id);
      emitTo(ids, { type: 'typing', chatId: Number(m.chatId), userId: u.id, name: u.name, typing: !!m.typing });
    } else if (m.type === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong' })); } catch (e) {}
    }
  });
  ws.on('close', () => {
    const set = online.get(u.id);
    if (set) { set.delete(ws); if (!set.size) online.delete(u.id); }
    broadcast({ type: 'presence', online: presenceList() });
  });
});

/* ---------------- static ---------------- */
app.get('/uploads/:name', requireAuth, async (req, res) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9._-]+$/i.test(name)) return res.status(400).end();
  const local = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(local)) {
    try {
      const buf = await blobGet('media/' + name);
      if (!buf) return res.status(404).end();
      fs.writeFileSync(local, buf);
    } catch (e) { return res.status(500).end(); }
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(local);
});
app.use(express.static(path.join(ROOT, 'public'), { maxAge: '1h', index: false }));
app.get('/healthz', (req, res) => res.json({ ok: true, up: process.uptime() }));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' });
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

/* ---------------- admin bootstrap ---------------- */
function initAdmin() {
const adminPass = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
  db.prepare('INSERT INTO users(username,name,pass,role,created_at,last_seen) VALUES(?,?,?,?,?,?)')
    .run('admin', 'إدارة التطبيق', bcrypt.hashSync(adminPass, 10), 'admin', nowMs(), nowMs());
  console.log('[init] admin account created (username: admin)');
}
}

(async function start() {
  try { await blobInit(); } catch (e) { console.error('[persist] init failed:', e.message); }
  if (!fs.existsSync(DB_FILE) || fs.statSync(DB_FILE).size < 100) { try { await restoreDb(); } catch (e) {} }
  openDb();
  initSchema();
  initSettings();
  initPush();
  initAdmin();
  const PORT = process.env.PORT || 3000;
  server.listen(PORT, '0.0.0.0', () => console.log('listening on ' + PORT + (pool ? ' [persist: on]' : ' [persist: off]')));
})();

process.on('SIGTERM', async function () {
  console.log('[shutdown] flushing');
  try { await flushSnapshot(); } catch (e) {}
  try { await pool?.end(); } catch (e) {}
  process.exit(0);
});
