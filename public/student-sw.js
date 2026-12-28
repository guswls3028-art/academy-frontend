// Keep the same document-only offline recovery after the student opts in.
importScripts("/pwa-navigation.js");

// Never put sender, body, room identifiers or a server-provided URL on the lock screen.
self.addEventListener("push", (event) => {
  let chat = false;
  try { chat = event.data?.json()?.type === "chat-message"; } catch { /* Legacy reminder. */ }
  if (!chat) {
    event.waitUntil(self.registration.showNotification("학습 알림", {
      body: "아직 할 일이 남아 있어요. 학습 도우미에서 확인해 주세요.",
    }));
    return;
  }
  event.waitUntil((async () => {
    await self.registration.showNotification("새 메시지", {
      body: "앱에서 확인해 주세요.", tag: "academy-chat", data: { type: "chat-message" },
    });
    // Use a flag until a signed-in window can confirm the exact unread total.
    try { await self.navigator?.setAppBadge?.(); } catch { /* Optional on this device. */ }
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).pathname.startsWith("/student/")) client.postMessage({ type: "chat-message" });
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const chat = event.notification.data?.type === "chat-message";
  const destination = new URL(chat ? "/student/messages" : "/student/dashboard?assistant=pending", self.location.origin);
  event.waitUntil(self.clients.openWindow(destination.href));
});
