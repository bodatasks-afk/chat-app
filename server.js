'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const { Readable } = require('stream');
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
async function blobDel(key) {
  if (!pool) return false;
  try { await pool.query('DELETE FROM app_blobs WHERE key = $1', [key]); return true; } catch (e) { return false; }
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
  welcome: 'أهلاً بيك في محادثات',
  maintenance: '0',
  terms: '',
  privacy: '',
  bannedWords: '',
  rateLimit: '0'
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
    welcome: getSetting('welcome'),
    maintenance: getSetting('maintenance') === '1'
  };
}
function migrate() {
  const add = (sql) => { try { db.exec(sql); } catch (e) {} };
  add("ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'online'");
  add("ALTER TABLE users ADD COLUMN about TEXT DEFAULT ''");
  add("ALTER TABLE users ADD COLUMN ban_reason TEXT DEFAULT ''");
  add("ALTER TABLE users ADD COLUMN ban_ip TEXT DEFAULT ''");
  add("ALTER TABLE users ADD COLUMN perms TEXT DEFAULT ''");
  add("ALTER TABLE messages ADD COLUMN edited_at INTEGER");
  add("ALTER TABLE messages ADD COLUMN pinned INTEGER DEFAULT 0");
  add("ALTER TABLE chat_members ADD COLUMN archived INTEGER DEFAULT 0");
  add("ALTER TABLE chat_members ADD COLUMN notify TEXT DEFAULT 'all'");
  add("ALTER TABLE chat_members ADD COLUMN delivered_up_to INTEGER DEFAULT 0");
  add("ALTER TABLE chat_members ADD COLUMN read_up_to INTEGER DEFAULT 0");
  add("ALTER TABLE chat_members ADD COLUMN favorite INTEGER DEFAULT 0");
  add("ALTER TABLE chats ADD COLUMN invite_code TEXT");
  add("ALTER TABLE chats ADD COLUMN slow_mode INTEGER DEFAULT 0");
  add("CREATE TABLE IF NOT EXISTS reactions(message_id INTEGER, user_id INTEGER, emoji TEXT, created_at INTEGER, PRIMARY KEY(message_id,user_id))");
  add("CREATE TABLE IF NOT EXISTS polls(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, message_id INTEGER, question TEXT, options TEXT, multi INTEGER DEFAULT 0, created_by INTEGER, created_at INTEGER)");
  add("CREATE TABLE IF NOT EXISTS poll_votes(poll_id INTEGER, user_id INTEGER, opt INTEGER, PRIMARY KEY(poll_id,user_id))");
  add("CREATE TABLE IF NOT EXISTS games(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, kind TEXT, state TEXT, created_by INTEGER, created_at INTEGER, updated_at INTEGER)");
  add("CREATE TABLE IF NOT EXISTS scheduled(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, sender_id INTEGER, body TEXT, send_at INTEGER, sent INTEGER DEFAULT 0)");
  add("CREATE TABLE IF NOT EXISTS folders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, emoji TEXT, chat_ids TEXT, created_at INTEGER)");
  add("CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, action TEXT, target TEXT, detail TEXT, created_at INTEGER)");
  add("ALTER TABLE users ADD COLUMN pin_hash TEXT DEFAULT ''");
  add("ALTER TABLE users ADD COLUMN lock_enabled INTEGER DEFAULT 0");
  add("ALTER TABLE users ADD COLUMN webauthn_id TEXT DEFAULT ''");
  add("CREATE TABLE IF NOT EXISTS push_devices(token TEXT PRIMARY KEY, user_id INTEGER, platform TEXT, created_at INTEGER)");
  add("ALTER TABLE messages ADD COLUMN expire_at INTEGER");
  add("ALTER TABLE chats ADD COLUMN disappear INTEGER DEFAULT 0");
  add("ALTER TABLE messages ADD COLUMN client_id TEXT");
  add("CREATE INDEX IF NOT EXISTS idx_messages_client ON messages(chat_id, sender_id, client_id)");
  add("ALTER TABLE chats ADD COLUMN is_public INTEGER DEFAULT 0");
  add("ALTER TABLE messages ADD COLUMN forwarded INTEGER DEFAULT 0");
  add("ALTER TABLE chats ADD COLUMN handle TEXT");
  add("ALTER TABLE chats ADD COLUMN about TEXT DEFAULT ''");
  add("CREATE TABLE IF NOT EXISTS stories(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, media_url TEXT, media_type TEXT, caption TEXT, created_at INTEGER, expires_at INTEGER)");
  add("CREATE TABLE IF NOT EXISTS story_views(story_id INTEGER, user_id INTEGER, created_at INTEGER, PRIMARY KEY(story_id,user_id))");
  add("CREATE TABLE IF NOT EXISTS uploads(name TEXT PRIMARY KEY, owner_id INTEGER, chat_id INTEGER, created_at INTEGER)");
  add("ALTER TABLE users ADD COLUMN email TEXT DEFAULT ''");
  add("CREATE TABLE IF NOT EXISTS devices(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, ip TEXT, ua TEXT, last_seen INTEGER)");
  add("CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id)");
  add("CREATE INDEX IF NOT EXISTS idx_chat_members_chat ON chat_members(chat_id)");
  add("CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id)");
  add("CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at)");
  add("CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token)");
  add("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)");
  add("CREATE INDEX IF NOT EXISTS idx_uploads_owner ON uploads(owner_id)");
  add("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)");
  add("CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status)");
  /* ---- cloudinary (additive only: nullable columns, no backfill, no rewrite) ---- */
  add("ALTER TABLE messages ADD COLUMN file_public_id TEXT");
  add("ALTER TABLE messages ADD COLUMN file_secure_url TEXT");
  add("CREATE INDEX IF NOT EXISTS idx_messages_file ON messages(chat_id) WHERE file_url IS NOT NULL");
  add("CREATE INDEX IF NOT EXISTS idx_games_chat ON games(chat_id, updated_at)");
  add("CREATE INDEX IF NOT EXISTS idx_games_updated ON games(updated_at)");
  add("ALTER TABLE uploads ADD COLUMN public_id TEXT");
  add("ALTER TABLE uploads ADD COLUMN resource_type TEXT");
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
  return { id: u.id, username: u.username, name: u.name, avatar: u.avatar, role: u.role, bio: u.bio || '', status: u.status || 'online', lastSeen: u.last_seen || 0 };
}
/* كاش صغير للمستخدمين — بيقلل الاستعلامات المتكررة (كل رسالة كانت بتجيب صاحبها من الداتابيز) */
const userCache = new Map();
function invalidateUser(id) { userCache.delete(Number(id)); }
function getUser(id) {
  const k = Number(id);
  if (!k) return undefined;
  const hit = userCache.get(k);
  const t = Date.now();
  if (hit && t - hit.t < 10000) return hit.u;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(k);
  if (userCache.size > 3000) userCache.clear();
  userCache.set(k, { u: u, t: t });
  return u;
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
/* LIKE: نشيل الرموز الخاصة عشان البحث ما يرجّعش كل حاجة */
function likeArg(s) {
  const clean = String(s == null ? '' : s).trim();
  if (!clean) return '%\u0000%';
  /* بنهرّب رموز LIKE بـ ! بدل ما نشيلها — عشان أسماء فيها _ تشتغل */
  return '%' + clean.replace(/[!%_]/g, '!$&') + '%';
}

/* ---------------- app ---------------- */
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

/* ---------------- وضع الصيانة (لازم يتسجل قبل الـ routes) ---------------- */
app.use('/api', (req, res, next) => {
  if (getSetting('maintenance') !== '1') return next();
  if (req.path.startsWith('/admin') || req.path === '/login' || req.path === '/register' || req.path === '/config' || req.path === '/pages') return next();
  const u = authUser(req);
  if (u && (u.role === 'admin' || u.role === 'moderator')) return next();
  return res.status(503).json({ error: 'التطبيق في وضع الصيانة، جرب تاني بعد شوية', maintenance: true });
});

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
  const t = nowMs();
  /* مش بنكتب في الداتابيز مع كل ريكوست — آخر ظهور مرة كل دقيقة، والجهاز مرة كل نص ساعة */
  if (!u.last_seen || t - u.last_seen > 60000) {
    try { db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(t, u.id); } catch (e) {}
  }
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (ip) {
      const k = u.id + '|' + ip;
      if (!devSeen.has(k) || t - devSeen.get(k) > 30 * 60 * 1000) {
        devSeen.set(k, t);
        const ua = String(req.headers['user-agent'] || '').slice(0, 200);
        db.prepare('INSERT INTO devices(user_id,ip,ua,last_seen) VALUES(?,?,?,?)').run(u.id, ip, ua, t);
      }
    }
  } catch (e) {}
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'مش مسموح' });
  next();
}
const loginHits = new Map();
const devSeen = new Map();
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
  if (!rateLimit('reg:' + ip, Number(process.env.REG_LIMIT) || 20, 60 * 60 * 1000)) return res.status(429).json({ error: 'محاولات كتير، جرب بعد شوية' });
  const username = clampStr(req.body.username, 32).trim().toLowerCase();
  const name = clampStr(req.body.name, 40).trim() || username;
  const pass = String(req.body.password || '');
  const email = clampStr(req.body.email, 120).trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return res.status(400).json({ error: 'البريد الإلكتروني مش صحيح' });
  if (!/^[a-z0-9_.]{3,32}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم لازم ٣ حروف على الأقل وبحروف إنجليزي وأرقام بس' });
  if (pass.length < 6) return res.status(400).json({ error: 'الباسورد لازم ٦ حروف على الأقل' });
  if (getUserByName(username)) return res.status(409).json({ error: 'اسم المستخدم ده محجوز، اختار غيره' });
  const r = db.prepare('INSERT INTO users(username,name,pass,role,created_at,last_seen,email) VALUES(?,?,?,?,?,?,?)')
    .run(username, name, bcrypt.hashSync(pass, 10), 'user', nowMs(), nowMs(), email);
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
  if (!rateLimit('login:' + (req.ip || 'x'), Number(process.env.LOGIN_LIMIT) || 30, 15 * 60 * 1000)) return res.status(429).json({ error: 'محاولات دخول كتير، جرب بعد ربع ساعة' });
  if (username && !rateLimit('loginuser:' + username, 10, 15 * 60 * 1000)) return res.status(429).json({ error: 'محاولات دخول كتير على الحساب ده، جرب بعد ربع ساعة' });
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
  res.json({ user: Object.assign(userPublic(req.user), { email: req.user.email || '' }), config: publicConfig() });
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
  invalidateUser(req.user.id);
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
  invalidateUser(req.user.id);
  res.json({ ok: true });
});

