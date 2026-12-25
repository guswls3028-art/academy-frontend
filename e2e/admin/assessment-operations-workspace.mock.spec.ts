import { verifySelectiveReminder, verifyStudentPushSchedule } from "../helpers/studentPushScheduleMock";
import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import type { Locator, Page, Route } from "@playwright/test";
import type { ManualGradeSheet } from "../../src/app_admin/domains/results/api/manualExamGrading";
import type { AdminExamResultRow } from "../../src/app_admin/domains/results/types/results.types";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { waitForRenderSettled } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const LECTURE_ID = 9970;
const SESSION_ID = 9971;
const EXAM_ID = 9972;
const examQuestions = [
  { id: 1, sheet: 1, number: 1, question_kind: "choice", score: 50 },
  { id: 2, sheet: 1, number: 2, question_kind: "essay", score: 50 },
] as const;

async function expectAssessmentHeaderActionLayout(page: Page) {
  const buttons = page.locator(".assessment-detail-header__actions")
    .locator(":scope > button, :scope > div > button");
  await expect(buttons).toHaveCount(3);
  await expect.poll(() => buttons.evaluateAll((elements) => {
    const metrics = elements.map((button) => {
      const box = button.getBoundingClientRect();
      const group = button.closest(".assessment-detail-header__actions")!.getBoundingClientRect();
      const style = getComputedStyle(button);
      const label = button.querySelector(".ds-button__label")!;
      const icon = button.querySelector("svg")!;
      return {
        size: [Math.round(box.height), style.paddingLeft, style.paddingRight, style.fontSize,
          Math.round(icon.getBoundingClientRect().width)],
        touchTarget: box.height >= 44 && box.width >= 44,
        contained: box.left >= group.left - 1 && box.right <= group.right + 1,
        labelFits: label.scrollWidth <= label.clientWidth + 1 && getComputedStyle(label).whiteSpace === "nowrap",
      };
    });
    return {
      sameSize: metrics.every(({ size }) => JSON.stringify(size) === JSON.stringify(metrics[0].size)),
      touchTargets: metrics.every(({ touchTarget }) => touchTarget),
      contained: metrics.every(({ contained }) => contained),
      labelsFit: metrics.every(({ labelFits }) => labelFits),
    };
  })).toEqual({ sameSize: true, touchTargets: true, contained: true, labelsFit: true });
}

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

type MockState = {
  exam: Record<string, unknown>;
  examPatchPayloads: Array<Record<string, unknown>>;
  examPatchFailure?: { status: number; body: unknown };
  selectedEnrollmentIds: number[];
  recalculations?: number;
  failRecalculation?: boolean;
  answerKeyPresent?: boolean;
  failExamRead?: boolean;
  examReadGate?: Promise<void>;
  examReadCount?: number;
  examResult?: AdminExamResultRow;
  questionReadGate?: Promise<void>;
  questionReadStarted?: boolean;
  failQuestionRead?: boolean;
  secondExam?: Record<string, unknown>;
  templateSaves?: Array<Record<string, unknown>>;
  pdfUploads?: number;
  savedAnswers?: Record<string, string>;
  answerWrites?: number;
  failAnswerWrite?: boolean;
};

const session = {
  id: SESSION_ID,
  lecture: LECTURE_ID,
  title: "3차시",
  display_label: "3차시",
  order: 3,
  regular_order: 3,
  session_type: "REGULAR",
  date: "2026-08-03",
  section: null,
};

async function installApi(page: Page, state: MockState) {
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (path === `/exams/${EXAM_ID}/save-as-template/` && method === "POST") {
      state.templateSaves ??= [];
      state.templateSaves.push(request.postDataJSON());
      state.exam = { ...state.exam, template_exam_id: 9990 };
      return json(state.exam);
    }
    if (path === `/exams/${EXAM_ID}/structure/ensure/` && method === "POST") {
      return json(state.exam);
    }
    if (path === "/exams/pdf-extract/" && method === "POST") {
      state.pdfUploads = (state.pdfUploads ?? 0) + 1;
      return json({ status: "source_saved", message: "원본 저장 완료" });
    }
    if (state.secondExam && path === `/exams/${EXAM_ID + 1}/`) return json(state.secondExam);
    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스",
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 12,
        username: "admin",
        name: "관리자",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
    }
    if (path === `/lectures/lectures/${LECTURE_ID}/`) {
      return json({
        id: LECTURE_ID,
        title: "고1 Hyper 정규반",
        name: "김준혁",
        subject: "수학",
        is_active: true,
      });
    }
    if (path === "/lectures/lectures/") {
      return json([{ id: LECTURE_ID, title: "고1 Hyper 정규반", is_active: true }]);
    }
    if (path === "/lectures/sessions/") return json([session]);
    if (path === `/lectures/sessions/${SESSION_ID}/`) return json(session);
    if (path === `/lectures/sessions/${SESSION_ID}/schedules/` && method === "GET") {
      return json({
        version: `assessment-session-${SESSION_ID}-unconfigured`,
        schedules: [], roster: [], unassigned_enrollment_ids: [],
      });
    }
    if (path === "/lectures/sections/") return json([]);
    if (path === `/results/admin/sessions/${SESSION_ID}/exams/`) {
      return json([{
        exam_id: EXAM_ID,
        title: state.exam.title,
        open_at: state.exam.open_at,
        close_at: state.exam.close_at,
        allow_retake: state.exam.allow_retake,
        max_attempts: state.exam.max_attempts,
      }, ...(state.secondExam ? [{ exam_id: EXAM_ID + 1, title: state.secondExam.title }] : [])]);
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/exams/summary/`) {
      return json({
        exams: [{
          exam_id: EXAM_ID,
          title: state.exam.title,
          max_score: state.exam.max_score,
          participant_count: 0,
        }],
      });
    }
    if (path === "/homeworks/") return json({ count: 0, results: [] });
    if (path === `/exams/${EXAM_ID}/` && method === "PATCH") {
      const expectedUpdatedAt = request.headers()["x-expected-updated-at"];
      if (!expectedUpdatedAt) {
        return json({ detail: "수정 기준 시각이 필요합니다." }, 428);
      }
      if (expectedUpdatedAt !== state.exam.updated_at) {
        return json({
          detail: "다른 화면에서 변경된 시험입니다.",
          code: "stale_resource",
          current_updated_at: state.exam.updated_at,
        }, 409);
      }
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.examPatchPayloads.push(payload);
      if (state.examPatchFailure) {
        return json(state.examPatchFailure.body, state.examPatchFailure.status);
      }
      state.exam = { ...state.exam, ...payload, updated_at: "2026-08-03T01:00:00Z" };
      return json(state.exam);
    }
    if (path === `/exams/${EXAM_ID}/recalculate/` && method === "POST") {
      state.recalculations = (state.recalculations ?? 0) + 1;
      return json({ exam_id: EXAM_ID, total: 2, graded: state.failRecalculation ? 1 : 2, skipped: 0,
        failed: state.failRecalculation ? [{ submission_id: 601, status: "done", detail: "fixture failure" }] : [] });
    }
    if (path === `/exams/${EXAM_ID}/`) {
      state.examReadCount = (state.examReadCount ?? 0) + 1;
      if (state.examReadGate) await state.examReadGate;
      return state.failExamRead ? json({ detail: "시험 설정 조회 실패" }, 503) : json(state.exam);
    }
    if (path === `/exams/${EXAM_ID}/questions/`) {
      if (request.method() === "GET") state.questionReadStarted = true;
      if (state.questionReadGate) await state.questionReadGate;
      return state.failQuestionRead ? json({ detail: "문항 조회 실패" }, 503) : json(examQuestions);
    }
    if (state.secondExam && path === `/exams/${EXAM_ID + 1}/questions/`) {
      return json(examQuestions);
    }
    if (state.examResult && path === `/results/admin/exams/${EXAM_ID}/analysis-insights/`) {
      return json({ scored_count: 1, recommended_cutoff: 85, below_recommended_count: 0, trends: [], trend_threshold_pp: 10,
        score_summary: { average: 85, median: 85, top_ten_average: 85, highest: 85, std_dev: 0, std_rate: 0,
          unscored_count: 0, pass_criterion_count: 1, pass_count: 1, remediated_count: 0, distribution_counts: [0, 0, 0, 0, 1] } });
    }
    if (state.examResult && path === `/results/admin/exams/${EXAM_ID}/questions/`) {
      return json([{ question_id: 1, question_number: 1, attempts: 1, correct: 1, avg_score: 5, accuracy: 1 }]);
    }
    if (state.examResult && path === `/results/admin/exams/${EXAM_ID}/results/`) {
      return json([state.examResult]);
    }
    if (state.examResult && path === `/results/admin/exams/${EXAM_ID}/enrollments/${state.examResult.enrollment_id}/`) {
      return json({
        ...state.examResult, total_score: state.examResult.exam_score, max_score: 100, attempt_id: 1,
        edit_state: { can_edit: false },
        items: [
          { question_id: 1, question_number: 1, answer: "1", score: 50, max_score: 50, is_correct: true },
          { question_id: 2, question_number: 2, answer: "풀이", score: 35, max_score: 50, is_correct: false },
        ],
      });
    }
    const manualExam = path === `/results/admin/exams/${EXAM_ID}/manual-grading/`
      ? state.exam
      : path === `/results/admin/exams/${EXAM_ID + 1}/manual-grading/` ? state.secondExam : undefined;
    if (manualExam && method === "GET") {
      const gradingMode = manualExam.grading_mode === "written" ? "written"
        : manualExam.grading_mode === "mixed" ? "mixed" : "choice";
      const manualMethod = manualExam.manual_grading_method === "correctness" ? "correctness" : "score";
      const questions: ManualGradeSheet["questions"] = examQuestions.map((question) => {
        const editable = gradingMode === "written" || (gradingMode === "mixed" && question.question_kind === "essay");
        return {
          question_id: question.id, number: question.number, kind: question.question_kind,
          max_score: question.score, editable, entry_method: editable ? manualMethod : "omr",
        };
      });
      const sheet: ManualGradeSheet = {
        exam_id: Number(manualExam.id), exam_title: String(manualExam.title),
        grading_mode: gradingMode, manual_grading_method: manualMethod,
        has_manual_questions: questions.some((question) => question.editable),
        exam_max_score: Number(manualExam.max_score), question_score_total: 100,
        score_adjustment_total: 0, questions, rows: [],
      };
      return json(sheet);
    }
    if (path === `/exams/${EXAM_ID}/explanations/`) return json([]);
    if (path === "/exams/answer-keys/9980/" && method === "PUT") {
      state.answerWrites = (state.answerWrites ?? 0) + 1;
      if (state.failAnswerWrite) return json({ detail: "정답 저장에 실패했습니다. 다시 시도해 주세요." }, 400);
      state.savedAnswers = (request.postDataJSON() as { answers: Record<string, string> }).answers;
      return json({ id: 9980, exam: EXAM_ID, answers: state.savedAnswers });
    }
    if (path === "/exams/answer-keys/" && method === "GET") {
      return json(state.answerKeyPresent === false ? [] : [{
        id: 9980,
        exam: EXAM_ID,
        answers: state.savedAnswers ?? { "1": "1" },
        created_at: "2026-08-02T00:00:00Z",
        updated_at: "2026-08-02T00:00:00Z",
      }]);
    }
    if (path === `/exams/${EXAM_ID}/assets/`) return json([]);
    if (path === `/exams/${EXAM_ID}/enrollments/` && method === "PUT") {
      const payload = request.postDataJSON() as { enrollment_ids?: number[] };
      state.selectedEnrollmentIds = payload.enrollment_ids ?? [];
      return json({ selected_count: state.selectedEnrollmentIds.length });
    }
    if (path === `/exams/${EXAM_ID}/enrollments/`) {
      const selected = new Set(state.selectedEnrollmentIds);
      return json({
        exam_id: EXAM_ID,
        session_id: SESSION_ID,
        items: [
          { enrollment_id: 601, student_name: "김민준", school: "한빛고", grade: 1, is_selected: selected.has(601) },
          { enrollment_id: 602, student_name: "이서윤", school: "한빛고", grade: 1, is_selected: selected.has(602) },
        ],
      });
    }
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/enrollments/" || path === "/enrollments/session-enrollments/") return json([]);
    return json({ count: 0, results: [] });
  });
}

async function openExamRoute(page: Page, state: MockState, search: string) {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "평가 운영 워크스페이스 route-mock 검증은 로컬 dev 서버 전용");
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  await installApi(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams${search}`,
    { waitUntil: "domcontentloaded", timeout: 45_000 },
  );
}

