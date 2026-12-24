/* تطبيق المحادثات — واجهة */
(function () {
  'use strict';

  var S = {
    token: localStorage.getItem('token') || '',
    me: null,
    config: { appName: 'محادثات', tagline: '', brand: '#F4693C', icon: '', registrationOpen: true, splashEnabled: true },
    chats: [],
    chat: null,
    messages: [],
    online: [],
    reply: null,
    typingTimer: null,
    typingSentAt: 0,
    ws: null,
    wsRetry: 0,
    authTab: 'login',
    sideQuery: '',
    convQuery: '',
    picking: [],
    folders: [],
    activeFolder: null,
    showArchived: false,
    pins: [],
    stories: [],
    lang: localStorage.getItem('lang') || 'ar',
    theme: localStorage.getItem('theme') || 'auto',
    filter: 'all'
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function initials(name) {
    var n = String(name || '?').trim();
    return n ? n.slice(0, 1).toUpperCase() : '?';
  }
  function avatarHTML(u, cls) {
    var size = cls || 'avatar';
    if (u && u.avatar) return '<div class="' + size + '" style="background-image:url(' + esc(mediaUrl(u.avatar)) + ')"></div>';
    return '<div class="' + size + '">' + esc(initials(u && u.name)) + '</div>';
  }
  function timeStr(ts) {
    var d = new Date(ts);
    try {
      if (S.lang === 'en') return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      return d.toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', hour12: true });
    } catch (e) {
      var h = d.getHours(), m = d.getMinutes();
      var ap = h < 12 ? 'ص' : 'م';
      var h12 = h % 12; if (!h12) h12 = 12;
      return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
    }
  }
  function dateStr(ts) {
    return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  /* آخر ظهور زي واتساب */
  function lastSeenText(ts) {
    if (!ts) return 'آخر ظهور غير معروف';
    var d = new Date(ts), now = new Date();
    if (now - ts < 60000) return 'متصل الآن';
    var y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === now.toDateString()) return 'آخر ظهور اليوم الساعة ' + timeStr(ts);
    if (d.toDateString() === y.toDateString()) return 'آخر ظهور أمس الساعة ' + timeStr(ts);
    if (now - ts < 7 * 86400000) return 'آخر ظهور ' + d.toLocaleDateString('ar-EG', { weekday: 'long' }) + ' الساعة ' + timeStr(ts);
    return 'آخر ظهور ' + dateStr(ts);
  }
  function dayStr(ts) {
    var d = new Date(ts), t = new Date();
    var same = d.toDateString() === t.toDateString();
    var y = new Date(t.getTime() - 86400000);
    if (same) return 'اليوم';
    if (d.toDateString() === y.toDateString()) return 'أمس';
    return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
  }
  function relTime(ts) {
    var d = new Date(ts), now = new Date(), diff = now - ts;
    if (diff < 60000) return 'الآن';
    if (d.toDateString() === now.toDateString()) return timeStr(ts);
    var y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return 'أمس';
    if (diff < 7 * 86400000) return d.toLocaleDateString('ar-EG', { weekday: 'long' });
    return d.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }
  function sizeStr(b) {
    if (!b) return '';
    if (b < 1024) return b + ' بايت';
    if (b < 1048576) return (b / 1024).toFixed(0) + ' كيلو';
    return (b / 1048576).toFixed(1) + ' ميجا';
  }
  /* ---------- تنقل بالرجوع زي التطبيقات ---------- */
  var navStack = [];
  var exitAsked = false;
  function navPush(kind, close) {
    navStack.push({ kind: kind, close: close });
  }
  function navCancel() {
    navStack.pop();
  }
  /* بنحافظ على نقطة أمان في الهيستوري عشان الرجوع ما يخرجش من التطبيق */
  function navGuard() {
    try { history.pushState({ app: 1, guard: 1 }, '', location.pathname + location.search); } catch (e) {}
  }
  function askExit() {
    if (exitAsked) return;
    exitAsked = true;
    $('#modal-card').innerHTML = '<div style="text-align:center;padding:2px">' +
      '<div style="font-size:16px;font-weight:700;margin-bottom:6px">تحب تقفل التطبيق؟</div>' +
      '<div style="font-size:12.5px;color:var(--muted);margin-bottom:14px">إنت في الرئيسية ومفيش صفحة قبلها</div>' +
      '<div class="field--row" style="gap:8px"><button class="btn btn--ghost btn--block" id="ex-no">رجوع للتطبيق</button>' +
      '<button class="btn btn--brand btn--block" id="ex-yes">قفل</button></div></div>';
    $('#modal').classList.remove('hidden');
    $('#ex-no').onclick = function () {
      exitAsked = false;
      $('#modal').classList.add('hidden');
      $('#modal-card').innerHTML = '';
    };
    $('#ex-yes').onclick = function () {
      exitAsked = false;
      $('#modal').classList.add('hidden');
      $('#modal-card').innerHTML = '';
      try { window.close(); } catch (e) {}
      setTimeout(function () {
        if (!document.hidden) toast('المتصفح مش بيسمح بالإغلاق التلقائي — اقفل من زرار المتصفح');
      }, 400);
    };
  }
  window.addEventListener('popstate', function () {
    if (navStack.length) {
      var it = navStack.pop();
      try { it.close(); } catch (e) {}
      navGuard();
      return;
    }
    askExit();
    navGuard();
  });

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(t.__t);
    t.__t = setTimeout(function () { t.classList.remove('is-on'); }, 2400);
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = {};
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    var body = opts.body;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers: headers, body: body })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) {
            var err = new Error(j.error || 'حصلت مشكلة');
            err.status = r.status;
            if (r.status === 401 && S.token) { err.auth = true; logoutLocal(); }
            throw err;
          }
          return j;
        });
      });
  }

  /* الملفات بتتطلب من <img>/background-image من غير هيدر، فبنسوق التوكن في الرابط */
  function mediaUrl(u) {
    if (!u) return '';
    var s = String(u);
    if (s.indexOf('/uploads/') !== 0 || !S.token) return s;
    return s + (s.indexOf('?') >= 0 ? '&' : '?') + 't=' + encodeURIComponent(S.token);
  }

  /* إعادة المحاولة لو الشبكة قطعت (مش بنسجل خروج بسبب النت) */
  function apiRetry(path, tries) {
    tries = tries || 1;
    return api(path).catch(function (e) {
      if (e && e.auth) throw e;
      if (tries <= 1) throw e;
      return new Promise(function (res) { setTimeout(res, 2500); }).then(function () { return apiRetry(path, tries - 1); });
    });
  }

  /* كاش محلي لآخر قايمة محادثات — بتظهر فورًا حتى لو السيرفر نايم */
  function saveChatsCache() {
    try { localStorage.setItem('chatsCache', JSON.stringify({ at: Date.now(), chats: (S.chats || []).slice(0, 60) })); } catch (e) {}
  }
  function readChatsCache() {
    try {
      var raw = JSON.parse(localStorage.getItem('chatsCache') || 'null');
      return raw && raw.chats ? raw.chats : null;
    } catch (e) { return null; }
  }

  /* ---------- الشخصية ---------- */
  function characterSVG() {
    return '' +
      '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">' +
        '<circle cx="32" cy="32" r="32" fill="#FFE7D8"/>' +
        '<path d="M10 64c0-13.5 9.8-21 22-21s22 7.5 22 21z" fill="#F4693C"/>' +
        '<rect x="28.4" y="36" width="7.2" height="8" rx="3.4" fill="#EFB894"/>' +
        '<circle cx="32" cy="26" r="14" fill="#F8CBA8"/>' +
        '<path d="M18 25.4c0-9.2 6.2-14.4 14-14.4s14 5.2 14 14.4c-1.8-5-6.6-7-14-7s-12.2 2-14 7z" fill="#2E2724"/>' +
        '<g class="eye"><ellipse cx="26.2" cy="26" rx="1.7" ry="2.15" fill="#2E2724"/></g>' +
        '<g class="eye"><ellipse cx="37.8" cy="26" rx="1.7" ry="2.15" fill="#2E2724"/></g>' +
        '<ellipse cx="22.4" cy="30" rx="2.5" ry="1.5" fill="#F29A78" opacity=".55"/>' +
        '<ellipse cx="41.6" cy="30" rx="2.5" ry="1.5" fill="#F29A78" opacity=".55"/>' +
        '<path d="M29.6 31.4q2.4 1.9 4.8 0" stroke="#B9744F" stroke-width="1.3" fill="none" stroke-linecap="round"/>' +
        '<g class="hand hand--chin">' +
          '<path d="M50 64c-1.2-9-4.4-16.6-8.6-21.6" stroke="#F4693C" stroke-width="6.6" fill="none" stroke-linecap="round"/>' +
          '<circle cx="41.6" cy="35.6" r="4.1" fill="#F8CBA8"/>' +
          '<path d="M38.4 33.4q2.4-1.2 4.4.2" stroke="#E0AE8B" stroke-width="1" fill="none" stroke-linecap="round"/>' +
        '</g>' +
        '<g class="hand hand--phone">' +
          '<path d="M18 64c1.4-8 5.6-13.6 10.6-16.4" stroke="#F4693C" stroke-width="6.6" fill="none" stroke-linecap="round"/>' +
          '<path d="M46 64c-1.4-8-5.6-13.6-10.6-16.4" stroke="#F4693C" stroke-width="6.6" fill="none" stroke-linecap="round"/>' +
          '<g class="phone">' +
            '<rect x="24.6" y="38.4" width="14.8" height="13.4" rx="3.2" fill="#2E2724"/>' +
            '<rect x="26.4" y="40.2" width="11.2" height="9.8" rx="1.8" fill="#9BD4FF"/>' +
          '</g>' +
          '<circle cx="26.6" cy="48.4" r="3.4" fill="#F8CBA8"/>' +
          '<circle cx="37.4" cy="48.4" r="3.4" fill="#F8CBA8"/>' +
        '</g>' +
      '</svg>';
  }
  function setCharacter(state) {
    var el = $('#conv-character');
    if (!el) return;
    el.innerHTML = characterSVG();
    el.setAttribute('data-state', state || 'thinking');
  }

  /* ---------- الهوية البصرية ---------- */
  function applyConfig(c) {
    S.config = Object.assign(S.config, c || {});
    document.documentElement.style.setProperty('--brand', S.config.brand || '#F4693C');
    document.documentElement.style.setProperty('--brand-soft', 'color-mix(in srgb, ' + (S.config.brand || '#F4693C') + ' 12%, #fff)');
    document.title = S.config.appName || 'محادثات';
    var meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', S.config.brand || '#F4693C');
    ['#app-title'].forEach(function (s) { var e = $(s); if (e) e.textContent = S.config.appName; });
    $('#auth-name').textContent = S.config.appName;
    $('#auth-tag').textContent = S.config.tagline || '';
    var logoHTML = S.config.icon
      ? '<img src="' + esc(mediaUrl(S.config.icon)) + '" alt="">'
      : esc(initials(S.config.appName));
    ['#app-logo', '#auth-logo'].forEach(function (s) { var e = $(s); if (e) e.innerHTML = logoHTML; });
    var splash = $('#app-splash');
    if (splash) { splash.setAttribute('data-name', S.config.appName); splash.setAttribute('data-brand', S.config.brand); }
  }

  /* ---------- شاشة الدخول ---------- */
  function showAuth() {
    $('#app').classList.add('hidden');
    $('#auth').classList.remove('hidden');
    setAuthTab('login');
  }
  function setAuthTab(tab) {
    S.authTab = tab;
    $('#auth').classList.toggle('is-register', tab === 'register');
    $$('.auth__tab').forEach(function (b) { b.classList.toggle('is-on', b.getAttribute('data-tab') === tab); });
    $('#auth-submit').textContent = tab === 'register' ? 'إنشاء الحساب' : 'دخول';
    $('#f-password').setAttribute('autocomplete', tab === 'register' ? 'new-password' : 'current-password');
    $('#auth-error').textContent = '';
  }
  function submitAuth(e) {
    e.preventDefault();
    var username = $('#f-username').value.trim();
    var password = $('#f-password').value;
    var name = $('#f-name').value.trim();
    var email = $('#f-email') ? $('#f-email').value.trim() : '';
    var btn = $('#auth-submit');
    btn.disabled = true;
    var path = S.authTab === 'register' ? '/api/register' : '/api/login';
    api(path, { body: { username: username, password: password, name: name, email: email } })
      .then(function (r) {
        S.token = r.token;
        localStorage.setItem('token', r.token);
        S.me = r.user;
        $('#auth-error').textContent = '';
        return boot();
      })
      .catch(function (err) { $('#auth-error').textContent = err.message; })
      .then(function () { btn.disabled = false; });
  }
  function logoutLocal() {
    S.token = '';
    S.me = null;
    localStorage.removeItem('token');
    if (S.ws) { try { S.ws.close(); } catch (e) {} S.ws = null; }
    showAuth();
  }

  /* ---------- التشغيل ---------- */
  function boot() {
    if (!S.token) { showAuth(); hideSplash(); return Promise.resolve(); }
    navGuard();
    initPwa();
    var cached = readChatsCache();
    if (cached && cached.length && !S.chats.length) { S.chats = cached; }
    return apiRetry('/api/me', 5)
      .then(function (r) {
        S.me = r.user;
        applyConfig(r.config);
        $('#auth').classList.add('hidden');
        $('#app').classList.remove('hidden');
        $('#me-avatar-mini').outerHTML = avatarHTML(S.me, 'avatar avatar--xs').replace('class="avatar avatar--xs"', 'class="avatar avatar--xs" id="me-avatar-mini"');
        return loadChats().then(loadFolders).then(loadStories).then(checkLock).then(function () { maybeShowInstall(); handleLaunchData(); });
      })
      .then(function () {
        connectWS();
        hideSplash();
        var jm = location.search.match(/[?&]join=([a-z0-9]+)/i);
        if (jm) {
          api('/api/join', { body: { code: jm[1] } }).then(function (r) {
            history.replaceState(null, '', '/');
            return loadChats().then(function () { openChat(r.chat.id); });
          }).catch(function (e) { toast(e.message); });
        }
        if (S.chat) openChat(S.chat.id, true);
      })
      .catch(function (e) {
        hideSplash();
        if (e && e.auth) { logoutLocal(); return; }
        /* مشكلة شبكة أو السيرفر صاحي لسه — منسجلش خروج ولا نمسح المحادثات */
        if (!S.chats.length) { var c = readChatsCache(); if (c) { S.chats = c; renderChats(); } }
        toast('مش قادر أوصل للسيرفر — بجرب تاني…');
        setTimeout(function () { if (S.token) boot(); }, 5000);
      });
  }
  function hideSplash() {
    if (window.Splash) Splash.hide().catch(function () {});
  }

  function chatSkeleton() {
    var el = $('#chat-list');
    if (!el || (S.chats && S.chats.length)) return;
    var row = '<div class="sk-row"><div class="sk sk--av"></div><div style="flex:1"><div class="sk sk--l1"></div><div class="sk sk--l2"></div></div></div>';
    el.innerHTML = row + row + row + row + row + row;
  }
  function loadChats() {
    chatSkeleton();
    return apiRetry('/api/chats', 3).then(function (r) {
      S.chats = r.chats || [];
      saveChatsCache();
      renderChats();
    }).catch(function (e) {
      if (e && e.auth) throw e;
      var c = readChatsCache();
      if (c && c.length) { S.chats = c; renderChats(); }
    });
  }

  function loadFolders() {
    return api('/api/folders').then(function (r) { S.folders = r.folders; renderFolders(); }).catch(function () {});
  }

  function renderChats() {
    var q = S.sideQuery.toLowerCase();
    var showArchived = S.showArchived === true;
    var folderChats = null;
    if (S.activeFolder) {
      var f = (S.folders || []).find(function (x) { return x.id === S.activeFolder; });
      folderChats = f ? f.chatIds : [];
    }
    var list = S.chats.filter(function (c) {
      if (!!c.archived !== showArchived) return false;
      if (S.filter === 'unread' && !c.unread) return false;
      if (S.filter === 'groups' && c.type === 'direct') return false;
      if (S.filter === 'fav' && !c.favorite) return false;
      if (folderChats && folderChats.indexOf(c.id) < 0) return false;
      if (!q) return true;
      return (c.title || '').toLowerCase().indexOf(q) > -1 || (c.lastMessage && (c.lastMessage.body || '').toLowerCase().indexOf(q) > -1);
    });
    var html = list.map(function (c) {
      var lm = c.lastMessage;
      var preview = lm ? (lm.type === 'text' ? lm.body : lm.type === 'image' ? T('صورة', 'Photo') : lm.type === 'video' ? T('فيديو', 'Video') : lm.type === 'audio' ? T('رسالة صوتية', 'Voice message') : lm.type === 'poll' ? T('استطلاع', 'Poll') : lm.type === 'game' ? T('لعبة', 'Game') : T('ملف', 'File')) : 'ابدأ المحادثة';
      if (lm && lm.sender && c.type === 'group' && lm.type === 'text') preview = lm.sender.name.split(' ')[0] + ': ' + preview;
      if (lm && lm.deleted) preview = 'رسالة محذوفة';
      if (lm && !lm.deleted && lm.type === 'file') preview = ((lm.file && lm.file.name) || T('ملف', 'File')) + (lm.body ? ' — ' + lm.body : '');
      if (lm && lm.reply && !lm.deleted) preview = preview;
      preview = String(preview).replace(/\s+/g, ' ').trim();
      var badge = c.unread ? '<span class="badge' + (c.muted ? ' badge--mute' : '') + '">' + (c.unread > 99 ? '99+' : c.unread) + '</span>' : (c.muted ? '<span class="badge badge--mute">' + UI.bellOff + '</span>' : '');
      return '<div class="chat-row' + (S.chat && S.chat.id === c.id ? ' is-on' : '') + '" data-chat="' + c.id + '">' +
        avatarHTML({ name: c.title, avatar: c.avatar }) +
        '<div class="chat-row__body">' +
          '<div class="chat-row__top"><div class="chat-row__name">' + esc(c.title) + (c.type === 'group' ? ' <span class="pill">جروب</span>' : '') + '</div>' +
          '<div class="chat-row__time">' + (lm ? relTime(lm.createdAt) : '') + '</div></div>' +
          '<div class="chat-row__bottom"><div class="chat-row__msg">' + esc(preview) + '</div>' + badge + '</div>' +
        '</div></div>';
    }).join('');
    $('#chat-list').innerHTML = html || '<div style="padding:30px;text-align:center;color:var(--muted);font-size:13px">' + (showArchived ? 'مفيش محادثات مؤرشفة' : T('مفيش محادثات لسه. اضغط + وابدأ.', 'No chats yet. Tap + to start.')) + '</div>';
    renderFolders();
    applyLang();
  }

  function renderFolders() {
    var el = $('#folders');
    if (!el) return;
    var html = '<button class="folder-chip' + (!S.activeFolder && !S.showArchived ? ' is-on' : '') + '" data-folder="all">الكل</button>';
    (S.folders || []).forEach(function (f) {
      html += '<button class="folder-chip' + (S.activeFolder === f.id ? ' is-on' : '') + '" data-folder="' + f.id + '">' + (f.emoji ? esc(f.emoji) + ' ' : UI.folder + ' ') + esc(f.name) + '</button>';
    });
    html += '<button class="folder-chip' + (S.showArchived ? ' is-on' : '') + '" data-folder="archived">المؤرشف</button>';
    html += '<button class="folder-chip" data-folder="new">+ مجلد</button>';
    el.innerHTML = html;
  }

  /* ---------- المحادثة ---------- */
  function openChat(id, silent) {
    var mobile = window.innerWidth < 720;
    if (mobile && !silent && (!S.chat || S.chat.id != String(id))) {
      navPush('chat', function () { $('#app').classList.remove('has-conv'); });
    }
    return api('/api/chats/' + id + '/messages').then(function (r) {
      S.chat = S.chats.find(function (c) { return c.id == String(id); }) || null;
      setTimeout(function () { if (typeof flushPendingFiles === 'function') flushPendingFiles(); }, 400);
      if (typeof loadChatGames === 'function') setTimeout(function () { loadChatGames(id); }, 500);
      if (!S.chat) {
        return api('/api/chats/' + id).then(function (rr) { S.chat = rr.chat; });
      }
    }).then(function () {
      return api('/api/chats/' + id + '/messages');
    }).then(function (r) {
      S.messages = r.messages || [];
      S.oldestId = S.messages.length ? S.messages[0].id : null;
      S.hasMore = S.messages.length >= 40;
      S.loadingOlder = false;
      S.chatOpenedAt = Date.now();
      S.reply = null;
      renderReplyBar();
      renderMessages();
      paintHeader();
      $('#empty').classList.add('hidden');
      $('#conv').classList.remove('hidden');
      $('#app').classList.add('has-conv');
      api('/api/chats/' + id + '/read', { body: {} }).catch(function () {});
      S.pins = [];
      loadPins();
      if (S.chat && S.chat.type === 'direct' && S.chat.other) {
        api('/api/users/' + S.chat.other.id).then(function (r) { S.chatBlocked = r.blocked; }).catch(function () {});
      }
      var c = S.chats.find(function (x) { return x.id == String(id); });
      if (c) { c.unread = 0; renderChats(); }
      setTimeout(function () { scrollBottom(); }, 30);
    }).catch(function (e) { if (!silent) toast(e.message); });
  }

  function paintHeader() {
    if (!S.chat) return;
    $('#conv-name').textContent = S.chat.title;
    if (S.chat.type === 'channel') {
      var me = (S.chat.members || []).find(function (m) { return m.id === S.me.id; });
      var canPost = me && (me.member_role === 'owner' || me.member_role === 'admin' || S.me.role === 'admin');
      $('#composer').style.display = canPost ? 'flex' : 'none';
    } else {
      $('#composer').style.display = 'flex';
    }
    setCharacter('thinking');
    updateStatusLine();
  }

  function updateStatusLine(typingName) {
    var el = $('#conv-status');
    if (!el) return;
    if (typingName) { el.textContent = 'بيكتب دلوقتي…'; el.classList.add('is-typing'); return; }
    el.classList.remove('is-typing');
    if (S.chat && S.chat.type === 'direct' && S.chat.other) {
      el.textContent = S.online.indexOf(S.chat.other.id) > -1 ? 'متصل الآن' : lastSeenText(S.chat.other.lastSeen);
    } else if (S.chat) {
      el.textContent = S.chat.members.length + ' أعضاء';
    }
  }

  var TICK_SINGLE = '<svg viewBox="0 0 16 12" width="14" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7l3.2 3.2L13 2"/></svg>';
  var TICK_DOUBLE = '<svg viewBox="0 0 20 12" width="18" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M1 7l3.2 3.2L12 2"/><path d="M7 7l3.2 3.2L18 2"/></svg>';
  function ticksHTML(m) {
    if (!m.status) return '';
    if (m.status === 'read') return '<span class="tick tick--read">' + TICK_DOUBLE + '</span>';
    if (m.status === 'delivered') return '<span class="tick">' + TICK_DOUBLE + '</span>';
    return '<span class="tick">' + TICK_SINGLE + '</span>';
  }

  /* ---- أصوات واهتزاز ---- */
  var audioCtx = null;
  function soundOn() { return localStorage.getItem('sound') !== '0'; }
  function buzz(pattern) { try { if (navigator.vibrate && soundOn()) navigator.vibrate(pattern); } catch (e) {} }
  function beep(kind) {
    if (!soundOn()) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var t = audioCtx.currentTime;
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine';
      o.connect(g); g.connect(audioCtx.destination);
      if (kind === 'send') {
        o.frequency.setValueAtTime(760, t);
        o.frequency.exponentialRampToValueAtTime(1180, t + 0.07);
      } else {
        o.frequency.setValueAtTime(520, t);
        o.frequency.exponentialRampToValueAtTime(760, t + 0.1);
      }
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(kind === 'send' ? 0.07 : 0.1, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.start(t); o.stop(t + 0.24);
    } catch (e) {}
  }


  /* ---------- الألعاب داخل المحادثة ---------- */
  function T(ar, en) { return S.lang === 'en' ? en : ar; }
  var GI = {
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.9" stroke-linecap="round"><path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/></svg>',
    o: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.9" stroke-linecap="round"><circle cx="12" cy="12" r="7.4"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    cup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5.5a4 4 0 0 1-8 0V4z"/><path d="M8 5.5H5.6a2.4 2.4 0 0 0 2.4 4.6"/><path d="M16 5.5h2.4a2.4 2.4 0 0 1-2.4 4.6"/><path d="M12 13.5V17"/><path d="M9.2 20.5h5.6l-.6-3.5h-4.4z"/></svg>',
    draw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12h5"/><path d="M15.5 12h5"/><path d="M8.5 12a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0z"/><path d="M5 9l-2 3 2 3"/><path d="M19 9l2 3-2 3"/></svg>',
    pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 4.5l4 4L8 20H4v-4z"/><path d="M13.5 6.5l4 4"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 5.6c0-.9 1-1.4 1.7-.9l8 6.4c.6.5.6 1.4 0 1.8l-8 6.4c-.7.5-1.7 0-1.7-.9z"/></svg>',
    timer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.4 1.6"/><path d="M9 2.5h6"/></svg>',
    spark: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l1.9 5.3 5.3 1.9-5.3 1.9L12 17l-1.9-5.4L4.8 9.7l5.3-1.9z"/><path d="M18.5 15l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z" opacity=".65"/></svg>',
    people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path d="M16.5 6.2a3 3 0 0 1 0 5.6"/><path d="M18 14.8c1.7.6 2.8 2.2 2.8 4.2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5 10-11"/></svg>'
  };
  function loadChatGames(chatId) {
    S.games = S.games || {};
    var ids = (S.messages || []).filter(function (m) { return m.type === 'game'; }).map(function (m) { return String(m.body); }).filter(Boolean);
    ids.forEach(function (gid) {
      if (S.games[gid]) return;
      api('/api/games/' + gid).then(function (r) { S.games[gid] = r.game; renderMessages(); }).catch(function () {});
    });
  }

  function gameState(id) { return (S.games && S.games[id]) || null; }
  function gameTitle(kind) { return kind === 'categories' ? T('اسم حيوان نبات', 'Categories') : T('إكس أو', 'Tic-tac-toe'); }
  function playerName(g, id) {
    var p = ((g && g.state && g.state.players) || []).find(function (x) { return x.id === id; });
    return p ? p.name : '';
  }
  function mySymbol(g) {
    var p = ((g && g.state && g.state.players) || []).find(function (x) { return x.id === S.me.id; });
    return p ? (p.symbol || '') : '';
  }

  /* An invitation: who asked whom, with accept and decline for the person who
     was asked. Nothing is written until one of them answers. */
  function gameInviteHTML(g) {
    var st = g.state || {};
    var me = S.me && S.me.id;
    var from = st.invitedBy || g.createdBy;
    var mine = from === me;
    var who = playerName(g, from) || T('حد', 'Someone');
    var title = gameTitle(g.kind);
    var sub = mine
      ? T('مستني رد ' + (playerName(g, (st.players || []).map(function (p) { return p.id; }).filter(function (id) { return id !== me; })[0]) || 'الطرف التاني'), 'Waiting for an answer')
      : (T('دعاك لـ', 'Invited you to') + ' ' + title);
    return '<div class="gcard gcard--invite" data-game="' + esc(g.id) + '">' +
      '<span class="gcard__tile">' + (g.kind === 'xo' ? GI.x + GI.o : GI.pen) + '</span>' +
      '<span class="gcard__body"><b>' + esc(mine ? title : who + ' ' + sub) + '</b>' +
      '<small>' + esc(mine ? sub : title) + '</small></span>' +
      (mine ? '' : '<span class="gcard__actions">' +
        '<button class="btn btn--brand btn--sm" data-accept="' + esc(g.id) + '">' + T('أقبل', 'Accept') + '</button>' +
        '<button class="btn btn--ghost btn--sm" data-decline="' + esc(g.id) + '">' + T('أرفض', 'Decline') + '</button>' +
        '</span>') +
      '</div>';
  }

  function gameCardHTML(m) {
    var g = gameState(String(m.body));
    var kind = g ? g.kind : 'xo';
    var st = (g && g.state) || {};
    if (g && st.status === 'waiting') return gameInviteHTML(g);
    if (g && st.status === 'declined') {
      return '<div class="gcard gcard--muted" data-game="' + esc(g.id) + '">' +
        '<span class="gcard__tile">' + (kind === 'xo' ? GI.x + GI.o : GI.pen) + '</span>' +
        '<span class="gcard__body"><b>' + esc(gameTitle(kind)) + '</b><small>' + T('الدعوة اترفضت', 'Invitation declined') + '</small></span></div>';
    }
    if (g && st.status === 'expired') {
      return '<div class="gcard gcard--muted" data-game="' + esc(g.id) + '">' +
        '<span class="gcard__tile">' + (kind === 'xo' ? GI.x + GI.o : GI.pen) + '</span>' +
        '<span class="gcard__body"><b>' + esc(gameTitle(kind)) + '</b><small>' + T('الدعوة انتهت من غير رد', 'Invitation expired') + '</small></span></div>';
    }
    var sub = T('اضغط للعب', 'Tap to play');
    var live = false;
    if (g) {
      if (st.status === 'waiting') sub = T('مستنية حد ينضم', 'Waiting for a player');
      else if (st.status === 'playing') { sub = T('دور ', 'Turn: ') + (playerName(g, st.turn) || ''); live = true; }
      else if (st.status === 'won') sub = T('كسب ', 'Won by ') + (playerName(g, ((st.players || []).find(function (p) { return p.symbol === st.winner; }) || {}).id) || '');
      else if (st.status === 'draw') sub = T('تعادل', 'Draw');
      else if (st.status === 'answering') { sub = T('الجولة ', 'Round ') + st.round + ' · ' + st.letter; live = true; }
      else if (st.status === 'scoring') sub = T('النتيجة جاهزة', 'Results ready');
      else if (st.status === 'done') sub = T('خلصت', 'Finished');
    }
    return '<button class="gcard' + (live ? ' is-live' : '') + '" data-game="' + esc(String(m.body)) + '">' +
      '<span class="gcard__tile">' + (kind === 'xo' ? GI.x + GI.o : GI.pen) + '</span>' +
      '<span class="gcard__body"><b>' + esc(gameTitle(kind)) + '</b><small>' + esc(sub) + '</small></span>' +
      '<span class="gcard__go">' + GI.play + '</span></button>';
  }

  function gamesSheet() {
    var rows = [
      { id: 'gm-xo', kind: 'xo', ico: GI.grid, name: T('إكس أو', 'Tic-tac-toe'), desc: T('٣×٣ · دور ورا دور', '3×3 · turn by turn'), tone: 'v' },
      { id: 'gm-cats', kind: 'categories', ico: GI.pen, name: T('اسم حيوان نبات', 'Categories'), desc: T('٦٠ ثانية لكل جولة', '60 seconds a round'), tone: 'c' }
    ].map(function (r) {
      return '<button class="lobby__card lobby__card--' + r.tone + '" id="' + r.id + '">' +
        '<span class="lobby__tile">' + r.ico + '</span>' +
        '<span class="lobby__txt"><b>' + esc(r.name) + '</b><small>' + esc(r.desc) + '</small></span>' +
        '<span class="lobby__go">' + GI.play + '</span></button>';
    }).join('');
    openSheet('<div class="lobby"><div class="lobby__head"><h3>' + esc(T('ألعاب', 'Games')) + '</h3>' +
      '<p>' + esc(T('العب مع اللي في المحادثة، من غير ما تسيبوا الشات.', 'Play with the people in this chat without leaving it.')) + '</p></div>' +
      rows + '</div>');
    $('#gm-xo').onclick = function () { startGame('xo'); };
    $('#gm-cats').onclick = function () { startGame('categories'); };
  }
  function startGame(kind) {
    if (!S.chat) return toast(T('افتح محادثة الأول', 'Open a chat first'));
    api('/api/chats/' + S.chat.id + '/games', { body: { kind: kind } }).then(function (r) {
      S.games[r.game.id] = r.game;
      closeSheet();
      if (r.message) { S.messages.push(r.message); renderMessages(); }
      buzz(10);
      openGame(r.game.id);
    }).catch(function (e) { toast(e.message); });
  }

  /* ---------- شاشة اللعبة ---------- */
  function openGameView() {
    var el = $('#gv');
    el.classList.remove('hidden');
    navPush('game', function () { closeGame(true); });
  }
  function closeGame(fromPop) {
    var el = $('#gv');
    if (!el) return;
    var wasOpen = !el.classList.contains('hidden');
    el.classList.add('hidden');
    $('#gv-inner').innerHTML = '';
    S.gvGame = null;
    clearInterval(window.__gmTimer);
    if (wasOpen && !fromPop) navCancel();
  }
  function openGame(id) {
    S.games = S.games || {};
    S.gvGame = id;
    var g = gameState(id);
    if (!g) {
      api('/api/games/' + id).then(function (r) { S.games[r.game.id] = r.game; openGame(r.game.id); })
        .catch(function (e) { toast(e.message); });
      return;
    }
    if ($('#gv').classList.contains('hidden')) openGameView();
    if (g.kind === 'xo') paintXO(g); else paintCats(g);
  }

  function pchipHTML(g, p, isTurn, slot) {
    var xo = g.kind === 'xo';
    var sym = xo ? (p ? (p.symbol || 'X') : (slot ? 'O' : 'X')) : '';
    var name = p ? p.name : T('مستنية حد', 'Waiting');
    var av = p
      ? '<div class="pchip__av">' + esc(initials(p.name)) + '</div>'
      : '<div class="pchip__av pchip__av--empty">+</div>';
    var sub;
    if (xo) sub = p ? '' : '<small>' + esc(T('مكان فاضي', 'Open slot')) + '</small>';
    else sub = '<small>' + (p ? ((g.state.scores || {})[p.id] || 0) + ' ' + T('نقطة', 'pts') : T('مكان فاضي', 'Open slot')) + '</small>';
    var badge = xo ? '<span class="pchip__sym pchip__sym--' + sym.toLowerCase() + '">' + (sym === 'X' ? GI.x : GI.o) + '</span>' : '';
    return '<div class="pchip' + (isTurn ? ' is-turn' : '') + (p ? '' : ' is-empty') + '">' +
      av + '<div class="pchip__meta"><b>' + esc(name) + '</b>' + sub + '</div>' + badge + '</div>';
  }

  function turnHTML(g, st) {
    var meTurn = st.turn === S.me.id;
    var winnerName = playerName(g, (((g.state || {}).players || []).find(function (p) { return p.symbol === st.winner; }) || {}).id);
    var label = st.status === 'waiting' ? T('مستنية حد ينضم…', 'Waiting for a player…')
      : st.status === 'won' ? (st.winner && mySymbol(g) === st.winner ? T('كسبت الجولة', 'You won') : T('كسب ', 'Won by ') + esc(winnerName))
        : st.status === 'draw' ? T('تعادل', 'Draw')
          : (meTurn ? T('دورك', 'Your turn') : T('دور ', 'Turn: ') + esc(playerName(g, st.turn)));
    return '<div class="gv__turn' + (meTurn && st.status === 'playing' ? ' is-me' : '') + '">' +
      '<span class="gv__dot"></span><span>' + label + '</span></div>';
  }

  function confettiHTML(n) {
    var cols = ['#8B5CF6', '#22D3EE', '#F472B6', '#FBBF24', '#34D399'];
    var out = '';
    for (var i = 0; i < n; i++) {
      var left = Math.round((i * 97) % 96) + 2;
      var delay = ((i * 37) % 400) / 1000;
      var dur = 2.4 + ((i * 53) % 100) / 100;
      var c = cols[i % cols.length];
      var w = 7 + (i % 4) * 2.5;
      out += '<span class="cel__bit" style="left:' + left + '%;background:' + c + ';width:' + w + 'px;height:' + (w + 5) + 'px;animation-delay:' + delay + 's;animation-duration:' + dur + 's"></span>';
    }
    return out;
  }

  function celebrationHTML(g, st, opts) {
    var icon = opts.icon, title = opts.title, sub = opts.sub || '';
    return '<div class="cel__bits">' + confettiHTML(opts.confetti === false ? 0 : 26) + '</div>' +
      '<div class="celcard celcard--' + opts.tone + '">' +
      '<div class="celcard__badge">' + icon + '</div>' +
      '<div class="celcard__txt"><b>' + esc(title) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>' +
      '<div class="celcard__acts"><button class="btn btn--brand btn--sm" id="cel-again">' + esc(T('لعبة تانية', 'Play again')) + '</button>' +
      '<button class="btn btn--ghost btn--sm" id="cel-close">' + esc(T('تمام', 'Done')) + '</button></div>' +
      '</div>';
  }

  function paintXO(g) {
    var st = g.state || {};
    var ps = st.players || [];
    var meP = ps.find(function (p) { return p.id === S.me.id; });
    var board = (st.board || []).map(function (v, i) {
      var won = (st.line || []).indexOf(i) > -1;
      return '<button class="xo__cell' + (v ? ' is-' + v.toLowerCase() : '') + (won ? ' is-win' : '') + '" data-cell="' + i + '"' +
        (v || st.status !== 'playing' ? ' disabled' : '') + '>' +
        (v ? '<span class="xo__mark">' + (v === 'X' ? GI.x : GI.o) + '</span>' : '') + '</button>';
    }).join('');
    var joinBtn = (st.status === 'waiting' && !meP)
      ? '<button class="btn btn--brand btn--block gv__join" id="gm-join">' + esc(T('انضم للعبة', 'Join the game')) + '</button>'
      : '';
    var waitHint = (st.status === 'waiting' && meP)
      ? '<div class="gv__hint">' + esc(T('ابعت اللعبة لحد من الشات وهو يقدر ينضم من الكارت.', 'Anyone in this chat can join from the card.')) + '</div>' : '';
    var cel = '';
    if (st.status === 'won' || st.status === 'draw') {
      var iWon = st.winner && meP && meP.symbol === st.winner;
      cel = celebrationHTML(g, st, st.status === 'draw'
        ? { tone: 'draw', icon: GI.draw, title: T('تعادل', 'Draw'), sub: T('محدش كسب الجولة دي', 'Nobody won this one') }
        : { tone: iWon ? 'win' : 'lose', icon: GI.cup, title: iWon ? T('كسبت!', 'You won!') : (playerName(g, (ps.find(function (p) { return p.symbol === st.winner; }) || {}).id) + ' ' + T('كسب', 'won')), sub: T('لعبة نظيفة', 'Clean game') });
    }
    $('#gv-inner').innerHTML =
      '<div class="gv__glow gv__glow--a"></div><div class="gv__glow gv__glow--b"></div>' +
      '<div class="gv__top"><button class="gv__x" id="gv-close" aria-label="' + esc(T('قفل', 'Close')) + '">' + GI.close + '</button>' +
      '<div class="gv__titles"><b>' + esc(gameTitle('xo')) + '</b><small>' + esc(st.status === 'playing' ? T('دور ورا دور', 'Turn by turn') : T('٣×٣', '3×3')) + '</small></div>' +
      '</div>' +
      '<div class="gv__body gv__body--center">' +
      '<div class="gv__players">' + pchipHTML(g, ps[0], st.turn === (ps[0] || {}).id, 0) +
      '<span class="gv__vs">' + GI.spark + '</span>' + pchipHTML(g, ps[1], st.turn === (ps[1] || {}).id, 1) + '</div>' +
      turnHTML(g, st) +
      '<div class="xo__wrap"><div class="xo' + (st.status === 'waiting' ? ' is-idle' : '') + '">' + board + '</div>' +
      (st.status === 'waiting' ? '<div class="xo__lock"><span class="gv__spinner"></span><b>' + esc(T('مستنية حد ينضم', 'Waiting for a player')) + '</b></div>' : '') + '</div>' + joinBtn + waitHint +
      '</div>' + cel;
    wireGame(g);
  }

  var RING_R = 32, RING_C = 2 * Math.PI * RING_R;
  function ringHTML(secs, total) {
    var p = Math.max(0, Math.min(1, secs / total));
    var cls = secs <= 5 ? ' is-danger' : (secs <= 15 ? ' is-warn' : '');
    return '<div class="ring' + cls + '" id="gm-ring"><svg viewBox="0 0 72 72">' +
      '<circle class="ring__bg" cx="36" cy="36" r="' + RING_R + '"/>' +
      '<circle class="ring__fg" id="gm-ringfg" cx="36" cy="36" r="' + RING_R + '" stroke-dasharray="' + RING_C.toFixed(1) + '" stroke-dashoffset="' + (RING_C * (1 - p)).toFixed(1) + '"/>' +
      '</svg><span class="ring__n" id="gm-timer">' + secs + '</span></div>';
  }
  function catsTableHTML(st) {
    var last = st.lastRound || { detail: {} };
    var p1 = (st.players || [])[0], p2 = (st.players || [])[1];
    return '<div class="gvt">' +
      '<div class="gvt__head"><span>' + esc(T('الفئة', 'Category')) + '</span><span>' + esc(p1 ? p1.name : '') + '</span><span>' + esc(p2 ? p2.name : '') + '</span></div>' +
      (st.categories || []).map(function (c) {
        var d = last.detail[c] || {};
        var a1 = (p1 && d[p1.id]) || {}, a2 = (p2 && d[p2.id]) || {};
        var s1 = a1.score || 0, s2 = a2.score || 0;
        return '<div class="gvt__row">' +
          '<span class="gvt__cat">' + esc(c) + '</span>' +
          '<span class="gvt__cell"><i class="gvt__ans' + (a1.answer ? '' : ' is-empty') + '">' + esc(a1.answer || '—') + '</i><b class="gvt__pts' + (s1 ? ' is-on' : '') + '">' + s1 + '</b></span>' +
          '<span class="gvt__cell"><i class="gvt__ans' + (a2.answer ? '' : ' is-empty') + '">' + esc(a2.answer || '—') + '</i><b class="gvt__pts' + (s2 ? ' is-on' : '') + '">' + s2 + '</b></span></div>';
      }).join('') + '</div>';
  }
  function paintCats(g) {
    var st = g.state || {};
    var ps = st.players || [];
    var meP = ps.find(function (p) { return p.id === S.me.id; });
    var secs = st.endsAt ? Math.max(0, Math.round((st.endsAt - Date.now()) / 1000)) : 0;
    var body = '';
    if (st.status === 'waiting') {
      body = '<div class="gv__hint gv__hint--mid">' + esc(T('اللعبة هتبدأ أول ما حد ينضم من الشات.', 'The game starts as soon as someone joins from the chat.')) + '</div>' +
        '<button class="btn btn--brand btn--block gv__join" id="gm-join">' + esc(T('انضم للعبة', 'Join the game')) + '</button>';
    } else if (st.status === 'answering') {
      if (st.answers && st.answers[S.me.id]) {
        body = '<div class="gv__waitcard"><span class="gv__spinner"></span><b>' + esc(T('إجاباتك اتسلمت', 'Answers sent')) + '</b>' +
          '<small>' + esc(T('مستنيين اللاعب التاني يخلص…', 'Waiting for the other player…')) + '</small></div>';
      } else {
        body = '<div class="gv__form">' + (st.categories || []).map(function (c, i) {
          return '<label class="gvf"><span class="gvf__n">' + (i + 1) + '</span><span class="gvf__lab">' + esc(c) + '</span>' +
            '<input id="gm-' + esc(c) + '" type="text" autocomplete="off" placeholder="' + esc(T('بحرف ', 'starts with ') + st.letter) + '"></label>';
        }).join('') + '</div>' +
          '<div class="gv__acts">' +
          '<button class="btn btn--brand gv__stop" id="gm-stop">' + esc(T('ستوب', 'Stop')) + '</button>' +
          '<button class="btn btn--ghost gv__submit2" id="gm-submit">' + esc(T('تسليم', 'Submit')) + '</button>' +
          '</div>';
      }
    } else if (st.status === 'review') {
      var other = ps.find(function (p) { return p.id !== S.me.id; });
      var mineRev = (st.reviews || {})[S.me.id];
      if (mineRev || !other) {
        body = '<div class="gv__waitcard"><span class="gv__spinner"></span><b>' + esc(T('تمت المراجعة', 'Review sent')) + '</b>' +
          '<small>' + esc(T('مستنيين اللاعب التاني يراجع إجاباتك…', 'Waiting for the other player to review your answers…')) + '</small></div>';
      } else {
        var otherAns = (st.answers || {})[other.id] || {};
        body = '<div class="gv__revhead"><b>' + esc(T('راجع إجابات ', 'Review ')) + esc(other.name) + '</b>' +
          '<small>' + esc(T('اضغط صح أو غلط لكل إجابة', 'Tap correct or wrong for each answer')) + '</small>' +
          '<span class="gv__revtime" id="gm-revtimer">45</span></div>' +
          '<div class="gv__rev">' + (st.categories || []).map(function (c, i) {
            return '<div class="rvrow" data-cat="' + esc(c) + '">' +
              '<span class="rvrow__n">' + (i + 1) + '</span>' +
              '<span class="rvrow__cat">' + esc(c) + '</span>' +
              '<span class="rvrow__ans">' + esc(otherAns[c] || '—') + '</span>' +
              '<span class="rvrow__btns"><button class="rvbtn" data-mark="1">' + esc(T('صح', 'OK')) + '</button>' +
              '<button class="rvbtn" data-mark="0">' + esc(T('غلط', 'No')) + '</button></span></div>';
          }).join('') + '</div>' +
          '<button class="btn btn--brand btn--block gv__submit" id="gm-review">' + GI.check + ' ' + esc(T('خلاص', 'Done')) + '</button>';
      }
    } else if (st.status === 'scoring') {
      body = catsTableHTML(st) +
        '<button class="btn btn--brand btn--block gv__submit" id="gm-next">' + esc(st.round >= st.maxRounds ? T('شوف النتيجة', 'See result') : T('الجولة اللي بعدها', 'Next round')) + '</button>';
    }
    var cel = '';
    if (st.status === 'done') {
      var sc = st.scores || {};
      var ids = Object.keys(sc).map(Number);
      var top = ids.sort(function (a, b) { return (sc[b] || 0) - (sc[a] || 0); })[0];
      var draw = ids.length === 2 && sc[ids[0]] === sc[ids[1]];
      cel = celebrationHTML(g, st, {
        tone: draw ? 'draw' : (top === S.me.id ? 'win' : 'lose'),
        icon: draw ? GI.draw : GI.cup,
        title: draw ? T('تعادل', 'Draw') : (top === S.me.id ? T('كسبت!', 'You won!') : (playerName(g, top) + ' ' + T('كسب', 'won'))),
        sub: ps.map(function (p) { return p.name + ' ' + (sc[p.id] || 0); }).join(' · ')
      });
    }
    var roundPill = '<span class="gv__pill">' + esc(T('جولة', 'Round')) + ' ' + (st.round || 1) + '/' + (st.maxRounds || 3) + '</span>';
    var letterBox = st.status === 'answering' || st.status === 'scoring' || st.status === 'done'
      ? '<div class="gv__letter"><small>' + esc(T('الحرف', 'Letter')) + '</small><b>' + esc(st.letter || '') + '</b></div>' : '';
    $('#gv-inner').innerHTML =
      '<div class="gv__glow gv__glow--a"></div><div class="gv__glow gv__glow--b"></div>' +
      '<div class="gv__top"><button class="gv__x" id="gv-close" aria-label="' + esc(T('قفل', 'Close')) + '">' + GI.close + '</button>' +
      '<div class="gv__titles"><b>' + esc(gameTitle('categories')) + '</b><small>' + esc(T('٦٠ ثانية لكل جولة', '60 seconds a round')) + '</small></div>' +
      '</div>' +
      '<div class="gv__body">' +
      '<div class="gv__players">' + pchipHTML(g, ps[0], false, 0) + '<span class="gv__vs">' + GI.spark + '</span>' + pchipHTML(g, ps[1], false, 1) + '</div>' +
      '<div class="gv__roundrow">' + roundPill + (st.status === 'answering' ? ringHTML(secs, 60) : '') + letterBox + '</div>' +
      body + '</div>' + cel;
    wireGame(g);
    tickRing(g);
    tickReview(g);
  }
  function tickReview(g) {
    clearInterval(window.__gmRevTimer);
    var st = g.state || {};
    if (st.status !== 'review' || !st.reviewEndsAt) return;
    window.__gmRevTimer = setInterval(function () {
      var el = $('#gm-revtimer');
      if (!el) { clearInterval(window.__gmRevTimer); return; }
      var left = Math.max(0, Math.round((st.reviewEndsAt - Date.now()) / 1000));
      el.textContent = left;
      if (!left) {
        clearInterval(window.__gmRevTimer);
        api('/api/games/' + g.id).then(function (r) {
          S.games[r.game.id] = r.game;
          if (S.gvGame === r.game.id) openGame(r.game.id);
        }).catch(function () {});
      }
    }, 500);
  }
  function tickRing(g) {
    clearInterval(window.__gmTimer);
    if (!g.state || !g.state.endsAt) return;
    var total = 60;
    window.__gmTimer = setInterval(function () {
      var n = $('#gm-timer'), fg = $('#gm-ringfg');
      if (!n || !fg) { clearInterval(window.__gmTimer); return; }
      var left = Math.max(0, Math.round((g.state.endsAt - Date.now()) / 1000));
      n.textContent = left;
      fg.setAttribute('stroke-dashoffset', (RING_C * (1 - left / total)).toFixed(1));
      var ring = $('#gm-ring');
      if (ring) {
        ring.classList.toggle('is-warn', left <= 15 && left > 5);
        ring.classList.toggle('is-danger', left <= 5);
      }
      if (!left) {
        clearInterval(window.__gmTimer);
        api('/api/games/' + g.id).then(function (r) {
          S.games[r.game.id] = r.game;
          if (S.gvGame === r.game.id) openGame(r.game.id);
        }).catch(function () {});
      }
    }, 500);
  }

  function afterGameUpdate(oldG, ng) {
    S.games[ng.id] = ng;
    var was = (oldG.state || {}).status, now = (ng.state || {}).status;
    if (was !== now) {
      if (now === 'won' || now === 'draw' || now === 'done') { buzz([16, 60, 16, 60, 26]); beep('recv'); }
      else if (now === 'scoring') { buzz([12, 50, 12]); beep('recv'); }
    }
    if (S.gvGame === ng.id) openGame(ng.id); else renderMessages();
  }
  function wireGame(g) {
    if (!g) return;
    if ($('#gv-close')) $('#gv-close').onclick = function () { closeGame(); };
    if ($('#cel-close')) $('#cel-close').onclick = function () { closeGame(); };
    if ($('#cel-again')) $('#cel-again').onclick = function () { buzz(10); startGame(g.kind); };
    $$('#gv [data-cell]').forEach(function (b) {
      b.onclick = function () {
        if (b.classList.contains('is-x') || b.classList.contains('is-o') || b.disabled) return;
        buzz(12);
        b.classList.add('is-pop');
        api('/api/games/' + g.id + '/move', { body: { action: 'move', index: Number(b.getAttribute('data-cell')) } })
          .then(function (r) { afterGameUpdate(g, r.game); })
          .catch(function (e) { buzz([8, 26, 8]); toast(e.message); });
      };
    });
    if ($('#gm-join')) $('#gm-join').onclick = function () {
      buzz(10);
      api('/api/games/' + g.id + '/join', { body: {} }).then(function (r) { afterGameUpdate(g, r.game); })
        .catch(function (e) { toast(e.message); });
    };
    var sendAnswers = function (stop) {
      var answers = {};
      ((g.state || {}).categories || []).forEach(function (c) { var el = $('#gm-' + c); answers[c] = el ? el.value : ''; });
      buzz(stop ? [16, 40, 16] : 14);
      api('/api/games/' + g.id + '/move', { body: { action: 'submit', answers: answers, stop: !!stop } })
        .then(function (r) { afterGameUpdate(g, r.game); })
        .catch(function (e) { toast(e.message); });
    };
    if ($('#gm-submit')) $('#gm-submit').onclick = function () { sendAnswers(false); };
    if ($('#gm-stop')) $('#gm-stop').onclick = function () { sendAnswers(true); };
    $$('#gv .rvrow').forEach(function (row) {
      var btns = row.querySelectorAll('.rvbtn');
      Array.prototype.forEach.call(btns, function (b) {
        b.onclick = function () {
          Array.prototype.forEach.call(btns, function (x) { x.classList.remove('is-on'); });
          b.classList.add('is-on');
          buzz(8);
        };
      });
    });
    if ($('#gm-review')) $('#gm-review').onclick = function () {
      var marks = {};
      $$('#gv .rvrow').forEach(function (row) {
        var on = row.querySelector('.rvbtn.is-on');
        marks[row.getAttribute('data-cat')] = !!(on && on.getAttribute('data-mark') === '1');
      });
      buzz(12);
      api('/api/games/' + g.id + '/move', { body: { action: 'review', marks: marks } })
        .then(function (r) { afterGameUpdate(g, r.game); })
        .catch(function (e) { toast(e.message); });
    };
    if ($('#gm-next')) $('#gm-next').onclick = function () {
      buzz(10);
      api('/api/games/' + g.id + '/move', { body: { action: 'next' } })
        .then(function (r) { afterGameUpdate(g, r.game); })
        .catch(function (e) { toast(e.message); });
    };
  }

  function bubbleHTML(m) {
    var mine = S.me && m.sender && m.sender.id === S.me.id;
    var cls = 'msg ' + (mine ? 'msg--out' : 'msg--in') + (m.deleted ? ' msg--deleted' : '');
    if (m.type === 'deleted') {
      return '<div class="' + cls + '" data-msg="' + m.id + '"><div class="bubble bubble--deleted">' + UI.block + ' ' + esc(T('رسالة محذوفة', 'Deleted message')) + '</div></div>';
    }
    var inner = '';
    if (m.reply) {
      inner += '<div class="reply-quote" data-reply="' + m.reply.id + '"><b>' + esc(m.reply.senderName) + '</b><span>' +
        esc(m.reply.type === 'text' ? m.reply.body : m.reply.type === 'image' ? T('صورة', 'Photo') : m.reply.type === 'video' ? T('فيديو', 'Video') : m.reply.type === 'audio' ? T('رسالة صوتية', 'Voice message') : (m.reply.file_name || T('ملف', 'File'))) +
        '</span></div>';
    }
    if (S.chat && S.chat.type === 'group' && !mine) inner += '<div class="bubble__sender">' + esc(m.sender.name) + '</div>';

    if (m.type === 'poll' && m.poll) {
      var total = m.poll.total || 1;
      inner += '<div class="poll"><div class="poll__q">' + esc(m.poll.question) + '</div>' +
        m.poll.options.map(function (o, i) {
          var pct = Math.round((o.count / total) * 100);
          var mineV = o.users.indexOf(S.me.id) > -1;
          return '<button class="poll__opt" data-vote="' + m.poll.id + ':' + i + '">' +
            '<span class="poll__fill" style="width:' + pct + '%"></span>' +
            '<span class="poll__txt"><span>' + (mineV ? '✓ ' : '') + esc(o.label) + '</span><span>' + pct + '%</span></span></button>';
        }).join('') +
        '<div class="poll__total">' + (m.poll.total || 0) + ' صوت</div></div>';
    }

    var media = '';
    if (m.type === 'image' && m.file) media = '<img class="media" src="' + esc(mediaUrl(m.file.url)) + '" alt="" loading="lazy" data-full="' + esc(mediaUrl(m.file.url)) + '">';
    else if (m.type === 'video' && m.file) media = '<video src="' + esc(mediaUrl(m.file.url)) + '" controls preload="metadata" playsinline></video>';
    else if (m.type === 'audio' && m.file) media = '<audio src="' + esc(mediaUrl(m.file.url)) + '" controls preload="metadata"></audio>';
    else if (m.type === 'file' && m.file) {
      media = '<a class="filecard" href="' + esc(mediaUrl(m.file.url)) + '" target="_blank" rel="noopener" download>' +
        '<div class="filecard__ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.8 1.8 0 0 1-2.6-2.6l7.4-7.4"/></svg></div><div><div class="filecard__name">' + esc(m.file.name || 'ملف') + '</div>' +
        '<div class="filecard__size">' + sizeStr(m.file.size) + '</div></div></a>';
    }
    if (m.type === 'game') inner += gameCardHTML(m);
    else if (m.body && m.type !== 'poll') inner += '<div class="text">' + esc(m.body) + '</div>';
    if (media) inner += media;

    if (m.reactions && m.reactions.length) {
      inner += '<div class="reacts">' + m.reactions.map(function (r) {
        return '<span class="react' + (r.users.indexOf(S.me.id) > -1 ? ' is-me' : '') + '" data-react="' + m.id + ':' + r.emoji + '">' + r.emoji + ' ' + r.count + '</span>';
      }).join('') + '</div>';
    }

    if (m.forwarded) inner += '<div class="bubble__fwd">' + esc(T('محوّلة', 'Forwarded')) + '</div>';
    inner += '<div class="bubble__meta">' + (m.pinned ? '<span class="edited">مثبتة · </span>' : '') + timeStr(m.createdAt) + (m.editedAt ? ' · <span class="edited">معدّلة</span>' : '') + (mine ? ticksHTML(m) : '') + '</div>';
    return '<div class="' + cls + '" data-msg="' + m.id + '">' +
      (mine ? '' : avatarHTML(m.sender, 'avatar avatar--sm')) +
      '<div class="bubble' + (media ? ' bubble--media' : '') + '">' + inner + '</div>' +
      '<button class="msg__menu" data-menu="' + m.id + '">⋯</button></div>';
  }

  /* الانتقال للرسالة الأصلية: تحميل لو مش موجودة + تمرير + تعليم */
  function jumpToMessage(id) {
    if (!id || !S.chat) return;
    var el = document.querySelector('#messages .msg[data-msg="' + id + '"]');
    if (el) return highlightMessage(el);
    toast('بنجيب الرسالة الأصلية…');
    api('/api/chats/' + S.chat.id + '/messages?before=' + (id + 1) + '&limit=50').then(function (r) {
      var msgs = (r && r.messages) || [];
      if (!msgs.length) return toast('الرسالة الأصلية مش متاحة');
      var map = {};
      S.messages.concat(msgs).forEach(function (m) { map[m.id] = m; });
      S.messages = Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return map[k]; });
      renderMessages();
      var el2 = document.querySelector('#messages .msg[data-msg="' + id + '"]');
      if (el2) highlightMessage(el2); else toast('الرسالة الأصلية مش متاحة');
    }).catch(function () { toast('مش عارف أوصل للرسالة الأصلية'); });
  }
  function highlightMessage(el) {
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { el.scrollIntoView(); }
    el.classList.remove('msg--hl');
    void el.offsetWidth;
    el.classList.add('msg--hl');
    setTimeout(function () { el.classList.remove('msg--hl'); }, 1800);
  }
  /* تحميل رسائل أقدم عند السحب لفوق */
  function loadOlderMessages() {
    if (!S.chat || !S.hasMore || S.loadingOlder || !S.oldestId) return;
    if (Date.now() - (S.chatOpenedAt || 0) < 700) return;
    S.loadingOlder = true;
    var box = $('#messages');
    var prevH = box.scrollHeight, prevTop = box.scrollTop;
    api('/api/chats/' + S.chat.id + '/messages?before=' + S.oldestId + '&limit=40').then(function (r) {
      var older = (r.messages || []).filter(function (m) {
        return !S.messages.some(function (x) { return x.id === m.id; });
      });
      if (!older.length) { S.hasMore = false; return; }
      S.messages = older.concat(S.messages);
      S.oldestId = S.messages[0].id;
      S.hasMore = older.length >= 40;
      renderMessages();
      box.scrollTop = box.scrollHeight - prevH + prevTop;
    }).catch(function () {}).then(function () { S.loadingOlder = false; });
  }

  function renderMessages() {
    var box = $('#messages');
    var html = '';
    var lastDay = '';
    S.messages.forEach(function (m) {
      var d = dayStr(m.createdAt);
      if (d !== lastDay) { html += '<div class="daysep">' + esc(d) + '</div>'; lastDay = d; }
      html += bubbleHTML(m);
    });
    box.innerHTML = html || '<div style="text-align:center;color:var(--muted);font-size:13px;margin-top:40px">مفيش رسايل لسه — اكتب أول رسالة</div>';
    applyLang();
  }
  function appendMessage(m) {
    if (S.messages.some(function (x) { return x.id === m.id; })) return;
    S.messages.push(m);
    var box = $('#messages');
    var near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
    var last = S.messages[S.messages.length - 2];
    var needDay = !last || dayStr(last.createdAt) !== dayStr(m.createdAt);
    box.insertAdjacentHTML('beforeend', (needDay ? '<div class="daysep">' + esc(dayStr(m.createdAt)) + '</div>' : '') + bubbleHTML(m));
    var el = box.lastElementChild;
    if (el && el.classList.contains('msg')) {
      el.classList.add('msg--new');
      if (!(m.sender && m.sender.id === S.me.id)) {
        el.classList.add('msg--pulse');
        beep('recv');
        buzz([16, 45, 16]);
      }
    }
    if (near || (m.sender && m.sender.id === S.me.id)) scrollBottom();
  }
  function scrollBottom() {
    var box = $('#messages');
    box.scrollTop = box.scrollHeight;
  }

  /* ---------- الإرسال ---------- */
  function sendMessage(payload) {
    if (!S.chat) return;
    var body = Object.assign({}, payload);
    if (S.reply) body.replyTo = S.reply.id;
    return api('/api/chats/' + S.chat.id + '/messages', { body: body })
      .then(function (r) {
        S.reply = null;
        renderReplyBar();
        appendMessage(r.message);
        updateChatPreview(r.message);
        beep('send');
        buzz(10);
      })
      .catch(function (e) { toast(e.message); });
  }
  function updateChatPreview(m) {
    var c = S.chats.find(function (x) { return x.id === m.chatId; });
    if (!c) return;
    c.lastMessage = m;
    c.updatedAt = m.createdAt;
    S.chats.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    renderChats();
  }

  window.__nativeSendFile = function (f) { return uploadAndSend(f); };
  function uploadAndSend(file, kind) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) return toast('الملف أكبر من ٢٥ ميجا');
    var fd = new FormData();
    fd.append('file', file);
    toast('بيترفع…');
    api('/api/upload', { body: fd })
      .then(function (r) {
        return sendMessage({ type: kind, fileUrl: r.url, fileName: r.name, fileSize: r.size, mime: r.mime });
      })
      .then(function () { toast('تم الإرسال'); if (window.__nativeHaptic) window.__nativeHaptic('light'); })
      .catch(function (e) { toast(e.message); });
  }

  function renderReplyBar() {
    var bar = $('#reply-bar');
    if (!S.reply) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    $('#reply-name').textContent = S.reply.sender.name;
    $('#reply-text').textContent = S.reply.type === 'text' ? S.reply.body : S.reply.type === 'image' ? 'صورة' : S.reply.type === 'video' ? 'فيديو' : S.reply.type === 'audio' ? 'رسالة صوتية' : 'ملف';
  }

  /* ---------- ويب سوكيت ---------- */
  function connectWS() {
    if (!S.token) return;
    try {
      var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      var ws = new WebSocket(proto + '//' + location.host + '/ws?token=' + encodeURIComponent(S.token));
      S.ws = ws;
      ws.onopen = function () { S.wsRetry = 0; };
      ws.onmessage = function (ev) {
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        handleWS(m);
      };
      ws.onclose = function () {
        S.ws = null;
        S.wsRetry = Math.min(S.wsRetry + 1, 10);
        setTimeout(connectWS, 1000 * S.wsRetry);
      };
    } catch (e) { }
  }

  function handleWS(m) {
    if (m.type === 'hello') { S.online = m.online || []; updateStatusLine(); }
    else if (m.type === 'presence') { S.online = m.online || []; updateStatusLine(); }
    else if (m.type === 'message') {
      // The message reached this browser, so the recipient has it: that is the
      // delivered receipt, written here and not by the sender's side.
      if (m.message.sender.id !== S.me.id) {
        api('/api/chats/' + m.chatId + '/delivered', { body: {} }).catch(function () {});
      }
      if (S.chat && S.chat.id === m.chatId) {
        appendMessage(m.message);
        if (document.hidden || m.message.sender.id !== S.me.id) {
          api('/api/chats/' + m.chatId + '/read', { body: {} }).catch(function () {});
        }
      }
      updateChatPreview(m.message);
      if (m.message.sender.id !== S.me.id && (!S.chat || S.chat.id !== m.chatId || document.hidden)) {
        notifyLocal(m.message);
      }
    } else if (m.type === 'game') {
      S.games = S.games || {};
      var before = S.games[m.game.id];
      S.games[m.game.id] = m.game;
      if (S.chat && S.chat.id === m.chatId) {
        renderMessages();
        if (S.gvGame === m.game.id) openGame(m.game.id);
      }
      // The other side accepted: the board opens here by itself, without a
      // refresh and without anyone tapping the card.
      var gst = (m.game.state || {});
      var meId = S.me && S.me.id;
      var inGame = (gst.players || []).some(function (p) { return p.id === meId; });
      var started = gst.status === 'playing' || gst.status === 'answering';
      var wasWaiting = !before || ((before.state || {}).status === 'waiting');
      if (started && inGame && wasWaiting && S.gvGame !== m.game.id) {
        openGame(m.game.id);
      }
    } else if (m.type === 'receipts') {
      // Someone read the chat: my own messages up to that moment are read now,
      // without waiting for a refresh.
      if (S.chat && m.chatId === S.chat.id) {
        var changed = false;
        S.messages.forEach(function (x) {
          var mine = x.sender && S.me && x.sender.id === S.me.id;
          if (mine && !x.deleted && x.createdAt <= m.at && x.status !== 'read') {
            x.status = 'read'; changed = true;
          }
        });
        if (changed) renderMessages();
      }
    } else if (m.type === 'message-update') {
      var i = S.messages.findIndex(function (x) { return x.id === m.message.id; });
      if (i > -1) { S.messages[i] = m.message; renderMessages(); }
    } else if (m.type === 'chat-new') {
      var idx = S.chats.findIndex(function (c) { return c.id === m.chat.id; });
      if (idx > -1) S.chats[idx] = m.chat; else S.chats.unshift(m.chat);
      renderChats();
    } else if (m.type === 'typing') {
      if (S.chat && S.chat.id === m.chatId && m.userId !== S.me.id) {
        updateStatusLine(m.typing ? m.name : null);
        setCharacter(m.typing ? 'typing' : 'thinking');
        clearTimeout(S.typingTimer);
        if (m.typing) S.typingTimer = setTimeout(function () { updateStatusLine(); setCharacter('thinking'); }, 3500);
      }
    } else if (m.type === 'receipt') {
      var idx = S.messages.findIndex(function (x) { return x.id === m.message.id; });
      if (idx > -1) {
        var prev = S.messages[idx].status;
        S.messages[idx] = Object.assign({}, S.messages[idx], { status: m.message.status });
        if (prev !== m.message.status) updateTicks(S.messages[idx]);
      }
    } else if (m.type === 'user-update') {
      // A name or avatar changed somewhere else: update in place, no refresh.
      var u = m.user || {};
      if (u.id && S.me && u.id === S.me.id) { S.me = Object.assign({}, S.me, u); }
      (S.chats || []).forEach(function (c) {
        if (c.other && c.other.id === u.id) c.other = Object.assign({}, c.other, u);
        if (c.members) c.members.forEach(function (mm) { if (mm.id === u.id) Object.assign(mm, u); });
      });
      if (S.chat) {
        if (S.chat.other && S.chat.other.id === u.id) S.chat.other = Object.assign({}, S.chat.other, u);
        if (S.chat.members) S.chat.members.forEach(function (mm) { if (mm.id === u.id) Object.assign(mm, u); });
      }
      renderChats();
      if (S.chat) renderMessages();
    } else if (m.type === 'channel-post' || m.type === 'channel-sub') {
      if (window.__openChannel === m.channelId && typeof window.__reloadChannel === 'function') window.__reloadChannel();
    } else if (m.type === 'block-update') {
      loadChats();
    } else if (m.type === 'chat-removed') {
      S.chats = S.chats.filter(function (c) { return c.id !== m.chatId; });
      if (S.chat && S.chat.id === m.chatId) { S.chat = null; $('#conv').classList.add('hidden'); $('#empty').classList.remove('hidden'); $('#app').classList.remove('has-conv'); }
      renderChats();
    } else if (m.type === 'config') {
      applyConfig(m.config);
    } else if (m.type === 'notification') {
      toast(m.title + ': ' + m.body);
    }
  }

  function notifyLocal(msg) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    try {
      var title = S.chat && S.chat.id === msg.chatId ? (S.chat.type === 'group' ? S.chat.title : msg.sender.name) : msg.sender.name;
      var body = msg.type === 'text' ? msg.body : msg.type === 'image' ? 'صورة' : msg.type === 'video' ? 'فيديو' : msg.type === 'audio' ? 'رسالة صوتية' : 'ملف';
      new Notification(title, { body: body, icon: '/icons/icon-192.png', tag: 'chat-' + msg.chatId });
    } catch (e) { }
  }

  /* ---------- الأوراق المنبثقة ---------- */
  function openSheet(html) {
    $('#sheet-panel').innerHTML = html;
    $('#sheet').classList.remove('hidden');
    navPush('sheet', function () { closeSheet(true); });
    applyLang();
  }
  function closeSheet(fromPop) {
    var wasOpen = !$('#sheet').classList.contains('hidden');
    $('#sheet').classList.add('hidden');
    $('#sheet-panel').innerHTML = '';
    if (wasOpen && !fromPop) navCancel();
  }
  function openModal(html) {
    $('#modal-card').innerHTML = html;
    $('#modal').classList.remove('hidden');
    navPush('modal', function () { closeModal(true); });
    applyLang();
  }
  function closeModal(fromPop) {
    var wasOpen = !$('#modal').classList.contains('hidden');
    $('#modal').classList.add('hidden');
    $('#modal-card').innerHTML = '';
    if (wasOpen && !fromPop) navCancel();
  }

  /* قصّ الصورة في إطار مربع قبل الرفع: سحب + تكبير، والناتج مربع 512 بكسل */
  function openCropper(file, onDone) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var SZ = Math.max(220, Math.min(window.innerWidth - 56, 330));
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var cv = document.createElement('canvas');
      cv.className = 'crop__cv';
      cv.width = Math.round(SZ * dpr); cv.height = Math.round(SZ * dpr);
      cv.style.width = SZ + 'px'; cv.style.height = SZ + 'px';
      var ctx = cv.getContext('2d');
      var base = Math.max(SZ / img.width, SZ / img.height);
      var st = { zoom: 1, x: 0, y: 0 };

      function dims() { return { w: img.width * base * st.zoom, h: img.height * base * st.zoom }; }
      function clamp() {
        var d = dims();
        var mx = Math.max(0, (d.w - SZ) / 2), my = Math.max(0, (d.h - SZ) / 2);
        st.x = Math.max(-mx, Math.min(mx, st.x));
        st.y = Math.max(-my, Math.min(my, st.y));
      }
      function draw() {
        clamp();
        var d = dims();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, SZ, SZ);
        ctx.drawImage(img, (SZ - d.w) / 2 + st.x, (SZ - d.h) / 2 + st.y, d.w, d.h);
      }

      var el = document.createElement('div');
      el.className = 'crop';
      el.innerHTML =
        '<div class="crop__title">' + esc(T('حرّك الصورة وكبّرها، وبعدين اضغط تم', 'Move and zoom the photo, then tap Done')) + '</div>' +
        '<div class="crop__box"><div class="crop__frame"></div><div class="crop__grid"></div></div>' +
        '<input class="crop__zoom" type="range" min="1" max="3" step="0.01" value="1" aria-label="zoom">' +
        '<div class="crop__actions">' +
          '<button class="btn btn--ghost" id="crop-cancel">' + esc(T('إلغاء', 'Cancel')) + '</button>' +
          '<button class="btn btn--brand" id="crop-ok">' + esc(T('تم', 'Done')) + '</button>' +
        '</div>';
      document.body.appendChild(el);
      el.querySelector('.crop__box').appendChild(cv);

      var drag = null;
      cv.addEventListener('pointerdown', function (e) {
        drag = { x: e.clientX, y: e.clientY, ox: st.x, oy: st.y };
        try { cv.setPointerCapture(e.pointerId); } catch (err) {}
        cv.classList.add('is-drag');
      });
      cv.addEventListener('pointermove', function (e) {
        if (!drag) return;
        st.x = drag.ox + (e.clientX - drag.x);
        st.y = drag.oy + (e.clientY - drag.y);
        draw();
      });
      function endDrag() { drag = null; cv.classList.remove('is-drag'); }
      cv.addEventListener('pointerup', endDrag);
      cv.addEventListener('pointercancel', endDrag);
      cv.addEventListener('wheel', function (e) {
        e.preventDefault();
        st.zoom = Math.max(1, Math.min(3, st.zoom - e.deltaY * 0.0016));
        el.querySelector('.crop__zoom').value = st.zoom;
        draw();
      }, { passive: false });
      el.querySelector('.crop__zoom').oninput = function () { st.zoom = Number(this.value); draw(); };

      function close() {
        URL.revokeObjectURL(url);
        if (el.parentNode) el.parentNode.removeChild(el);
      }
      el.querySelector('#crop-cancel').onclick = close;
      el.querySelector('#crop-ok').onclick = function () {
        var OUT = 512;
        var k = OUT / SZ;
        var d = dims();
        var out = document.createElement('canvas');
        out.width = OUT; out.height = OUT;
        var o = out.getContext('2d');
        o.fillStyle = '#0B1220';
        o.fillRect(0, 0, OUT, OUT);
        o.drawImage(img, ((SZ - d.w) / 2 + st.x) * k, ((SZ - d.h) / 2 + st.y) * k, d.w * k, d.h * k);
        out.toBlob(function (blob) {
          close();
          if (!blob) { toast(T('مش قادر أجهز الصورة', 'Could not prepare the photo')); return; }
          var f = new File([blob], 'avatar.jpg', { type: 'image/jpeg' });
          onDone(f);
        }, 'image/jpeg', 0.86);
      };
      draw();
    };
    img.onerror = function () { toast(T('الصورة مش مقروءة', 'That photo cannot be read')); };
    img.src = url;
  }

  function profileSheet() {
    var u = S.me;
    openSheet(
      '<div class="profile">' + avatarHTML(u, 'avatar avatar--lg') +
      '<div><div class="profile__name">' + esc(u.name) + '</div><div class="profile__user">@' + esc(u.username) + '</div></div></div>' +
      '<div class="seg" id="pf-status">' +
        '<button data-s="online" class="' + (u.status === 'online' || !u.status ? 'is-on' : '') + '">متصل</button>' +
        '<button data-s="busy" class="' + (u.status === 'busy' ? 'is-on' : '') + '">مشغول</button>' +
        '<button data-s="away" class="' + (u.status === 'away' ? 'is-on' : '') + '">بعيد</button>' +
      '</div>' +
      '<label class="field"><span>الاسم</span><input id="pf-name" type="text" value="' + esc(u.name) + '"></label>' +
      '<label class="field" style="margin-top:8px"><span>نبذة</span><input id="pf-bio" type="text" value="' + esc(u.bio || '') + '" placeholder="حاجة عنك"></label>' +
      '<div class="field--row" style="margin-top:10px"><input type="file" id="pf-avatar" accept="image/*" class="hidden"><button class="btn btn--ghost btn--sm" id="pf-avatar-btn">تغيير الصورة</button>' +
      '<button class="btn btn--brand btn--sm" id="pf-save">حفظ</button></div>' +
      '<div class="sep"></div>' +
      '<div class="switch"><span>أصوات الإشعارات</span><div class="sw' + (localStorage.getItem('sound') === '0' ? '' : ' is-on') + '" id="pf-sound"></div></div>' +
      '<div class="switch"><span>إخفاء آخر ظهور</span><div class="sw' + (u.hideLastSeen ? ' is-on' : '') + '" id="pf-hidelast"></div></div>' +
      '<div class="switch"><span>إخفاء علامة القراءة</span><div class="sw' + (u.hideRead ? ' is-on' : '') + '" id="pf-hideread"></div></div>' +
      '<div class="switch switch--stack"><span>المظهر</span><div class="seg" id="pf-theme">' +
        '<button data-t="light"' + (S.theme === 'light' ? ' class="is-on"' : '') + '>نهاري</button>' +
        '<button data-t="dark"' + (S.theme === 'dark' ? ' class="is-on"' : '') + '>ليلي</button>' +
        '<button data-t="auto"' + (S.theme === 'auto' ? ' class="is-on"' : '') + '>تلقائي</button>' +
      '</div></div>' +
      '<div class="switch"><span>English</span><div class="sw' + (S.lang === 'en' ? ' is-on' : '') + '" id="pf-lang"></div></div>' +
      '<div class="sep"></div>' +
      '<button class="row" id="pf-cache">مساحة الكاش: <span id="pf-cache-size">…</span></button>' +
      '<button class="row" id="pf-clear-cache">مسح الكاش وإعادة التحميل</button>' +
      '<button class="row" id="pf-notif">الإشعارات: <span id="pf-notif-state">…</span></button>' +
      '<button class="row hidden" id="pf-notif-test">إرسال إشعار تجريبي للجهاز ده</button>' +
      '<button class="row" id="pf-lock">قفل التطبيق برقم سري</button>' +
      '<button class="row" id="pf-channels">القنوات العامة</button>' +
      '<button class="row" id="pf-folders">المجلدات</button>' +
      '<button class="row" id="pf-blocked">قائمة المحظورين</button>' +
      '<button class="row" id="pf-pass">تغيير الباسورد</button>' +
      '<button class="row" id="pf-pages">الشروط والسياسة</button>' +
      (u.role === 'admin' || u.role === 'moderator' ? '<button class="row" id="pf-admin">لوحة الإدارة</button>' : '') +
      '<div class="sep"></div>' +
      '<button class="row row--danger" id="pf-logout">تسجيل الخروج</button>'
    );
    $$('#pf-status button').forEach(function (b) {
      b.onclick = function () {
        api('/api/me/status', { body: { status: b.getAttribute('data-s') } }).then(function (r) {
          S.me = Object.assign(S.me, r.user);
          $$('#pf-status button').forEach(function (x) { x.classList.remove('is-on'); });
          b.classList.add('is-on');
          updateStatusLine();
          toast('الحالة اتغيرت');
        });
      };
    });
    $('#pf-sound').onclick = function () {
      var on = this.classList.contains('is-on');
      localStorage.setItem('sound', on ? '0' : '1');
      this.classList.toggle('is-on', !on);
      if (!on) beep('send');
    };
    var privacy = function (el, key) {
      var on = !el.classList.contains('is-on');
      var body = {}; body[key] = on;
      api('/api/me/privacy', { body: body })
        .then(function (r) { S.me = Object.assign(S.me, r.user); el.classList.toggle('is-on', on); toast(on ? 'اتفعّل' : 'اتقفل'); })
        .catch(function (e) { toast(e.message); });
    };
    $('#pf-hidelast').onclick = function () { privacy(this, 'hideLastSeen'); };
    $('#pf-hideread').onclick = function () { privacy(this, 'hideRead'); };
    $('#pf-theme').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var t = b.getAttribute('data-t');
      setTheme(t);
      $$('#pf-theme button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
      toast(t === 'auto' ? 'المظهر حسب إعداد الجهاز' : t === 'light' ? 'الوضع النهاري' : 'الوضع الليلي');
    };
    $('#pf-lang').onclick = function () {
      S.lang = S.lang === 'en' ? 'ar' : 'en';
      localStorage.setItem('lang', S.lang);
      this.classList.toggle('is-on', S.lang === 'en');
      applyLang();
      toast(S.lang === 'en' ? 'English' : 'العربية');
      setTimeout(function () { location.reload(); }, 250);
    };
    $('#pf-save').onclick = function () {
      api('/api/me', { body: { name: $('#pf-name').value, bio: $('#pf-bio').value } })
        .then(function (r) { S.me = Object.assign(S.me, r.user); toast('تم الحفظ'); closeSheet(); loadChats(); })
        .catch(function (e) { toast(e.message); });
    };
    $('#pf-avatar-btn').onclick = function () { $('#pf-avatar').click(); };
    $('#pf-avatar').onchange = function () {
      var f = this.files[0]; if (!f) return;
      this.value = '';
      openCropper(f, function (out) {
        var fd = new FormData(); fd.append('file', out);
        api('/api/upload', { body: fd }).then(function (r) {
          return api('/api/me', { body: { avatar: r.url } });
        }).then(function (r) { S.me = Object.assign(S.me, r.user); toast(T('تم تغيير الصورة', 'Photo updated')); closeSheet(); }).catch(function (e) { toast(e.message); });
      });
    };
    cacheSize().then(function (n) { var el = $('#pf-cache-size'); if (el) el.textContent = humanSize(n); });
    $('#pf-clear-cache').onclick = function () {
      clearAppCache().then(function () { toast('اتمسح — بيعيد التحميل'); setTimeout(function () { location.reload(); }, 600); });
    };
    paintNotifState();
    $('#pf-notif').onclick = function () {
      if (!('Notification' in window)) return toast('المتصفح مش بيدعم الإشعارات');
      if (Notification.permission === 'denied') {
        return toast('الإشعارات مقفولة من إعدادات المتصفح: الموقع ده ← الإشعارات ← السماح');
      }
      Notification.requestPermission().then(function (p) {
        if (p !== 'granted') { paintNotifState(); return toast('الإشعارات مرفوضة من المتصفح'); }
        subscribePush().then(function (sub) {
          paintNotifState();
          toast(sub ? 'الإشعارات اتشغلت على المتصفح ده' : 'المتصفح رفض الاشتراك');
        });
      });
    };
    $('#pf-notif-test').onclick = function () {
      var b = this;
      b.disabled = true;
      b.textContent = 'بيتبعت…';
      api('/api/push/test', { body: {} }).then(function (r) {
        toast(r.web_sent > 0 ? 'اتبعت لـ ' + r.web_sent + ' متصفح' : 'مفيش اشتراك متسجل للجهاز ده');
      }).catch(function (e) { toast(e.message || 'الإرسال فشل'); }).then(function () {
        b.disabled = false;
        b.textContent = 'إرسال إشعار تجريبي للجهاز ده';
      });
    };
    $('#pf-folders').onclick = function () { closeSheet(); foldersSheet(); };
    $('#pf-channels').onclick = function () { closeSheet(); channelsSheet(); };
    $('#pf-lock').onclick = function () {
      api('/api/me/lock').then(function (r) {
        openModal('<h3>قفل التطبيق</h3><p style="font-size:13px;color:var(--muted)">' + (r.lockEnabled ? 'القفل شغال. تكتب الرقم السري الجديد ولا تقفله.' : 'شغّل القفل واكتب رقم سري ٤ لـ ٨ أرقام.') + '</p>' +
          '<input id="lk-pin" type="password" inputmode="numeric" maxlength="8" placeholder="••••" style="width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px;text-align:center;font-size:18px;background:var(--bg-2)">' +
          '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="lk-on">شغّل القفل</button>' +
          (r.lockEnabled ? '<button class="btn btn--ghost" id="lk-off">إلغاء القفل</button>' : '') + '</div>' +
          '<div class="sep"></div>' +
          '<button class="btn btn--ghost btn--block" id="lk-bio">' + (r.hasBio ? 'البصمة شغالة — إعادة التسجيل' : 'تشغيل فتح بالبصمة') + '</button>');
        $('#lk-on').onclick = function () {
          api('/api/me/lock', { body: { enabled: true, pin: $('#lk-pin').value } })
            .then(function () { closeModal(); toast('القفل اتشغل'); })
            .catch(function (e) { toast(e.message); });
        };
        $('#lk-bio').onclick = function () { registerBio(); closeModal(); };
        if ($('#lk-off')) $('#lk-off').onclick = function () {
          api('/api/me/lock', { body: { enabled: false } }).then(function () { closeModal(); toast('القفل اتلغى'); });
        };
      });
    };
    $('#pf-blocked').onclick = function () { closeSheet(); blockedSheet(); };
    $('#pf-pages').onclick = function () { closeSheet(); pagesSheet(); };
    $('#pf-pass').onclick = function () {
      openModal('<h3>تغيير الباسورد</h3><label class="field"><span>الباسورد الحالي</span><input id="pw-old" type="password"></label>' +
        '<label class="field" style="margin-top:8px"><span>الباسورد الجديد</span><input id="pw-new" type="password"></label>' +
        '<div class="field--row" style="margin-top:14px"><button class="btn btn--brand" id="pw-save">حفظ</button><button class="btn btn--ghost" id="pw-cancel">إلغاء</button></div>');
      $('#pw-cancel').onclick = closeModal;
      $('#pw-save').onclick = function () {
        api('/api/me/password', { body: { oldPassword: $('#pw-old').value, newPassword: $('#pw-new').value } })
          .then(function () { toast('تم تغيير الباسورد'); closeModal(); })
          .catch(function (e) { toast(e.message); });
      };
    };
    if ($('#pf-admin')) $('#pf-admin').onclick = function () { closeSheet(); openAdmin(); };
    $('#pf-logout').onclick = function () {
      api('/api/logout', { body: {} }).catch(function () {});
      logoutLocal();
      closeSheet();
    };
  }

  function newChatSheet() {
    S.picking = [];
    openSheet('<h3>محادثة جديدة</h3>' +
      '<div class="field--row" style="margin-bottom:8px"><input id="nc-search" type="search" placeholder="دور على حد…" style="flex:1;border:1.5px solid var(--line);border-radius:13px;padding:10px 13px;font-size:14px;background:var(--bg-2)">' +
      '<button class="btn btn--ghost btn--sm" id="nc-group">جروب</button></div>' +
      '<div id="nc-list" class="searchlist"></div>' +
      '<div id="nc-groupbar" class="hidden" style="margin-top:10px">' +
        '<label class="field"><span>اسم الجروب</span><input id="nc-title" type="text" placeholder="مثال: الشغل"></label>' +
        '<button class="btn btn--brand btn--block" id="nc-create" style="margin-top:10px">إنشاء الجروب</button>' +
      '</div>');
    var groupMode = false;
    function loadUsers(q) {
      api('/api/users' + (q ? '?q=' + encodeURIComponent(q) : '')).then(function (r) {
        $('#nc-list').innerHTML = r.users.map(function (u) {
          return '<div class="pick" data-user="' + u.id + '">' + avatarHTML(u, 'avatar avatar--sm') +
            '<div style="flex:1"><div class="pick__name">' + esc(u.name) + '</div><div class="pick__user">@' + esc(u.username) + '</div></div>' +
            '<div class="checkbox">' + (S.picking.indexOf(u.id) > -1 ? '✓' : '') + '</div></div>';
        }).join('') || '<div style="color:var(--muted);font-size:13px;padding:16px;text-align:center">مفيش نتايج</div>';
      });
    }
    loadUsers('');
    $('#nc-search').oninput = function () { loadUsers(this.value.trim()); };
    $('#nc-group').onclick = function () {
      groupMode = !groupMode;
      $('#nc-groupbar').classList.toggle('hidden', !groupMode);
      this.classList.toggle('btn--brand', groupMode);
    };
    $('#nc-list').onclick = function (e) {
      var row = e.target.closest('.pick'); if (!row) return;
      var id = String(row.getAttribute('data-user'));
      if (groupMode) {
        var i = S.picking.indexOf(id);
        if (i > -1) S.picking.splice(i, 1); else S.picking.push(id);
        row.classList.toggle('is-on');
        $('.checkbox', row).textContent = row.classList.contains('is-on') ? '✓' : '';
      } else {
        api('/api/chats', { body: { type: 'direct', memberIds: [id] } }).then(function (r) {
          closeSheet();
          return loadChats().then(function () { openChat(r.chat.id); });
        }).catch(function (err) { toast(err.message); });
      }
    };
    $('#nc-create').onclick = function () {
      if (!S.picking.length) return toast('اختار أعضاء الجروب');
      api('/api/chats', { body: { type: 'group', title: $('#nc-title').value, memberIds: S.picking } })
        .then(function (r) { closeSheet(); return loadChats().then(function () { openChat(r.chat.id); }); })
        .catch(function (err) { toast(err.message); });
    };
  }


  function addMembersSheet() {
    openSheet('<h3>إضافة أعضاء</h3><div id="am-list" class="searchlist"></div><button class="btn btn--brand btn--block" id="am-add" style="margin-top:10px">إضافة</button>');
    var picked = [];
    api('/api/users').then(function (r) {
      var existing = (S.chat.members || []).map(function (m) { return m.id; });
      $('#am-list').innerHTML = r.users.filter(function (u) { return existing.indexOf(u.id) < 0; }).map(function (u) {
        return '<div class="pick" data-user="' + u.id + '">' + avatarHTML(u, 'avatar avatar--sm') +
          '<div style="flex:1"><div class="pick__name">' + esc(u.name) + '</div><div class="pick__user">@' + esc(u.username) + '</div></div><div class="checkbox"></div></div>';
      }).join('') || '<div style="color:var(--muted);text-align:center;padding:16px;font-size:13px">مفيش حد تاني</div>';
    });
    $('#am-list').onclick = function (e) {
      var row = e.target.closest('.pick'); if (!row) return;
      var id = String(row.getAttribute('data-user'));
      var i = picked.indexOf(id);
      if (i > -1) picked.splice(i, 1); else picked.push(id);
      row.classList.toggle('is-on');
      $('.checkbox', row).textContent = row.classList.contains('is-on') ? '✓' : '';
    };
    $('#am-add').onclick = function () {
      api('/api/chats/' + S.chat.id + '/members', { body: { memberIds: picked } }).then(function (r) {
        S.chat = r.chat; closeSheet(); paintHeader(); toast('تمت الإضافة');
      });
    };
  }

  function messageMenu(id) {
    var m = S.messages.find(function (x) { return x.id === id; });
    if (!m) return;
    var mine = m.sender && m.sender.id === S.me.id;
    var EMO = ['❤️', '👍', '😂', '😮', '😢', '🙏'];
    openSheet('<h3>' + (mine ? 'رسالتك' : esc(m.sender.name)) + '</h3>' +
      '<div class="reactbar">' + EMO.map(function (e) { return '<button data-emo="' + e + '">' + e + '</button>'; }).join('') + '</div>' +
      '<button class="row" id="mm-reply">رد</button>' +
      '<button class="row" id="mm-remind">ذكّرني بالرسالة</button>' +
      (m.type !== 'deleted' ? '<button class="row" id="mm-fwd">تحويل</button>' : '') +
      (mine && m.type === 'text' && !m.deleted ? '<button class="row" id="mm-edit">تعديل الرسالة</button>' : '') +
      (m.type !== 'deleted' ? '<button class="row" id="mm-pin">' + (m.pinned ? 'إلغاء التثبيت' : 'تثبيت في المحادثة') + '</button>' : '') +
      (m.type === 'text' ? '<button class="row" id="mm-copy">نسخ</button>' : '') +
      (m.file ? '<button class="row" id="mm-open">فتح الملف</button>' : '') +
      (mine ? '<button class="row row--danger" id="mm-del">حذف</button>' : '<button class="row row--danger" id="mm-report">إبلاغ</button>'));
    $$('#sheet-panel [data-emo]').forEach(function (b) {
      b.onclick = function () {
        api('/api/messages/' + m.id + '/react', { body: { emoji: b.getAttribute('data-emo') } })
          .then(function (r) { replaceMessage(r.message); closeSheet(); });
      };
    });
    $('#mm-reply').onclick = function () { S.reply = m; renderReplyBar(); closeSheet(); $('#composer-input').focus(); };
    if ($('#mm-edit')) $('#mm-edit').onclick = function () {
      openModal('<h3>تعديل الرسالة</h3><textarea class="ta" id="ed-body">' + esc(m.body) + '</textarea>' +
        '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="ed-save">حفظ</button><button class="btn btn--ghost" id="ed-cancel">إلغاء</button></div>');
      $('#ed-cancel').onclick = closeModal;
      $('#ed-save').onclick = function () {
        api('/api/messages/' + m.id + '/edit', { body: { body: $('#ed-body').value } })
          .then(function (r) { replaceMessage(r.message); closeModal(); closeSheet(); toast('اتعدلت'); })
          .catch(function (e) { toast(e.message); });
      };
    };
    if ($('#mm-pin')) $('#mm-pin').onclick = function () {
      api('/api/messages/' + m.id + '/pin', { body: { pinned: !m.pinned } })
        .then(function (r) { replaceMessage(r.message); closeSheet(); toast(r.message.pinned ? 'اتثبتت' : 'التثبيت اتلغى'); loadPins(); });
    };
    if ($('#mm-remind')) $('#mm-remind').onclick = function () {
      var opts = [[60, 'بعد ساعة'], [180, 'بعد ٣ ساعات'], [1440, 'بكرة'], [10080, 'بعد أسبوع']];
      openSheet('<h3>ذكّرني بالرسالة</h3>' + opts.map(function (o) {
        return '<button class="row" data-rem="' + o[0] + '">' + o[1] + '</button>';
      }).join(''));
      $$('#sheet-panel [data-rem]').forEach(function (b) {
        b.onclick = function () {
          api('/api/messages/' + m.id + '/remind', { body: { minutes: Number(b.getAttribute('data-rem')) } })
            .then(function (r) {
              closeSheet();
              toast('هفكّرك ' + new Date(r.remindAt).toLocaleString('ar-EG'));
            })
            .catch(function (e) { toast(e.message); });
        };
      });
    };
    if ($('#mm-copy')) $('#mm-copy').onclick = function () {
      navigator.clipboard.writeText(m.body).then(function () { toast('اتنقلت'); closeSheet(); });
    };
    if ($('#mm-open')) $('#mm-open').onclick = function () { window.open(mediaUrl(m.file.url), '_blank'); closeSheet(); };
    if ($('#mm-fwd')) $('#mm-fwd').onclick = function () {
      var others = (S.chats || []).filter(function (c) { return c.id !== S.chat.id; });
      if (!others.length) { toast('مفيش محادثة تانية تحوّل لها'); return; }
      openSheet('<h3>تحويل الرسالة لـ</h3>' + others.slice(0, 40).map(function (c) {
        return '<button class="row" data-fwd="' + c.id + '">' + esc(c.title || 'محادثة') + '</button>';
      }).join(''));
      $$('#sheet-panel [data-fwd]').forEach(function (b) {
        b.onclick = function () {
          api('/api/messages/' + m.id + '/forward', { body: { chatIds: [String(b.getAttribute('data-fwd'))] } })
            .then(function (r) { closeSheet(); toast('اتحوّلت لـ ' + r.forwarded + ' محادثة'); loadChats(); })
            .catch(function (e) { toast(e.message); });
        };
      });
    };
    if ($('#mm-del')) $('#mm-del').onclick = function () {
      api('/api/messages/' + m.id + '/delete', { body: {} }).then(function (r) {
        replaceMessage(r.message); closeSheet(); toast('اتحذفت');
      });
    };
    if ($('#mm-report')) $('#mm-report').onclick = function () {
      api('/api/reports', { body: { messageId: m.id, reason: 'بلاغ على رسالة' } }).then(function () {
        closeSheet(); toast('تم الإبلاغ');
      });
    };
  }

  function updateTicks(msg) {
    var el = document.querySelector('[data-msg="' + msg.id + '"] .bubble__meta');
    if (!el) return;
    var tick = el.querySelector('.tick');
    var html = ticksHTML(msg);
    if (tick) {
      var tmp = document.createElement('span');
      tmp.innerHTML = html;
      var next = tmp.firstChild;
      tick.replaceWith(next);
      if (next) { next.classList.add('tick--pop'); setTimeout(function () { next.classList.remove('tick--pop'); }, 400); }
    } else {
      el.insertAdjacentHTML('beforeend', html);
    }
  }

  function replaceMessage(msg) {
    var i = S.messages.findIndex(function (x) { return x.id === msg.id; });
    if (i > -1) { S.messages[i] = msg; renderMessages(); }
  }

  function loadPins() {
    if (!S.chat) return;
    api('/api/chats/' + S.chat.id + '/pins').then(function (r) {
      S.pins = r.pins;
      var bar = $('#pinbar');
      if (!bar) return;
      if (!r.pins.length) { bar.classList.add('hidden'); return; }
      bar.classList.remove('hidden');
      var p = r.pins[0];
      $('#pin-text').textContent = (p.type === 'text' ? p.body : 'مرفق') + ' — ' + p.sender.name;
      bar.onclick = function () { pinSheet(); };
    });
  }

  function pinSheet() {
    openSheet('<h3>الرسائل المثبتة</h3>' + ((S.pins || []).length ? S.pins.map(function (p) {
      return '<div class="member-row"><div style="flex:1"><div style="font-size:13.5px">' + esc(p.type === 'text' ? p.body : T('مرفق', 'Attachment')) + '</div>' +
        '<div style="font-size:11px;color:var(--muted)">' + esc(p.sender.name) + '</div></div>' +
        '<button class="btn btn--ghost btn--sm" data-unpin="' + p.id + '">إلغاء</button></div>';
    }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش رسائل مثبتة</p>'));
    $$('#sheet-panel [data-unpin]').forEach(function (b) {
      b.onclick = function () {
        api('/api/messages/' + b.getAttribute('data-unpin') + '/pin', { body: { pinned: false } })
          .then(function () { closeSheet(); loadPins(); });
      };
    });
  }

  var UI = {
    gear: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.4"/><path d="M12 3.2v2.2M12 18.6v2.2M20.8 12h-2.2M5.4 12H3.2M18.2 5.8l-1.6 1.6M7.4 16.6l-1.6 1.6M18.2 18.2l-1.6-1.6M7.4 7.4L5.8 5.8"/></svg>',
    star: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>',
    pin: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3.5h5l-.8 4.6 3.3 3.4H7l3.3-3.4z"/><path d="M12 11.5v9"/></svg>',
    search: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6l4 4"/></svg>',
    archive: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="4" rx="1.4"/><path d="M5.2 8.5v9.2c0 .9.7 1.6 1.6 1.6h10.4c.9 0 1.6-.7 1.6-1.6V8.5"/><path d="M9.8 12.5h4.4"/></svg>',
    unarchive: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-6.5"/><path d="M8.5 9.5L12 6l3.5 3.5"/><path d="M12 6v8.5"/></svg>',
    hourglass: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h10M7 20.5h10"/><path d="M8 3.5v3.2c0 1.6 1.4 2.8 4 5.3-2.6 2.5-4 3.7-4 5.3v3.2"/><path d="M16 3.5v3.2c0 1.6-1.4 2.8-4 5.3 2.6 2.5 4 3.7 4 5.3v3.2"/></svg>',
    download: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v11"/><path d="M7.8 10.5L12 14.7l4.2-4.2"/><path d="M4.5 18.5h15"/></svg>',
    megaphone: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10v4l9 4.5V5.5z"/><path d="M12.5 5.5L20 3v18l-7.5-2.5"/></svg>',
    chart: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="12" width="3.6" height="8" rx="1.2"/><rect x="10.2" y="6" width="3.6" height="14" rx="1.2"/><rect x="16.4" y="9.5" width="3.6" height="10.5" rx="1.2"/></svg>',
    clock: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><path d="M12 7.5V12l3.2 2"/></svg>',
    link: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 13.5a3.8 3.8 0 0 0 5.4 0l2.6-2.6a3.8 3.8 0 0 0-5.4-5.4L11.7 6.9"/><path d="M13.5 10.5a3.8 3.8 0 0 0-5.4 0l-2.6 2.6a3.8 3.8 0 0 0 5.4 5.4l1.3-1.3"/></svg>',
    users: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.6 19.5c0-3 2.4-5.2 5.4-5.2s5.4 2.2 5.4 5.2"/><path d="M16.4 5.8a3 3 0 0 1 0 5.6"/><path d="M17.6 14.6c1.7.6 2.8 2.3 2.8 4.3"/></svg>',
    plus: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    block: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.2"/><path d="M6.4 6.4l11.2 11.2"/></svg>',
    unblock: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><path d="M8.4 12.2l2.6 2.6 4.6-5.2"/></svg>',
    warn: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.2l8.2 14.6H3.8z"/><path d="M12 9.5v4.2"/><circle cx="12" cy="16.4" r=".9" fill="currentColor" stroke="none"/></svg>',
    door: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H10"/><path d="M14.5 8.5L18 12l-3.5 3.5"/><path d="M18 12H9.5"/></svg>',
    bellOff: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 9.3-5"/><path d="M18 12.5V14l1.5 2.5H8"/><path d="M10 18a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/></svg>',
    folder: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z"/></svg>',
    image: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.6"/><circle cx="9" cy="10" r="1.8"/><path d="M4.5 17l4.6-4.4 3.4 3 2.6-2.2 4.4 4"/></svg>',
    video: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="12.5" height="12" rx="2.6"/><path d="M15.5 11l5-3v8l-5-3z"/></svg>',
    mic: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9.2" y="3.5" width="5.6" height="10" rx="2.8"/><path d="M6.5 11.5a5.5 5.5 0 0 0 11 0"/><path d="M12 17v3.5"/></svg>',
    file: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3.5H7.5A1.5 1.5 0 0 0 6 5v14a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 19V7.5z"/><path d="M14 3.5V7.5H18"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5 10-11"/></svg>',
    game: '<svg class="ico ico--row" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="7" width="19" height="10" rx="4"/><path d="M7 10.5v3M5.5 12h3"/><circle cx="16" cy="11" r="1"/><circle cx="18.5" cy="13.5" r="1"/></svg>'
  };

  function convMenu() {
    if (!S.chat) return;
    var isGroup = S.chat.type === 'group';
    openSheet('<h3>' + esc(S.chat.title) + '</h3>' +
      '<button class="row" id="cm-games">' + UI.game + ' ' + esc(T('ألعاب', 'Games')) + '</button>' +
      '<button class="row" id="cm-settings">' + UI.gear + ' ' + esc(T('إعدادات المحادثة', 'Chat settings')) + '</button>' +
      '<button class="row" id="cm-fav">' + UI.star + ' ' + esc(S.chat.favorite ? T('إزالة من المفضلة', 'Remove from favorites') : T('ضيف للمفضلة', 'Add to favorites')) + '</button>' +
      '<button class="row" id="cm-pins">' + UI.pin + ' ' + esc(T('الرسائل المثبتة', 'Pinned messages')) + '</button>' +
      '<button class="row" id="cm-search">' + UI.search + ' ' + esc(T('بحث في المحادثة', 'Search in chat')) + '</button>' +
      '<div class="sheet__sub">' + esc(T('الإشعارات', 'Notifications')) + '</div>' +
        '<div class="seg" id="cm-notify">' +
          '<button data-n="all" class="' + (S.chat.notify === 'all' ? 'is-on' : '') + '">' + esc(T('الكل', 'All')) + '</button>' +
          '<button data-n="mentions" class="' + (S.chat.notify === 'mentions' ? 'is-on' : '') + '">' + esc(T('الإشارات', 'Mentions')) + '</button>' +
          '<button data-n="none" class="' + (S.chat.notify === 'none' ? 'is-on' : '') + '">' + esc(T('مكتوم', 'Muted')) + '</button>' +
        '</div>' +
      '<button class="row" id="cm-archive">' + (S.chat.archived ? UI.unarchive + ' ' + esc(T('إلغاء الأرشفة', 'Unarchive')) : UI.archive + ' ' + esc(T('أرشفة المحادثة', 'Archive chat'))) + '</button>' +
      '<button class="row" id="cm-disappear">' + UI.hourglass + ' ' + esc(S.chat.disappear
        ? T('رسائل تختفي: ' + Math.round(S.chat.disappear / 60) + ' دقيقة', 'Disappearing messages: ' + Math.round(S.chat.disappear / 60) + ' min')
        : T('رسائل تختفي: مقفولة', 'Disappearing messages: off')) + '</button>' +
      '<button class="row" id="cm-export">' + UI.download + ' ' + esc(T('تصدير المحادثة', 'Export chat')) + '</button>' +
      '<button class="row" id="cm-channels">' + UI.megaphone + ' ' + esc(T('القنوات العامة', 'Public channels')) + '</button>' +
      '<button class="row" id="cm-poll">' + UI.chart + ' ' + esc(T('استطلاع رأي', 'Create poll')) + '</button>' +
      '<button class="row" id="cm-schedule">' + UI.clock + ' ' + esc(T('جدولة رسالة', 'Schedule message')) + '</button>' +
      (isGroup
        ? '<button class="row" id="cm-invite">' + UI.link + ' ' + esc(T('لينك دعوة', 'Invite link')) + '</button>' +
          '<button class="row" id="cm-members">' + UI.users + ' ' + esc(T('الأعضاء والصلاحيات', 'Members & permissions')) + '</button>' +
          '<button class="row" id="cm-add">' + UI.plus + ' ' + esc(T('إضافة أعضاء', 'Add members')) + '</button>'
        : '<button class="row" id="cm-block">' + (S.chatBlocked ? UI.unblock + ' ' + esc(T('إلغاء الحظر', 'Unblock')) : UI.block + ' ' + esc(T('حظر المستخدم', 'Block user'))) + '</button>') +
      '<button class="row" id="cm-report">' + UI.warn + ' ' + esc(T('الإبلاغ عن مشكلة', 'Report a problem')) + '</button>' +
      '<div class="sep"></div>' +
      (isGroup ? '<button class="row row--danger" id="cm-leave">' + UI.door + ' ' + esc(T('مغادرة الجروب', 'Leave group')) + '</button>' : ''));
    $('#cm-games').onclick = function () { closeSheet(); gamesSheet(); };
    $('#cm-settings').onclick = function () { closeSheet(); chatSettingsSheet(); };
    $('#cm-fav').onclick = function () {
      api('/api/chats/' + S.chat.id + '/favorite', { body: { favorite: !S.chat.favorite } }).then(function (r) {
        S.chat = r.chat; updateChat(r.chat); closeSheet();
        toast(r.chat.favorite ? 'اتضافت للمفضلة' : 'اتشالت من المفضلة');
      });
    };
    $('#cm-pins').onclick = function () { closeSheet(); loadPins(); pinSheet(); };
    $('#cm-search').onclick = function () { closeSheet(); $('#conv-search-bar').classList.remove('hidden'); $('#conv-search-input').focus(); };
    $$('#cm-notify button').forEach(function (b) {
      b.onclick = function () {
        api('/api/chats/' + S.chat.id + '/notify', { body: { level: b.getAttribute('data-n') } }).then(function (r) {
          S.chat = r.chat; updateChat(r.chat); closeSheet(); toast('اتحفظ');
        });
      };
    });
    $('#cm-archive').onclick = function () {
      api('/api/chats/' + S.chat.id + '/archive', { body: { archived: !S.chat.archived } }).then(function (r) {
        S.chat = r.chat; updateChat(r.chat); closeSheet();
        toast(r.chat.archived ? 'اتأرشفت' : 'خرجت من الأرشيف');
        if (r.chat.archived) { $('#app').classList.remove('has-conv'); }
        loadChats();
      });
    };
    $('#cm-poll').onclick = function () { closeSheet(); pollSheet(); };
    $('#cm-export').onclick = function () { closeSheet(); exportChat(); };
    $('#cm-channels').onclick = function () { closeSheet(); channelsSheet(); };
    $('#cm-disappear').onclick = function () { disappearModal(); };
    $('#cm-schedule').onclick = function () { closeSheet(); scheduleSheet(); };
    $('#cm-report').onclick = function () { closeSheet(); reportSheet(); };
    if (isGroup) {
      $('#cm-invite').onclick = function () {
        api('/api/chats/' + S.chat.id + '/invite', { body: {} }).then(function (r) {
          var link = location.origin + '/?join=' + r.code;
          openModal('<h3>لينك الدعوة</h3><p style="font-size:13px;color:var(--muted)">أي حد يفتح اللينك ده وينضم للجروب.</p>' +
            '<input id="inv-link" readonly value="' + esc(link) + '" style="width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px;font-size:13px;background:var(--bg-2)">' +
            '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="inv-copy">نسخ</button><button class="btn btn--ghost" id="inv-close">إغلاق</button></div>');
          $('#inv-close').onclick = closeModal;
          $('#inv-copy').onclick = function () { navigator.clipboard.writeText(link).then(function () { toast('اتنقل'); }); };
        });
      };
      $('#cm-members').onclick = function () { closeSheet(); membersSheet(); };
      $('#cm-add').onclick = function () { closeSheet(); addMembersSheet(); };
      $('#cm-leave').onclick = function () {
        api('/api/chats/' + S.chat.id + '/leave', { body: {} }).then(function () {
          closeSheet(); S.chat = null; $('#conv').classList.add('hidden'); $('#empty').classList.remove('hidden');
          $('#app').classList.remove('has-conv'); loadChats();
        });
      };
    } else if (S.chat.other) {
      $('#cm-block').onclick = function () {
        api('/api/users/' + S.chat.other.id + '/block', { body: { blocked: !S.chatBlocked } }).then(function () {
          S.chatBlocked = !S.chatBlocked; closeSheet(); toast(S.chatBlocked ? 'المستخدم اتحظر' : 'الحظر اتلغى');
        });
      };
    }
  }

  function updateChat(chat) {
    var i = S.chats.findIndex(function (c) { return c.id === chat.id; });
    if (i > -1) S.chats[i] = chat; else S.chats.unshift(chat);
    renderChats();
  }

  function reportSheet() {
    openModal('<h3>الإبلاغ</h3><p style="font-size:13px;color:var(--muted)">اكتب المشكلة وهتوصل للإدارة.</p>' +
      '<textarea class="ta" id="rp-text" placeholder="تفاصيل المشكلة"></textarea>' +
      '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="rp-send">إرسال البلاغ</button><button class="btn btn--ghost" id="rp-cancel">إلغاء</button></div>');
    $('#rp-cancel').onclick = closeModal;
    $('#rp-send').onclick = function () {
      var last = S.messages[S.messages.length - 1];
      api('/api/reports', { body: { messageId: last ? last.id : null, reason: $('#rp-text').value } })
        .then(function () { closeModal(); toast('تم إرسال البلاغ'); })
        .catch(function (e) { toast(e.message); });
    };
  }

  /* ---------- لوحة الإدارة ---------- */
  var adminTab = 'stats';
  function openAdmin() {
    var el = $('#admin');
    if (!el) {
      el = document.createElement('div');
      el.id = 'admin';
      el.className = 'admin';
      document.body.appendChild(el);
    }
    el.innerHTML =
      '<div class="admin__head"><button class="icon-btn" id="ad-close" aria-label="زر">' + UI.close + '</button><h2>لوحة الإدارة</h2></div>' +
      '<div class="admin__body">' +
        '<div class="admin__tabs">' +
          '<button class="admin__tab" data-t="stats">إحصائيات</button>' +
          '<button class="admin__tab" data-t="settings">إعدادات التطبيق</button>' +
          '<button class="admin__tab" data-t="users">المستخدمين</button>' +
          '<button class="admin__tab" data-t="reports">البلاغات</button>' +
          '<button class="admin__tab" data-t="broadcast">إشعار جماعي</button>' +
          '<button class="admin__tab" data-t="mod">إشراف</button>' +
          '<button class="admin__tab" data-t="pages">الصفحات</button>' +
          '<button class="admin__tab" data-t="log">السجل</button>' +
        '</div><div id="ad-body"></div>' +
      '</div>';
    el.classList.remove('hidden');
    $('#ad-close').onclick = function () { if (navStack.length) history.back(); else el.remove(); };
    navPush('admin', function () { var a = document.getElementById('admin'); if (a) a.remove(); });
    $$('.admin__tab', el).forEach(function (b) {
      b.onclick = function () { adminTab = b.getAttribute('data-t'); renderAdmin(); };
    });
    renderAdmin();
  }

  function renderAdmin() {
    $$('.admin__tab').forEach(function (b) { b.classList.toggle('is-on', b.getAttribute('data-t') === adminTab); });
    var body = $('#ad-body');
    if (adminTab === 'stats') {
      api('/api/admin/stats').then(function (s) {
        var days = s.last7 || [];
        var max = Math.max.apply(null, days.map(function (d) { return d.c; }).concat([1]));
        body.innerHTML = '<div class="card"><h4>نظرة عامة</h4><div class="grid">' +
          stat(s.users, 'مستخدم') + stat(s.online, 'متصل الآن') + stat(s.activeToday, 'نشط النهاردة') +
          stat(s.newToday, 'جديد النهاردة') + stat(s.messages, 'رسالة') + stat(s.messagesToday, 'رسالة النهاردة') +
          stat(s.chats, 'محادثة') + stat(s.groups, 'جروب') + stat(s.reports, 'بلاغ مفتوح') +
          stat(sizeStr(s.files.s), 'حجم الملفات') + stat(s.banned, 'محظور') +
          '</div></div>' +
          '<div class="card"><h4>الرسايل آخر ٧ أيام</h4><div style="display:flex;align-items:flex-end;gap:8px;height:120px">' +
          days.map(function (d) {
            return '<div style="flex:1;text-align:center"><div style="height:' + Math.round((d.c / max) * 90) + 'px;background:linear-gradient(180deg,#8B5CF6,#6366F1 55%,#22D3EE);border-radius:8px 8px 3px 3px;min-height:4px"></div>' +
              '<div style="font-size:10px;color:var(--muted);margin-top:4px">' + esc(d.d.slice(5)) + '</div>' +
              '<div style="font-size:10px">' + d.c + '</div></div>';
          }).join('') + '</div></div>';
      }).catch(function (e) { body.innerHTML = '<div class="card">' + esc(e.message) + '</div>'; });
    } else if (adminTab === 'settings') {
      api('/api/admin/settings').then(function (r) {
        var c = r.settings;
        body.innerHTML = '<div class="card"><h4>اسم التطبيق والهوية</h4>' +
          '<label class="field"><span>اسم التطبيق</span><input id="st-name" type="text" value="' + esc(c.appName) + '"></label>' +
          '<label class="field" style="margin-top:8px"><span>الجملة تحت الاسم</span><input id="st-tag" type="text" value="' + esc(c.tagline) + '"></label>' +
          '<div class="field--row" style="margin-top:10px"><div style="flex:1"><span style="font-size:13px;color:var(--ink-2)">لون التطبيق</span></div>' +
          '<input id="st-brand" type="color" value="' + esc(c.brand) + '"></div>' +
          '<div class="field--row" style="margin-top:10px"><div class="brand-badge" id="st-icon-prev" style="' + (c.icon ? 'background-image:url(' + esc(c.icon) + ')' : '') + '">' + (c.icon ? '' : esc(initials(c.appName))) + '</div>' +
          '<input type="file" id="st-icon-file" accept="image/*" class="hidden"><button class="btn btn--ghost btn--sm" id="st-icon-btn">تغيير الأيقونة</button>' +
          '<button class="btn btn--ghost btn--sm" id="st-icon-clear">مسح</button></div>' +
          '<div class="switch"><span>التسجيل مفتوح</span><div class="sw' + (c.registrationOpen ? ' is-on' : '') + '" id="st-reg"></div></div>' +
          '<div class="switch"><span>شاشة الافتتاح (السبلاش)</span><div class="sw' + (c.splashEnabled ? ' is-on' : '') + '" id="st-splash"></div></div>' +
          '<label class="field" style="margin-top:8px"><span>رسالة الترحيب</span><input id="st-welcome" type="text" value="' + esc(c.welcome) + '"></label>' +
          '<button class="btn btn--brand btn--block" id="st-save" style="margin-top:14px">حفظ الإعدادات</button>' +
          '<p style="font-size:12px;color:var(--muted);margin:10px 0 0">كل ده بيتطبق فوراً على كل المستخدمين من غير كود.</p></div>';
        var iconVal = c.icon || '';
        $('#st-icon-btn').onclick = function () { $('#st-icon-file').click(); };
        $('#st-icon-file').onchange = function () {
          var f = this.files[0]; if (!f) return;
          var fd = new FormData(); fd.append('file', f);
          api('/api/upload', { body: fd }).then(function (r) {
            iconVal = r.url;
            $('#st-icon-prev').style.backgroundImage = 'url(' + r.url + ')';
            $('#st-icon-prev').textContent = '';
          });
        };
        $('#st-icon-clear').onclick = function () { iconVal = ''; $('#st-icon-prev').style.backgroundImage = ''; $('#st-icon-prev').textContent = esc(initials($('#st-name').value)); };
        $('#st-reg').onclick = function () { this.classList.toggle('is-on'); };
        $('#st-splash').onclick = function () { this.classList.toggle('is-on'); };
        $('#st-save').onclick = function () {
          api('/api/admin/settings', { body: {
            appName: $('#st-name').value, tagline: $('#st-tag').value, brand: $('#st-brand').value,
            icon: iconVal, registrationOpen: $('#st-reg').classList.contains('is-on'),
            splashEnabled: $('#st-splash').classList.contains('is-on'), welcome: $('#st-welcome').value
          } }).then(function (r) { applyConfig(r.settings); toast('اتحفظ واتطبق'); });
        };
      });
    } else if (adminTab === 'users') {
      body.innerHTML = '<div class="card"><div class="field--row"><input id="us-q" type="search" placeholder="دور باسم أو يوزر…" style="flex:1;border:1.5px solid var(--line);border-radius:13px;padding:10px 13px;font-size:14px;background:var(--bg-2)"><button class="btn btn--brand btn--sm" id="us-go">بحث</button></div>' +
        '<div id="us-list" style="margin-top:12px"></div></div>';
      function loadUsers() {
        api('/api/admin/users?q=' + encodeURIComponent($('#us-q').value.trim())).then(function (r) {
          $('#us-list').innerHTML = '<table class="tbl"><tr><th>الاسم</th><th>اليوزر</th><th>البريد</th><th>الحالة</th><th></th></tr>' +
            r.users.map(function (u) {
              return '<tr><td>' + esc(u.name) + (u.role === 'admin' ? ' <span class="pill pill--role">أدمن</span>' : '') + '</td>' +
                '<td style="color:var(--muted)">@' + esc(u.username) + '</td>' +
                '<td style="color:var(--muted);font-size:12.5px">' + esc(u.email || '—') + '</td>' +
                '<td>' + (u.banned ? '<span class="pill pill--off">محظور</span>' : '<span class="pill pill--on">نشط</span>') + '</td>' +
                '<td style="text-align:end;white-space:nowrap">' +
                  '<button class="btn btn--ghost btn--sm" data-open="' + u.id + '">ملف</button>' + (u.role === 'admin' ? '' :
                  '<button class="btn btn--sm ' + (u.banned ? 'btn--ghost' : 'btn--danger') + '" data-ban="' + u.id + '" data-v="' + (u.banned ? '0' : '1') + '">' + (u.banned ? 'فك الحظر' : 'حظر') + '</button>' +
                  ' <button class="btn btn--ghost btn--sm" data-moder="' + u.id + '">مشرف</button>' +
                  ' <button class="btn btn--ghost btn--sm" data-admin="' + u.id + '" data-v="1">أدمن</button>') + '</td></tr>';
            }).join('') + '</table>';
        });
      }
      function ufDate(t) { return t ? new Date(t).toLocaleString('ar-EG') : '—'; }
      function ufBytes(n) {
        n = Number(n) || 0;
        return n >= 1048576 ? (n / 1048576).toFixed(1) + ' ميجا' : n >= 1024 ? Math.round(n / 1024) + ' ك.ب' : n + ' بايت';
      }
      function openUserFile(id) {
        body.innerHTML = '<div class="card"><div class="field--row" style="align-items:center;gap:10px">' +
          '<button class="btn btn--ghost btn--sm" id="uf-back">رجوع</button><h4 style="margin:0;flex:1">ملف المستخدم</h4></div>' +
          '<div id="uf-body" style="margin-top:12px;color:var(--muted);font-size:13px">جاري التحميل…</div></div>';
        $('#uf-back').onclick = loadUsers;
        api('/api/admin/users/' + id).then(function (r) {
          var u = r.user, st = r.stats;
          var html = '<div class="uf-head">' + avatarHTML({ name: u.name, avatar: u.avatar }) +
            '<div style="flex:1;min-width:0"><div style="font-weight:700;font-size:16px">' + esc(u.name) + '</div>' +
            '<div style="color:var(--muted);font-size:12.5px">@' + esc(u.username) + (u.email ? ' • ' + esc(u.email) : ' • مفيش بريد') + '</div></div>' +
            (u.banned ? '<span class="pill pill--off">محظور</span>' : '<span class="pill pill--on">نشط</span>') +
            (u.role === 'admin' ? '<span class="pill pill--role">أدمن</span>' : u.role === 'moderator' ? '<span class="pill pill--role">مشرف</span>' : '') + '</div>' +
            '<div class="grid" style="margin-top:12px">' +
              '<div class="stat"><b>' + st.messages + '</b><span>رسالة</span></div>' +
              '<div class="stat"><b>' + st.files + '</b><span>مرفق</span></div>' +
              '<div class="stat"><b>' + ufBytes(st.fileBytes) + '</b><span>حجم المرفقات</span></div>' +
              '<div class="stat"><b>' + st.chats + '</b><span>محادثة</span></div>' +
              '<div class="stat"><b>' + st.sessions + '</b><span>جلسة مفتوحة</span></div>' +
              '<div class="stat"><b>' + st.devices + '</b><span>جهاز</span></div>' +
            '</div>' +
            '<div class="uf-rows">' +
              '<div><span>تاريخ التسجيل</span><b>' + ufDate(u.createdAt) + '</b></div>' +
              '<div><span>آخر دخول</span><b>' + ufDate(u.lastLogin) + '</b></div>' +
              '<div><span>آخر ظهور</span><b>' + ufDate(u.lastSeen) + '</b></div>' +
              '<div><span>البايو</span><b>' + esc(u.bio || '—') + '</b></div>' +
              (u.banned && u.banReason ? '<div><span>سبب الحظر</span><b>' + esc(u.banReason) + '</b></div>' : '') +
            '</div>' +
            '<div class="field--row" style="margin-top:12px;flex-wrap:wrap;gap:8px">' +
              '<button class="btn btn--sm ' + (u.banned ? 'btn--ghost' : 'btn--danger') + '" id="uf-ban">' + (u.banned ? 'فك الحظر' : 'حظر') + '</button>' +
              '<button class="btn btn--ghost btn--sm" id="uf-reset">إعادة تعيين الباسورد</button>' +
              (u.role === 'admin' ? '' : '<button class="btn btn--danger btn--sm" id="uf-del">حذف الحساب</button>') +
            '</div>' +
            '<div id="uf-note"></div>' +
            (r.devices.length ? '<h5 class="uf-h">الأجهزة</h5>' + r.devices.map(function (d) {
              return '<div class="member-row"><div style="flex:1;min-width:0"><div style="font-size:12.5px">' + esc(d.ip || '—') + '</div>' +
                '<div class="uf-ua">' + esc((d.ua || '').slice(0, 70)) + '</div></div>' +
                '<div style="font-size:11px;color:var(--muted)">' + ufDate(d.lastSeen) + '</div></div>';
            }).join('') : '') +
            '<h5 class="uf-h">آخر الرسائل</h5>' +
            (r.recent.length ? r.recent.map(function (m) {
              return '<div class="uf-msg"><div class="uf-msg__meta">' + esc(m.chatTitle) + ' • ' + ufDate(m.createdAt) + '</div>' +
                '<div>' + (m.deleted ? '<i>رسالة محذوفة</i>' : esc((m.body || '').slice(0, 140) || (m.file ? m.file.name : ''))) + '</div></div>';
            }).join('') : '<div class="uf-empty">مفيش رسائل</div>') +
            '<h5 class="uf-h">المرفقات</h5>' +
            (r.attachments.length ? r.attachments.map(function (f) {
              return '<div class="uf-msg"><div class="uf-msg__meta">' + esc(f.chat_title || '') + ' • ' + ufDate(f.created_at) + ' • ' + ufBytes(f.file_size) + '</div>' +
                '<a href="' + esc(mediaUrl(f.file_url)) + '" target="_blank" rel="noopener" class="uf-link">' + esc(f.file_name || 'ملف') + '</a></div>';
            }).join('') : '<div class="uf-empty">مفيش مرفقات</div>');
          $('#uf-body').innerHTML = html;
          $('#uf-body').style.color = '';
          $('#uf-ban').onclick = function () {
            api('/api/admin/users/' + u.id + '/ban', { body: { banned: !u.banned } })
              .then(function () { toast('تم'); openUserFile(u.id); });
          };
          $('#uf-reset').onclick = function () {
            if (!confirm('هيتقفل حسابه ويبقى باسورد مؤقت. تكمل؟')) return;
            api('/api/admin/users/' + u.id + '/reset-password', { body: {} }).then(function (x) {
              $('#uf-note').innerHTML = '<div class="uf-pw"><div class="uf-pw__hint">باسورد مؤقت — قوله للمستخدم مرة واحدة</div>' +
                '<div class="uf-pw__row"><code id="uf-pw-val">' + esc(x.password) + '</code><button class="btn btn--brand btn--sm" id="uf-copy">نسخ</button></div></div>';
              $('#uf-copy').onclick = function () {
                if (navigator.clipboard) navigator.clipboard.writeText(x.password).then(function () { toast('اتنسخ'); });
              };
            });
          };
          if ($('#uf-del')) $('#uf-del').onclick = function () {
            if (!confirm('حذف ' + u.name + ' نهائي مع رسائله ومرفقاته؟')) return;
            if (!confirm('تأكيد أخير: مفيش رجوع بعد كده.')) return;
            api('/api/admin/users/' + u.id + '/delete', { body: {} })
              .then(function () { toast('اتحذف'); loadUsers(); })
              .catch(function (e) { toast(e.message); });
          };
        }).catch(function (e) { $('#uf-body').textContent = e.message; });
      }
      $('#us-go').onclick = loadUsers;
      $('#us-q').onkeydown = function (e) { if (e.key === 'Enter') loadUsers(); };
      loadUsers();
      $('#us-list').onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-open')) { openUserFile(b.getAttribute('data-open')); return; }
        if (b.hasAttribute('data-ban')) {
          api('/api/admin/users/' + b.getAttribute('data-ban') + '/ban', { body: { banned: b.getAttribute('data-v') === '1' } })
            .then(function () { loadUsers(); toast('تم'); });
        } else if (b.hasAttribute('data-moder')) {
          api('/api/admin/users/' + b.getAttribute('data-moder') + '/role', { body: { role: 'moderator', perms: ['reports', 'delete'] } })
            .then(function () { loadUsers(); toast('بقى مشرف'); });
        } else if (b.hasAttribute('data-admin')) {
          api('/api/admin/users/' + b.getAttribute('data-admin') + '/make-admin', { body: { admin: true } })
            .then(function () { loadUsers(); toast('بقى أدمن'); });
        }
      };
    } else if (adminTab === 'reports') {
      api('/api/admin/reports').then(function (r) {
        body.innerHTML = '<div class="card"><h4>البلاغات</h4>' + (r.reports.length ? r.reports.map(function (x) {
          return '<div style="padding:10px 0;border-bottom:1px solid var(--line)">' +
            '<div style="font-size:13px"><b>' + esc(x.reporter || 'مستخدم') + '</b> • ' + new Date(x.createdAt).toLocaleString('ar-EG') +
            ' <span class="pill ' + (x.status === 'open' ? 'pill--off' : 'pill--on') + '">' + (x.status === 'open' ? 'مفتوح' : 'اتحل') + '</span></div>' +
            '<div style="font-size:13.5px;margin:4px 0">' + esc(x.reason) + '</div>' +
            (x.message ? '<div style="font-size:12.5px;color:var(--muted)">الرسالة: ' + esc(x.message.body || x.message.type) + ' — من ' + esc(x.sender || '') + '</div>' : '') +
            (x.status === 'open' ? '<div class="field--row" style="margin-top:6px"><button class="btn btn--ghost btn--sm" data-dec="' + x.id + ':dismiss">تجاهل</button>' +
              (x.message ? '<button class="btn btn--danger btn--sm" data-dec="' + x.id + ':delete_message">حذف الرسالة</button>' : '') +
              (x.sender ? '<button class="btn btn--danger btn--sm" data-dec="' + x.id + ':ban_user">حظر المرسل</button>' : '') + '</div>' : '') +
            '</div>';
        }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش بلاغات</p>') + '</div>';
        body.onclick = function (e) {
          var b = e.target.closest('[data-dec]'); if (!b) return;
          var p = b.getAttribute('data-dec').split(':');
          api('/api/admin/reports/' + p[0] + '/decision', { body: { action: p[1] } }).then(function () { renderAdmin(); toast('اتحفظ القرار'); });
        };
      });
    } else if (adminTab === 'mod') {
      api('/api/admin/settings').then(function (r) {
        var c = r.settings;
        body.innerHTML = '<div class="card"><h4>وضع الصيانة</h4>' +
          '<div class="switch"><span>إيقاف التطبيق مؤقتاً (الأدمن بس اللي يقدر يدخل)</span><div class="sw' + (c.maintenance ? ' is-on' : '') + '" id="md-maint"></div></div></div>' +
          '<div class="card"><h4>حدود الإرسال</h4>' +
          '<label class="field"><span>أقصى عدد رسائل في الدقيقة للمستخدم (٠ = بدون حد)</span><input id="md-rate" type="number" min="0" max="120" value="' + (c.rateLimit || 0) + '"></label></div>' +
          '<div class="card"><h4>كلمات ممنوعة</h4>' +
          '<label class="field"><span>اكتب الكلمات مفصولة بفاصلة</span><textarea class="ta" id="md-words" placeholder="كلمة، كلمة تانية">' + esc(c.bannedWords || '') + '</textarea></label>' +
          '<button class="btn btn--brand btn--block" id="md-save" style="margin-top:10px">حفظ</button></div>' +
          '<div class="card"><h4>نسخة احتياطية</h4><p style="font-size:12.5px;color:var(--muted)">تنزيل نسخة كاملة من قاعدة البيانات دلوقتي.</p>' +
          '<button class="btn btn--ghost" id="md-backup">تنزيل نسخة</button></div>';
        $('#md-save').onclick = function () {
          api('/api/admin/settings', { body: {
            maintenance: $('#md-maint').classList.contains('is-on'),
            rateLimit: Number($('#md-rate').value) || 0,
            bannedWords: $('#md-words').value
          } }).then(function (r) { applyConfig(r.settings); toast('اتحفظ'); });
        };
        $('#md-maint').onclick = function () { this.classList.toggle('is-on'); };
        $('#md-backup').onclick = function () {
          fetch('/api/admin/backup', { headers: { Authorization: 'Bearer ' + S.token } })
            .then(function (r) { return r.blob(); })
            .then(function (b) {
              var a = document.createElement('a');
              a.href = URL.createObjectURL(b);
              a.download = 'chat-backup.db';
              a.click();
              toast('النسخة اتنزلت');
            });
        };
      });
    } else if (adminTab === 'pages') {
      api('/api/admin/settings').then(function (r) {
        var c = r.settings;
        body.innerHTML = '<div class="card"><h4>الشروط والأحكام</h4>' +
          '<textarea class="ta" id="pg-terms" style="min-height:140px">' + esc(c.terms || '') + '</textarea></div>' +
          '<div class="card"><h4>سياسة الخصوصية</h4>' +
          '<textarea class="ta" id="pg-privacy" style="min-height:140px">' + esc(c.privacy || '') + '</textarea></div>' +
          '<button class="btn btn--brand btn--block" id="pg-save">حفظ</button>';
        $('#pg-save').onclick = function () {
          api('/api/admin/settings', { body: { terms: $('#pg-terms').value, privacy: $('#pg-privacy').value } })
            .then(function () { toast('اتحفظ'); });
        };
      });
    } else if (adminTab === 'log') {
      api('/api/admin/log').then(function (r) {
        body.innerHTML = '<div class="card"><h4>سجل حركات الأدمن</h4>' + (r.log.length ? '<table class="tbl"><tr><th>الأدمن</th><th>الحركة</th><th>الهدف</th><th>الوقت</th></tr>' +
          r.log.map(function (l) {
            return '<tr><td>' + esc(l.admin_name || l.admin_id) + '</td><td>' + esc(l.action) + '</td><td>' + esc(l.target) + '</td><td style="font-size:11px;color:var(--muted)">' + new Date(l.created_at).toLocaleString('ar-EG') + '</td></tr>';
          }).join('') + '</table>' : '<p style="color:var(--muted);font-size:13px">مفيش حركات لسه</p>') + '</div>';
      });
    } else if (adminTab === 'broadcast') {
      body.innerHTML = '<div class="card"><h4>إشعار جماعي لكل المستخدمين</h4>' +
        '<label class="field"><span>العنوان</span><input id="bc-title" type="text" value="' + esc(S.config.appName) + '"></label>' +
        '<label class="field" style="margin-top:8px"><span>النص</span><textarea class="ta" id="bc-body" placeholder="اكتب الإشعار…"></textarea></label>' +
        '<button class="btn btn--brand btn--block" id="bc-send" style="margin-top:12px">إرسال للكل</button>' +
        '<p style="font-size:12px;color:var(--muted);margin:10px 0 0">بيوصل كإشعار جوه التطبيق وpush للموبايل.</p></div>';
      $('#bc-send').onclick = function () {
        api('/api/admin/broadcast', { body: { title: $('#bc-title').value, body: $('#bc-body').value } })
          .then(function (r) { toast('اتبعت لـ ' + r.count + ' مستخدم'); $('#bc-body').value = ''; })
          .catch(function (e) { toast(e.message); });
      };
    }
  }
  function stat(v, label) { return '<div class="stat"><b>' + v + '</b><span>' + label + '</span></div>'; }

  /* ---------- الإشعارات ---------- */
  function enableNotifications() {
    if (!('Notification' in window)) return toast('المتصفح مش بيدعم الإشعارات');
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') return toast('الإشعارات مرفوضة من المتصفح');
      subscribePush();
      toast('الإشعارات اتشغلت');
    });
  }

  /* ---------- PWA: تحديث النسخة + حالة الشبكة + الكاش ---------- */
  var swReg = null;
  function initPwa() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').then(function (reg) {
      swReg = reg;
      if (reg.waiting) showUpdateBar(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(nw);
        });
      });
      setInterval(function () { reg.update().catch(function () {}); }, 30 * 60 * 1000);
    }).catch(function () {});
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
    // A push that arrives while the tab is open refreshes the list in place;
    // a tap on a notification opens the conversation it names.
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var d = (ev && ev.data) || {};
      if (d.pushReceived) {
        loadChats().catch(function () { });
        if (S.chat && d.pushReceived.chatId && S.chat.id === d.pushReceived.chatId) {
          openChat(S.chat.id, true).catch(function () { });
        }
      }
      if (d.openChat) openChat(d.openChat).catch(function () { });
    });
    updateNetState();
    window.addEventListener('online', function () { updateNetState(); toast('رجعت الشبكة'); loadChats().catch(function () {}); });
    window.addEventListener('offline', function () { updateNetState(); });
  }

  function showUpdateBar(worker) {
    if ($('#update-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'update-bar';
    bar.className = 'appbar appbar--update';
    bar.innerHTML = '<span>فيه نسخة جديدة من التطبيق</span><button class="btn btn--brand btn--sm" id="update-go">تحديث</button>';
    document.body.appendChild(bar);
    $('#update-go').onclick = function () {
      this.textContent = 'بيتحدث…';
      if (worker) worker.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(function () { location.reload(); }, 1200);
    };
    applyLang();
  }

  function updateNetState() {
    var off = !navigator.onLine;
    var bar = $('#net-bar');
    if (off && !bar) {
      bar = document.createElement('div');
      bar.id = 'net-bar';
      bar.className = 'appbar appbar--offline';
      bar.innerHTML = '<span>مفيش اتصال بالنت — بنحاول نعيد الاتصال…</span>';
      document.body.appendChild(bar);
      applyLang();
    } else if (!off && bar) {
      bar.remove();
    }
    var input = $('#composer-input');
    if (input) {
      input.disabled = off;
      if (off) input.setAttribute('placeholder', 'مفيش اتصال…');
    }
    var send = $('#btn-send');
    if (send) send.disabled = off;
  }

  function cacheSize() {
    if (!('caches' in window)) return Promise.resolve(-1);
    return caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return caches.open(k).then(function (c) { return c.keys().then(function (reqs) {
          return Promise.all(reqs.map(function (r) {
            return c.match(r).then(function (res) { return res ? res.clone().blob().then(function (b) { return b.size; }).catch(function () { return 0; }) : 0; });
          }));
        }); });
      })).then(function (all) { return all.reduce(function (a, arr) { return a + arr.reduce(function (x, y) { return x + y; }, 0); }, 0); });
    }).catch(function () { return -1; });
  }
  function humanSize(n) {
    if (n < 0) return '—';
    if (n < 1024) return n + ' بايت';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' كيلو';
    return (n / 1024 / 1024).toFixed(1) + ' ميجا';
  }
  function clearAppCache() {
    if (!('caches' in window)) return Promise.resolve();
    return caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); });
  }


  /* ---------- مشاركة من النظام / اختصارات / ملفات ---------- */
  var launchHandled = false;
  function handleLaunchData() {
    if (launchHandled) return;
    launchHandled = true;
    var q = new URLSearchParams(location.search);
    var sharedText = [q.get('text'), q.get('title'), q.get('url')].filter(Boolean).join(' ').trim();
    if (sharedText) {
      S.draft = sharedText;
      var input = $('#composer-input');
      if (input) input.value = sharedText;
      if (!S.chat) newChatSheet();
      else toast('النص جاهز في خانة الرسالة');
    }
    if (q.get('new') === '1' && S.token) newChatSheet();
    if (q.get('settings') === '1' && S.token) profileSheet();
    if (q.get('filter') === 'groups') { S.filter = 'groups'; renderChats(); }
    if ('launchQueue' in window && 'files' in LaunchParams.prototype) {
      window.launchQueue.setConsumer(function (params) {
        if (!params || !params.files || !params.files.length) return;
        S.pendingFiles = params.files.slice();
        flushPendingFiles();
      });
    }
  }

  function flushPendingFiles() {
    if (!S.pendingFiles || !S.pendingFiles.length) return;
    if (!S.chat) { toast('اختار محادثة عشان نبعت الملف'); return; }
    var files = S.pendingFiles.slice();
    S.pendingFiles = [];
    files.forEach(function (f) { uploadAndSend(f); });
  }

  /* The browser subscription: the server keeps it in web_push_subs and the
     notification dispatcher sends to it. An existing subscription is reused
     and re-registered, so a subscription made in an earlier visit still ends
     up on the server after a deploy. */
  function subscribePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve(null);
    return navigator.serviceWorker.register('/sw.js').then(function (reg) {
      return reg.pushManager.getSubscription().then(function (existing) {
        if (existing) return existing;
        return api('/api/push/key').then(function (r) {
          if (!r.key) throw new Error('no vapid key');
          var key = r.key.replace(/-/g, '+').replace(/_/g, '/');
          var raw = atob(key + '==='.slice((key.length + 3) % 4));
          var arr = new Uint8Array(raw.length);
          for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: arr });
        });
      }).then(function (sub) {
        if (!sub) return null;
        return api('/api/push/subscribe', { body: sub.toJSON() }).then(function () { return sub; });
      });
    }).catch(function (e) {
      console.warn('push subscribe failed', e);
      return null;
    });
  }

  /* What the settings row says: the truth for this browser, not a guess.
     permission granted + a live subscription = on; granted with no
     subscription = the browser allows it but nothing is registered, so the row
     offers to finish it; denied = the person has to change it in the browser. */
  function paintNotifState() {
    var el = $('#pf-notif-state');
    var test = $('#pf-notif-test');
    if (!el) return;
    if (!('Notification' in window) || !('PushManager' in window)) {
      el.textContent = 'المتصفح مش بيدعمها';
      if (test) test.classList.add('hidden');
      return;
    }
    if (Notification.permission === 'denied') {
      el.textContent = 'مقفولة من المتصفح';
      if (test) test.classList.add('hidden');
      return;
    }
    if (Notification.permission !== 'granted') {
      el.textContent = 'مش مفعّلة — اضغط للتفعيل';
      if (test) test.classList.add('hidden');
      return;
    }
    el.textContent = 'بنتأكد…';
    navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription();
    }).then(function (sub) {
      el.textContent = sub ? 'مفعّلة على المتصفح ده' : 'مسموحة بس مش مسجّلة — اضغط';
      if (test) test.classList.toggle('hidden', !sub);
    }).catch(function () {
      el.textContent = 'مسموحة بس مش مسجّلة — اضغط';
    });
  }

  /* ---------- التسجيل الصوتي ---------- */
  var rec = { mr: null, chunks: [], t0: 0, timer: null, stream: null };
  function startRecording() {
    if (!navigator.mediaDevices || !window.MediaRecorder) return toast('التسجيل مش مدعوم في المتصفح ده');
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      rec.stream = stream;
      rec.chunks = [];
      var mr = new MediaRecorder(stream);
      rec.mr = mr;
      mr.ondataavailable = function (e) { if (e.data.size) rec.chunks.push(e.data); };
      mr.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        var blob = new Blob(rec.chunks, { type: 'audio/webm' });
        $('#rec-bar').classList.add('hidden');
        clearInterval(rec.timer);
        if (rec.cancelled || !blob.size) return;
        var file = new File([blob], 'voice-' + Date.now() + '.webm', { type: 'audio/webm' });
        uploadAndSend(file, 'audio');
      };
      mr.start();
      rec.t0 = Date.now();
      rec.cancelled = false;
      $('#rec-bar').classList.remove('hidden');
      rec.timer = setInterval(function () {
        var s = Math.floor((Date.now() - rec.t0) / 1000);
        $('#rec-time').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      }, 250);
    }).catch(function () { toast('محتاج إذن المايك'); });
  }
  function stopRecording(cancel) {
    if (!rec.mr) return;
    rec.cancelled = !!cancel;
    try { rec.mr.stop(); } catch (e) { }
    rec.mr = null;
  }

  /* ---------- الأحداث ---------- */
  function wire() {
    $$('.auth__tab').forEach(function (b) { b.onclick = function () { setAuthTab(b.getAttribute('data-tab')); }; });
    $('#auth-form').onsubmit = submitAuth;

    $('#chat-list').onclick = function (e) {
      var row = e.target.closest('.chat-row'); if (!row) return;
      openChat(row.getAttribute('data-chat'));
    };
    $('#side-search').oninput = function () { S.sideQuery = this.value; renderChats(); };
    if ($('#filters')) $('#filters').onclick = function (e) {
      var b = e.target.closest('[data-filter]'); if (!b) return;
      S.filter = b.getAttribute('data-filter');
      $$('#filters button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
      renderChats();
    };
    $$('.bottom-nav button').forEach(function (b) {
      b.onclick = function () {
        var nav = b.getAttribute('data-nav');
        $$('.bottom-nav button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        if (nav === 'create') { newChatSheet(); }
        else if (nav === 'settings') { profileSheet(); }
        else if (nav === 'groups') {
          S.filter = 'groups';
          $$('#filters button').forEach(function (x) { x.classList.toggle('is-on', x.getAttribute('data-filter') === 'groups'); });
          renderChats();
        } else {
          S.filter = 'all';
          $$('#filters button').forEach(function (x) { x.classList.toggle('is-on', x.getAttribute('data-filter') === 'all'); });
          renderChats();
        }
      };
    });
    if ($('#btn-bell')) $('#btn-bell').onclick = notificationsSheet;
    if ($('#folders')) $('#folders').onclick = function (e) {
      var b = e.target.closest('[data-folder]'); if (!b) return;
      var v = b.getAttribute('data-folder');
      if (v === 'all') { S.activeFolder = null; S.showArchived = false; }
      else if (v === 'archived') { S.activeFolder = null; S.showArchived = true; }
      else if (v === 'new') { foldersSheet(); return; }
      else { S.activeFolder = String(v); S.showArchived = false; }
      renderChats();
    };
    $('#btn-new').onclick = newChatSheet;
    $('#fab-new').onclick = newChatSheet;
    $('#empty-new').onclick = newChatSheet;
    $('#btn-menu').onclick = profileSheet;
    $('#btn-back').onclick = function () {
      if (navStack.length) history.back();
      else $('#app').classList.remove('has-conv');
    };
    $('#btn-conv-menu').onclick = convMenu;
    $('#lock-go').onclick = unlockApp;
    $('#lock-bio').onclick = bioUnlock;
    $('#lock-pin').onkeydown = function (e) { if (e.key === 'Enter') unlockApp(); };
    $('#btn-conv-search').onclick = function () {
      var bar = $('#conv-search-bar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) $('#conv-search-input').focus();
      else { S.convQuery = ''; openChat(S.chat.id); }
    };
    $('#conv-search-close').onclick = function () {
      $('#conv-search-bar').classList.add('hidden');
      S.convQuery = '';
      openChat(S.chat.id);
    };
    $('#conv-search-input').oninput = function () {
      var q = this.value.trim();
      if (!q) return openChat(S.chat.id);
      clearTimeout(this.__t);
      var self = this;
      this.__t = setTimeout(function () {
        api('/api/chats/' + S.chat.id + '/messages?q=' + encodeURIComponent(q)).then(function (r) {
          S.messages = r.messages;
          renderMessages();
        });
      }, 250);
    };

    var input = $('#composer-input');
    input.addEventListener('input', function () {
      this.style.height = 'auto';
      this.style.height = Math.min(this.scrollHeight, 120) + 'px';
      sendTyping();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 720) { e.preventDefault(); $('#composer').requestSubmit(); }
    });
    $('#composer').onsubmit = function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.style.height = 'auto';
      sendMessage({ type: 'text', body: text });
    };

    $('#btn-attach').onclick = function () { $('#attach-menu').classList.toggle('hidden'); };
    $('#attach-menu').onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var kind = b.getAttribute('data-pick');
      $('#attach-menu').classList.add('hidden');
      var map = { image: '#image-input', video: '#video-input', audio: '#audio-input', file: '#file-input' };
      if (kind === 'camera') {
        if (window.__nativePickPhoto) window.__nativePickPhoto('camera').then(function (f) { if (f) uploadAndSend(f, 'image'); });
        return;
      }
      $(map[kind]).click();
    };
    $('#image-input').onchange = function () { uploadAndSend(this.files[0], 'image'); this.value = ''; };
    $('#video-input').onchange = function () { uploadAndSend(this.files[0], 'video'); this.value = ''; };
    $('#audio-input').onchange = function () { uploadAndSend(this.files[0], 'audio'); this.value = ''; };
    $('#file-input').onchange = function () { uploadAndSend(this.files[0], 'file'); this.value = ''; };

    $('#btn-mic').onclick = function () { startRecording(); };
    $('#rec-stop').onclick = function () { stopRecording(false); };
    $('#rec-cancel').onclick = function () { stopRecording(true); };

    $('#messages').onclick = function (e) {
      var rq = e.target.closest('[data-reply]');
      if (rq) { e.stopPropagation(); jumpToMessage(String(rq.getAttribute('data-reply'))); return; }
      var react = e.target.closest('[data-react]');
      if (react) {
        var parts = react.getAttribute('data-react').split(':');
        api('/api/messages/' + parts[0] + '/react', { body: { emoji: parts[1] } }).then(function (r) { replaceMessage(r.message); });
        return;
      }
      var accept = e.target.closest('[data-accept]');
      if (accept) {
        e.stopPropagation();
        var aid = String(accept.getAttribute('data-accept'));
        accept.disabled = true;
        api('/api/games/' + aid + '/accept', { body: {} }).then(function (r) {
          S.games[aid] = r.game;
          renderMessages();
          openGame(aid);
        }).catch(function (err) { accept.disabled = false; toast(err.message); });
        return;
      }
      var decline = e.target.closest('[data-decline]');
      if (decline) {
        e.stopPropagation();
        var did = String(decline.getAttribute('data-decline'));
        api('/api/games/' + did + '/decline', { body: {} }).then(function (r) {
          S.games[did] = r.game;
          renderMessages();
        }).catch(function (err) { toast(err.message); });
        return;
      }
      var gcard = e.target.closest('[data-game]');
      if (gcard) {
        var gidTap = String(gcard.getAttribute('data-game'));
        var gs = gameState(gidTap);
        if (gs && gs.state && gs.state.status === 'waiting') { toast(T('الدعوة مستنية رد', 'Waiting for an answer')); return; }
        openGame(gidTap);
        return;
      }
      var vote = e.target.closest('[data-vote]');
      if (vote) {
        var vp = vote.getAttribute('data-vote').split(':');
        api('/api/polls/' + vp[0] + '/vote', { body: { opt: Number(vp[1]) } }).then(function (r) { replaceMessage(r.message); });
        return;
      }
      var menu = e.target.closest('[data-menu]');
      if (menu) return messageMenu(String(menu.getAttribute('data-menu')));
      var img = e.target.closest('img[data-full]');
      if (img) return openModal('<img src="' + esc(img.getAttribute('data-full')) + '" style="width:100%;border-radius:14px">');
      var bubble = e.target.closest('.msg');
      if (bubble && e.detail === 1 && window.innerWidth < 720) {
        // ضغطة على الرسالة بتفتح الخيارات على الموبايل
      }
    };
    $('#messages').addEventListener('scroll', function () {
      if (this.scrollTop < 140) loadOlderMessages();
    });
    $('#messages').addEventListener('contextmenu', function (e) {
      var bubble = e.target.closest('[data-msg]');
      if (!bubble) return;
      e.preventDefault();
      messageMenu(String(bubble.getAttribute('data-msg')));
    });
    $('#reply-cancel').onclick = function () { S.reply = null; renderReplyBar(); };

    $('#sheet').onclick = function (e) { if (e.target.id === 'sheet') closeSheet(); };
    $('#modal').onclick = function (e) { if (e.target.id === 'modal') closeModal(); };

    $('#btn-search').onclick = globalSearch;
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeSheet(); closeModal(); $('#attach-menu').classList.add('hidden'); }
    });
  }

  function sendTyping() {
    if (!S.ws || !S.chat) return;
    var t = Date.now();
    if (t - S.typingSentAt < 2200) return;
    S.typingSentAt = t;
    try { S.ws.send(JSON.stringify({ type: 'typing', chatId: S.chat.id, typing: true })); } catch (e) { }
    clearTimeout(S.typingStop);
    S.typingStop = setTimeout(function () {
      try { S.ws.send(JSON.stringify({ type: 'typing', chatId: S.chat.id, typing: false })); } catch (e) { }
    }, 2600);
  }

  function globalSearch() {
    openModal('<h3>بحث</h3><div class="field--row" style="margin-bottom:8px"><button class="btn btn--ghost btn--sm" id="gs-adv" style="margin-inline-start:auto">بحث متقدم</button></div><input id="gs-q" type="search" placeholder="دور على رسالة أو شخص…" style="width:100%;border:1.5px solid var(--line);border-radius:13px;padding:11px 14px;font-size:14.5px;background:var(--bg-2);outline:none">' +
      '<div id="gs-res" style="margin-top:12px"></div>');
    $('#gs-adv').onclick = function () { closeModal(); advancedSearch(); };
    var q = $('#gs-q');
    q.focus();
    q.oninput = function () {
      var v = this.value.trim();
      if (v.length < 2) { $('#gs-res').innerHTML = ''; return; }
      clearTimeout(this.__t);
      this.__t = setTimeout(function () {
        api('/api/search?q=' + encodeURIComponent(v)).then(function (r) {
          var html = '';
          if (r.users.length) {
            html += '<div style="font-size:12px;color:var(--muted);margin:6px 0">أشخاص</div>';
            html += r.users.map(function (u) {
              return '<div class="pick" data-go-user="' + u.id + '">' + avatarHTML(u, 'avatar avatar--sm') +
                '<div><div class="pick__name">' + esc(u.name) + '</div><div class="pick__user">@' + esc(u.username) + '</div></div></div>';
            }).join('');
          }
          if (r.messages.length) {
            html += '<div style="font-size:12px;color:var(--muted);margin:10px 0 6px">رسايل</div>';
            html += r.messages.map(function (m) {
              return '<div class="pick" data-go-chat="' + m.chatId + '"><div style="flex:1"><div class="pick__name">' + esc(m.body.slice(0, 70)) + '</div>' +
                '<div class="pick__user">' + esc(m.sender.name) + ' • ' + relTime(m.createdAt) + '</div></div></div>';
            }).join('');
          }
          $('#gs-res').innerHTML = html || '<div style="color:var(--muted);font-size:13px;text-align:center;padding:16px">مفيش نتايج</div>';
        });
      }, 280);
    };
    $('#gs-res').onclick = function (e) {
      var u = e.target.closest('[data-go-user]');
      var c = e.target.closest('[data-go-chat]');
      if (u) {
        api('/api/chats', { body: { type: 'direct', memberIds: [String(u.getAttribute('data-go-user'))] } }).then(function (r) {
          closeModal(); loadChats().then(function () { openChat(r.chat.id); });
        });
      } else if (c) {
        closeModal(); openChat(c.getAttribute('data-go-chat'));
      }
    };
  }

  /* ---------- استطلاع ---------- */
  function pollSheet() {
    openModal('<h3>استطلاع رأي</h3><label class="field"><span>السؤال</span><input id="po-q" type="text" placeholder="تختار إيه؟"></label>' +
      '<div id="po-opts" style="margin-top:10px">' +
        '<input class="po-opt" type="text" placeholder="اختيار ١" style="width:100%;border:1.5px solid var(--line);border-radius:12px;padding:9px 12px;margin-bottom:6px;background:var(--bg-2)">' +
        '<input class="po-opt" type="text" placeholder="اختيار ٢" style="width:100%;border:1.5px solid var(--line);border-radius:12px;padding:9px 12px;margin-bottom:6px;background:var(--bg-2)">' +
      '</div>' +
      '<button class="btn btn--ghost btn--sm" id="po-add">+ اختيار</button>' +
      '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="po-send">إرسال</button><button class="btn btn--ghost" id="po-cancel">إلغاء</button></div>');
    $('#po-cancel').onclick = closeModal;
    $('#po-add').onclick = function () {
      var inp = document.createElement('input');
      inp.className = 'po-opt'; inp.type = 'text';
      inp.placeholder = 'اختيار';
      inp.style.cssText = 'width:100%;border:1.5px solid var(--line);border-radius:12px;padding:9px 12px;margin-bottom:6px;background:var(--bg-2)';
      $('#po-opts').appendChild(inp);
    };
    $('#po-send').onclick = function () {
      var opts = $$('.po-opt').map(function (i) { return i.value.trim(); }).filter(Boolean);
      api('/api/chats/' + S.chat.id + '/poll', { body: { question: $('#po-q').value, options: opts } })
        .then(function (r) { closeModal(); appendMessage(r.message); toast('الاستطلاع اتبعت'); })
        .catch(function (e) { toast(e.message); });
    };
  }

  /* ---------- جدولة ---------- */
  function scheduleSheet() {
    var now = new Date(Date.now() + 3600000);
    var val = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    openModal('<h3>جدولة رسالة</h3><textarea class="ta" id="sc-body" placeholder="نص الرسالة"></textarea>' +
      '<label class="field" style="margin-top:10px"><span>وقت الإرسال</span><input id="sc-time" type="datetime-local" value="' + val + '"></label>' +
      '<div class="field--row" style="margin-top:12px"><button class="btn btn--brand" id="sc-send">جدولة</button><button class="btn btn--ghost" id="sc-cancel">إلغاء</button></div>');
    $('#sc-cancel').onclick = closeModal;
    $('#sc-send').onclick = function () {
      var t = new Date($('#sc-time').value).getTime();
      api('/api/chats/' + S.chat.id + '/schedule', { body: { body: $('#sc-body').value, sendAt: t } })
        .then(function () { closeModal(); toast('اتجدولت'); })
        .catch(function (e) { toast(e.message); });
    };
  }

  /* ---------- أعضاء الجروب ---------- */

  function disappearModal() {
      var opts = [0, 60, 300, 3600, 86400];
      openModal('<h3>رسائل تختفي</h3><p style="font-size:13px;color:var(--muted)">الرسايل الجديدة بتتمسح بعد المدة دي.</p>' +
        '<div class="seg" id="ds-seg">' + opts.map(function (o) {
          return '<button data-d="' + o + '" class="' + (S.chat.disappear === o ? 'is-on' : '') + '">' + (o === 0 ? 'مقفولة' : o < 3600 ? (o / 60) + ' د' : o < 86400 ? (o / 3600) + ' س' : 'يوم') + '</button>';
        }).join('') + '</div>');
      $$('#ds-seg button').forEach(function (b) {
        b.onclick = function () {
          api('/api/chats/' + S.chat.id + '/disappear', { body: { seconds: Number(b.getAttribute('data-d')) } }).then(function (r) {
            S.chat = r.chat; updateChat(r.chat); closeModal(); toast('اتحفظ');
          });
        };
      });
  }


  /* ---------- إعدادات المحادثة (شاشة موحّدة) ---------- */
  function chatSettingsSheet() {
    var c = S.chat;
    if (!c) return;
    var isGroup = c.type === 'group';
    var me = (c.members || []).find(function (m) { return m.id === S.me.id; }) || {};
    var canManage = isGroup && (me.member_role === 'owner' || me.member_role === 'admin' || S.me.role === 'admin');
    var levels = [['all', 'الكل'], ['mentions', 'الإشارات'], ['none', 'مقفولة']];
    var dis = c.disappear ? (c.disappear < 3600 ? (c.disappear / 60) + ' دقيقة' : c.disappear < 86400 ? (c.disappear / 3600) + ' ساعة' : 'يوم') : 'مقفولة';
    openSheet('<h3>إعدادات المحادثة</h3>' +
      '<div class="cs-head">' + avatarHTML({ name: c.title, avatar: c.avatar }, 'avatar') +
        '<div style="flex:1;min-width:0"><div class="cs-title">' + esc(c.title) + '</div>' +
        '<div class="cs-sub">' + (isGroup ? (c.members || []).length + ' عضو' : (c.other ? '@' + esc(c.other.username) : '')) + '</div></div></div>' +
      '<div class="switch switch--stack"><span>الإشعارات</span><div class="seg" id="cs-notify">' +
        levels.map(function (l) { return '<button data-lv="' + l[0] + '"' + ((c.notify || 'all') === l[0] ? ' class="is-on"' : '') + '>' + l[1] + '</button>'; }).join('') +
      '</div></div>' +
      '<div class="switch"><span>كتم المحادثة</span><div class="sw' + (c.muted ? ' is-on' : '') + '" id="cs-mute"></div></div>' +
      '<div class="switch"><span>في المفضلة</span><div class="sw' + (c.favorite ? ' is-on' : '') + '" id="cs-fav"></div></div>' +
      '<div class="switch"><span>أرشفة المحادثة</span><div class="sw' + (c.archived ? ' is-on' : '') + '" id="cs-arch"></div></div>' +
      '<button class="row" id="cs-disappear">رسائل تختفي: ' + dis + '</button>' +
      (isGroup ? '<button class="row" id="cs-members">الأعضاء والإدارة</button>' : '') +
      (canManage ? '<button class="row" id="cs-info">تعديل بيانات الجروب</button>' : '') +
      '<button class="row" id="cs-export">تصدير المحادثة</button>' +
      (isGroup ? '<button class="row row--danger" id="cs-leave">مغادرة الجروب</button>'
               : '<button class="row row--danger" id="cs-block">' + (S.chatBlocked ? 'إلغاء الحظر' : 'حظر المستخدم') + '</button>'));
    var save = function (r) { S.chat = r.chat; updateChat(r.chat); loadChats(); };
    $$('#cs-notify button').forEach(function (b) {
      b.onclick = function () {
        api('/api/chats/' + c.id + '/notify', { body: { level: b.getAttribute('data-lv') } }).then(function (r) { save(r); closeSheet(); toast('اتحفظ'); });
      };
    });
    $('#cs-mute').onclick = function () {
      var next = !c.muted;
      api('/api/chats/' + c.id + '/mute', { body: { muted: next } }).then(function (r) { save(r); this.classList.toggle('is-on', next); toast(next ? 'المحادثة اتكتمت' : 'الكتم اتلغى'); }.bind(this));
    };
    $('#cs-fav').onclick = function () {
      var next = !c.favorite;
      api('/api/chats/' + c.id + '/favorite', { body: { favorite: next } }).then(function (r) { save(r); this.classList.toggle('is-on', next); toast(next ? 'اتضافت للمفضلة' : 'اتشالت من المفضلة'); }.bind(this));
    };
    $('#cs-arch').onclick = function () {
      var next = !c.archived;
      api('/api/chats/' + c.id + '/archive', { body: { archived: next } }).then(function (r) { save(r); closeSheet(); toast(next ? 'اتأرشفت' : 'خرجت من الأرشيف'); });
    };
    $('#cs-disappear').onclick = function () { closeSheet(); disappearModal(); };
    if ($('#cs-members')) $('#cs-members').onclick = function () { closeSheet(); membersSheet(); };
    if ($('#cs-info')) $('#cs-info').onclick = function () { closeSheet(); membersSheet(); };
    $('#cs-export').onclick = function () { closeSheet(); exportChat(); };
    if ($('#cs-leave')) $('#cs-leave').onclick = function () {
      api('/api/chats/' + c.id + '/leave', { body: {} }).then(function () {
        closeSheet(); S.chat = null; $('#conv').classList.add('hidden'); $('#empty').classList.remove('hidden');
        $('#app').classList.remove('has-conv'); loadChats();
      });
    };
    if ($('#cs-block')) $('#cs-block').onclick = function () {
      api('/api/users/' + (c.other ? c.other.id : 0) + '/block', { body: { blocked: !S.chatBlocked } }).then(function () {
        S.chatBlocked = !S.chatBlocked; closeSheet(); toast(S.chatBlocked ? 'المستخدم اتحظر' : 'الحظر اتلغى');
      });
    };
  }

  function membersSheet() {
    var me = (S.chat.members || []).find(function (m) { return m.id === S.me.id; });
    var canManage = me && (me.member_role === 'owner' || me.member_role === 'admin' || S.me.role === 'admin');
    var info = (S.chat.type === 'group' && canManage) ? ('<div class="group-info">' +
      '<label class="field"><span>اسم الجروب</span><input id="gi-title" type="text" value="' + esc(S.chat.title || '') + '"></label>' +
      '<label class="field" style="margin-top:8px"><span>وصف الجروب</span><input id="gi-about" type="text" value="' + esc(S.chat.about || '') + '" placeholder="الجروب ده عن إيه؟"></label>' +
      '<div class="field--row" style="margin-top:10px"><input type="file" id="gi-avatar" accept="image/*" class="hidden">' +
      '<button class="btn btn--ghost btn--sm" id="gi-avatar-btn">تغيير صورة الجروب</button>' +
      '<button class="btn btn--brand btn--sm" id="gi-save">حفظ</button></div></div>') : '';
    openSheet('<h3>' + (S.chat.type === 'group' ? 'بيانات الجروب والأعضاء' : 'الأعضاء') + '</h3>' + info + (S.chat.members || []).map(function (m) {
      return '<div class="member-row">' + avatarHTML(m, 'avatar avatar--sm') +
        '<div style="flex:1"><div style="font-size:14px;font-weight:600">' + esc(m.name) + (m.id === S.me.id ? ' (أنت)' : '') + '</div>' +
        '<div style="font-size:11.5px;color:var(--muted)">@' + esc(m.username) + '</div></div>' +
        (m.member_role === 'owner' ? '<span class="member-row__role">المالك</span>' : m.member_role === 'admin' ? '<span class="member-row__role">أدمن</span>' : '') +
        (canManage && m.id !== S.me.id && m.member_role !== 'owner' ? '<button class="btn btn--ghost btn--sm" data-promote="' + m.id + '" data-cur="' + m.member_role + '">' + (m.member_role === 'admin' ? 'إزالة أدمن' : 'أدمن') + '</button>' +
          '<button class="btn btn--danger btn--sm" data-kick="' + m.id + '">إزالة</button>' : '') +
        '</div>';
    }).join(''));
    if ($('#gi-save')) {
      var giAvatar = S.chat.avatar || '';
      $('#gi-avatar-btn').onclick = function () { $('#gi-avatar').click(); };
      $('#gi-avatar').onchange = function () {
        var f = this.files[0]; if (!f) return;
        this.value = '';
        openCropper(f, function (out) {
          var fd = new FormData(); fd.append('file', out);
          api('/api/upload', { body: fd }).then(function (r) { giAvatar = r.url; toast(T('الصورة اتحملت، اضغط حفظ', 'Photo uploaded, tap Save')); })
            .catch(function (e) { toast(e.message); });
        });
      };
      $('#gi-save').onclick = function () {
        api('/api/chats/' + S.chat.id + '/info', { body: { title: $('#gi-title').value, about: $('#gi-about').value, avatar: giAvatar } })
          .then(function (r) { S.chat = r.chat; updateChat(r.chat); closeSheet(); toast('اتحفظ'); loadChats(); })
          .catch(function (e) { toast(e.message); });
      };
    }
    $$('#sheet-panel [data-promote]').forEach(function (b) {
      b.onclick = function () {
        var cur = b.getAttribute('data-cur');
        api('/api/chats/' + S.chat.id + '/role', { body: { userId: String(b.getAttribute('data-promote')), role: cur === 'admin' ? 'member' : 'admin' } })
          .then(function (r) { S.chat = r.chat; updateChat(r.chat); closeSheet(); membersSheet(); });
      };
    });
    $$('#sheet-panel [data-kick]').forEach(function (b) {
      b.onclick = function () {
        api('/api/chats/' + S.chat.id + '/kick', { body: { userId: String(b.getAttribute('data-kick')) } })
          .then(function () { closeSheet(); toast('اتشال من الجروب'); loadChats(); });
      };
    });
  }

  /* ---------- مجلدات ---------- */
  function foldersSheet() {
    openSheet('<h3>المجلدات</h3>' + ((S.folders || []).length ? S.folders.map(function (f) {
      return '<div class="member-row"><div style="flex:1">' + (f.emoji ? esc(f.emoji) + ' ' : UI.folder + ' ') + esc(f.name) + '<div style="font-size:11px;color:var(--muted)">' + f.chatIds.length + ' محادثة</div></div>' +
        '<button class="btn btn--danger btn--sm" data-delf="' + f.id + '">حذف</button></div>';
    }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش مجلدات</p>') +
      '<div class="sep"></div>' +
      '<label class="field"><span>اسم مجلد جديد</span><input id="fd-name" type="text" placeholder="مثال: الشغل"></label>' +
      '<div style="margin-top:8px;font-size:12.5px;color:var(--muted)">اختار المحادثات</div>' +
      '<div id="fd-list" class="searchlist" style="max-height:200px;overflow:auto"></div>' +
      '<button class="btn btn--brand btn--block" id="fd-add" style="margin-top:10px">إنشاء المجلد</button>');
    var picked = [];
    $('#fd-list').innerHTML = S.chats.map(function (c) {
      return '<div class="pick" data-c="' + c.id + '">' + avatarHTML({ name: c.title, avatar: c.avatar }, 'avatar avatar--sm') +
        '<div style="flex:1" class="pick__name">' + esc(c.title) + '</div><div class="checkbox"></div></div>';
    }).join('');
    $('#fd-list').onclick = function (e) {
      var row = e.target.closest('.pick'); if (!row) return;
      var id = String(row.getAttribute('data-c'));
      var i = picked.indexOf(id);
      if (i > -1) picked.splice(i, 1); else picked.push(id);
      row.classList.toggle('is-on');
      $('.checkbox', row).textContent = row.classList.contains('is-on') ? '✓' : '';
    };
    $('#fd-add').onclick = function () {
      api('/api/folders', { body: { name: $('#fd-name').value, chatIds: picked } }).then(function () {
        closeSheet(); loadFolders(); toast('اتعمل');
      }).catch(function (e) { toast(e.message); });
    };
    $$('#sheet-panel [data-delf]').forEach(function (b) {
      b.onclick = function () {
        api('/api/folders/' + b.getAttribute('data-delf') + '/delete', { body: {} }).then(function () {
          closeSheet(); loadFolders();
        });
      };
    });
  }

  /* ---------- محظورين ---------- */
  function blockedSheet() {
    api('/api/blocks').then(function (r) {
      openSheet('<h3>قائمة المحظورين</h3>' + (r.blocked.length ? r.blocked.map(function (u) {
        return '<div class="member-row">' + avatarHTML(u, 'avatar avatar--sm') +
          '<div style="flex:1"><div class="pick__name">' + esc(u.name) + '</div><div class="pick__user">@' + esc(u.username) + '</div></div>' +
          '<button class="btn btn--ghost btn--sm" data-unblock="' + u.id + '">إلغاء الحظر</button></div>';
      }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش حد محظور</p>'));
      $$('#sheet-panel [data-unblock]').forEach(function (b) {
        b.onclick = function () {
          api('/api/users/' + b.getAttribute('data-unblock') + '/block', { body: { blocked: false } }).then(function () {
            closeSheet(); blockedSheet();
          });
        };
      });
    });
  }

  function notificationsSheet() {
    api('/api/notifications').then(function (r) {
      openSheet('<h3>الإشعارات</h3>' + (r.notifications.length ? r.notifications.map(function (n) {
        return '<div class="member-row"><div style="flex:1"><div style="font-size:13.5px;font-weight:600">' + esc(n.title) + '</div>' +
          '<div style="font-size:12.5px;color:var(--muted)">' + esc(n.body) + '</div>' +
          '<div style="font-size:11px;color:var(--muted)">' + new Date(n.created_at).toLocaleString('ar-EG') + '</div></div>' +
          (n.chat_id ? '<button class="btn btn--ghost btn--sm" data-nchat="' + n.chat_id + '">فتح</button>' : '') + '</div>';
      }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش إشعارات</p>'));
      api('/api/notifications/read', { body: {} }).catch(function () {});
      $('#bell-dot').classList.add('hidden');
      $$('#sheet-panel [data-nchat]').forEach(function (b) {
        b.onclick = function () { closeSheet(); openChat(b.getAttribute('data-nchat')); };
      });
    });
  }

  function pagesSheet() {
    api('/api/pages').then(function (r) {
      openModal('<h3>الشروط والسياسة</h3>' +
        '<h4 style="margin:10px 0 4px;font-size:14px">الشروط والأحكام</h4><div style="font-size:13px;color:var(--ink-2);white-space:pre-wrap">' + (esc(r.terms) || 'لسه مفيش شروط مكتوبة.') + '</div>' +
        '<h4 style="margin:14px 0 4px;font-size:14px">سياسة الخصوصية</h4><div style="font-size:13px;color:var(--ink-2);white-space:pre-wrap">' + (esc(r.privacy) || 'لسه مفيش سياسة مكتوبة.') + '</div>' +
        '<div class="field--row" style="margin-top:14px"><button class="btn btn--ghost" id="pg-close">إغلاق</button></div>');
      $('#pg-close').onclick = closeModal;
    });
  }

  /* ---------- بحث متقدم ---------- */
  function advancedSearch() {
    openModal('<h3>بحث متقدم</h3>' +
      '<input id="as-q" type="search" placeholder="كلمة في الرسالة" style="width:100%;border:1.5px solid var(--line);border-radius:12px;padding:10px;background:var(--bg-2)">' +
      '<div class="field--row" style="margin-top:8px;gap:8px">' +
        '<input id="as-from" type="date" style="flex:1;border:1.5px solid var(--line);border-radius:12px;padding:9px;background:var(--bg-2)">' +
        '<input id="as-to" type="date" style="flex:1;border:1.5px solid var(--line);border-radius:12px;padding:9px;background:var(--bg-2)"></div>' +
      '<div class="field--row" style="margin-top:8px">' +
        '<select id="as-type" style="flex:1;border:1.5px solid var(--line);border-radius:12px;padding:9px;background:var(--bg-2)">' +
          '<option value="">كل الأنواع</option><option value="text">نص</option><option value="image">صور</option><option value="video">فيديو</option><option value="audio">صوت</option><option value="file">ملفات</option></select>' +
        '<button class="btn btn--brand btn--sm" id="as-go">بحث</button></div>' +
      '<div id="as-res" style="margin-top:12px;max-height:46vh;overflow:auto"></div>');
    $('#as-go').onclick = function () {
      var params = new URLSearchParams();
      if ($('#as-q').value) params.set('q', $('#as-q').value);
      if ($('#as-from').value) params.set('from', new Date($('#as-from').value).getTime());
      if ($('#as-to').value) params.set('to', new Date($('#as-to').value).getTime() + 86400000);
      if ($('#as-type').value) params.set('type', $('#as-type').value);
      api('/api/search/advanced?' + params.toString()).then(function (r) {
        $('#as-res').innerHTML = r.messages.length ? r.messages.map(function (m) {
          return '<div class="pick" data-go-chat="' + m.chatId + '"><div style="flex:1"><div class="pick__name">' + esc((m.body || m.type).slice(0, 60)) + '</div>' +
            '<div class="pick__user">' + esc(m.sender.name) + ' • ' + new Date(m.createdAt).toLocaleDateString('ar-EG') + '</div></div></div>';
        }).join('') : '<div style="color:var(--muted);font-size:13px;text-align:center;padding:14px">مفيش نتايج</div>';
      });
    };
    $('#as-res').onclick = function (e) {
      var c = e.target.closest('[data-go-chat]');
      if (c) { closeModal(); openChat(c.getAttribute('data-go-chat')); }
    };
  }

  /* ---------- الثيم واللغة ---------- */
  function resolvedTheme(mode) {
    if (mode === 'auto') {
      try { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (e) { return 'dark'; }
    }
    return mode === 'light' ? 'light' : 'dark';
  }
  function setTheme(mode) {
    S.theme = ['light', 'dark', 'auto'].indexOf(mode) >= 0 ? mode : 'auto';
    var t = resolvedTheme(S.theme);
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.setAttribute('data-theme-mode', S.theme);
    localStorage.setItem('theme', S.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#F7F9FC' : '#0B1119');
  }
  /* لو المستخدم مختار تلقائي، بنتابع تغيير إعداد الجهاز */
  try {
    var mq = window.matchMedia('(prefers-color-scheme: light)');
    var onMq = function () { if (S.theme === 'auto') setTheme('auto'); };
    if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
  } catch (e) {}

  var I18N = {
    'محادثات': 'Chats', 'رسايلك كلها في مكان واحد': 'All your messages in one place',
    'تسجيل الدخول': 'Sign in', 'حساب جديد': 'New account', 'اسم المستخدم': 'Username',
    'الباسورد': 'Password', 'دخول': 'Sign in', 'إنشاء الحساب': 'Create account',
    'مفيش تحقق ولا كود. اسم وباسورد وخلاص.': 'No verification code. Just a name and password.',
    'الاسم اللي هيظهر للناس': 'Display name', 'بحث': 'Search', 'محادثة جديدة': 'New chat',
    'حسابي': 'My account', 'دور على محادثة أو حد…': 'Search chats or people…',
    'ابدأ محادثة': 'Start a chat', 'اختار حد من القائمة أو اعمل جروب جديد': 'Pick someone or create a group',
    'رسالة': 'Message', 'اليوم': 'Today', 'أمس': 'Yesterday', 'الكل': 'All', 'جروب': 'Group',
    'متصل الآن': 'Online now', 'آخر ظهور قريب': 'Last seen recently', 'مشغول': 'Busy', 'بعيد': 'Away',
    'بيكتب دلوقتي…': 'typing…', 'إرسال': 'Send', 'إرفاق': 'Attach', 'تسجيل صوتي': 'Voice note',
    'صورة': 'Photo', 'فيديو': 'Video', 'صوت': 'Audio', 'ملف': 'File', 'رد': 'Reply',
    'نسخ': 'Copy', 'حذف': 'Delete', 'إبلاغ': 'Report', 'تعديل الرسالة': 'Edit message',
    'تثبيت في المحادثة': 'Pin in chat', 'إلغاء التثبيت': 'Unpin', 'الرسائل المثبتة': 'Pinned messages',
    'بحث في المحادثة': 'Search in chat', 'الإشعارات': 'Notifications', 'الإشارات': 'Mentions',
    'مكتوم': 'Muted', 'أرشفة المحادثة': 'Archive chat', 'إلغاء الأرشفة': 'Unarchive',
    'استطلاع رأي': 'Poll', 'جدولة رسالة': 'Schedule message', 'لينك دعوة': 'Invite link',
    'الأعضاء والصلاحيات': 'Members & roles', 'إضافة أعضاء': 'Add members', 'حظر المستخدم': 'Block user',
    'إلغاء الحظر': 'Unblock', 'الإبلاغ عن مشكلة': 'Report a problem', 'مغادرة الجروب': 'Leave group',
    'تسجيل الخروج': 'Sign out', 'تغيير الباسورد': 'Change password', 'قائمة المحظورين': 'Blocked list',
    'المجلدات': 'Folders', 'الوضع الليلي': 'Dark mode', 'الحالة': 'Status', 'حفظ': 'Save',
    'إلغاء': 'Cancel', 'الشروط والسياسة': 'Terms & privacy', 'لوحة الإدارة': 'Admin panel',
    'إحصائيات': 'Stats', 'إعدادات التطبيق': 'App settings', 'المستخدمين': 'Users',
    'البلاغات': 'Reports', 'إشعار جماعي': 'Broadcast', 'تشغيل الإشعارات': 'Enable notifications',
    'محادثة جديدة': 'New chat', 'المؤرشف': 'Archived', '+ مجلد': '+ Folder', 'الكل': 'All',
    'متصل': 'Online', 'ستوريك': 'Your story', 'غير مقروء': 'Unread', 'المجموعات': 'Groups', 'المفضلة': 'Favorites',
    'المحادثات': 'Chats', 'إنشاء': 'Create', 'الإعدادات': 'Settings', 'الآن': 'now', 'أمس': 'yesterday', 'اليوم': 'today',
    'جروب': 'Group', 'أعضاء': 'members', 'حسابي': 'Profile', 'الإشعارات': 'Notifications', 'بحث': 'Search',
    'بحث في المحادثة': 'Search in chat', 'رجوع': 'Back', 'إرفاق': 'Attach', 'رسالة': 'Message', 'تسجيل صوتي': 'Voice message',
    'إرسال': 'Send', 'تسجيل الدخول': 'Sign in', 'حساب جديد': 'New account', 'اسم المستخدم': 'Username',
    'الاسم اللي هيظهر للناس': 'Display name', 'البريد الإلكتروني (اختياري)': 'Email (optional)', 'الباسورد': 'Password',
    'دخول': 'Sign in', 'إنشاء الحساب': 'Create account', 'ابدأ محادثة': 'Start a chat',
    'اختار حد من القائمة أو اعمل جروب جديد': 'Pick someone or start a group', 'محادثة جديدة': 'New chat',
    'متصل الآن': 'Online now', 'ثبّت التطبيق على شاشتك': 'Install the app', 'تثبيت': 'Install',
    'شغّل الإشعارات': 'Turn on notifications', 'تشغيل': 'Enable', 'إلغاء': 'Cancel', 'فتح': 'Open',
    'افتح بالبصمة': 'Unlock with fingerprint', 'مثال: example_user': 'e.g. example_user', 'اسمك': 'Your name',
    '٦ حروف على الأقل': '6 characters minimum', 'دور على محادثة أو حد…': 'Search chats or people…',
    'دور في الرسايل…': 'Search messages…', 'خيارات': 'Options', 'مفيش محادثات مؤرشفة': 'No archived chats',
    'مفيش محادثات لسه. اضغط + وابدأ.': 'No chats yet. Tap + to start.', 'بيكتب دلوقتي…': 'typing…',
    'رسالة محذوفة': 'Deleted message', 'ملف': 'File', 'صورة': 'Photo', 'فيديو': 'Video', 'رسالة صوتية': 'Voice message',
    'الملف أكبر من ٢٥ ميجا': 'File is larger than 25 MB', 'بيترفع…': 'Uploading…', 'تم الإرسال': 'Sent',
    'الحالة اتغيرت': 'Status updated', 'المظهر حسب إعداد الجهاز': 'Theme follows device', 'الوضع النهاري': 'Light mode',
    'الوضع الليلي': 'Dark mode', 'العربية': 'Arabic', 'تم الحفظ': 'Saved', 'تم تغيير الصورة': 'Photo updated',
    'القفل اتشغل': 'App lock enabled', 'القفل اتلغى': 'App lock disabled', 'تم تغيير الباسورد': 'Password changed',
    'اختار أعضاء الجروب': 'Pick group members', 'إلغاء الكتم': 'Unmute', 'كتم المحادثة': 'Mute chat',
    'إلغاء الحظر': 'Unblock', 'حظر المستخدم': 'Block user', 'المحادثة اتكتمت': 'Chat muted', 'الكتم اتلغى': 'Chat unmuted',
    'تم إرسال البلاغ': 'Report sent', 'المستخدم اتحظر': 'User blocked', 'الحظر اتلغى': 'User unblocked',
    'رد': 'Reply', 'تحويل': 'Forward', 'تعديل الرسالة': 'Edit message', 'تثبيت في المحادثة': 'Pin in chat',
    'إلغاء التثبيت': 'Unpin', 'نسخ': 'Copy', 'حذف': 'Delete', 'إبلاغ': 'Report', 'فتح الملف': 'Open file',
    'رسالتك': 'Your message', 'الأعضاء': 'Members', 'بيانات الجروب والأعضاء': 'Group info & members',
    'اسم الجروب': 'Group name', 'وصف الجروب': 'Group description', 'تغيير صورة الجروب': 'Change group photo',
    'حفظ': 'Save', 'المالك': 'Owner', 'أدمن': 'Admin', 'إزالة': 'Remove', 'اتشال من الجروب': 'Removed from group',
    'تحويل الرسالة لـ': 'Forward to', 'اتحوّلت لـ': 'Forwarded to', 'مفيش محادثة تانية تحوّل لها': 'No other chat to forward to',
    'مثبتة ·': 'Pinned ·', 'معدّلة': 'edited', 'محوّلة': 'Forwarded', 'الرسالة الأصلية مش متاحة': 'Original message unavailable',
    'بنجيب الرسالة الأصلية…': 'Loading original…', 'حصلت مشكلة': 'Something went wrong', 'تسجيل الخروج': 'Sign out',
    'تغيير الباسورد': 'Change password', 'قائمة المحظورين': 'Blocked list', 'المجلدات': 'Folders',
    'الشروط والسياسة': 'Terms & privacy', 'لوحة الإدارة': 'Admin panel', 'إحصائيات': 'Stats',
    'إعدادات التطبيق': 'App settings', 'المستخدمين': 'Users', 'البلاغات': 'Reports', 'إشعار جماعي': 'Broadcast',
    'تشغيل الإشعارات': 'Enable notifications', 'نبذة': 'Bio', 'الاسم': 'Name', 'تغيير الصورة': 'Change photo',
    'أصوات الإشعارات': 'Notification sounds', 'المظهر': 'Theme', 'نهاري': 'Light', 'ليلي': 'Dark', 'تلقائي': 'Auto',
    'مشغول': 'Busy', 'بعيد': 'Away', 'قفل التطبيق برقم سري': 'App lock', 'القنوات العامة': 'Public channels',
    'المفضلة': 'Favorites', 'الأرشيف': 'Archive', 'مغادرة الجروب': 'Leave group', 'لينك الدعوة': 'Invite link',
    'يفتح زي أي تطبيق، من غير شريط عنوان.': 'Opens like an app, with no address bar.',
    '⚙️ إعدادات المحادثة': '⚙️ Chat settings', 'إعدادات المحادثة': 'Chat settings',
    'الإشارات': 'Mentions', 'في المفضلة': 'In favorites', 'أرشفة المحادثة': 'Archive chat',
    '👥 الأعضاء والإدارة': '👥 Members & admin', '✏️ تعديل بيانات الجروب': '✏️ Edit group info',
    '🚪 مغادرة الجروب': '🚪 Leave group', 'عضو': 'members',
    '⭐ ضيف للمفضلة': '⭐ Add to favorites', '⭐ إزالة من المفضلة': '⭐ Remove from favorites',
    '📌 الرسائل المثبتة': '📌 Pinned messages', '🔍 بحث في المحادثة': '🔍 Search in chat',
    '🗄 أرشفة المحادثة': '🗄 Archive chat', '📤 إلغاء الأرشفة': '📤 Unarchive',
    '⬇️ تصدير المحادثة': '⬇️ Export chat', '📣 القنوات العامة': '📣 Public channels',
    '📊 استطلاع رأي': '📊 Create poll', '⏰ جدولة رسالة': '⏰ Schedule message',
    '🚫 حظر المستخدم': '🚫 Block user', '⚠️ الإبلاغ عن مشكلة': '⚠️ Report a problem',
    'إضافة أعضاء': 'Add members', 'إعدادات المحادثة': 'Chat settings',
    'رسائل تختفي: مقفولة': 'Disappearing messages: off',
    'مقفولة': 'Off', 'دقيقة': 'min', 'د': 's', 'ساعة': 'h',
    'رسائل تختفي': 'Disappearing messages',
    'الرسايل الجديدة بتتمسح بعد المدة دي.': 'New messages are removed after this time.'
  };
  function applyLang() {
    var html = document.documentElement;
    html.setAttribute('lang', S.lang === 'en' ? 'en' : 'ar');
    html.setAttribute('dir', S.lang === 'en' ? 'ltr' : 'rtl');
    if (S.lang !== 'en') return;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var t = n.nodeValue.trim();
      if (t && I18N[t]) n.nodeValue = n.nodeValue.replace(t, I18N[t]);
    }
    $$('[placeholder]').forEach(function (el) {
      var ph = el.getAttribute('placeholder');
      if (I18N[ph]) el.setAttribute('placeholder', I18N[ph]);
    });
  }


  /* ---------- الستوري ---------- */
  function loadStories() {
    return api('/api/stories').then(function (r) {
      S.stories = r.stories;
      renderStories();
    }).catch(function () {});
  }

  function renderStories() {
    var el = $('#stories');
    if (!el) return;
    var html = '<div class="story" id="story-add"><div class="story__add">+</div><div class="story__name">ستوريك</div></div>';
    (S.stories || []).forEach(function (g, gi) {
      var seen = g.items.every(function (i) { return i.seen; });
      html += '<div class="story" data-story="' + gi + '"><div class="story__ring' + (seen ? ' is-seen' : '') + '">' +
        '<div style="background-image:url(' + esc(mediaUrl(g.user.avatar || g.items[0].url)) + ')"></div></div>' +
        '<div class="story__name">' + esc(g.user.name) + '</div></div>';
    });
    el.innerHTML = html;
    $('#story-add').onclick = pickStory;
    el.onclick = function (e) {
      var s2 = e.target.closest('[data-story]');
      if (s2) openStory(String(s2.getAttribute('data-story')));
    };
    applyLang();
  }

  function pickStory() {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*,video/*';
    inp.onchange = function () {
      var f = inp.files[0]; if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      api('/api/upload', { body: fd }).then(function (r) {
        return api('/api/stories', { body: { mediaUrl: r.url, mediaType: (r.mime || '').indexOf('video') === 0 ? 'video' : 'image' } });
      }).then(function () { toast('الستوري اتنشرت'); loadStories(); }).catch(function (e) { toast(e.message); });
    };
    inp.click();
  }

  function openStory(gi) {
    var g = (S.stories || [])[gi];
    if (!g) return;
    var idx = 0;
    var el = document.createElement('div');
    el.className = 'storyview';
    function paint() {
      var it = g.items[idx];
      el.innerHTML = '<div class="storyview__bar"><i></i></div>' +
        '<div class="storyview__head"><div style="font-weight:700">' + esc(g.user.name) + '</div><div style="margin-inline-start:auto;cursor:pointer" id="sv-close">' + UI.close + '</div></div>' +
        '<div class="storyview__body">' + (it.type === 'video'
          ? '<video src="' + esc(mediaUrl(it.url)) + '" autoplay playsinline></video>'
          : '<img src="' + esc(mediaUrl(it.url)) + '">') + '</div>' +
        (it.caption ? '<div class="storyview__cap">' + esc(it.caption) + '</div>' : '');
      document.body.appendChild(el);
      $('#sv-close').onclick = function () { if (navStack.length) history.back(); else el.remove(); };
      navPush('story', function () { if (el && el.parentNode) el.remove(); });
      api('/api/stories/' + it.id + '/view', { body: {} }).catch(function () {});
      clearTimeout(el.__t);
      el.__t = setTimeout(function () {
        idx++;
        if (idx >= g.items.length) { el.remove(); loadStories(); return; }
        paint();
      }, 6000);
    }
    paint();
  }

  /* ---------- القفل ---------- */
  function checkLock() {
    return api('/api/me/lock').then(function (r) {
      if (r.lockEnabled) {
        $('#lock').classList.remove('hidden');
        S.hasBio = !!r.hasBio;
        var bio = $('#lock-bio');
        if (bio) {
          if (S.hasBio && window.PublicKeyCredential) bio.classList.remove('hidden');
          else bio.classList.add('hidden');
        }
        setTimeout(function () { $('#lock-pin').focus(); }, 200);
      }
    }).catch(function () {});
  }

  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64(str) { var s2 = str.replace(/-/g, '+').replace(/_/g, '/'); var pad = s2 + '==='.slice((s2.length + 3) % 4); var raw = atob(pad); var arr = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i); return arr; }

  function registerBio() {
    if (!window.PublicKeyCredential) return toast('الجهاز مش بيدعم البصمة');
    var challenge = crypto.getRandomValues(new Uint8Array(32));
    navigator.credentials.create({
      publicKey: {
        challenge: challenge,
        rp: { name: S.config.appName || 'Chats', id: location.hostname },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: S.me.username, displayName: S.me.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
        timeout: 60000
      }
    }).then(function (cred) {
      return api('/api/me/webauthn', { body: { credentialId: b64(cred.rawId) } });
    }).then(function () { toast('البصمة اتشغلت'); })
      .catch(function () { toast('مش قادر أشغل البصمة على الجهاز ده'); });
  }

  function bioUnlock() {
    api('/api/me/lock').then(function (r) {
      if (!r.hasBio) return toast('مفيش بصمة مسجلة');
      var challenge = crypto.getRandomValues(new Uint8Array(32));
      return navigator.credentials.get({
        publicKey: {
          challenge: challenge,
          timeout: 60000,
          userVerification: 'required',
          allowCredentials: [{ type: 'public-key', id: unb64(r.bioId) }]
        }
      }).then(function (assertion) {
        if (assertion) {
          $('#lock').classList.add('hidden');
          $('#lock-pin').value = '';
          toast('أهلاً بيك');
        }
      });
    }).catch(function () { toast('البصمة مرفوضة'); });
  }

  function unlockApp() {
    api('/api/me/unlock', { body: { pin: $('#lock-pin').value } })
      .then(function () { $('#lock').classList.add('hidden'); $('#lock-pin').value = ''; })
      .catch(function (e) { $('#lock-err').textContent = e.message; });
  }

  /* ---------- تصدير ---------- */
  function exportChat() {
    if (!S.chat) return;
    openModal('<h3>تصدير المحادثة</h3><p style="font-size:13px;color:var(--muted)">تنزيل نسخة من كل الرسايل.</p>' +
      '<div class="field--row"><button class="btn btn--brand" id="ex-txt">نص (TXT)</button><button class="btn btn--ghost" id="ex-json">JSON</button></div>');
    $('#ex-txt').onclick = function () { downloadWithAuth('/api/chats/' + S.chat.id + '/export?format=txt', 'chat.txt'); closeModal(); };
    $('#ex-json').onclick = function () { downloadWithAuth('/api/chats/' + S.chat.id + '/export?format=json', 'chat.json'); closeModal(); };
  }

  function downloadWithAuth(url, name) {
    fetch(url, { headers: { Authorization: 'Bearer ' + S.token } })
      .then(function (r) { return r.blob(); })
      .then(function (b) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = name;
        a.click();
        toast('اتنزل');
      });
  }

  /* ---------- القنوات ---------- */
  function channelPostsView(id) {
    api('/api/channels/' + id + '/posts').then(function (r) {
      var ch = r.channel, posts = r.posts || [];
      openSheet('<h3>' + esc(ch.title) + '</h3>' +
        '<div class="pick__user" style="margin-bottom:8px">@' + esc(ch.handle) + ' • ' + ch.members + ' مشترك' +
          (ch.about ? ' • ' + esc(ch.about) : '') + '</div>' +
        (ch.joined ? '' : '<button class="btn btn--brand btn--block" id="ch-join" style="margin-bottom:8px">اشترك</button>') +
        (posts.length ? posts.map(function (p) {
          return '<div class="card" style="margin:8px 0"><div style="font-size:14px;white-space:pre-wrap">' + esc(p.body) + '</div>' +
            '<div class="pick__user" style="margin-top:6px">' + new Date(p.createdAt).toLocaleString('ar-EG') + ' • ' + (p.views || 0) + ' مشاهدة</div></div>';
        }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش منشورات لسه</p>') +
        (ch.admin ? '<label class="field" style="margin-top:8px"><span>منشور جديد</span><textarea class="ta" id="ch-post" style="min-height:70px"></textarea></label>' +
          '<button class="btn btn--brand btn--block" id="ch-send" style="margin-top:8px">نشر</button>' : ''));
      var join = $('#ch-join');
      if (join) join.onclick = function () {
        api('/api/channels/' + id + '/join', { body: {} }).then(function () { closeSheet(); toast('اشتركت'); });
      };
      var send = $('#ch-send');
      if (send) send.onclick = function () {
        var v = $('#ch-post').value.trim(); if (!v) return;
        api('/api/channels/' + id + '/posts', { body: { body: v } }).then(function () { closeSheet(); toast('اتنشر'); });
      };
    });
  }

  function channelsSheet() {
    api('/api/channels').then(function (r) {
      openSheet('<h3>القنوات العامة</h3>' +
        (r.channels.length ? r.channels.map(function (c) {
          return '<div class="member-row"><div style="flex:1"><div class="pick__name">' + esc(c.title) + '</div>' +
            '<div class="pick__user">@' + esc(c.handle) + ' • ' + c.members + ' مشترك</div></div>' +
            '<button class="btn btn--ghost btn--sm" data-opench="' + c.id + '">فتح</button></div>';
        }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش قنوات لسه</p>') +
        '<div class="sep"></div>' +
        '<label class="field"><span>اسم قناة جديدة</span><input id="ch-title" type="text" placeholder="مثال: أخبار التطبيق"></label>' +
        '<label class="field" style="margin-top:8px"><span>المعرف (إنجليزي)</span><input id="ch-handle" type="text" placeholder="app_news"></label>' +
        '<button class="btn btn--brand btn--block" id="ch-create" style="margin-top:10px">إنشاء قناة</button>');
      $$('#sheet-panel [data-opench]').forEach(function (b) {
        b.onclick = function () { channelPostsView(b.getAttribute('data-opench')); };
      });
      $('#ch-create').onclick = function () {
        api('/api/channels', { body: { title: $('#ch-title').value, handle: $('#ch-handle').value } })
          .then(function (r) { channelPostsView(r.channel.id); })
          .catch(function (e) { toast(e.message); });
      };
    });
  }


  /* ---------- السحب للرد ---------- */
  function initSwipe() {
    var box = $('#messages');
    if (!box) return;
    var startX = 0, startY = 0, cur = null, dx = 0, active = false;
    box.addEventListener('touchstart', function (e) {
      var el = e.target.closest('.msg');
      if (!el || e.touches.length !== 1) return;
      cur = el; startX = e.touches[0].clientX; startY = e.touches[0].clientY; dx = 0; active = false;
      if (!el.querySelector('.msg__swipe')) {
        el.insertAdjacentHTML('beforeend', '<span class="msg__swipe"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7l-5 5 5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-3"/></svg></span>');
      }
    }, { passive: true });
    box.addEventListener('touchmove', function (e) {
      if (!cur) return;
      var x = e.touches[0].clientX, y = e.touches[0].clientY;
      var ddx = x - startX, ddy = y - startY;
      if (!active) {
        if (Math.abs(ddx) < 8) return;
        if (Math.abs(ddx) < Math.abs(ddy)) { cur = null; return; }
        active = true;
        cur.classList.add('is-swiping');
      }
      dx = Math.max(-95, Math.min(95, ddx));
      cur.style.transform = 'translateX(' + (dx * 0.55) + 'px)';
    }, { passive: true });
    function finish() {
      if (!cur) return;
      var el = cur; cur = null;
      el.classList.remove('is-swiping');
      el.style.transform = '';
      var arrow = el.querySelector('.msg__swipe');
      if (arrow) setTimeout(function () { arrow.remove(); }, 150);
      if (Math.abs(dx) > 55) {
        var id = String(el.getAttribute('data-msg'));
        var m = S.messages.find(function (x) { return x.id === id; });
        if (m && m.type !== 'deleted') {
          S.reply = m;
          renderReplyBar();
          try { navigator.vibrate && navigator.vibrate(12); } catch (e) {}
          $('#composer-input').focus();
        }
      }
      dx = 0;
    }
    box.addEventListener('touchend', finish);
    box.addEventListener('touchcancel', finish);
  }

  /* ---------- منع الزووم بالدبل تاب ---------- */
  function initNoZoom() {
    var last = 0;
    document.addEventListener('touchend', function (e) {
      var now = Date.now();
      if (now - last < 320) {
        var t = e.target;
        if (!t.closest('input, textarea')) e.preventDefault();
      }
      last = now;
    }, { passive: false });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  }

  /* ---------- بانر التثبيت ---------- */
  var deferredPrompt = null;
  function initInstall() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      maybeShowInstall();
    });
    window.addEventListener('appinstalled', function () {
      $('#install-banner').classList.add('hidden');
      localStorage.setItem('installed', '1');
      maybeShowNotifBanner();
    });
    $('#bn-close').onclick = function () {
      $('#install-banner').classList.add('hidden');
      localStorage.setItem('installDismissed', String(Date.now()));
      maybeShowNotifBanner();
    };
    $('#bn-install').onclick = function () {
      if (!deferredPrompt) return $('#install-banner').classList.add('hidden');
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function (res) {
        $('#install-banner').classList.add('hidden');
        if (res.outcome !== 'accepted') localStorage.setItem('installDismissed', String(Date.now()));
        deferredPrompt = null;
        maybeShowNotifBanner();
      });
    };
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function maybeShowInstall() {
    if (isStandalone() || localStorage.getItem('installed') === '1') return maybeShowNotifBanner();
    var last = Number(localStorage.getItem('installDismissed') || 0);
    if (Date.now() - last < 7 * 24 * 3600 * 1000) return maybeShowNotifBanner();
    if (!deferredPrompt) return maybeShowNotifBanner();
    $('#install-banner').classList.remove('hidden');
  }

  /* ---------- بانر الإشعارات ---------- */
  function maybeShowNotifBanner() {
    if (!('Notification' in window)) return;
    if (localStorage.getItem('notifDismissed') && Date.now() - Number(localStorage.getItem('notifDismissed')) < 3 * 24 * 3600 * 1000) return;
    var banner = $('#notif-banner');
    if (Notification.permission === 'granted') { banner.classList.add('hidden'); return; }
    if (Notification.permission === 'denied') {
      $('#nb-title').textContent = 'الإشعارات مقفولة من المتصفح';
      $('#nb-sub').textContent = 'افتحها من إعدادات المتصفح: الموقع ده ← الإشعارات ← السماح.';
      $('#nb-on').classList.add('hidden');
    } else {
      $('#nb-title').textContent = 'شغّل الإشعارات';
      $('#nb-sub').textContent = 'عشان ميجيلكش فوات لأي رسالة.';
      $('#nb-on').classList.remove('hidden');
    }
    banner.classList.remove('hidden');
    $('#nb-close').onclick = function () {
      banner.classList.add('hidden');
      localStorage.setItem('notifDismissed', String(Date.now()));
    };
    $('#nb-on').onclick = function () {
      Notification.requestPermission().then(function (p) {
        if (p === 'granted') { subscribePush(); toast('الإشعارات اتشغلت'); banner.classList.add('hidden'); }
        else { maybeShowNotifBanner(); }
      });
    };
  }

  /* ---------- تشغيل ---------- */
  function init() {
    var cached = null;
    try { cached = JSON.parse(localStorage.getItem('cfg') || 'null'); } catch (e) { }
    if (cached) applyConfig(cached);
    setTheme(S.theme);
    wire();
    initSwipe();
    initNoZoom();
    initInstall();
    setCharacter('thinking');
    api('/api/config').then(function (c) {
      applyConfig(c);
      localStorage.setItem('cfg', JSON.stringify(c));
      if (c.splashEnabled && window.Splash) {
        Splash.show({ name: c.appName, tagline: c.tagline, brand: c.brand, minDuration: 1700 });
      } else if (window.Splash) {
        Splash.hide();
      }
    }).catch(function () { });
    setTimeout(function () {
      boot();
      if (S.me && 'Notification' in window && Notification.permission === 'granted') subscribePush();
    }, 80);
    setTimeout(function () { hideSplash(); }, 6000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