/* ---------------- users ---------------- */
app.get('/api/users', requireAuth, (req, res) => {
  const q = clampStr(req.query.q, 40).trim();
  let rows;
  if (q) {
    rows = db.prepare("SELECT * FROM users WHERE (lower(name) LIKE ? ESCAPE '!' OR lower(username) LIKE ? ESCAPE '!') AND id != ? ORDER BY name LIMIT 30")
      .all(likeArg(q.toLowerCase()), likeArg(q.toLowerCase()), req.user.id);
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
  const members = db.prepare(`SELECT u.*, m.role AS member_role, m.muted, m.last_read_at, m.read_up_to FROM chat_members m
    JOIN users u ON u.id = m.user_id WHERE m.chat_id = ?`).all(chatId);
  const mine = members.find((m) => m.id === userId) || {};
  const last = db.prepare(`SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1`).get(chatId);
  const unread = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND id > ? AND sender_id != ?')
    .get(chatId, mine.read_up_to || 0, userId).c;
  const other = chat.type === 'direct' ? members.find((m) => m.id !== userId) : null;
  return {
    id: chat.id,
    type: chat.type,
    title: chat.type === 'direct' ? (other ? other.name : 'محادثة') : (chat.title || 'جروب'),
    avatar: chat.type === 'direct' ? (other ? other.avatar : null) : chat.avatar,
    other: other ? userPublic(other) : null,
    members: members.map((m) => ({ ...userPublic(m), muted: !!m.muted, member_role: m.member_role || 'member', joinedAt: m.joined_at || 0 })),
    muted: !!mine.muted,
    notify: mine.notify || 'all',
    favorite: !!mine.favorite,
    archived: !!mine.archived,
    inviteCode: chat.invite_code || null,
    slowMode: chat.slow_mode || 0,
    disappear: chat.disappear || 0,
    handle: chat.handle || null,
    about: chat.about || '',
    unread,
    lastMessage: last ? messageOut(last) : null,
    updatedAt: chat.updated_at,
    createdAt: chat.created_at
  };
}

function messageOut(row) {
  if (!row) return null;
  const forwarded = !!row.forwarded;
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
  let reactions = [];
  let poll = null;
  try {
    const rs = db.prepare('SELECT emoji, user_id FROM reactions WHERE message_id = ?').all(row.id);
    const map = {};
    for (const r of rs) {
      map[r.emoji] = map[r.emoji] || { emoji: r.emoji, count: 0, me: false, users: [] };
      map[r.emoji].count++;
      map[r.emoji].users.push(r.user_id);
    }
    reactions = Object.values(map).map((x) => ({ emoji: x.emoji, count: x.count, users: x.users }));
  } catch (e) {}
  try {
    const pr = db.prepare('SELECT * FROM polls WHERE message_id = ?').get(row.id);
    if (pr) {
      const opts = JSON.parse(pr.options || '[]');
      const votes = db.prepare('SELECT user_id, opt FROM poll_votes WHERE poll_id = ?').all(pr.id);
      poll = {
        id: pr.id,
        question: pr.question,
        multi: !!pr.multi,
        options: opts.map((label, i) => ({
          label,
          count: votes.filter((v) => v.opt === i).length,
          users: votes.filter((v) => v.opt === i).map((v) => v.user_id)
        })),
        total: votes.length
      };
    }
  } catch (e) {}
  let status = null;
  if (row.sender_id && !row.deleted) {
    try {
      const agg = db.prepare('SELECT COALESCE(MIN(delivered_up_to),0) d, COALESCE(MIN(read_up_to),0) r, COUNT(*) c FROM chat_members WHERE chat_id = ? AND user_id != ?').get(row.chat_id, row.sender_id);
      if (agg && agg.c > 0) {
        status = (row.id <= agg.r) ? 'read' : (row.id <= agg.d) ? 'delivered' : 'sent';
      }
    } catch (e) {}
  }
  return {
    forwarded,
    id: row.id,
    clientId: row.client_id || null,
    chatId: row.chat_id,
    status,
    editedAt: row.edited_at || null,
    expireAt: row.expire_at || null,
    pinned: !!row.pinned,
    reactions,
    poll,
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
    if (existing) {
      /* لو حد قفل المحادثة قبل كده، لازم نرجّعه عضو بدل ما نرجّع محادثة فاضية */
      const t0 = nowMs();
      db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)').run(existing.id, req.user.id, 'member', t0, t0);
      db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)').run(existing.id, other, 'member', t0, 0);
      return res.json({ chat: chatForUser(existing.id, req.user.id) });
    }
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
  const title = clampStr(req.body.title || req.body.name, 60).trim() || 'جروب جديد';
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
    rows = db.prepare("SELECT * FROM messages WHERE chat_id = ? AND deleted = 0 AND body LIKE ? ESCAPE '!' ORDER BY id DESC LIMIT 60")
      .all(chatId, likeArg(q)).reverse();
  } else if (before) {
    rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(chatId, before, limit).reverse();
  } else {
    rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(chatId, limit).reverse();
  }
  res.json({ messages: rows.map(messageOut) });
});

const sendHits = new Map();
app.post('/api/chats/:id/messages', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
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
    const hit = banned.find((w) => txt.includes(w));
    if (hit) return res.status(400).json({ error: 'الرسالة فيها كلمة ممنوعة' });
  }
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (chat.type === 'channel') {
    const mm = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, req.user.id);
    if (!mm || (mm.role !== 'owner' && mm.role !== 'admin') && req.user.role !== 'admin') return res.status(403).json({ error: 'البوست في القناة للأدمن بس' });
  }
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
  let replyTo = Number(req.body.replyTo) || null;
  if (replyTo) {
    const rm = db.prepare('SELECT chat_id FROM messages WHERE id = ?').get(replyTo);
    if (!rm || rm.chat_id !== chatId) replyTo = null; /* ممنوع تردّ على رسالة من محادثة تانية */
  }
  const clientId = clampStr(req.body.clientId, 80).trim() || null;
  if (clientId) {
    const dup = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND sender_id = ? AND client_id = ?').get(chatId, req.user.id, clientId);
    if (dup) return res.json({ message: messageOut(dup), duplicate: true });
  }
  const t = nowMs();
  const expireAt = chat.disappear > 0 ? t + chat.disappear * 1000 : null;
  const r = db.prepare(`INSERT INTO messages(chat_id,sender_id,type,body,file_url,file_name,file_size,mime,reply_to,created_at,expire_at,client_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(chatId, req.user.id, type, body, fileUrl, clampStr(req.body.fileName, 200) || null,
      Number(req.body.fileSize) || null, clampStr(req.body.mime, 100) || null, replyTo, t, expireAt, clientId);
  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(t, chatId);
  db.prepare('UPDATE chat_members SET last_read_at = ? WHERE chat_id = ? AND user_id = ?').run(t, chatId, req.user.id);
  if (fileUrl) {
    try { db.prepare('UPDATE uploads SET chat_id = ?, owner_id = COALESCE(owner_id, ?) WHERE name = ?').run(chatId, req.user.id, fileUrl.split('/').pop()); } catch (e) {}
  }
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
  const ids = memberIds(chatId);
  for (const uid of ids) {
    emitTo([uid], { type: 'message', chatId, message: msg });
    if (uid === req.user.id) continue;
    if (online.has(uid)) {
      try { db.prepare('UPDATE chat_members SET delivered_up_to = MAX(delivered_up_to, ?) WHERE chat_id = ? AND user_id = ?').run(msg.id, chatId, uid); } catch (e) {}
      const fresh = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(msg.id));
      emitTo([req.user.id], { type: 'receipt', chatId, message: fresh });
    }
    notifyUser(uid, chatId, msg, chat);
  }
  res.json({ message: msg });
});

function notifyUser(uid, chatId, msg, chat) {
  const m = db.prepare('SELECT muted, notify FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, uid);
  if (m && (m.muted || m.notify === 'none')) return;
  if (m && m.notify === 'mentions' && !(msg.body || '').includes('@')) return;
  const chatView = chatForUser(chatId, uid);
  emitTo([uid], { type: 'notify', chat: chatView, message: msg });
  if (online.has(uid)) return; // already has the app open
  const title = chat.type === 'group' ? (chat.title || 'جروب') : msg.sender.name;
  const body = msg.type === 'text' ? msg.body : (msg.type === 'image' ? '📷 صورة' : msg.type === 'video' ? '🎬 فيديو' : msg.type === 'audio' ? '🎤 رسالة صوتية' : '📎 ملف');
  db.prepare('INSERT INTO notifications(user_id,kind,title,body,chat_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(uid, 'message', title, clampStr(body, 160), chatId, nowMs());
  pushTo(uid, { title, body, chatId });
  pushFcm(uid, { title, body, chatId });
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

/* تحويل رسالة لمحادثة أو أكتر */
app.post('/api/messages/:id/forward', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM messages WHERE id = ? AND deleted = 0').get(id);
  if (!m) return res.status(404).json({ error: 'الرسالة مش موجودة' });
  if (!isMember(m.chat_id, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
  let ids = Array.isArray(req.body.chatIds) ? req.body.chatIds.map(Number).filter(Boolean) : [];
  ids = [...new Set(ids)].filter((cid) => isMember(cid, req.user.id));
  if (!ids.length) return res.status(400).json({ error: 'اختار محادثة الأول' });
  const out = [];
  const t = nowMs();
  for (const cid of ids) {
    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(cid);
    if (!chat) continue;
    const expireAt = chat.disappear > 0 ? t + chat.disappear * 1000 : null;
    const r = db.prepare(`INSERT INTO messages(chat_id,sender_id,type,body,file_url,file_name,file_size,mime,created_at,expire_at,forwarded)
      VALUES(?,?,?,?,?,?,?,?,?,?,1)`)
      .run(cid, req.user.id, m.type, m.body, m.file_url, m.file_name, m.file_size, m.mime, t, expireAt);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(t, cid);
    const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
    for (const uid of memberIds(cid)) {
      emitTo([uid], { type: 'message', chatId: cid, message: msg });
      if (uid !== req.user.id) notifyUser(uid, cid, msg, chat);
    }
    out.push({ chatId: cid, message: msg });
  }
  res.json({ forwarded: out.length, messages: out });
});

app.post('/api/chats/:id/read', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const top = db.prepare('SELECT COALESCE(MAX(id),0) m FROM messages WHERE chat_id = ?').get(chatId).m;
  db.prepare('UPDATE chat_members SET last_read_at = ?, read_up_to = MAX(read_up_to, ?), delivered_up_to = MAX(delivered_up_to, ?) WHERE chat_id = ? AND user_id = ?')
    .run(nowMs(), top, top, chatId, req.user.id);
  const senderIds = db.prepare('SELECT DISTINCT sender_id FROM messages WHERE chat_id = ? AND id <= ?').all(chatId, top).map((r) => r.sender_id).filter((id) => id && id !== req.user.id);
  for (const sid of senderIds) {
    const own = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND sender_id = ? ORDER BY id DESC LIMIT 1').get(chatId, sid);
    if (own) emitTo([sid], { type: 'receipt', chatId, message: messageOut(own) });
  }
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

/* تعديل بيانات الجروب: الاسم والوصف والصورة — للأدمن/المالك بس */
app.post('/api/chats/:id/info', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || !isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
  if (chat.type !== 'group') return res.status(400).json({ error: 'ده مش جروب' });
  const mine = db.prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, req.user.id) || {};
  if (!(mine.role === 'admin' || mine.role === 'owner' || chat.created_by === req.user.id)) return res.status(403).json({ error: 'التعديل ده للأدمن بس' });
  const title = req.body.title !== undefined ? clampStr(req.body.title, 60).trim() : chat.title;
  const about = req.body.about !== undefined ? clampStr(req.body.about, 200).trim() : (chat.about || '');
  const avatar = req.body.avatar !== undefined ? clampStr(req.body.avatar, 400) : chat.avatar;
  if (!title) return res.status(400).json({ error: 'اسم الجروب مطلوب' });
  db.prepare('UPDATE chats SET title = ?, about = ?, avatar = ?, updated_at = ? WHERE id = ?').run(title, about, avatar || null, nowMs(), chatId);
  const fresh = chatForUser(chatId, req.user.id);
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'chat-update', chatId, chat: chatForUser(chatId, uid) });
  logAdmin(req.user.id, 'chat-info', chatId, title);
  res.json({ chat: fresh });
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
    WHERE m.deleted = 0 AND m.body LIKE ? ESCAPE '!' ORDER BY m.id DESC LIMIT 40`).all(req.user.id, likeArg(q));
  const users = db.prepare("SELECT * FROM users WHERE lower(name) LIKE ? ESCAPE '!' OR lower(username) LIKE ? ESCAPE '!' LIMIT 20")
    .all(likeArg(q.toLowerCase()), likeArg(q.toLowerCase())).map(userPublic);
  res.json({
    messages: rows.map((r) => ({ ...messageOut(r), chatTitle: r.chat_type === 'group' ? r.chat_title : null })),
    users
  });
});

