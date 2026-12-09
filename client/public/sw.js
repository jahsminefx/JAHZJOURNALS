// Service Worker for JahzJournal Web Push Notifications
self.addEventListener('push', (event) => {
    if (!event.data) return;

    try {
        const data = event.data.json();
        const title = data.title || 'JAHZJOURNALS';
        const options = {
            body: data.message || data.body || 'You have a new trading update.',
            icon: data.icon || '/logo-mark.png',
            badge: data.badge || '/logo-mark.png',
            vibrate: [200, 100, 200],
            tag: data.category || data.tag || 'jahzjournals-notification',
            renotify: true,
            requireInteraction: true,
            data: {
                url: data.url || '/dashboard',
                timestamp: data.timestamp || new Date().toISOString()
            }
        };

        event.waitUntil(self.registration.showNotification(title, options));
    } catch (err) {
        console.error('Error handling push event:', err);
    }
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const rawTarget = event.notification.data?.url || '/notifications';
    let urlToOpen = new URL('/notifications', self.location.origin).href;
    try {
        const candidate = new URL(rawTarget, self.location.origin);
        if (candidate.origin === self.location.origin) {
            urlToOpen = candidate.href;
        }
    } catch {
        // fallback to /notifications on invalid target URL
    }

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if (client.url && 'focus' in client) {
                    client.navigate(urlToOpen);
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(urlToOpen);
            }
        })
    );
});
