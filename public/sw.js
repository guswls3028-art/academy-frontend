// Both registrations use the same navigation policy. Never store tenant HTML,
// signed URLs, session state or API responses in Cache Storage.
const MOBILE = self.location.pathname === "/teacher-sw.js";
const IS_DEV_CONSOLE_ORIGIN = self.location.hostname === "dev.hakwonplus.com";
const HOME = MOBILE ? "/workspace/mobile" : IS_DEV_CONSOLE_ORIGIN ? "/dev/inbox" : "/landing";

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys
        .filter((key) => key.startsWith("hakwonplus-shell-")
          || /^teacher-(app-shell|api|images)-v\d+$/.test(key))
        .map((key) => caches.delete(key)));
    } finally {
      await self.clients.claim();
    }
  })());
});

importScripts("/pwa-navigation.js");

self.addEventListener("push", (event) => {
  if (!event.data) return;
  try {
    const payload = event.data.json();
    const icon = payload.icon || (MOBILE ? "/teacher-icons/icon-192.svg" : "/tenants/hakwonplus/pwa-192.png?v=20261119");
    event.waitUntil(
      self.registration.showNotification(payload.title || "학원플러스", {
        body: payload.body || "",
        icon,
        badge: payload.badge || (MOBILE ? icon : "/tenants/hakwonplus/apple-touch-icon.png?v=20261119"),
        tag: payload.tag || (MOBILE ? "teacher-notification" : "hakwonplus-notification"),
        data: { url: payload.url || HOME },
      }),
    );
  } catch {
    // Ignore malformed push data.
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(HOME, self.location.origin);
  try {
    const requested = new URL(event.notification.data?.url || HOME, self.location.origin);
    if (requested.origin === self.location.origin) target.href = requested.href;
  } catch {
    // Keep the local default.
  }
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = clients.find((item) => {
      const url = new URL(item.url);
      if (url.origin !== self.location.origin) return false;
      if (MOBILE) return /^\/(workspace\/mobile|teacher)(\/|$)/.test(url.pathname);
      return IS_DEV_CONSOLE_ORIGIN && url.pathname.startsWith("/dev");
    });
    if (!client) return self.clients.openWindow(target.href);
    await client.navigate(target.href);
    return client.focus();
  })());
});