/* ---------------- uploads ---------------- */
app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'الملف أكبر من ٢٥ ميجا' : 'مشكلة في رفع الملف' });
    if (!req.file) return res.status(400).json({ error: 'مفيش ملف' });
    if (!ALLOWED_MIME.test(req.file.mimetype || '')) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'نوع الملف مش مدعوم' });
    }
    if (!req.file.size) { try { fs.unlinkSync(req.file.path); } catch (e) {} return res.status(400).json({ error: 'الملف فاضي' }); }
    const isImage = /^image\//i.test(req.file.mimetype || '');
    const IMG_CAP = 10 * 1024 * 1024;
    if (isImage && req.file.size > IMG_CAP) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
      return res.status(400).json({ error: 'الصورة أكبر من ١٠ ميجا، صغّرها وجرب تاني' });
    }
    let cloudPub = null;
    let cloudRt = null;
    if (cloudReady()) {
      try {
        const buf = fs.readFileSync(req.file.path);
        const up = await cloudUpload(buf, req.file.filename, req.file.mimetype, 'chatapp/' + req.file.filename.replace(/\.[^.]+$/, ''));
        cloudPub = up.public_id;
        cloudRt = up.resource_type || 'image';
      } catch (e) { console.error('[cloudinary upload]', e.message); }
    }
    try { db.prepare('INSERT OR REPLACE INTO uploads(name,owner_id,created_at,public_id,resource_type) VALUES(?,?,?,?,?)').run(req.file.filename, req.user.id, nowMs(), cloudPub, cloudRt); } catch (e) {}
    /* لازم الملف يتخزن في Supabase قبل ما نقول للمستخدم إن الرفع نجح */
    if (pool) {
      try {
        const ok = await blobPut('media/' + req.file.filename, fs.readFileSync(req.file.path));
        if (!ok) throw new Error('blobPut failed');
      } catch (e) {
        console.error('[persist] media', e.message);
        try { fs.unlinkSync(req.file.path); } catch (e2) {}
        try { db.prepare('DELETE FROM uploads WHERE name = ?').run(req.file.filename); } catch (e2) {}
        return res.status(500).json({ error: 'الرفع فشل، جرب تاني' });
      }
    }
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

/* تسجيل توكن FCM لجهاز أندرويد/آيفون — التخزين بس، الإرسال لسه مش مفعّل */
app.post('/api/push/device', requireAuth, (req, res) => {
  const token = clampStr(req.body.token, 400).trim();
  const platform = req.body.platform === 'ios' ? 'ios' : 'android';
  if (!token) return res.status(400).json({ error: 'توكن ناقص' });
  try {
    db.prepare('INSERT INTO push_devices(token,user_id,platform,created_at) VALUES(?,?,?,?) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform')
      .run(token, req.user.id, platform, nowMs());
  } catch (e) { return res.status(500).json({ error: 'مشكلة في التسجيل' }); }
  res.json({ ok: true });
});

app.post('/api/push/subscribe', requireAuth, (req, res) => {
  const sub = req.body || {};
  if (!sub.endpoint || !sub.keys) return res.status(400).json({ error: 'بيانات ناقصة' });
  db.prepare('INSERT INTO push_subs(user_id,endpoint,p256dh,auth,created_at) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id')
    .run(req.user.id, sub.endpoint, sub.keys.p256dh, sub.keys.auth, nowMs());
  res.json({ ok: true });
});

/* ---------- إشعارات أندرويد (FCM) ---------- */
let fcm = null;
try {
  const admin = require('firebase-admin');
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const creds = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    admin.initializeApp({ credential: admin.credential.cert(creds) });
    fcm = admin.messaging();
    console.log('[fcm] ready');
  } else {
    console.log('[fcm] no FIREBASE_SERVICE_ACCOUNT, android push off');
  }
} catch (e) {
  console.warn('[fcm] disabled:', e.message);
}

async function pushFcm(userId, payload) {
  if (!fcm) return;
  let rows = [];
  try {
    rows = db.prepare('SELECT token FROM push_devices WHERE user_id = ?').all(userId);
  } catch (e) { return; }
  for (const r of rows) {
    try {
      await fcm.send({
        token: r.token,
        notification: { title: payload.title, body: payload.body },
        data: { chatId: String(payload.chatId || '') },
        android: { priority: 'high', notification: { channelId: 'messages' } },
      });
    } catch (e) {
      const code = e && e.code ? e.code : '';
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-argument') {
        try { db.prepare('DELETE FROM push_devices WHERE token = ?').run(r.token); } catch (e2) {}
      }
    }
  }
}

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

/* ---------------- cloudinary ---------------- */
const CLD = {
  cloud: process.env.CLOUDINARY_CLOUD_NAME || '',
  key: process.env.CLOUDINARY_API_KEY || '',
  secret: process.env.CLOUDINARY_API_SECRET || ''
};
function cloudReady() { return !!(CLD.cloud && CLD.key && CLD.secret); }
async function cloudUpload(buf, filename, mime, publicId) {
  const ts = Math.floor(Date.now() / 1000);
  const params = { public_id: publicId, timestamp: ts, overwrite: 'false' };
  const toSign = Object.keys(params).sort().map((k) => k + '=' + params[k]).join('&');
  const sig = crypto.createHash('sha1').update(toSign + CLD.secret).digest('hex');
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime || 'application/octet-stream' }), filename);
  fd.append('api_key', CLD.key);
  for (const k of Object.keys(params)) fd.append(k, String(params[k]));
  fd.append('signature', sig);
  const r = await fetch('https://api.cloudinary.com/v1_1/' + CLD.cloud + '/auto/upload', { method: 'POST', body: fd });
  let j = {};
  try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error('cloudinary ' + r.status + ' ' + ((j.error && j.error.message) || 'upload failed'));
  return j;
}
function cloudDeliveryUrl(publicId, ext, resourceType) {
  const rt = resourceType || 'image';
  const tr = rt === 'image' ? 'f_auto,q_auto/' : '';
  const path = tr + publicId + (ext ? '.' + ext : '');
  const sig = crypto.createHash('sha1').update(path + CLD.secret).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').slice(0, 8);
  return 'https://res.cloudinary.com/' + CLD.cloud + '/' + rt + '/upload/s--' + sig + '--/' + path;
}
async function cloudFetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) return { ok: false, status: r.status };
  const b = Buffer.from(await r.arrayBuffer());
  return { ok: true, buf: b };
}

