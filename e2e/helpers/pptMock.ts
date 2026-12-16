import type { Page, Route } from "@playwright/test";
import { installLocalAuthApiStubs, installTenantOneInitScript } from "./localAuthApiStubs";

const adminReadFixtures: Record<string, unknown> = {
  "/api/v1/staffs/me/": { is_authenticated: true, is_staff: true, is_superuser: true, is_payroll_manager: false },
  "/api/v1/staffs/currently-working/": [],
  "/api/v1/clinic/participants/": { count: 0, next: null, previous: null, results: [] },
  "/api/v1/community/admin/posts/": { count: 0, next: null, previous: null, results: [] },
  "/api/v1/students/registration_requests/": { count: 0, next: null, previous: null, results: [] },
  "/api/v1/submissions/submissions/pending/": [],
  "/api/v1/results/admin/teacher-dashboard-counts/": { video_failed: 0, qna_pending: 0, counsel_pending: 0, submission_pending: 0, homework_review_pending: 0, homework_review_by_homework: {} },
  "/api/v1/community/admin/reports/pending-count/": { count: 0 },
  "/api/v1/community/notifications/unread-count/": { count: 0 },
  "/api/v1/core/landing/admin/consult/": { items: [], summary: { total: 0, unread: 0 } },
  "/api/v1/media/videos/": { count: 0, next: null, previous: null, results: [] },
  "/api/v1/submissions/submissions/omr/batches/": [],
  "/api/v1/lectures/attendance/arrival-overview/": {
    generated_at: "2026-10-03T00:00:00Z", today: "2026-10-03", tomorrow: "2026-10-04",
    range_end: "2026-10-10", range_days: 7, soon_window_minutes: 60,
    summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, time_unset: 0, overdue: 0 }, items: [],
  },
};

function jwt() {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({ exp: Math.floor(Date.now() / 1000) + 3600, tenant_code: "hakwonplus", user_id: 12 })}.sig`;
}

export async function preparePptPage(page: Page) {
  await installLocalAuthApiStubs(page);
  await installTenantOneInitScript(page);
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
  }, jwt());
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "GET" && adminReadFixtures[pathname] !== undefined) {
      await route.fulfill({ json: adminReadFixtures[pathname] });
      return;
    }
    await route.fallback();
  });
}
