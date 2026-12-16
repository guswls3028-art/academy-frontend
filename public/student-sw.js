// Student homework reminders only. Never display server payloads on a lock screen.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("과제 제출 알림", {
    body: "제출할 과제가 있어요. 학습 도우미에서 확인해 주세요.",
    tag: "student-homework",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Keep an in-progress answer, upload or video open in its own tab.
  const destination = new URL("/student/dashboard?assistant=pending", self.location.origin);
  event.waitUntil(self.clients.openWindow(destination.href));
});