/* ---------------- admin ---------------- */
/* schema check (admin only): confirms the additive columns/indexes are present on the live db */
app.get('/api/admin/schema', requireAuth, requireAdmin, (req, res) => {
  const cols = (t) => { try { return db.prepare('PRAGMA table_info(' + t + ')').all().map((c) => c.name); } catch (e) { return []; } };
  const idx = (t) => { try { return db.prepare('PRAGMA index_list(' + t + ')').all().map((c) => c.name); } catch (e) { return []; } };
  res.json({ messages: cols('messages'), games: cols('games'), messagesIdx: idx('messages'), gamesIdx: idx('games') });
});
/* attachments -> cloudinary: batched, verified, originals left untouched */
app.post('/api/admin/cloudinary', requireAuth, requireAdmin, async (req, res) => {
  if (!cloudReady()) return res.status(400).json({ error: 'cloudinary env missing' });
  const op = String(req.body.op || 'scan');
  const pending = db.prepare("SELECT id, chat_id, file_url, file_name, file_size, mime FROM messages WHERE file_url IS NOT NULL AND file_public_id IS NULL ORDER BY id").all();
  const total = db.prepare('SELECT COUNT(*) c FROM messages WHERE file_url IS NOT NULL').get().c;
  const done = db.prepare('SELECT COUNT(*) c FROM messages WHERE file_public_id IS NOT NULL').get().c;
  if (op === 'scan') {
    return res.json({ cloud: CLD.cloud, total, done, pending: pending.length, rows: pending.map((r) => ({ id: r.id, name: r.file_name, size: r.file_size, mime: r.mime, url: r.file_url })) });
  }
  if (op === 'verify') {
    const rows = db.prepare('SELECT id, file_url, file_public_id FROM messages WHERE file_public_id IS NOT NULL ORDER BY id').all();
    if (!rows.length) return res.json({ checked: 0, matched: 0, results: [] });
    const ids = rows.map((r) => r.file_public_id);
    const auth = 'Basic ' + Buffer.from(CLD.key + ':' + CLD.secret).toString('base64');
    const listUrl = 'https://api.cloudinary.com/v1_1/' + CLD.cloud + '/resources/image/upload?max_results=100&public_ids[]=' + ids.map(encodeURIComponent).join('&public_ids[]=');
    const lr = await fetch(listUrl, { headers: { Authorization: auth } });
    const lj = await lr.json();
    const byId = {};
    for (const x of (lj.resources || [])) byId[x.public_id] = x;
    const out = [];
    for (const row of rows) {
      const name = String(row.file_url).split('/').pop();
      let buf = null;
      try { buf = await blobGet('media/' + name); } catch (e) {}
      if (!buf) { try { buf = fs.readFileSync(path.join(UPLOAD_DIR, name)); } catch (e) {} }
      const rs = byId[row.file_public_id] || null;
      const md5 = buf ? crypto.createHash('md5').update(buf).digest('hex') : null;
      out.push({ id: row.id, md5, etag: rs ? rs.etag : null, hashMatch: !!(md5 && rs && rs.etag && md5 === rs.etag), bytesOriginal: buf ? buf.length : null, bytesCloud: rs ? rs.bytes : null, url: rs ? rs.secure_url : null });
    }
    return res.json({ checked: out.length, matched: out.filter((x) => x.hashMatch).length, results: out });
  }
  if (op !== 'run') return res.status(400).json({ error: 'bad op' });
  const limit = Math.max(1, Math.min(Number(req.body.limit) || 5, 20));
  const out = [];
  for (const row of pending.slice(0, limit)) {
    const name = String(row.file_url).split('/').pop();
    let buf = null;
    try { buf = await blobGet('media/' + name); } catch (e) {}
    if (!buf) { try { buf = fs.readFileSync(path.join(UPLOAD_DIR, name)); } catch (e) {} }
    if (!buf) { out.push({ id: row.id, name, error: 'original missing' }); continue; }
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    try {
      const up = await cloudUpload(buf, name, row.mime, 'chatapp/' + name.replace(/\.[^.]+$/, ''));
      let readable = false;
      let shaMatch = false;
      let how = '';
      try {
        const got = await cloudFetchBytes(up.secure_url);
        if (got.ok) {
          readable = got.buf.length > 0;
          shaMatch = crypto.createHash('sha256').update(got.buf).digest('hex') === sha;
          how = 'download http ' + 200 + (shaMatch ? ' sha256 match' : ' sha256 differs (re-encoded on delivery)');
        } else { how = 'download http ' + got.status; }
      } catch (e) { how = 'download error ' + e.message; }
      const bytesMatch = Number(up.bytes) === buf.length;
      const verified = readable && bytesMatch;
      how = how + '; stored bytes ' + up.bytes + ' vs original ' + buf.length + (bytesMatch ? ' match' : ' MISMATCH');
      if (!verified) { out.push({ id: row.id, name, sha256: sha, public_id: up.public_id, url: up.secure_url, verified: false, how }); continue; }
      db.prepare('UPDATE messages SET file_public_id = ?, file_secure_url = ? WHERE id = ?').run(up.public_id, up.secure_url, row.id);
      dirty = true;
      out.push({ id: row.id, name, bytes: buf.length, sha256: sha, shaMatch, public_id: up.public_id, url: up.secure_url, verified: true, how });
    } catch (e) {
      out.push({ id: row.id, name, error: e.message });
    }
  }
  const after = db.prepare('SELECT COUNT(*) c FROM messages WHERE file_public_id IS NOT NULL').get().c;
  res.json({ cloud: CLD.cloud, total, doneBefore: done, doneAfter: after, pendingBefore: pending.length, results: out });
});
/* read-only: chat avatars and whether the file behind each one actually exists */
app.get('/api/admin/chat-avatars', requireAuth, requireAdmin, async (req, res) => {
  const rows = db.prepare("SELECT id, type, title, avatar FROM chats WHERE avatar IS NOT NULL AND avatar != '' ORDER BY id").all();
  const out = [];
  for (const c of rows) {
    const name = String(c.avatar).split('?')[0].split('/').pop();
    let exists = false;
    let where = 'missing';
    const cu = db.prepare('SELECT public_id, resource_type FROM uploads WHERE name = ?').get(name);
    if (cu && cu.public_id && cloudReady()) {
      try {
        const ext = (path.extname(name) || '').toLowerCase().slice(1).replace(/[^.a-z0-9]/g, '');
        const r = await fetch(cloudDeliveryUrl(cu.public_id, ext, cu.resource_type), { method: 'HEAD' });
        if (r.ok) { exists = true; where = 'cloudinary'; }
      } catch (e) {}
    }
    if (!exists) {
      try { const buf = await blobGet('media/' + name); if (buf && buf.length) { exists = true; where = 'postgres blob'; } } catch (e) {}
    }
    if (!exists) {
      try { if (fs.existsSync(path.join(UPLOAD_DIR, name))) { exists = true; where = 'disk'; } } catch (e) {}
    }
    out.push({ id: c.id, type: c.type, title: c.title || '', avatar: c.avatar, exists, where });
  }
  res.json({ chats: out.length, checked: out });
});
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
    ? db.prepare("SELECT * FROM users WHERE lower(name) LIKE ? ESCAPE '!' OR lower(username) LIKE ? ESCAPE '!' ORDER BY id DESC LIMIT 200").all(likeArg(q), likeArg(q))
    : db.prepare('SELECT * FROM users ORDER BY id DESC LIMIT 200').all();
  res.json({ users: rows.map((u) => ({ ...userPublic(u), email: u.email || '', banned: !!u.banned, createdAt: u.created_at, lastSeen: u.last_seen })) });
});

app.post('/api/admin/users/:id/ban', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  if (u.role === 'admin') return res.status(400).json({ error: 'مش ممكن تحظر أدمن' });
  db.prepare('UPDATE users SET banned = ?, ban_reason = ?, ban_ip = ? WHERE id = ?')
    .run(req.body.banned ? 1 : 0, clampStr(req.body.reason, 200), clampStr(req.body.banIp, 60), id);
  invalidateUser(id);
  logAdmin(req.user.id, req.body.banned ? 'ban' : 'unban', id, clampStr(req.body.reason, 200));
  if (req.body.banned) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    for (const ws of (online.get(id) || [])) try { ws.close(); } catch (e) {}
  }
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/make-admin', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(req.body.admin ? 'admin' : 'user', id);
  invalidateUser(id);
  logAdmin(req.user.id, 'make-admin', id, req.body.admin ? 'on' : 'off');
  res.json({ ok: true });
});

/* ---------- ملف المستخدم الكامل (لوحة الإدارة) ---------- */
app.get('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const u = getUser(Number(req.params.id));
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  const msgs = db.prepare('SELECT COUNT(*) c FROM messages WHERE sender_id = ?').get(u.id).c;
  const files = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(file_size),0) s FROM messages WHERE sender_id = ? AND file_url IS NOT NULL").get(u.id);
  const chats = db.prepare('SELECT COUNT(*) c FROM chat_members WHERE user_id = ?').get(u.id).c;
  const sessions = db.prepare('SELECT COUNT(*) c FROM sessions WHERE user_id = ?').get(u.id).c;
  const devices = db.prepare('SELECT ip, ua, MAX(last_seen) t FROM devices WHERE user_id = ? GROUP BY ip, ua ORDER BY t DESC LIMIT 6').all(u.id);
  const recent = db.prepare(`SELECT m.*, c.title AS chat_title, c.type AS chat_type FROM messages m
    JOIN chats c ON c.id = m.chat_id WHERE m.sender_id = ? ORDER BY m.id DESC LIMIT 30`).all(u.id)
    .map((r) => Object.assign(messageOut(r), { chatTitle: r.chat_type === 'direct' ? 'محادثة' : (r.chat_title || 'جروب') }));
  const attachments = db.prepare(`SELECT m.id, m.file_url, m.file_name, m.file_size, m.mime, m.created_at, c.title AS chat_title
    FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.sender_id = ? AND m.file_url IS NOT NULL ORDER BY m.id DESC LIMIT 30`).all(u.id);
  const lastLogin = db.prepare('SELECT MAX(created_at) t FROM sessions WHERE user_id = ?').get(u.id).t || u.last_seen || 0;
  res.json({
    user: {
      id: u.id, username: u.username, name: u.name, email: u.email || '', bio: u.bio || '',
      avatar: u.avatar || null, role: u.role, perms: u.perms || '', banned: !!u.banned,
      banReason: u.ban_reason || '', createdAt: u.created_at, lastSeen: u.last_seen || 0, lastLogin
    },
    stats: { messages: msgs, files: files.c, fileBytes: files.s || 0, chats, sessions, devices: devices.length },
    devices: devices.map((d) => ({ ip: d.ip, ua: d.ua, lastSeen: d.t })),
    recent, attachments
  });
});

/* ---------- إعادة تعيين الباسورد ---------- */
app.post('/api/admin/users/:id/reset-password', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  if (u.role === 'admin' && u.id !== req.user.id) return res.status(403).json({ error: 'مش ممكن تعيد تعيين باسورد أدمن تاني' });
  const tmp = 'tmp-' + crypto.randomBytes(4).toString('hex');
  db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(bcrypt.hashSync(tmp, 10), id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  invalidateUser(id);
  logAdmin(req.user.id, 'reset-password', id, '');
  res.json({ password: tmp });
});