async function openExam(page: Page, state: MockState, initialFailure = false) {
  await openExamRoute(page, state, `?assessment=exam%3A${EXAM_ID}`);
  await waitForRenderSettled(page, { timeout: 30_000 });
  if (initialFailure) return;
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible({ timeout: 30_000 });
  const settings = page.locator("#assessment-policy > details");
  await expect(settings).not.toHaveAttribute("open", "");
  await expect(settings.locator(":scope > summary")).toContainText("설정 변경");
  await settings.locator(":scope > summary").click();
}

function examResultState(essayNumbering: "continuous" | "separate"): MockState {
  return {
    exam: {
      id: EXAM_ID, title: "중간 점검", exam_type: "regular", is_active: true,
      grading_mode: "mixed", manual_grading_method: "score",
      choice_question_count: 1, essay_numbering: essayNumbering, pass_score: 85, max_score: 100,
    },
    examPatchPayloads: [], selectedEnrollmentIds: [601],
    examResult: {
      enrollment_id: 601, student_name: "김민준", exam_score: 85, final_score: 85,
      ranking_score: 85, exam_max_score: 100, rank: 1, cohort_size: 1,
      result_status: "DONE", submission_status: "DONE", passed: true, achievement: "PASS",
    },
    failQuestionRead: true,
  };
}

for (const width of [1366, 390]) {
  test(`차시 시험에서 여러 반 시험 공유와 귀가 기준 저장·재조회 (${width}px)`, async ({ page }, testInfo) => {
    const state = recoveryExamState();
    await page.setViewportSize({ width, height: 900 });
    await openExamRoute(page, state, `?examId=${EXAM_ID}`);

    // Keep the session shell on its normal routes. Only the sharing panel's
    // lecture choices, sessions, and durable per-exam assignments are mocked here.
    const lectures = [
      { id: LECTURE_ID, title: "고1 Hyper 정규반", chip_label: "고1", sessionId: SESSION_ID },
      { id: 303, title: "C학교 강의", chip_label: "심화", sessionId: 3001 },
      { id: 404, title: "D학교 강의", chip_label: "D", sessionId: 4001 },
    ];
    if (width === 1366) {
      lectures.push(
        { id: 505, title: "E학교 강의", chip_label: "기초", sessionId: 5001 },
        { id: 606, title: "F학교 강의", chip_label: "기본", sessionId: 6001 },
        { id: 707, title: "G학교 강의", chip_label: "응용", sessionId: 7001 },
      );
    }
    const scores = new Map([[SESSION_ID, 80]]);
    const writes: { session_id: number; pass_score: number }[] = [];
    await page.route(/\/lectures\/lectures\/\?is_active=true$/, route =>
      route.fulfill({ json: lectures.map(lecture => ({ ...lecture, is_active: true })) }));
    await page.route(/\/lectures\/sessions\/\?lecture=(303|404)$/, route => {
      const id = Number(new URL(route.request().url()).searchParams.get("lecture"));
      const lecture = lectures.find(item => item.id === id)!;
      return route.fulfill({ json: [{ ...session, id: lecture.sessionId, lecture: id, title: "8월 진단평가" }] });
    });
    await page.route(`**/exams/${EXAM_ID}/lecture-assignments/`, route => {
      if (route.request().method() === "POST") {
        const payload = route.request().postDataJSON();
        writes.push(payload);
        scores.set(payload.session_id, payload.pass_score);
      }
      const assignments = lectures.filter(lecture => scores.has(lecture.sessionId)).map(lecture => ({
        lecture_id: lecture.id, lecture_title: lecture.title, lecture_chip_label: lecture.chip_label,
        pass_score: scores.get(lecture.sessionId), uses_default_pass_score: lecture.id === LECTURE_ID,
        roster_count: lecture.id === LECTURE_ID ? 2 : 1, selected_count: lecture.id === LECTURE_ID ? 2 : 1,
        sessions: [{ session_id: lecture.sessionId, session_title: "8월 진단평가", session_label: "3차시" }],
      }));
      const total = assignments.reduce((sum, assignment) => sum + assignment.selected_count, 0);
      return route.fulfill({ json: { exam_id: EXAM_ID, default_pass_score: 80,
        total_roster_count: total, total_selected_count: total, assignments } });
    });

    await openAssessmentWorkAction(page, "audience", "lectures");
    await expect(page.getByRole("button", { name: "여러 반 시험 공유", exact: true })).toHaveAttribute("aria-pressed", "true");
    const panel = page.locator("#assessment-lecture-assignments");
    await expect(panel.getByRole("heading", { name: "시험을 보는 강의" })).toBeVisible();
    await panel.getByRole("button", { name: "강의 추가", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "이 시험에 강의 추가" });
    const selectSession = async (title: string, cutoff: string) => {
      const choice = dialog.getByRole("radio", { name: title, exact: true });
      await expect(dialog.locator("[data-lecture-chip-label]").filter({ hasText: title })).toBeVisible();
      await choice.click();
      await expect(choice).toBeChecked();
      await dialog.getByRole("group", { name: "시험 차시 선택" }).getByRole("checkbox", { name: /8월 진단평가/ }).check();
      await dialog.getByRole("spinbutton").fill(cutoff);
    };
    const search = dialog.getByRole("searchbox", { name: "강의 검색" });
    if (width === 1366) {
      await expect(dialog.getByRole("radio")).toHaveCount(6);
      await search.fill("심화");
      await expect(dialog.getByRole("radio")).toHaveCount(1);
      await selectSession("C학교 강의", "65");
      await expect(dialog.getByRole("button", { name: "1개 차시 연결" })).toBeEnabled();
      await search.fill("D학교");
      await search.press("Enter");
      await expect(dialog.getByRole("radio")).toHaveCount(1);
      await expect(dialog.getByRole("radio", { name: "D학교 강의", exact: true })).toBeVisible();
      expect(writes).toEqual([]);
    } else {
      await expect(search).toHaveCount(0);
      await selectSession("C학교 강의", "65");
      await dialog.getByRole("button", { name: "선택한 차시 담고 다른 강의 고르기" }).click();
    }
    await selectSession("D학교 강의", "72");
    const queued = dialog.getByRole("list", { name: "연결 예정 차시" }).getByRole("listitem");
    await expect(queued).toHaveCount(1);
    await expect(queued).toContainText("C학교 강의 · 8월 진단평가 · 귀가 기준 65점");
    expect(writes).toEqual([]);
    await expect(dialog.getByRole("button", { name: "2개 차시 연결" })).toBeEnabled();
    const dialogImage = testInfo.outputPath(`shared-lecture-picker-${width}.png`);
    await dialog.screenshot({ path: dialogImage });
    await testInfo.attach(`공유-강의-선택-${width}`, { path: dialogImage, contentType: "image/png" });
    await dialog.getByRole("button", { name: "2개 차시 연결" }).click();
    await expect(dialog).toBeHidden();
    expect(writes).toEqual([{ session_id: 3001, pass_score: 65 }, { session_id: 4001, pass_score: 72 }]);

    await page.reload();
    await openAssessmentWorkAction(page, "audience", "lectures");
    await expect(panel.getByText("3개 강의", { exact: true })).toBeVisible();
    await expect(panel.getByText("전체 강의 대상 4명", { exact: true })).toBeVisible();
    await expect(page.locator('[data-stage="audience"]')).toContainText("이 차시 응시 대상 2명");
    for (const [name, cutoff] of [["고1 Hyper 정규반", "80"], ["C학교 강의", "65"], ["D학교 강의", "72"]]) {
      await expect(panel.getByRole("spinbutton", { name: `${name} 귀가 기준 점수` })).toHaveValue(cutoff);
    }
    const audience = page.locator('[data-stage="audience"]');
    const audienceImage = testInfo.outputPath(`shared-exam-audience-${width}.png`);
    await audience.screenshot({ path: audienceImage });
    await testInfo.attach(`공유-시험-1단계-${width}`, { path: audienceImage, contentType: "image/png" });
  });
}

