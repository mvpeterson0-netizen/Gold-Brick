self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('Gold Brick', {
    body: "It's your turn. You have 24 hours.",
    icon: '/icon-192.png',
    tag: 'turn',
    renotify: true,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow('/'))));
});
