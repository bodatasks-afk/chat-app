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
    picking: []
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
    if (u && u.avatar) return '<div class="' + size + '" style="background-image:url(' + esc(u.avatar) + ')"></div>';
    return '<div class="' + size + '">' + esc(initials(u && u.name)) + '</div>';
  }
  function timeStr(ts) {
    var d = new Date(ts);
    return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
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
    var diff = Date.now() - ts;
    if (diff < 60000) return 'الآن';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' د';
    if (diff < 86400000) return timeStr(ts);
    return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
  }
  function sizeStr(b) {
    if (!b) return '';
    if (b < 1024) return b + ' بايت';
    if (b < 1048576) return (b / 1024).toFixed(0) + ' كيلو';
    return (b / 1048576).toFixed(1) + ' ميجا';
  }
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
            if (r.status === 401 && S.token) { logoutLocal(); }
            throw new Error(j.error || 'حصلت مشكلة');
          }
          return j;
        });
      });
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
      ? '<img src="' + esc(S.config.icon) + '" alt="">'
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
    var btn = $('#auth-submit');
    btn.disabled = true;
    var path = S.authTab === 'register' ? '/api/register' : '/api/login';
    api(path, { body: { username: username, password: password, name: name } })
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
    return api('/api/me')
      .then(function (r) {
        S.me = r.user;
        applyConfig(r.config);
        $('#auth').classList.add('hidden');
        $('#app').classList.remove('hidden');
        $('#me-avatar-mini').outerHTML = avatarHTML(S.me, 'avatar avatar--xs').replace('class="avatar avatar--xs"', 'class="avatar avatar--xs" id="me-avatar-mini"');
        return loadChats();
      })
      .then(function () {
        connectWS();
        hideSplash();
        if (S.chat) openChat(S.chat.id, true);
      })
      .catch(function () {
        logoutLocal();
        hideSplash();
      });
  }
  function hideSplash() {
    if (window.Splash) Splash.hide().catch(function () {});
  }

  function loadChats() {
    return api('/api/chats').then(function (r) {
      S.chats = r.chats;
      renderChats();
    });
  }

  function renderChats() {
    var q = S.sideQuery.toLowerCase();
    var list = S.chats.filter(function (c) {
      if (!q) return true;
      return (c.title || '').toLowerCase().indexOf(q) > -1 || (c.lastMessage && (c.lastMessage.body || '').toLowerCase().indexOf(q) > -1);
    });
    var html = list.map(function (c) {
      var lm = c.lastMessage;
      var preview = lm ? (lm.type === 'text' ? lm.body : lm.type === 'image' ? 'صورة' : lm.type === 'video' ? 'فيديو' : lm.type === 'audio' ? 'رسالة صوتية' : 'ملف') : 'ابدأ المحادثة';
      if (lm && lm.sender && c.type === 'group' && lm.type === 'text') preview = lm.sender.name.split(' ')[0] + ': ' + preview;
      if (lm && lm.deleted) preview = 'رسالة محذوفة';
      var badge = c.unread ? '<span class="badge' + (c.muted ? ' badge--mute' : '') + '">' + (c.unread > 99 ? '99+' : c.unread) + '</span>' : (c.muted ? '<span class="badge badge--mute"></span>' : '');
      return '<div class="chat-row' + (S.chat && S.chat.id === c.id ? ' is-on' : '') + '" data-chat="' + c.id + '">' +
        avatarHTML({ name: c.title, avatar: c.avatar }) +
        '<div class="chat-row__body">' +
          '<div class="chat-row__top"><div class="chat-row__name">' + esc(c.title) + (c.type === 'group' ? ' <span class="pill">جروب</span>' : '') + '</div>' +
          '<div class="chat-row__time">' + (lm ? relTime(lm.createdAt) : '') + '</div></div>' +
          '<div class="chat-row__bottom"><div class="chat-row__msg">' + esc(preview) + '</div>' + badge + '</div>' +
        '</div></div>';
    }).join('');
    $('#chat-list').innerHTML = html || '<div style="padding:30px;text-align:center;color:var(--muted);font-size:13px">مفيش محادثات لسه. اضغط ✚ وابدأ.</div>';
  }

  /* ---------- المحادثة ---------- */
  function openChat(id, silent) {
    return api('/api/chats/' + id + '/messages').then(function (r) {
      S.chat = S.chats.find(function (c) { return c.id === Number(id); }) || null;
      if (!S.chat) {
        return api('/api/chats/' + id).then(function (rr) { S.chat = rr.chat; });
      }
    }).then(function () {
      return api('/api/chats/' + id + '/messages');
    }).then(function (r) {
      S.messages = r.messages;
      S.reply = null;
      renderReplyBar();
      renderMessages();
      paintHeader();
      $('#empty').classList.add('hidden');
      $('#conv').classList.remove('hidden');
      $('#app').classList.add('has-conv');
      api('/api/chats/' + id + '/read', { body: {} }).catch(function () {});
      var c = S.chats.find(function (x) { return x.id === Number(id); });
      if (c) { c.unread = 0; renderChats(); }
      setTimeout(function () { scrollBottom(); }, 30);
    }).catch(function (e) { if (!silent) toast(e.message); });
  }

  function paintHeader() {
    if (!S.chat) return;
    $('#conv-name').textContent = S.chat.title;
    setCharacter('thinking');
    updateStatusLine();
  }

  function updateStatusLine(typingName) {
    var el = $('#conv-status');
    if (!el) return;
    if (typingName) { el.textContent = 'بيكتب دلوقتي…'; el.classList.add('is-typing'); return; }
    el.classList.remove('is-typing');
    if (S.chat && S.chat.type === 'direct' && S.chat.other) {
      el.textContent = S.online.indexOf(S.chat.other.id) > -1 ? 'متصل الآن' : 'آخر ظهور قريب';
    } else if (S.chat) {
      el.textContent = S.chat.members.length + ' أعضاء';
    }
  }

  function bubbleHTML(m) {
    var mine = S.me && m.sender && m.sender.id === S.me.id;
    var cls = 'msg ' + (mine ? 'msg--out' : 'msg--in') + (m.deleted ? ' msg--deleted' : '');
    var inner = '';
    if (m.type === 'deleted') {
      inner = '<div class="bubble">رسالة محذوفة</div>';
      return '<div class="' + cls + '" data-msg="' + m.id + '">' + inner + '</div>';
    }
    if (m.reply) {
      inner += '<div class="reply-quote"><b>' + esc(m.reply.senderName) + '</b><span>' +
        esc(m.reply.type === 'text' ? m.reply.body : m.reply.type === 'image' ? 'صورة' : m.reply.type === 'video' ? 'فيديو' : m.reply.type === 'audio' ? 'رسالة صوتية' : (m.reply.file_name || 'ملف')) +
        '</span></div>';
    }
    if (S.chat && S.chat.type === 'group' && !mine) inner += '<div class="bubble__sender">' + esc(m.sender.name) + '</div>';
    var media = '';
    if (m.type === 'image' && m.file) media = '<img class="media" src="' + esc(m.file.url) + '" alt="" loading="lazy" data-full="' + esc(m.file.url) + '">';
    else if (m.type === 'video' && m.file) media = '<video src="' + esc(m.file.url) + '" controls preload="metadata" playsinline></video>';
    else if (m.type === 'audio' && m.file) media = '<audio src="' + esc(m.file.url) + '" controls preload="metadata"></audio>';
    else if (m.type === 'file' && m.file) {
      media = '<a class="filecard" href="' + esc(m.file.url) + '" target="_blank" rel="noopener" download>' +
        '<div class="filecard__ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.8 1.8 0 0 1-2.6-2.6l7.4-7.4"/></svg></div><div><div class="filecard__name">' + esc(m.file.name || 'ملف') + '</div>' +
        '<div class="filecard__size">' + sizeStr(m.file.size) + '</div></div></a>';
    }
    if (m.body) inner += '<div class="text">' + esc(m.body) + '</div>';
    if (media) inner += media;
    inner += '<div class="bubble__meta">' + timeStr(m.createdAt) + (mine ? ' ✓✓' : '') + '</div>';
    return '<div class="' + cls + '" data-msg="' + m.id + '">' +
      (mine ? '' : avatarHTML(m.sender, 'avatar avatar--sm')) +
      '<div class="bubble' + (media ? ' bubble--media' : '') + '">' + inner + '</div>' +
      '<button class="msg__menu" data-menu="' + m.id + '">⋯</button></div>';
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
    box.innerHTML = html || '<div style="text-align:center;color:var(--muted);font-size:13px;margin-top:40px">مفيش رسايل لسه — اكتب أول رسالة 👋</div>';
  }
  function appendMessage(m) {
    if (S.messages.some(function (x) { return x.id === m.id; })) return;
    S.messages.push(m);
    var box = $('#messages');
    var near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
    var last = S.messages[S.messages.length - 2];
    var needDay = !last || dayStr(last.createdAt) !== dayStr(m.createdAt);
    box.insertAdjacentHTML('beforeend', (needDay ? '<div class="daysep">' + esc(dayStr(m.createdAt)) + '</div>' : '') + bubbleHTML(m));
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
      .then(function () { toast('تم الإرسال'); })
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
  }
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheet-panel').innerHTML = ''; }
  function openModal(html) { $('#modal-card').innerHTML = html; $('#modal').classList.remove('hidden'); }
  function closeModal() { $('#modal').classList.add('hidden'); $('#modal-card').innerHTML = ''; }

  function profileSheet() {
    var u = S.me;
    openSheet(
      '<div class="profile">' + avatarHTML(u, 'avatar avatar--lg') +
      '<div><div class="profile__name">' + esc(u.name) + '</div><div class="profile__user">@' + esc(u.username) + '</div></div></div>' +
      '<label class="field"><span>الاسم</span><input id="pf-name" type="text" value="' + esc(u.name) + '"></label>' +
      '<label class="field" style="margin-top:8px"><span>نبذة</span><input id="pf-bio" type="text" value="' + esc(u.bio || '') + '" placeholder="حاجة عنك"></label>' +
      '<div class="field--row" style="margin-top:10px"><input type="file" id="pf-avatar" accept="image/*" class="hidden"><button class="btn btn--ghost btn--sm" id="pf-avatar-btn">تغيير الصورة</button>' +
      '<button class="btn btn--brand btn--sm" id="pf-save">حفظ</button></div>' +
      '<div class="sep"></div>' +
      '<button class="row" id="pf-notif">تشغيل الإشعارات</button>' +
      '<button class="row" id="pf-pass">تغيير الباسورد</button>' +
      (u.role === 'admin' ? '<button class="row" id="pf-admin">لوحة الإدارة</button>' : '') +
      '<div class="sep"></div>' +
      '<button class="row row--danger" id="pf-logout">تسجيل الخروج</button>'
    );
    $('#pf-save').onclick = function () {
      api('/api/me', { body: { name: $('#pf-name').value, bio: $('#pf-bio').value } })
        .then(function (r) { S.me = r.user; toast('تم الحفظ'); closeSheet(); loadChats(); })
        .catch(function (e) { toast(e.message); });
    };
    $('#pf-avatar-btn').onclick = function () { $('#pf-avatar').click(); };
    $('#pf-avatar').onchange = function () {
      var f = this.files[0]; if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      api('/api/upload', { body: fd }).then(function (r) {
        return api('/api/me', { body: { avatar: r.url } });
      }).then(function (r) { S.me = r.user; toast('تم تغيير الصورة'); closeSheet(); }).catch(function (e) { toast(e.message); });
    };
    $('#pf-notif').onclick = enableNotifications;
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
      var id = Number(row.getAttribute('data-user'));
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

  function convMenu() {
    if (!S.chat) return;
    var isGroup = S.chat.type === 'group';
    openSheet('<h3>' + esc(S.chat.title) + '</h3>' +
      '<button class="row" id="cm-mute">' + (S.chat.muted ? 'إلغاء الكتم' : 'كتم المحادثة') + '</button>' +
      '<button class="row" id="cm-search">بحث في المحادثة</button>' +
      (isGroup ? '<button class="row" id="cm-add">إضافة أعضاء</button>' : '<button class="row" id="cm-block">' + (S.chatBlocked ? 'إلغاء الحظر' : 'حظر المستخدم') + '</button>') +
      '<button class="row" id="cm-report">الإبلاغ عن مشكلة</button>' +
      '<div class="sep"></div>' +
      (isGroup ? '<button class="row row--danger" id="cm-leave">مغادرة الجروب</button>' : '') +
      '<button class="row row--danger" id="cm-clear">حذف الرسايل من عندي</button>');
    $('#cm-mute').onclick = function () {
      api('/api/chats/' + S.chat.id + '/mute', { body: { muted: !S.chat.muted } }).then(function (r) {
        S.chat = r.chat; loadChats(); closeSheet(); toast(r.chat.muted ? 'المحادثة اتكتمت' : 'الكتم اتلغى');
      });
    };
    $('#cm-search').onclick = function () { closeSheet(); $('#conv-search-bar').classList.remove('hidden'); $('#conv-search-input').focus(); };
    $('#cm-report').onclick = function () {
      closeSheet();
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
    };
    if (isGroup) {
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
    $('#cm-clear').onclick = function () { closeSheet(); toast('لسه مش متاح — بنشتغل عليه'); };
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
      var id = Number(row.getAttribute('data-user'));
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
    openSheet('<h3>' + (mine ? 'رسالتك' : esc(m.sender.name)) + '</h3>' +
      '<button class="row" id="mm-reply">رد</button>' +
      (m.type === 'text' ? '<button class="row" id="mm-copy">نسخ</button>' : '') +
      (m.file ? '<button class="row" id="mm-open">فتح الملف</button>' : '') +
      (mine ? '<button class="row row--danger" id="mm-del">حذف</button>' : '<button class="row row--danger" id="mm-report">إبلاغ</button>'));
    $('#mm-reply').onclick = function () { S.reply = m; renderReplyBar(); closeSheet(); $('#composer-input').focus(); };
    if ($('#mm-copy')) $('#mm-copy').onclick = function () {
      navigator.clipboard.writeText(m.body).then(function () { toast('اتنقلت'); closeSheet(); });
    };
    if ($('#mm-open')) $('#mm-open').onclick = function () { window.open(m.file.url, '_blank'); closeSheet(); };
    if ($('#mm-del')) $('#mm-del').onclick = function () {
      api('/api/messages/' + m.id + '/delete', { body: {} }).then(function (r) {
        var i = S.messages.findIndex(function (x) { return x.id === m.id; });
        if (i > -1) S.messages[i] = r.message;
        renderMessages(); closeSheet(); toast('اتحذفت');
      });
    };
    if ($('#mm-report')) $('#mm-report').onclick = function () {
      api('/api/reports', { body: { messageId: m.id, reason: 'بلاغ على رسالة' } }).then(function () {
        closeSheet(); toast('تم الإبلاغ');
      });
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
      '<div class="admin__head"><button class="icon-btn" id="ad-close">✕</button><h2>لوحة الإدارة</h2></div>' +
      '<div class="admin__body">' +
        '<div class="admin__tabs">' +
          '<button class="admin__tab" data-t="stats">إحصائيات</button>' +
          '<button class="admin__tab" data-t="settings">إعدادات التطبيق</button>' +
          '<button class="admin__tab" data-t="users">المستخدمين</button>' +
          '<button class="admin__tab" data-t="reports">البلاغات</button>' +
          '<button class="admin__tab" data-t="broadcast">إشعار جماعي</button>' +
        '</div><div id="ad-body"></div>' +
      '</div>';
    el.classList.remove('hidden');
    $('#ad-close').onclick = function () { el.remove(); };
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
            return '<div style="flex:1;text-align:center"><div style="height:' + Math.round((d.c / max) * 90) + 'px;background:var(--brand);border-radius:8px 8px 3px 3px;min-height:4px"></div>' +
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
          $('#us-list').innerHTML = '<table class="tbl"><tr><th>الاسم</th><th>اليوزر</th><th>الحالة</th><th></th></tr>' +
            r.users.map(function (u) {
              return '<tr><td>' + esc(u.name) + (u.role === 'admin' ? ' <span class="pill pill--on">أدمن</span>' : '') + '</td>' +
                '<td style="color:var(--muted)">@' + esc(u.username) + '</td>' +
                '<td>' + (u.banned ? '<span class="pill pill--off">محظور</span>' : '<span class="pill pill--on">نشط</span>') + '</td>' +
                '<td style="text-align:end">' + (u.role === 'admin' ? '' :
                  '<button class="btn btn--sm ' + (u.banned ? 'btn--ghost' : 'btn--danger') + '" data-ban="' + u.id + '" data-v="' + (u.banned ? '0' : '1') + '">' + (u.banned ? 'فك الحظر' : 'حظر') + '</button>' +
                  ' <button class="btn btn--ghost btn--sm" data-admin="' + u.id + '" data-v="1">أدمن</button>') + '</td></tr>';
            }).join('') + '</table>';
        });
      }
      $('#us-go').onclick = loadUsers;
      $('#us-q').onkeydown = function (e) { if (e.key === 'Enter') loadUsers(); };
      loadUsers();
      $('#us-list').onclick = function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-ban')) {
          api('/api/admin/users/' + b.getAttribute('data-ban') + '/ban', { body: { banned: b.getAttribute('data-v') === '1' } })
            .then(function () { loadUsers(); toast('تم'); });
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
            (x.status === 'open' ? '<button class="btn btn--ghost btn--sm" data-res="' + x.id + '" style="margin-top:6px">تم الحل</button>' : '') +
            '</div>';
        }).join('') : '<p style="color:var(--muted);font-size:13px">مفيش بلاغات</p>') + '</div>';
        body.onclick = function (e) {
          var b = e.target.closest('[data-res]'); if (!b) return;
          api('/api/admin/reports/' + b.getAttribute('data-res'), { body: { status: 'resolved' } }).then(renderAdmin);
        };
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
  function subscribePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    navigator.serviceWorker.register('/sw.js').then(function (reg) {
      return api('/api/push/key').then(function (r) {
        if (!r.key) return;
        var key = r.key.replace(/-/g, '+').replace(/_/g, '/');
        var raw = atob(key + '==='.slice((key.length + 3) % 4));
        var arr = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: arr }).then(function (sub) {
          return api('/api/push/subscribe', { body: sub.toJSON() });
        });
      });
    }).catch(function () { });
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
    $('#btn-new').onclick = newChatSheet;
    $('#fab-new').onclick = newChatSheet;
    $('#empty-new').onclick = newChatSheet;
    $('#btn-menu').onclick = profileSheet;
    $('#btn-back').onclick = function () {
      $('#app').classList.remove('has-conv');
    };
    $('#btn-conv-menu').onclick = convMenu;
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
      var menu = e.target.closest('[data-menu]');
      if (menu) return messageMenu(Number(menu.getAttribute('data-menu')));
      var img = e.target.closest('img[data-full]');
      if (img) return openModal('<img src="' + esc(img.getAttribute('data-full')) + '" style="width:100%;border-radius:14px">');
      var bubble = e.target.closest('.msg');
      if (bubble && e.detail === 1 && window.innerWidth < 720) {
        // ضغطة على الرسالة بتفتح الخيارات على الموبايل
      }
    };
    $('#messages').addEventListener('contextmenu', function (e) {
      var bubble = e.target.closest('[data-msg]');
      if (!bubble) return;
      e.preventDefault();
      messageMenu(Number(bubble.getAttribute('data-msg')));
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
    openModal('<h3>بحث</h3><input id="gs-q" type="search" placeholder="دور على رسالة أو شخص…" style="width:100%;border:1.5px solid var(--line);border-radius:13px;padding:11px 14px;font-size:14.5px;background:var(--bg-2);outline:none">' +
      '<div id="gs-res" style="margin-top:12px"></div>');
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
        api('/api/chats', { body: { type: 'direct', memberIds: [Number(u.getAttribute('data-go-user'))] } }).then(function (r) {
          closeModal(); loadChats().then(function () { openChat(r.chat.id); });
        });
      } else if (c) {
        closeModal(); openChat(c.getAttribute('data-go-chat'));
      }
    };
  }

  /* ---------- تشغيل ---------- */
  function init() {
    var cached = null;
    try { cached = JSON.parse(localStorage.getItem('cfg') || 'null'); } catch (e) { }
    if (cached) applyConfig(cached);
    wire();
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