test("대상 미배정·원본 검수·일반 시험의 첫 단계와 수동 선택을 보존한다", async ({ page }) => {
  const state = recoveryExamState();
  state.selectedEnrollmentIds = [];
  await openExamRoute(page, state, `?examId=${EXAM_ID}`);
  await expect(page.getByTestId("assessment-step-audience")).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
  state.selectedEnrollmentIds = [601];
  state.exam.segmentation_status = "review_required";
  await page.reload();
  await expect(page.getByTestId("assessment-step-materials")).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
  state.exam.segmentation_status = "ready";
  await page.reload();
  await expect(page.getByTestId("assessment-step-submissions")).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
  await openAssessmentWorkAction(page, "policy", "settings");
  await reconnectWithStaleQuery(page);
  await expect(page.getByTestId("assessment-action-settings")).toHaveAttribute("aria-pressed", "true");
  expect(state.examPatchPayloads).toEqual([]);
});

test("OMR 복구 링크에서 문항과 정답을 바로 확인한다", async ({ page }) => {
  await openExamRoute(page, recoveryExamState(), `?exam_id=${EXAM_ID}&examTab=setup`);
  await expect(page.getByTestId("assessment-action-answers")).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "문항·답안 확인", exact: true })).toBeVisible();
});

const resultSearch = `?examId=${EXAM_ID}&examTab=results`;

function waitForExamQuestionRead(page: Page) {
  return page.waitForRequest((request) => request.method() === "GET"
    && new URL(request.url()).pathname === `/api/v1/exams/${EXAM_ID}/questions/`);
}

for (const width of [1366, 390]) {
  test(`${width}px 연속 번호의 첫 답안 상세는 문항 조회 지연과 실패 뒤에도 유지된다`, async ({ page }) => {
    const state = examResultState("continuous");
    let releaseQuestionRead!: () => void;
    state.questionReadGate = new Promise<void>((resolve) => { releaseQuestionRead = resolve; });
    await page.setViewportSize({ width, height: 900 });
    const results = page.getByRole("region", { name: "시험 학생별 결과" });
    const detail = page.getByRole("dialog").filter({ hasText: "중간 점검 답안 상세" });
    try {
      await openExamRoute(page, state, resultSearch);
      await Promise.all([
        waitForExamQuestionRead(page),
        results.getByText("김민준", { exact: true }).filter({ visible: true }).click(),
      ]);
      await expect(detail.getByText("불러오는 중…", { exact: true })).toBeVisible();
      await expect(results).toBeVisible();
    } finally {
      releaseQuestionRead();
    }
    await expect(detail.getByText("답안과 문항 정보를 불러오지 못했습니다.")).toBeVisible();
    await expect(results).toBeVisible();
    state.failQuestionRead = false;
    await detail.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(detail.getByText("김민준", { exact: true })).toBeVisible();
    await expect(detail.getByText("합격", { exact: true })).toBeVisible();
    await expect(detail.locator(".srd-read__score-val")).toHaveText("85");
  });
}

test("서술형 별도 번호 결과는 문항 조회를 기다리고 실패 시 다시 조회할 수 있다", async ({ page }) => {
  const state = examResultState("separate");
  let releaseQuestionRead!: () => void;
  state.questionReadGate = new Promise<void>((resolve) => { releaseQuestionRead = resolve; });
  try {
    // The route mock retains the request even if it arrived during page navigation.
    await openExamRoute(page, state, resultSearch);
    await expect.poll(() => state.questionReadStarted, { timeout: 30_000 }).toBe(true);
    await expect(page.getByText("채점 결과를 불러오는 중…", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toHaveCount(0);
  } finally {
    releaseQuestionRead();
  }
  await expect(page.getByText("채점 결과를 불러오지 못했습니다.", { exact: true })).toBeVisible();
  state.failQuestionRead = false;
  await page.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toBeVisible();
});

test("온라인 응시 일괄 변경에서 다른 교사가 먼저 바꾼 학생만 다시 확인한다", async ({ page }) => {
  const state = examResultState("continuous");
  state.selectedEnrollmentIds = [601, 602];
  state.failQuestionRead = false;
  await page.setViewportSize({ width: 390, height: 900 });
  await openExamRoute(page, state, `?assessment=exam%3A${EXAM_ID}`);
  let saves = 0;
  const rows = ["김민준", "이서윤"].map((student_name, i) => ({
    student_name, student_id: i + 1, enrollment_id: 601 + i, school: "한빛고", grade: 1,
    online_allowed: true, next_attempt: 1, can_change: true, reason: null, version: "v1",
  }));
  await page.route(`**/api/v1/exams/${EXAM_ID}/online-access/`, route => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON();
      if (saves++ === 0) {
        expect(body.items).toHaveLength(2);
        rows[1].version = "v2";
        rows[1].next_attempt = 2;
        return route.fulfill({ status: 409, json: { detail: "응시 상태 변경" } });
      }
      expect(body.items).toEqual([{ enrollment_id: 601, online_allowed: false, expected_version: "v1" }]);
      rows[0].online_allowed = false;
    }
    return route.fulfill({ json: { items: rows } });
  });
  await openAssessmentWorkAction(page, "audience", "students");
  const open = page.getByRole("button", { name: "온라인 응시 설정" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "온라인 응시 설정" });
  await dialog.getByRole("button", { name: "현장만 일괄 적용" }).click();
  await dialog.getByRole("button", { name: "2명 변경 확인" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await dialog.getByRole("button", { name: "2명 변경 저장" }).click();
  await dialog.getByRole("button", { name: "최신 명단 불러오기" }).click();
  await expect(dialog.getByRole("checkbox", { name: /김민준/ })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /이서윤.*2차/ })).toBeChecked();
  await dialog.getByRole("button", { name: "1명 변경 확인" }).click();
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole("button", { name: "1명 변경 저장" }).click();
  await expect(dialog).toBeHidden();
  await open.click();
  await expect(dialog.getByRole("checkbox", { name: /김민준/ })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /이서윤/ })).toBeChecked();
  expect(saves).toBe(2);
});

