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
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어 독해 심화반 목요일 정규수업", title: "QA 주간지 독해 분석 및 유형별 기출 어휘 풀이",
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
      if (path === "/community/review-chat/rooms/") return route.fulfill({ json: { rooms: [] } });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [{ ...day, is_weekly_omr: true }] } });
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
        return route.fulfill({ status: 201, json: response });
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
    await expect(panel.getByText("30칸 또는 50칸 OMR 카드만 찍어 주세요. 검은 모서리 4개와 학생 전화번호가 모두 보여야 해요.")).toBeVisible();
    const due = panel.getByText("마감 2026-12-05", { exact: true });
    await expect(due).toBeVisible();
    expect(await due.evaluate(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
    await expect(page.locator('[data-guide="submit-file"]')).toHaveCount(0);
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
    await panel.getByRole("group", { name: "4번", exact: true }).getByRole("button", { name: "1", exact: true }).click();
    await expect(panel.getByText("이 탭에 임시저장됨 · 제출 전")).toBeVisible();
    await page.reload();
    await expect(panel.getByText("이 탭에 임시저장한 답안을 불러왔어요.")).toBeVisible();
    await expect(panel.getByRole("group", { name: "4번", exact: true }).getByRole("button", { name: "1", exact: true })).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "미응답 2개 · 5번으로 이동" }).click();
    await expect(panel.getByRole("group", { name: "5번", exact: true }).getByRole("button", { name: "1", exact: true })).toBeFocused();
    for (const [q, answer] of [[5,2],[6,5]]) {
      await panel.getByRole("group", { name: `${q}번`, exact: true }).getByRole("button", { name: String(answer), exact: true }).click();
    }
    await page.screenshot({ path: testInfo.outputPath(`omr-answer-${width}.png`), animations: "disabled" });
    const summary = panel.locator("summary").filter({ hasText: "QA 주간지" });
    await summary.click();
    await expect(submit).toBeHidden();
    await summary.click();
    await expect(panel).toContainText("3 / 3문항 선택");
    await expect(panel.getByText("모든 문항의 답을 선택하면 제출할 수 있어요.")).toBeHidden();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("다시 제출");
    await submit.click();
    await expect(panel).toContainText("2/3문항 정답 · Day 달성");
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("weekly-omr:")))).toEqual([]);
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

