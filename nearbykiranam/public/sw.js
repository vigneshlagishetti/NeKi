self.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate")
    e.respondWith(
      fetch(e.request).catch(
        () =>
          new Response(
            "<title>NeKi</title><h1>You're offline</h1><p>Reconnect to check your order or pay.</p><a href='/'>Try again</a>",
            { headers: { "Content-Type": "text/html" } },
          ),
      ),
    );
});