test("시험 준비 상태와 전체 운영 정책을 저장·재조회하고 모바일에서도 정돈된 순서를 유지한다", async ({ page }, testInfo) => {
  const state: MockState = {
    exam: {
      id: EXAM_ID,
      title: "중간 점검",
      description: "",
      subject: "",
      exam_type: "regular",
      is_active: true,
      allow_retake: false,
      max_attempts: 1,
      pass_score: 80,
      max_score: 100,
      grading_mode: "choice",
      manual_grading_method: "score",
      choice_question_count: 0,
      segmentation_status: "ready",
      source_filename: "중간점검.pdf",
      display_order: 0,
      open_at: null,
      close_at: null,
      template_exam_id: null,
      structure_owner_id: EXAM_ID,
      can_edit_structure: true,
      answer_visibility: "hidden",
      student_results_published: true,
      student_rank_published: true,
      student_cohort_size_published: true,
      created_at: "2026-08-02T00:00:00Z",
      updated_at: "2026-08-02T00:00:00Z",
    },
    examPatchPayloads: [],
    selectedEnrollmentIds: [601, 602],
    answerKeyPresent: false,
  };

  await page.setViewportSize({ width: 1366, height: 900 });
  await openExam(page, state);

  await expect(page.getByText("정답표 등록 필요", { exact: true })).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "answers");
  await expect(page.getByText("2개 문항 · 정답표 없음", { exact: true })).toBeVisible();
  state.answerKeyPresent = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();

  await expect(page.getByText("시험 운영 준비 완료", { exact: true })).toBeVisible();
  const readiness = page.locator('details[aria-label="시험 운영 준비"]');
  await expect(readiness).not.toHaveAttribute("open", "");
  await readiness.locator("summary").click();
  await expect(page.getByRole("button", { name: /대상 학생: 2명 등록/ })).toBeVisible();
  await readiness.locator("summary").click();
  await expect(page.getByText("시험 운영 설정", { exact: true })).toBeVisible();
  await expect(page.getByLabel("학생 성적 공개")).toBeChecked();
  await expect(page.getByLabel("학생 등수 공개")).toBeChecked();
  await expect(page.getByLabel("학생 응시 인원 공개")).toBeChecked();
  await page.getByTestId("student-results-visibility-control").screenshot({
    path: testInfo.outputPath("student-results-visibility-1366.png"),
  });
  const gradingGroup = page.getByRole("group", { name: "시험 채점 방식" });
  await expect(gradingGroup.getByRole("button", { name: /^OMR 자동 채점/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("assessment-primary-action").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("assessment-workspace-1366.png"),
    fullPage: true,
  });

  const workflow = page.getByRole("navigation", { name: "시험 업무 흐름" });
  const primaryAction = page.getByTestId("assessment-primary-action");
  await expect(workflow).toBeVisible();
  await expect(primaryAction).toHaveText("제출 현황 보기");
  await expectAssessmentHeaderActionLayout(page);
  await expect.poll(() => primaryAction.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expectAssessmentHeaderActionLayout(page);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
    .toBe(true);
  await page.setViewportSize({ width: 1366, height: 900 });
  await primaryAction.click();
  await expect(page.getByTestId("assessment-step-submissions")).toHaveAttribute("aria-expanded", "true");
  await expect(primaryAction).toHaveText("채점·결과 보기");
  await primaryAction.click();
  await expect(page.getByTestId("assessment-step-results")).toHaveAttribute("aria-expanded", "true");
  await openAssessmentWorkAction(page, "results", "results");
  await expect(page.getByRole("region", { name: "주관식·서술형 채점 안내" })).toContainText("서술형 1문항");
  await expect(page.getByRole("button", { name: "서술형 채점 켜고 입력하기", exact: true })).toBeVisible();
  await expect(primaryAction).toHaveText("운영 설정 보기");
  await primaryAction.click();
  await expect(page.getByTestId("assessment-step-policy")).toHaveAttribute("aria-expanded", "true");
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();

  await gradingGroup.getByRole("button", { name: /^OMR \+ 직접 채점/ }).click();
  await expect(page.getByLabel("앞쪽 선택형 문항 수")).toHaveValue("1");
  await expect(page.getByLabel("앞쪽 선택형 문항 수")).toBeDisabled();

  await page.getByLabel("합격 기준").fill("");
  await expect(page.getByRole("alert").filter({ hasText: "합격 기준을 입력해 주세요." })).toBeVisible();
  await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeDisabled();
  await page.getByLabel("합격 기준").fill("80");

  await gradingGroup.getByRole("button", { name: /^직접 정오 입력/ }).click();
  await page.getByText("응시 기간·정답 공개·재응시", { exact: false }).click();
  await page.getByLabel("응시 시작").fill("2026-08-03T09:00");
  await page.getByRole("textbox", { name: /^마감 비워/ }).fill("2026-08-03T22:00");
  await page.getByLabel("정답 공개").selectOption("after_closed");
  await page.getByLabel("학생 성적 공개").uncheck();
  await page.getByLabel("학생 등수 공개").uncheck();
  await expect(page.getByLabel("학생 응시 인원 공개")).toBeChecked();
  await page.getByLabel("재응시 허용").check();
  await page.getByLabel("최대 응시 횟수").fill("3");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();

  await expect.poll(() => state.examPatchPayloads.length).toBe(1);
  expect(state.examPatchPayloads[0]).toMatchObject({
    grading_mode: "written",
    manual_grading_method: "correctness",
    allow_retake: true,
    max_attempts: 3,
    answer_visibility: "after_closed",
    student_results_published: false,
    student_rank_published: false,
  });
  expect(state.examPatchPayloads[0]).not.toHaveProperty("student_cohort_size_published");
  expect(state.exam.student_cohort_size_published).toBe(true);
  expect(state.examPatchPayloads[0].open_at).toEqual(expect.any(String));
  expect(state.examPatchPayloads[0].close_at).toEqual(expect.any(String));

  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(
    page.getByRole("group", { name: "시험 채점 방식" }).getByRole("button", { name: /^직접 정오 입력/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("재응시 허용")).toBeChecked();
  await expect(page.getByLabel("학생 성적 공개")).not.toBeChecked();
  await expect(page.getByLabel("학생 등수 공개")).not.toBeChecked();
  await expect(page.getByLabel("학생 응시 인원 공개")).toBeChecked();
  await expect(page.getByLabel("최대 응시 횟수")).toHaveValue("3");

  await page.getByLabel("학생 응시 인원 공개").uncheck();
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect.poll(() => state.examPatchPayloads.length).toBe(2);
  expect(state.examPatchPayloads[1]).toEqual({ student_cohort_size_published: false });
  expect(state.exam.student_rank_published).toBe(false);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(page.getByLabel("학생 등수 공개")).not.toBeChecked();
  await expect(page.getByLabel("학생 응시 인원 공개")).not.toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  await expectAssessmentHeaderActionLayout(page);
  await expect(page.getByText("시험 운영 준비 완료", { exact: true })).toBeVisible();
  await expect(page.getByText("시험 운영 설정", { exact: true })).toBeVisible();
  if (await page.locator("#assessment-policy > details").getAttribute("open") === null) {
    await openAssessmentWorkAction(page, "policy", "settings");
    await page.locator("#assessment-policy > details > summary").click();
  }
  await expect(page.getByRole("navigation", { name: "시험 업무 흐름" })).toBeVisible();
  await expect.poll(() => page.getByTestId("assessment-primary-action").evaluate(
    (element) => element.getBoundingClientRect().height,
  )).toBeGreaterThanOrEqual(44);
  await page.getByTestId("student-results-visibility-control").screenshot({
    path: testInfo.outputPath("student-results-visibility-390.png"),
  });
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(hasHorizontalOverflow).toBe(false);
  await page.getByTestId("assessment-primary-action").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("assessment-workspace-390.png"),
    fullPage: true,
  });
});

test("0점 합격 기준을 저장하고 서버 필드 오류를 입력값과 함께 보존한다", async ({ page }) => {
  const state: MockState = {
    exam: {
      id: EXAM_ID,
      title: "중3 공개 시험",
      description: "",
      subject: "수학",
      exam_type: "regular",
      is_active: true,
      allow_retake: false,
      max_attempts: 1,
      pass_score: 0,
      max_score: 15,
      grading_mode: "written",
      manual_grading_method: "correctness",
      choice_question_count: 0,
      segmentation_status: "ready",
      source_filename: "",
      display_order: 0,
      open_at: null,
      close_at: null,
      template_exam_id: null,
      structure_owner_id: EXAM_ID,
      can_edit_structure: true,
      answer_visibility: "hidden",
      student_results_published: true,
      created_at: "2026-08-02T00:00:00Z",
      updated_at: "2026-08-02T00:00:00Z",
    },
    examPatchPayloads: [],
    selectedEnrollmentIds: [601, 602],
  };

  await openExam(page, state);
  await expect(page.getByLabel("합격 기준")).toHaveValue("0");
  await page.getByLabel("만점", { exact: true }).fill("16");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();

  await expect.poll(() => state.examPatchPayloads.length).toBe(1);
  expect(state.examPatchPayloads[0]).toEqual({ max_score: 16 });
  expect(state.exam.pass_score).toBe(0);
  await expect(page.getByLabel("만점", { exact: true })).toHaveValue("16");
  await openAssessmentWorkAction(page, "results", "regrade");
  await expect(page.getByRole("button", { name: "전체 재채점", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "전체 재채점", exact: true }).click();
  const regradeDialog = page.getByRole("alertdialog", { name: "시험 전체 재채점" });
  await expect(regradeDialog).toContainText("아직 저장하지 않은 변경은 반영되지 않습니다.");
  await regradeDialog.getByRole("button", { name: "재채점 실행", exact: true }).click();
  await expect.poll(() => state.recalculations).toBe(1);
  await expect(page.getByText("저장된 정답·배점 기준으로 전체 재채점을 완료했습니다.", { exact: true })).toBeVisible();
  state.failRecalculation = true;
  await page.getByRole("button", { name: "전체 재채점", exact: true }).click();
  await regradeDialog.getByRole("button", { name: "재채점 실행", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "재채점 1건" })).toContainText("실패 1건");
  state.failRecalculation = false;
  await page.getByRole("button", { name: "전체 재채점", exact: true }).click();
  await regradeDialog.getByRole("button", { name: "재채점 실행", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "재채점 2건" })).toContainText("실패 0건");

  state.examPatchFailure = {
    status: 400,
    body: { max_score: ["문항 배점 합계와 만점이 일치하지 않습니다."] },
  };
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await page.getByLabel("만점", { exact: true }).fill("17");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();

  const fieldError = page.locator("#assessment-policy").getByRole("alert");
  await expect(fieldError).toHaveText("문항 배점 합계와 만점이 일치하지 않습니다.");
  await expect(fieldError).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("만점", { exact: true })).toHaveValue("17");
  expect(state.exam.max_score).toBe(16);
});

