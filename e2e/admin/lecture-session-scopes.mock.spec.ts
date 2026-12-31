import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { guideRecording } from "../helpers/guideRecording";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { waitForRenderSettled } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const LECTURE_ID = 9951;
const REGULAR_SESSION_ID = 9952;
const SUPPLEMENT_SESSION_ID = 9953;
const SECTION_ID = 9954;
const SECOND_LECTURE_ID = 9955;
const SECOND_REGULAR_SESSION_ID = 9956;

if (process.env.GUIDE_MEDIA_CAPTURE === "1") {
  test("@guide-recording 강의에서 수업 차시 만들기", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "create-session", title: "강의에서 수업 차시 만들기", topics: ["admin/create-lecture"] });
    const state: MockState = { supplementTitle: "보충 수업", patchTitles: [], createdSessionPayloads: [], persistCreatedSessions: true };
    await openLecture(page, state);
    const add = page.getByRole("button", { name: "수업 추가", exact: true });
    await recording.screen("강의에서 수업 추가", "강의 상세를 열고 수업 추가를 누릅니다. 강의·수강생을 먼저 준비해 주세요.", add);
    await add.click();
    const regular = page.getByRole("button", { name: /정규 차시 추가/ });
    await recording.screen("수업 유형 선택", "정규 수업은 정규 차시 추가를 선택합니다. 별도 보충 수업은 보강을 선택합니다.", regular);
    await regular.click();
    await page.getByRole("button", { name: "직접 지정", exact: true }).click();
    await page.getByLabel("차시 번호").fill("7");
    await page.getByLabel("차시 이름 (선택)").fill("단원 마무리");
    await recording.screen("날짜와 차시 정보 입력", "수업 날짜·시간과 차시 번호를 확인하고 저장합니다.", page.getByRole("dialog"));
    await page.getByRole("button", { name: "저장", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "차시 생성 최종 확인" });
    await recording.screen("최종 확인 후 추가", "수업 유형·날짜·차시 이름이 맞으면 확인하고 추가를 누릅니다.", confirmation);
    await confirmation.getByRole("button", { name: "확인하고 추가" }).click();
    await expect.poll(() => state.createdSessionPayloads?.length).toBe(1);
    await page.reload();
    await recording.screen("수업 목록에서 확인", "다시 열어 만든 차시를 확인합니다. 차시의 수강생 등록에서 실제 참석 학생을 배정합니다.", page.getByRole("button", { name: /단원 마무리/ }));
    await recording.finish();
  });

  test("@guide-recording 과제 만들기", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "create-homework", title: "차시에 과제 만들기", topics: ["admin/homework"] });
    const state: MockState = { supplementTitle: "보충 수업", patchTitles: [], createdHomeworkPayloads: [] };
    await openLecture(page, state);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments`);
    const add = page.getByRole("button", { name: "과제 추가", exact: true }).first();
    await recording.screen("차시의 과제 열기", "강의에서 해당 차시의 과제를 열고 과제 추가를 누릅니다.", add);
    await add.click();
    const dialog = page.getByRole("dialog", { name: "과제 만들기", exact: true });
    await dialog.getByRole("button", { name: "처음부터 만들기 제목, 만점, 커트라인, 기한 입력", exact: true }).click();
    await page.getByRole("button", { name: "점 (점수)", exact: true }).click();
    await page.getByLabel("과제 1 제목").fill("연산 복습");
    await page.getByLabel("과제 1 만점").fill("20");
    await page.getByLabel("과제 1 커트라인").fill("15");
    const form = page.getByRole("dialog").filter({ has: page.getByLabel("과제 1 제목") });
    await recording.screen("제목과 평가 기준 입력", "과제 제목·만점·통과 기준·기한을 확인합니다. 여러 과제는 추가 버튼으로 이어서 입력합니다.", form);
    const save = form.getByRole("button", { name: "1개 과제 만들기", exact: true });
    await recording.screen("과제 저장", "입력한 내용을 확인한 뒤 1개 과제 만들기를 눌러 저장합니다. 입력한 과제 수에 따라 버튼의 숫자가 달라집니다.", save);
    await save.click();
    await expect.poll(() => state.createdHomeworkPayloads?.length).toBe(1);
    await expect(form).toHaveCount(0);
    await page.reload();
    await recording.screen("저장 결과와 대상 확인", "차시에 과제가 만들어졌는지 확인하고 대상 학생·제출·평가로 이어갑니다.", page.getByRole("heading", { name: "연산 복습", level: 2, exact: true }));
    await recording.finish();
  });

  test("@guide-recording 시험 생성과 정답 등록", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "create-exam", title: "시험 생성부터 정답·답안지 준비까지", topics: ["admin/create-exam"] });
    const state: MockState = { supplementTitle: "보충 수업", patchTitles: [], guidedExamFlow: true, guidedQuestionCount: 3, createdExamPayloads: [], examSessionEnrollmentRows: [], answerKeySaves: [] };
    await openLecture(page, state);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/scores`);
    const add = page.getByRole("button", { name: "시험 추가", exact: true }).first();
    await recording.screen("차시에서 시험 추가", "해당 차시의 성적 화면에서 시험 추가를 누릅니다.", add);
    await add.click();
    await page.getByText("시험 설정해서 만들기", { exact: true }).click();
    await page.getByLabel("시험명").fill("수학 단원평가");
    await recording.screen("시험 이름과 채점 방식", "시험명을 입력하고 사용할 채점 방식을 확인한 뒤 시험 만들기를 누릅니다.", page.getByRole("dialog"));
    await page.getByRole("button", { name: "시험 만들기", exact: true }).click();
    const answers = page.getByRole("dialog").filter({ hasText: "2. 답안 등록" });
    await answers.getByRole("spinbutton", { name: "전체 문항 수" }).fill("3");
    await recording.screen("문항 수 설정", "실제 시험의 전체 문항 수를 입력하고 유형 저장을 누릅니다.", answers);
    await answers.getByRole("button", { name: "유형 저장" }).click();
    await expect.poll(() => state.guidedQuestionsInitialized).toBe(true);
    for (const row of await answers.locator(".answer-key-row--choice").all()) await row.locator(".answer-key-omr-label").nth(1).click();
    await answers.getByRole("button", { name: "만점에 맞게 균등 배점" }).click();
    await recording.screen("정답과 배점 확인", "문항별 정답을 선택하고 배점 합계가 목표 총점과 일치하는지 확인합니다.", answers);
    await answers.getByRole("button", { name: /답안 저장하고 다음/ }).click();
    await expect.poll(() => state.answerKeySaves?.length).toBe(1);
    const print = page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" });
    await recording.screen("OMR 답안지 준비", "OMR을 쓰면 답안지를 다운로드합니다. 실제 응시 학생과 시험 상태도 별도로 확인해 주세요.", print);
    await Promise.all([page.waitForEvent("download"), print.getByRole("button", { name: "OMR PDF 다운로드" }).click()]);
    await recording.screen("다운로드 완료 확인", "답안지 다운로드 완료 표시를 확인하고 설정 화면으로 돌아갑니다.", print.getByText("답안지 다운로드 완료"));
    await recording.finish();
  });
}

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
  attendanceMatrix?: Record<string, unknown>;
  regularOrder?: number;
  regularTitle?: string;
  regularPatchFailures?: number;
  regularPatchPayloads?: Array<Record<string, unknown>>;
  supplementTitle: string;
  patchTitles: string[];
  sessionListFailures?: number;
  sessionListRequests?: number;
  sectionMode?: boolean;
  regularIncluded?: boolean;
  supplementIncluded?: boolean;
  createdSessionPayloads?: Array<Record<string, unknown>>;
  persistCreatedSessions?: boolean;
  createdHomeworkPayloads?: Array<Record<string, unknown>>;
  createdExamPayloads?: Array<Record<string, unknown>>;
  examCreateDelayMs?: number;
  examCreateResponseGate?: Promise<void>;
  examSessionEnrollmentRows?: Array<Record<string, unknown>>;
  examSessionEnrollmentReads?: number;
  examEnrollmentPuts?: number[][];
  examEnrollmentUpdateDelayMs?: number;
  examEnrollmentResponseGate?: Promise<void>;
  examPdfExtractDelayMs?: number;
  examPdfExtractRequests?: number;
  examRequestSequence?: string[];
  guidedExamFlow?: boolean;
  guidedQuestionsInitialized?: boolean;
  guidedQuestionCount?: number;
  guidedQuestionScores?: Record<number, number>;
  /** 서술형으로 만들 문항 번호 (Beta 교사 채점란 검증) */
  guidedEssayNumbers?: number[];
  essayScoreMarks?: { enabled: boolean; available: boolean; reason: string; patches: boolean[] };
  omrPreviewPosts?: number;
  answerKeySaves?: Array<Record<string, unknown>>;
  answerKeyReadMode?: "normal" | "empty" | "error" | "wrong-owner" | "changed-answer";
  answerKeyReadGate?: Promise<void>;
  answerKeyWriteFailure?: boolean;
  answerKeyWriteCount?: number;
  homeworkPatchPayloads?: Array<Record<string, unknown>>;
  failHomeworkRead?: boolean;
  homeworkTemplateSaves?: number;
  homeworkPdfUploads?: number;
  homeworkSourceReads?: number;
  homeworkReadGate?: Promise<void>;
  homeworkReadCount?: number;
  enforceHomeworkVersion?: boolean;
  homeworkAssignmentIds?: number[];
  homeworkAssignmentPuts?: number[][];
  homeworkAssignmentDelayMs?: number;
  createdVideoPayloads?: Array<Record<string, unknown>>;
};

