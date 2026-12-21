// Service Worker for JahzJournal Web Push Notifications
self.addEventListener('push', (event) => {
    if (!event.data) return;

    try {
        const data = event.data.json();
        const title = data.title || 'JAHZJOURNALS';
        const options = {
            body: data.body || data.message || 'You have a new trading update.',
            icon: data.icon || '/icon-192.png',
            badge: data.badge || '/favicon-32x32.png',
            tag: data.tag || data.category || 'jahzjournals-notification',
            renotify: Boolean(data.renotify),
            requireInteraction: Boolean(data.requireInteraction),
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