for (const width of [390, 1100, 1366]) {
  test(`주간지 분류 지연·실패 중 일반 첨부를 열지 않고 중복 사진으로 복구한다 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const origin = await installStudent(page, tenant, width === 390 ? "www.xn--oj4bo6fugp3an0c.com" : undefined);
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어", title: "영어 독해와 어법 주간지",
      week: 1, day: 2, first_number: 1, count: 3, threshold: 60, online: true, revision: "q1",
      class_assigned: 2, class_submitted: 0, class_late: 0, past_due: false, teacher_locked: false,
    };
    const photo = { id: "91", client_file_id: "prior-upload", original_filename: "원본.jpg",
      media_kind: "image", mime_type: "image/jpeg", status: "uploaded", legacy: false, position: 0 };
    const saved = { mode: "photo", photo_id: 91, attempt: 1, revision: "r1", correct: null, choices: "",
      achieved: null, submitted_at: "2026-12-04T01:00:00Z", late: false };
    let offline = true;
    let uploads = 0;
    let posts = 0;
    let release!: () => void;
    const waitForGrades = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/community/review-chat/rooms/") return route.fulfill({ json: { rooms: [] } });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "정성원영어", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [
        { ...day, is_weekly_omr: width === 1366 ? undefined : true },
        { ...day, homework_id: 34, title: "일반 독해 과제", is_weekly_omr: false },
      ] } });
      if (path === "/homeworks/weekly-omr/mine/") {
        await waitForGrades;
        if (offline) return route.fulfill({ status: 503, json: { detail: "주간지 연결 실패" } });
        return route.fulfill({ json: [{ ...day, response: posts ? saved : null, class_submitted: posts }] });
      }
      if (path === "/submissions/submissions/homework/33/media/") {
        if (request.method() === "GET") return route.fulfill({ json: {
          files: [width === 390 && !uploads ? { ...photo, status: "failed" } : photo],
        } });
        uploads++;
        expect(request.postDataBuffer()?.toString()).toContain('name="submission_kind"\r\n\r\nweekly_omr');
        return route.fulfill({ json: { ...photo, deduplicated: width !== 390 } });
      }
      if (path === "/homeworks/33/weekly-omr/submit/") {
        expect(request.postDataJSON()).toEqual({ enrollment_id: 71, revision: "q1", photo_id: 91 });
        posts++;
        offline = true;
        return route.fulfill({ status: 201, json: saved });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto(origin + "/student/submit/assignment?homeworkId=33", { waitUntil: "domcontentloaded" });
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    const target = page.locator('[data-guide="submit-target"]');
    const file = page.locator('[data-guide="submit-file"]');
    await expect(target.getByRole("button", { name: /일반 독해 과제/ })).toBeVisible();
    await expect(target).not.toContainText(day.title);
    await expect(file).toHaveCount(0);
    release();
    await expect(panel.getByRole("alert")).toContainText("불러오지 못했습니다");
    await expect(file).toHaveCount(0);
    expect(uploads).toBe(0);
    offline = false;
    await panel.getByRole("button", { name: "새로고침" }).click();
    await panel.getByLabel("답안지 전체 사진").setInputFiles({
      name: "같은사진.jpg", mimeType: "image/jpeg", buffer: Buffer.from("same photo"),
    });
    await panel.getByRole("checkbox", { name: "선생님께 사진 제출" }).check();
    await expect(file).toHaveCount(0);
    await panel.getByRole("button", { name: "Day 답안 제출하기" }).click();
    await expect(panel).toContainText("채점 전 · 선생님이 사진을 확인합니다");
    await expect(panel.getByRole("alert")).toContainText("불러오지 못했습니다");
    offline = false;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(panel).toContainText("1차 제출 · 제출 완료");
    expect([uploads, posts]).toEqual([1, 1]);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await testInfo.attach(`weekly-recovery-${width}`, { body: await page.screenshot(), contentType: "image/png" });
  });
}

for (const width of [390, 1366]) {
  test(`과제 선택 후 Day가 설정되면 일반 제출을 멈추고 해당 답안으로 이동한다 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const origin = await installStudent(page, tenant);
    let uploads = 0;
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어", title: "변경된 과제",
      week: 1, day: 2, first_number: 1, count: 3, threshold: 60, online: true, revision: "q2", response: null,
      class_assigned: 2, class_submitted: 0, class_late: 0, past_due: false, teacher_locked: false,
    };
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/community/review-chat/rooms/") return route.fulfill({ json: { rooms: [] } });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "정성원영어", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [{ ...day, is_weekly_omr: uploads > 0 }] } });
      if (path === "/homeworks/weekly-omr/mine/") return route.fulfill({ json: uploads ? [day] : [] });
      if (path === "/submissions/submissions/homework/33/media/") {
        if (request.method() === "GET") return route.fulfill({ json: { files: [] } });
        expect(request.postDataBuffer()?.toString()).toContain('name="submission_kind"\r\n\r\nordinary');
        uploads++;
        return route.fulfill({ status: 409, json: { code: "HOMEWORK_MEDIA_KIND_CHANGED" } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto(origin + "/student/submit/assignment?homeworkId=33");
    const workspace = page.locator('[data-guide="submit-file"]');
    const input = workspace.locator('input[type="file"]');
    await expect(input).toBeEnabled();
    await input.setInputFiles(["first.png", "second.png"].map(name => ({
      name, mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64"),
    })));
    await page.getByRole("button", { name: "파일 2개 제출하기" }).click();
    await expect(page.getByText(/주간지 과제로 변경되어/)).toBeVisible();
    await expect(workspace).toHaveCount(0);
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toHaveCount(0);
    await page.getByRole("link", { name: "주간지 답안 열기" }).click();
    await expect(page.getByLabel("답안지 전체 사진")).toBeAttached();
    await expect(page.getByRole("button", { name: "Day 답안 제출하기" })).toBeDisabled();
    expect(uploads).toBe(1);
  });
}

for (const width of [390, 1366]) {
  test(`주간지 첫 제출 충돌·전체 목록 전환·응답 유실 복구 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    const origin = await installStudent(page, tenant);
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "QA 영어", title: "모의 과제",
      week: 1, day: 1, first_number: 4, count: 3, threshold: 60, online: true, revision: "q1",
      class_assigned: 2, class_late: 0, past_due: false, teacher_locked: false,
    };
    let posts = 0;
    let offline = false;
    const first = { choices: "444", revision: "r1", correct: 0, attempt: 1, achieved: false };
    const second = { choices: "125", revision: "r2", correct: 3, attempt: 2, achieved: true };
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.replace("/api/v1", "");
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/community/review-chat/rooms/") return route.fulfill({ json: { rooms: [] } });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [{ ...day, is_weekly_omr: true }] } });
      if (path === "/homeworks/weekly-omr/mine/" && offline) return route.fulfill({ status: 503, json: { detail: "조회 중단" } });
      if (path === "/homeworks/weekly-omr/mine/") return route.fulfill({ json: [{
        ...day, class_submitted: Number(posts > 0), response: posts ? {
          ...(posts === 1 ? first : second), mode: "manual", photo_id: null, submitted_at: "2026-12-04T01:00:00Z", late: false,
        } : null,
      }] });
      if (path === "/homeworks/33/weekly-omr/submit/") {
        posts++;
        offline = posts === 2 && width === 390;
        expect(route.request().postDataJSON()).toEqual({
          enrollment_id: 71, revision: "q1", choices: "125", ...(posts > 1 ? { previous_revision: "r1" } : {}),
        });
        return route.fulfill({ status: posts === 1 ? 409 : 503, json: { detail: "제출본 확인 필요" } });
      }
      if (path === "/homeworks/33/weekly-omr/report/") return route.fulfill({ json: {
        lecture: day.lecture, week: day.week, enrollment_id: 71, wrong: [], types: [], weak_types: [],
        days: [{ ...day, correct: posts === 2 ? 3 : 0, personal_pct: posts === 2 ? 100 : 0, class_average_pct: 50, class_graded: 2 }],
      } });
      return route.fulfill({ json: { results: [], count: 0 } });
    });
    await page.goto(origin + "/student/submit/assignment?sessionId=51&homeworkId=33");
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    await panel.getByLabel("답안지 전체 사진").setInputFiles({
      name: "모의답안.jpg", mimeType: "image/jpeg", buffer: Buffer.from("synthetic"),
    });
    await page.getByRole("link", { name: "전체 목록 보기" }).click();
    await expect(panel).toContainText("WEEK 1 주간지");
    if (!(await panel.getByLabel("답안지 전체 사진").isVisible())) await panel.getByText(day.title, { exact: true }).click();
    await expect.soft(panel.getByText("모의답안.jpg")).toBeVisible();
    await panel.getByRole("button", { name: "직접 입력" }).click();
    const pick = (number: number, choice: number) => panel.getByRole("group", { name: `${number}번`, exact: true })
      .getByRole("button", { name: String(choice), exact: true });
    for (const [q, choice] of [[4, 1], [5, 2], [6, 5]]) await pick(q, choice).click();
    const submit = panel.getByRole("button", { name: "Day 답안 제출하기" });
    await submit.click();
    await expect(panel.getByRole("alert")).toContainText("최신 제출본");
    await expect(submit).toBeDisabled();
    await expect(pick(5, 2)).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "최신 제출본 보기" }).click();
    await expect(panel.getByLabel("제출한 답안")).toHaveText("4번 4 · 5번 4 · 6번 4");
    await expect(panel).toContainText("제출하지 않은 답안");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await panel.screenshot({ path: testInfo.outputPath(`jsw-student-conflict-${width}.png`), animations: "disabled" });
    await panel.getByRole("button", { name: "내 답안 이어서 작성" }).click();
    await expect(pick(6, 5)).toHaveAttribute("aria-pressed", "true");
    await panel.getByText("Week 1 주간 분석표", { exact: true }).click();
    const row = panel.getByRole("row", { name: /Day 1/ });
    await expect(row).toContainText("0/3");
    expect(posts).toBe(1);
    await submit.click();
    if (width === 390) {
      await expect(panel.getByText(/주간지 과제를 불러오지 못했습니다/)).toBeVisible({ timeout: 25_000 });
      await expect(pick(5, 2)).toHaveAttribute("aria-pressed", "true");
      offline = false;
      await panel.getByRole("button", { name: "새로고침", exact: true }).click();
    }
    await expect(panel).toContainText("3/3문항 정답 · Day 달성");
    await expect(row).toContainText("3/3");
    await expect(panel.getByLabel("제출한 답안")).toHaveText("4번 1 · 5번 2 · 6번 5");
    expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.includes("weekly-omr:")))).toEqual([]);
    await page.reload();
    await panel.getByText(day.title, { exact: true }).click();
    await expect(panel).toContainText("2차 제출");
    expect(posts).toBe(2);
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

// Independent synthetic 20 + 20 + 10 card. No student photos or printed material.
async function weeklyPhoto(page: Page, kind: "clean" | "mixed" | "damaged" | "cropped" | "short" | "wrongPhone", portrait: boolean) {
  const jpg = await page.evaluate(({ kind, portrait }) => {
    const canvas = document.createElement("canvas");
    canvas.width = portrait ? 980 : 1380;
    canvas.height = portrait ? 1380 : 980;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((portrait ? -Math.PI / 2 : 0) + .037);
    ctx.translate(-845, -706);
    ctx.fillStyle = "black";
    for (const x of [207, 1484]) for (const y of [268, 1145]) {
      if (kind === "cropped" && x === 207 && y === 268) continue;
      ctx.fillRect(x, y, x === 207 ? 33 : -33, y === 268 ? 16 : -16);
      ctx.fillRect(x, y, x === 207 ? 16 : -16, y === 268 ? 33 : -33);
    }
    for (const x of [607, 629, 651, 672, 694, 778, 800, 821, 843, 864, 946, 969, 992, 1015, 1039]) {
      if (x < 900 || (kind !== "short" && kind !== "damaged")) ctx.fillRect(x - 6, 301, 12, 15);
    }
    ctx.lineWidth = 2;
    ctx.strokeRect(558, 387, 150, 723);
    ctx.strokeRect(728, 387, 150, kind === "short" ? 380 : 723);
    if (kind !== "short") ctx.strokeRect(898, 385, 150, 375);
    if (kind === "wrongPhone" || kind === "short") {
      [297, 324, 350, 377, 426, 452, 478, 504].forEach((x, i) => {
        ctx.beginPath();
        ctx.arc(x, 785 + (kind === "wrongPhone" ? 1 : i) * 33.75, 6, 0, 2 * Math.PI);
        ctx.fill();
      });
    }
    ctx.strokeStyle = "#b4b4b4";
    ctx.lineWidth = 1;
    for (let q = 0; q < (kind === "short" ? 30 : 50); q++) {
      const cx = 607 + 170 * Math.floor(q / 20);
      const y = 437 + 34.65 * (q % 20) - (q >= 40 ? 2 : 0);
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.arc(cx + 21.6 * i, y, 6, 0, 2 * Math.PI);
        ctx.stroke();
        if (kind === "mixed" && q === 39) continue;
        if (i === (3 * q + Math.floor(q / 7)) % 5 || (kind === "mixed" && q === 40 && i === 3)) ctx.fill();
      }
    }
    return canvas.toDataURL("image/jpeg", .85);
  }, { kind, portrait });
  return { name: kind + ".jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpg.split(",")[1], "base64") };
}

for (const width of [390, 1100, 1366]) {
  test(`주간지 사진 자동 채점 · 판독 실패 복구와 사진 없는 제출·재조회 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    const origin = await installStudent(page, tenant);
    const day = {
      homework_id: 33, enrollment_id: 71, session_id: 51, lecture: "영어 독해", title: "주간지 변형 문제",
      week: 1, day: 2, first_number: width === 1366 ? 38 : 1, count: width === 1366 ? 7 : width === 390 ? 50 : 30,
      threshold: 60, online: true, revision: "q1", class_assigned: 2, class_late: 0, past_due: false, teacher_locked: false,
    };
    const answers = Array.from({ length: 50 }, (_, i) => String(1 + (3 * i + Math.floor(i / 7)) % 5));
    const choices = answers.slice(day.first_number - 1, day.first_number - 1 + day.count).join("");
    let writes = 0;
    const saved = { mode: "manual", choices, correct: day.count - 1, achieved: true, photo_id: null,
      submitted_at: "2026-12-04T01:00:00Z", revision: "r1", attempt: 1, late: false };
    await page.route("**/api/v1/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace("/api/v1", "");
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/students/me/activity/") return route.fulfill({ status: 204 });
      if (request.method() !== "GET") {
        writes++;
        expect(path).toBe("/homeworks/33/weekly-omr/submit/");
        expect(request.postDataJSON()).toEqual({ enrollment_id: 71, revision: "q1", choices });
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === "/community/review-chat/rooms/") return route.fulfill({ json: { rooms: [] } });
      if (path === "/core/program/") return route.fulfill({ json: { tenantCode: tenant, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {} } });
      if (path === "/core/me/") return route.fulfill({ json: { id: 12, username: "qa-student", name: "QA", tenantRole: "student", linkedStudents: [], is_staff: false, must_change_password: false } });
      if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA", phone: "01001234567" } });
      if (path === "/student/grades/") return route.fulfill({ json: { exams: [], homeworks: [{ ...day, is_weekly_omr: true }] } });
      if (path === "/homeworks/weekly-omr/mine/") return route.fulfill({ json: [{ ...day, class_submitted: writes, response: writes ? saved : null }] });
      return route.fulfill({ json: { files: [], results: [], count: 0 } });
    });
    await page.goto(origin + "/student/submit/assignment?homeworkId=33", { waitUntil: "domcontentloaded" });
    const panel = page.getByRole("region", { name: "주간지 숙제 OMR" });
    const submit = panel.getByRole("button", { name: "Day 답안 제출하기" });
    const photo = panel.getByLabel("답안지 전체 사진");
    const preview = panel.getByLabel("사진에서 읽은 답안");
    await expect(panel.getByRole("button", { name: "사진 자동 채점" })).toHaveAttribute("aria-pressed", "true");
    await photo.setInputFiles(await weeklyPhoto(page, width === 390 ? "cropped" : "damaged", width === 390));
    await expect(panel.getByRole("alert")).toContainText("다시 찍어");
    await expect(submit).toBeDisabled();
    await photo.setInputFiles(await weeklyPhoto(page, "wrongPhone", width === 390));
    await expect(panel.getByRole("alert")).toContainText("내 전화번호와 달라요");
    await expect(submit).toBeDisabled();
    if (width === 1100) {
      await photo.setInputFiles(await weeklyPhoto(page, "short", true));
      await expect(submit).toBeEnabled();
      await expect(panel.getByRole("alert")).toHaveCount(0);
    } else {
      await photo.setInputFiles(await weeklyPhoto(page, "mixed", width === 390));
      await expect(panel.getByRole("alert")).toContainText("전화번호 뒤 8자리");
      await expect(preview).toContainText("40번 ?");
      await expect(preview).toContainText("41번 ?");
      await expect(submit).toBeDisabled();
      for (const n of [40, 41]) await panel.getByRole("group", { name: n + "번", exact: true })
        .getByRole("button", { name: answers[n - 1], exact: true }).click();
      await expect(submit).toBeEnabled();
      if (width === 390) await photo.setInputFiles(await weeklyPhoto(page, "clean", true));
    }
    const check = width === 1100 ? 29 : 41;
    await expect(panel.getByText("제출하면 답안만 저장하고 바로 채점해요.")).toBeVisible();
    await expect(preview.getByRole("listitem")).toHaveCount(day.count);
    await expect(preview).toContainText(check + "번 " + answers[check - 1]);
    expect(writes).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel.screenshot({ path: testInfo.outputPath(`weekly-auto-${width}.png`), animations: "disabled" });
    await submit.click();
    await expect(panel).toContainText(`${day.count - 1}/${day.count}문항 정답 · Day 달성`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(panel.getByLabel("제출한 답안")).toContainText(check + "번 " + answers[check - 1]);
    expect(writes).toBe(1);
  });
}
