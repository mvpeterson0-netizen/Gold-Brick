self.addEventListener('install', () => self.skipWaiting());

async function alertBody() {
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    const reply = await fetch('/api/alert', { method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }) });
    if (reply.ok) return (await reply.json()).text;
  } catch { /* fall back to the plain line */ }
  return 'Open the game to see the wall.';
}

self.addEventListener('push', (event) => {
  event.waitUntil(alertBody().then((body) => self.registration.showNotification("It's your turn", {
    body,
    icon: '/icon-192.png',
    tag: 'turn',
    renotify: true,
  })));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow('/'))));
});
