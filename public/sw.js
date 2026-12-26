self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate")
    e.respondWith(
      fetch(e.request).catch(
        () =>
          new Response(
            "<title>NeKi</title><h1>You're offline</h1><p>Reconnect to check your order or pay.</p><a href='./'>Try again</a>",
            { headers: { "Content-Type": "text/html" } },
          ),
      ),
    );
});

self.addEventListener("push", (event) => {
  let data = {
    title: "NeKi · Order Update",
    body: "You have a new update on NearbyKiranam.",
    url: "/",
    tag: "neki-update",
    requireInteraction: false,
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    }
  } catch {
    try {
      const text = event.data?.text();
      if (text) data.body = text;
    } catch {
      // Ignore malformed payload
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/192.png",
      badge: "/192.png",
      tag: data.tag,
      renotify: true,
      requireInteraction: Boolean(data.requireInteraction),
      vibrate: [200, 100, 200],
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(
    (event.notification.data && event.notification.data.url) || "/",
    self.location.origin,
  ).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            return client.navigate(targetUrl).then(() => client.focus());
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      }),
  );
});