function sessionRows(state: MockState, lectureId = LECTURE_ID) {
  if (lectureId === SECOND_LECTURE_ID) {
    return [{
      id: SECOND_REGULAR_SESSION_ID,
      lecture: SECOND_LECTURE_ID,
      title: "1차시",
      display_label: "1차시",
      order: 1,
      regular_order: state.regularOrder ?? 1,
      session_type: "REGULAR",
      date: "2026-08-03",
      section: null,
    }];
  }

  const rows = [
    {
      id: REGULAR_SESSION_ID,
      lecture: LECTURE_ID,
      title: state.regularTitle ?? "1차시 (14:00~16:00)",
      display_label: state.regularTitle?.trim() || `${state.regularOrder ?? 1}차시`,
      order: 1,
      regular_order: state.regularOrder ?? 1,
      session_type: "REGULAR",
      date: "2026-08-01",
      section: state.sectionMode ? SECTION_ID : null,
    },
    {
      id: SUPPLEMENT_SESSION_ID,
      lecture: LECTURE_ID,
      title: state.supplementTitle,
      display_label: state.supplementTitle,
      order: 2,
      regular_order: null,
      session_type: "SUPPLEMENT",
      date: "2026-08-02",
      section: state.sectionMode ? SECTION_ID : null,
    },
  ].filter((session) => (
    session.session_type === "REGULAR"
      ? state.regularIncluded !== false
      : state.supplementIncluded !== false
  ));
  if (state.persistCreatedSessions) {
    for (const [index, payload] of (state.createdSessionPayloads ?? []).entries()) {
      rows.push({
        id: 9991 + index,
        lecture: LECTURE_ID,
        title: String(payload.title),
        display_label: String(payload.title),
        order: 3 + index,
        regular_order: payload.session_type === "REGULAR"
          ? typeof payload.regular_order === "number" ? payload.regular_order : Math.max(0, ...rows.map((row) => row.regular_order ?? 0)) + 1
          : null,
        session_type: payload.session_type === "REGULAR" ? "REGULAR" : "SUPPLEMENT",
        date: String(payload.date ?? ""),
        section: state.sectionMode ? SECTION_ID : null,
      });
    }
  }
  return rows;
}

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

    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스",
        feature_flags: { section_mode: state.sectionMode ?? false },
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
    if (path === `/lectures/lectures/${LECTURE_ID}/` || path === `/lectures/lectures/${SECOND_LECTURE_ID}/`) {
      const lectureId = path.includes(`/${SECOND_LECTURE_ID}/`) ? SECOND_LECTURE_ID : LECTURE_ID;
      return json({
        id: lectureId,
        title: lectureId === LECTURE_ID ? "고1 Hyper 정규반" : "고2 Hyper 정규반",
        name: "김준혁",
        subject: "수학",
        start_date: "2026-08-01",
        end_date: "2026-09-30",
        lecture_time: "토 14:00~16:00",
      });
    }
    const schedulePath = path.match(/^\/lectures\/sessions\/(\d+)\/schedules\/$/);
    if (schedulePath && method === "GET") {
      const sessionId = Number(schedulePath[1]);
      const sessions = [...sessionRows(state), ...sessionRows(state, SECOND_LECTURE_ID)];
      if (!sessions.some(session => session.id === sessionId)) return json({ detail: "차시를 찾을 수 없습니다." }, 404);
      const roster = (state.examSessionEnrollmentRows ?? [])
        .filter(row => row.session === sessionId)
        .map(row => ({ enrollment_id: row.enrollment, student_name: row.student_name }));
      return json({
        version: `lecture-session-${sessionId}-unconfigured`,
        schedules: [], roster, unassigned_enrollment_ids: roster.map(student => student.enrollment_id),
      });
    }
    if (path === "/lectures/sessions/" && method === "GET") {
      state.sessionListRequests = (state.sessionListRequests ?? 0) + 1;
      if ((state.sessionListFailures ?? 0) > 0) {
        state.sessionListFailures = (state.sessionListFailures ?? 0) - 1;
        return json({ detail: "일시적으로 수업 목록을 불러올 수 없습니다." }, 503);
      }
      const lectureId = Number(url.searchParams.get("lecture") || LECTURE_ID);
      return json(sessionRows(state, lectureId));
    }
    if (path === "/lectures/sessions/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.createdSessionPayloads ??= [];
      state.createdSessionPayloads.push(payload);
      return json({ id: 9991, ...payload }, 201);
    }
    if (path === `/lectures/sessions/${REGULAR_SESSION_ID}/` && method === "PATCH") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.regularPatchPayloads ??= [];
      state.regularPatchPayloads.push(payload);
      if ((state.regularPatchFailures ?? 0) > 0) {
        state.regularPatchFailures = (state.regularPatchFailures ?? 0) - 1;
        return json({ detail: "차시 이름을 저장하지 못했습니다. 다시 시도해 주세요." }, 503);
      }
      if (typeof payload.title === "string") state.regularTitle = payload.title;
      if (typeof payload.regular_order === "number") {
        state.regularOrder = payload.regular_order;
      }
      return json(sessionRows(state)[0]);
    }
    if (path === `/lectures/sessions/${REGULAR_SESSION_ID}/`) {
      return json(sessionRows(state)[0]);
    }
    if (path === `/lectures/sessions/${SUPPLEMENT_SESSION_ID}/` && method === "PATCH") {
      const payload = request.postDataJSON() as { title?: string };
      if (payload.title) {
        state.supplementTitle = payload.title;
        state.patchTitles.push(payload.title);
      }
      return json(sessionRows(state)[1]);
    }
    if (path === `/lectures/sessions/${SUPPLEMENT_SESSION_ID}/`) {
      return json(sessionRows(state)[1]);
    }
    if (path === "/lectures/sections/") {
      return json(state.sectionMode ? [{
        id: SECTION_ID,
        tenant: 1,
        lecture: LECTURE_ID,
        label: "A",
        section_type: "CLASS",
        section_type_display: "수업",
        day_of_week: 6,
        day_of_week_display: "토",
        start_time: "14:00:00",
        end_time: "16:00:00",
        location: "",
        max_capacity: null,
        is_active: true,
        assignment_count: 0,
        created_at: "2026-08-01T00:00:00Z",
        updated_at: "2026-08-01T00:00:00Z",
      }] : []);
    }
    if (path === "/enrollments/registration-notices/" && method === "GET") {
      const lecture = Number(url.searchParams.get("lecture"));
      return [LECTURE_ID, SECOND_LECTURE_ID].includes(lecture)
        ? route.fulfill({ status: 204 }) : json({ detail: "강의를 찾을 수 없습니다." }, 404);
    }
    if (path === "/enrollments/") return json([]);
    if (path === "/enrollments/session-enrollments/") {
      state.examSessionEnrollmentReads = (state.examSessionEnrollmentReads ?? 0) + 1;
      state.examRequestSequence?.push("auto-enroll-read");
      return json(state.examSessionEnrollmentRows ?? []);
    }
    if (path === "/lectures/attendance/matrix/") {
      if (state.attendanceMatrix) return json(state.attendanceMatrix);
      const sessions = sessionRows(state);
      return json({
        lecture: { id: LECTURE_ID, title: "고1 Hyper 정규반", color: "#2563eb", chip_label: "Y" },
        sessions,
        students: [{
          student_id: 501,
          name: "김민준",
          phone: "01012345678",
          parent_phone: "01087654321",
          attendance: Object.fromEntries(sessions.map((session, index) => [
            String(session.id),
            { attendance_id: 700 + index, status: "PRESENT" },
          ])),
        }],
      });
    }
    if (path === "/homeworks/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.createdHomeworkPayloads ??= [];
      state.createdHomeworkPayloads.push(payload);
      const id = 9960 + state.createdHomeworkPayloads.length;
      return json({
        id,
        session: REGULAR_SESSION_ID,
        homework_type: "regular",
        title: payload.title,
        grading_mode: payload.grading_mode ?? "SCORE",
        max_score: payload.grading_mode === "COMPLETION" ? 1 : payload.max_score,
        cutline_mode: payload.grading_mode === "COMPLETION" ? "COUNT" : payload.cutline_mode,
        cutline_value: payload.grading_mode === "COMPLETION" ? 1 : payload.cutline_value,
        round_unit_percent: payload.grading_mode === "COMPLETION" ? 1 : payload.round_unit_percent,
        effective_cutline_mode: payload.grading_mode === "COMPLETION" ? "COUNT" : payload.cutline_mode,
        effective_cutline_value: payload.grading_mode === "COMPLETION" ? 1 : payload.cutline_value,
        effective_round_unit_percent: payload.grading_mode === "COMPLETION" ? 1 : payload.round_unit_percent,
        uses_session_cutline_default: false,
        meta: payload.meta ?? {},
        created_at: "2026-08-02T00:00:00Z",
        updated_at: "2026-08-02T00:00:00Z",
      });
    }
    if (path === "/exams/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.examRequestSequence?.push("create");
      state.createdExamPayloads ??= [];
      state.createdExamPayloads.push(payload);
      await state.examCreateResponseGate;
      if ((state.examCreateDelayMs ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.examCreateDelayMs));
      }
      return json({
        id: 9970 + state.createdExamPayloads.length,
        ...payload,
      }, 201);
    }
    if (state.guidedExamFlow && state.createdExamPayloads?.length) {
      const created = state.createdExamPayloads[0];
      if (path === `/results/admin/sessions/${REGULAR_SESSION_ID}/exams/` && method === "GET") {
        return json([{ exam_id: 9971, title: created.title, open_at: null, close_at: null, allow_retake: false, max_attempts: 1 }]);
      }
      const exam = {
        id: 9971,
        title: created.title,
        description: "",
        subject: "수학",
        exam_type: "regular",
        session_id: REGULAR_SESSION_ID,
        max_score: created.max_score,
        pass_score: created.pass_score,
        grading_mode: created.grading_mode,
        manual_grading_method: created.manual_grading_method,
        choice_question_count: 1,
        segmentation_status: "none",
        source_filename: "",
        structure_owner_id: 9971,
        can_edit_structure: true,
        answer_visibility: "hidden",
        student_results_published: false,
        allow_retake: false,
        max_attempts: 1,
        open_at: null,
        close_at: null,
        created_at: "2026-08-02T00:00:00Z",
        updated_at: "2026-08-02T00:00:00Z",
      };
      if (path === "/exams/9971/" && method === "GET") return json(exam);
      if (path === "/exams/9971/structure/ensure/" && method === "POST") return json(exam);
      const guidedQuestions = Array.from({ length: state.guidedQuestionCount ?? 1 }, (_, index) => {
        const id = 99711 + index;
        const kind = state.guidedEssayNumbers?.includes(index + 1) ? "essay" : "choice";
        return { id, sheet: 9971, number: index + 1, question_kind: kind, score: state.guidedQuestionScores?.[id] ?? 1 };
      });
      if (path === "/exams/9971/questions/" && method === "GET") {
        return json(state.guidedQuestionsInitialized ? guidedQuestions : []);
      }
      if (path === "/exams/9971/questions/init/" && method === "POST") {
        state.guidedQuestionsInitialized = true;
        return json(guidedQuestions);
      }
      if (/^\/exams\/questions\/9971\d\/$/.test(path) && method === "PATCH") {
        const payload = request.postDataJSON() as { score: number };
        const id = Number(path.split("/")[3]);
        state.guidedQuestionScores ??= {};
        state.guidedQuestionScores[id] = payload.score;
        return json({ id, sheet: 9971, number: id - 99710, question_kind: "choice", score: payload.score });
      }
      if (path === "/exams/9971/explanations/" && method === "GET") return json([]);
      if (path === "/exams/answer-keys/" && method === "GET") {
        if (state.answerKeySaves?.length) await state.answerKeyReadGate;
        if (state.answerKeyReadMode === "error" && state.answerKeySaves?.length) return json({ detail: "readback unavailable" }, 503);
        if (state.answerKeyReadMode === "empty") return json([]);
        if (state.answerKeyReadMode === "wrong-owner" && state.answerKeySaves?.length) {
          return json(state.answerKeySaves.map((payload, index) => ({ id: 99712 + index, ...payload, exam: 1234 })));
        }
        if (state.answerKeyReadMode === "changed-answer" && state.answerKeySaves?.length) {
          return json(state.answerKeySaves.map((payload, index) => ({
            id: 99712 + index, ...payload,
            answers: { ...(payload.answers as Record<string, unknown>), "99711": "1|4" },
          })));
        }
        return json((state.answerKeySaves ?? []).map((payload, index) => ({ id: 99712 + index, ...payload })));
      }
      if (path === "/exams/answer-keys/" && method === "POST") {
        state.answerKeyWriteCount = (state.answerKeyWriteCount ?? 0) + 1;
        if (state.answerKeyWriteFailure) return json({ detail: "write unavailable" }, 503);
        const payload = request.postDataJSON() as Record<string, unknown>;
        state.answerKeySaves ??= [];
        state.answerKeySaves.push(payload);
        return json({
          id: 99712, ...payload,
          regrade: [{ exam_id: 9971, total: 0, graded: 0, skipped: 0, failed: [], needs_review: [] }],
        }, 201);
      }
      if (path === "/exams/answer-keys/99712/" && method === "PUT") {
        state.answerKeyWriteCount = (state.answerKeyWriteCount ?? 0) + 1;
        if (state.answerKeyWriteFailure) return json({ detail: "write unavailable" }, 503);
        const payload = request.postDataJSON() as Record<string, unknown>;
        state.answerKeySaves = [payload];
        return json({ id: 99712, ...payload, regrade: [{ exam_id: 9971, graded: 0, failed: [], needs_review: [] }] });
      }
      if (path === "/exams/9971/omr/defaults/" && method === "GET") {
        const choiceCount = state.guidedQuestionCount ?? 1;
        return json({
          exam_title: String(created.title), lecture_name: "고1 Hyper 정규반",
          session_name: "1차시", mc_count: choiceCount, essay_count: 0,
          include_optional_essay_area: false, can_include_optional_essay_area: true,
          n_choices: 5, question_types: Array(choiceCount).fill("choice"), choice_question_numbers: Array.from({ length: choiceCount }, (_, index) => index + 1),
          essay_question_numbers: [], logo_url: null,
        });
      }
      if (path === "/exams/9971/omr/essay-score-marks/" && state.essayScoreMarks) {
        const marks = state.essayScoreMarks;
        if (method === "PATCH") {
          const payload = request.postDataJSON() as { enabled: boolean };
          marks.patches.push(payload.enabled);
          if (payload.enabled && !marks.available) return json({ enabled: [marks.reason] }, 400);
          marks.enabled = payload.enabled;
        }
        return json({
          enabled: marks.enabled, available: marks.available, printed: marks.enabled && marks.available,
          auto_apply_supported: true,
          reason: marks.reason, essay_count: state.guidedEssayNumbers?.length ?? 0, max_score: 36, beta: true,
        });
      }
      if (path === "/exams/9971/omr/preview/" && method === "POST") {
        state.omrPreviewPosts = (state.omrPreviewPosts ?? 0) + 1;
        return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><body>OMR 미리보기</body></html>" });
      }
      if (path === "/exams/9971/omr/pdf/" && method === "POST") {
        return route.fulfill({
          status: 200, contentType: "application/pdf",
          headers: { "content-disposition": "attachment; filename=exam-omr.pdf" },
          body: Buffer.from("%PDF-1.4\n%%EOF\n"),
        });
      }
    }
    if (/^\/exams\/\d+\/enrollments\/$/.test(path) && method === "PUT") {
      const payload = request.postDataJSON() as { enrollment_ids?: number[] };
      state.examRequestSequence?.push("auto-enroll");
      state.examEnrollmentPuts ??= [];
      state.examEnrollmentPuts.push(payload.enrollment_ids ?? []);
      await state.examEnrollmentResponseGate;
      if ((state.examEnrollmentUpdateDelayMs ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.examEnrollmentUpdateDelayMs));
      }
      return json({ selected_count: payload.enrollment_ids?.length ?? 0 });
    }
    if (path === "/exams/pdf-extract/" && method === "POST") {
      if (state.homeworkPdfUploads !== undefined) {
        state.homeworkPdfUploads += 1;
        return json({ status: "source_saved", message: "워크북 원본 저장 완료" });
      }
      state.examRequestSequence?.push("pdf-extract");
      state.examPdfExtractRequests = (state.examPdfExtractRequests ?? 0) + 1;
      if ((state.examPdfExtractDelayMs ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.examPdfExtractDelayMs));
      }
      return json({ status: "queued" }, 202);
    }
    if (path === "/homeworks/" && method === "GET") {
      const rows = (state.createdHomeworkPayloads ?? []).map((payload, index) => ({
        id: 9961 + index,
        session: REGULAR_SESSION_ID,
        title: payload.title,
        grading_mode: payload.grading_mode ?? "SCORE",
        max_score: payload.grading_mode === "COMPLETION" ? 1 : payload.max_score,
        effective_cutline_mode: payload.effective_cutline_mode ?? payload.cutline_mode,
        effective_cutline_value: payload.effective_cutline_value ?? payload.cutline_value,
      }));
      return json({ count: rows.length, results: rows });
    }
    if (path === "/exams/9988/" && method === "GET") {
      state.homeworkSourceReads = (state.homeworkSourceReads ?? 0) + 1;
      return json({ detail: "원본시험 상세는 이 fixture의 지원 경로가 아닙니다." }, 404);
    }
    if (path === "/homeworks/9961/save-as-template/" && method === "POST") {
      state.homeworkTemplateSaves = (state.homeworkTemplateSaves ?? 0) + 1;
      state.createdHomeworkPayloads![0] = { ...state.createdHomeworkPayloads![0], template_homework_id: 9999 };
      return json({ id: 9999 });
    }
    const homeworkDetailMatch = path.match(/^\/homeworks\/(\d+)\/$/);
    if (homeworkDetailMatch) {
      const id = Number(homeworkDetailMatch[1]);
      const index = id - 9961;
      const existing = state.createdHomeworkPayloads?.[index];
      if (!existing) return json({ detail: "과제를 찾을 수 없습니다." }, 404);
      if (method === "GET") {
        state.homeworkReadCount = (state.homeworkReadCount ?? 0) + 1;
        if (state.homeworkReadGate) await state.homeworkReadGate;
        if (state.failHomeworkRead) return json({ detail: "과제 설정 조회 실패" }, 503);
      }
      if (method === "PATCH") {
        if (state.enforceHomeworkVersion && request.headers()["x-expected-updated-at"] !== (existing.updated_at ?? "2026-08-02T00:00:00Z")) {
          return json({ code: "stale_resource", detail: "다른 화면에서 설정이 변경되었습니다." }, 409);
        }
        const payload = request.postDataJSON() as Record<string, unknown>;
        state.homeworkPatchPayloads ??= [];
        state.homeworkPatchPayloads.push({ id, ...payload });
        state.createdHomeworkPayloads![index] = { ...existing, ...payload,
          ...(state.enforceHomeworkVersion ? { updated_at: "2026-08-03T00:00:00Z" } : {}) };
      }
      const current = state.createdHomeworkPayloads![index];
      const usesSessionDefault = current.uses_session_cutline_default === true;
      return json({
        id,
        session: REGULAR_SESSION_ID,
        homework_type: "regular",
        template_homework_id: current.template_homework_id ?? null,
        source_exam_id: current.source_exam_id ?? null,
        source_status: current.source_status ?? "none",
        title: current.title,
        grading_mode: current.grading_mode ?? "SCORE",
        max_score: current.grading_mode === "COMPLETION" ? 1 : current.max_score,
        cutline_mode: current.cutline_mode ?? null,
        cutline_value: current.cutline_value ?? null,
        round_unit_percent: current.round_unit_percent ?? null,
        effective_cutline_mode: current.effective_cutline_mode ?? current.cutline_mode,
        effective_cutline_value: current.effective_cutline_value ?? current.cutline_value,
        effective_round_unit_percent: current.effective_round_unit_percent ?? current.round_unit_percent ?? 5,
        uses_session_cutline_default: usesSessionDefault,
        meta: current.meta ?? {},
        created_at: "2026-08-02T00:00:00Z",
        updated_at: current.updated_at ?? "2026-08-02T00:00:00Z",
      });
    }
    if (path === "/homework/assignments/" && method === "GET") {
      if ((state.homeworkAssignmentDelayMs ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.homeworkAssignmentDelayMs));
      }
      const selected = new Set(state.homeworkAssignmentIds ?? []);
      return json({
        items: [
          { enrollment_id: 501, student_name: "김민준", school: "한빛고", grade: 1, is_selected: selected.has(501) },
          { enrollment_id: 502, student_name: "이서윤", school: "한빛고", grade: 1, is_selected: selected.has(502) },
          { enrollment_id: 503, student_name: "박지후", school: "새봄고", grade: 2, is_selected: selected.has(503) },
        ],
      });
    }
    if (path === "/homework/assignments/" && method === "PUT") {
      const payload = request.postDataJSON() as { enrollment_ids?: number[] };
      state.homeworkAssignmentIds = payload.enrollment_ids ?? [];
      state.homeworkAssignmentPuts ??= [];
      state.homeworkAssignmentPuts.push([...state.homeworkAssignmentIds]);
      return json({ selected_count: state.homeworkAssignmentIds.length });
    }
    if (path === "/lectures/attendance/") return json({ count: 0, results: [] });
    if (path === `/results/admin/sessions/${REGULAR_SESSION_ID}/scores/` && method === "GET") {
      return json({ meta: { exams: [], homeworks: [] }, rows: [] });
    }
    if (path === "/results/admin/clinic-targets/") return json([]);
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/media/videos/youtube/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.createdVideoPayloads ??= [];
      state.createdVideoPayloads.push(payload);
      return json({
        video: {
          id: 9981,
          ...payload,
          source_type: "youtube",
          status: "READY",
        },
      }, 201);
    }
    return json({ count: 0, results: [] });
  });
}

async function openLecture(page: Page, state: MockState) {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "강의 수업 구분 route-mock 검증은 로컬 dev 서버 전용");
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  await installApi(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  await expect(page.getByRole("group", { name: "수업 보기 방식" })).toBeVisible();
}

