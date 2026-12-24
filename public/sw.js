const CACHE = 'chat-app-shell-v1';
const SHELL = ['/', '/app.css', '/app.js', '/manifest.webmanifest'];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL).catch(function () {}); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil((function () {
    return caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    });
  })().then(function () { return self.clients.claim(); }));
});

/* network-first: النسخة الجديدة دايماً الأول، والكاش للطوارئ بس */
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0 || url.pathname.indexOf('/uploads/') === 0 || url.pathname.indexOf('/media/') === 0) return;
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || caches.match('/'); });
    })
  );
});

self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data && e.data.type === 'GET_VERSION' && e.source) e.source.postMessage({ type: 'VERSION', cache: CACHE });
});

self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'محادثات', body: e.data ? e.data.text() : '' }; }
  var title = data.title || 'محادثات';
  // This push is the message arriving on this device: tell the server, so the
  // sender sees the delivered tick even with the tab closed.
  if (data.msgId) {
    e.waitUntil(fetch('/api/push/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ messageId: data.msgId })
    }).catch(function () { }));
  }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    // Tell any open tab, so the chat list and the open conversation refresh
    // without waiting for the next poll.
    for (var i = 0; i < list.length; i++) {
      try { list[i].postMessage({ pushReceived: { title: title, chatId: data.chatId || null, type: data.type || null } }); } catch (err) { }
    }
    // The page already raises its own notification when it is in front of the
    // person, so a push does not add a second one on top.
    var inFront = list.some(function (c) { return c.focused && c.visibilityState === 'visible'; });
    if (inFront) return null;
    return self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: data.chatId ? 'chat-' + data.chatId : 'app',
      data: { chatId: data.chatId || null }
    });
  }));
});
// A browser can rotate a subscription on its own (for example after a long
// idle period). Re-subscribe and hand the new one to the server.
self.addEventListener('pushsubscriptionchange', function (e) {
  e.waitUntil(fetch('/api/push/key').then(function (r) { return r.json(); }).then(function (j) {
    if (!j.key) return null;
    var key = j.key.replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(key + '==='.slice((key.length + 3) % 4));
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: arr });
  }).then(function (sub) {
    if (!sub) return null;
    return fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(sub.toJSON())
    });
  }).catch(function () { }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var chatId = e.notification.data && e.notification.data.chatId;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if ('focus' in c) { c.focus(); if (chatId) c.postMessage({ openChat: chatId }); return; }
    }
    if (self.clients.openWindow) return self.clients.openWindow('/' + (chatId ? '?chat=' + chatId : ''));
  }));
});