function recoveryExamState(): MockState {
  return {
    exam: {
      id: EXAM_ID, title: "재조회 복구 평가", description: "", subject: "",
      exam_type: "regular", is_active: true, allow_retake: false, max_attempts: 1,
      pass_score: 80, max_score: 100, grading_mode: "choice", manual_grading_method: "score",
      choice_question_count: 0, segmentation_status: "ready", source_filename: "평가.pdf",
      display_order: 0, open_at: null, close_at: null, template_exam_id: null,
      structure_owner_id: EXAM_ID, can_edit_structure: true, answer_visibility: "hidden",
      created_at: "2026-08-02T00:00:00Z", updated_at: "2026-08-02T00:00:00Z",
    },
    examPatchPayloads: [],
    selectedEnrollmentIds: [601, 602],
  };
}

test("@assessment-edit OMR에서 서술형 번호 동시 수정을 복구하고 같은 시험 설정에 반영한다", async ({ page }) => {
  const state = recoveryExamState();
  await openExam(page, state);
  await openAssessmentWorkAction(page, "policy", "answers");
  await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "OMR 답안지" }) });
  await dialog.getByRole("tab", { name: "OMR 답안지" }).click();
  const numbering = dialog.getByRole("group", { name: "서술형 번호" });
  await expect(numbering.getByRole("radio", { name: "전체 순서대로 2번" })).toBeChecked();
  const separate = numbering.getByRole("radio", { name: "서술형끼리 서술형 1번" });
  state.exam.updated_at = "2026-08-03T00:59:00Z";
  await separate.click();
  await expect(dialog.getByRole("alert").filter({ hasText: "다른 화면에서 시험을 변경했습니다" })).toBeVisible();
  await expect(numbering.getByRole("radio", { name: /^전체 순서대로/ })).toBeChecked();
  await separate.click();
  await expect(dialog.getByRole("alert").filter({ hasText: "다른 화면에서 시험을 변경했습니다" })).toHaveCount(0);
  await expect.poll(() => state.exam.essay_numbering).toBe("separate");
  expect(state.examPatchPayloads).toEqual([{ essay_numbering: "separate" }]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  const policy = page.locator("#assessment-policy > details");
  await expect(policy.locator(":scope > summary")).toContainText("서술형 별도 번호");
  await policy.locator(":scope > summary").click();
  await expect(policy.getByRole("radio", { name: "서술형끼리 서술형 1번" })).toBeChecked();
});

test("@assessment-edit 상세 운영 폼의 제목 수정은 기존 응시 시각과 비활성 재응시 정책을 보존한다", async ({ page }) => {
  const state = recoveryExamState();
  state.exam = {
    ...state.exam,
    open_at: "2026-12-15T09:12:34.567+09:00",
    close_at: "2026-12-15T22:45:56.789+09:00",
    allow_retake: false,
    max_attempts: 7,
    essay_numbering: "separate",
    student_results_published: false,
    student_rank_published: false,
    student_cohort_size_published: false,
  };
  const original = { ...state.exam };
  await page.setViewportSize({ width: 1366, height: 900 });
  await openExam(page, state);
  const title = page.getByRole("textbox", { name: "시험명", exact: true });
  await title.fill("시각과 정책을 유지한 시험");
  const saved = page.waitForResponse(response => response.request().method() === "PATCH"
    && new URL(response.url()).pathname === `/api/v1/exams/${EXAM_ID}/`);
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(response.request().headers()["x-expected-updated-at"]).toBe(original.updated_at);
  expect(state.examPatchPayloads).toEqual([{ title: "시각과 정책을 유지한 시험" }]);
  await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeDisabled();
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(title).toHaveValue("시각과 정책을 유지한 시험");
  expect(state.exam).toEqual({
    ...original,
    title: "시각과 정책을 유지한 시험",
    updated_at: "2026-08-03T01:00:00Z",
  });
  await expect(page.getByLabel("학생 성적 공개")).not.toBeChecked();
  await expect(page.getByLabel("학생 등수 공개")).not.toBeChecked();
  await expect(page.getByLabel("학생 응시 인원 공개")).not.toBeChecked();
});