/* ---------- حذف مستخدم نهائي ---------- */
app.post('/api/admin/users/:id/delete', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) return res.status(404).json({ error: 'المستخدم مش موجود' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'مش ممكن تحذف نفسك' });
  if (u.role === 'admin') return res.status(403).json({ error: 'مش ممكن تحذف أدمن' });
  const media = db.prepare("SELECT file_url FROM messages WHERE sender_id = ? AND file_url IS NOT NULL").all(id)
    .map((r) => String(r.file_url).split('/').pop()).filter(Boolean);
  const tx = [
    'DELETE FROM chat_members WHERE user_id = ?',
    'DELETE FROM messages WHERE sender_id = ?',
    'DELETE FROM reactions WHERE user_id = ?',
    'DELETE FROM poll_votes WHERE user_id = ?',
    'DELETE FROM sessions WHERE user_id = ?',
    'DELETE FROM devices WHERE user_id = ?',
    'DELETE FROM push_subs WHERE user_id = ?',
    'DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?',
    'DELETE FROM stories WHERE user_id = ?',
    'DELETE FROM folders WHERE user_id = ?',
    'DELETE FROM scheduled WHERE sender_id = ?',
    'DELETE FROM reports WHERE reporter_id = ? OR target_user_id = ?',
    'DELETE FROM uploads WHERE owner_id = ?'
  ];
  for (const q of tx) {
    const n = (q.match(/\?/g) || []).length;
    try { db.prepare(q).run.apply(db.prepare(q), new Array(n).fill(id)); } catch (e) { console.error('[del-user]', e.message); }
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  invalidateUser(id);
  for (const n of media) {
    try { fs.unlinkSync(path.join(UPLOAD_DIR, n)); } catch (e) {}
    blobDel('media/' + n).catch(function () {});
  }
  logAdmin(req.user.id, 'delete-user', id, u.username);
  res.json({ ok: true, media: media.length });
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
  res.json({ settings: Object.assign(publicConfig(), {
    terms: getSetting('terms'),
    privacy: getSetting('privacy'),
    bannedWords: getSetting('bannedWords'),
    rateLimit: Number(getSetting('rateLimit')) || 0
  }) });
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
  if (b.terms !== undefined) setSetting('terms', clampStr(b.terms, 8000));
  if (b.privacy !== undefined) setSetting('privacy', clampStr(b.privacy, 8000));
  if (b.bannedWords !== undefined) setSetting('bannedWords', clampStr(b.bannedWords, 2000));
  if (b.rateLimit !== undefined) setSetting('rateLimit', String(Math.max(0, Math.min(120, Number(b.rateLimit) || 0))));
  if (b.maintenance !== undefined) setSetting('maintenance', b.maintenance ? '1' : '0');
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
  /* كل الرسايل اللي في محادثاته بقت "واصلة" للجهاز */
  try {
    const myChats = db.prepare('SELECT chat_id FROM chat_members WHERE user_id = ?').all(u.id).map((r) => r.chat_id);
    for (const chId of myChats) {
      const top = db.prepare('SELECT COALESCE(MAX(id),0) m FROM messages WHERE chat_id = ?').get(chId).m;
      if (!top) continue;
      const before = db.prepare('SELECT delivered_up_to FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chId, u.id);
      db.prepare('UPDATE chat_members SET delivered_up_to = MAX(delivered_up_to, ?) WHERE chat_id = ? AND user_id = ?').run(top, chId, u.id);
      if (!before || before.delivered_up_to < top) {
        const senders = db.prepare('SELECT DISTINCT sender_id FROM messages WHERE chat_id = ? AND id <= ?').all(chId, top).map((r) => r.sender_id).filter((id) => id && id !== u.id);
        for (const sid of senders) {
          const own = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND sender_id = ? ORDER BY id DESC LIMIT 1').get(chId, sid);
          if (own) emitTo([sid], { type: 'receipt', chatId: chId, message: messageOut(own) });
        }
      }
    }
  } catch (e) {}

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (m.type === 'typing' && m.chatId && isMember(Number(m.chatId), u.id)) {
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



/* ================= الألعاب داخل المحادثة ================= */
const XO_LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const GAME_LETTERS = ['أ','ب','ت','ج','ح','خ','د','ر','س','ش','ص','ط','ع','ف','ق','ك','ل','م','ن','هـ','و','ي'];
const GAME_CATS = ['اسم', 'حيوان', 'نبات', 'جماد', 'بلاد'];

function normAr(s) {
  return String(s || '').trim().toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}
function gameOut(row) {
  let state = {};
  try { state = JSON.parse(row.state || '{}'); } catch (e) { state = {}; }
  return { id: row.id, chatId: row.chat_id, kind: row.kind, state, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at };
}
function gameRow(id) { return db.prepare('SELECT * FROM games WHERE id = ?').get(id); }
function saveGame(id, state) {
  db.prepare('UPDATE games SET state = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(state), nowMs(), id);
  const row = gameRow(id);
  const out = gameOut(row);
  for (const uid of memberIds(row.chat_id)) emitTo([uid], { type: 'game', chatId: row.chat_id, game: out });
  return out;
}
function xoWinner(board) {
  for (const l of XO_LINES) {
    const [a, b, c] = l;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { symbol: board[a], line: l };
  }
  return board.every(Boolean) ? { symbol: null, line: null } : null;
}
function newGameState(kind, userId, name) {
  if (kind === 'xo') {
    return { board: new Array(9).fill(null), players: [{ id: userId, name, symbol: 'X' }], turn: null, status: 'waiting', winner: null, line: null };
  }
  return {
    letter: GAME_LETTERS[Math.floor(Math.random() * GAME_LETTERS.length)],
    categories: GAME_CATS.slice(), round: 1, maxRounds: 3, endsAt: 0, reviewEndsAt: 0, reviews: {},
    answers: {}, scores: { [userId]: 0 }, players: [{ id: userId, name }],
    status: 'waiting', lastRound: null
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
    detail[c] = { [p1]: { answer: (state.answers[p1] || {})[c] || '', score: s1, ok: !!valid1 }, [p2]: { answer: (state.answers[p2] || {})[c] || '', score: s2, ok: !!valid2 } };
  }
  state.lastRound = { letter: state.letter, detail };
  state.status = 'scoring';
  state.endsAt = 0;
  state.reviewEndsAt = 0;
  return state;
}

/* بدء لعبة */
app.post('/api/chats/:id/games', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو في المحادثة' });
  const kind = req.body.kind === 'categories' ? 'categories' : 'xo';
  const t = nowMs();
  const state = newGameState(kind, req.user.id, req.user.name);
  const r = db.prepare('INSERT INTO games(chat_id,kind,state,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(chatId, kind, JSON.stringify(state), req.user.id, t, t);
  const id = Number(r.lastInsertRowid);
  const msg = db.prepare('INSERT INTO messages(chat_id,sender_id,type,body,created_at) VALUES(?,?,?,?,?)')
    .run(chatId, req.user.id, 'game', String(id), t);
  const msgId = Number(msg.lastInsertRowid);
  const out = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId));
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'message', chatId, message: out });
  const g = gameOut(gameRow(id));
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'game', chatId, game: g });
  res.json({ game: g, message: out });
});

/* قراءة حالة لعبة (وتحسب انتهاء الوقت لو محتاج) */
app.get('/api/games/:id', requireAuth, (req, res) => {
  const row = gameRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'اللعبة مش موجودة' });
  if (!isMember(row.chat_id, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  let g = gameOut(row);
  const st = g.state;
  if (g.kind === 'categories' && st.status === 'answering' && st.endsAt && nowMs() > st.endsAt) {
    st.status = 'review';
    st.reviews = {};
    st.reviewEndsAt = nowMs() + 45000;
    st.endsAt = 0;
    st.stoppedBy = null;
    g = saveGame(g.id, st);
  }
  if (g.kind === 'categories' && st.status === 'review' && st.reviewEndsAt && nowMs() > st.reviewEndsAt) {
    g = saveGame(g.id, scoreRound(st));
  }
  res.json({ game: g });
});

/* انضمام للعبة */
app.post('/api/games/:id/join', requireAuth, (req, res) => {
  const row = gameRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'اللعبة مش موجودة' });
  if (!isMember(row.chat_id, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const g = gameOut(row);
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
  res.json({ game: saveGame(g.id, st) });
});

/* حركة / إجابة / جولة جديدة */
app.post('/api/games/:id/move', requireAuth, (req, res) => {
  const row = gameRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'اللعبة مش موجودة' });
  if (!isMember(row.chat_id, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const g = gameOut(row);
  let st = g.state;
  const action = String(req.body.action || 'move');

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
    return res.json({ game: saveGame(g.id, st) });
  }

  /* اسم حيوان نبات */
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
    return res.json({ game: saveGame(g.id, st) });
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
    return res.json({ game: saveGame(g.id, st) });
  }
  if (action === 'next') {
    if (st.status !== 'scoring') return res.status(400).json({ error: 'لسه فيه حد ماسلمش' });
    if (st.round >= st.maxRounds) { st.status = 'done'; return res.json({ game: saveGame(g.id, st) }); }
    st.round += 1;
    st.letter = GAME_LETTERS[Math.floor(Math.random() * GAME_LETTERS.length)];
    st.answers = {};
    st.status = 'answering';
    st.endsAt = nowMs() + 60000;
    st.lastRound = st.lastRound || null;
    return res.json({ game: saveGame(g.id, st) });
  }
  res.status(400).json({ error: 'حركة غير معروفة' });
});

/* ================= دفعة المميزات ١ ================= */

/* ---- ردود الفعل ---- */
app.post('/api/messages/:id/react', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const emoji = clampStr(req.body.emoji, 8);
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || !isMember(m.chat_id, req.user.id)) return res.status(403).json({ error: 'مش مسموح' });
  if (!emoji) return res.status(400).json({ error: 'اختار إيموجي' });
  const cur = db.prepare('SELECT * FROM reactions WHERE message_id = ? AND user_id = ?').get(id, req.user.id);
  if (cur && cur.emoji === emoji) db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ?').run(id, req.user.id);
  else db.prepare('INSERT INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji = excluded.emoji').run(id, req.user.id, emoji, nowMs());
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  for (const uid of memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
  res.json({ message: msg });
});

/* ---- تعديل رسالة ---- */
app.post('/api/messages/:id/edit', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m) return res.status(404).json({ error: 'الرسالة مش موجودة' });
  if (m.sender_id !== req.user.id) return res.status(403).json({ error: 'تقدر تعدل رسايلك بس' });
  if (m.deleted) return res.status(400).json({ error: 'رسالة محذوفة' });
  const body = clampStr(req.body.body, 4000).trim();
  if (!body) return res.status(400).json({ error: 'الرسالة فاضية' });
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(body, nowMs(), id);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  for (const uid of memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
  res.json({ message: msg });
});

/* ---- تثبيت رسالة ---- */
app.post('/api/messages/:id/pin', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || !isMember(m.chat_id, req.user.id)) return res.status(403).json({ error: 'مش مسموح' });
  db.prepare('UPDATE messages SET pinned = ? WHERE id = ?').run(req.body.pinned ? 1 : 0, id);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  for (const uid of memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: msg });
  res.json({ message: msg });
});

app.get('/api/chats/:id/pins', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND pinned = 1 AND deleted = 0 ORDER BY id DESC').all(chatId);
  res.json({ pins: rows.map(messageOut) });
});

