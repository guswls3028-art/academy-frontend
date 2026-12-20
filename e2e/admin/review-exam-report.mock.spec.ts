import { expect, test, type Page } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { createLocalJwt } from "../helpers/localAuthApiStubs";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const tenant = "jeongseongwon-lab";
const studentUrl = "/student/exams/83/result";
const teacherUrl = "/workspace/lectures/81/sessions/82/exams?examId=83&examTab=results";
const exam = { id: 83, title: "QA 실전 시험", exam_type: "regular", grading_mode: "choice", max_score: 100, pass_score: 65,
  total_questions: 2, is_active: true, sessions: [82], status: "OPEN", student_results_published: true };
const session = { id: 82, lecture: 81, title: "QA 차시", order: 2, session_type: "REGULAR", date: "2026-12-01" };
const lecture = { id: 81, title: "QA 강의", name: "QA", is_active: true, subject: "ENGLISH" };
const cohort = { count: 4, rate: 75 };

async function install(page: Page, role: "student" | "teacher", hostname?: string) {
  const token = createLocalJwt(tenant);
  const origin = await installPreviewOrigin(page, base, hostname, { token, role });
  let version = 0, label = "", enabled = false, conflict = true, failRead = true;
  let published = true, reports = 0;
  await page.addInitScript(({ token, code }) => {
    localStorage.setItem("access", token); localStorage.setItem("refresh", token); localStorage.setItem("tenant_code", code);
  }, { token, code: tenant });
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({ tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} });
    if (path === "/core/me/") return json({ id: 12, username: "qa-viewer", name: "QA", tenantRole: role, linkedStudents: [], is_staff: role === "teacher", must_change_password: false });
    if (path === "/student/me/") return json({ id: 12, name: "QA 학생", ps_number: "QA" });
    if (path === "/student/results/me/exams/83/") return json({ exam_id: 83, student_results_published: published, total_score: 50, max_score: 100, is_pass: false, items: [], answers_visible: false });
    if (path === "/lectures/lectures/81/") return json(lecture);
    if (path === "/lectures/lectures/") return json([lecture]);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === "/lectures/sessions/82/") return json(session);
    if (path === "/lectures/sessions/82/schedules/") return json({ version: "qa", schedules: [], roster: [], unassigned_enrollment_ids: [] });
    if (path === "/results/admin/sessions/82/exams/") return json([{ exam_id: exam.id, title: exam.title, allow_retake: false, max_attempts: 1 }]);
    if (path === "/results/admin/sessions/82/exams/summary/") return json({ exams: [{ exam_id: exam.id, title: exam.title, max_score: 100, participant_count: 1 }] });
    if (path === "/exams/") return json({ results: [exam], count: 1 });
    if (path === "/exams/83/") return json(exam);
    if (path === "/exams/83/enrollments/") return json({ items: [], selected_ids: [84] });
    if (path === "/exams/83/questions/" || path === "/exams/83/assets/") return json([]);
    if (path === "/exams/83/lecture-assignments/") return json({ assignments: [], total_selected_count: 1 });
    if (path === "/results/admin/exams/83/results/") return json([{ enrollment_id: 84, student_name: "QA 학생", final_score: 50, ranking_score: 50, result_status: "DONE" }]);
    if (path === "/results/admin/exams/83/questions/") return json([]);
    if (path === "/results/admin/exams/83/manual-grading/") return json({ exam_id: 83, grading_mode: "choice",
      manual_grading_method: "score", questions: [{ id: 901, number: 1, kind: "choice", score: 10 }], rows: [] });
    if (path === "/results/admin/exams/83/analysis-insights/") return json({ trends: [], score_summary: { distribution_counts: [0, 0, 1, 0, 0] }, scored_count: 0 });
    if (path === "/results/admin/exams/83/review-report/settings/") {
      expect(role).toBe("teacher");
      if (req.method() === "PUT") {
        const body = req.postDataJSON();
        if (conflict) { conflict = false; version++; return json({ detail: "다른 곳에서 설정을 변경했습니다." }, 409); }
        expect(body.version).toBe(version); label = body.questions[0].label; enabled = body.enabled; version++;
      }
      return json({ version, enabled, questions: [{ id: 901, number: 1, points: 10, label }] });
    }
    if (path.includes("/review-report/")) {
      expect(path).toBe(role === "teacher" ? "/results/admin/exams/83/review-report/84/" : "/results/me/exams/83/review-report/");
      reports++;
      if (failRead) return json({ detail: "QA 조회 지연" }, 503);
      return json({ status: "ready", student_name: "QA 학생", lecture: lecture.title, school: "QA 학교", exam: exam.title,
        rounds: [{number:1,complete:false},{number:2,complete:true}], trends: [1, 2].map(n => ({ exam_id: n, round: n, title: `QA 시험 ${n}`, score: 50, max_score: 100, rate: 50, class: cohort, school: { count: null, rate: null } })),
        questions: [{ number: 1, label: label || "어법", points: 10, correct: false, class: cohort, school: { count: null, rate: null } }],
        types: [{ label: label || "어법", attempted: 1, correct: 0, cumulative_correct: 1, cumulative_attempted: 2 }] });
    }
    if (["/lectures/sections/", "/enrollments/", "/enrollments/session-enrollments/", "/staffs/currently-working/"].includes(path)) return json([]);
    return json({ results: [], count: 0 });
  });
  return { origin, restore: () => { failRead = false; }, hide: () => { published = false; }, reports: () => reports };
}

