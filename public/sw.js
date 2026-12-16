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

// Bundled into the worker so even the first offline launch needs no app chunks.
function offlinePage() {
  return new Response(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>인터넷 연결 확인</title>
<style>
  *{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:#f3f6fb;color:#162644;font:16px/1.65 system-ui,sans-serif;word-break:keep-all}
  main{width:min(420px,90%);padding:32px;border-radius:20px;background:white;border:1px solid #dbe4ef}
  svg{color:#2954bb}h1{font-size:22px;line-height:1.4;letter-spacing:-.035em;margin:16px 0 8px}
  p{color:#506079;margin:0 0 22px}button{font:inherit;font-weight:650;padding:11px 20px;border:0;border-radius:10px;width:100%;background:#254fb4;color:white;cursor:pointer}
  button:focus-visible{outline:3px solid #162644;outline-offset:3px}
</style></head><body><main>
<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l20 20M2 8a16 16 0 0 1 4-2m5-1a16 16 0 0 1 11 3M5 12a11 11 0 0 1 5-2m6 1 3 1M8 16a6 6 0 0 1 6-1M12 20h.01"/></svg>
<h1>인터넷 연결을 확인해 주세요</h1>
<p role="status">지금은 페이지를 불러올 수 없어요. 연결되면 이 화면에서 다시 시도해 주세요.</p>
<button type="button">다시 시도</button>
</main><script>
document.querySelector("button").onclick = function () { location.reload(); };
window.addEventListener("online", function () {
  document.querySelector("p").textContent = "다시 연결됐어요. 아래 버튼을 눌러 원래 페이지를 열어 주세요.";
});
</script></body></html>`, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate" || request.destination !== "document") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(api|assets|__app-session|version\.json)(\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(offlinePage));
});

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