for (const width of [1366, 1100, 390]) {
  test(`@assessment-workspace-layout ${width}px 시험 목록과 작업 영역을 배치하고 선택을 복원한다`, async ({ page }, testInfo) => {
    const state = recoveryExamState();
    state.exam.title = "수학 기초 개념과 서술형 풀이 과정을 함께 확인하는 평가";
    state.examResult = examResultState("continuous").examResult;
    state.secondExam = { ...state.exam, id: EXAM_ID + 1, title: "다음 평가", pass_score: 65 };
    await page.setViewportSize({ width, height: 900 });
    await openExam(page, state);
    const workflow = page.getByRole("navigation", { name: "시험 업무 흐름" });
    await expect(workflow.locator("ol > li > h3 > button")).toHaveCount(5);
    await page.getByTestId("assessment-step-materials").click();
    await workflow.getByRole("button", { name: "OMR 답안지", exact: true }).click();
    const print = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "OMR 답안지", exact: true }) });
    await expect(print.getByRole("tab", { name: "OMR 답안지", exact: true })).toHaveAttribute("aria-selected", "true");
    await print.getByRole("button", { name: "취소", exact: true }).click();
    await openAssessmentWorkAction(page, "submissions", "ledger");
    await expect(page.getByRole("region", { name: "OMR 업로드 원장", exact: true })).toBeFocused();
    const shortcuts = page.getByRole("navigation", { name: "업무 바로가기", exact: true });
    if (width === 390) {
      await expect(shortcuts).toBeHidden();
      await openAssessmentWorkAction(page, "results", "analysis");
    } else {
      await shortcuts.getByRole("button", { name: "여러 반 시험 공유 바로가기", exact: true }).click();
      await expect(workflow.getByTestId("assessment-action-lectures")).toHaveAttribute("aria-pressed", "true");
      await expect(workflow.getByRole("heading", { name: "시험을 보는 강의" })).toBeVisible();
      await shortcuts.getByRole("button", { name: "채점·엑셀 바로가기", exact: true }).click();
      await expect(workflow.getByTestId("assessment-action-results")).toHaveAttribute("aria-pressed", "true");
      await expect(workflow.locator("summary").filter({ hasText: "엑셀로 채점 결과 넣기" })).toBeVisible();
      await shortcuts.getByRole("button", { name: "시험 성적 분석 바로가기", exact: true }).click();
      await expect(workflow.getByTestId("assessment-action-analysis")).toHaveAttribute("aria-pressed", "true");
    }
    const analysis = page.getByRole("region", { name: "시험 성적 분석", exact: true });
    await expect(analysis.getByRole("heading", { name: "시험 성적 분석", exact: true })).toBeVisible();
    await expect(analysis).toContainText("85.0점");
    await analysis.getByText("전체 문항 통계 보기", { exact: true }).click();
    await expect(analysis.getByRole("cell", { name: "100.0%", exact: true })).toBeVisible();
    if (width > 1000) {
      await analysis.getByRole("cell", { name: "100.0%", exact: true }).evaluate(cell =>
        cell.scrollIntoView({ block: "center", behavior: "instant" }));
      const workspace = page.locator(".session-assessment-workspace");
      await expect.poll(() => workspace.evaluate(node => node.getBoundingClientRect().top)).toBeLessThan(0);
      await expect(page.getByTestId("session-assessment-remote").getByRole("button").filter({ hasText: "다음 평가" }))
        .toBeInViewport({ ratio: 1 });
      await expect(shortcuts.getByRole("button", { name: "채점·엑셀 바로가기", exact: true })).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`exam-scrolled-analysis-${width}.png`), animations: "disabled" });
    }
    await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toBeVisible();
    await page.getByTestId("assessment-step-submissions").click();
    await expect(page.getByTestId("assessment-action-submissions")).toBeVisible();
    const row = page.getByTestId("assessment-step-submissions");
    const buttons = page.getByTestId("assessment-action-submissions");
    const rowBox = (await row.boundingBox())!;
    const actionBox = (await buttons.boundingBox())!;
    expect(actionBox.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height - 1);
    const numberBox = (await row.locator("span[aria-hidden]").first().boundingBox())!;
    expect(numberBox.x - rowBox.x).toBeLessThan(18);
    expect(actionBox.x - rowBox.x).toBeLessThan(70);
    await workflow.scrollIntoViewIfNeeded();
    await workflow.screenshot({ path: testInfo.outputPath(`exam-five-steps-${width}.png`), animations: "disabled" });
    await openAssessmentWorkAction(page, "policy", "settings");
    await page.locator("#assessment-policy > details > summary").click();
    const navigation = page.getByTestId("session-assessment-remote");
    const workspace = page.locator(".session-assessment-workspace");
    // Opening settings may scroll the workspace while the list stays sticky.
    await navigation.evaluate(element => {
      for (let parent = element.parentElement; parent; parent = parent.parentElement) parent.scrollTop = 0;
    });
    const navBox = await navigation.boundingBox();
    const workspaceBox = await workspace.boundingBox();
    if (width > 1000) {
      expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(workspaceBox!.x);
      expect(Math.abs(navBox!.y - workspaceBox!.y)).toBeLessThanOrEqual(1);
    } else {
      await expect(navigation.getByRole("combobox", { name: "시험 선택", exact: true })).toBeVisible();
      expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(workspaceBox!.y);
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await navigation.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`exam-workspace-${width}.png`), animations: "disabled" });
    const selectNext = async () => {
      if (width > 1000) await navigation.getByRole("button").filter({ hasText: "다음 평가" }).click();
      else await navigation.getByRole("combobox", { name: "시험 선택", exact: true }).selectOption(String(EXAM_ID + 1));
    };
    await page.getByLabel("합격 기준").fill("77");
    await selectNext();
    await page.getByRole("alertdialog").getByRole("button", { name: "계속 편집", exact: true }).click();
    await expect(page.getByLabel("합격 기준")).toHaveValue("77");
    if (width === 390) await expect(navigation.getByRole("combobox", { name: "시험 선택", exact: true })).toHaveValue(String(EXAM_ID));
    await selectNext();
    await page.getByRole("alertdialog").getByRole("button", { name: "저장하지 않고 이동", exact: true }).click();
    await expect(page.getByRole("heading", { name: "다음 평가", exact: true })).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(page.getByRole("heading", { name: "다음 평가", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(state.examPatchPayloads).toEqual([]);
  });
}

async function expectWrittenAnswerFits(answer: Locator) {
  await expect.poll(() => answer.evaluate((element) => ({
    vertical: element.scrollHeight <= element.clientHeight + 1,
    horizontal: element.scrollWidth <= element.clientWidth + 1,
  }))).toEqual({ vertical: true, horizontal: true });
  const row = answer.locator("xpath=ancestor::li");
  const answerBox = await answer.boundingBox();
  const rowBox = await row.boundingBox();
  expect(answerBox).not.toBeNull();
  expect(rowBox).not.toBeNull();
  expect(answerBox!.width).toBeGreaterThan(rowBox!.width - 20);
}

for (const width of [1366, 1100, 390]) {
  test(`@essay-answer ${width}px 긴 서술형 정답을 읽고 줄바꿈 편집·저장 실패 복구·재조회를 한다`, async ({ page }, testInfo) => {
    const state = recoveryExamState();
    state.exam.subject = "국어";
    const original = "낮은 곳은 D이다. 물은 높은 곳에서 낮은 곳으로 이동하므로 그림의 높이와 이동 방향을 함께 비교해야 한다. ".repeat(3).trim()
      + "\n그림에 표시된 근거를 문장으로 설명한다.";
    state.savedAnswers = { "1": "1", "2": original };
    await page.setViewportSize({ width, height: 900 });
    await openExam(page, state);
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const modal = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "저장 (총 100점)", exact: true }) });
    const answer = modal.getByRole("textbox", { name: "2번 정답", exact: true });
    await expect(answer).toHaveValue(original);
    await expectWrittenAnswerFits(answer);
    await answer.fill("짧은 답");
    const shortHeight = (await answer.boundingBox())!.height;
    await answer.fill(original);
    await expectWrittenAnswerFits(answer);
    expect((await answer.boundingBox())!.height).toBeGreaterThan(shortHeight);
    await answer.press("ControlOrMeta+End");
    await answer.press("Enter");
    await answer.pressSequentially("추가 근거");
    const edited = `${original}\n추가 근거`;
    await expect(answer).toHaveValue(edited);
    await answer.press("ArrowUp");
    await expect(answer).toBeFocused();
    expect(state.answerWrites ?? 0).toBe(0);
    await expectWrittenAnswerFits(answer);
    await answer.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`essay-answer-${width}.png`), animations: "disabled" });

    if (width === 1366) {
      await page.setViewportSize({ width: 390, height: 900 });
      await expectWrittenAnswerFits(answer);
      await page.setViewportSize({ width, height: 900 });
      await expectWrittenAnswerFits(answer);
    }

    const save = modal.getByRole("button", { name: "저장 (총 100점)", exact: true });
    state.failAnswerWrite = true;
    await save.click();
    await expect(page.getByText("정답 저장에 실패했습니다. 다시 시도해 주세요.", { exact: true })).toBeVisible();
    await expect(answer).toHaveValue(edited);
    expect(state.savedAnswers["2"]).toBe(original);
    state.failAnswerWrite = false;
    await save.click();
    await expect.poll(() => state.answerWrites).toBe(2);
    await expect.poll(() => state.savedAnswers?.["2"]).toBe(edited);
    await expect(page.getByText("저장되었습니다.", { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    await page.reload();
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible();
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    await expect(answer).toHaveValue(edited);
    await expectWrittenAnswerFits(answer);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  });
}

test("@essay-answer 수학 단답은 한 줄 숫자 입력과 저장을 유지한다", async ({ page }) => {
  const state = recoveryExamState();
  state.exam.subject = "수학";
  state.savedAnswers = { "1": "1", "2": "0" };
  await openExam(page, state);
  await openAssessmentWorkAction(page, "policy", "answers");
  await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
  const answer = page.getByRole("textbox", { name: "2번 숫자 정답", exact: true });
  await expect(answer).toHaveValue("0");
  expect(await answer.evaluate((element) => element.tagName)).toBe("INPUT");
  await answer.fill("999");
  await answer.press("Enter");
  // The shared modal handles numeric-input Enter in document capture phase.
  await expect.poll(() => state.answerWrites).toBe(1);
  const save = page.getByRole("button", { name: "저장 (총 100점)", exact: true });
  await expect.poll(() => state.savedAnswers?.["2"]).toBe("999");
  await expect(page.getByText("저장되었습니다.", { exact: true })).toBeVisible();
  await expect(save).toBeEnabled();
  await page.reload();
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "answers");
  await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
  await expect(answer).toHaveValue("999");
  await answer.fill("0");
  await save.click();
  await expect.poll(() => state.answerWrites).toBe(2);
  await expect.poll(() => state.savedAnswers?.["2"]).toBe("0");
  await expect(page.getByText("저장되었습니다.", { exact: true })).toBeVisible();
  await expect(save).toBeEnabled();
  await page.reload();
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "answers");
  await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
  await expect(answer).toHaveValue("0");
});