for (const width of [1366, 390]) {
  test(`강의 출결과 커뮤니티를 전환하고 같은 강의 공지를 저장·재조회한다 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openLecture(page, { supplementTitle: "심화 수업", patchTitles: [] });
    const node = { id: 51, level: "COURSE", lecture: LECTURE_ID, lecture_title: "고1 Hyper 정규반",
      session: null, session_title: null };
    const otherNode = { ...node, id: 52, lecture: SECOND_LECTURE_ID, lecture_title: "다른 강의" };
    const post = { id: 991, title: "단원 복습 안내", content: "<p>다음 차시에 복습합니다.</p>", post_type: "notice",
      mappings: [{ id: 1, post: 991, node: node.id, node_detail: node }], attachments: [],
      created_at: "2026-08-20T10:00:00Z", status: "published" };
    let saved = false;
    let scopeAvailable = false;
    const requestedBoards: string[] = [];
    const writes: unknown[] = [];
    const detailIds: number[] = [];
    await page.route("**/api/v1/community/**", async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice("/api/v1/community/".length);
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "admin/posts/") {
        expect(url.searchParams.get("lecture_id")).toBe(String(LECTURE_ID));
        const board = url.searchParams.get("post_type")!;
        requestedBoards.push(board);
        const results = board === "notice" && saved ? [post] : [];
        return route.fulfill({ json: { count: results.length, results } });
      }
      if (path === "scope-nodes/") return route.fulfill({ json: scopeAvailable ? [otherNode, node] : [otherNode] });
      if (path === "posts/" && route.request().method() === "POST") {
        writes.push(route.request().postDataJSON());
        saved = true;
        return route.fulfill({ status: 201, json: post });
      }
      if (/^posts\/\d+\/$/.test(path)) {
        detailIds.push(Number(path.split("/")[1]));
        return route.fulfill({ json: post });
      }
      return route.fallback();
    });
    const attendance = page.getByRole("tab", { name: "출결", exact: true });
    const community = page.getByRole("tab", { name: "커뮤니티", exact: true });
    await expect(attendance).toHaveAttribute("aria-selected", "true");
    await community.click();
    const notices = page.getByRole("tab", { name: "공지사항", exact: true });
    await expect(notices).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("group", { name: "수업 보기 방식" })).toHaveCount(0);
    await page.getByRole("tab", { name: "자료실", exact: true }).click();
    await expect(page.getByText("이 강의에 등록된 자료가 없습니다.")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`lecture-community-materials-${width}.png`) });
    await notices.click();
    await page.getByRole("button", { name: "공지 작성", exact: true }).click();
    const form = page.getByRole("region", { name: "공지 작성" });
    await expect(form.getByText("이 강의의 게시 대상을 확인할 수 없습니다.")).toBeVisible();
    expect(writes).toHaveLength(0);
    scopeAvailable = true;
    await form.getByRole("button", { name: "다시 시도" }).click();
    const title = form.getByPlaceholder("공지 제목을 입력하세요");
    await title.fill(post.title);
    await attendance.click();
    await page.getByRole("button", { name: "계속 편집" }).click();
    await expect(title).toHaveValue(post.title);
    await form.locator(".ProseMirror").fill("다음 차시에 복습합니다.");
    await form.getByRole("button", { name: "등록", exact: true }).click();
    const detail = page.getByRole("region", { name: "공지 상세" });
    const heading = detail.getByRole("heading", { name: post.title });
    await expect(heading).toBeVisible();
    expect(writes).toEqual([expect.objectContaining({ title: post.title, post_type: "notice", node_ids: [node.id] })]);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(community).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`lecture-community-notice-${width}.png`) });
    await attendance.click();
    await expect(page.getByRole("group", { name: "수업 보기 방식" })).toBeVisible();
    await page.goBack();
    await expect(heading).toBeVisible();
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/community?board=materials&post=${post.id + 1}`);
    await expect(page.getByText("이 강의에서 게시글을 찾을 수 없습니다.")).toBeVisible();
    expect(detailIds).not.toContain(post.id + 1);
    expect(requestedBoards).toEqual(expect.arrayContaining(["notice", "materials"]));
  });
}


for (const width of [1366, 1100, 390]) {
  test(`출결 명단을 비교하고 강의 자료실에서 돌아온다 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    const sessions = Array.from({ length: 36 }, (_, i) => ({
      id: 7000 + i, order: i + 1, regular_order: i + 1, title: `${i + 1}차시`,
      session_type: "REGULAR", date: `2026-08-${String(i % 28 + 1).padStart(2, "0")}`,
    }));
    const students = Array.from({ length: 28 }, (_, i) => ({
      student_id: 8000 + i, name: `가온${String(i + 1).padStart(2, "0")}`, phone: null, parent_phone: null,
      attendance: Object.fromEntries(sessions.map((session, j) =>
        [session.id, { attendance_id: i * sessions.length + j + 1, status: (i + j) % 3 ? "PRESENT" : "ABSENT" }])),
    }));
    await openLecture(page, { supplementTitle: "심화 수업", patchTitles: [], attendanceMatrix: { sessions, students } });
    await page.route("**/api/v1/community/admin/posts/**", route => route.fulfill({ json: { count: 0, results: [] } }));
    const table = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "이름" }) });
    const search = page.getByPlaceholder("이름 / 전화번호 검색");
    const all = page.getByRole("group", { name: "출석 차시 범위" }).getByRole("button", { name: "전체 36" });
    await expect(table.getByText("가온28", { exact: true })).toBeAttached();
    await expect(table.getByText("가온01", { exact: true })).toBeAttached();
    const check = (await table.getByRole("checkbox", { name: "전체 선택", exact: true }).boundingBox())!;
    const nameColumn = (await table.getByRole("columnheader", { name: "이름" }).boundingBox())!;
    expect(check.x + check.width).toBeLessThanOrEqual(nameColumn.x + 1);
    await page.screenshot({ path: info.outputPath(`roster-${width}.png`) });
    const tableTop = (await table.boundingBox())!.y;
    const scroller = page.getByRole("region", { name: "차시별 출결표" });
    await scroller.hover();
    await page.mouse.wheel(0, 565);
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    const headerTop = (await table.getByRole("columnheader", { name: "이름" }).boundingBox())!.y;
    expect(Math.abs(headerTop - (await scroller.boundingBox())!.y)).toBeLessThan(4);
    await search.fill("가온1");
    await all.click();
    await expect(table.locator("tbody tr")).toHaveCount(10);
    const sortByName = table.getByRole("button", { name: "이름", exact: true });
    await sortByName.focus();
    await page.keyboard.press("Enter");
    await expect(table.getByRole("columnheader", { name: "이름" })).toHaveAttribute("aria-sort", "descending");
    const name = table.getByText("가온10", { exact: true });
    const nameLeft = (await name.boundingBox())!.x;
    await scroller.hover();
    await page.mouse.wheel(3000, 0);
    await expect.poll(() => scroller.evaluate(el => el.scrollLeft)).toBeGreaterThan(100);
    const offset = await scroller.evaluate(el => el.scrollLeft);
    const nameAfterScroll = (await name.boundingBox())!.x;
    expect(Math.abs(nameAfterScroll - nameLeft)).toBeLessThan(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.getByRole("tab", { name: "커뮤니티", exact: true }).click();
    const materials = page.getByRole("tab", { name: "자료실", exact: true });
    await materials.click();
    await expect(page.getByText("이 강의에 등록된 자료가 없습니다.")).toBeVisible();
    await page.getByRole("tab", { name: "출결", exact: true }).click();
    await expect(table).toBeVisible();
    const returnedOffset = await scroller.evaluate(el => el.scrollLeft);
    const returnedSearch = await search.inputValue();
    const returnedScope = await all.getAttribute("aria-pressed");
    expect(returnedSearch).toBe("가온1");
    expect(returnedScope).toBe("true");
    expect(Math.abs(returnedOffset - offset)).toBeLessThan(3);
    await expect(table.getByRole("columnheader", { name: "이름" })).toHaveAttribute("aria-sort", "descending");
    await page.getByRole("tab", { name: "커뮤니티", exact: true }).click();
    const returnedBoard = await materials.getAttribute("aria-selected");
    expect(returnedBoard).toBe("true");
    const observations = { width, tableTop, nameLeft, nameAfterScroll, offset, returnedOffset, returnedSearch, returnedScope, returnedBoard };
    await info.attach("roster-observations", { body: JSON.stringify(observations), contentType: "application/json" });
  });
}

test("출석 관리는 정규 차시만 기본 표시하고 보강·전체 범위를 전환한다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
  };
  await openLecture(page, state);

  const scope = page.getByRole("group", { name: "출석 차시 범위" });
  await expect(scope).toBeVisible();
  await expect(scope.getByRole("button", { name: "정규 1" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("columnheader", { name: "1차" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /토요일 심화 클리닉/ })).toHaveCount(0);

  await scope.getByRole("button", { name: "보강 1" }).click();
  await expect(page.getByRole("columnheader", { name: "1차" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /토요일 심화 클리닉/ })).toBeVisible();

  await scope.getByRole("button", { name: "전체 2" }).click();
  await expect(page.getByRole("columnheader", { name: "1차" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /토요일 심화 클리닉/ })).toBeVisible();
  await expect(page.getByText("김민준", { exact: true }).locator("xpath=ancestor::tr[1]")).toContainText("현");
});

for (const width of [1366, 390]) {
test(`기존 전체 보기를 기본으로 유지하고 분리 보기에서 보강 이름을 수정·재조회한다 ${width}px`, async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉 (10:00~12:00)",
    patchTitles: [],
  };
  await page.setViewportSize({ width, height: 844 });
  await openLecture(page, state);

  const allView = page.getByRole("button", { name: "전체 보기", exact: true });
  const scopedView = page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true });
  await expect(allView).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /토요일 심화 클리닉/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /정규 수업/ })).toHaveCount(0);

  await scopedView.focus();
  await page.keyboard.press("Enter");
  await expect(scopedView).toHaveAttribute("aria-pressed", "true");
  const regularTab = page.getByRole("tab", { name: /정규 수업/ });
  const supplementTab = page.getByRole("tab", { name: /^보강/ });
  await expect(regularTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /토요일 심화 클리닉/ })).toHaveCount(0);

  await supplementTab.click();
  await expect(supplementTab).toHaveAttribute("aria-selected", "true");
  const supplementCard = page.getByRole("button", { name: /토요일 심화 클리닉/ });
  await expect(supplementCard).toBeVisible();
  await expect(page.getByRole("button", { name: /1차시/ })).toHaveCount(0);

  await supplementCard.click();
  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SUPPLEMENT_SESSION_ID}/attendance`));
  await expect(page.getByRole("tab", { name: "공지·게시판", exact: true })).toBeVisible();
  if (width === 390) await page.getByRole("button", { name: "차시 선택", exact: true }).click();
  else await page.getByRole("button", { name: "차시·수업일 펼치기", exact: true }).click();
  await page.getByRole("button", { name: "보강 설정" }).click();
  await page.getByRole("button", { name: "수정", exact: true }).click();
  await page.getByLabel("보강 이름").fill("일요일 취약 단원 클리닉");
  await page.getByRole("button", { name: "저장", exact: true }).click();

  await expect.poll(() => state.patchTitles).toEqual(["일요일 취약 단원 클리닉"]);
  const renamedSupplementCard = page.getByRole("button", { name: /일요일 취약 단원 클리닉/ });
  await expect(renamedSupplementCard).toBeVisible();
  await expect(renamedSupplementCard.locator(".session-block__title")).toHaveCSS("word-break", "keep-all");
  const help = page.getByRole("button", { name: "차시 출결 도움말", exact: true });
  await help.click();
  const guide = page.getByRole("dialog", { name: "차시 출결 안내", exact: true });
  await expect(guide.getByRole("heading", { name: "출결 입력과 수업 마감", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(help).toBeFocused();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "전체 보기", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /일요일 취약 단원 클리닉/ })).toBeVisible();

  await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
  await expect(page.getByRole("tab", { name: /^보강/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /정규 수업/ }).click();
  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/attendance`));

  if (width === 390) await page.getByRole("button", { name: "차시 선택", exact: true }).click();
  await page.getByRole("button", { name: "전체 보기", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/attendance`));
  await expect(page.getByRole("button", { name: /일요일 취약 단원 클리닉/ })).toBeVisible();

  await page.getByRole("tab", { name: "공지·게시판", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/notice\\?scope=session&lectureId=${LECTURE_ID}&sessionId=${REGULAR_SESSION_ID}`,
    ),
  );
});
}


test("영상 추가 정책은 자유 이동의 정확한 상태를 표시하고 라벨 전체 클릭으로 전환된다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "영상 정책 route-mock 검증은 로컬 dev 서버 전용");
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  await installApi(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await expect(page.getByRole("group", { name: "수업 보기 방식" }))
    .toBeVisible({ timeout: 60_000 });
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/videos`,
    { waitUntil: "domcontentloaded", timeout: 60_000 },
  );

  const addVideo = page.getByRole("button", { name: "영상 추가", exact: true }).first();
  await expect(addVideo).toBeVisible({ timeout: 60_000 });
  await addVideo.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "영상 추가" });
  await expect(dialog).toBeVisible();

  const watermarkAllow = dialog.getByRole("switch", { name: "워터마크 허용" });
  const skipDeny = dialog.getByRole("switch", { name: "자유 건너뛰기 수강 중 제한" });
  await expect(watermarkAllow).toHaveAttribute("aria-checked", "true");
  await expect(watermarkAllow).toContainText("허용");
  await expect(skipDeny).toHaveAttribute("aria-checked", "false");
  await expect(skipDeny).toContainText("수강 중 제한");

  await watermarkAllow.getByText("워터마크", { exact: true }).click();
  const watermarkDeny = dialog.getByRole("switch", { name: "워터마크 금지" });
  await expect(watermarkDeny).toHaveAttribute("aria-checked", "false");
  await expect(watermarkDeny).toContainText("금지");

  await skipDeny.getByText("자유 건너뛰기", { exact: true }).click();
  const skipAllow = dialog.getByRole("switch", { name: "자유 건너뛰기 허용" });
  await expect(skipAllow).toHaveAttribute("aria-checked", "true");
  await expect(skipAllow).toContainText("허용");

  await skipAllow.focus();
  await skipAllow.press("Space");
  const skipDenyByKeyboard = dialog.getByRole("switch", { name: "자유 건너뛰기 수강 중 제한" });
  await expect(skipDenyByKeyboard).toHaveAttribute("aria-checked", "false");
  await skipDenyByKeyboard.press("Enter");
  await expect(dialog.getByRole("switch", { name: "자유 건너뛰기 허용" }))
    .toHaveAttribute("aria-checked", "true");

  const policyRowMetrics = await dialog.locator(".video-upload-modal__policy-row").evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(policyRowMetrics.scrollWidth, JSON.stringify(policyRowMetrics))
    .toBeLessThanOrEqual(policyRowMetrics.clientWidth + 1);
  await page.screenshot({ path: testInfo.outputPath("video-policy-390.png"), fullPage: true });

  await page.route("https://i.ytimg.com/vi/dQw4w9WgXcQ/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"/>',
  }));
  await dialog.getByRole("tab", { name: "YouTube 링크" }).click();
  await dialog.getByPlaceholder(/제목/).fill("정책 저장 확인 영상");
  await dialog.getByPlaceholder("https://youtu.be/...").fill("https://youtu.be/dQw4w9WgXcQ");
  const limit = dialog.getByLabel("복습시간 1.4배 제한", {exact:true});
  await expect(limit).not.toBeChecked();
  await expect(dialog.getByRole("button", {name:"링크 추가"})).toBeEnabled();
  await limit.check();
  const length = dialog.getByLabel(/원본 영상 길이/);
  await length.fill("60:75");
  await expect(dialog.getByRole("button", { name: "링크 추가" })).toBeDisabled();
  await length.fill("60:30");
  await dialog.getByRole("button", { name: "링크 추가" }).click();

  await expect.poll(() => state.createdVideoPayloads?.length ?? 0).toBe(1);
  expect(state.createdVideoPayloads?.[0]).toMatchObject({
    session: REGULAR_SESSION_ID,
    title: "정책 저장 확인 영상",
    duration: 3630,
    review_watch_limit_enabled: true,
    show_watermark: false,
    allow_skip: true,
    max_speed: 1,
  });
  await expect(dialog).toBeHidden();
});