/* ---- أرشفة / إشعارات الشات ---- */
app.post('/api/chats/:id/archive', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  db.prepare('UPDATE chat_members SET archived = ? WHERE chat_id = ? AND user_id = ?').run(req.body.archived ? 1 : 0, chatId, req.user.id);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.post('/api/chats/:id/favorite', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  db.prepare('UPDATE chat_members SET favorite = ? WHERE chat_id = ? AND user_id = ?').run(req.body.favorite ? 1 : 0, chatId, req.user.id);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.post('/api/chats/:id/notify', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const level = ['all', 'mentions', 'none'].includes(req.body.level) ? req.body.level : 'all';
  db.prepare('UPDATE chat_members SET notify = ?, muted = ? WHERE chat_id = ? AND user_id = ?').run(level, level === 'none' ? 1 : 0, chatId, req.user.id);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

/* ---- لينك دعوة ---- */
app.post('/api/chats/:id/invite', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || chat.type !== 'group') return res.status(400).json({ error: 'الجروبات بس' });
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  let code = chat.invite_code;
  if (!code) {
    code = crypto.randomBytes(6).toString('hex');
    db.prepare('UPDATE chats SET invite_code = ? WHERE id = ?').run(code, chatId);
  }
  res.json({ code, link: '/?join=' + code });
});

app.post('/api/join', requireAuth, (req, res) => {
  const code = clampStr(req.body.code, 40).trim();
  const chat = db.prepare('SELECT * FROM chats WHERE invite_code = ?').get(code);
  if (!chat) return res.status(404).json({ error: 'لينك الدعوة مش صحيح' });
  if (!isMember(chat.id, req.user.id)) {
    db.prepare('INSERT INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,?,?,?)').run(chat.id, req.user.id, 'member', nowMs(), nowMs());
    for (const uid of memberIds(chat.id)) emitTo([uid], { type: 'chat-new', chat: chatForUser(chat.id, uid) });
  }
  res.json({ chat: chatForUser(chat.id, req.user.id) });
});

/* ---- أدوار الجروب ---- */
app.post('/api/chats/:id/role', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'مش موجود' });
  const me = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, req.user.id);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ error: 'الأدمن بس' });
  const target = Number(req.body.userId);
  const role = ['admin', 'member'].includes(req.body.role) ? req.body.role : 'member';
  db.prepare('UPDATE chat_members SET role = ? WHERE chat_id = ? AND user_id = ?').run(role, chatId, target);
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: chatForUser(chatId, uid) });
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

app.post('/api/chats/:id/kick', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  const me = db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, req.user.id);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ error: 'الأدمن بس' });
  const target = Number(req.body.userId);
  if (target === req.user.id) return res.status(400).json({ error: 'مش ممكن تشيل نفسك' });
  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(chatId, target);
  emitTo([target], { type: 'chat-removed', chatId });
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'chat-new', chat: chatForUser(chatId, uid) });
  res.json({ ok: true });
});

/* ---- استطلاعات ---- */
app.post('/api/chats/:id/poll', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const question = clampStr(req.body.question, 200).trim();
  const options = (Array.isArray(req.body.options) ? req.body.options : []).map((o) => clampStr(o, 80).trim()).filter(Boolean).slice(0, 10);
  if (!question || options.length < 2) return res.status(400).json({ error: 'اكتب سؤال واختيارين على الأقل' });
  const t = nowMs();
  const r = db.prepare('INSERT INTO messages(chat_id,sender_id,type,body,created_at) VALUES(?,?,?,?,?)').run(chatId, req.user.id, 'poll', question, t);
  const mid = Number(r.lastInsertRowid);
  db.prepare('INSERT INTO polls(chat_id,message_id,question,options,multi,created_by,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(chatId, mid, question, JSON.stringify(options), req.body.multi ? 1 : 0, req.user.id, t);
  db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(t, chatId);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(mid));
  for (const uid of memberIds(chatId)) emitTo([uid], { type: 'message', chatId, message: msg });
  res.json({ message: msg });
});

app.post('/api/polls/:id/vote', requireAuth, (req, res) => {
  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(Number(req.params.id));
  if (!poll) return res.status(404).json({ error: 'الاستطلاع مش موجود' });
  if (!isMember(poll.chat_id, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const opt = Number(req.body.opt);
  const cur = db.prepare('SELECT * FROM poll_votes WHERE poll_id = ? AND user_id = ?').get(poll.id, req.user.id);
  if (cur && cur.opt === opt) db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').run(poll.id, req.user.id);
  else db.prepare('INSERT INTO poll_votes(poll_id,user_id,opt) VALUES(?,?,?) ON CONFLICT(poll_id,user_id) DO UPDATE SET opt = excluded.opt').run(poll.id, req.user.id, opt);
  const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(poll.message_id));
  for (const uid of memberIds(poll.chat_id)) emitTo([uid], { type: 'message-update', chatId: poll.chat_id, message: msg });
  res.json({ message: msg });
});

/* ---- جدولة رسالة ---- */
app.post('/api/chats/:id/schedule', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const body = clampStr(req.body.body, 4000).trim();
  const sendAt = Number(req.body.sendAt);
  if (!body) return res.status(400).json({ error: 'الرسالة فاضية' });
  if (!sendAt || sendAt < nowMs() + 30000) return res.status(400).json({ error: 'اختار وقت بعد ٣٠ ثانية على الأقل' });
  db.prepare('INSERT INTO scheduled(chat_id,sender_id,body,send_at) VALUES(?,?,?,?)').run(chatId, req.user.id, body, sendAt);
  res.json({ ok: true, sendAt });
});

app.get('/api/scheduled', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT s.*, c.title, c.type FROM scheduled s JOIN chats c ON c.id = s.chat_id WHERE s.sender_id = ? AND s.sent = 0 ORDER BY s.send_at').all(req.user.id);
  res.json({ scheduled: rows });
});

function dispatchScheduled() {
  try {
    const due = db.prepare('SELECT * FROM scheduled WHERE sent = 0 AND send_at <= ?').all(nowMs());
    for (const s of due) {
      if (!isMember(s.chat_id, s.sender_id)) { db.prepare('UPDATE scheduled SET sent = 2 WHERE id = ?').run(s.id); continue; }
      const t = nowMs();
      const r = db.prepare('INSERT INTO messages(chat_id,sender_id,type,body,created_at) VALUES(?,?,?,?,?)').run(s.chat_id, s.sender_id, 'text', s.body, t);
      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(t, s.chat_id);
      db.prepare('UPDATE scheduled SET sent = 1 WHERE id = ?').run(s.id);
      const msg = messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(r.lastInsertRowid)));
      const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(s.chat_id);
      for (const uid of memberIds(s.chat_id)) {
        emitTo([uid], { type: 'message', chatId: s.chat_id, message: msg });
        if (uid !== s.sender_id) notifyUser(uid, s.chat_id, msg, chat);
      }
    }
  } catch (e) { console.error('[schedule]', e.message); }
}
setInterval(dispatchScheduled, 20000);

/* ---- مجلدات ---- */
function folderIds(v) {
  return (Array.isArray(v) ? v : []).map(Number).filter((n) => n > 0).slice(0, 200);
}
app.get('/api/folders', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM folders WHERE user_id = ? ORDER BY id').all(req.user.id);
  res.json({ folders: rows.map((f) => ({ id: f.id, name: f.name, emoji: f.emoji, chatIds: safeJSON(f.chat_ids) || [] })) });
});
app.post('/api/folders', requireAuth, (req, res) => {
  const name = clampStr(req.body.name, 40).trim();
  if (!name) return res.status(400).json({ error: 'اسم المجلد مطلوب' });
  const r = db.prepare('INSERT INTO folders(user_id,name,emoji,chat_ids,created_at) VALUES(?,?,?,?,?)')
    .run(req.user.id, name, clampStr(req.body.emoji, 4) || '📁', JSON.stringify(folderIds(req.body.chatIds)), nowMs());
  res.json({ id: Number(r.lastInsertRowid) });
});
app.post('/api/folders/:id', requireAuth, (req, res) => {
  const f = db.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!f) return res.status(404).json({ error: 'مش موجود' });
  db.prepare('UPDATE folders SET name = ?, emoji = ?, chat_ids = ? WHERE id = ?')
    .run(clampStr(req.body.name, 40) || f.name, clampStr(req.body.emoji, 4) || f.emoji, JSON.stringify(req.body.chatIds === undefined ? (safeJSON(f.chat_ids) || []) : folderIds(req.body.chatIds)), f.id);
  res.json({ ok: true });
});
app.post('/api/folders/:id/delete', requireAuth, (req, res) => {
  db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json({ ok: true });
});

/* ---- الحالة ---- */
app.post('/api/me/status', requireAuth, (req, res) => {
  const st = ['online', 'busy', 'away'].includes(req.body.status) ? req.body.status : 'online';
  db.prepare('UPDATE users SET status = ?, about = ? WHERE id = ?').run(st, clampStr(req.body.about, 120), req.user.id);
  invalidateUser(req.user.id);
  const u = userPublic(getUser(req.user.id));
  emitTo([req.user.id], { type: 'user', user: u });
  res.json({ user: u });
});

/* ---- قائمة المحظورين ---- */
app.get('/api/blocks', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ?').all(req.user.id);
  res.json({ blocked: rows.map(userPublic) });
});

/* ---- بحث متقدم ---- */
app.get('/api/search/advanced', requireAuth, (req, res) => {
  const q = clampStr(req.query.q, 80).trim();
  const from = Number(req.query.from) || 0;
  const to = Number(req.query.to) || 0;
  const type = clampStr(req.query.type, 12);
  const sender = Number(req.query.sender) || 0;
  const chatId = Number(req.query.chatId) || 0;
  let sql = `SELECT m.*, c.type AS chat_type, c.title AS chat_title FROM messages m
    JOIN chats c ON c.id = m.chat_id
    JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
    WHERE m.deleted = 0`;
  const args = [req.user.id];
  if (q) { sql += " AND m.body LIKE ? ESCAPE '!'"; args.push(likeArg(q)); }
  if (from) { sql += ' AND m.created_at >= ?'; args.push(from); }
  if (to) { sql += ' AND m.created_at <= ?'; args.push(to); }
  if (type) { sql += ' AND m.type = ?'; args.push(type); }
  if (sender) { sql += ' AND m.sender_id = ?'; args.push(sender); }
  if (chatId) { sql += ' AND m.chat_id = ?'; args.push(chatId); }
  sql += ' ORDER BY m.id DESC LIMIT 80';
  const st = db.prepare(sql);
  const rows = st.all.apply(st, args);
  res.json({ messages: rows.map((r) => ({ ...messageOut(r), chatTitle: r.chat_title })) });
});