for (const width of [1366, 390]) {
test(`@title-edit ${width}px 시험 제목을 직접 수정하고 실패·충돌 복구와 재조회를 확인한다`, async ({ page }, testInfo) => {
  const state = recoveryExamState();
  await page.setViewportSize({ width, height: 844 });
  await openExam(page, state);
  const header = page.locator('.assessment-detail-header');
  await header.getByRole('button', { name: /제목 수정/ }).click();
  const dialog = page.getByRole('dialog', { name: '시험 제목 수정', exact: true });
  const input = dialog.getByRole('textbox', { name: '시험 제목', exact: true });
  await expect(input).toBeEnabled();
  await input.fill('');
  await expect(dialog.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
  await input.fill('지구온난화 + 엘니뇨 사회학 시험 제목 수정');
  state.examPatchFailure = { status: 400, body: { title: ['제목을 확인해 주세요.'] } };
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('제목을 확인');
  await expect(input).toHaveValue('지구온난화 + 엘니뇨 사회학 시험 제목 수정');
  state.examPatchFailure = undefined;
  state.exam = { ...state.exam, title: '다른 화면의 제목', updated_at: '2026-08-03T00:00:00Z' };
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('다른 화면에서 변경');
  await dialog.getByRole('button', { name: '최신 제목 확인', exact: true }).click();
  await expect(dialog.getByText('현재 제목: 다른 화면의 제목')).toBeVisible();
  await expect(input).toHaveValue('지구온난화 + 엘니뇨 사회학 시험 제목 수정');
  await page.screenshot({ path: testInfo.outputPath(`title-edit-exam-${width}.png`), animations: 'disabled' });
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(state.examPatchPayloads.at(-1)).toEqual({ title: '지구온난화 + 엘니뇨 사회학 시험 제목 수정' });
  await expect(header.getByRole('heading')).toHaveText('지구온난화 + 엘니뇨 사회학 시험 제목 수정');
  await page.reload();
  await expect(header.getByRole('heading')).toHaveText('지구온난화 + 엘니뇨 사회학 시험 제목 수정');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test(`@policy-recovery ${width}px 최신 시험 설정 조회 실패는 작성 중인 값을 유지하고 복구 후 다시 저장한다`, async ({ page }, testInfo) => {
  const state = recoveryExamState();
  await page.setViewportSize({ width, height: 844 });
  await openExam(page, state);
  const input = page.getByLabel("합격 기준");
  await input.fill("79");
  state.exam = { ...state.exam, pass_score: 75, updated_at: "2026-08-02T00:10:00Z" };
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "다른 화면에서 설정이 변경되었습니다" })).toBeVisible();
  state.failExamRead = true;
  await page.getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
  await expect(input).toHaveValue("79");
  await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "다시 시도", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "다시 시도", exact: true })).toBeVisible();
  await expect(input).toHaveValue("79");
  await expect.poll(async () => {
    const box = await page.getByRole("button", { name: "다시 시도", exact: true }).boundingBox();
    return Boolean(box && box.height >= 44 && box.y >= 0 && box.y + box.height <= page.viewportSize()!.height);
  }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`exam-policy-read-failure-${width}.png`), animations: "disabled" });
  state.failExamRead = false;
  const retryRead = page.getByRole("button", { name: "다시 시도", exact: true });
  await retryRead.click();
  // The draft survives a failed read. Wait for its retry before pausing the next GET.
  await expect(retryRead).toHaveCount(0);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("79");
  let releaseRead!: () => void;
  state.examReadGate = new Promise<void>(resolve => { releaseRead = resolve; });
  const readsBefore = state.examReadCount ?? 0;
  try {
    await page.getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    await expect(input).toBeDisabled();
    await expect(page.getByRole("button", { name: "최신 설정 불러오기", exact: true })).toBeDisabled();
    await expect.poll(() => state.examReadCount).toBe(readsBefore + 1);
    await expect(input).toHaveValue("79");
  } finally { state.examReadGate = undefined; releaseRead(); }
  await expect(input).toHaveValue("75");
  await expect(page.locator("#assessment-policy").getByRole("alert")).toHaveCount(0);
  await input.fill("76");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect.poll(() => state.exam.pass_score).toBe(76);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(input).toHaveValue("76");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
}

test("@policy-recovery 최초 시험 조회 실패도 재시도 후 설정을 편집·저장한다", async ({ page }) => {
  const state = recoveryExamState();
  state.failExamRead = true;
  await openExam(page, state, true);
  await expect(page.getByText("시험을 불러오지 못했습니다.", { exact: true })).toBeVisible();
  state.failExamRead = false;
  await page.getByRole("button", { name: "다시 시도", exact: true }).click();
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await page.getByLabel("합격 기준").fill("77");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect.poll(() => state.exam.pass_score).toBe(77);
});

test("미저장 시험 설정은 탭 이동 전에 확인하고 동시 수정은 덮어쓰지 않는다", async ({ page }) => {
  const state: MockState = {
    exam: {
      id: EXAM_ID,
      title: "중간 점검",
      description: "",
      subject: "",
      exam_type: "regular",
      is_active: true,
      allow_retake: false,
      max_attempts: 1,
      pass_score: 80,
      max_score: 100,
      grading_mode: "choice",
      manual_grading_method: "score",
      choice_question_count: 0,
      segmentation_status: "ready",
      source_filename: "중간점검.pdf",
      display_order: 0,
      open_at: null,
      close_at: null,
      template_exam_id: null,
      structure_owner_id: EXAM_ID,
      can_edit_structure: true,
      answer_visibility: "hidden",
      created_at: "2026-08-02T00:00:00Z",
      updated_at: "2026-08-02T00:00:00Z",
    },
    examPatchPayloads: [],
    selectedEnrollmentIds: [601, 602],
  };

  await openExam(page, state);
  await page.getByLabel("합격 기준").fill("79");

  await page.getByTestId("assessment-step-results").click();
  const discardDialog = page.getByRole("alertdialog", { name: "저장하지 않은 설정이 있습니다" });
  await expect(discardDialog).toBeVisible();
  await discardDialog.getByRole("button", { name: "계속 편집", exact: true }).click();
  await expect(page.getByLabel("합격 기준")).toHaveValue("79");

  state.exam = { ...state.exam, pass_score: 75, updated_at: "2026-08-02T00:10:00Z" };
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "다른 화면에서 설정이 변경되었습니다" }),
  ).toBeVisible();
  expect(state.examPatchPayloads).toHaveLength(0);

  await page.getByTestId("assessment-step-results").click();
  await page.getByRole("alertdialog", { name: "저장하지 않은 설정이 있습니다" })
    .getByRole("button", { name: "저장하지 않고 이동", exact: true })
    .click();
  await expect(page.getByTestId("assessment-step-results")).toHaveAttribute("aria-expanded", "true");
  await openAssessmentWorkAction(page, "results", "results");
  await expect(page.getByRole("region", { name: "주관식·서술형 채점 안내" })).toContainText("서술형 1문항");
});

