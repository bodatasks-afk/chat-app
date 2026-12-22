self.addEventListener('install', function (e) { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'محادثات', body: e.data ? e.data.text() : '' }; }
  var title = data.title || 'محادثات';
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: data.chatId ? 'chat-' + data.chatId : 'app',
    data: { chatId: data.chatId || null }
  }));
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