/* ---- صفحات السياسة (عامة) ---- */
app.get('/api/pages', (req, res) => {
  res.json({ terms: getSetting('terms'), privacy: getSetting('privacy'), maintenance: getSetting('maintenance') === '1' });
});

/* ---- نسخة احتياطية ---- */
app.get('/api/admin/backup', requireAuth, requireAdmin, async (req, res) => {
  try {
    const tmp = path.join(DATA_DIR, 'backup-' + Date.now() + '.db');
    db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
    res.download(tmp, 'chat-backup-' + new Date().toISOString().slice(0, 10) + '.db', () => { try { fs.unlinkSync(tmp); } catch (e) {} });
  } catch (e) { res.status(500).json({ error: 'مشكلة في النسخ' }); }
});

/* ---- سجل الأدمن ---- */
function logAdmin(adminId, action, target, detail) {
  try { db.prepare('INSERT INTO admin_log(admin_id,action,target,detail,created_at) VALUES(?,?,?,?,?)').run(adminId, action, String(target || ''), String(detail || ''), nowMs()); } catch (e) {}
}
/* ---- نسخة احتياطية كاملة (قراءة فقط): السكيما + كل الصفوف + كل المرفقات ---- */
app.get('/api/admin/backup-full', requireAuth, requireAdmin, async (req, res) => {
  try {
    const schema = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name").all();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const data = {}; const counts = {};
    for (const t of tables) {
      try { const rows = db.prepare('SELECT * FROM "' + t.name + '"').all(); data[t.name] = rows; counts[t.name] = rows.length; } catch (e) {}
    }
    const names = db.prepare('SELECT name FROM uploads').all().map((r) => r.name);
    const media = [];
    for (const n of names) {
      let buf = null;
      try { const lp = path.join(UPLOAD_DIR, n); if (fs.existsSync(lp)) buf = fs.readFileSync(lp); } catch (e) {}
      if (!buf) { try { buf = await blobGet('media/' + n); } catch (e) {} }
      if (!buf) continue;
      media.push({ name: n, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), b64: buf.toString('base64') });
    }
    const out = {
      meta: { createdAt: new Date().toISOString(), format: 'chat-app-backup/1', counts, mediaCount: media.length, mediaBytes: media.reduce((a, m) => a + m.size, 0) },
      schema: schema.map((x) => ({ type: x.type, name: x.name, sql: x.sql })),
      tables: data, media
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="chat-app-backup-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json"');
    res.send(JSON.stringify(out));
    logAdmin(req.user.id, 'backup', 'all', 'rows=' + Object.values(counts).reduce((a, b) => a + b, 0) + ' media=' + media.length);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/admin/log', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT l.*, u.name AS admin_name FROM admin_log l LEFT JOIN users u ON u.id = l.admin_id ORDER BY l.id DESC LIMIT 200').all();
  res.json({ log: rows });
});

/* ---- مشرفين وصلاحيات ---- */
app.post('/api/admin/users/:id/role', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const role = ['user', 'moderator', 'admin'].includes(req.body.role) ? req.body.role : 'user';
  const perms = Array.isArray(req.body.perms) ? req.body.perms.join(',') : '';
  db.prepare('UPDATE users SET role = ?, perms = ? WHERE id = ?').run(role, perms, id);
  invalidateUser(id);
  logAdmin(req.user.id, 'role', id, role + ' ' + perms);
  res.json({ ok: true });
});

/* ---- قرار بلاغ ---- */
app.post('/api/admin/reports/:id/decision', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const rep = db.prepare('SELECT * FROM reports WHERE id = ?').get(id);
  if (!rep) return res.status(404).json({ error: 'مش موجود' });
  const action = req.body.action;
  if (action === 'delete_message' && rep.message_id) {
    db.prepare('UPDATE messages SET deleted = 1, body = ?, file_url = NULL WHERE id = ?').run('', rep.message_id);
    const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(rep.message_id);
    if (m) for (const uid of memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: messageOut(m) });
  } else if (action === 'ban_user' && rep.target_user_id) {
    db.prepare('UPDATE users SET banned = 1, ban_reason = ? WHERE id = ?').run('بلاغ', rep.target_user_id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(rep.target_user_id);
  }
  db.prepare('UPDATE reports SET status = ? WHERE id = ?').run('resolved', id);
  logAdmin(req.user.id, 'report:' + action, rep.message_id || rep.target_user_id, rep.reason);
  res.json({ ok: true });
});


/* ================= دفعة المميزات ٢ ================= */

/* ---- الستوري ٢٤ ساعة ---- */
app.post('/api/stories', requireAuth, (req, res) => {
  const url = clampStr(req.body.mediaUrl, 400);
  if (!/^\/uploads\/[a-z0-9.-]+$/i.test(url)) return res.status(400).json({ error: 'ارفع صورة أو فيديو الأول' });
  const type = req.body.mediaType === 'video' ? 'video' : 'image';
  const t = nowMs();
  const r = db.prepare('INSERT INTO stories(user_id,media_url,media_type,caption,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .run(req.user.id, url, type, clampStr(req.body.caption, 200), t, t + 24 * 3600 * 1000);
  res.json({ id: Number(r.lastInsertRowid) });
});

app.get('/api/stories', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT s.*, u.name, u.avatar FROM stories s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? ORDER BY s.created_at DESC').all(nowMs());
  const blocked = db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?').all(req.user.id).map((r) => r.blocked_id);
  const byUser = {};
  for (const r of rows) {
    if (blocked.includes(r.user_id)) continue;
    byUser[r.user_id] = byUser[r.user_id] || { user: { id: r.user_id, name: r.name, avatar: r.avatar }, items: [] };
    const seen = !!db.prepare('SELECT 1 FROM story_views WHERE story_id = ? AND user_id = ?').get(r.id, req.user.id);
    byUser[r.user_id].items.push({ id: r.id, url: r.media_url, type: r.media_type, caption: r.caption, createdAt: r.created_at, seen });
  }
  res.json({ stories: Object.values(byUser) });
});

app.post('/api/stories/:id/view', requireAuth, (req, res) => {
  db.prepare('INSERT OR IGNORE INTO story_views(story_id,user_id,created_at) VALUES(?,?,?)').run(Number(req.params.id), req.user.id, nowMs());
  res.json({ ok: true });
});

app.get('/api/stories/:id/views', requireAuth, (req, res) => {
  const st = db.prepare('SELECT * FROM stories WHERE id = ?').get(Number(req.params.id));
  if (!st || st.user_id !== req.user.id) return res.status(403).json({ error: 'مش مسموح' });
  const rows = db.prepare('SELECT u.name FROM story_views v JOIN users u ON u.id = v.user_id WHERE v.story_id = ?').all(st.id);
  res.json({ viewers: rows.map((r) => r.name) });
});

app.post('/api/stories/:id/delete', requireAuth, (req, res) => {
  const st = db.prepare('SELECT * FROM stories WHERE id = ?').get(Number(req.params.id));
  if (!st || (st.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(403).json({ error: 'مش مسموح' });
  db.prepare('DELETE FROM stories WHERE id = ?').run(st.id);
  res.json({ ok: true });
});

/* ---- رسائل تختفي ---- */
app.post('/api/chats/:id/disappear', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const secs = Math.max(0, Math.min(7 * 24 * 3600, Number(req.body.seconds) || 0));
  db.prepare('UPDATE chats SET disappear = ? WHERE id = ?').run(secs, chatId);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

function cleanupExpired() {
  try {
    const rows = db.prepare('SELECT * FROM messages WHERE expire_at IS NOT NULL AND expire_at < ? AND deleted = 0').all(nowMs());
    for (const m of rows) {
      db.prepare('UPDATE messages SET deleted = 1, body = ?, file_url = NULL WHERE id = ?').run('', m.id);
      for (const uid of memberIds(m.chat_id)) emitTo([uid], { type: 'message-update', chatId: m.chat_id, message: messageOut(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id)) });
    }
  } catch (e) {}
}
setInterval(cleanupExpired, 30000);

/* تنظيف الخرايط اللي بتكبر مع الوقت */
setInterval(function () {
  try {
    loginHits.clear(); sendHits.clear();
    const t = Date.now();
    for (const [k, v] of devSeen) if (t - v > 60 * 60 * 1000) devSeen.delete(k);
  } catch (e) {}
}, 15 * 60 * 1000);

/* ---- قفل الشات ببين ---- */
app.post('/api/me/lock', requireAuth, (req, res) => {
  const enabled = !!req.body.enabled;
  const pin = String(req.body.pin || '');
  if (enabled && !/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: 'الرقم السري ٤ لـ ٨ أرقام' });
  invalidateUser(req.user.id);
  db.prepare('UPDATE users SET pin_hash = ?, lock_enabled = ? WHERE id = ?')
    .run(enabled ? bcrypt.hashSync('pin:' + pin, 10) : '', enabled ? 1 : 0, req.user.id);
  res.json({ lockEnabled: enabled });
});

app.post('/api/me/unlock', requireAuth, (req, res) => {
  const u = getUser(req.user.id);
  if (!u.lock_enabled) return res.json({ ok: true });
  /* ٦ محاولات كل ١٠ دقايق — قبل كده كان ممكن تجرب ١٠٠٠٠ رقم */
  if (!rateLimit('unlock:' + u.id, 6, 10 * 60 * 1000)) return res.status(429).json({ error: 'محاولات كتير، استنى ١٠ دقايق' });
  const pin = String(req.body.pin || '');
  const stored = String(u.pin_hash || '');
  const ok = stored.startsWith('$2') ? bcrypt.compareSync('pin:' + pin, stored) : (sha('pin:' + pin) === stored);
  if (!ok) return res.status(400).json({ error: 'الرقم غلط' });
  if (!stored.startsWith('$2')) db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(bcrypt.hashSync('pin:' + pin, 10), u.id);
  res.json({ ok: true });
});

app.get('/api/me/lock', requireAuth, (req, res) => {
  const u = getUser(req.user.id);
  res.json({ lockEnabled: !!u.lock_enabled, hasBio: !!u.webauthn_id, bioId: u.webauthn_id || '' });
});

app.post('/api/me/webauthn', requireAuth, (req, res) => {
  const id = clampStr(req.body.credentialId, 400);
  if (req.body.remove) { db.prepare("UPDATE users SET webauthn_id = '' WHERE id = ?").run(req.user.id); return res.json({ ok: true, hasBio: false }); }
  if (!id) return res.status(400).json({ error: 'بيانات ناقصة' });
  db.prepare('UPDATE users SET webauthn_id = ? WHERE id = ?').run(id, req.user.id);
  invalidateUser(req.user.id);
  res.json({ ok: true, hasBio: true });
});

/* ---- تصدير محادثة ---- */
app.get('/api/chats/:id/export', requireAuth, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(403).json({ error: 'مش عضو' });
  const chat = chatForUser(chatId, req.user.id);
  const rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY id').all(chatId);
  const fmt = req.query.format === 'json' ? 'json' : 'txt';
  if (fmt === 'json') {
    res.setHeader('Content-Disposition', 'attachment; filename="chat-' + chatId + '.json"');
    return res.json({ chat: { id: chat.id, title: chat.title, type: chat.type }, messages: rows.map(messageOut) });
  }
  let out = 'محادثة: ' + chat.title + '\n' + '='.repeat(30) + '\n\n';
  for (const r of rows) {
    const m = messageOut(r);
    const d = new Date(m.createdAt).toLocaleString('ar-EG');
    const who = m.sender.name;
    let line = '[' + d + '] ' + who + ': ';
    if (m.deleted) line += '(رسالة محذوفة)';
    else if (m.type === 'text') line += m.body;
    else if (m.type === 'poll' && m.poll) line += 'استطلاع: ' + m.poll.question;
    else line += '[' + m.type + '] ' + (m.file ? m.file.name : '') + (m.body ? ' — ' + m.body : '');
    out += line + '\n';
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="chat-' + chatId + '.txt"');
  res.send(out);
});

/* ---- قنوات عامة ---- */
app.get('/api/channels', requireAuth, (req, res) => {
  const rows = db.prepare("SELECT * FROM chats WHERE type = 'channel' AND is_public = 1 ORDER BY updated_at DESC LIMIT 60").all();
  res.json({
    channels: rows.map((c) => ({
      id: c.id,
      title: c.title,
      handle: c.handle,
      about: c.about,
      members: db.prepare('SELECT COUNT(*) c FROM chat_members WHERE chat_id = ?').get(c.id).c,
      joined: isMember(c.id, req.user.id)
    }))
  });
});

app.post('/api/channels', requireAuth, (req, res) => {
  const title = clampStr(req.body.title, 60).trim();
  let handle = clampStr(req.body.handle, 30).trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!title) return res.status(400).json({ error: 'اسم القناة مطلوب' });
  if (!handle) handle = 'ch' + crypto.randomBytes(3).toString('hex');
  if (db.prepare('SELECT 1 FROM chats WHERE handle = ?').get(handle)) return res.status(409).json({ error: 'الاسم ده محجوز' });
  const t = nowMs();
  const r = db.prepare("INSERT INTO chats(type,title,created_by,created_at,updated_at,is_public,handle,about) VALUES('channel',?,?,?,?,1,?,?)")
    .run(title, req.user.id, t, t, handle, clampStr(req.body.about, 200));
  const id = Number(r.lastInsertRowid);
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,'owner',?,?)").run(id, req.user.id, t, t);
  res.json({ chat: chatForUser(id, req.user.id) });
});