test.use({ serviceWorkers: "block" });
for (const width of [1366, 390]) {
  for (const role of ["teacher", "student"] as const) {
    test(`@jsw-real-exam-report ${role} 확정 회차·문항 분석과 인쇄 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 850 });
      const fixture = await install(page, role);
      const url = fixture.origin + (role === "teacher" ? teacherUrl : studentUrl);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      const panel = page.getByRole("region", { name: "실모 분석표" });
      const open = () => panel.getByRole("button", { name: role === "teacher" ? "실모 분석표" : "내 실모 분석표", exact: true }).click();
      await open();
      if (role === "teacher") {
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        const label = panel.getByLabel("1번 유형");
        await label.fill("구문 해석");
        await panel.getByRole("checkbox").check();
        await panel.getByRole("button", { name: "유형 설정 저장" }).click();
        await expect(panel.getByRole("alert")).toContainText("다른 곳에서");
        await expect(label).toHaveValue("구문 해석");
        await panel.getByRole("button", { name: "내 입력을 버리고 최신 설정 불러오기" }).click();
        await expect(label).toHaveValue("");
        await label.fill("구문 해석");
        await panel.getByRole("checkbox").check();
        await panel.getByRole("button", { name: "유형 설정 저장" }).click();
        await expect(panel).toContainText("분석표 설정을 저장했습니다.");
        await page.reload(); await open();
        await panel.getByRole("button", { name: "문항 유형 설정" }).click();
        await expect(panel.getByLabel("1번 유형")).toHaveValue("구문 해석");
        await expect(panel.getByRole("checkbox")).toBeChecked();
        await panel.getByLabel("분석할 학생").selectOption("84");
      }
      await expect(panel.getByRole("alert")).toContainText("실모 분석표를 불러오지 못했습니다.");
      fixture.restore();
      await panel.getByRole("button", { name: "분석표 다시 불러오기" }).click();
      const report = panel.getByRole("article", { name: "개인 실모 분석표" });
      await expect(report).toContainText("QA 학생 · QA 실전 시험");
      await expect(report.getByLabel("1회차 · 미응시")).toBeVisible();
      await expect(report.getByLabel("2회차 · 응시 · 최근")).toBeVisible();
      await expect(report).toContainText(/집중 복습 유형.*누적 오답 1\/2문항/);
      await expect(report.getByRole("row", { name: /2차시/ })).toContainText("75% (4명)");
      await expect(report.getByRole("row", { name: /1번/ })).toContainText(role === "teacher" ? "구문 해석" : "어법");
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.evaluate(() => { window.print = () => {}; });
      await panel.getByRole("button", { name: "실모 분석표 인쇄·PDF 저장" }).click();
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("article", { name: "개인 실모 분석표" })).toHaveCount(1);
      if (width === 1366) {
        const pdf = await page.pdf({ format: "A4", printBackground: true, path: testInfo.outputPath("synthetic-exam-report.pdf") });
        expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
      }
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      if (role === "student") {
        fixture.hide(); await page.reload();
        await expect(page.getByText("성적 공개 전입니다.")).toBeVisible();
        await expect(panel).toHaveCount(0);
      }
    });
  }
}

test("@jsw-real-exam-report 일반 호스트에는 분석표와 추가 API가 없다", async ({ page }) => {
  const fixture = await install(page, "student", new URL(base).host);
  await page.goto(fixture.origin + studentUrl);
  await expect(page.getByText("50 / 100점", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "실모 분석표" })).toHaveCount(0);
  expect(fixture.reports()).toBe(0);
});
