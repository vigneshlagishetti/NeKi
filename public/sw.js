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
  const rawUrl = (event.notification.data && event.notification.data.url) || "./";
  const targetUrl = new URL(rawUrl, self.location.origin);
  const scopePath = new URL(self.registration.scope).pathname;

  event.waitUntil(
    (async () => {
      if (targetUrl.origin === self.location.origin) {
        const clientList = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        const matching = clientList.find((c) => {
          try {
            return new URL(c.url).pathname.startsWith(scopePath);
          } catch {
            return false;
          }
        });
        if (matching) {
          try {
            matching.postMessage({ type: "neki-open", url: targetUrl.href });
          } catch {
            // Ignore postMessage failure
          }
          try {
            const currentUrl = new URL(matching.url);
            if (currentUrl.pathname === targetUrl.pathname && "focus" in matching) {
              return await matching.focus();
            }
            if ("navigate" in matching) {
              const navigated = await matching.navigate(targetUrl.href);
              const win = navigated || matching;
              if (win && "focus" in win) return await win.focus();
            }
          } catch {
            // Fallback cleanly to openWindow if focus/navigate fails in PWA
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl.href);
      }
    })(),
  );
});
