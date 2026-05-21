self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload;
  try { payload = event.data.json(); } catch { payload = { title: "Prolifier", body: event.data.text() }; }

  event.waitUntil(
    self.registration.showNotification(payload.title ?? "Prolifier", {
      body: payload.body ?? "",
      icon: payload.icon ?? "/Prolifier-Logo.png",
      badge: payload.badge ?? "/Prolifier-Logo.png",
      data: { url: payload.url ?? "/notifications" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/notifications";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && "focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return clients.openWindow(url);
    })
  );
});
