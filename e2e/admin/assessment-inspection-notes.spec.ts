import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const LECTURE_ID = 991101;
const SESSION_ID = 991102;

function isLocalBaseUrl(url: string) {
  return /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(url);
}

function createLocalJwt() {
  const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    exp: now + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function installApi(
  page: Page,
  options: {
    emptyExamNote?: boolean;
    failCorrection?: boolean;
    failScoreRefreshAfterCorrection?: boolean;
    passedPendingOnly?: boolean;
    explicitTargetOnly?: boolean;
    failHomeworkScore?: boolean;
    homeworkNotSubmitted?: boolean;
  } = {},
) {
  const baseUrl = getBaseUrl("admin");
  test.skip(!isLocalBaseUrl(baseUrl), "검사 상태 route-mock 검증은 로컬 dev 서버 전용");
  const token = createLocalJwt();
  const corsHeaders = {
    "access-control-allow-origin": baseUrl,
    "access-control-allow-headers": "authorization,content-type,x-client,x-client-version,x-tenant-code",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,OPTIONS",
  };
  let homeworkStatus: "PENDING" | "COMPLETED" | null = null;
  let homeworkNote = "";
  let homeworkScore: number | null = null;
  let homeworkUpdatedAt: string | null = null;
  let failHomeworkScore = options.failHomeworkScore ?? false;
  let failCorrection = options.failCorrection ?? false;
  let draftChanges: unknown[] = [];
  const homeworkScoreRequests: number[] = [];
  const correctionRequests: Array<{
    source_type: "exam" | "homework";
    completed: boolean;
    note?: string;
  }> = [];
  const retakeRequests: Array<{ score: number; max_score?: number; pass_score?: number }> = [];
  let examStatus: "PENDING" | "COMPLETED" = "PENDING";
  let examNote = options.emptyExamNote ? "" : "서술형 3번 풀이 확인";
  let correctionSaved = false;
  let scoreRefreshFailures = 0;

  await page.route("**/version.json?*", async (route) => {
    await route.fulfill({ status: 404, contentType: "text/plain", body: "" });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const pathname = new URL(request.url()).pathname;
    const fulfill = (json: unknown, status = 200) => route.fulfill({
      status,
      headers: corsHeaders,
      contentType: "application/json",
      json,
    });

    if (pathname.endsWith("/token/refresh/")) {
      await fulfill({ access: token, refresh: `${token}-refresh` });
      return;
    }
    if (pathname.endsWith("/core/program/")) {
      await fulfill({
        tenantCode: "hakwonplus",
        display_name: "학원플러스 테스트",
        ui_config: { primary_color: "#2563eb" },
        feature_flags: {},
        is_active: true,
      });
      return;
    }
    if (pathname.endsWith("/core/me/")) {
      await fulfill({
        id: 12,
        username: "inspection-admin",
        name: "검사 선생님",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
      return;
    }
    if (pathname.endsWith(`/lectures/lectures/${LECTURE_ID}/`)) {
      await fulfill({
        id: LECTURE_ID,
        title: "중등 수학 심화",
        color: "#2563eb",
        chip_label: "수심",
      });
      return;
    }
    if (pathname.endsWith(`/lectures/sessions/${SESSION_ID}/`)) {
      await fulfill({
        id: SESSION_ID,
        lecture: LECTURE_ID,
        order: 4,
        title: "4차시",
        date: "2026-07-29",
      });
      return;
    }
    if (pathname.endsWith("/students/7101/")) {
      await fulfill({
        id: 7101,
        name: "서하늘 학생",
        ps_number: "S7101",
        phone: "01033334444",
        parent_phone: "01011112222",
        is_managed: true,
        tags: [],
        enrollments: [],
      });
      return;
    }
    if (pathname.endsWith("/lectures/attendance/")) {
      await fulfill({
        count: 1,
        next: null,
        previous: null,
        page_size: 500,
        results: [{
          id: 8101,
          enrollment_id: 9101,
          student_id: 7101,
          student_name: "서하늘 학생",
          status: "PRESENT",
        }],
      });
      return;
    }
    if (pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/scores/`)) {
      if (options.failScoreRefreshAfterCorrection && correctionSaved) {
        scoreRefreshFailures += 1;
        await fulfill({ detail: "일시적인 재조회 실패" }, 503);
        return;
      }
      if (options.passedPendingOnly) {
        await fulfill({
          meta: {
            session_title: "4차시",
            lecture_title: "중등 수학 심화",
            exams: [{
              exam_id: 3101,
              title: "커트라인 통과 시험",
              pass_score: 70,
              max_score: 100,
              display_order: 1,
              questions: [],
            }],
            homeworks: [],
          },
          rows: [{
            enrollment_id: 9101,
            student_id: 7101,
            student_name: "서하늘 학생",
            profile_photo_url: null,
            lecture_title: "중등 수학 심화",
            lecture_color: "#2563eb",
            lecture_chip_label: "수심",
            exams: [{
              exam_id: 3101,
              title: "커트라인 통과 시험",
              pass_score: 70,
              block: {
                score: 84,
                max_score: 100,
                passed: true,
                final_pass: true,
                achievement: "PASS",
                clinic_required: false,
                correction_status: "PENDING",
                correction_completed_at: null,
                correction_note: "오답 확인 남음",
                meta: null,
              },
              items: [],
              attempt_count: 1,
              attempts: [],
            }],
            homeworks: [],
            updated_at: "2026-07-29T16:30:00+09:00",
            clinic_required: false,
            progress_completed: false,
            progress_status: "in_progress",
            correction_pending_count: 1,
            name_highlight_followup_required: true,
          }],
        });
        return;
      }
      if (options.explicitTargetOnly) {
        await fulfill({
          meta: {
            session_title: "4차시",
            lecture_title: "중등 수학 심화",
            exams: [
              { exam_id: 3101, title: "식물의 호흡과 광합성", pass_score: 70, max_score: 100, display_order: 1, questions: [] },
              { exam_id: 3102, title: "순환", pass_score: 70, max_score: 100, display_order: 2, questions: [] },
            ],
            homeworks: [],
          },
          rows: [{
            enrollment_id: 9101,
            student_id: 7101,
            student_name: "서하늘 학생",
            exams: [{
              exam_id: 3101,
              title: "식물의 호흡과 광합성",
              pass_score: 70,
              block: { score: 85, max_score: 100, passed: true, final_pass: true, achievement: "PASS", clinic_required: false, meta: null },
              items: [],
              attempt_count: 1,
              attempts: [],
            }],
            homeworks: [],
            updated_at: "2026-07-29T16:30:00+09:00",
            clinic_required: false,
            progress_completed: true,
            progress_status: "completed",
            correction_pending_count: 0,
            name_highlight_followup_required: false,
          }],
        });
        return;
      }
      await fulfill({
        meta: {
          session_title: "4차시",
          lecture_title: "중등 수학 심화",
          lecture_id: LECTURE_ID,
          exams: [{
            exam_id: 3101,
            title: "방정식 단원평가",
            pass_score: 70,
            max_score: 100,
            display_order: 1,
            questions: [],
          }, {
            exam_id: 3102,
            title: "함수 단원평가",
            pass_score: 70,
            max_score: 100,
            display_order: 2,
            questions: [],
          }],
          homeworks: [{
            homework_id: 4101,
            title: "서술형 워크북 12~15번",
            unit: null,
            max_score: 100,
            display_order: 1,
          }],
        },
        rows: [{
          enrollment_id: 9101,
          student_id: 7101,
          student_name: "서하늘 학생",
          profile_photo_url: null,
          lecture_title: "중등 수학 심화",
          lecture_color: "#2563eb",
          lecture_chip_label: "수심",
          exams: [{
            exam_id: 3101,
            title: "방정식 단원평가",
            pass_score: 70,
            block: {
              score: 66,
              max_score: 100,
              passed: false,
              clinic_required: true,
              correction_status: examStatus,
              correction_completed_at: examStatus === "COMPLETED"
                ? "2026-07-29T16:35:00+09:00"
                : null,
              correction_note: examNote,
              meta: null,
            },
            items: [],
            attempt_count: 1,
            clinic_link_id: 5101,
            attempts: [{
              attempt_index: 1,
              score: 66,
              max_score: 100,
              pass_score: 70,
              passed: false,
              at: "2026-07-29T15:30:00+09:00",
              source: "grade",
            }],
          }, {
            exam_id: 3102,
            title: "함수 단원평가",
            pass_score: 70,
            block: {
              score: 40,
              max_score: 100,
              passed: false,
              clinic_required: false,
              correction_status: "COMPLETED",
              correction_completed_at: "2026-07-29T16:20:00+09:00",
              correction_note: "오답 확인 완료",
              meta: null,
            },
            items: [],
            attempt_count: 1,
            attempts: [],
          }],
          homeworks: [{
            homework_id: 4101,
            title: "서술형 워크북 12~15번",
            block: {
              score: homeworkScore,
              max_score: null,
              updated_at: homeworkUpdatedAt,
              passed: null,
              clinic_required: false,
              correction_status: homeworkStatus,
              correction_completed_at: homeworkStatus === "COMPLETED"
                ? "2026-07-29T16:40:00+09:00"
                : null,
              correction_note: homeworkNote,
              teacher_resolved: homeworkStatus === "COMPLETED",
              meta: options.homeworkNotSubmitted ? { status: "NOT_SUBMITTED" } : null,
            },
            attempt_count: 0,
          }],
          updated_at: "2026-07-29T16:30:00+09:00",
          clinic_required: false,
          progress_completed: false,
          progress_status: "in_progress",
          correction_pending_count: homeworkStatus === "PENDING" ? 2 : 1,
          name_highlight_followup_required: true,
        }],
      });
      return;
    }
    if (
      pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/score-correction/`)
      && request.method() === "PATCH"
    ) {
      const payload = request.postDataJSON() as {
        source_type: "exam" | "homework";
        completed: boolean;
        note?: string;
      };
      correctionRequests.push(payload);
      if (failCorrection) {
        await fulfill({
          source_id: ["점수가 입력된 항목만 상태를 바꿀 수 있습니다."],
        }, 400);
        return;
      }
      correctionSaved = true;
      if (payload.source_type === "homework") {
        homeworkStatus = payload.completed ? "COMPLETED" : "PENDING";
        homeworkNote = payload.note ?? homeworkNote;
      } else {
        examStatus = payload.completed ? "COMPLETED" : "PENDING";
        examNote = payload.note ?? examNote;
      }
      await fulfill({
        correction_status: payload.completed ? "COMPLETED" : "PENDING",
        correction_completed_at: payload.completed
          ? "2026-07-29T16:40:00+09:00"
          : null,
        correction_note: payload.note ?? "",
        correction_updated_at: "2026-07-29T16:40:00+09:00",
        teacher_resolved: payload.completed,
      });
      return;
    }
    if (pathname.endsWith("/results/admin/attempt-history/")) {
      const examId = new URL(request.url()).searchParams.get("exam_id");
      if (examId === "3101") {
        await fulfill({
          source_type: "exam",
          source_id: 3101,
          source_title: "방정식 단원평가",
          pass_score: 70,
          max_score: 100,
          attempts: [{
            attempt_index: 1,
            score: 66,
            max_score: 100,
            pass_score: 70,
            passed: false,
            at: "2026-07-29T15:30:00+09:00",
            source: "grade",
          }],
          clinic_link_id: 5101,
          resolved: false,
        });
        return;
      }
      await fulfill({
        source_type: "homework",
        source_id: 4101,
        source_title: "서술형 워크북 12~15번",
        pass_score: null,
        max_score: 100,
        attempts: [],
        clinic_link_id: null,
        resolved: null,
      });
      return;
    }
    if (
      pathname.endsWith("/progress/clinic-links/5101/submit-retake/")
      && request.method() === "POST"
    ) {
      const payload = request.postDataJSON() as {
        score: number;
        max_score?: number;
        pass_score?: number;
      };
      retakeRequests.push(payload);
      await fulfill({
        attempt_index: 2,
        score: payload.score,
        max_score: payload.max_score ?? 100,
        pass_score: payload.pass_score ?? 70,
        passed: payload.score >= (payload.pass_score ?? 70),
      });
      return;
    }
    if (pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/score-draft/`)) {
      if (request.method() === "PUT") draftChanges = request.postDataJSON().changes ?? [];
      await fulfill({ changes: draftChanges, active_editors: [], stale: false });
      return;
    }
    if (pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/score-draft/commit/`)) {
      draftChanges = [];
      await fulfill({ changes: [], active_editors: [], stale: false });
      return;
    }
    if (pathname.endsWith("/homework/scores/quick/") && request.method() === "PATCH") {
      const payload = request.postDataJSON() as { homework_id: number; enrollment_id: number; score: number };
      expect(payload).toMatchObject({ homework_id: 4101, enrollment_id: 9101 });
      homeworkScoreRequests.push(payload.score);
      if (failHomeworkScore) {
        await fulfill({ detail: "점수 저장 실패" }, 503);
        return;
      }
      homeworkScore = payload.score;
      homeworkUpdatedAt = "2026-07-29T16:45:00+09:00";
      await fulfill({ score: homeworkScore, max_score: 100, meta: { status: null }, updated_at: homeworkUpdatedAt });
      return;
    }
    if (pathname.endsWith("/results/admin/clinic-targets/")) {
      await fulfill([]);
      return;
    }
    await fulfill({ count: 0, next: null, previous: null, results: [] });
  });

  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, token);

  return {
    correctionRequests,
    retakeRequests,
    getScoreRefreshFailures: () => scoreRefreshFailures,
    homeworkScoreRequests,
    allowHomeworkScoreSave: () => { failHomeworkScore = false; },
    allowCorrectionSave: () => { failCorrection = false; },
    getHomeworkScore: () => homeworkScore,
  };
}