app.post('/api/channels/:id/join', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(id);
  if (!chat || chat.type !== 'channel') return res.status(404).json({ error: 'القناة مش موجودة' });
  if (!isMember(id, req.user.id)) {
    db.prepare('INSERT INTO chat_members(chat_id,user_id,role,joined_at,last_read_at) VALUES(?,?,\'member\',?,?)').run(id, req.user.id, nowMs(), nowMs());
    for (const uid of memberIds(id)) emitTo([uid], { type: 'chat-new', chat: chatForUser(id, uid) });
  }
  res.json({ chat: chatForUser(id, req.user.id) });
});

/* ---------------- static ---------------- */
app.get('/uploads/:name', (req, res, next) => {
  /* الصور بتتطلب من <img> أو background-image من غير هيدر، فبنقبل التوكن في ?t= */
  if (!req.headers.authorization && req.query && req.query.t) req.headers.authorization = 'Bearer ' + String(req.query.t);
  return next();
}, (req, res, next) => {
  /* أيقونة التطبيق صورة براندنج عامة: بتظهر في شاشة الدخول قبل ما يكون فيه جلسة.
     المسموح هو الملف اللي اسمه بالظبط نفس اسم أيقونة التطبيق المحفوظة في الإعدادات، ومفيش غيره. */
  const iconName = String(getSetting('icon') || '').trim().split('?')[0].split('/').pop();
  if (iconName && iconName === String(req.params.name || '')) { req.publicBrand = true; return next(); }
  return requireAuth(req, res, next);
}, async (req, res) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9._-]+$/i.test(name)) return res.status(400).end();
  const url = '/uploads/' + name;

  /* صلاحية الوصول: صاحب الملف، أو عضو في المحادثة اللي فيها الملف، أو ستوري/أفاتار */
  let allowed = req.publicBrand === true;
  if (!allowed && req.user.role === 'admin') allowed = true;
  if (!allowed) {
    const own = db.prepare('SELECT owner_id, chat_id FROM uploads WHERE name = ?').get(name);
    if (own) {
      if (own.owner_id === req.user.id) allowed = true;
      else if (own.chat_id && isMember(own.chat_id, req.user.id)) allowed = true;
    }
  }
  const msg = db.prepare('SELECT chat_id, sender_id FROM messages WHERE file_url = ? LIMIT 1').get(url);
  if (!allowed && msg) {
    allowed = isMember(msg.chat_id, req.user.id) || msg.sender_id === req.user.id;
  } else if (!allowed) {
    const av = db.prepare('SELECT id FROM users WHERE avatar = ? LIMIT 1').get(url);
    if (av) allowed = true;
    else {
      const st = db.prepare('SELECT id FROM stories WHERE media_url = ? LIMIT 1').get(url);
      if (st) allowed = true;
    }
  }
  if (!allowed) return res.status(403).json({ error: 'مش مسموح تشوف الملف ده' });

  /* أيقونة البراندنج العامة بس هي اللي بتتحول على الـ CDN. أي ملف خاص بيتقدّم من هنا
     بعد فحص العضوية، فمفيش رابط CDN بيطلع للعميل أصلاً ومفيش حاجة تتشارك من بره التطبيق. */
  let cu = db.prepare('SELECT public_id, resource_type FROM uploads WHERE name = ?').get(name);
  if ((!cu || !cu.public_id) && cloudReady()) {
    /* المرفقات القديمة اتنقلت بكلاوديناري على مستوى الرسالة نفسها، مش جدول uploads */
    const mm = db.prepare('SELECT file_public_id FROM messages WHERE file_url = ? AND file_public_id IS NOT NULL LIMIT 1').get(url);
    if (mm && mm.file_public_id) cu = { public_id: mm.file_public_id, resource_type: 'image' };
  }
  if (cu && cu.public_id && cloudReady()) {
    const ext = (path.extname(name) || '').toLowerCase().slice(1).replace(/[^.a-z0-9]/g, '');
    const target = cloudDeliveryUrl(cu.public_id, ext, cu.resource_type);
    if (req.publicBrand) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.redirect(302, target);
    }
    try {
      const up = await fetch(target, { headers: req.headers.range ? { Range: String(req.headers.range) } : {} });
      if (!up.ok && up.status !== 206) {
        /* لو كلاوديناري وقع، منقفلش الملف على صاحبه: بنكمل على النسخة المحلية */
        try { if (up.body) up.body.cancel && up.body.cancel(); } catch (e) {}
      } else {
        res.status(up.status);
        ['content-type', 'content-length', 'accept-ranges', 'content-range', 'etag', 'last-modified'].forEach((h) => {
          const v = up.headers.get(h);
          if (v) res.setHeader(h, v);
        });
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (!up.body) return res.end();
        return Readable.fromWeb(up.body).pipe(res);
      }
    } catch (e) {
      /* نفس المنطق: نكمل على النسخة المحلية بدل ما نرجّع خطأ */
    }
  }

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
app.get('/manifest.webmanifest', (req, res) => {
  const cfg = publicConfig();
  const icon = cfg.icon || '/icons/icon-512.png';
  const isSvg = icon.endsWith('.svg');
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.json({
    id: '/?source=pwa',
    name: cfg.appName,
    short_name: cfg.appName,
    description: cfg.tagline || cfg.appName,
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'fullscreen'],
    orientation: 'portrait-primary',
    background_color: '#0B0F2E',
    theme_color: cfg.brand || '#7C5CFF',
    dir: 'rtl',
    lang: 'ar',
    categories: ['social', 'communication'],
    prefer_related_applications: false,
    launch_handler: { client_mode: ['navigate-existing', 'auto'] },
    icons: [
      { src: icon, sizes: '192x192', type: isSvg ? 'image/svg+xml' : 'image/png', purpose: 'any' },
      { src: icon, sizes: '512x512', type: isSvg ? 'image/svg+xml' : 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ],
    screenshots: [
      { src: '/screenshots/mobile-chat.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'المحادثات على الموبايل' },
      { src: '/screenshots/desktop-chat.png', sizes: '1280x800', type: 'image/png', form_factor: 'wide', label: 'المحادثات على الديسكتوب' }
    ],
    shortcuts: [
      { name: 'محادثة جديدة', short_name: 'جديدة', url: '/?new=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'الجروبات', short_name: 'جروبات', url: '/?filter=groups', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'الإعدادات', short_name: 'إعدادات', url: '/?settings=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }
    ],
    share_target: {
      action: '/',
      method: 'GET',
      enctype: 'application/x-www-form-urlencoded',
      params: { title: 'title', text: 'text', url: 'url' }
    },
    file_handlers: [
      { action: '/', accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp'], 'video/*': ['.mp4', '.webm'], 'application/pdf': ['.pdf'] } }
    ]
  });
});
app.use(express.static(path.join(ROOT, 'public'), {
  maxAge: '1h',
  index: false,
  /* HTML/CSS/JS لازم يتأكدوا من السيرفر كل مرة عشان أي تحديث يوصل للمستخدم فورًا */
  setHeaders: function (res, filePath) {
    if (/\.(html|css|js|webmanifest)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  }
}));
app.get('/healthz', (req, res) => res.json({ ok: true, up: process.uptime() }));
/* بصمة النسخة على ملفات CSS/JS — تضمن إن أي تحديث يوصل للمستخدم حتى لو المتصفح كاش الصفحة */
const BUILD_ID = String(process.env.RENDER_GIT_COMMIT || process.env.BUILD_ID || Date.now()).slice(0, 10);
let INDEX_HTML = null;
function indexHtml() {
  if (INDEX_HTML) return INDEX_HTML;
  let html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  html = html.replace(/(src|href)="(\/(?:app|splash)\.(?:css|js))"/g, '$1="$2?v=' + BUILD_ID + '"');
  INDEX_HTML = html;
  return html;
}
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' });
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml());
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
  migrate();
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