test("브라우저가 종료되어도 같은 계정·같은 서버 버전의 시험 초안만 복구한다", async ({ page }, testInfo) => {
  const state: MockState = {
    exam: {
      id: EXAM_ID,
      title: "중간 점검",
      description: "",
      subject: "",
      exam_type: "regular",
      is_active: true,
      allow_retake: false,
      max_attempts: 1,
      pass_score: 80,
      max_score: 100,
      grading_mode: "choice",
      manual_grading_method: "score",
      choice_question_count: 0,
      segmentation_status: "ready",
      source_filename: "중간점검.pdf",
      display_order: 0,
      open_at: null,
      close_at: null,
      template_exam_id: null,
      structure_owner_id: EXAM_ID,
      can_edit_structure: true,
      answer_visibility: "hidden",
      created_at: "2026-08-02T00:00:00Z",
      updated_at: "2026-08-02T00:00:00Z",
    },
    examPatchPayloads: [],
    selectedEnrollmentIds: [601, 602],
  };

  await openExam(page, state);
  await page.getByLabel("합격 기준").fill("79");
  await expect.poll(() => page.evaluate(() => {
    const key = Object.keys(localStorage).find((candidate) =>
      candidate.startsWith("assessment-policy-draft:v1:exam:9972:"));
    if (!key) return null;
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as { form?: { passScore?: string } } | null;
    return stored?.form?.passScore ?? null;
  })).toBe("79");

  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  const recovery = page.getByTestId("assessment-draft-recovery");
  await expect(recovery).toContainText("저장되지 않은 시험 설정이 있습니다");
  await page.screenshot({
    path: testInfo.outputPath("assessment-draft-recovery-1366.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.locator("#assessment-policy > details").getAttribute("open") === null) {
    await openAssessmentWorkAction(page, "policy", "settings");
    await page.locator("#assessment-policy > details > summary").click();
  }
  await expect(page.getByTestId("assessment-draft-recovery")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  await recovery.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("assessment-draft-recovery-390.png"),
    fullPage: true,
  });
  await recovery.getByRole("button", { name: "이어서 편집", exact: true }).click();
  await expect(page.getByLabel("합격 기준")).toHaveValue("79");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect.poll(() => state.examPatchPayloads.length).toBe(1);
  await expect.poll(() => page.evaluate(() =>
    Object.keys(localStorage).some((candidate) =>
      candidate.startsWith("assessment-policy-draft:v1:exam:9972:")),
  )).toBe(false);

  await page.getByLabel("합격 기준").fill("78");
  await expect.poll(() => page.evaluate(() =>
    Object.keys(localStorage).some((candidate) =>
      candidate.startsWith("assessment-policy-draft:v1:exam:9972:")),
  )).toBe(true);
  state.exam = { ...state.exam, pass_score: 77, updated_at: "2026-08-03T02:00:00Z" };
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(page.getByTestId("assessment-draft-recovery")).toHaveCount(0);
  await expect(page.getByLabel("합격 기준")).toHaveValue("77");

  await page.getByLabel("합격 기준").fill("76");
  await expect.poll(() => page.evaluate(() =>
    Object.keys(localStorage).some((candidate) =>
      candidate.startsWith("assessment-policy-draft:v1:exam:9972:")),
  )).toBe(true);
  await page.getByLabel("합격 기준").fill("77");
  await expect.poll(() => page.evaluate(() =>
    Object.keys(localStorage).some((candidate) =>
      candidate.startsWith("assessment-policy-draft:v1:exam:9972:")),
  )).toBe(false);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(page.getByTestId("assessment-draft-recovery")).toHaveCount(0);
});

async function reconnectWithStaleQuery(page: Page) {
  await page.clock.install();
  await page.clock.setFixedTime(new Date(Date.now() + 20_000));
  await page.context().setOffline(true);
  await page.context().setOffline(false);
}

test("@policy-recovery 열린 시험 템플릿은 재조회 실패 후 이름을 보존하고 복구 후 저장한다", async ({ page }) => {
  const state = recoveryExamState();
  await openExam(page, state);
  await page.getByRole("button", { name: "템플릿으로 저장", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "템플릿으로 저장" });
  const name = modal.getByRole("textbox");
  await name.fill("보존할 시험 템플릿");
  state.failExamRead = true;
  await reconnectWithStaleQuery(page);
  await expect(modal.getByRole("alert")).toContainText("현재 설정을 확인하지 못했습니다");
  await expect(modal.getByRole("button", { name: "저장", exact: true })).toBeDisabled();
  expect(state.templateSaves ?? []).toHaveLength(0);
  await expect(name).toHaveValue("보존할 시험 템플릿");
  state.failExamRead = false;
  await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(modal.getByRole("button", { name: "저장", exact: true })).toBeEnabled();
  await modal.getByRole("button", { name: "저장", exact: true }).click();
  await expect(modal).not.toBeVisible();
  expect(state.templateSaves).toEqual([{ title: "보존할 시험 템플릿" }]);
  await page.reload();
  await expect(page.getByRole("button", { name: "템플릿으로 저장됨" })).toBeVisible();
  await expectAssessmentHeaderActionLayout(page);
});

test("@policy-recovery 390px 열린 원본 업로드는 재조회 실패 동안 파일을 보존하고 복구 후 업로드한다", async ({ page }, testInfo) => {
  const state = recoveryExamState();
  state.exam.segmentation_status = "none";
  await page.setViewportSize({ width: 390, height: 844 });
  await openExam(page, state);
  await openAssessmentWorkAction(page, "materials", "source");
  await page.getByRole("button", { name: "시험 자료 업로드", exact: true }).click();
  const modal = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "닫기", exact: true }) });
  await modal.locator('input[type="file"]').first().setInputFiles({ name: "보존할-원본.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  state.failExamRead = true;
  await reconnectWithStaleQuery(page);
  await expect(modal.getByRole("alert")).toContainText("선택한 파일은 유지됩니다");
  const upload = modal.getByRole("button", { name: "원본 보존 및 번호 인식", exact: true });
  await expect(upload).toBeDisabled();
  expect(state.pdfUploads ?? 0).toBe(0);
  await expect(modal.getByText("보존할-원본.pdf", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("pdf-read-error-file-preserved-390.png"), animations: "disabled" });
  state.failExamRead = false;
  await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(upload).toBeEnabled();
  await upload.click();
  await expect(modal.getByText("원본 저장 완료", { exact: true })).toBeVisible();
  expect(state.pdfUploads).toBe(1);
});


test("@policy-recovery 캐시된 A→B→A 전환 후 옛 A 최신조회는 새 초안을 덮지 않는다", async ({ page }) => {
  const state = recoveryExamState();
  state.secondExam = { ...state.exam, id: EXAM_ID + 1, title: "비교 시험", pass_score: 65 };
  await openExam(page, state);
  const select = (title: string) => page.getByRole("button").filter({ has: page.getByText(title, { exact: true }) });
  await select("비교 시험").click();
  await expect(page.getByRole("heading", { name: "비교 시험", exact: true })).toBeVisible();
  await select(String(state.exam.title)).click();
  await expect(page.getByRole("heading", { name: String(state.exam.title), exact: true })).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "settings");
  const details = page.locator("#assessment-policy > details");
  await openAssessmentWorkAction(page, "policy", "settings");
  if (await details.getAttribute("open") === null) await details.locator(":scope > summary").click();
  const input = page.getByLabel("합격 기준");
  await expect(input).toHaveValue("80");
  await input.fill("79");
  state.exam = { ...state.exam, pass_score: 75, updated_at: "2026-08-02T00:10:00Z" };
  const conflictResponse = page.waitForResponse(response => response.url().endsWith(`/exams/${EXAM_ID}/`) && response.request().method() === "PATCH");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  const conflict = await conflictResponse;
  expect(conflict.request().headers()["x-expected-updated-at"]).toBe("2026-08-02T00:00:00Z");
  expect(conflict.status()).toBe(409);
  await expect(page.getByRole("button", { name: "최신 설정 불러오기", exact: true })).toBeVisible();
  let releaseRead!: () => void;
  state.examReadGate = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
  await expect(input).toBeDisabled();
  await select("비교 시험").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "저장하지 않고 이동", exact: true }).click();
  await expect(page.getByRole("heading", { name: "비교 시험", exact: true })).toBeVisible();
  await select(String(state.exam.title)).click();
  await expect(page.getByRole("heading", { name: String(state.exam.title), exact: true })).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "settings");
  if (await details.getAttribute("open") === null) await details.locator(":scope > summary").click();
  await expect(input).toBeEnabled();
  await input.fill("78");
  const lateResponse = page.waitForResponse(response => response.url().endsWith(`/exams/${EXAM_ID}/`) && response.request().method() === "GET");
  state.examReadGate = undefined;
  releaseRead();
  await (await lateResponse).finished();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(input).toHaveValue("78");
  await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
  await expect.poll(() => state.exam.pass_score).toBe(78);
  await page.reload();
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible();
  await openAssessmentWorkAction(page, "policy", "settings");
  await page.locator("#assessment-policy > details > summary").click();
  await expect(page.getByLabel("합격 기준")).toHaveValue("78");
});


for (const width of [1366, 390]) {
  test(`@policy-recovery ${width}px 열린 답안 등록은 시험 조회 실패 후 입력을 보존하고 복구 뒤 저장한다`, async ({ page }, testInfo) => {
    const state = recoveryExamState();
    await page.setViewportSize({ width, height: 844 });
    await openExam(page, state);
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const modal = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "저장 (총 100점)", exact: true }) });
    const bubble = modal.getByRole("checkbox", { name: "1번 2번 선택지", exact: true });
    await expect(bubble).toBeEnabled();
    await bubble.click();
    await expect(bubble).toBeChecked();
    state.failExamRead = true;
    await reconnectWithStaleQuery(page);
    await expect(modal.getByRole("alert").filter({ hasText: "시험 정보를 확인하지 못했습니다" })).toBeVisible();
    await expect(bubble).toBeDisabled();
    await expect(bubble).toBeChecked();
    const save = modal.getByRole("button", { name: "저장 (총 100점)", exact: true });
    await expect(save).toBeDisabled();
    await modal.focus();
    await page.keyboard.press("Enter");
    expect(state.answerWrites ?? 0).toBe(0);
    await page.screenshot({ path: testInfo.outputPath(`answer-key-read-failure-${width}.png`), animations: "disabled" });
    state.failExamRead = false;
    await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(bubble).toBeEnabled();
    await expect(bubble).toBeChecked();
    await save.click();
    await expect.poll(() => state.answerWrites).toBe(1);
    expect(state.savedAnswers?.["1"]).toContain("2");
    await expect(save).toBeEnabled();
    await page.reload();
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(page.locator('[aria-label="시험 운영 준비"]')).toBeVisible();
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    await expect(bubble).toBeChecked();
  });
}

for (const width of [1366, 1100]) {
  test("학생 앱 알림 예약은 선택한 시험의 모든 차시를 대상으로 한다 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = recoveryExamState();
    await openExamRoute(page, state, "?examId=" + EXAM_ID);
    const submissions = page.getByTestId("assessment-step-submissions");
    await expect(submissions).toBeVisible({ timeout: 30_000 });
    if (await submissions.getAttribute("aria-expanded") === "false") await submissions.click();
    await verifyStudentPushSchedule(page, "exam/" + EXAM_ID + "/", "재조회 복구 평가", /모든 차시의 응시 대상/);
    await verifySelectiveReminder(page, "exam/" + EXAM_ID + "/");
    expect(state.examPatchPayloads).toEqual([]);
  });
}
