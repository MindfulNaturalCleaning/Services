// Shows quote request notifications on staff phones. They're sent by the
// Google script through Firebase Cloud Messaging as data messages:
// { title, body, url, tag }. Tapping one opens the quote requests page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = { data: { body: event.data ? event.data.text() : '' } };
  }
  const data = payload.data || {};
  const note = payload.notification || {};
  const title = data.title || note.title || 'Mindful Natural Cleaning';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || note.body || '',
    icon: 'img/apple-touch-icon.png',
    tag: data.tag || undefined,
    data: { url: data.url || './manager.html' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || './manager.html', self.registration.scope).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = open.find((c) => c.url.startsWith(self.registration.scope));
    if (client) {
      await client.focus();
      if ('navigate' in client) return client.navigate(url);
      return undefined;
    }
    return self.clients.openWindow(url);
  })());
});