test("정규 차시 번호를 수정하면 정확한 조사와 새 번호를 즉시 표시하고 재조회 후 유지한다", async ({ page }) => {
  const state: MockState = {
    regularOrder: 1,
    regularPatchPayloads: [],
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
  };
  await openLecture(page, state);

  await page.getByRole("button", { name: "차시 설정" }).click();
  await page.getByRole("button", { name: "수정", exact: true }).click();
  const orderInput = page.getByLabel("차시 번호");
  await expect(orderInput).toHaveValue("1");
  await orderInput.fill("5");
  await page.getByRole("button", { name: "저장", exact: true }).click();

  await expect.poll(() => state.regularPatchPayloads).toEqual([
    expect.objectContaining({ regular_order: 5 }),
  ]);
  await expect(page.getByText("차시가 수정되었습니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /5차시/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /1차시/ })).toHaveCount(0);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /5차시/ })).toBeVisible();
});

test("보강 범위의 추가 버튼은 보강 유형과 이름 입력을 바로 연다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
  };
  await page.setViewportSize({ width: 390, height: 640 });
  await openLecture(page, state);

  await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
  await page.getByRole("tab", { name: /^보강/ }).click();
  await page.getByRole("button", { name: "보강 추가" }).click();

  await expect(page.getByLabel("보강 이름")).toHaveValue("보강");
  await expect(page.getByRole("button", { name: /정규 진도와 별도의 추가 수업/ })).toHaveAttribute("aria-pressed", "true");
  const startTime = page.getByRole("button", { name: "시작 시간 선택", exact: true });
  await startTime.click();
  const timeDialog = page.getByRole("dialog", { name: "시간 선택", exact: true });
  await expect(timeDialog.getByLabel("분 단위 직접 입력")).toBeVisible();
  await expect.poll(async () => {
    const box = await timeDialog.boundingBox();
    return box
      ? box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 640
      : false;
  }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("exact-minute-time-390x640.png") });
  await timeDialog.getByLabel("분 단위 직접 입력").fill("19:20");
  await timeDialog.getByRole("button", { name: "적용", exact: true }).click();
  await expect(startTime).toContainText("오후 7:20");
});

test("정규 차시에 직보 이름을 지정해 생성하고 번호와 유형을 재조회 후 유지한다", async ({ page }, testInfo) => {
  for (const width of [1366, 390]) {
    const state: MockState = {
      supplementTitle: "토요일 심화 클리닉",
      patchTitles: [],
      createdSessionPayloads: [],
      persistCreatedSessions: true,
    };
    await page.setViewportSize({ width, height: 844 });
    await openLecture(page, state);
    await page.getByRole("button", { name: "수업 추가", exact: true }).click();
    await page.getByRole("button", { name: /정규 차시 추가/ }).click();
    await page.getByRole("button", { name: "직접 지정", exact: true }).click();
    await page.getByLabel("차시 번호").fill("직보");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("정규 차시 번호는 1 이상의 정수로 입력하세요.", { exact: true })).toBeVisible();
    await expect(page.getByLabel("보강 이름")).toHaveCount(0);
    expect(state.createdSessionPayloads).toHaveLength(0);
    await page.getByLabel("차시 번호").fill("7");
    await page.getByLabel("차시 이름 (선택)").fill("직보(직전보강)");
    if (width === 390) {
      const modalBody = page.locator(".modal-scroll-body");
      expect(await modalBody.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      for (const card of await page.locator(".session-block--create-type").all()) {
        expect(await card.evaluate((element) => {
          const description = element.querySelector(".session-block__desc");
          return description != null && description.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom - 4;
        })).toBe(true);
      }
      await page.screenshot({ path: testInfo.outputPath("named-session-390.png") });
    }

    await page.getByRole("button", { name: "저장", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "차시 생성 최종 확인" });
    await expect(confirmation.getByText("직보(직전보강)", { exact: true })).toBeVisible();
    await expect(confirmation.getByText("정규 차시", { exact: true })).toBeVisible();
    await confirmation.getByRole("button", { name: "확인하고 추가" }).click();
    await expect.poll(() => state.createdSessionPayloads).toHaveLength(1);
    expect(state.createdSessionPayloads?.[0]).toEqual(expect.objectContaining({
      lecture: LECTURE_ID,
      session_type: "REGULAR",
      regular_order: 7,
      title: "직보(직전보강) (14:00~16:00)",
      date: "2026-08-08",
    }));
    expect(state.createdSessionPayloads?.[0]).not.toHaveProperty("insert_after_order");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /직보/ })).toBeVisible();
    await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
    await expect(page.getByRole("button", { name: /직보/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
    await page.getByRole("tab", { name: /^보강/ }).click();
    await expect(page.getByRole("button", { name: /직보/ })).toHaveCount(0);
  }
});

