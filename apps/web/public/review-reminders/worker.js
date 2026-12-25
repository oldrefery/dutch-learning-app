// Push messages carry no payload. Never render remote text or open remote URLs.
self.addEventListener('push', event => {
  event.waitUntil(
    self.registration.showNotification('Time for Dutch', {
      body: 'Open De Woordenaar for a short study session.',
      tag: 'woordenaar-daily-review',
    })
  )
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow('/app/review?reminder=1'))
})