async function openHomeworkInspection(page: Page) {
  await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
  const drawer = page.locator(".student-scores-drawer");
  await expect(drawer).toBeVisible();
  await drawer.locator(".student-scores-drawer__hw-card")
    .getByText("서술형 워크북 12~15번", { exact: true })
    .click();
  await expect(drawer.getByRole("group", { name: "과제 완료 상태 변경" })).toBeVisible();
  return drawer;
}

test.describe("시험·과제 수동 검사 상태", () => {
  for (const width of [1366, 390]) {
    test(`@homework-accepted-cell ${width}px 미제출 과제의 교사 통과 인정과 취소를 원기록과 구분해 유지한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installApi(page, { homeworkNotSubmitted: true });
      await page.goto(`${getBaseUrl("admin")}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      const cell = page.locator('[data-score-cell="homework:9101:4101"]');
      await expect(cell).toHaveAttribute("data-achievement", "NOT_SUBMITTED");
      await expect(cell.getByText("미제출", { exact: true })).toBeVisible();
      const missingBackground = await cell.evaluate(element => getComputedStyle(element).backgroundColor);
      await page.getByRole("button", { name: "수정", exact: true }).click();
      let drawer = await openHomeworkInspection(page);
      const complete = drawer.getByRole("button", { name: "완료로 표시", exact: true });
      await expect(complete).toBeEnabled();
      await drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }).fill("제출 원기록을 보존하고 교사 통과 인정");
      await complete.click();
      await expect(complete).toHaveAttribute("aria-pressed", "true");
      await drawer.getByRole("button", { name: "학생 성적 상세 닫기 (Esc)" }).click();
      await expect(cell).toHaveAttribute("data-achievement", "REMEDIATED");
      await expect(cell.getByText("통과 인정", { exact: true })).toBeVisible();
      await expect(cell.getByText("미제출", { exact: true })).toBeVisible();
      await expect.poll(() => cell.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(missingBackground);
      expect(api.homeworkScoreRequests).toEqual([]);
      expect(api.getHomeworkScore()).toBeNull();
      await page.reload();
      await expect(cell).toHaveAttribute("data-achievement", "REMEDIATED");
      await expect(cell.getByText("통과 인정", { exact: true })).toBeVisible();
      await expect(cell.getByText("미제출", { exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      await cell.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`homework-accepted-cell-${width}.png`), animations: "disabled" });
      drawer = await openHomeworkInspection(page);
      await drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }).fill("재확인이 필요해 통과 인정 취소");
      await drawer.getByRole("button", { name: "미완료로 표시", exact: true }).click();
      await expect(drawer.getByRole("button", { name: "미완료로 표시", exact: true })).toHaveAttribute("aria-pressed", "true");
      await drawer.getByRole("button", { name: "학생 성적 상세 닫기 (Esc)" }).click();
      await expect(cell).toHaveAttribute("data-achievement", "NOT_SUBMITTED");
      await expect(cell.getByText("통과 인정", { exact: true })).toHaveCount(0);
      await page.reload();
      await expect(cell).toHaveAttribute("data-achievement", "NOT_SUBMITTED");
      expect(api.correctionRequests.map(request => request.completed)).toEqual([true, false]);
      expect(api.homeworkScoreRequests).toEqual([]);
    });
  }

  test("@homework-accepted-cell 인정 저장 실패는 미제출 표시를 유지하고 재시도로 복구한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    const api = await installApi(page, { homeworkNotSubmitted: true, failCorrection: true });
    await page.goto(`${getBaseUrl("admin")}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    const cell = page.locator('[data-score-cell="homework:9101:4101"]');
    const drawer = await openHomeworkInspection(page);
    const complete = drawer.getByRole("button", { name: "완료로 표시", exact: true });
    await drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }).fill("검사 완료 후 교사 통과 인정");
    await complete.click();
    await expect(page.getByText("점수가 입력된 항목만 상태를 바꿀 수 있습니다.", { exact: true })).toBeVisible();
    await expect(cell).toHaveAttribute("data-achievement", "NOT_SUBMITTED");
    await expect(cell.getByText("통과 인정", { exact: true })).toHaveCount(0);
    api.allowCorrectionSave();
    await complete.click();
    await expect(complete).toHaveAttribute("aria-pressed", "true");
    await drawer.getByRole("button", { name: "학생 성적 상세 닫기 (Esc)" }).click();
    await expect(cell).toHaveAttribute("data-achievement", "REMEDIATED");
    await expect(cell.getByText("통과 인정", { exact: true })).toBeVisible();
    await page.reload();
    await expect(cell.getByText("통과 인정", { exact: true })).toBeVisible();
    expect(api.homeworkScoreRequests).toEqual([]);
    expect(api.getHomeworkScore()).toBeNull();
  });

  for (const width of [1366, 390]) {
    test(`@score-correction-edit-state ${width}px 저장된 점수의 판정과 비고는 수정 모드를 마치지 않고 저장한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installApi(page);
      await page.goto(`${getBaseUrl("admin")}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await page.getByRole("button", { name: "수정", exact: true }).click();
      const finish = page.getByRole("button", { name: "점수 입력 마침", exact: true });
      await expect(finish).toBeVisible();
      const drawer = await openHomeworkInspection(page);
      const complete = drawer.getByRole("button", { name: "완료로 표시", exact: true });
      await expect(complete).toBeEnabled();
      await expect(drawer.getByRole("button", { name: "성적 발송", exact: true })).toBeDisabled();
      await drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }).fill("보완 검사 완료");
      await complete.click();
      await expect(complete).toHaveAttribute("aria-pressed", "true");
      expect(api.correctionRequests.at(-1)).toMatchObject({ source_type: "homework", completed: true, note: "보완 검사 완료" });
      await expect(finish).toBeVisible();
      const quickPass = drawer.getByRole("button", { name: "보완 필요에서 교사 통과로 변경" });
      await expect(quickPass).toBeEnabled();
      await quickPass.click();
      await expect(quickPass).toHaveCount(0);
      expect(api.correctionRequests.at(-1)).toMatchObject({ source_type: "exam", completed: true });
      expect(api.homeworkScoreRequests).toEqual([]);
      await expect.poll(() => drawer.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await complete.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`correction-during-score-edit-${width}.png`), animations: "disabled" });
      await page.reload();
      const reopened = await openHomeworkInspection(page);
      await expect(reopened.getByRole("button", { name: "완료로 표시", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(reopened.getByRole("textbox", { name: "과제 완료 상태 사유" })).toHaveValue("보완 검사 완료");
    });
  }

  test("@score-correction-edit-state 점수 저장 실패 중 판정은 차단하고 재시도 뒤 수정 모드에서 복구한다", async ({ page }) => {
    const api = await installApi(page, { failHomeworkScore: true });
    await page.goto(`${getBaseUrl("admin")}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await page.getByRole("button", { name: "수정", exact: true }).click();
    const score = page.getByRole("textbox", { name: "서하늘 학생 · 서술형 워크북 12~15번 점수 입력", exact: true });
    await score.click();
    await score.fill("64");
    await score.press("Tab");
    const drawer = await openHomeworkInspection(page);
    const complete = drawer.getByRole("button", { name: "완료로 표시", exact: true });
    await expect(complete).toBeDisabled();
    await expect(drawer.locator('.ssd-correction-control[data-source-type="homework"]').getByRole("status")
      .filter({ hasText: "점수를 먼저 저장" })).toBeVisible();
    const retry = page.getByRole("button", { name: "다시 시도", exact: true });
    await expect(retry).toBeVisible();
    expect(api.correctionRequests).toEqual([]);
    expect(api.getHomeworkScore()).toBeNull();
    await expect(score).toHaveText("64");
    api.allowHomeworkScoreSave();
    await retry.click();
    await expect(complete).toBeEnabled();
    expect(api.getHomeworkScore()).toBe(64);
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }).fill("저장 후 검사 완료");
    await complete.click();
    await expect(complete).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    const reopened = await openHomeworkInspection(page);
    await expect(reopened.getByRole("button", { name: "완료로 표시", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(api.getHomeworkScore()).toBe(64);
  });

  test("시험 카드를 펼치지 않고 오른쪽 위에서 원점수 유지 PASS를 확정한다", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await installApi(page);
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
    const drawer = page.locator(".student-scores-drawer");
    const examCard = drawer.locator(".student-scores-drawer__exam-card")
      .filter({ hasText: "방정식 단원평가" });
    await expect(examCard.getByRole("group", { name: "시험 통과 판정 변경" })).toHaveCount(0);
    const quickPass = examCard.getByRole("button", { name: "보완 필요에서 교사 통과로 변경" });
    const rawScore = examCard.locator(".student-scores-drawer__exam-score");
    await expect(rawScore).toContainText("66 / 100");
    await expect(quickPass).toBeVisible();
    await quickPass.click();

    await expect(examCard.getByRole("button", { name: "교사 통과 상태에서 보완 필요로 변경" }))
      .toBeVisible();
    await expect(rawScore).toContainText("66 / 100");
    expect(api.correctionRequests.at(-1)).toMatchObject({
      source_type: "exam",
      completed: true,
      note: "서술형 3번 풀이 확인",
    });

    await examCard.getByRole("button", { name: "교사 통과 상태에서 보완 필요로 변경" }).click();
    await expect(quickPass).toBeVisible();
    await expect.poll(() => api.correctionRequests.at(-1)).toMatchObject({
      source_type: "exam",
      completed: false,
      note: "서술형 3번 풀이 확인",
    });

    await page.reload({ waitUntil: "load" });
    await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
    const reloadedCard = page.locator(".student-scores-drawer__exam-card")
      .filter({ hasText: "방정식 단원평가" });
    await reloadedCard.getByText("방정식 단원평가", { exact: true }).click();
    await expect(reloadedCard.getByRole("textbox", { name: "시험 통과 판정 사유" }))
      .toHaveValue("서술형 3번 풀이 확인");
    expect(await drawer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });

  test("불합격 카드의 재시험 기록 추가에서 같은 원시험 2차 점수를 바로 저장한다", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const api = await installApi(page);
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
    const examCard = page.locator(".student-scores-drawer__exam-card")
      .filter({ hasText: "방정식 단원평가" });
    const addRetake = examCard.getByRole("button", { name: "재시험 기록 추가" });
    await expect(addRetake).toBeVisible();
    await addRetake.click();

    const newAttempt = examCard.locator(".ssd-attempt-card--new");
    await expect(newAttempt.getByText("2차 재시험", { exact: true })).toBeVisible();
    await newAttempt.getByPlaceholder("점수").fill("82");
    await newAttempt.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => api.retakeRequests).toEqual([{
      score: 82,
      max_score: 100,
      pass_score: 70,
    }]);
    await expect(examCard.getByText("1차 시험", { exact: true })).toBeVisible();
    await expect(examCard.getByText("66", { exact: true })).toBeVisible();
  });

  test("도움말로 통과 판정을 설명하고 사유가 없으면 저장 없이 입력으로 안내한다", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await installApi(page, { emptyExamNote: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    const studentRowName = page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]');
    await expect(studentRowName).toBeVisible({ timeout: 45_000 });
    await studentRowName.click();
    const drawer = page.locator(".student-scores-drawer");
    const examCard = drawer.locator(".student-scores-drawer__exam-card")
      .filter({ hasText: "방정식 단원평가" });
    await examCard.getByText("방정식 단원평가", { exact: true }).click();

    const help = examCard.getByRole("button", { name: "시험 통과 판정 설명" });
    await expect(examCard.getByRole("button", { name: "보완 필요에서 교사 통과로 변경" })).toHaveCount(0);
    await expect(examCard.getByRole("button", { name: "통과로 처리", exact: true })).toHaveCount(1);
    await page.setViewportSize({ width: 1366, height: 900 });
    // Position the drawer while help is closed so the pointer can cross without scrolling.
    await help.evaluate((element) => element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
    await help.hover();
    const desktopHelp = examCard.getByRole("dialog");
    await expect(desktopHelp).toContainText("시험 점수는 바뀌지 않으며");
    const triggerBox = await help.boundingBox();
    expect(triggerBox).not.toBeNull();
    const pointerX = triggerBox!.x + triggerBox!.width / 2;
    const bridgeY = triggerBox!.y - 4;
    const bridge = help.locator("..").locator(".inline-help__hover-bridge");
    expect(await bridge.evaluate((element, { x, y }) => (
      element.ownerDocument.elementFromPoint(x, y) === element
    ), { x: pointerX, y: bridgeY })).toBe(true);
    await page.mouse.move(pointerX, bridgeY);
    await expect(desktopHelp).toBeVisible();
    const popupY = await desktopHelp.evaluate(async (element, x) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      const y = element.getBoundingClientRect().bottom - 12;
      return element.contains(element.ownerDocument.elementFromPoint(x, y)) ? y : null;
    }, pointerX);
    expect(popupY).not.toBeNull();
    await page.mouse.move(pointerX, popupY!);
    await expect(desktopHelp).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(desktopHelp).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await help.click();
    const helpDialog = examCard.getByRole("dialog");
    await expect(helpDialog).toBeVisible();
    await help.click();
    await expect(helpDialog).toHaveCount(0);
    await help.click();
    await expect(helpDialog).toBeVisible();
    await helpDialog.getByRole("button", { name: "도움말 닫기" }).click();
    await expect(helpDialog).toHaveCount(0);

    const completeButton = examCard.getByRole("button", { name: "통과로 처리", exact: true });
    const note = examCard.getByRole("textbox", { name: "시험 통과 판정 사유" });
    await expect(completeButton).toBeEnabled();
    await completeButton.click();

    await expect(note).toBeFocused();
    await expect(note).toHaveAttribute("aria-invalid", "true");
    await expect(examCard.getByRole("alert")).toHaveText(
      "통과 처리 사유를 2자 이상 입력해 주세요.",
    );
    expect(api.correctionRequests).toHaveLength(0);
    expect(await drawer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await drawer.screenshot({
      path: testInfo.outputPath("assessment-completion-reason-390.png"),
    });

    await note.fill("완료");
    await completeButton.click();
    await expect(examCard.getByText("교사 통과", { exact: true }).first()).toBeVisible();
    expect(api.correctionRequests.at(-1)).toMatchObject({
      source_type: "exam",
      completed: true,
      note: "완료",
    });
    await examCard.getByText("방정식 단원평가", { exact: true }).click();
    await expect(examCard.getByRole("button", { name: "교사 통과 상태에서 보완 필요로 변경" })).toBeVisible();
    await expect(examCard.getByRole("button", { name: "통과로 처리", exact: true })).toHaveCount(0);
  });

  test("성적 패널의 학생 이름은 같은 화면 위 학생 상세로 연결된다", async ({ page }, testInfo) => {
    await installApi(page);
    const baseUrl = getBaseUrl("admin");
    const scoresUrl = `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`;
    await page.goto(scoresUrl, { waitUntil: "load", timeout: 45_000 });

    await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
    const drawer = page.locator(".student-scores-drawer");
    const studentLink = drawer.getByRole("link", { name: "서하늘 학생 학생 상세 열기" });
    await expect(studentLink).toBeVisible();
    await drawer.screenshot({ path: testInfo.outputPath("score-drawer-student-link-1366.png") });
    const hostUrl = page.url();
    await studentLink.click();

    await expect(page).toHaveURL(hostUrl);
    const overlay = page.getByTestId("student-detail-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole("heading", { name: "서하늘 학생" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-to-student-overlay-1366.png"), fullPage: false });
    await overlay.getByRole("button", { name: "닫기" }).click();
    await expect(page).toHaveURL(hostUrl);
    await expect(drawer).toBeVisible();
  });

  test("커트라인 통과 학생은 오답 보완 대기와 별개로 통과 판정한다", async ({ page }) => {
    await installApi(page, { passedPendingOnly: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    const row = page.locator('tbody tr[role="button"]').first();
    await expect(row.getByText("통과", { exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(row.getByText("검수 대기", { exact: true })).toHaveCount(0);
    await row.locator('[data-col-type="name"]').click();
    const drawer = page.locator(".student-scores-drawer");
    const pendingCorrection = drawer.getByRole("button", { name: "보완 필요에서 교사 통과로 변경", exact: true });
    await expect(pendingCorrection).toBeVisible();
    await expect(pendingCorrection).toHaveAttribute("aria-pressed", "false");
  });

  test("공유시험 비대상 시험은 학생 이수율과 클리닉 판정에 포함하지 않는다", async ({ page }) => {
    await installApi(page, { explicitTargetOnly: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    const row = page.locator('tbody tr[role="button"]').first();
    await row.locator('[data-col-type="name"]').click();
    const drawer = page.locator(".student-scores-drawer");

    await expect(drawer.getByText("1/1 이수", { exact: false })).toBeVisible();
    await expect(drawer.getByText("식물의 호흡과 광합성", { exact: true })).toBeVisible();
    await expect(drawer.getByText("순환", { exact: true })).toHaveCount(0);
    await expect(drawer.getByText("클리닉 대상", { exact: true })).toHaveCount(0);

    await page.reload({ waitUntil: "load" });
    await page.locator('tbody tr[role="button"]').first().locator('[data-col-type="name"]').click();
    await expect(page.locator(".student-scores-drawer").getByText("1/1 이수", { exact: false })).toBeVisible();
  });

  test("점수 없는 과제도 완료/미완료와 비고를 저장하고 다시 불러온다", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const api = await installApi(page);
    const baseUrl = getBaseUrl("admin");
    const url = `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`;
    await page.goto(url, { waitUntil: "load", timeout: 45_000 });

    async function saveAndVerify(button: Locator, expected: {
      source_type: "homework" | "exam";
      completed: boolean;
      note: string;
    }) {
      const before = api.correctionRequests.length;
      const path = `/results/admin/sessions/${SESSION_ID}/`;
      // The textarea already contains the draft. Observe this save and the ensuing score readback.
      const [saved, refreshed] = await Promise.all([
        page.waitForResponse(response => response.request().method() === "PATCH"
          && new URL(response.url()).pathname.endsWith(path + "score-correction/")),
        page.waitForResponse(response => api.correctionRequests.length > before
          && response.request().method() === "GET"
          && new URL(response.url()).pathname.endsWith(path + "scores/")),
        button.click(),
      ]);
      const homework = expected.source_type === "homework";
      const sourceId = homework ? 4101 : 3101;
      const block = {
        correction_status: expected.completed ? "COMPLETED" : "PENDING",
        correction_note: expected.note,
      };
      expect(saved.ok()).toBe(true);
      expect(await saved.json()).toMatchObject(block);
      expect(api.correctionRequests.slice(before)).toMatchObject([{
        enrollment_id: 9101, source_id: sourceId, ...expected,
      }]);
      expect(refreshed.ok()).toBe(true);
      const [row] = (await refreshed.json()).rows;
      expect(row.enrollment_id).toBe(9101);
      expect(homework ? row.homeworks[0] : row.exams[0]).toMatchObject({
        [homework ? "homework_id" : "exam_id"]: sourceId, block,
      });
    }

    let drawer = await openHomeworkInspection(page);
    await expect(drawer.getByText("검수 대기", { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText("방정식 단원평가", { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText("미입력", { exact: true })).toBeVisible();
    await expect(drawer.getByText("서술형 워크북 12~15번", { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText("미달 항목", { exact: true })).toBeVisible();
    await expect(drawer.getByText("함수 단원평가", { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText("점수 미입력", { exact: true })).toBeVisible();
    const note = drawer.getByRole("textbox", { name: "과제 완료 상태 사유" });
    await expect(note).toBeEnabled();
    await note.fill("연습문제 12~15번 미완료");
    await saveAndVerify(drawer.getByRole("button", { name: "미완료로 표시", exact: true }), {
      source_type: "homework",
      completed: false,
      note: "연습문제 12~15번 미완료",
    });
    await expect(drawer.getByText("교사 미완료", { exact: true }).first()).toBeVisible();
    await expect(note).toHaveValue("연습문제 12~15번 미완료");

    await note.fill("12~13번 완료, 14~15번 남음");
    await saveAndVerify(drawer.getByRole("button", { name: "비고 저장", exact: true }), {
      source_type: "homework",
      completed: false,
      note: "12~13번 완료, 14~15번 남음",
    });
    await expect(note).toHaveValue("12~13번 완료, 14~15번 남음");

    const examCard = drawer.locator(".student-scores-drawer__exam-card").filter({ hasText: "방정식 단원평가" });
    const examTitle = examCard.getByText("방정식 단원평가", { exact: true });
    await examTitle.click();
    const examNote = examCard.getByRole("textbox", { name: "시험 통과 판정 사유" });
    await expect(examNote).toHaveValue("서술형 3번 풀이 확인");
    await examNote.fill("서술형 3번 풀이와 단위를 다시 확인");
    await saveAndVerify(examCard.getByRole("button", { name: "비고 저장", exact: true }), {
      source_type: "exam",
      completed: false,
      note: "서술형 3번 풀이와 단위를 다시 확인",
    });
    await expect(examNote).toHaveValue("서술형 3번 풀이와 단위를 다시 확인");

    await page.reload({ waitUntil: "load" });
    drawer = await openHomeworkInspection(page);
    await expect(drawer.getByRole("textbox", { name: "과제 완료 상태 사유" }))
      .toHaveValue("12~13번 완료, 14~15번 남음");
    await expect(drawer.getByRole("button", { name: "미완료로 표시", exact: true })).toHaveAttribute("aria-pressed", "true");
    await examTitle.click();
    await expect(examNote).toHaveValue("서술형 3번 풀이와 단위를 다시 확인");
    await expect(examCard.getByRole("button", { name: "보완 필요로 표시", exact: true })).toHaveAttribute("aria-pressed", "true");
    await examTitle.click();
    await saveAndVerify(drawer.getByRole("button", { name: "완료로 표시", exact: true }), {
      source_type: "homework",
      completed: true,
      note: "12~13번 완료, 14~15번 남음",
    });
    await expect(drawer.getByText("교사 완료", { exact: true }).first()).toBeVisible();
    await expect(drawer.getByText("1/1 완료", { exact: false })).toBeVisible();
    await expect(drawer.getByText("미입력", { exact: true })).toHaveCount(0);
    expect(api.correctionRequests).toHaveLength(4);

    await page.screenshot({
      path: testInfo.outputPath("assessment-inspection-completed-1366.png"),
      fullPage: false,
    });
  });

  test("390px에서도 검사 상태와 비고가 가로 넘침 없이 보인다", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await installApi(page);
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    const drawer = await openHomeworkInspection(page);
    await expect(drawer.getByRole("button", { name: "미완료로 표시", exact: true })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "완료로 표시", exact: true })).toBeVisible();
    await expect(drawer.getByRole("textbox", { name: "과제 완료 상태 사유" })).toBeVisible();
    expect(await drawer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);

    await page.screenshot({
      path: testInfo.outputPath("assessment-inspection-390.png"),
      fullPage: false,
    });
  });

  test("저장 성공 뒤 재조회가 실패해도 완료 상태를 되돌리지 않는다", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const api = await installApi(page, { failScoreRefreshAfterCorrection: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    const drawer = await openHomeworkInspection(page);
    const examCard = drawer.locator(".student-scores-drawer__exam-card")
      .filter({ hasText: "방정식 단원평가" });
    await examCard.getByText("방정식 단원평가", { exact: true }).click();
    await examCard.getByRole("button", { name: "통과로 처리", exact: true }).click();

    await expect(examCard.getByText("교사 통과", { exact: true }).first()).toBeVisible();
    await expect.poll(api.getScoreRefreshFailures).toBeGreaterThan(0);
    await expect(examCard.getByText("교사 통과", { exact: true }).first()).toBeVisible();
    expect(api.correctionRequests.at(-1)).toMatchObject({
      source_type: "exam",
      completed: true,
      note: "서술형 3번 풀이 확인",
    });
  });

  test("학생 상세를 Escape로 닫고 서버 검증 사유를 그대로 안내한다", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await installApi(page, { failCorrection: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/admin/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load", timeout: 45_000 },
    );

    let drawer = await openHomeworkInspection(page);
    await drawer.getByRole("button", { name: "미완료로 표시", exact: true }).click();
    await expect(page.getByText("점수가 입력된 항목만 상태를 바꿀 수 있습니다.", { exact: true }))
      .toBeVisible();
    await expect(drawer.getByText("교사 미완료", { exact: true })).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    drawer = await openHomeworkInspection(page);
    await drawer.getByRole("button", { name: "학생 성적 상세 닫기 (Esc)" }).click();
    await expect(drawer).toBeHidden();
  });
});