test("정규 차시 이름 수정은 실패 후 입력을 보존하고 재시도·재조회·이름 지우기를 지원한다", async ({ page }, testInfo) => {
  const customTitle = "직보(직전보강) — 다음 차시 대비 핵심 개념과 오답 정리";
  for (const width of [1366, 390]) {
    const state: MockState = {
      regularOrder: 7,
      regularPatchFailures: 1,
      regularPatchPayloads: [],
      supplementTitle: "토요일 심화 클리닉",
      patchTitles: [],
    };
    await page.setViewportSize({ width, height: 844 });
    await openLecture(page, state);
    await page.getByRole("button", { name: "차시 설정", exact: true }).click();
    await page.getByRole("button", { name: "수정", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "차시 설정 편집" });
    const nameInput = dialog.getByLabel("차시 이름 (선택)");
    await nameInput.fill(customTitle);
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText("차시 이름을 저장하지 못했습니다. 다시 시도해 주세요.", { exact: true })).toBeVisible();
    await expect(nameInput).toHaveValue(customTitle);
    await expect(dialog.getByLabel("차시 번호")).toHaveValue("7");
    await expect(page.getByRole("button", { name: /^7차시/ })).toBeVisible();
    await expect.poll(async () => {
      const box = await dialog.boundingBox();
      return box != null && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 844;
    }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`regular-name-retry-${width}.png`) });
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(state.regularPatchPayloads).toHaveLength(2);
    for (const payload of state.regularPatchPayloads ?? []) {
      expect(payload).toMatchObject({ title: customTitle, regular_order: 7 });
      expect(payload).not.toHaveProperty("session_type");
      expect(payload).not.toHaveProperty("order");
    }
    await expect(page.getByRole("button", { name: /직보/ })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /직보/ }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${REGULAR_SESSION_ID}/attendance`));
    await expect(page.locator("main").getByText(customTitle, { exact: false }).first()).toBeVisible();
    if (width === 390) {
      await page.getByRole("button", { name: "차시 선택", exact: true }).click();
      await expect(page).toHaveURL(/view=sessions/);
      await expect(page.getByRole("heading", { name: "차시 선택", exact: true })).toBeInViewport({ ratio: 1 });
    } else {
      await page.getByRole("button", { name: "차시·수업일 펼치기", exact: true }).click();
    }
    await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
    await expect(page.getByRole("tab", { name: /정규 수업/ })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "차시 설정", exact: true }).click();
    await page.getByRole("button", { name: "수정", exact: true }).click();
    await nameInput.fill("");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(state.regularPatchPayloads?.at(-1)).toMatchObject({ title: "", regular_order: 7 });
    await expect(page.locator("main").getByText("7차시", { exact: false }).first()).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("main").getByText("7차시", { exact: false }).first()).toBeVisible();
    expect(sessionRows(state)[0]).toMatchObject({ session_type: "REGULAR", regular_order: 7, order: 1 });
  }
});

test("한 회차에서 만드는 여러 과제는 커트라인을 행마다 따로 저장한다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdHomeworkPayloads: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments`,
    { waitUntil: "domcontentloaded" },
  );

  await page.getByRole("button", { name: "과제 추가", exact: true }).first().click();
  const createDialog = page.getByRole("dialog", { name: "과제 만들기", exact: true });
  await expect(createDialog).toBeVisible();
  await waitForRenderSettled(page);
  await expect.poll(() => createDialog.evaluate((element) => (
    element.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length
  ))).toBe(0);
  await createDialog.getByRole("button", { name: "처음부터 만들기 제목, 만점, 커트라인, 기한 입력", exact: true }).click();
  await expect(page.getByText("1. 과제 제목부터 입력하세요", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "과제 만들기", exact: true })).toBeDisabled();
  await expect(page.getByText("제목을 입력하면 아래 과제 만들기 버튼이 활성화됩니다.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "점 (점수)", exact: true }).click();
  await page.getByLabel("과제 1 제목").fill("전자기유도");
  await expect(page.getByLabel("과제 1 제목")).toHaveValue("전자기유도");
  await page.getByLabel("과제 1 제목").fill("연산 복습");
  await page.getByLabel("과제 1 만점").fill("20");
  await page.getByLabel("과제 1 커트라인").fill("15");
  await page.getByRole("button", { name: "+ 추가", exact: true }).click();
  await page.getByLabel("과제 2 제목").fill("심화 서술형");
  await page.getByLabel("과제 2 만점").fill("30");
  await page.getByLabel("과제 2 커트라인").fill("24");
  await page.screenshot({
    path: testInfo.outputPath("homework-per-item-cutlines-390.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "2개 과제 만들기", exact: true }).click();

  await expect.poll(() => state.createdHomeworkPayloads?.length).toBe(2);
  expect(state.createdHomeworkPayloads).toEqual([
    expect.objectContaining({
      title: "연산 복습",
      max_score: 20,
      cutline_mode: "COUNT",
      cutline_value: 15,
    }),
    expect.objectContaining({
      title: "심화 서술형",
      max_score: 30,
      cutline_mode: "COUNT",
      cutline_value: 24,
    }),
  ]);
});

for (const width of [1366, 390]) {
  for (const kind of ["시험", "과제"] as const) {
    test(`@assessment-ime ${width}px ${kind} 연속 입력은 조합 키와 점수 오류를 보존한다`, async ({ page }, testInfo) => {
      const state: MockState = { supplementTitle: "입력 검증", patchTitles: [], createdExamPayloads: [], createdHomeworkPayloads: [] };
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((platform) => Object.defineProperty(navigator, "platform", { get: () => platform }), width === 1366 ? "Win32" : "iPhone");
      await openLecture(page, state);
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/${kind === "시험" ? "exams" : "assignments"}`);
      await page.getByRole("button", { name: `${kind} 추가`, exact: true }).first().click();
      await page.getByText(kind === "시험" ? "빠르게 여러 개 만들기" : "처음부터 만들기", { exact: true }).click();
      if (kind === "과제") await page.getByRole("button", { name: "점 (점수)", exact: true }).click();
      const title = page.getByLabel(`${kind} 1 제목`);
      const maximum = page.getByLabel(`${kind} 1 만점`);
      const cutline = page.getByLabel(`${kind} 1 커트라인`);
      const submit = page.getByRole("button", { name: `1개 ${kind} 만들기`, exact: true });
      const payloads = () => kind === "시험" ? state.createdExamPayloads! : state.createdHomeworkPayloads!;
      await title.fill("한글 단원평가");
      await expect(maximum).toHaveAttribute("type", "text");
      await expect(maximum).toHaveAttribute("inputmode", width === 1366 ? "text" : "decimal");
      await maximum.fill("0x10");
      await submit.click();
      await expect(page.getByText(/만점은/)).toBeVisible();
      expect(payloads()).toHaveLength(0);
      if (kind === "과제") {
        await maximum.fill("0.5");
        await expect(page.getByText(/만점은/)).toHaveCount(0);
        await cutline.fill("0");
        await submit.click();
        await expect(page.getByText(/만점은 1 이상/)).toBeVisible();
        expect(payloads()).toHaveLength(0);
      }
      await maximum.fill("50.5");
      await expect(page.getByText(/만점은/)).toHaveCount(0);
      await cutline.fill("");
      await submit.click();
      await expect(page.getByText(/커트라인은/)).toBeVisible();
      expect(payloads()).toHaveLength(0);
      if (kind === "과제") {
        await cutline.fill("24.5");
        await submit.click();
        await expect(page.getByText(/커트라인은 .*정수여야/)).toBeVisible();
        await expect(cutline).toHaveValue("24.5");
        expect(payloads()).toHaveLength(0);
      }
      await cutline.fill("25");
      await expect(page.getByText(/커트라인은/)).toHaveCount(0);
      const dialog = page.getByRole("dialog").filter({ has: title });
      await dialog.getByRole("button", { name: "+ 추가", exact: true }).click();
      const next = page.getByLabel(`${kind} 2 제목`);
      await expect(next).toBeFocused();
      await expect(title).toHaveValue("한글 단원평가");
      await expect(maximum).toHaveValue("50.5");
      await next.fill("다음 평");
      if (kind === "시험") {
        await page.getByLabel("시험 2 만점").fill("99.99");
        await page.getByLabel("시험 2 커트라인").fill("49.5");
        await next.focus();
      }
      await next.dispatchEvent("compositionstart");
      await page.keyboard.insertText("가");
      await next.dispatchEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
      await next.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
      // Exercise a blur before the final composition commit as well as the reverse order.
      if (width === 1366) await page.getByLabel(`${kind} 2 만점`).focus();
      await next.dispatchEvent("compositionend", { data: "가" });
      await next.focus();
      await next.dispatchEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true });
      await next.dispatchEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true });
      expect(payloads()).toHaveLength(0);
      await expect(next).toHaveValue("다음 평가");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "+ 추가", exact: true }).click();
      const third = page.getByLabel(`${kind} 3 제목`);
      await expect(third).toBeFocused();
      await expect(next).toHaveValue("다음 평가");
      await expect(cutline).toHaveValue("25");
      await third.fill("삼차 단원평가");
      await expect(dialog).toHaveJSProperty("scrollWidth", await dialog.evaluate((el) => el.clientWidth));
      await page.screenshot({ path: testInfo.outputPath(`assessment-ime-${width}-${kind}.png`) });
      await third.press("Enter");
      await expect.poll(() => payloads().length).toBe(3);
      expect(payloads()[0]).toMatchObject({ title: "한글 단원평가", max_score: 50.5, ...(kind === "시험" ? { pass_score: 25 } : { cutline_value: 25 }) });
      expect(payloads()[1]).toMatchObject({ title: "다음 평가" });
      if (kind === "시험") expect(payloads()[1]).toMatchObject({ max_score: 99.99, pass_score: 49.5 });
      expect(payloads()[2]).toMatchObject({ title: "삼차 단원평가" });
      await expect(dialog).toHaveCount(0);
      if (kind === "과제") {
        await page.reload();
        await expect(page.getByRole("heading", { name: "삼차 단원평가", exact: true })).toBeVisible();
      }
    });
  }
}

test("시험 빠른 생성은 잘못된 점수를 기본값으로 바꾸지 않고 처리 중 이탈을 잠근다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdExamPayloads: [],
    examCreateDelayMs: 1_000,
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams`,
    { waitUntil: "domcontentloaded" },
  );

  await page.getByRole("button", { name: "시험 추가", exact: true }).first().click();
  await page.getByText("빠르게 여러 개 만들기", { exact: true }).click();
  await page.getByLabel("시험 1 제목").fill("함수 단원평가");
  await page.getByLabel("시험 1 만점").fill("");
  await page.getByRole("button", { name: "1개 시험 만들기", exact: true }).click();
  await expect(page.getByText(/만점은 0보다 큰 숫자/)).toBeVisible();
  expect(state.createdExamPayloads).toHaveLength(0);

  await page.getByLabel("시험 1 만점").fill("50");
  await page.getByLabel("시험 1 커트라인").fill("60");
  await page.getByRole("button", { name: "1개 시험 만들기", exact: true }).click();
  await expect(page.getByText(/커트라인은 만점을 초과/)).toBeVisible();
  expect(state.createdExamPayloads).toHaveLength(0);

  await page.getByLabel("시험 1 커트라인").fill("30");
  await page.getByRole("button", { name: "1개 시험 만들기", exact: true }).click();
  await expect(page.getByRole("button", { name: "뒤로" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByText("처음부터 만들기", { exact: true })).toBeVisible();
  await expect.poll(() => state.createdExamPayloads?.length).toBe(1);
  await expect(page.getByText("처음부터 만들기", { exact: true })).toHaveCount(0);
  expect(state.createdExamPayloads?.[0]).toMatchObject({
    title: "함수 단원평가",
    max_score: 50,
    pass_score: 30,
  });
});

test("원본 없이 직접 채점 시험을 만들고 문항별 점수 입력을 선택한다", async ({ page }, testInfo) => {
  let releaseCreate!: () => void;
  let releaseEnrollment!: () => void;
  const createResponseGate = new Promise<void>((resolve) => { releaseCreate = resolve; });
  const enrollmentResponseGate = new Promise<void>((resolve) => { releaseEnrollment = resolve; });
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdExamPayloads: [],
    examSessionEnrollmentRows: [{
      id: 7701,
      session: REGULAR_SESSION_ID,
      enrollment: 501,
      enrollment_status: "ACTIVE",
      student_id: 8801,
      student_name: "김민준",
    }],
    examEnrollmentPuts: [],
    examCreateResponseGate: createResponseGate,
    examEnrollmentResponseGate: enrollmentResponseGate,
    examPdfExtractRequests: 0,
    examRequestSequence: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams`,
    { waitUntil: "domcontentloaded" },
  );

  const openCreate = page.getByRole("button", { name: "시험 추가", exact: true }).first();
  await expect(openCreate).toBeVisible({ timeout: 30_000 });
  await openCreate.click();
  await page.getByText(/시험지로 만들기|시험 설정해서 만들기/, { exact: true }).click();
  await expect.poll(() => state.examSessionEnrollmentReads).toBeGreaterThan(0);
  await page.getByLabel("시험명").fill("중2 서답형 단원평가");
  await page.getByRole("dialog").getByLabel("만점", { exact: true }).fill("99.99");
  await page.getByRole("dialog").getByLabel("커트라인", { exact: true }).fill("49.5");
  await page.getByRole("button", { name: /직접 채점/ }).first().click();
  await page.getByRole("button", { name: /점수 입력/ }).click();

  const dialog = page.getByRole("dialog").filter({ hasText: "시험 설정해서 만들기" });
  await expect(dialog.getByText(/시험 상세의 시험 자료 업로드/)).toBeVisible();
  await expect(
    dialog.locator(".modal-footer__side").getByText(/시험 상세에서 나중에 업로드/),
  ).toBeVisible();
  const workflowButtons = dialog.getByRole("group", { name: "채점 흐름" }).getByRole("button");
  const mobileButtonPositions = await workflowButtons.evaluateAll((buttons) => (
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return { x: Math.round(box.x), y: Math.round(box.y) };
    })
  ));
  expect(new Set(mobileButtonPositions.map(({ x }) => x)).size).toBe(1);
  expect(mobileButtonPositions[0].y).toBeLessThan(mobileButtonPositions[1].y);
  expect(mobileButtonPositions[1].y).toBeLessThan(mobileButtonPositions[2].y);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("no-source-configured-create-390.png"),
    fullPage: true,
  });

  const submit = page.getByRole("button", {
    name: /^(시험 만들고 자료 올리기|시험 만들기)$/,
  });
  await expect(submit).toBeEnabled();
  state.examRequestSequence = [];
  await submit.evaluate((element) => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  try {
    await expect.poll(() => state.examRequestSequence).toEqual(["create"]);
    await expect(dialog.getByRole("button", { name: "뒤로" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    releaseCreate();
    await expect.poll(() => state.examRequestSequence).toEqual([
      "create",
      "auto-enroll-read",
      "auto-enroll",
    ]);
    await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
  } finally {
    releaseCreate();
    releaseEnrollment();
  }

  await expect.poll(() => state.createdExamPayloads?.length).toBe(1);
  await expect(dialog).toHaveCount(0);
  expect(state.createdExamPayloads?.[0]).toMatchObject({
    title: "중2 서답형 단원평가",
    max_score: 99.99,
    pass_score: 49.5,
    grading_mode: "written",
    manual_grading_method: "score",
    choice_question_count: 0,
  });
  expect(state.examEnrollmentPuts).toEqual([[501]]);
  expect(state.examPdfExtractRequests).toBe(0);
  expect(state.examRequestSequence).toEqual([
    "create",
    "auto-enroll-read",
    "auto-enroll",
  ]);
});

test("성적 탭에서 시험 생성 후 답안 저장과 OMR 답안지 다운로드가 이어진다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    guidedExamFlow: true,
    guidedQuestionCount: 3,
    createdExamPayloads: [],
    examSessionEnrollmentRows: [],
    answerKeySaves: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/scores`, {
    waitUntil: "domcontentloaded",
  });

  await expect(page.getByRole("region", { name: "첫 시험 시작" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "시험을 만들어 보세요" })).toBeInViewport();
  await expect(page.getByRole("link", { name: "시험·성적표 사용 순서" })).toHaveAttribute("href", "/workspace/guide?topic=create-exam");
  await expect(page.getByRole("button", { name: "시험 추가", exact: true }).first()).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("scores-first-exam-390.png") });
  await page.getByRole("button", { name: "시험 추가", exact: true }).first().click();
  await page.getByText("시험 설정해서 만들기", { exact: true }).click();
  await page.getByLabel("시험명").fill("고1 OMR 단원평가");
  await page.getByRole("button", { name: "시험 만들기", exact: true }).click();

  const answerDialog = page.getByRole("dialog").filter({ hasText: "2. 답안 등록" });
  await expect(answerDialog).toBeVisible();
  await answerDialog.getByRole("spinbutton", { name: "전체 문항 수" }).fill("3");
  await answerDialog.getByRole("button", { name: "유형 저장" }).click();
  await expect.poll(() => state.guidedQuestionsInitialized).toBe(true);
  expect(await answerDialog.locator(".answer-key-omr-label").first().evaluate((element) =>
    (element as HTMLElement).offsetWidth
  )).toBeGreaterThanOrEqual(44);
  expect(await answerDialog.locator(".exam-omr-bubble").first().evaluate((element) =>
    (element as HTMLElement).offsetWidth
  )).toBeGreaterThanOrEqual(30);
  expect(await answerDialog.locator(".answer-key-row__bubbles").first().evaluate((element) =>
    element.scrollWidth <= element.clientWidth + 1
  )).toBe(true);
  const firstBubble = answerDialog.getByRole("checkbox", { name: "1번 1번 선택지" });
  await firstBubble.focus();
  await firstBubble.press("ArrowRight");
  await expect(answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" })).not.toBeChecked();
  await answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" }).press("Enter");
  await expect(answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" })).toBeChecked();
  await answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" }).press("Space");
  await expect(answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" })).not.toBeChecked();
  await answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" }).press("ArrowDown");
  await expect(answerDialog.getByRole("checkbox", { name: "2번 2번 선택지" })).not.toBeChecked();
  for (const row of await answerDialog.locator(".answer-key-row--choice").all()) {
    await row.locator(".answer-key-omr-label").nth(1).click();
  }
  await answerDialog.getByRole("button", { name: "자동 배점 설정", exact: true }).click();
  const allocation = page.getByRole("dialog", { name: "자동 배점 설정", exact: true });
  await allocation.getByRole("combobox", { name: "선택형 배점 방식" }).selectOption("manual");
  await allocation.getByRole("textbox", { name: "선택형 목표 총점" }).fill("100");
  await allocation.getByRole("button", { name: "편집기에 적용", exact: true }).click();
  await expect(answerDialog.getByText(/현재 \d+점 \/ 목표 100점/)).toBeVisible();
  await expect(answerDialog.getByRole("checkbox", { name: "1번 2번 선택지" })).toBeChecked();
  await answerDialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
  expect(state.answerKeySaves).toHaveLength(0);
  const mismatch = answerDialog.getByText("문항별 배점을 목표 총점에 맞추거나 자동 배점 설정에서 목표를 조정해 주세요.", { exact: true });
  await expect(mismatch).toBeVisible();
  await expect(mismatch).toBeFocused();
  await answerDialog.getByRole("button", { name: "만점에 맞게 균등 배점" }).click();
  await expect(mismatch).toHaveCount(0);
  await expect(answerDialog.locator(".answer-key-score-guide")).toHaveCount(0);
  await expect(answerDialog.locator(".answer-key-row--choice .answer-key-row__score-val")).toHaveText(["33.4점", "33.3점", "33.3점"]);
  await answerDialog.getByRole("button", { name: /답안 저장하고 다음/ }).click();
  await expect.poll(() => state.answerKeySaves?.length).toBe(1);
  await expect.poll(() => Object.keys(state.guidedQuestionScores ?? {}).length).toBe(3);
  expect(state.guidedQuestionScores).toEqual({ 99711: 33.4, 99712: 33.3, 99713: 33.3 });
  expect(state.answerKeySaves?.[0]).toMatchObject({ exam: 9971, answers: { "99711": "2", "99712": "2", "99713": "2" } });
  expect(state.answerKeySaves?.[0].answers).not.toHaveProperty("__score_adjustment__");

  const printDialog = page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" });
  await expect(printDialog).toBeVisible();
  await expect(page.getByText("문항별 배점을 목표 총점에 맞추거나 자동 배점 설정에서 목표를 조정해 주세요.", { exact: true })).toHaveCount(0, { timeout: 500 });
  await expect(printDialog.getByRole("button", { name: "OMR PDF 다운로드" })).toBeInViewport();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    printDialog.getByRole("button", { name: "OMR PDF 다운로드" }).click(),
  ]);
  expect(download.suggestedFilename()).toContain("OMR");
  await expect(printDialog.getByText("답안지 다운로드 완료")).toBeVisible();
  await printDialog.getByRole("button", { name: "설정 화면으로" }).click();
  await expect(page).toHaveURL(/\/exams\?examId=9971/);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "policy", "answers");
  const reopenAnswers = page.getByRole("button", { name: "문항·답안 확인", exact: true });
  await expect(reopenAnswers).toBeVisible({ timeout: 30_000 });
  await reopenAnswers.click();
  await expect(page.getByRole("dialog").locator(".answer-key-row--choice .answer-key-row__score-val")).toHaveText(["33.4점", "33.3점", "33.3점"]);
  await page.getByRole("dialog").getByRole("button", { name: "취소" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const assessmentPicker = page.getByTestId("session-assessment-remote");
  const pickerBox = await assessmentPicker.boundingBox();
  expect(pickerBox).not.toBeNull();
  expect(pickerBox!.width).toBeGreaterThan(330);
  expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(390);
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

for (const viewport of [{ width: 1366, height: 768 }, { width: 1100, height: 720 }, { width: 390, height: 844 }]) {
  test(`${viewport.width}px OMR 답안지에서 서술형 교사 채점란(Beta)을 켜고 미리보기를 다시 그린다`, async ({ page }, testInfo) => {
    const state: MockState = {
      supplementTitle: "토요일 심화 클리닉",
      patchTitles: [],
      guidedExamFlow: true,
      guidedQuestionsInitialized: true,
      guidedQuestionCount: 3,
      guidedEssayNumbers: [3],
      createdExamPayloads: [{
        title: "주간 테스트", max_score: 100, pass_score: 60,
        grading_mode: "mixed", manual_grading_method: "score",
      }],
      examSessionEnrollmentRows: [],
      answerKeySaves: [{ exam: 9971, answers: { "99711": "1", "99712": "2" } }],
      essayScoreMarks: { enabled: false, available: true, reason: "", patches: [] },
    };
    await page.setViewportSize(viewport);
    await openLecture(page, state);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams?examId=9971`, {
      waitUntil: "domcontentloaded",
    });
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "OMR 답안지" }).click();
    const option = dialog.getByRole("radiogroup", { name: "서술형 교사 채점란" });
    await expect(option).toBeVisible();
    await expect(dialog.getByText("서술형 교사 채점란", { exact: false }).first()).toContainText("Beta");
    await expect.poll(() => state.omrPreviewPosts ?? 0).toBeGreaterThan(0);
    const previewsBefore = state.omrPreviewPosts ?? 0;

    await option.getByRole("radio", { name: "사용", exact: true }).click();
    await expect.poll(() => state.essayScoreMarks?.patches).toEqual([true]);
    await expect(option.getByRole("radio", { name: "사용", exact: true })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText(/서술형 교사 채점란을 켰습니다/)).toBeVisible();
    await expect.poll(() => state.omrPreviewPosts ?? 0).toBeGreaterThan(previewsBefore);
    await expect(dialog.getByText(/스캔 후 자동으로 합산·확정합니다/)).toBeVisible();
    const pdf = page.waitForRequest(request => request.url().endsWith("/omr/pdf/"));
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "OMR PDF 다운로드" }).click();
    expect((await pdf).postDataJSON().essay_score_grid).toBe("exam");
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await dialog.screenshot({ path: testInfo.outputPath(`omr-essay-strip-option-${viewport.width}.png`) });

    await option.getByRole("radio", { name: "사용 안 함", exact: true }).click();
    await expect.poll(() => state.essayScoreMarks?.patches).toEqual([true, false]);
    await expect(option.getByRole("radio", { name: "사용 안 함", exact: true })).toHaveAttribute("aria-checked", "true");
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인" }).click();
    await dialog.getByRole("tab", { name: "OMR 답안지" }).click();
    await expect(option.getByRole("radio", { name: "사용", exact: true })).toBeEnabled();
    await expect(option.getByRole("radio", { name: "사용 안 함", exact: true })).toBeChecked();
    const reprinted = page.waitForRequest(request => request.url().endsWith("/omr/pdf/"));
    await dialog.getByRole("button", { name: "OMR PDF 다운로드" }).click();
    expect((await reprinted).postDataJSON()).not.toHaveProperty("essay_score_grid");
  });
}

test("서술형 배점이 없는 시험도 스캔 설정을 바꾸지 않고 수기 채점란을 인쇄한다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    guidedExamFlow: true,
    guidedQuestionsInitialized: true,
    guidedQuestionCount: 3,
    guidedEssayNumbers: [3],
    createdExamPayloads: [{
      title: "주간 테스트", max_score: 100, pass_score: 60,
      grading_mode: "mixed", manual_grading_method: "score",
    }],
    examSessionEnrollmentRows: [],
    answerKeySaves: [{ exam: 9971, answers: { "99711": "1", "99712": "2" } }],
    essayScoreMarks: {
      enabled: true, available: false, reason: "배점이 없는 서술형 문항이 있습니다.", patches: [],
    },
  };
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams?examId=9971`, {
    waitUntil: "domcontentloaded",
  });
  await openAssessmentWorkAction(page, "policy", "answers");
  await page.getByRole("button", { name: "문항·답안 확인" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "OMR 답안지" }).click();
  const option = dialog.getByRole("radiogroup", { name: "서술형 교사 채점란" });
  await expect(dialog.getByText(/배점이 없는 서술형 문항이 있습니다/)).toBeVisible();
  await expect(option.getByRole("radio", { name: "사용", exact: true })).toBeChecked();
  const pdf = page.waitForRequest(request => request.url().endsWith("/omr/pdf/"));
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "OMR PDF 다운로드" }).click();
  expect((await pdf).postDataJSON().essay_score_grid).toBe("paper");
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  expect(state.essayScoreMarks?.patches).toEqual([]);
});

async function openGuidedAnswerDialog(page: import("@playwright/test").Page, state: MockState) {
  await openLecture(page, state);
  await waitForRenderSettled(page);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/scores`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험 추가", exact: true }).first().click();
  await page.getByText("시험 설정해서 만들기", { exact: true }).click();
  await page.getByLabel("시험명").fill("정답 저장 확인 시험");
  await page.getByRole("button", { name: "시험 만들기", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "2. 답안 등록" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("spinbutton", { name: "전체 문항 수" }).fill(String(state.guidedQuestionCount ?? 1));
  await dialog.getByRole("button", { name: "유형 저장" }).click();
  await expect.poll(() => state.guidedQuestionsInitialized).toBe(true);
  return dialog;
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 1100, height: 720 }, { width: 390, height: 844 }]) {
  test(`@answer-scroll ${viewport.width}px 정답 목록을 휠로 끝까지 내려 저장하고 다시 연다`, async ({ page }, testInfo) => {
    const count = 20;
    const state: MockState = {
      supplementTitle: "토요일 심화 클리닉", patchTitles: [], guidedExamFlow: true,
      guidedQuestionCount: count, createdExamPayloads: [], examSessionEnrollmentRows: [],
      guidedQuestionScores: Object.fromEntries(Array.from({ length: count }, (_, index) => [99711 + index, 5])),
      answerKeySaves: [{ exam: 9971, answers: Object.fromEntries(Array.from({ length: count }, (_, index) => [99711 + index, "1"])) }],
    };
    await page.setViewportSize(viewport);
    const dialog = await openGuidedAnswerDialog(page, state);
    const first = dialog.getByRole("checkbox", { name: "1번 1번 선택지", exact: true });
    const last = dialog.getByRole("checkbox", { name: "20번 2번 선택지", exact: true });
    await expect(first).toBeChecked();
    await first.hover();
    await expect(last).not.toBeInViewport();
    await page.mouse.wheel(0, 10000);
    await expect(last).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "답안 저장하고 다음" })).toBeInViewport();
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await last.click();
    await page.screenshot({ path: testInfo.outputPath("answer-scroll.png") });
    await dialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
    await expect(page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" })).toBeVisible();
    expect(state.answerKeySaves?.[0]).toMatchObject({ exam: 9971, answers: { "99730": "1,2" } });
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams?examId=9971`);
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(page.locator("#assessment-policy")).toBeVisible();
    await waitForRenderSettled(page);
    await page.reload();
    await openAssessmentWorkAction(page, "policy", "settings");
    const settings = page.locator("#assessment-policy > details");
    if ((await settings.getAttribute("open")) === null) await settings.locator(":scope > summary").click();
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인" }).click();
    const reopened = page.getByRole("dialog").filter({ hasText: "답안 등록" });
    await reopened.getByRole("checkbox", { name: "1번 1번 선택지", exact: true }).hover();
    await page.mouse.wheel(0, 10000);
    const saved = reopened.getByRole("checkbox", { name: "20번 2번 선택지", exact: true });
    await expect(saved).toBeInViewport();
    await expect(saved).toBeChecked();
    await expect(reopened.getByRole("button", { name: "취소", exact: true })).toBeInViewport();
  });
}

test("정답 저장 응답 뒤 빈 재조회는 성공 처리하지 않고 입력을 보존하며 GET 재시도만 허용한다", async ({ page }) => {
  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉", patchTitles: [], guidedExamFlow: true,
    guidedQuestionCount: 1, createdExamPayloads: [], examSessionEnrollmentRows: [],
    answerKeySaves: [], answerKeyReadMode: "empty", answerKeyReadGate: readGate,
  };
  await page.setViewportSize({ width: 1366, height: 900 });
  const dialog = await openGuidedAnswerDialog(page, state);
  await dialog.getByRole("checkbox", { name: "1번 1번 선택지" }).click();
  await dialog.getByRole("checkbox", { name: "1번 4번 선택지" }).click();
  await dialog.getByRole("button", { name: "만점에 맞게 균등 배점" }).click();
  await dialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
  await expect(dialog.getByRole("checkbox", { name: "1번 1번 선택지" })).toBeDisabled();
  releaseRead();
  await expect(dialog.getByRole("alert")).toContainText("입력은 유지됩니다");
  await expect(dialog.getByRole("checkbox", { name: "1번 1번 선택지" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "1번 4번 선택지" })).toBeChecked();
  await expect(page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" })).toHaveCount(0);
  expect(state.answerKeyWriteCount).toBe(1);
  state.answerKeyReadMode = "error";
  await dialog.getByRole("button", { name: "저장 상태 확인" }).click();
  await expect(dialog.getByRole("alert")).toContainText("readback unavailable");
  expect(state.answerKeyWriteCount).toBe(1);
  state.answerKeyReadMode = "changed-answer";
  await dialog.getByRole("button", { name: "저장 상태 확인" }).click();
  await expect(dialog.getByRole("alert")).toContainText("입력값 또는 시험 소유자와 일치하지 않습니다");
  expect(state.answerKeyWriteCount).toBe(1);
  state.answerKeyReadMode = "normal";
  await dialog.getByRole("button", { name: "저장 상태 확인" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" })).toBeVisible();
  expect(state.answerKeyWriteCount).toBe(1);
  expect(state.answerKeySaves?.[0]).toMatchObject({ exam: 9971, answers: { "99711": "1,4" } });
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams?examId=9971`, { waitUntil: "domcontentloaded" });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await openAssessmentWorkAction(page, "policy", "settings");
    const settings = page.locator("#assessment-policy > details");
    await expect(settings).toBeVisible();
    if ((await settings.getAttribute("open")) === null) await settings.locator(":scope > summary").click();
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인" }).click();
    const reopened = page.getByRole("dialog").filter({ hasText: "답안 등록" });
    await expect(reopened.getByRole("checkbox", { name: "1번 1번 선택지" })).toBeChecked();
    await expect(reopened.getByRole("checkbox", { name: "1번 4번 선택지" })).toBeChecked();
    await reopened.getByRole("button", { name: "취소" }).click();
    if (attempt === 0) await page.reload({ waitUntil: "domcontentloaded" });
  }
});

test("기존 정답 수정은 구조 소유자와 복수 정답·기본점수 재조회가 일치할 때만 완료한다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉", patchTitles: [], guidedExamFlow: true,
    guidedQuestionCount: 1, createdExamPayloads: [], examSessionEnrollmentRows: [],
    answerKeySaves: [{ exam: 9971, answers: { "99711": "1", __score_adjustment__: { objective: 0.1 } } }],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openGuidedAnswerDialog(page, state);
  await dialog.getByRole("checkbox", { name: "1번 4번 선택지" }).click();
  await dialog.getByRole("button", { name: "만점에 맞게 균등 배점" }).click();
  state.answerKeyReadMode = "wrong-owner";
  await dialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
  await expect(dialog.getByRole("alert")).toContainText("시험 소유자와 일치하지 않습니다");
  expect(state.answerKeyWriteCount).toBe(1);
  state.answerKeyReadMode = "normal";
  await dialog.getByRole("button", { name: "저장 상태 확인" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" })).toBeVisible();
  expect(state.answerKeyWriteCount).toBe(1);
  expect(state.answerKeySaves?.[0]).toMatchObject({ exam: 9971, answers: { "99711": "1,4", __score_adjustment__: { objective: 0.1 } } });
});

test("정답 쓰기 실패는 초안을 유지하고 미저장 닫기는 취소할 수 있다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉", patchTitles: [], guidedExamFlow: true,
    guidedQuestionCount: 1, createdExamPayloads: [], examSessionEnrollmentRows: [],
    answerKeySaves: [], answerKeyWriteFailure: true,
  };
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openGuidedAnswerDialog(page, state);
  await dialog.getByRole("checkbox", { name: "1번 3번 선택지" }).click();
  await dialog.getByRole("button", { name: "만점에 맞게 균등 배점" }).click();
  await dialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
  await expect(dialog.getByRole("checkbox", { name: "1번 3번 선택지" })).toBeChecked();
  await dialog.getByRole("button", { name: "나중에" }).click();
  await expect(page.getByRole("button", { name: "입력 버리고 닫기" })).toBeVisible();
  await page.getByRole("button", { name: "취소", exact: true }).last().click();
  await expect(dialog).toBeVisible();
  state.answerKeyWriteFailure = false;
  await dialog.getByRole("button", { name: "답안 저장하고 다음" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "3. OMR 답안지 다운로드" })).toBeVisible();
  expect(state.answerKeyWriteCount).toBe(2);
});

test("성적 탭의 첫 시험 안내에서 현재 가이드의 해당 단계가 열린다", async ({ page }, testInfo) => {
  const state: MockState = { supplementTitle: "토요일 심화 클리닉", patchTitles: [] };
  await page.setViewportSize({ width: 1366, height: 900 });
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/scores`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByRole("region", { name: "첫 시험 시작" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("scores-first-exam-1366.png") });
  await page.getByRole("link", { name: "시험·성적표 사용 순서" }).click();
  await expect(page).toHaveURL(/\/workspace\/guide\?topic=create-exam$/);
  const article = page.getByRole("article", { name: "시험 생성·답안·응시 대상" });
  await expect(article.getByRole("heading", { name: "시험지와 답안지 준비" })).toBeVisible();
  await expect(article.getByText(/OMR 답안지 PDF/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("exam-score-guide-1366.png") });
  await page.goto(`${BASE}/workspace/guide#exam-score-guide`, { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/workspace\/guide\?topic=create-exam$/);
  await expect(article).toBeVisible();
  await page.reload();
  await expect(article).toBeVisible();
});

test("원본을 선택하면 생성과 자동 등록 뒤 기존 업로드 순서를 유지한다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdExamPayloads: [],
    examSessionEnrollmentRows: [{
      id: 7701,
      session: REGULAR_SESSION_ID,
      enrollment: 501,
      enrollment_status: "ACTIVE",
      student_name: "김민준",
    }],
    examEnrollmentPuts: [],
    examCreateDelayMs: 100,
    examEnrollmentUpdateDelayMs: 100,
    examPdfExtractDelayMs: 500,
    examPdfExtractRequests: 0,
    examRequestSequence: [],
  };
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/exams`,
    { waitUntil: "domcontentloaded" },
  );

  await page.getByRole("button", { name: "시험 추가", exact: true }).first().click();
  await page.getByText("시험 설정해서 만들기", { exact: true }).click();
  await expect.poll(() => state.examSessionEnrollmentReads).toBeGreaterThan(0);
  await page.getByLabel("시험명").fill("중2 서답형 원본 포함");
  await page.getByLabel("시험지 원본 (선택)").setInputFiles({
    name: "middle-written.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("source-present-regression"),
  });

  const dialog = page.getByRole("dialog").filter({ hasText: "시험 설정해서 만들기" });
  const desktopButtonPositions = await dialog
    .getByRole("group", { name: "채점 흐름" })
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().y)));
  expect(new Set(desktopButtonPositions).size).toBe(1);
  await page.screenshot({
    path: testInfo.outputPath("source-present-configured-create-desktop.png"),
    fullPage: true,
  });

  state.examRequestSequence = [];
  await dialog.getByRole("button", { name: "시험 만들고 자료 올리기", exact: true }).click();
  await expect.poll(() => state.examRequestSequence).toEqual([
    "create",
    "auto-enroll-read",
    "auto-enroll",
    "pdf-extract",
  ]);
  await expect(dialog.getByRole("button", { name: "뒤로" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.createdExamPayloads).toHaveLength(1);
  expect(state.examEnrollmentPuts).toEqual([[501]]);
  expect(state.examPdfExtractRequests).toBe(1);
  expect(state.examRequestSequence).toEqual([
    "create",
    "auto-enroll-read",
    "auto-enroll",
    "pdf-extract",
  ]);
});

test("같은 차시에서도 과제마다 숫자 채점과 완료 체크를 선택한다", async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdHomeworkPayloads: [],
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments`,
    { waitUntil: "domcontentloaded" },
  );

  await page.getByRole("button", { name: "과제 추가", exact: true }).first().click();
  await page.getByText("처음부터 만들기", { exact: true }).click();
  await page.getByLabel("과제 1 제목").fill("연산 30제");
  await page.getByRole("button", { name: "+ 추가", exact: true }).click();
  await page.getByLabel("과제 2 제목").fill("교재 지참 확인");
  await page.getByRole("group", { name: "과제 2 채점 방식" })
    .getByRole("button", { name: "통과형 (O/X)" })
    .click();
  await expect(page.getByText("점수나 만점 없이 두 상태로만 검사합니다.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 480 });
  const modalScrollBody = page.locator(".admin-modal__inner").filter({ hasText: "처음부터 만들기" }).locator(".modal-scroll-body");
  await expect.poll(() => modalScrollBody.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      overflowY: style.overflowY,
      canScroll: element.scrollHeight > element.clientHeight,
    };
  })).toEqual({ overflowY: "auto", canScroll: true });
  await page.getByRole("button", { name: "2개 과제 만들기", exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "2개 과제 만들기", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.locator(".modal-footer__side").evaluate((element) => element.clientWidth)).toBeGreaterThan(240);
  await expect.poll(() => page.getByRole("button", { name: "2개 과제 만들기", exact: true }).evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("homework-grading-modes-390.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "2개 과제 만들기", exact: true }).click();

  await expect.poll(() => state.createdHomeworkPayloads?.length).toBe(2);
  expect(state.createdHomeworkPayloads?.[0]).toMatchObject({
    title: "연산 30제",
    grading_mode: "SCORE",
    max_score: 100,
  });
  expect(state.createdHomeworkPayloads?.[1]).toEqual(expect.objectContaining({
    title: "교재 지참 확인",
    grading_mode: "COMPLETION",
  }));
  expect(state.createdHomeworkPayloads?.[1]).not.toHaveProperty("max_score");
  expect(state.createdHomeworkPayloads?.[1]).not.toHaveProperty("cutline_value");
});

test("과제 운영 설정을 한곳에서 저장하고 선택 과제 카드에만 반영한다", async ({ page }, testInfo) => {
  const state: MockState = {
    homeworkAssignmentIds: [501],
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdHomeworkPayloads: [
      {
        title: "연산 복습",
        max_score: 20,
        cutline_mode: "COUNT",
        cutline_value: 15,
        round_unit_percent: 5,
      },
      {
        title: "심화 서술형",
        max_score: 30,
        cutline_mode: "COUNT",
        cutline_value: 24,
        round_unit_percent: 5,
      },
    ],
    homeworkPatchPayloads: [],
  };
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`,
    { waitUntil: "domcontentloaded" },
  );

  const worklist = page.getByRole("navigation", { name: "과제 업무 흐름" });
  const selector = page.getByTestId("session-assessment-remote");
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const rows = worklist.getByRole("heading", { level: 3 });
    await expect(rows).toHaveCount(5);
    await expect(rows).toHaveText([/과제 대상/, /과제 자료/, /제출기한·평가 기준/, /과제 제출 확인/, /평가·결과/]);
    const submissionRow = worklist.locator('[data-stage="submissions"]');
    const submissionAction = submissionRow.getByTestId("assessment-action-submissions");
    await expect(submissionAction).toHaveAttribute("aria-pressed", "false");
    const pickerBox = (await selector.boundingBox())!;
    const listBox = (await worklist.boundingBox())!;
    const rowBox = (await submissionRow.boundingBox())!;
    const actionBox = (await submissionAction.boundingBox())!;
    if (width === 1366) expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(listBox.x);
    else expect(pickerBox.y + pickerBox.height).toBeLessThanOrEqual(listBox.y);
    expect(actionBox.x).toBeGreaterThanOrEqual(rowBox.x);
    expect(actionBox.x + actionBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
    expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height + 1);
    await worklist.scrollIntoViewIfNeeded();
    await worklist.screenshot({ path: testInfo.outputPath(`homework-worklist-${width}.png`), animations: "disabled" });
  }
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.locator('[aria-label="과제 운영 준비"]')).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 900 });
  const assessmentNavigation = page.getByTestId("session-assessment-remote");
  const assessmentWorkspace = page.locator(".session-assessment-workspace");
  await assessmentNavigation.evaluate(element => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) parent.scrollTop = 0;
  });
  const navigationBox = await assessmentNavigation.boundingBox();
  const workspaceBox = await assessmentWorkspace.boundingBox();
  expect(navigationBox!.x + navigationBox!.width).toBeLessThanOrEqual(workspaceBox!.x);
  expect(Math.abs(navigationBox!.y - workspaceBox!.y)).toBeLessThanOrEqual(1);
  await assessmentNavigation.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("homework-workspace-1366.png"), animations: "disabled" });
  await expect(page.getByText("과제 운영 설정", { exact: true })).toBeVisible();
  await expect(page.getByLabel("합격 기준 (점)")).toHaveValue("15");
  await page.locator('#assessment-policy input[type="date"]').fill("2026-08-09");
  await page.getByLabel("합격 기준 (점)").fill("17");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();

  await expect.poll(() => state.homeworkPatchPayloads?.length).toBe(1);
  expect(state.homeworkPatchPayloads?.[0]).toMatchObject({
    id: 9961,
    cutline_mode: "COUNT",
    cutline_value: 17,
    round_unit_percent: 5,
    meta: expect.objectContaining({ due_date: "2026-08-09" }),
  });
  await expect(page.getByRole("button", { name: /연산 복습.*기준 17점/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /심화 서술형.*기준 24점/ })).toBeVisible();

  const primaryAction = page.getByTestId("assessment-primary-action");
  await expect(page.getByRole("navigation", { name: "과제 업무 흐름" })).toBeVisible();
  await expect(primaryAction).toHaveText("제출 현황 보기");
  const shortcuts = page.getByRole("navigation", { name: "업무 바로가기", exact: true });
  await page.route(`**/results/admin/sessions/${REGULAR_SESSION_ID}/scores/`, route =>
    route.fulfill({ json: { meta: { exams: [], homeworks: [] }, rows: Array.from({ length: 24 }, (_, i) => ({
      enrollment_id: 501 + i, student_id: 701 + i, student_name: `연습생 ${i + 1}`,
      homeworks: [{ homework_id: 9961, block: { score: 18, max_score: 20, passed: true } }],
    })) } }));
  for (const width of [1366, 1100, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (width === 390) {
      await expect(shortcuts).toBeHidden();
      await expect(assessmentNavigation.getByRole("combobox", { name: "과제 선택" })).toHaveValue("9961");
      await openAssessmentWorkAction(page, "policy", "settings");
      await openAssessmentWorkAction(page, "results", "statistics");
    } else {
      await shortcuts.getByRole("button", { name: "대상 학생 바로가기", exact: true }).click();
      await expect(worklist.getByTestId("assessment-action-students")).toHaveAttribute("aria-pressed", "true");
      await shortcuts.getByRole("button", { name: "제출 현황 보기 바로가기", exact: true }).click();
      await expect(worklist.getByTestId("assessment-action-submissions")).toHaveAttribute("aria-pressed", "true");
      await shortcuts.getByRole("button", { name: "과제 통계 보기 바로가기", exact: true }).click();
    }
    await expect(worklist.getByTestId("assessment-action-statistics")).toHaveAttribute("aria-pressed", "true");
    await expect(worklist.getByText("점수 분포 (%)", { exact: true })).toBeVisible();
    if (width > 1000) {
      await worklist.getByRole("row").filter({ hasText: "연습생 18" }).evaluate(row =>
        row.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect.poll(() => assessmentWorkspace.evaluate(node => node.getBoundingClientRect().top)).toBeLessThan(0);
      await expect(assessmentNavigation.getByRole("button").filter({ hasText: "연산 복습" })).toBeInViewport({ ratio: 1 });
      await expect(shortcuts.getByRole("button", { name: "과제 통계 보기 바로가기", exact: true })).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({ path: testInfo.outputPath(`homework-statistics-navigation-${width}.png`), animations: "disabled" });
  }
  await openAssessmentWorkAction(page, "policy", "settings");
  for (const width of [1366, 1100, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectAssessmentHeaderActionLayout(page);
  }
  const homeworkPicker = assessmentNavigation.getByRole("combobox", { name: "과제 선택", exact: true });
  await expect(homeworkPicker).toHaveValue("9961");
  await homeworkPicker.selectOption({ label: "심화 서술형" });
  await expect(page.getByRole("heading", { name: "심화 서술형", exact: true })).toBeVisible();
  await homeworkPicker.selectOption("9961");
  await page.reload();
  await expect(homeworkPicker).toHaveValue("9961");
  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.getByLabel("합격 기준 (점)")).toHaveValue("17");
  await expect.poll(() => primaryAction.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  await page.screenshot({
    path: testInfo.outputPath("homework-assessment-cta-390.png"),
    fullPage: true,
  });
  await primaryAction.click();
  await expect(page.getByTestId("assessment-action-submissions")).toHaveAttribute("aria-pressed", "true");
  await expect(primaryAction).toHaveText("결과 보기");
});

for (const width of [1366, 390]) {
test(`@title-edit ${width}px 과제 제목 직접 수정은 기준을 보존하고 새로고침에도 유지된다`, async ({ page }, testInfo) => {
  const state: MockState = {
    supplementTitle: '토요일 심화 클리닉', patchTitles: [], enforceHomeworkVersion: true,
    createdHomeworkPayloads: [{ title: '연산 복습 오타', max_score: 100, cutline_mode: null, cutline_value: null,
      effective_cutline_mode: 'PERCENT', effective_cutline_value: 80, uses_session_cutline_default: true, meta: {} }],
    homeworkPatchPayloads: [],
  };
  await page.setViewportSize({ width, height: 844 });
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`);
  const header = page.locator('.assessment-detail-header');
  await header.getByRole('button', { name: /제목 수정/ }).click();
  const dialog = page.getByRole('dialog', { name: '과제 제목 수정', exact: true });
  const input = dialog.getByRole('textbox', { name: '과제 제목', exact: true });
  await expect(input).toBeEnabled();
  await input.fill('연산 복습 수정된 과제 제목');
  await page.screenshot({ path: testInfo.outputPath(`title-edit-homework-${width}.png`), animations: 'disabled' });
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(state.homeworkPatchPayloads).toEqual([{ id: 9961, title: '연산 복습 수정된 과제 제목' }]);
  expect(state.createdHomeworkPayloads![0].uses_session_cutline_default).toBe(true);
  await expect(header.getByRole('heading')).toHaveText('연산 복습 수정된 과제 제목');
  await page.reload();
  await expect(header.getByRole('heading')).toHaveText('연산 복습 수정된 과제 제목');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
}

test("차시 기본 기준 과제는 제목만 저장해도 상속을 유지하고 기한 없음은 준비 완료로 본다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdHomeworkPayloads: [{
      title: "공통 연산 복습",
      max_score: 100,
      cutline_mode: null,
      cutline_value: null,
      round_unit_percent: null,
      effective_cutline_mode: "PERCENT",
      effective_cutline_value: 80,
      effective_round_unit_percent: 5,
      uses_session_cutline_default: true,
      meta: {},
    }],
    homeworkPatchPayloads: [],
  };
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`,
    { waitUntil: "domcontentloaded" },
  );

  await openAssessmentWorkAction(page, "policy", "settings");
  await expect(page.getByText("현재 차시 기본 기준을 사용 중입니다", { exact: true })).toBeVisible();
  const noDeadlineItem = page.getByRole("button", { name: /제출기한: 기한 없이 운영/ });
  await expect(noDeadlineItem).toBeVisible();
  await expect(noDeadlineItem.locator("..")).toHaveAttribute("data-state", "ready");

  await page.getByLabel("합격 기준 (%)").fill("");
  await expect(page.getByRole("alert").filter({ hasText: "합격 기준을 입력해 주세요." })).toBeVisible();
  await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeDisabled();
  await page.getByLabel("합격 기준 (%)").fill("80");

  await page.getByRole("textbox", { name: "과제명", exact: true }).fill("공통 연산 복습 - 수정");
  await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();

  await expect.poll(() => state.homeworkPatchPayloads?.length).toBe(1);
  expect(state.homeworkPatchPayloads?.[0]).toEqual({ id: 9961, title: "공통 연산 복습 - 수정" });
  expect(state.createdHomeworkPayloads?.[0].uses_session_cutline_default).toBe(true);
});

test("과제 대상자 편집은 기존·추가·제외·최종 인원을 보여 주고 저장한다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    createdHomeworkPayloads: [{
      title: "연산 복습",
      max_score: 20,
      cutline_mode: "COUNT",
      cutline_value: 15,
      round_unit_percent: 5,
      meta: { due_date: "2026-08-09" },
    }],
    homeworkAssignmentIds: [501, 502],
    homeworkAssignmentPuts: [],
    homeworkAssignmentDelayMs: 1_000,
  };
  await page.setViewportSize({ width: 1100, height: 800 });
  await openLecture(page, state);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`,
    { waitUntil: "domcontentloaded" },
  );

  await openAssessmentWorkAction(page, "policy", "settings");
  const readinessSummary = page.locator('details[aria-label="과제 운영 준비"] > summary');
  await expect(readinessSummary).toBeVisible({ timeout: 30_000 });
  await readinessSummary.click();
  await expect(
    page.getByRole("button", { name: /대상 학생: 2명 등록/ }),
  ).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await openAssessmentWorkAction(page, "audience", "students");
  await page.getByRole("button", { name: "대상자 관리", exact: true }).click();

  const dialog = page.getByRole("dialog").filter({ hasText: "과제 대상 학생 관리" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("불러오는 중…", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("박지후 선택")).toBeVisible();
  await expect(dialog.getByText("기존").locator("..")).toContainText("2명");
  await expect(dialog.getByText("저장 후").locator("..")).toContainText("2명");

  await dialog.getByRole("button", { name: "박지후 이름으로 선택", exact: true }).click();
  await expect(
    dialog.getByRole("checkbox", { name: "박지후 선택", exact: true }),
  ).toBeChecked();
  await expect(dialog.getByText("추가").locator("..")).toContainText("+1");
  await expect(dialog.getByText("저장 후").locator("..")).toContainText("3명");
  const selectedNameButton = dialog.getByRole("button", {
    name: "박지후 이름으로 선택 해제",
    exact: true,
  });
  await selectedNameButton.focus();
  await expect(selectedNameButton).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "3명으로 저장", exact: true }).click();

  await expect.poll(() => state.homeworkAssignmentPuts?.length).toBe(1);
  expect(state.homeworkAssignmentPuts?.[0]).toEqual([501, 502, 503]);
});

