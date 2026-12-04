import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const tenant = "jeongseongwon-lab";

test.use({ serviceWorkers: "block" });
for (const width of [1366, 390]) {
  test(`주간지 Day 답안 직접 입력·재시도·제출본 재열람 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const origin = await installPreviewOrigin(page, base);
    await page.addInitScript(({ token, tenantCode }) => {
      localStorage.setItem("access", token);
      localStorage.setItem("refresh", token);
      localStorage.setItem("tenant_code", tenantCode);
    }, { token: createLocalJwt(tenant), tenantCode: tenant });
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어", title: "QA 주간지",
      week: 1, day: 2, first_number: 4, count: 3, threshold: 60, online: true, revision: "q1", due_date: "2026-12-05",
      class_assigned: 2, class_submitted: 0,
    };
    let submitted = false;
    let failOnce = true;
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [] } });
      if (path === "/homeworks/weekly-omr/mine/") return route.fulfill({ json: [{
        ...day, class_submitted: Number(submitted), response: submitted
          ? { mode: "manual", choices: "125", correct: 2, achieved: true, photo_id: null, submitted_at: "2026-12-04T01:00:00Z", revision: "r1" } : null,
      }] });
      if (path === "/homeworks/33/weekly-omr/submit/") {
        expect(route.request().postDataJSON()).toEqual({ enrollment_id: 71, revision: "q1", choices: "125" });
        if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { detail: "다시 제출해 주세요." } }); }
        submitted = true;
        return route.fulfill({ status: 201, json: {} });
      }
      return route.fulfill({ json: { results: [], count: 0 } });
    });
    await page.goto(`${origin}/student/submit/assignment?homeworkId=33`);
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    await panel.getByRole("button", { name: "직접 입력" }).click();
    const submit = panel.getByRole("button", { name: "Day 답안 제출하기" });
    await expect(submit).toBeDisabled();
    for (const [q, answer] of [[4,1],[5,2],[6,5]]) {
      await panel.getByRole("group", { name: `${q}번`, exact: true }).getByRole("button", { name: String(answer), exact: true }).click();
    }
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("다시 제출");
    await submit.click();
    await expect(panel).toContainText("2/3문항 정답 · Day 달성");
    await page.reload();
    await expect(panel).toContainText("2/3문항 정답 · Day 달성");
    await expect(panel).toContainText("우리 반 제출 1 / 2명");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
