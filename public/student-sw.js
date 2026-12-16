// Keep the same document-only offline recovery after the student opts in.
importScripts("/pwa-navigation.js");

// Student reminders only. Never display server payloads on a lock screen.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("학습 알림", {
    body: "아직 할 일이 남아 있어요. 학습 도우미에서 확인해 주세요.",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Keep an in-progress answer, upload or video open in its own tab.
  const destination = new URL("/student/dashboard?assistant=pending", self.location.origin);
  event.waitUntil(self.clients.openWindow(destination.href));
});