for (const kind of ["exam", "homework"] as const) {
  test(`@assessment-list-recovery 390px ${kind} 캐시 목록 재조회 실패를 표시하고 선택을 유지하며 재시도한다`, async ({ page }, testInfo) => {
    const label = kind === "exam" ? "시험" : "과제";
    const state: MockState = {
      supplementTitle: "보충 수업", patchTitles: [], guidedExamFlow: true,
      createdExamPayloads: [{ title: "재조회 시험" }],
      createdHomeworkPayloads: [{ title: "재조회 과제", max_score: 20, cutline_mode: "COUNT", cutline_value: 10 }],
    };
    await page.setViewportSize({ width: 390, height: 844 });
    await openLecture(page, state);
    const listPath = kind === "exam" ? `/api/v1/results/admin/sessions/${REGULAR_SESSION_ID}/exams/` : "/api/v1/homeworks/";
    let failList = false;
    let listReads = 0;
    await page.route(url => url.pathname === listPath, async route => {
      expect(route.request().method()).toBe("GET");
      listReads += 1;
      if (failList) return route.fulfill({ status: 503, json: { detail: "목록 재조회 일시 실패" } });
      return route.fallback();
    });
    const suffix = kind === "exam" ? "exams?examId=9971" : "assignments?homeworkId=9961";
    const selectedId = kind === "exam" ? "9971" : "9961";
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/${suffix}`, { waitUntil: "domcontentloaded" });
    const navigation = page.getByTestId("session-assessment-remote");
    const picker = navigation.getByRole("combobox", { name: `${label} 선택`, exact: true });
    await expect(picker).toHaveValue(selectedId);
    await expect(picker.locator("option:checked")).toHaveText(`재조회 ${label}`);
    const readsBeforeFailure = listReads;
    failList = true;
    // Age the successful cache past the normal 10s stale time, then reconnect.
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 11_000));
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    await expect.poll(() => listReads).toBeGreaterThan(readsBeforeFailure);
    const error = navigation.getByRole("alert");
    await expect(error).toContainText(`${label} 목록을 불러오지 못했습니다`);
    await expect(error).toContainText("이전에 불러온 목록을 표시하고 있습니다.");
    await expect(picker).toHaveValue(selectedId);
    await error.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`${kind}-cached-error-390.png`), animations: "disabled" });
    failList = false;
    const payloads = kind === "exam" ? state.createdExamPayloads! : state.createdHomeworkPayloads!;
    payloads[0].title = `최신 ${label} 목록`;
    await error.getByRole("button", { name: "다시 불러오기", exact: true }).click();
    await expect(error).toBeHidden();
    await expect(picker).toHaveValue(selectedId);
    await expect(picker.locator("option:checked")).toHaveText(`최신 ${label} 목록`);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("수업 목록 조회 실패는 기존 화면을 비우지 않고 다시 불러온다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    sessionListFailures: 10,
  };
  await openLecture(page, state);

  const error = page.getByRole("alert");
  await expect(error).toContainText("수업 목록을 불러오지 못했습니다.");
  await expect(page.getByRole("region", { name: "최근 등록 알림톡 결과" })).toHaveCount(0);
  state.sessionListFailures = 0;
  await error.getByRole("button", { name: "다시 불러오기" }).click();

  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
  await expect.poll(() => state.sessionListRequests).toBeGreaterThanOrEqual(2);
});

test("반별 레인에서도 전체 보기와 정규·보강 분리 보기가 같은 목록을 안전하게 전환한다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    sectionMode: true,
  };
  await openLecture(page, state);

  await expect(page.getByText("수업 A반")).toBeVisible();
  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /토요일 심화 클리닉/ })).toBeVisible();

  await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /토요일 심화 클리닉/ })).toHaveCount(0);
  await page.getByRole("tab", { name: /^보강/ }).click();
  await expect(page.getByRole("button", { name: /토요일 심화 클리닉/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /1차시/ })).toHaveCount(0);
});

test("보기 필터와 보강 이름은 1366·1100·390px에서 접근 가능하다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "보강 (17:00~19:00)",
    patchTitles: [],
  };

  for (const viewport of [
    { width: 1366, height: 850 },
    { width: 1100, height: 760 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await openLecture(page, state);
    const supplementCard = page.getByRole("button", { name: /보강 \(17:00~19:00\)/ });
    await expect(supplementCard).toBeVisible();
    if (viewport.width === 390) {
      const clippedText = await supplementCard.evaluate((element) => (
        Array.from(element.querySelectorAll(".session-block__title, .session-block__desc"))
          .some((child) => child.scrollHeight > child.clientHeight)
      ));
      expect(clippedText).toBe(false);
    }
    await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
    await page.getByRole("tab", { name: /^보강/ }).click();
    await expect(page.getByRole("button", { name: /보강 \(17:00~19:00\)/ })).toBeVisible();
  }
});

test("정규 수업이 없는 범위는 정규 유형이 선택된 추가 모달로 이어진다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
    regularIncluded: false,
    createdSessionPayloads: [],
  };
  await openLecture(page, state);

  await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
  await expect(page.getByText("정규 수업이 아직 없습니다", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "정규 수업 추가", exact: true }).click();

  await expect(page.getByRole("button", { name: /정규 차시 추가/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "차시 생성 최종 확인" });
  await expect(confirmation.getByText("고1 Hyper 정규반", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("정규 차시", { exact: true })).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeFocused();
  expect(state.createdSessionPayloads).toHaveLength(0);
  await confirmation.getByRole("button", { name: "다시 확인" }).click();
  expect(state.createdSessionPayloads).toHaveLength(0);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByRole("alertdialog", { name: "차시 생성 최종 확인" })
    .getByRole("button", { name: "확인하고 추가" })
    .click();
  await expect.poll(() => state.createdSessionPayloads).toHaveLength(1);
});

test("다른 강의로 SPA 이동하면 이전 강의의 분리 보기 상태를 이어받지 않는다", async ({ page }) => {
  const state: MockState = {
    supplementTitle: "토요일 심화 클리닉",
    patchTitles: [],
  };
  await openLecture(page, state);

  await page.getByRole("button", { name: "정규·보강 나눠 보기", exact: true }).click();
  await page.getByRole("tab", { name: /^보강/ }).click();
  await expect(page.getByRole("tab", { name: /^보강/ })).toHaveAttribute("aria-selected", "true");

  await page.evaluate((lectureId) => {
    window.history.pushState({}, "", `/workspace/lectures/${lectureId}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, SECOND_LECTURE_ID);

  await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${SECOND_LECTURE_ID}$`));
  await expect(page.getByRole("button", { name: "전체 보기", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: /정규 수업/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /1차시/ })).toBeVisible();
});

for (const width of [1366, 390]) {
  test(`@policy-recovery ${width}px 과제 최초 조회·재조회 실패는 초안을 지키고 최신 설정 저장으로 복구한다`, async ({ page }, testInfo) => {
    const state: MockState = { supplementTitle: "보강", patchTitles: [], enforceHomeworkVersion: true, failHomeworkRead: true,
      createdHomeworkPayloads: [{ title: "복구 과제", max_score: 20, cutline_mode: "COUNT", cutline_value: 15, round_unit_percent: 5 }], homeworkPatchPayloads: [] };
    await page.setViewportSize({ width, height: 900 });
    await openLecture(page, state);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?homeworkId=9961`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("과제 정보를 불러오지 못했습니다.", { exact: true })).toBeVisible();
    state.failHomeworkRead = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await openAssessmentWorkAction(page, "policy", "settings");
    const input = page.getByLabel("합격 기준 (점)", { exact: true });
    await expect(input).toHaveValue("15");
    await input.fill("17");
    state.createdHomeworkPayloads![0] = { ...state.createdHomeworkPayloads![0], cutline_value: 16, updated_at: "2026-08-02T01:00:00Z" };
    await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "다른 화면에서 설정이 변경되었습니다" })).toBeVisible();
    state.failHomeworkRead = true;
    await page.getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    await expect(page.getByRole("button", { name: "다시 시도", exact: true })).toBeVisible();
    await expect(input).toHaveValue("17");
    await expect(page.getByRole("button", { name: "운영 설정 저장", exact: true })).toBeDisabled();
        await expect.poll(async () => {
      const box = await page.getByRole("button", { name: "다시 시도", exact: true }).boundingBox();
      return Boolean(box && box.height >= 44 && box.y >= 0 && box.y + box.height <= page.viewportSize()!.height);
    }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`homework-policy-read-failure-${width}.png`), animations: "disabled" });
    state.failHomeworkRead = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue("17");
    let releaseRead!: () => void;
    state.homeworkReadGate = new Promise<void>(resolve => { releaseRead = resolve; });
    const readsBefore = state.homeworkReadCount ?? 0;
    await page.getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "최신 설정 불러오기", exact: true }).click();
    try {
      await expect(input).toBeDisabled();
      await expect(input).toHaveValue("17");
      await expect(page.getByRole("button", { name: "최신 설정 불러오기", exact: true })).toBeDisabled();
      await expect.poll(() => state.homeworkReadCount).toBe(readsBefore + 1);
    } finally { state.homeworkReadGate = undefined; releaseRead(); }
    await expect(input).toHaveValue("16");
    await input.fill("18");
    await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
    await expect.poll(() => state.createdHomeworkPayloads![0].cutline_value).toBe(18);
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(input).toHaveValue("18");
    expect(state.homeworkPatchPayloads).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}


