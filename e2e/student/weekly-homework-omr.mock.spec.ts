import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const tenant = "jeongseongwon-lab";

async function installStudent(page: Page, tenantCode: string, hostname?: string) {
  const token = createLocalJwt(tenantCode);
  const origin = await installPreviewOrigin(page, base, hostname, { token, role: "student" });
  await page.addInitScript(({ token, tenantCode }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", tenantCode);
  }, { token, tenantCode });
  return origin;
}

test.use({ serviceWorkers: "block" });
for (const width of [1366, 390]) {
  test(`주간지 Day 답안 직접 입력·재시도·제출본 재열람 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    const origin = await installStudent(page, tenant);
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어", title: "QA 주간지",
      week: 1, day: 2, first_number: 4, count: 3, threshold: 60, online: true, revision: "q1", due_date: "2026-12-05",
      class_assigned: 2, class_submitted: 0, class_late: 0, past_due: width === 390,
    };
    const response = {
      mode: "manual", choices: "125", correct: 2, achieved: true, photo_id: null,
      submitted_at: "2026-12-04T01:00:00Z", revision: "r1", attempt: 1, late: false,
    };
    let submitted = false;
    let failOnce = true;
    let failReport = true;
    let photoChoices = "";
    let photoRevision = "r2";
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [] } });
      if (path === "/homeworks/weekly-omr/mine/") return route.fulfill({ json: [
        { ...day, class_submitted: Number(submitted), response: photoChoices
          ? { ...response, mode: "photo", choices: photoChoices, correct: 1, achieved: false, photo_id: 202,
              attempt: 2, submitted_at: "2026-12-04T02:00:00Z", revision: photoRevision }
          : submitted ? response : null },
        { ...day, homework_id: 34, enrollment_id: 72, lecture: "고등학교 영어 독해·어법 정규 심화 수업", session_id: 52, response },
        { ...day, homework_id: 31, day: 1, title: "첫 과제", response: null },
        { ...day, homework_id: 35, week: 2, day: 1, session_id: 53, response: null },
      ] });
      if (path === "/homeworks/33/weekly-omr/submit/") {
        if (photoChoices) {
          expect(route.request().postDataJSON()).toEqual({ enrollment_id: 71, revision: "q1", choices: "125", previous_revision: "r2" });
          photoChoices = "1*-";
          photoRevision = "r3";
          return route.fulfill({ status: 409, json: { detail: "다른 답안이 저장되었습니다." } });
        }
        expect(route.request().postDataJSON()).toEqual({ enrollment_id: 71, revision: "q1", choices: "125" });
        if (failOnce) { failOnce = false; return route.fulfill({ status: 503, json: { detail: "다시 제출해 주세요." } }); }
        submitted = true;
        return route.fulfill({ status: 201, json: {} });
      }
      if (path === "/homeworks/33/weekly-omr/report/") {
        expect(new URL(route.request().url()).searchParams.get("enrollment_id")).toBe("71");
        if (failReport) return route.fulfill({ status: 503, json: { detail: "주간 분석 조회 실패" } });
        return route.fulfill({ json: { lecture: "QA 영어", week: 1, lecture_id: 1, enrollment_id: 71,
          days: [{ homework_id: 31, day: 1, title: "첫 과제", count: 2, correct: null, personal_pct: null, class_average_pct: null, class_graded: 0 },
            { homework_id: 33, day: 2, title: day.title, count: 3, correct: 2, personal_pct: 66.7, class_average_pct: 50, class_graded: 2 }],
          wrong: [{ homework_id: 33, day: 2, number: 5, question_type: "어법" }],
          types: [{ question_type: "어법", correct: 0, attempted: 1 }, { question_type: "주제", correct: 2, attempted: 2 }], weak_types: ["어법"] } });
      }
      return route.fulfill({ json: { results: [], count: 0 } });
    });
    await page.goto(`${origin}/student/submit/assignment?homeworkId=33`);
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByLabel(/답안지 전체 사진/)).toBeVisible();
    await expect(panel.locator("summary").filter({ hasText: "WEEK 1 주간지" })).toHaveCount(0);
    await expect(panel.getByText("첫 과제")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`omr-photo-${width}.png`), animations: "disabled" });
    await panel.getByLabel(/답안지 전체 사진/).setInputFiles({
      name: "이번-주-답안.jpg", mimeType: "image/jpeg", buffer: Buffer.from("mock answer"),
    });
    await expect(panel.getByText("이번-주-답안.jpg")).toBeVisible();
    await panel.getByRole("button", { name: "직접 입력" }).click();
    const submit = panel.getByRole("button", { name: width === 390 ? "Day 답안 지각 제출하기" : "Day 답안 제출하기" });
    await expect(submit).toBeDisabled();
    for (const [q, answer] of [[4,1],[5,2],[6,5]]) {
      await panel.getByRole("group", { name: `${q}번`, exact: true }).getByRole("button", { name: String(answer), exact: true }).click();
    }
    await page.screenshot({ path: testInfo.outputPath(`omr-answer-${width}.png`), animations: "disabled" });
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("다시 제출");
    await submit.click();
    await expect(panel).toContainText("2/3문항 정답 · Day 달성");
    await page.reload();
    await expect(panel).toContainText("2/3문항 정답 · Day 달성");
    await expect(panel).toContainText("우리 반 제출 1 / 2명");
    await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("주간 분석표를 불러오지 못했습니다.");
    failReport = false;
    await panel.getByRole("button", { name: "분석표 다시 불러오기" }).click();
    await expect(panel.getByRole("row", { name: /Day 1/ })).toContainText("미채점");
    await expect(panel.getByRole("row", { name: /Day 2/ })).toContainText("50%");
    await expect(panel).toContainText("Day 2 · 5번 · 어법");
    await expect(panel).toContainText("집중 복습 · 어법");
    await page.evaluate(() => { window.print = () => {}; });
    await panel.getByRole("button", { name: "주간 분석표 인쇄·PDF 저장" }).click();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("heading", { name: "주간지 학습 분석표" })).toBeVisible();
    await expect(panel).toBeHidden();
    if (width === 1366) await page.pdf({ format: "A4", printBackground: true, path: testInfo.outputPath("weekly-report-sample.pdf") });
    await page.emulateMedia({ media: "screen" });
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(panel).toBeVisible();
    photoChoices = "-2*";
    await page.reload();
    await expect(panel).toContainText("4번 무응답 · 5번 2 · 6번 복수표시");
    await panel.getByRole("button", { name: "다시 제출", exact: true }).click();
    await panel.getByRole("button", { name: "직접 입력" }).click();
    await expect(panel).toContainText("1 / 3문항 선택");
    await expect(submit).toBeDisabled();
    await expect(panel.getByRole("group", { name: "5번" }).getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
    for (const [q, answer] of [[4, 1], [6, 5]]) {
      await panel.getByRole("group", { name: `${q}번`, exact: true }).getByRole("button", { name: String(answer), exact: true }).click();
    }
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("최신 제출본");
    await expect(submit).toBeDisabled();
    await panel.getByRole("button", { name: "최신 제출본 보기" }).click();
    await expect(panel).toContainText("4번 1 · 5번 복수표시 · 6번 무응답");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "숙제" }).click();
    await expect(page).toHaveURL(`${origin}/student/submit/assignment`);
    await page.reload({ waitUntil: "domcontentloaded" });
    const weeks = panel.locator("summary").filter({ hasText: /WEEK \d+ 주간지/ });
    await expect(weeks).toHaveCount(3);
    const first = weeks.filter({ hasText: "QA 영어" }).filter({ hasText: "WEEK 1" });
    await expect(first).toContainText("제출 1 / 2");
    await expect(weeks.filter({ hasText: "심화 수업" })).toContainText("제출 1 / 1");
    await expect(weeks.filter({ hasText: "WEEK 2" })).toContainText("제출 0 / 1");
    await first.focus();
    await page.keyboard.press("Enter");
    const summaries = panel.locator("summary:visible").filter({ hasText: /DAY \d/ });
    await expect(summaries).toHaveCount(2);
    await expect(summaries.first()).toContainText("DAY 1");
    await expect(summaries.last()).toContainText("제출본 보기");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await testInfo.attach(`weekly-groups-${width}`, {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await summaries.last().click();
    await expect(panel.getByLabel("제출한 답안")).toBeVisible();
  });
}

test("학원플러스 과제 제출에는 정성원영어 주간지 조회와 답안이 없다", async ({ page }) => {
  const code = "hakwonplus";
  const origin = await installStudent(page, code, "hakwonplus.com");
  const requests: string[] = [];
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path.includes("/weekly-omr/")) requests.push(path);
    if (path === "/core/program/") return route.fulfill({ json: { tenantCode: code, display_name: "QA", is_active: true, learning_features_enabled: true, ui_config: {}, feature_flags: { jsw_academy: true } } });
    if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
    if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
    if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto(origin + "/student/submit/assignment?homeworkId=33");
  const target = page.locator('[data-guide="submit-target"]');
  await expect(target.getByText("1. 제출 대상 선택", { exact: true })).toBeVisible();
  await expect(target.getByText("제출할 미완료 과제·시험이 없습니다.", { exact: true })).toBeVisible();
  await expect(target.getByRole("status")).toContainText("이 과제는 현재 파일을 제출할 수 없습니다.");
  await expect(target.getByRole("heading", { name: "제출할 과제·시험", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "주간지 숙제 OMR" })).toHaveCount(0);
  expect(requests).toEqual([]);
});