test("@policy-recovery 390px 열린 과제 템플릿은 조회 실패 중 저장을 막고 복구 후 연결한다", async ({ page }) => {
  const state: MockState = { supplementTitle: "보강", patchTitles: [],
    createdHomeworkPayloads: [{ title: "보존할 과제", max_score: 20, cutline_mode: "COUNT", cutline_value: 15 }] };
  await page.setViewportSize({ width: 390, height: 844 });
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "템플릿으로 저장", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "템플릿으로 저장" });
  state.failHomeworkRead = true;
  await page.clock.install();
  await page.clock.setFixedTime(new Date(Date.now() + 20_000));
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect(modal.getByRole("alert")).toContainText("현재 설정을 확인하지 못했습니다");
  await expect(modal.getByRole("button", { name: "저장", exact: true })).toBeDisabled();
  expect(state.homeworkTemplateSaves ?? 0).toBe(0);
  state.failHomeworkRead = false;
  await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(modal.getByRole("button", { name: "저장", exact: true })).toBeEnabled();
  await modal.getByRole("button", { name: "저장", exact: true }).click();
  await expect(modal).not.toBeVisible();
  expect(state.homeworkTemplateSaves).toBe(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "템플릿으로 저장됨", exact: true })).toBeVisible();
});


test("@policy-recovery 열린 워크북 업로드는 과제 조회 실패 뒤 파일을 유지하고 복구 후 저장한다", async ({ page }) => {
  const state: MockState = { supplementTitle: "보강", patchTitles: [], homeworkPdfUploads: 0,
    createdHomeworkPayloads: [{ title: "원본 복구 과제", max_score: 20, cutline_mode: "COUNT", cutline_value: 15, source_exam_id: 9988, source_status: "none" }] };
  await openLecture(page, state);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`, { waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "materials", "source");
  await page.getByRole("button", { name: "워크북 자료 올리기", exact: true }).click();
  const modal = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "닫기", exact: true }) });
  await modal.locator('input[type="file"]').first().setInputFiles({ name: "보존할-워크북.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
  state.failHomeworkRead = true;
  await page.clock.install();
  await page.clock.setFixedTime(new Date(Date.now() + 20_000));
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect(modal.getByRole("alert")).toContainText("선택한 파일은 유지됩니다");
  const upload = modal.getByRole("button", { name: "원본 보존 및 번호 인식", exact: true });
  await expect(upload).toBeDisabled();
  expect(state.homeworkPdfUploads ?? 0).toBe(0);
  await expect(modal.getByText("보존할-워크북.pdf", { exact: true })).toBeVisible();
  state.failHomeworkRead = false;
  await modal.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(upload).toBeEnabled();
  await upload.click();
  await expect(modal.getByText("워크북 원본 저장 완료", { exact: true })).toBeVisible();
  expect(state.homeworkPdfUploads).toBe(1);
  expect(state.homeworkSourceReads ?? 0).toBe(0);
});

for (const width of [390, 1366]) {
  test(`@jsw-create 시험 설정에서 고른 원본을 기기에 두고 답안 저장 후 직접 자른다 ${width}`, async ({page}) => {
    const { installPreviewOrigin } = await import("../helpers/jeongseongwonPreviewOrigin");
    const { createLocalJwt } = await import("../helpers/localAuthApiStubs");
    const code = "jeongseongwon-lab";
    const token = createLocalJwt(code);
    const origin = await installPreviewOrigin(page, BASE, undefined, {token, role:"teacher"});
    await page.addInitScript(({token,code}) => {
      localStorage.setItem("access",token); localStorage.setItem("tenant_code",code); localStorage.setItem("refresh",token);
    }, {token,code});
    const state: MockState = {
      supplementTitle:"테스트", patchTitles:[], guidedExamFlow:true, guidedQuestionCount:3,
      createdExamPayloads:[], examSessionEnrollmentRows:[], answerKeySaves:[], examPdfExtractRequests:0,
    };
    await installApi(page,state);
    await page.route("**/api/v1/core/program/", route=>route.fulfill({json:{tenantCode:code,display_name:"QA",is_active:true,feature_flags:{}}}));
    await page.route("**/api/v1/core/me/", route=>route.fulfill({json:{id:12,username:"qa",name:"QA",is_staff:true,tenantRole:"teacher",must_change_password:false}}));
    await page.setViewportSize({width,height:880});
    await page.goto(origin+`/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/scores`,{waitUntil:"domcontentloaded"});
    const addExam = page.getByRole("button",{name:"시험 추가",exact:true}).first();
    await expect(addExam).toBeVisible({timeout:30000});
    await addExam.click();
    await page.getByText("시험 설정해서 만들기",{exact:true}).click();
    await page.getByLabel("시험명").fill("QA 문제지");
    await expect(page.getByRole("radio",{name:"자동 분류"})).toBeChecked();
    await page.getByRole("radio",{name:"직접 자르기"}).check();
    const submit=page.getByRole("button",{name:"시험 만들고 답안 등록"});
    await submit.click();
    await expect(page.getByText(/직접 자를 PDF/)).toBeVisible();
    expect(state.createdExamPayloads).toHaveLength(0);
    const paper=await page.evaluate(()=>{
      const c=document.createElement("canvas");c.width=600;c.height=300;
      const g=c.getContext("2d")!; g.fillStyle="white";g.fillRect(0,0,600,300);
      g.fillStyle="black";g.fillText("01. Question",80,70);
      return c.toDataURL();
    });
    await page.getByLabel("직접 자를 문제지").setInputFiles({name:"original.png",mimeType:"image/png",buffer:Buffer.from(paper.split(",")[1],"base64")});
    await submit.click();
    const answers=page.getByRole("dialog").filter({hasText:"2. 답안 등록"});
    await answers.getByRole("spinbutton",{name:"전체 문항 수"}).fill("3");
    await answers.getByRole("button",{name:"유형 저장"}).click();
    await expect(answers.locator(".answer-key-row--choice")).toHaveCount(3);
    for(const row of await answers.locator(".answer-key-row--choice").all()) await row.locator(".answer-key-omr-label").nth(1).click();
    await answers.getByRole("button",{name:"만점에 맞게 균등 배점"}).click();
    await answers.getByRole("button",{name:"답안 저장하고 다음"}).click();
    const editor=page.getByRole("region",{name:"문제지 직접 자르기"});
    await expect(editor).toContainText("original.png");
    await expect(editor.getByRole("button",{name:"영역 초기화"})).toBeEnabled();
    expect(state.examPdfExtractRequests).toBe(0);
    expect(state.answerKeySaves).toHaveLength(1);
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole("button",{name:"OMR 답안지로",exact:true}).click();
    await expect(page.getByText("3. OMR 답안지 다운로드")).toBeVisible();
  });
}


for (const width of [1366, 1100, 390]) {
  test(`${width}px 기존 워크북 22문항에 새 후보 27개 중 확인한 이미지만 반영한다`, async ({ page }) => {
    const homework = { title: "교체 검수 과제", max_score: 22, cutline_mode: "COUNT", cutline_value: 15,
      source_exam_id: 9988, source_status: "ready" };
    await page.setViewportSize({ width, height: 880 });
    await openLecture(page, { supplementTitle: "보강", patchTitles: [], createdHomeworkPayloads: [homework] });
    const path = `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`;
    const image = '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="75"><rect width="150" height="75" fill="white"/></svg>';
    const rows = Array.from({ length: 27 }, (_, i) => ({
      id: 100 + i, number: i + 1, position: i + 1, image_version: "v" + i, page_index: i,
      included: true, engine: "pdf", answer: "4", problem_image_url: "data:image/svg+xml," + encodeURIComponent(image),
    }));
    const numbers = rows.slice(0, 22).map(row => row.number);
    const writes: { items: { id: number; included: boolean; number: number; answer?: string }[] }[] = [];
    await page.route("**/exams/9988/question-images/**", route => {
      if (new URL(route.request().url()).searchParams.has("kind")) {
        return route.fulfill({ contentType: "image/svg+xml", body: image });
      }
      return route.fulfill({ json: { status: writes.length ? "ready" : "review_required", sources: ["problem"],
        can_add: false, items: writes.length ? rows.slice(0, 22) : rows } });
    });
    await page.route("**/exams/9988/segmentation-review/", route => route.fulfill({ json: {
      exam_id: 9988, status: writes.length ? "ready" : "review_required", grading_mode: "mixed", choice_question_count: 20,
      existing_question_numbers: writes.length ? [] : numbers, items: writes.length ? [] : rows,
    } }));
    await page.route("**/exams/9988/segmentation-review/approve/", route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { exam_id: 9988, status: "ready", total_questions: 22 } });
    });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "materials", "source");
    const open = page.getByRole("button", { name: "문항 이미지 확인·수정" });
    await open.click();
    await page.getByRole("button", { name: "새 이미지 검수" }).click();
    const review = page.getByRole("region", { name: "기존 문항 이미지 검수" });
    await expect(review.getByText(/후보 23~27번은 반영하지 않습니다/)).toBeVisible();
    await expect(review.getByRole("button", { name: "제외", exact: true })).toHaveCount(5);
    await expect(review.getByRole("spinbutton", { name: "선택형 문항 수" })).toHaveCount(0);
    await expect(review.getByRole("textbox", { name: /번 정답/ })).toHaveCount(0);
    const confirm = review.getByRole("checkbox", { name: /교체할 번호와 제외한 후보/ });
    const apply = review.getByRole("button", { name: "22개 문항 이미지 반영" });
    await expect(apply).toBeDisabled();
    await confirm.check();
    await expect(apply).toBeEnabled();
    await review.getByRole("button", { name: "제외", exact: true }).first().click();
    await expect(confirm).not.toBeChecked();
    await expect(review.getByText(/교체 가능한 기존 문항 번호를 입력/)).toBeVisible();
    const target = review.getByRole("spinbutton", { name: "23번째 후보 문항 번호", exact: true });
    await target.fill("1");
    await expect(review.getByText("수록할 문항 번호가 중복되었습니다.")).toBeVisible();
    await review.getByRole("button", { name: "수록", exact: true }).first().click();
    await expect.poll(() => review.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await confirm.check();
    await apply.click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ review_existing_images: true, acknowledge_segmentation_warnings: true });
    expect(writes[0]).not.toHaveProperty("mixed_choice_count");
    expect(writes[0].items.filter(item => item.included)).toHaveLength(22);
    expect(writes[0].items[22]).toMatchObject({ id: 122, number: 1, included: true });
    expect(writes[0].items.every(item => item.answer == null)).toBe(true);
    await expect(review).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "materials", "source");
    await open.click();
    await expect(page.getByRole("button", { name: "22번 문제 확대·수정" })).toBeVisible();
    await expect(page.getByRole("button", { name: "새 이미지 검수" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "문항 추가", exact: true })).toHaveCount(0);
  });

  test(`${width}px 워크북 캡처 등록과 개별 해설 교체는 오류 후에도 문항을 보존한다`, async ({ page }, testInfo) => {
    const homework = { title: "합성 영어 문제집", max_score: 20, cutline_mode: "COUNT", cutline_value: 15,
      source_exam_id: 9988, source_status: "none" };
    await page.setViewportSize({ width, height: 880 });
    await openLecture(page, { supplementTitle: "보강", patchTitles: [], createdHomeworkPayloads: [homework] });
    const path = `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${REGULAR_SESSION_ID}/assignments?assessment=homework%3A9961`;
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 560; canvas.height = 160;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white"; context.fillRect(0, 0, 560, 160);
      context.fillStyle = "black"; context.font = "21px sans-serif";
      context.fillText("1. Select the correct phrase.", 30, 42);
      context.fillText("She reads the book every evening.", 30, 92);
      context.fillRect(73, 98, 50, 2);
      return canvas.toDataURL().split(",")[1];
    }), "base64");
    let version = 0;
    const row = () => ({ id: 12, number: 1, page_index: 0, image_version: String(version),
      problem_image_url: "captured", explanation_image_url: version > 1 ? "saved" : "" });
    let failed = false;
    await page.route("**/exams/9988/question-images/**", async route => {
      if (route.request().method() === "GET") {
        if (new URL(route.request().url()).searchParams.has("kind")) {
          return route.fulfill({ contentType: "image/png", body: png });
        }
        return route.fulfill({ json: { status: homework.source_status, sources: [], items: version ? [row()] : [] } });
      }
      const body = route.request().postDataBuffer()!.toString("latin1");
      expect(body).toContain('name="file"');
      expect(body).toContain(version ? "explanation" : "problem");
      if (!failed) {
        failed = true;
        return route.fulfill({ status: 400, json: { detail: "선택한 이미지를 다시 확인해 주세요." } });
      }
      version++;
      homework.source_status = "review_required";
      return route.fulfill({ json: { id: 12, number: 1, status: homework.source_status } });
    });
    await page.route("**/exams/9988/segmentation-review/", route => route.fulfill({
      json: { exam_id: 9988, status: homework.source_status, grading_mode: "written", items: [{
        ...row(), position: 1, engine: "manual", manual_images: true, included: true,
        problem_image_url: "data:image/png;base64," + png.toString("base64"), explanation_image_url: "",
      }] },
    }));
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "materials", "source");
    const open = page.getByRole("button", { name: "캡처 등록·수정" });
    await open.click();
    const modal = page.getByRole("dialog").filter({ hasText: /문제·해설 이미지|새 문항 문제 이미지|1번 (문제|해설) 이미지/ });
    await modal.getByRole("button", { name: "문항 추가" }).click();
    const file = { name: "capture.png", mimeType: "image/png", buffer: png };
    await modal.locator('input[type="file"]').setInputFiles(file);
    const save = modal.getByRole("button", { name: "이미지 저장" });
    await save.click();
    await expect(modal.getByRole("alert")).toContainText("선택한 이미지를 다시 확인해 주세요.");
    await expect(modal.getByAltText("1번 문제")).toBeVisible();
    await save.click();
    await modal.getByRole("button", { name: "1번 해설 등록" }).click();
    await modal.locator('input[type="file"]').setInputFiles(file);
    await modal.getByRole("button", { name: "이 이미지 자르기" }).click();
    await modal.getByRole("button", { name: "영역 초기화" }).click();
    await expect.poll(() => modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await modal.screenshot({ path: testInfo.outputPath("crop.png") });
    await modal.getByRole("button", { name: "선택 영역 저장" }).click();
    await expect(modal.getByRole("button", { name: "1번 해설 확대·수정" })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "materials", "source");
    await open.click();
    await modal.getByRole("button", { name: "1번 문제 확대·수정" }).click();
    await modal.getByRole("button", { name: "두 배로 확대" }).click();
    await expect(modal.getByAltText("1번 문제")).toBeVisible();
    await expect.poll(() => modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    expect(version).toBe(2);
  });
}
