import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { runHomeworkCorrectionFixture } from "../helpers/homeworkCorrectionFixture";
import { expect, test, type Page } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { realMessagingSkipReason } from "../helpers/safety";
import { createScoreExitReceiver } from "../helpers/scoreExitReceiver";
import { readFile, writeFile } from "node:fs/promises";
import ExcelJS from "exceljs";

type ScoreRouteOptions = {
  studentNames?: string[];
  examTitle?: string;
  extraExamTitles?: string[];
  initialScores?: Array<number | null>;
  examMaxScore?: number;
  rowExamMaxScores?: number[];
  includeExamRetake?: boolean;
  includeSecondExam?: boolean;
  secondExamMaxScore?: number;
  examTotalMaxScore?: number;
  initialSubjectiveScores?: Array<number | null>;
  initialCorrectionStatuses?: Array<"PENDING" | "COMPLETED" | "NOT_REQUIRED" | null>;
  initialDraft?: unknown[];
  includeHomework?: boolean;
  homeworkMaxScore?: number;
  initialHomeworkScores?: Array<number | null>;
  homeworkSubmissionStates?: Array<"needs_submission" | "awaiting_review" | null>;
  completedAssessmentProgress?: boolean;
  homeworkTeacherDecisions?: Array<"accepted" | "corrected" | null>;
  homeworkAssignedRows?: boolean[];
  homeworkGradingMode?: "SCORE" | "COMPLETION";
  homeworkMetaStatuses?: string[];
  scoreSummaryColumnDefault?: "exam_wrong";
  assessmentStatusDisplay?: "wrong_completion";
  scoreOutputMode?: "anonymous_billboard";
  withOverdueReminder?: boolean;
  nullScoresPassedFalse?: boolean;
  nullHomeworkScoresPassedFalse?: boolean;
  examAssignedRows?: boolean[];
  attendanceStatuses?: string[];
  assessmentTodoEligible?: boolean[];
  rowClinicRequired?: boolean[];
  rowNameHighlightClinicTarget?: boolean[];
  rowNameHighlightFollowupRequired?: boolean[];
  includeCorrectionPendingCounts?: boolean;
  scorePatchProjectionReady?: boolean;
  scoreSheetReadSequence?: Array<"ready" | "pending" | "provisional" | "error" | "missing-first">;
  activeEditors?: Array<{
    client_id: string;
    editor_user_id: number;
    editor_name: string;
    has_pending_changes?: boolean;
    active_cell: { enrollmentId: number } & (
      | { type: "homework"; homeworkId: number }
      | { type: "exam"; examId: number; sub: "total" | "objective" | "subjective" }
      | { type: "exam"; examId: number; sub: "item"; questionId: number }
    );
  }>;
};

function createLocalJwt() {
  const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    exp: now + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function openScores(
  page: Page,
  routeOptions: ScoreRouteOptions = {},
  navigationTimeoutMs = 45_000,
  baseUrl = getBaseUrl("admin"),
): Promise<void> {
  const mockOnlyReason = realMessagingSkipReason(baseUrl, "", "0");
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(baseUrl),
    mockOnlyReason ?? "성적 입력 route-mock 검증은 로컬 dev 서버 전용",
  );
  await installLocalAuthApiStubs(page, {
    programFeatureFlags: {
      ...(routeOptions.scoreOutputMode ? { score_output_mode: routeOptions.scoreOutputMode } : {}),
      ...(routeOptions.scoreSummaryColumnDefault
        ? { score_summary_column_default: routeOptions.scoreSummaryColumnDefault }
        : {}),
      ...(routeOptions.assessmentStatusDisplay
        ? { assessment_status_display: routeOptions.assessmentStatusDisplay }
        : {}),
    },
  });
  await installTenantOneInitScript(page);
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
  }, createLocalJwt());
  await installScoreRoutes(page, routeOptions);
  await page.goto(`${baseUrl}/workspace/lectures/9001/sessions/9002/scores`, {
    waitUntil: "domcontentloaded",
    timeout: navigationTimeoutMs,
  });
  await expect(page).toHaveURL(/\/workspace\/lectures\/9001\/sessions\/9002\/scores/);
  await expect(page.locator(".scores-entry-page")).toBeVisible({ timeout: navigationTimeoutMs });
}

function scoreDraftStatus(page: Page) {
  return page.getByRole("group", { name: "성적 편집과 출력", exact: true }).getByRole("status");
}

async function ensureScoreEditing(page: Page, loadingTimeoutMs = 30_000): Promise<void> {
  const cells = page.locator(".ds-scores-cell-editable");
  const saveAndLockButton = page.getByRole("button", { name: "점수 입력 마침", exact: true });
  const isStableEditingState = await saveAndLockButton.isVisible().catch(() => false)
    && await cells.first().isVisible().catch(() => false);
  if (isStableEditingState) return;

  const editButton = page.getByRole("button", { name: "수정", exact: true });
  await expect(editButton).toBeVisible({ timeout: loadingTimeoutMs });
  await expect(editButton).toBeEnabled({ timeout: loadingTimeoutMs });
  await editButton.click();
  await expect(saveAndLockButton).toBeVisible({ timeout: loadingTimeoutMs });
  await expect(cells.first()).toBeVisible({ timeout: loadingTimeoutMs });
}

const scorePatches: Array<Record<string, unknown>> = [];
const homeworkPatches: Array<Record<string, unknown>> = [];
const assignmentPuts: Array<{ path: string; enrollmentIds: number[] }> = [];
const correctionPatches: Array<Record<string, unknown>> = [];
const retakePatches: Array<Record<string, unknown>> = [];
const scorePatchHeaders: Array<Record<string, string>> = [];
const draftPuts: Array<Record<string, unknown>> = [];
const draftCommits: Array<Record<string, unknown>> = [];
let currentScores: Array<number | null> = [65, 52];
let currentSubjectiveScores: Array<number | null> = [5, 10];
let currentCorrectionStatuses: Array<"PENDING" | "COMPLETED" | "NOT_REQUIRED" | null> = ["PENDING", "PENDING"];
let currentDraft: unknown[] = [];
let failNextDraftCommit = false;
let failNextLeaseRelease = false;
let failNextDraftPut = false;
let failNextPresenceDraftPut = false;
let holdNextPresenceDraftPut = false;
let heldPresenceDraftPutStarted = false;
let releaseHeldPresenceDraftPut: (() => void) | null = null;
let holdNextDraftGet = false;
let heldDraftGetStarted = false;
let heldDraftGetCompleted = false;
let releaseHeldDraftGet: (() => void) | null = null;
let delayNextScorePatchMs = 0;
let includeHomework = false;
let homeworkMaxScore = 100;
let homeworkGradingMode: "SCORE" | "COMPLETION" = "SCORE";
let homeworkAssignedRows = [false, true];
let currentHomeworkScores: Array<number | null> = [null, 45];
let currentHomeworkMetaStatuses: Array<string | null> = [null, null];
let currentHomeworkVersions: Array<string | null> = [null, "2026-08-30T09:00:02+09:00"];
let homeworkVersionCounter = 2;
let activeEditors: NonNullable<ScoreRouteOptions["activeEditors"]> = [];
let currentExamRetakeScore = 90;
  let currentServerActiveCell: unknown = null;
const serverDraftMutationOrder: string[] = [];
const presenceConflictCells: unknown[] = [];

async function installScoreRoutes(page: Page, options: ScoreRouteOptions = {}): Promise<void> {
  scorePatches.length = 0;
  homeworkPatches.length = 0;
  assignmentPuts.length = 0;
  correctionPatches.length = 0;
  retakePatches.length = 0;
  scorePatchHeaders.length = 0;
  draftPuts.length = 0;
  draftCommits.length = 0;
  currentScores = [...(options.initialScores ?? [65, 52])];
  let examAssignedRows = [...(options.examAssignedRows ?? currentScores.map(() => true))];
  const examMaxScore = options.examMaxScore ?? 100;
  const rowExamMaxScores = options.rowExamMaxScores ?? currentScores.map(() => examMaxScore);
  currentSubjectiveScores = [...(
    options.initialSubjectiveScores
    ?? currentScores.map((score) => (score == null ? null : 0))
  )];
  currentCorrectionStatuses = [...(
    options.initialCorrectionStatuses
    ?? currentScores.map((score) => (score == null ? null : score >= 100 ? "NOT_REQUIRED" : "PENDING"))
  )];
  currentDraft = [...(options.initialDraft ?? [])];
  failNextDraftCommit = false;
  failNextLeaseRelease = false;
  failNextDraftPut = false;
  failNextPresenceDraftPut = false;
  holdNextPresenceDraftPut = false;
  heldPresenceDraftPutStarted = false;
  releaseHeldPresenceDraftPut = null;
  holdNextDraftGet = false;
  heldDraftGetStarted = false;
  heldDraftGetCompleted = false;
  releaseHeldDraftGet = null;
  delayNextScorePatchMs = 0;
  includeHomework = options.includeHomework ?? false;
  homeworkMaxScore = options.homeworkMaxScore ?? 100;
  homeworkGradingMode = options.homeworkGradingMode ?? "SCORE";
  homeworkAssignedRows = [...(options.homeworkAssignedRows ?? [false, true])];
  currentHomeworkScores = [...(options.initialHomeworkScores ?? [null, 45])];
  currentHomeworkMetaStatuses = currentHomeworkScores.map((_, index) => options.homeworkMetaStatuses?.[index] ?? null);
  currentHomeworkVersions = currentHomeworkScores.map((score, index) => (
    score == null ? null : `2026-08-30T09:00:${String(index + 1).padStart(2, "0")}+09:00`
  ));
  homeworkVersionCounter = currentHomeworkScores.length;
  activeEditors = [...(options.activeEditors ?? [])];
  currentExamRetakeScore = 90;
  currentServerActiveCell = null;
  serverDraftMutationOrder.length = 0;
  presenceConflictCells.length = 0;
  let scoreSheetReadCount = 0;

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === "GET" && path === "/api/v1/results/admin/sessions/9002/work-roster/") {
      return route.fulfill({ json: { lecture_id: 9001, session_id: 9002, schedule_id: null, unset: [], grading: [] } });
    }
    if (method === "GET" && path === "/api/v1/billing/overdue-notices/") {
      const results = options.withOverdueReminder ? [{
        tenant_name: "테스트 학원", state: "UNPAID", total_amount: 198000, days_overdue: 12,
        period_start: "2026-09-01", period_end: "2026-09-30", due_date: "2026-09-15",
      }] : [];
      return route.fulfill({ json: { count: results.length, next: null, results } });
    }

    if (/\/api\/v1\/results\/admin\/sessions\/\d+\/scores\/$/.test(path) && method === "GET") {
      const readState = options.scoreSheetReadSequence?.[
        Math.min(scoreSheetReadCount, (options.scoreSheetReadSequence?.length ?? 1) - 1)
      ] ?? "ready";
      scoreSheetReadCount += 1;
      if (readState === "error") {
        await route.fulfill({ status: 500, json: { detail: "temporary score-sheet failure" } });
        return;
      }
      const subjectivePending = readState === "pending";
      const extraExams = (options.extraExamTitles ?? []).map((title, index) => ({
        exam_id: 9103 + index, title, pass_score: 60, max_score: 100,
        objective_max_score: 100, subjective_max_score: 0, display_order: index + 3,
      }));
      await route.fulfill({
        json: {
          meta: {
            session_title: "자동 저장 검증 차시",
            lecture_title: "자동 저장 검증반",
            lecture_id: 9001,
            exams: [{
              exam_id: 9101,
              title: options.examTitle ?? "주간 확인",
              pass_score: 60,
              max_score: examMaxScore,
              objective_max_score: 80,
              subjective_max_score: 20,
              display_order: 1,
            }, ...(options.includeSecondExam ? [{
              exam_id: 9102,
              title: "두 번째 확인",
              pass_score: 30,
              max_score: options.secondExamMaxScore ?? 50,
              objective_max_score: 50,
              subjective_max_score: 0,
              display_order: 2,
            }] : []), ...extraExams],
            homeworks: includeHomework ? [{
              homework_id: 9151,
              title: "단원 복습",
              unit: "점",
              grading_mode: homeworkGradingMode,
              max_score: homeworkMaxScore,
              display_order: 2,
            }] : [],
          },
          rows: currentScores.map((score, index) => ({
            enrollment_id: 9201 + index,
            student_id: 9301 + index,
            student_name: options.studentNames?.[index] ?? `자동저장학생${index + 1}`,
            attendance_status: options.attendanceStatuses?.[index] ?? "PRESENT",
            video_progress_rate: options.attendanceStatuses?.[index] === "ONLINE" ? 35 : null,
            video_completed: options.attendanceStatuses?.[index] === "ONLINE" ? false : null,
            assessment_todo_eligible: options.assessmentTodoEligible?.[index] ?? true,
            lecture_title: "자동 저장 검증반",
            lecture_color: "#2563eb",
            lecture_chip_label: "자",
            exams: [...(examAssignedRows[index] ? [{
              exam_id: 9101,
              title: "주간 확인",
              pass_score: 60,
              attempt_count: 1,
              clinic_link_id: null,
              block: {
                score,
                max_score: rowExamMaxScores[index] ?? examMaxScore,
                passed: subjectivePending && index === 0
                  ? null
                  : score == null
                  ? options.nullScoresPassedFalse ? false : null
                  : score >= 60,
                achievement: subjectivePending && index === 0
                  ? undefined
                  : score == null && options.nullScoresPassedFalse ? "FAIL" : undefined,
                grading_status: subjectivePending && index === 0 ? "subjective_pending" : null,
                is_provisional: (subjectivePending || readState === "provisional") && index === 0,
                clinic_required: subjectivePending && index === 0 ? false : score == null ? false : score < 60,
                is_locked: false,
                objective_score: score,
                subjective_score: currentSubjectiveScores[index] ?? null,
                correction_status: currentCorrectionStatuses[index] ?? null,
                meta: {},
              },
              attempt_count: score == null ? 0 : options.includeExamRetake ? 2 : 1,
            }] : []), ...(options.includeSecondExam ? [{
              exam_id: 9102,
              title: "두 번째 확인",
              pass_score: 30,
              attempt_count: 1,
              clinic_link_id: null,
              block: {
                score: 40,
                max_score: 40,
                passed: true,
                clinic_required: false,
                is_locked: false,
                objective_score: 40,
                subjective_score: 0,
                correction_status: "PENDING",
                meta: {},
              },
            }] : []), ...extraExams.map((exam, column) => ({
              ...exam, attempt_count: 1,
              block: { score: 70 + column, max_score: 100, passed: true, clinic_required: false },
            }))],
            homeworks: includeHomework && homeworkAssignedRows[index] ? [{
              homework_id: 9151,
              title: "단원 복습",
              block: {
                score: currentHomeworkScores[index],
                submission_state: options.homeworkSubmissionStates?.[index],
                teacher_accepted: options.homeworkTeacherDecisions?.[index] === "accepted",
                teacher_resolved: options.homeworkTeacherDecisions?.[index] === "corrected",
                max_score: homeworkMaxScore,
                passed: currentHomeworkScores[index] == null
                  ? options.nullHomeworkScoresPassedFalse ? false : null
                  : homeworkGradingMode === "COMPLETION"
                    ? currentHomeworkScores[index]! >= 1
                    : currentHomeworkScores[index]! >= 60,
                clinic_required: currentHomeworkScores[index] == null
                  ? false
                  : homeworkGradingMode === "COMPLETION"
                    ? currentHomeworkScores[index]! < 1
                    : currentHomeworkScores[index]! < 60,
                is_locked: false,
                meta: { status: currentHomeworkMetaStatuses[index] ?? null },
                updated_at: currentHomeworkVersions[index],
              },
            }] : [],
            ...(options.includeSecondExam ? { exam_total: {
              score: score == null ? 40 : score + 40,
              max_score: options.examTotalMaxScore ?? (examMaxScore + (options.secondExamMaxScore ?? 50)),
              selected_count: 2, scored_count: score == null ? 1 : 2,
              complete: score != null,
            } } : {}),
            clinic_required: options.rowClinicRequired?.[index] ?? (score == null ? false : score < 60),
            name_highlight_clinic_target: options.rowNameHighlightClinicTarget?.[index] ?? false,
            ...(options.rowNameHighlightFollowupRequired ? {
              name_highlight_followup_required: options.rowNameHighlightFollowupRequired[index],
            } : {}),
            ...(options.includeCorrectionPendingCounts ? {
              correction_pending_count: currentCorrectionStatuses[index] === "PENDING" ? 1 : 0,
            } : {}),
            progress_completed: options.completedAssessmentProgress ?? false,
            assessment_progress_completed: options.completedAssessmentProgress,
            updated_at: "2026-07-25T12:00:00+09:00",
          })).filter(row => readState !== "missing-first" || row.enrollment_id !== 9201),
        },
      });
      return;
    }

    if (/\/api\/v1\/results\/admin\/sessions\/\d+\/score-correction\/$/.test(path) && method === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      correctionPatches.push(body);
      const rowIndex = Number(body.enrollment_id) - 9201;
      const completed = body.completed === true;
      if (rowIndex >= 0 && rowIndex < currentCorrectionStatuses.length) {
        currentCorrectionStatuses[rowIndex] = completed ? "COMPLETED" : "PENDING";
      }
      await route.fulfill({
        json: {
          correction_status: completed ? "COMPLETED" : "PENDING",
          correction_completed_at: completed ? "2026-09-01T12:00:00+09:00" : null,
          correction_note: body.note ?? "",
          correction_updated_at: "2026-09-01T12:00:00+09:00",
        },
      });
      return;
    }

    if (path.endsWith("/score-draft/commit/") && method === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      draftCommits.push(body);
      if (failNextLeaseRelease && body.release_lease === true) {
        failNextLeaseRelease = false;
        await route.fulfill({ status: 500, json: { detail: "lease release failed once" } });
        return;
      }
      if (failNextDraftCommit) {
        failNextDraftCommit = false;
        await route.fulfill({ status: 500, json: { detail: "commit failed once" } });
        return;
      }
      if (body.release_if_empty === true && currentDraft.length > 0) {
        await route.fulfill({ status: 204, body: "" });
        return;
      }
      currentDraft = [];
      if (body.release_lease === true) {
        currentServerActiveCell = null;
        activeEditors = activeEditors.filter((editor) => editor.client_id !== request.headers()["x-score-editor-client"]);
        serverDraftMutationOrder.push("release");
      }
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (path.endsWith("/score-draft/")) {
      if (method === "GET") {
        let heldDraftGet = false;
        const response = {
          changes: [...currentDraft],
          active_editors: activeEditors.map((editor) => ({
            ...editor,
            active_cell: { ...editor.active_cell },
          })),
        };
        if (holdNextDraftGet) {
          holdNextDraftGet = false;
          heldDraftGet = true;
          heldDraftGetStarted = true;
          await new Promise<void>((resolve) => {
            releaseHeldDraftGet = resolve;
          });
        }
        await route.fulfill({ json: response });
        if (heldDraftGet) heldDraftGetCompleted = true;
        return;
      }
      if (method === "PUT") {
        const body = request.postDataJSON() as { changes?: unknown[]; active_cell?: unknown };
        if (failNextPresenceDraftPut && (body.changes?.length ?? 0) === 0 && body.active_cell != null) {
          failNextPresenceDraftPut = false;
          presenceConflictCells.push(body.active_cell);
          await route.fulfill({
            status: 409,
            json: { detail: "이 차시는 다른 화면에서 수정 중입니다.", code: "SCORE_EDIT_LOCKED" },
          });
          return;
        }
        if (holdNextPresenceDraftPut && (body.changes?.length ?? 0) === 0 && body.active_cell != null) {
          holdNextPresenceDraftPut = false;
          heldPresenceDraftPutStarted = true;
          await new Promise<void>((resolve) => {
            releaseHeldPresenceDraftPut = resolve;
          });
        }
        if (failNextDraftPut && (body.changes?.length ?? 0) > 0) {
          failNextDraftPut = false;
          await route.fulfill({ status: 500, json: { detail: "draft put failed once" } });
          return;
        }
        draftPuts.push(body as Record<string, unknown>);
        currentDraft = body.changes ?? [];
        currentServerActiveCell = body.active_cell ?? null;
        const activeCell = body.active_cell as { enrollmentId?: unknown } | null | undefined;
        serverDraftMutationOrder.push(`put:${String(activeCell?.enrollmentId ?? "none")}`);
        await route.fulfill({ json: { changes: currentDraft, active_editors: activeEditors } });
        return;
      }
    }

    if (/\/api\/v1\/results\/admin\/exams\/9101\/enrollments\/92\d+\/score\/$/.test(path) && method === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const delayMs = delayNextScorePatchMs;
      delayNextScorePatchMs = 0;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      scorePatches.push(body);
      scorePatchHeaders.push(request.headers());
      const enrollmentId = Number(path.match(/enrollments\/(\d+)\/score/)?.[1]);
      const rowIndex = enrollmentId - 9201;
      if (rowIndex >= 0 && rowIndex < currentScores.length && typeof body.score === "number") {
        currentScores[rowIndex] = body.score;
      }
      await route.fulfill({
        json: {
          ok: true,
          saved: true,
          projection_ready: options.scorePatchProjectionReady ?? true,
          exam_id: 9101,
          enrollment_id: enrollmentId,
          total_score: currentScores[rowIndex],
          max_score: examMaxScore,
        },
      });
      return;
    }

    if (/\/api\/v1\/results\/admin\/exams\/9101\/enrollments\/92\d+\/subjective\/$/.test(path) && method === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      scorePatches.push(body);
      scorePatchHeaders.push(request.headers());
      const enrollmentId = Number(path.match(/enrollments\/(\d+)\/subjective/)?.[1]);
      const rowIndex = enrollmentId - 9201;
      if (rowIndex >= 0 && rowIndex < currentSubjectiveScores.length && typeof body.score === "number") {
        currentSubjectiveScores[rowIndex] = body.score;
      }
      await route.fulfill({
        json: {
          ok: true,
          saved: true,
          projection_ready: options.scorePatchProjectionReady ?? true,
          exam_id: 9101,
          enrollment_id: enrollmentId,
          objective_score: currentScores[rowIndex] ?? 0,
          subjective_score: currentSubjectiveScores[rowIndex],
          subjective_max_score: 20,
          total_score: (currentScores[rowIndex] ?? 0) + (currentSubjectiveScores[rowIndex] ?? 0),
          max_score: 100,
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/homework/scores/quick/") && method === "PATCH") {
      const body = request.postDataJSON() as Record<string, unknown>;
      homeworkPatches.push(body);
      const enrollmentId = Number(body.enrollment_id);
      const rowIndex = enrollmentId - 9201;
      const expectedUpdatedAt = body.expected_updated_at == null
        ? null
        : String(body.expected_updated_at);
      const currentUpdatedAt = currentHomeworkVersions[rowIndex] ?? null;
      if (expectedUpdatedAt !== currentUpdatedAt) {
        await route.fulfill({
          status: 409,
          json: {
            detail: "다른 화면에서 이 과제 점수가 먼저 저장되었습니다.",
            code: "SCORE_CELL_CONFLICT",
            server_value: {
              score: currentHomeworkScores[rowIndex] ?? null,
              max_score: homeworkMaxScore,
              meta_status: null,
              updated_at: currentUpdatedAt,
            },
            expected_updated_at: expectedUpdatedAt,
          },
        });
        return;
      }
      if (rowIndex >= 0 && rowIndex < currentHomeworkScores.length) {
        currentHomeworkScores[rowIndex] = typeof body.score === "number" ? body.score : null;
        currentHomeworkMetaStatuses[rowIndex] = typeof body.meta_status === "string" ? body.meta_status : null;
        homeworkVersionCounter += 1;
        currentHomeworkVersions[rowIndex] = `2026-08-30T09:01:${String(homeworkVersionCounter).padStart(2, "0")}+09:00`;
      }
      await route.fulfill({
        json: {
          score: currentHomeworkScores[rowIndex] ?? null,
          max_score: homeworkMaxScore,
          meta: { status: currentHomeworkMetaStatuses[rowIndex] ?? null },
          updated_at: currentHomeworkVersions[rowIndex] ?? null,
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/results/admin/attempt-history/") && method === "GET") {
      const requestUrl = new URL(request.url());
      const enrollmentId = Number(requestUrl.searchParams.get("enrollment_id"));
      const rowIndex = enrollmentId - 9201;
      const homeworkId = requestUrl.searchParams.get("homework_id");
      const isHomework = homeworkId != null;
      const score = isHomework ? currentHomeworkScores[rowIndex] : currentScores[rowIndex];
      const maxScore = isHomework ? homeworkMaxScore : (rowExamMaxScores[rowIndex] ?? examMaxScore);
      await route.fulfill({
        json: {
          source_type: isHomework ? "homework" : "exam",
          source_id: isHomework ? Number(homeworkId) : 9101,
          source_title: isHomework ? "단원 복습" : "주간 확인",
          pass_score: 60,
          max_score: isHomework ? maxScore : examMaxScore,
          attempts: [{
            attempt_index: 1,
            score,
            max_score: maxScore,
            pass_score: 60,
            passed: score == null ? null : score >= 60,
            at: "2026-08-30T09:00:00+09:00",
            source: "grade",
            meta_status: null,
          }, ...(!isHomework && options.includeExamRetake ? [{
            attempt_index: 2,
            score: currentExamRetakeScore,
            max_score: maxScore,
            pass_score: 60,
            passed: currentExamRetakeScore >= 60,
            at: "2026-08-31T09:00:00+09:00",
            source: "clinic",
            meta_status: null,
          }] : [])],
          clinic_link_id: !isHomework && options.includeExamRetake ? 9601 : null,
          resolved: score == null ? null : score >= 60,
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/progress/clinic-links/9601/update-retake/") && method === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      retakePatches.push(body);
      if (typeof body.score === "number") currentExamRetakeScore = body.score;
      await route.fulfill({
        json: {
          attempt_index: body.attempt_index,
          score: currentExamRetakeScore,
          max_score: body.max_score,
          pass_score: body.pass_score,
          passed: currentExamRetakeScore >= 60,
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/enrollments/session-enrollments/") && method === "GET") {
      await route.fulfill({
        json: {
          count: currentScores.length,
          results: currentScores.map((_, index) => ({
            id: 9501 + index,
            session: 9002,
            enrollment: 9201 + index,
            student_id: 9301 + index,
            student_name: `자동저장학생${index + 1}`,
          })),
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/exams/9101/enrollments/") && method === "PUT") {
      const body = request.postDataJSON() as { enrollment_ids?: number[] };
      assignmentPuts.push({ path, enrollmentIds: body.enrollment_ids ?? [] });
      examAssignedRows = examAssignedRows.map((assigned, index) => assigned || (body.enrollment_ids ?? []).includes(9201 + index));
      await route.fulfill({ json: { ok: true } });
      return;
    }

    if (path.endsWith("/api/v1/homework/assignments/") && method === "PUT") {
      const body = request.postDataJSON() as { enrollment_ids?: number[] };
      assignmentPuts.push({ path, enrollmentIds: body.enrollment_ids ?? [] });
      homeworkAssignedRows = homeworkAssignedRows.map((assigned, index) => assigned || (body.enrollment_ids ?? []).includes(9201 + index));
      await route.fulfill({ json: { ok: true } });
      return;
    }

    if (path.endsWith("/api/v1/lectures/attendance/") && method === "GET") {
      await route.fulfill({
        json: {
          count: 2,
          results: currentScores.map((_, index) => ({
            id: 9401 + index,
            enrollment_id: 9201 + index,
            status: options.attendanceStatuses?.[index] ?? "PRESENT",
          })),
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/lectures/9001/") && method === "GET") {
      await route.fulfill({
        json: { id: 9001, title: "자동 저장 검증반", color: "#2563eb", chip_label: "자" },
      });
      return;
    }

    if (path === "/api/v1/lectures/sessions/9002/schedules/" && method === "GET") {
      const roster = currentScores.map((_, index) => ({
        enrollment_id: 9201 + index,
        student_name: options.studentNames?.[index] ?? `자동저장학생${index + 1}`,
      }));
      await route.fulfill({ json: {
        version: "score-autosave-session-9002-unconfigured",
        schedules: [],
        roster,
        unassigned_enrollment_ids: roster.map(student => student.enrollment_id),
      } });
      return;
    }

    if (path.endsWith("/api/v1/lectures/sessions/9002/") && method === "GET") {
      await route.fulfill({
        json: { id: 9002, lecture: 9001, order: 1, title: "자동 저장 검증 차시", date: "2026-07-30" },
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/sessions/") && method === "GET") {
      await route.fulfill({
        json: [{ id: 9002, lecture: 9001, order: 1, title: "자동 저장 검증 차시", date: "2026-07-30" }],
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/attendance/arrival-overview/") && method === "GET") {
      await route.fulfill({
        json: {
          generated_at: "2026-07-30T09:00:00+09:00",
          today: "2026-07-30",
          tomorrow: "2026-07-31",
          range_end: "2026-08-06",
          range_days: 7,
          soon_window_minutes: 30,
          summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, time_unset: 0, overdue: 0 },
          items: [],
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/staffs/currently-working/") && method === "GET") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path.endsWith("/api/v1/staffs/me/") && method === "GET") {
      await route.fulfill({
        json: {
          is_authenticated: true,
          is_superuser: true,
          is_staff: true,
          is_payroll_manager: true,
          is_owner: true,
          owner_display_name: "관리자",
          staff_id: 12,
        },
      });
      return;
    }

    // Workspace chrome loads these counters/lists independently of the score route.
    // Keep this route-mock test self-contained instead of waiting on a local API proxy.
    if (path === "/api/v1/core/tenant-info/" && method === "GET") {
      await route.fulfill({
        json: {
          name: "학원플러스",
          phone: "",
          headquarters_phone: "",
          academies: [{ name: "학원플러스", phone: "" }],
          pass_label: "합격",
          fail_label: "불합격",
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/clinic/participants/") && method === "GET") {
      await route.fulfill({ json: { count: 0, results: [] } });
      return;
    }

    if (path.endsWith("/api/v1/students/registration_requests/") && method === "GET") {
      await route.fulfill({ json: { count: 0, results: [] } });
      return;
    }

    if (path.endsWith("/api/v1/submissions/submissions/pending/") && method === "GET") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path.endsWith("/api/v1/results/admin/teacher-dashboard-counts/") && method === "GET") {
      await route.fulfill({ json: { video_failed: 0, qna_pending: 0, counsel_pending: 0, submission_pending: 0, homework_review_pending: 0, homework_review_by_homework: {} } });
      return;
    }

    if (path.endsWith("/api/v1/core/landing/admin/consult/") && method === "GET") {
      await route.fulfill({ json: { items: [], summary: { total: 0, unread: 0 } } });
      return;
    }

    if (path.endsWith("/api/v1/messaging/templates/") && method === "GET") {
      await route.fulfill({ json: [] });
      return;
    }

    if (
      (path.endsWith("/api/v1/community/admin/reports/pending-count/")
        || path.endsWith("/api/v1/community/notifications/unread-count/"))
      && method === "GET"
    ) {
      await route.fulfill({ json: { count: 0 } });
      return;
    }

    if (path.endsWith("/api/v1/community/admin/posts/") && method === "GET") {
      await route.fulfill({ json: { count: 0, results: [] } });
      return;
    }

    await route.fallback();
  });
}

for (const width of [1366, 390]) {
  test(`마감 과제의 빈 성적과 제출 확인 상태를 따로 표시한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      includeHomework: true,
      initialScores: [100, 100, 100, 100],
      rowClinicRequired: [true, true, false, false],
      completedAssessmentProgress: true,
      homeworkAssignedRows: [true, true, true, true],
      initialHomeworkScores: [null, null, null, null],
      homeworkSubmissionStates: ["needs_submission", "awaiting_review", "needs_submission", "awaiting_review"],
      homeworkTeacherDecisions: [null, null, "accepted", "corrected"],
    });
    const missing = page.locator('[data-score-cell="homework:9201:9151"]');
    const submitted = page.locator('[data-score-cell="homework:9202:9151"]');
    await expect(missing).toContainText("과제 제출 필요");
    await expect(submitted).toContainText("제출 확인 대기");
    const verdict = (enrollment: number) => page.locator(`tr:has([data-score-cell="homework:${enrollment}:9151"]) [data-verdict-start]`);
    await expect(verdict(9201)).toContainText("대상");
    await expect(verdict(9201)).toContainText("과제 제출 필요");
    await expect(verdict(9202)).toContainText("대상");
    await expect(verdict(9202)).toContainText("제출 확인 대기");
    await expect(verdict(9203)).toHaveText("통과");
    await expect(verdict(9204)).toHaveText("통과");
    await expect(page.locator('[data-score-cell="homework:9203:9151"]')).not.toContainText("과제 제출 필요");
    await expect(page.locator('[data-score-cell="homework:9204:9151"]')).not.toContainText("제출 확인 대기");
    await ensureScoreEditing(page);
    await expect(missing.getByRole("textbox")).toHaveText("");
    await expect(submitted.getByRole("textbox")).toHaveText("");
    await expect(submitted).toContainText("제출 확인 대기");
    expect(homeworkPatches).toHaveLength(0);
  });

  test(`@homework-correction ${width}px 일반 점수 → 교사 완료 → 미완료 복원 후 원점수와 통과 표시를 유지한다`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, { includeHomework: true, initialHomeworkScores: [92, width === 1366 ? null : 60], homeworkAssignedRows: [true, true] });
    await runHomeworkCorrectionFixture(page, browser, width, createLocalJwt());
  });
}

test("같은 계정의 다른 화면이 선택한 과제 셀을 표시하고 다른 셀은 입력한다", async ({ page }) => {
  await openScores(page, {
    includeHomework: true,
    homeworkAssignedRows: [true, true],
    activeEditors: [{
      client_id: "other-screen",
      editor_user_id: 12,
      editor_name: "박철",
      active_cell: { type: "homework", enrollmentId: 9201, homeworkId: 9151 },
    }],
  });
  await ensureScoreEditing(page);

  const occupiedCell = page.locator('[data-score-cell="homework:9201:9151"]');
  const availableCell = page.locator('[data-score-cell="homework:9202:9151"]');
  await expect(occupiedCell).toHaveAttribute("data-collaborator-active", "true");
  await expect(occupiedCell).toContainText("내 다른 화면에서 입력 중");
  await expect(occupiedCell).not.toHaveAttribute("data-editable", "true");
  await expect(availableCell).toHaveAttribute("data-editable", "true");

  const input = availableCell.getByRole("textbox");
  await input.click();
  await expect.poll(
    () => draftPuts.some((put) => {
      const cell = put.active_cell as Record<string, unknown> | undefined;
      return cell?.type === "homework"
        && cell.enrollmentId === 9202
        && cell.homeworkId === 9151;
    }),
  ).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(occupiedCell).toBeVisible();
  await expect.poll(async () => {
    const [occupiedBox, labelBox] = await Promise.all([
      occupiedCell.boundingBox(),
      occupiedCell.locator(".ds-scores-collaborator-label").boundingBox(),
    ]);
    return occupiedBox !== null
      && labelBox !== null
      && labelBox.x + labelBox.width <= occupiedBox.x + occupiedBox.width + 1;
  }).toBe(true);
});

for (const viewportWidth of [1366, 390]) {
test(`reload의 기존 셀 잠금을 자동 점유하지 않고 OMR 재전송의 기존 접수를 표시한다 (${viewportWidth}px)`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: viewportWidth, height: 900 });
  const clientIds = new Set<string>();
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/score-draft/")) {
      const clientId = request.headers()["x-score-editor-client"];
      if (clientId) clientIds.add(clientId);
    }
  });
  await openScores(page, { initialScores: [65] });
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeEnabled();
  await expect.poll(() => clientIds.size).toBe(1);
  const previousClientId = [...clientIds][0];
  const lockedCell = { type: "exam" as const, enrollmentId: 9201, examId: 9101, sub: "total" as const };
  activeEditors = [{
    client_id: previousClientId, editor_user_id: 12, editor_name: "이전 화면", active_cell: lockedCell,
  }];
  currentScores = [null];
  currentSubjectiveScores = [null];
  let acquisitionStarted = false;
  let finishAcquisition!: () => void;
  const acquisitionGate = new Promise<void>((resolve) => { finishAcquisition = resolve; });
  const rejectedClaims: unknown[] = [];
  await page.route("**/api/v1/results/admin/sessions/9002/score-draft/", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const body = route.request().postDataJSON();
    if (!acquisitionStarted && body.active_cell == null) {
      acquisitionStarted = true;
      await acquisitionGate;
    }
    if (body.active_cell?.type === lockedCell.type
      && body.active_cell?.enrollmentId === lockedCell.enrollmentId
      && body.active_cell?.examId === lockedCell.examId
      && body.active_cell?.sub === lockedCell.sub) {
      rejectedClaims.push(body.active_cell);
      await route.fulfill({ status: 409, json: { code: "SCORE_EDIT_LOCKED" } });
      return;
    }
    await route.fallback();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => acquisitionStarted).toBe(true);
  await revealScoreManagement(page);
  const openUpload = page.getByRole("button", { name: "OMR 스캔 등록", exact: true });
  try {
    await expect(openUpload).toBeDisabled();
    await expect(openUpload).toHaveAttribute("aria-busy", "true");
    await expect(openUpload).toHaveAttribute("title", "성적 입력 준비가 끝나면 OMR을 등록할 수 있습니다.");
  } finally {
    finishAcquisition();
  }
  await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
  await expect(openUpload).toBeEnabled();
  await expect.poll(() => clientIds.size).toBe(2);
  await expect(page.locator('[data-score-cell="exam:9201:9101:total:"]'))
    .toHaveAttribute("data-collaborator-active", "true");
  await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);

  const batchId = "12345678-1234-4234-8234-123456789abc";
  const longFileName = `${"long-omr-filename".repeat(12)}.pdf`;
  const fileNames = [longFileName, "reload-omr.pdf"];
  let uploadCount = 0;
  let initializeCount = 0;
  const batch = () => ({
    id: batchId, exam_id: 9101, session_id: 9002, lecture_id: 9001, total_count: 2,
    counts: { pending_admission: uploadCount ? 0 : 2, received: 0,
      duplicate: 0, processing: uploadCount ? 2 : 0, completed: 0,
      needs_identification: 0, failed: 0, superseded: 0 },
    pending_admission_ordinals: uploadCount ? [] : [1, 2], admission_failed_ordinals: [],
    failed_ordinals: [], duplicate_ordinals: [], terminal: false,
    overall_status: uploadCount ? "processing" : "receiving",
    items: [1, 2].map((ordinal) => ({
      id: `${batchId}:${ordinal}`, ordinal,
      admission_status: uploadCount ? "received" : "pending",
      status: uploadCount ? "processing" : "pending_admission",
      submission_id: uploadCount ? 9900 + ordinal : null,
      submission_status: uploadCount ? "dispatched" : null,
      identifier_status: null, failure_code: null, failure_message: null,
    })),
    completion_notice_claimed: false, created_at: "2026-09-19T01:00:00Z", updated_at: "2026-09-19T01:00:00Z",
  });
  await page.route("**/api/v1/submissions/submissions/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "POST" && path.endsWith("/exams/9101/omr/batches/")) {
      initializeCount += 1;
      await route.fulfill({ status: 201, json: batch() });
    } else if (route.request().method() === "POST" && path.endsWith("/exams/9101/omr/batch/")) {
      const body = route.request().postDataBuffer()?.toString("latin1");
      for (const fileName of fileNames) expect(body).toContain(fileName);
      uploadCount += 1;
      await route.fulfill({ status: 201, json: { ...batch(), created_count: 0, submission_ids: [] } });
    } else if (path.endsWith(`/omr/batches/${batchId}/`)) {
      await route.fulfill({ json: batch() });
    } else if (path.endsWith("/omr/batches/")) {
      await route.fulfill({ json: { results: initializeCount ? [batch()] : [] } });
    } else {
      await route.fallback();
    }
  });
  await openUpload.click();
  const dialog = page.getByRole("dialog", { name: "OMR 스캔 등록" });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles(fileNames.map((name) => ({
    name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  })));
  const selectedFiles = dialog.getByRole("list", { name: "선택한 OMR 파일" });
  await expect(selectedFiles.getByText(longFileName, { exact: true })).toBeVisible();
  await expect.poll(() => selectedFiles.evaluate((list) => list.scrollWidth - list.clientWidth))
    .toBeLessThanOrEqual(1);
  const expectNoModalOverflow = () => expect.poll(() => dialog.evaluate((modal) => {
    const rect = modal.getBoundingClientRect();
    return Math.max(-rect.left, rect.right - window.innerWidth, modal.scrollWidth - modal.clientWidth);
  })).toBeLessThanOrEqual(1);
  await expectNoModalOverflow();
  await testInfo.attach("OMR 파일 선택", { body: await dialog.screenshot(), contentType: "image/png" });
  await dialog.getByRole("button", { name: "올리고 채점하기", exact: true }).click();
  await expect(dialog).toContainText("전체 2장");
  await expect(dialog).toContainText("접수 확인 2장");
  await expect(dialog).not.toContainText("0건을 접수했습니다");
  await expect(selectedFiles).toHaveCount(0);
  const ledger = dialog.getByLabel("답안지별 접수 내역");
  await expect(ledger).toHaveCount(1);
  await ledger.locator("summary").click();
  await expect(ledger.getByRole("listitem")).toHaveCount(2);
  await expect(ledger.getByText(longFileName, { exact: false })).toHaveCount(0);
  await expectNoModalOverflow();
  await testInfo.attach("OMR 접수 원장", { body: await dialog.screenshot(), contentType: "image/png" });
  expect(initializeCount).toBe(1);
  expect(uploadCount).toBe(1);
  expect(rejectedClaims).toEqual([]);
  expect(draftPuts.every((put) => put.active_cell == null)).toBe(true);
  expect(draftCommits.some((commit) => commit.release_lease === true)).toBe(true);
  expect(activeEditors[0].client_id).toBe(previousClientId);
  await expect(page.getByText("자동 저장 실패", { exact: true })).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toBeHidden();
});
}

test("빈 성적표는 잠긴 첫 셀을 건너뛰어 다음 학생만 자동 선택한다", async ({ page }) => {
  await openScores(page, {
    initialScores: [null, null],
    activeEditors: [{
      client_id: "other-screen", editor_user_id: 12, editor_name: "이전 화면",
      active_cell: { type: "exam", enrollmentId: 9201, examId: 9101, sub: "total" },
    }],
  });
  await expect.poll(() => draftPuts.some((put) => (
    (put.active_cell as { enrollmentId?: number } | null)?.enrollmentId === 9202
  ))).toBe(true);
  expect(draftPuts.some((put) => (
    (put.active_cell as { enrollmentId?: number } | null)?.enrollmentId === 9201
  ))).toBe(false);
  const available = page.locator('[data-score-cell="exam:9202:9101:total:"]').getByRole("textbox");
  await available.fill("73");
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect.poll(() => currentScores[1]).toBe(73);
  expect(currentScores[0]).toBeNull();
});

for (const width of [1366, 390]) {
  test(`내 다른 화면의 서술형 빈 점유는 명시적으로 이어 입력하고 저장한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      includeHomework: true,
      initialScores: [65, 70],
      initialSubjectiveScores: [5, 6],
      activeEditors: [{
        client_id: "previous-document", editor_user_id: 12, editor_name: "관리자",
        has_pending_changes: false,
        active_cell: { type: "exam", enrollmentId: 9201, examId: 9101, sub: "subjective" },
      }],
    });
    await page.getByRole("button", { name: /표시 옵션/ }).click();
    await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
    await ensureScoreEditing(page);
    await page.getByRole("group", { name: "시험 점수 입력 방식" }).getByRole("button", { name: "주관식", exact: true }).click();
    await page.getByRole("button", { name: "주관식 입력", exact: true }).click();
    const ownCell = page.locator('[data-score-cell="exam:9201:9101:subjective:"]');
    await expect(ownCell).toHaveAttribute("data-collaborator-active", "true");
    await expect(ownCell.getByRole("textbox")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`self-locked-${width}.png`), fullPage: true });
    const claim = ownCell.getByRole("button", { name: "이 화면에서 이어 입력", exact: true });
    await expect(ownCell).toContainText("내 다른 화면에서 입력 중");
    await expect(claim).toBeVisible();
    let rejectClaim = true;
    let claims = 0;
    let finishClaim!: () => void;
    const claimGate = new Promise<void>((resolve) => { finishClaim = resolve; });
    await page.route("**/api/v1/results/admin/sessions/9002/score-draft/", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const body = route.request().postDataJSON();
      if (!body.take_over_same_user) return route.fallback();
      claims += 1;
      expect(body.changes).toEqual([]);
      expect(body.active_cell).toEqual({ type: "exam", enrollmentId: 9201, examId: 9101, sub: "subjective" });
      expect(route.request().headers()["x-score-editor-client"]).not.toBe("previous-document");
      if (rejectClaim) return route.fulfill({ status: 409, json: { code: "SCORE_EDIT_LOCKED" } });
      await claimGate;
      activeEditors = activeEditors.filter((editor) => editor.client_id !== "previous-document");
      return route.fallback();
    });
    try {
      const otherInput = page.locator('[data-score-cell="exam:9202:9101:subjective:"]').getByRole("textbox");
      await otherInput.fill("8");
      failNextDraftPut = true;
      await claim.click();
      await expect(ownCell.getByRole("alert")).toContainText("이 화면에서 입력을 이어가지 못했습니다");
      expect(claims).toBe(0);
      await expect(otherInput).toHaveText("8");
      expect(currentSubjectiveScores[1]).toBe(6);
      await otherInput.fill("6");
      await claim.click();
      await expect(page.getByText("다른 화면에 저장하지 않은 입력이 있거나 다른 직원이 입력 중입니다. 그 화면에서 저장한 뒤 다시 시도해 주세요.")).toBeVisible();
      await ownCell.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`self-claim-error-${width}.png`), fullPage: true });
      await expect(claim).toBeEnabled();
      expect(claims).toBe(1);
      await expect(ownCell.getByRole("textbox")).toHaveCount(0);
      rejectClaim = false;
      holdNextPresenceDraftPut = true;
      await otherInput.click();
      await expect.poll(() => heldPresenceDraftPutStarted).toBe(true);
      await claim.click();
      expect(claims).toBe(1);
      await otherInput.fill("8");
      await page.keyboard.press("Control+s");
      expect(currentSubjectiveScores[1]).toBe(6);
      releaseHeldPresenceDraftPut?.();
      await expect.poll(() => claims).toBe(2);
      expect(currentSubjectiveScores[1]).toBe(8);
      await expect(ownCell.getByRole("button")).toBeDisabled();
      await ownCell.getByRole("button").evaluate((button: HTMLButtonElement) => button.click());
      expect(claims).toBe(2);
      await expect(ownCell.getByRole("textbox")).toHaveCount(0);
      await otherInput.fill("9");
      await page.keyboard.press("Control+s");
      // eslint-disable-next-line no-restricted-syntax -- explicit save must remain queued behind the held empty claim PUT.
      await page.waitForTimeout(200);
      expect(currentSubjectiveScores[1]).toBe(8);
      await expect(otherInput).toHaveText("9");
      expect(draftPuts.some((put) => (put.changes as Array<{ score?: number }>).some((change) => change.score === 9))).toBe(false);
      finishClaim();
      const input = ownCell.getByRole("textbox");
      await expect(input).toBeVisible();
      await expect(input).toBeFocused();
      await input.fill("7");
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await expect.poll(() => currentSubjectiveScores[0]).toBe(7);
      expect(currentSubjectiveScores[1]).toBe(9);
      await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /표시 옵션/ }).click();
      await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
      await expect(ownCell).toContainText("7");
      await page.screenshot({ path: testInfo.outputPath(`self-recovered-${width}.png`), fullPage: true });
    } finally {
      releaseHeldPresenceDraftPut?.();
      finishClaim();
    }
  });
}

for (const width of [1366, 390]) {
  test(`미저장·구버전·다른 직원 점유는 가져오기를 제공하지 않는다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      activeEditors: [
        { client_id: "own-dirty", editor_user_id: 12, editor_name: "관리자", has_pending_changes: true,
          active_cell: { type: "exam", enrollmentId: 9201, examId: 9101, sub: "total" } },
        { client_id: "own-legacy", editor_user_id: 12, editor_name: "관리자",
          active_cell: { type: "exam", enrollmentId: 9202, examId: 9101, sub: "total" } },
        { client_id: "other-empty", editor_user_id: 44, editor_name: "조교A", has_pending_changes: false,
          active_cell: { type: "homework", enrollmentId: 9201, homeworkId: 9151 } },
      ],
    });
    await ensureScoreEditing(page);
    await expect(page.getByText("다른 화면의 입력을 먼저 저장해 주세요.")).toBeVisible();
    await expect(page.locator(".ds-scores-cell-collaborator")).toHaveCount(3);
    await expect(page.locator(".ds-scores-cell-collaborator").getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "이 화면에서 이어 입력" })).toHaveCount(0);
    expect(draftPuts.some((put) => put.take_over_same_user === true)).toBe(false);
  });

  test(`문서 종료는 진행 요청·미저장 입력을 보존하고 빈 점유만 해제한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const nativeExits: Record<string, unknown>[] = [];
    let exitingClient = "";
    let observedClient = "";
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/score-draft/") && request.method() === "PUT") {
        observedClient = request.headers()["x-score-editor-client"] ?? observedClient;
      }
    });
    const receiver = await createScoreExitReceiver(getBaseUrl("admin"), (body) => {
      nativeExits.push(body);
      draftCommits.push(body);
      if (currentDraft.length === 0) {
        currentServerActiveCell = null;
        activeEditors = activeEditors.filter((editor) => editor.client_id !== exitingClient);
      }
    });
    try {
      await openScores(page, { includeHomework: true, homeworkAssignedRows: [true, true], initialHomeworkScores: [10, 20] }, 45_000, receiver.origin);
      await ensureScoreEditing(page);
      const input = page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });
      const exits = () => draftCommits.filter((commit) => commit.release_if_empty === true);
      holdNextPresenceDraftPut = true;
      await input.click();
      await expect.poll(() => heldPresenceDraftPutStarted).toBe(true);
      try {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
        // eslint-disable-next-line no-restricted-syntax -- bounded absence assertion while the PUT remains held.
        await page.waitForTimeout(200);
        expect(exits()).toHaveLength(0);
      } finally {
        // Resume this harness document after the synthetic exit assertion.
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
        releaseHeldPresenceDraftPut?.();
      }
      await expect.poll(() => currentServerActiveCell?.enrollmentId).toBe(9202);
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await input.fill("21");
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
      // eslint-disable-next-line no-restricted-syntax -- dirty cell and bfcache exit must not schedule a release.
      await page.waitForTimeout(200);
      expect(exits()).toHaveLength(0);
      await expect(input).toHaveText("21");
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })));
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await expect.poll(() => currentHomeworkScores[1]).toBe(21);
      await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
      await ensureScoreEditing(page);
      const settledPresence = page.waitForResponse((response) => response.request().method() === "PUT"
        && new URL(response.url()).pathname === "/api/v1/results/admin/sessions/9002/score-draft/"
        && response.request().postDataJSON()?.active_cell?.enrollmentId === 9202);
      await input.click();
      await (await settledPresence).finished();
      await expect.poll(() => currentServerActiveCell?.enrollmentId).toBe(9202);
      exitingClient = observedClient;
      expect(exitingClient).not.toBe("");
      activeEditors = [{ client_id: exitingClient, editor_user_id: 12, editor_name: "관리자", has_pending_changes: false,
        active_cell: { type: "homework", enrollmentId: 9202, homeworkId: 9151 } }];
      let reclaimed = false;
      await page.route("**/api/v1/results/admin/sessions/9002/score-draft/", async (route) => {
        if (route.request().method() === "PUT" && route.request().postDataJSON()?.take_over_same_user) {
          expect(route.request().postDataJSON()).toMatchObject({ changes: [],
            active_cell: { type: "homework", enrollmentId: 9202, homeworkId: 9151 } });
          activeEditors = [];
          reclaimed = true;
        }
        await route.fallback();
      });
      // Complete the response and React's presence queue before the actual document exit.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.reload({ waitUntil: "domcontentloaded" });
      receiver.assertClean();
      expect(currentHomeworkScores).toEqual([10, 21]);
      await ensureScoreEditing(page);
      const restoredCell = page.locator('[data-score-cell="homework:9202:9151"]');
      const resume = restoredCell.getByRole("button", { name: "이 화면에서 이어 입력", exact: true });
      await expect(restoredCell.getByRole("textbox").or(resume)).toBeVisible();
      if (await resume.isVisible()) await resume.click();
      await expect(restoredCell.getByRole("textbox")).toBeVisible();
      await restoredCell.getByRole("textbox").fill("22");
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(restoredCell).toContainText("22");
      expect(currentHomeworkScores).toEqual([10, 22]);
      const observedPath = testInfo.outputPath("score-exit-observed.json");
      await writeFile(observedPath, JSON.stringify({ width, nativeHttpReceipts: nativeExits.length, explicitReclaim: reclaimed }));
      await testInfo.attach("score-exit-observed", { contentType: "application/json", path: observedPath });
      receiver.assertClean();
    } finally {
      await page.close();
      await receiver.close();
    }
  });
}

test("다른 화면이 선택한 서술형 셀만 막고 같은 시험의 다른 학생은 계속 입력한다", async ({ page }) => {
  await openScores(page, {
    includeHomework: true,
    activeEditors: [{
      client_id: "homework-device",
      editor_user_id: 43,
      editor_name: "조교B",
      active_cell: { type: "homework", enrollmentId: 9201, homeworkId: 9151 },
    }, {
      client_id: "other-device",
      editor_user_id: 44,
      editor_name: "조교A",
      active_cell: { type: "exam", enrollmentId: 9201, examId: 9101, sub: "subjective" },
    }],
  });
  await page.getByRole("button", { name: /표시 옵션/ }).click();
  await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
  await ensureScoreEditing(page);
  await page.getByRole("group", { name: "시험 점수 입력 방식" }).getByRole("button", { name: "주관식", exact: true }).click();
  await page.getByRole("button", { name: "주관식 입력", exact: true }).click();

  const occupiedCell = page.locator('[data-score-cell="exam:9201:9101:subjective:"]');
  const availableCell = page.locator('[data-score-cell="exam:9202:9101:subjective:"]');
  await expect(occupiedCell).toHaveAttribute("data-collaborator-active", "true");
  await expect(occupiedCell).toContainText("조교A 입력 중");
  await expect(occupiedCell.getByRole("textbox")).toHaveCount(0);
  await expect(occupiedCell.getByRole("button", { name: "이 화면에서 이어 입력" })).toHaveCount(0);
  await expect(availableCell.getByRole("textbox")).toHaveCount(1);

  const subjectiveInput = availableCell.getByRole("textbox");
  await subjectiveInput.click();
  await expect.poll(
    () => draftPuts.some((put) => {
      const cell = put.active_cell as Record<string, unknown> | undefined;
      return cell?.type === "exam"
        && cell.enrollmentId === 9202
        && cell.examId === 9101
        && cell.sub === "subjective";
    }),
  ).toBe(true);

  await subjectiveInput.fill("7");
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect.poll(() => scorePatches.at(-1)?.score).toBe(7);
  expect(scorePatchHeaders.at(-1)?.["x-score-session-id"]).toBe("9002");
  await expect.poll(() => draftCommits.some((commit) => commit.release_lease === true)).toBe(true);
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /표시 옵션/ }).click();
  await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
  await expect(page.locator('[data-score-cell="exam:9202:9101:subjective:"]')).toContainText("7");
});

test("시험 분석 이동 중 추가 점수 입력을 막고 잠금 해제 실패를 복구한다", async ({ page }) => {
  await openScores(page, { includeSecondExam: true });
  await ensureScoreEditing(page);

  let releaseStarted = false;
  let unblockRelease: (() => void) | undefined;
  const releaseGate = new Promise<void>((resolve) => { unblockRelease = resolve; });
  await page.route("**/api/v1/results/admin/sessions/9002/score-draft/commit/", async (route) => {
    if (route.request().postDataJSON()?.release_lease === true) {
      releaseStarted = true;
      await releaseGate;
    }
    await route.fallback();
  });
  failNextLeaseRelease = true;
  const cells = page.locator(".ds-scores-cell-editable");
  const picker = page.getByRole("dialog", { name: "분석할 시험 선택", exact: true });
  try {
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "시험 성적 분석", exact: true }).click();
    await expect(picker).toBeVisible();
    await picker.getByRole("button", { name: "주간 확인", exact: true }).click();
    await expect.poll(() => releaseStarted).toBe(true);
    await expect(picker).toHaveCount(0);
    await expect.poll(() => cells.first().evaluate((cell) => Boolean(cell.closest("[inert]")))).toBe(true);
    await expect(page).toHaveURL(/\/scores/);
  } finally {
    unblockRelease?.();
  }

  const retry = page.getByRole("button", { name: "입력 종료 다시 시도", exact: true });
  await expect(retry).toBeVisible();
  await expect.poll(() => cells.first().evaluate((cell) => Boolean(cell.closest("[inert]")))).toBe(false);
  await retry.click();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/scores/);
});

test("일시적인 셀 점유 충돌 뒤 정상 presence가 오면 편집 잠금을 마칠 수 있다", async ({ page }) => {
  await openScores(page, {
    includeHomework: true,
    homeworkAssignedRows: [true, true],
    initialHomeworkScores: [10, 20],
  });
  await ensureScoreEditing(page);

  const saveAndLock = page.getByRole("button", { name: "점수 입력 마침", exact: true });
  const firstStudent = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
  const secondStudent = page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });

  await secondStudent.click();
  await expect.poll(() => currentServerActiveCell).toEqual(expect.objectContaining({ enrollmentId: 9202 }));
  failNextPresenceDraftPut = true;
  await firstStudent.click();
  // Observe the intended conflict before moving again: consecutive clicks can
  // be coalesced before the presence effect observes the intermediate cell.
  await expect.poll(() => presenceConflictCells).toContainEqual(expect.objectContaining({ enrollmentId: 9201 }));
  await expect(saveAndLock).toBeDisabled();
  await secondStudent.click();
  await expect(saveAndLock).toBeEnabled();

  holdNextPresenceDraftPut = true;
  await firstStudent.click();
  await expect.poll(() => heldPresenceDraftPutStarted).toBe(true);
  await secondStudent.click();
  await expect(page.locator('[data-score-cell="homework:9202:9151"]')).toHaveClass(/ds-scores-cell-active/);
  await saveAndLock.click();

  // eslint-disable-next-line no-restricted-syntax -- release 부재를 검증하는 failure-first bounded window.
  await page.waitForTimeout(1_000);
  expect(draftCommits.some((commit) => commit.release_lease === true)).toBe(false);

  releaseHeldPresenceDraftPut?.();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  expect(presenceConflictCells).toContainEqual(expect.objectContaining({ enrollmentId: 9201 }));
  expect(currentDraft).toEqual([]);
  expect(currentServerActiveCell).toBeNull();
  expect(serverDraftMutationOrder.slice(-3)).toEqual(["put:9201", "put:9202", "release"]);
  expect(serverDraftMutationOrder.at(-1)).toBe("release");
});

test("늦은 presence 조회는 더 최근 셀 선택의 협업 상태를 덮어쓰지 않는다", async ({ page }) => {
  await openScores(page, {
    includeHomework: true,
    homeworkAssignedRows: [true, true],
    initialHomeworkScores: [10, 20],
  });
  await ensureScoreEditing(page);

  activeEditors = [{
    client_id: "slow-reader",
    editor_user_id: 44,
    editor_name: "느린조교",
    active_cell: { type: "homework", enrollmentId: 9201, homeworkId: 9151 },
  }];
  holdNextDraftGet = true;
  await expect.poll(() => heldDraftGetStarted, { timeout: 10_000 }).toBe(true);

  activeEditors = [{
    client_id: "latest-reader",
    editor_user_id: 45,
    editor_name: "최신조교",
    active_cell: { type: "homework", enrollmentId: 9202, homeworkId: 9151 },
  }];
  await page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" }).click();
  await expect.poll(() => draftPuts.some((put) => {
    const cell = put.active_cell as Record<string, unknown> | undefined;
    return cell?.type === "homework" && cell.enrollmentId === 9202;
  })).toBe(true);
  await expect(page.getByText("최신조교 입력 중", { exact: true })).toBeVisible();

  releaseHeldDraftGet?.();
  await expect.poll(() => heldDraftGetCompleted).toBe(true);
  await page.evaluate(() => new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  }));
  // eslint-disable-next-line no-restricted-syntax -- 늦은 응답이 React 상태를 덮을 기회를 보장한 뒤 부재를 단언한다.
  await page.waitForTimeout(200);
  expect(await page.locator(".ds-scores-collaborator-label").allTextContents()).toEqual([
    "최신조교 입력 중",
  ]);
});

test("저장하고 잠근 뒤 도착한 이전 presence 조회는 협업 표시를 되살리지 않는다", async ({ page }) => {
  await openScores(page, {
    includeHomework: true,
    homeworkAssignedRows: [true, true],
    initialHomeworkScores: [10, 20],
  });
  await ensureScoreEditing(page);

  const input = page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });
  await input.click();
  await expect.poll(() => draftPuts.some((put) => {
    const cell = put.active_cell as Record<string, unknown> | undefined;
    return cell?.type === "homework" && cell.enrollmentId === 9202;
  })).toBe(true);

  activeEditors = [{
    client_id: "stale-reader",
    editor_user_id: 44,
    editor_name: "느린조교",
    active_cell: { type: "homework", enrollmentId: 9201, homeworkId: 9151 },
  }];
  holdNextDraftGet = true;
  await expect.poll(() => heldDraftGetStarted, { timeout: 10_000 }).toBe(true);

  activeEditors = [];
  await input.fill("21");
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  expect(currentDraft).toEqual([]);
  expect(currentServerActiveCell).toBeNull();
  expect(serverDraftMutationOrder.at(-1)).toBe("release");

  releaseHeldDraftGet?.();
  await expect.poll(() => heldDraftGetCompleted).toBe(true);
  await page.evaluate(() => new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  }));
  // eslint-disable-next-line no-restricted-syntax -- 늦은 응답이 React 상태를 덮을 기회를 보장한 뒤 부재를 단언한다.
  await page.waitForTimeout(200);
  expect(await page.locator(".ds-scores-collaborator-label").allTextContents()).toEqual([]);
});

test("두 브라우저가 서로 다른 과제 셀 저장을 실시간 수렴하고 reload 뒤에도 유지한다", async ({ browser }) => {
  test.setTimeout(300_000);
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const routeOptions: ScoreRouteOptions = {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      initialHomeworkScores: [10, 20],
    };
    await openScores(pageA, routeOptions, 90_000);
    await ensureScoreEditing(pageA, 90_000);
    await openScores(pageB, routeOptions, 90_000);
    await ensureScoreEditing(pageB, 90_000);

    const pageAFirst = pageA.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    const pageASecondCell = pageA.locator('[data-score-cell="homework:9202:9151"]');
    const pageBFirstCell = pageB.locator('[data-score-cell="homework:9201:9151"]');
    const pageBSecond = pageB.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });

    await pageAFirst.fill("71");
    await pageA.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(71);
    await expect(pageBFirstCell).toContainText("71", { timeout: 10_000 });

    await pageBSecond.fill("82");
    await pageB.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[1]).toBe(82);
    await expect(pageASecondCell).toContainText("82", { timeout: 10_000 });

    await pageA.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await pageB.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("71", { timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9202:9151"]')).toContainText("82", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9201:9151"]')).toContainText("71", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9202:9151"]')).toContainText("82", { timeout: 90_000 });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("같은 과제 셀 경쟁은 conflict로 서버값을 보존하고 내 초안을 명시적으로 재적용한다", async ({ browser }) => {
  test.setTimeout(300_000);
  // Presence 전파 전에 두 화면이 같은 version을 읽은 race window를 재현한다.
  // 동일 셀 선택 자체의 SCORE_EDIT_LOCKED는 backend test_score_draft_edit_lease.py가 별도로 봉인한다.
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const routeOptions: ScoreRouteOptions = {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      initialHomeworkScores: [10, 20],
    };
    await openScores(pageA, routeOptions, 90_000);
    await ensureScoreEditing(pageA, 90_000);
    await openScores(pageB, routeOptions, 90_000);
    await ensureScoreEditing(pageB, 90_000);

    const pageAInput = pageA.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    const pageBInput = pageB.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    let pageBScoreReads = 0;
    pageB.on("response", (response) => {
      if (/\/results\/admin\/sessions\/9002\/scores\/$/.test(new URL(response.url()).pathname)) {
        pageBScoreReads += 1;
      }
    });

    await pageBInput.fill("88");
    const readsBeforeWinner = pageBScoreReads;
    await pageAInput.fill("77");
    await pageA.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(77);
    // A is now observing this cell; an active editor intentionally keeps its value.
    await pageA.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" }).click();
    await expect(pageAInput).not.toBeFocused();
    await expect.poll(() => pageBScoreReads, { timeout: 10_000 }).toBeGreaterThan(readsBeforeWinner);
    await expect(pageBInput).toHaveText("88");

    await pageB.keyboard.press("Control+s");
    const conflict = pageB.getByRole("alert").filter({ hasText: "최신 서버값 77" });
    await expect(conflict).toContainText("내 입력 88");
    await expect(pageBInput).toHaveText("88");
    expect(currentHomeworkScores[0]).toBe(77);

    await conflict.getByRole("button", { name: "내 점수 다시 적용" }).click();
    await pageB.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(88);
    await pageA.bringToFront();
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 10_000 });

    await pageA.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await pageB.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("선택만 한 과제 셀은 원격 저장 뒤 옛 version으로 conflict하고 명시 재적용한다", async ({ browser }) => {
  test.setTimeout(300_000);
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const routeOptions: ScoreRouteOptions = {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      initialHomeworkScores: [10, 20],
    };
    await openScores(pageA, routeOptions, 90_000);
    await ensureScoreEditing(pageA, 90_000);
    await openScores(pageB, routeOptions, 90_000);
    await ensureScoreEditing(pageB, 90_000);

    const pageAInput = pageA.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    const pageBInput = pageB.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    let pageBObservedHomeworkScore: number | null | undefined;
    pageB.on("response", async (response) => {
      if (/\/results\/admin\/sessions\/9002\/scores\/$/.test(new URL(response.url()).pathname)) {
        const body = await response.json().catch(() => null) as {
          rows?: Array<{ homeworks?: Array<{ block?: { score?: number | null } }> }>;
        } | null;
        if (!body) return;
        pageBObservedHomeworkScore = body.rows?.[0]?.homeworks?.[0]?.block?.score;
      }
    });

    await pageBInput.click();
    await expect(pageBInput).toHaveText("10");

    await pageAInput.fill("77");
    await pageA.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(77);
    // A has finished editing this cell; B deliberately keeps its observed version.
    await pageA.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" }).click();
    await expect.poll(() => pageBObservedHomeworkScore, { timeout: 10_000 }).toBe(77);
    await expect(pageBInput).toHaveText("10");

    await pageBInput.fill("88");
    await pageB.keyboard.press("Control+s");
    const conflict = pageB.getByRole("alert").filter({ hasText: "최신 서버값 77" });
    await expect(conflict).toContainText("내 입력 88");
    await expect(pageBInput).toHaveText("88");
    expect(currentHomeworkScores[0]).toBe(77);

    await conflict.getByRole("button", { name: "내 점수 다시 적용" }).click();
    await pageB.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(88);
    await pageA.bringToFront();
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 10_000 });

    await pageA.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await pageB.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("완료형 과제 셀은 focus 시 version을 고정해 원격 저장 뒤 stale 변경을 막는다", async ({ browser }) => {
  test.setTimeout(300_000);
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const routeOptions: ScoreRouteOptions = {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      homeworkGradingMode: "COMPLETION",
      initialHomeworkScores: [0, 1],
    };
    await openScores(pageA, routeOptions, 90_000);
    await ensureScoreEditing(pageA, 90_000);
    await openScores(pageB, routeOptions, 90_000);
    await ensureScoreEditing(pageB, 90_000);

    const pageASelect = pageA.getByRole("group", { name: "자동저장학생1 · 단원 복습 완료 상태" });
    const pageBSelect = pageB.getByRole("group", { name: "자동저장학생1 · 단원 복습 완료 상태" });
    let pageBObservedHomeworkScore: number | null | undefined;
    pageB.on("response", async (response) => {
      if (/\/results\/admin\/sessions\/9002\/scores\/$/.test(new URL(response.url()).pathname)) {
        const body = await response.json().catch(() => null) as {
          rows?: Array<{ homeworks?: Array<{ block?: { score?: number | null } }> }>;
        } | null;
        if (!body) return;
        pageBObservedHomeworkScore = body.rows?.[0]?.homeworks?.[0]?.block?.score;
      }
    });

    await pageBSelect.getByRole("button", { name: "미통과", exact: true }).focus();
    await expect(pageBSelect.getByRole("button", { name: "미통과", exact: true })).toHaveAttribute("aria-pressed", "true");

    await pageASelect.getByRole("button", { name: "통과", exact: true }).click();
    await pageA.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(1);
    await expect.poll(() => pageBObservedHomeworkScore, { timeout: 10_000 }).toBe(1);
    await expect(pageBSelect.getByRole("button", { name: "미통과", exact: true })).toHaveAttribute("aria-pressed", "true");

    await pageBSelect.getByRole("button", { name: "미입력으로 초기화", exact: true }).click();
    await pageB.keyboard.press("Control+s");
    const conflict = pageB.getByRole("alert").filter({ hasText: "최신 서버값 1" });
    await expect(conflict).toContainText("내 입력 미입력");
    await expect(pageBSelect.getByRole("button", { name: "미입력으로 초기화", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(currentHomeworkScores[0]).toBe(1);

    await conflict.getByRole("button", { name: "내 점수 다시 적용" }).click();
    await pageB.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBeNull();

    await pageA.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await pageB.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("미입력", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9201:9151"]')).toContainText("미입력", { timeout: 90_000 });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

for (const width of [1366, 390]) {
  test(`성적표 제목을 고정하고 하단 학생의 첫 과제 점수를 상세에서 저장한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      includeHomework: true,
      homeworkAssignedRows: Array(24).fill(true),
      initialScores: [50, ...Array(23).fill(null)],
      initialHomeworkScores: Array(24).fill(null),
    });
    const table = page.getByRole("region", { name: "차시 성적표" });
    const title = table.getByRole("columnheader", { name: /단원 복습/ });
    await table.scrollIntoViewIfNeeded();
    await table.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect.poll(async () => {
      const top = await table.boundingBox();
      const header = await title.boundingBox();
      return top && header && Math.abs(top.y - header.y) < 3;
    }).toBe(true);
    expect(await table.evaluate((element) => element.scrollTop)).toBeGreaterThan(300);
    if (width === 390) {
      const cell = table.locator('[data-score-cell="homework:9224:9151"]');
      await cell.scrollIntoViewIfNeeded();
      await expect(title).toBeInViewport();
      const [headerBox, cellBox] = await Promise.all([title.boundingBox(), cell.boundingBox()]);
      expect(Math.abs(headerBox!.x - cellBox!.x)).toBeLessThan(2);
      await table.evaluate((element) => { element.scrollLeft = 0; });
    }

    await table.getByText("자동저장학생24", { exact: true }).click();
    const drawer = page.getByRole("complementary", { name: /자동저장학생24 학생 상세/ });
    await drawer.getByRole("button", { name: /^단원 복습/ }).click();
    await drawer.getByRole("button", { name: "점수 입력", exact: true }).click();
    const editor = drawer.getByRole("form", { name: "단원 복습 점수 입력" });
    const input = editor.getByRole("spinbutton", { name: "과제 점수" });
    await expect(input).toBeFocused();
    await input.fill("101");
    await input.press("Enter");
    await expect(drawer.getByRole("alert")).toContainText("0점부터 100점까지");
    expect(homeworkPatches).toHaveLength(0);

    await page.route("**/homework/scores/quick/", (route) => route.fulfill({
      status: 400,
      json: { detail: "과제 점수를 다시 저장해 주세요." },
    }), { times: 1 });
    await input.fill("72.5");
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(drawer.getByRole("alert")).toHaveText("과제 점수를 다시 저장해 주세요.");
    await expect(input).toHaveValue("72.5");
    await page.screenshot({ path: testInfo.outputPath(`homework-drawer-retry-${width}.png`) });
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect(drawer.getByRole("button", { name: /^단원 복습/ })).toContainText("72.5");
    expect(homeworkPatches).toEqual([expect.objectContaining({
      enrollment_id: 9224, homework_id: 9151, score: 72.5, expected_updated_at: null,
    })]);
    expect(currentHomeworkScores.slice(0, 23).every((score) => score === null)).toBe(true);
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toHaveCount(0);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(table.locator('[data-score-cell="homework:9224:9151"]')).toContainText("72.5");
  });
}

test("학생 상세 1차 과제 편집은 시작 version을 고정해 원격 저장을 덮어쓰지 않는다", async ({ browser }) => {
  test.setTimeout(300_000);
  const contextA = await browser.newContext({ serviceWorkers: "block" });
  const contextB = await browser.newContext({ serviceWorkers: "block" });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const routeOptions: ScoreRouteOptions = {
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      initialHomeworkScores: [10, 20],
    };
    await openScores(pageA, routeOptions, 90_000);
    await ensureScoreEditing(pageA, 90_000);
    await openScores(pageB, routeOptions, 90_000);
    await ensureScoreEditing(pageB, 90_000);

    await pageB.getByText("자동저장학생1", { exact: true }).first().click();
    const drawer = pageB.getByRole("complementary", { name: /자동저장학생1 학생 상세/ });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: /^단원 복습/ }).click();
    await drawer.getByRole("button", { name: "점수 수정", exact: true }).click();
    const editor = drawer.getByRole("form", { name: "단원 복습 점수 수정" });
    const drawerScoreInput = editor.getByRole("spinbutton");
    await expect(drawerScoreInput).toHaveValue("10");

    let pageBObservedHomeworkScore: number | null | undefined;
    pageB.on("response", async (response) => {
      if (/\/results\/admin\/sessions\/9002\/scores\/$/.test(new URL(response.url()).pathname)) {
        const body = await response.json().catch(() => null) as {
          rows?: Array<{ homeworks?: Array<{ block?: { score?: number | null } }> }>;
        } | null;
        if (!body) return;
        pageBObservedHomeworkScore = body.rows?.[0]?.homeworks?.[0]?.block?.score;
      }
    });

    const pageAInput = pageA.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    await pageAInput.fill("77");
    await pageA.keyboard.press("Control+s");
    await expect.poll(() => currentHomeworkScores[0]).toBe(77);
    await expect.poll(() => pageBObservedHomeworkScore, { timeout: 10_000 }).toBe(77);
    await expect(drawerScoreInput).toHaveValue("10");

    await drawerScoreInput.fill("88");
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    const conflict = editor.getByRole("alert").filter({ hasText: "최신 서버값 77" });
    await expect(conflict).toContainText("내 입력 88");
    await expect(drawerScoreInput).toHaveValue("88");
    expect(currentHomeworkScores[0]).toBe(77);

    await conflict.getByRole("button", { name: "내 점수 다시 적용" }).click();
    await editor.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => currentHomeworkScores[0]).toBe(88);

    await pageA.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await pageB.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(pageA.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
    await expect(pageB.locator('[data-score-cell="homework:9201:9151"]')).toContainText("88", { timeout: 90_000 });
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test.describe("성적 입력 잠금과 Excel 단축키", () => {
  test.setTimeout(120_000);
  test.use({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });

  for (const { width, rowCount, key } of [
    { width: 1366, rowCount: 1, key: "Enter" },
    { width: 1366, rowCount: 2, key: "Enter" },
    { width: 390, rowCount: 1, key: "Enter" },
    { width: 390, rowCount: 2, key: "Enter" },
    { width: 1366, rowCount: 1, key: "Tab" },
    { width: 390, rowCount: 1, key: "Tab" },
    { width: 1366, rowCount: 1, key: "Shift+Tab" },
    { width: 1366, rowCount: 1, key: "ArrowUp" },
  ]) {
    test(`@score-boundary ${key} ${rowCount}명 경계 셀은 이동 키만으로 저장하고 재입력·실행 취소를 유지한다 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, { initialScores: Array(rowCount).fill(null) });
      await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible({ timeout: 30_000 });
      const cell = page.locator(`[data-score-cell="exam:${9200 + rowCount}:9101:total:"]`).getByRole("textbox");
      await cell.click();
      await cell.fill("65");
      await cell.press(key);
      // 다른 셀 클릭이나 테스트의 blur 없이 이동 키가 실제 저장을 완료해야 한다.
      await expect.poll(() => currentScores[rowCount - 1], { timeout: 10_000 }).toBe(65);
      await expect(scoreDraftStatus(page)).toContainText("저장됨");
      expect(scorePatches).toHaveLength(1);
      await page.screenshot({ path: testInfo.outputPath(`boundary-saved-${key}-${rowCount}-${width}.png`), fullPage: true });

      await cell.fill("101");
      await cell.press(key);
      await expect(cell).toHaveText("65");
      expect(currentScores[rowCount - 1]).toBe(65);

      await cell.fill("74");
      await cell.press(key);
      await expect.poll(() => currentScores[rowCount - 1], { timeout: 10_000 }).toBe(74);
      await expect(scoreDraftStatus(page)).toContainText("저장됨");
      await page.keyboard.press("Control+z");
      await expect.poll(() => currentScores[rowCount - 1], { timeout: 10_000 }).toBe(65);
      expect(scorePatches.map((patch) => patch.score)).toEqual([65, 74, 65]);
      await expect(scoreDraftStatus(page)).toContainText("저장됨");
      await page.reload({ waitUntil: "domcontentloaded" });
      await ensureScoreEditing(page);
      await expect(cell).toHaveText("65");
    });
  }

  test("입력 이력이 전혀 없으면 바로 수정 상태로 열리고 저장 후 잠금은 유지된다", async ({ page }, testInfo) => {
    await openScores(page, { initialScores: [null, null] });

    const saveAndLockButton = page.getByRole("button", { name: "점수 입력 마침", exact: true });
    await expect(saveAndLockButton).toBeVisible({ timeout: 10_000 });
    await expect(scoreDraftStatus(page)).toContainText("수정 중 · 자동 저장 준비");
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(2);
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "OMR 스캔 등록" })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("score-entry-empty-auto-edit-1366.png"), fullPage: true });

    await saveAndLockButton.click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    await expect(scoreDraftStatus(page)).toContainText("성적표 수정 잠김");
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
  });

  test("변경 없는 자동 수정 상태에서는 빈 lease를 해제하고 OMR 등록을 연다", async ({ page }) => {
    await openScores(page, { initialScores: [null, null] });

    await revealScoreManagement(page);
    const omrButton = page.getByRole("button", { name: "OMR 스캔 등록" });
    await expect(omrButton).toBeEnabled({ timeout: 10_000 });
    await omrButton.click();

    await expect(page.locator(".admin-omr-upload").getByText("스캔본·촬영 사진 선택")).toBeVisible();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    await expect
      .poll(
        () => draftCommits.filter((commit) => commit.release_lease === true).length,
        { timeout: 2_000 },
      )
      .toBe(1);
  });

  test("빈 성적표라도 복구 초안이 있으면 자동 수정하지 않는다", async ({ page }) => {
    await openScores(page, {
      initialScores: [null, null],
      initialDraft: [{
        type: "examTotal",
        examId: 9101,
        enrollmentId: 9201,
        score: 88,
        maxScore: 100,
      }],
    });

    await expect(page.getByRole("dialog", { name: /임시저장된 변경 1건/ })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeDisabled();
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
  });

  test("0점은 입력된 데이터로 보고 잠금 상태를 유지한다", async ({ page }) => {
    await openScores(page, { initialScores: [0, null] });

    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(scoreDraftStatus(page)).toContainText("성적표 수정 잠김");
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
  });

  test("값이 없는 시험·과제 셀은 실패 판정이 와도 흰색으로 남고 0점은 미달로 표시한다", async ({ page }) => {
    await openScores(page, {
      initialScores: [0, null],
      nullScoresPassedFalse: true,
      includeHomework: true,
      homeworkAssignedRows: [true, true],
      initialHomeworkScores: [0, null],
      nullHomeworkScoresPassedFalse: true,
    });

    const scoredRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
    const emptyRow = page.locator("tbody tr").filter({ hasText: "자동저장학생2" });
    const scoredCells = scoredRow.locator('td[data-col-type="score"]');
    const emptyCells = emptyRow.locator('td[data-col-type="score"]');

    await expect(scoredCells).toHaveCount(2);
    await expect(scoredCells.nth(0)).toHaveAttribute("data-pass-status", "fail");
    await expect(scoredCells.nth(1)).toHaveAttribute("data-pass-status", "fail");
    await expect(emptyCells).toHaveCount(2);
    await expect(emptyCells.nth(0)).not.toHaveAttribute("data-pass-status");
    await expect(emptyCells.nth(0)).not.toHaveAttribute("data-achievement");
    await expect(emptyCells.nth(1)).not.toHaveAttribute("data-pass-status");
    await expect.poll(() => emptyCells.evaluateAll((cells) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--color-bg-surface)";
      document.body.appendChild(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return cells.every((cell) => getComputedStyle(cell).backgroundColor === surface);
    })).toBe(true);
  });

  for (const width of [1366, 1100, 390]) {
    test(`@score-controls ${width}px 발송 전 전체·검색 결과 선택과 편집 종료를 안내한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, {
        initialScores: [65, 0, null],
        assessmentTodoEligible: [true, true, false],
        attendanceStatuses: ["PRESENT", "LATE", "ABSENT"],
      });
      const actions = page.getByRole("group", { name: "선택 학생 작업" });
      const send = actions.getByRole("button", { name: "수업결과 알림톡 발송", exact: true });
      const select = actions.getByRole("button", { name: "전체 선택 (2명)", exact: true });
      const clear = actions.getByRole("button", { name: "선택 해제", exact: true });
      const search = page.getByRole("searchbox", { name: "학생 이름 검색" });
      const first = page.getByRole("checkbox", { name: "자동저장학생1 선택", exact: true });
      await expect(select).toBeVisible({ timeout: 30_000 });
      await expect(send).toBeDisabled();
      await expect(send).toHaveAccessibleDescription(/이름 왼쪽/);
      await expect(actions.getByText(/이름 왼쪽/)).toBeVisible();
      await expect(actions.getByRole("button", { name: "엑셀 다운로드" })).toHaveCount(0);
      await expect(actions.getByRole("button", { name: "성적 일괄 변경" })).toHaveCount(0);
      await expect.poll(() => actions.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(actions.getByRole("button", { name: "성적 도구", exact: true })).toBeVisible();
      if (width > 390) {
        await expect(actions.getByRole("button", { name: "시험 성적 분석", exact: true })).toBeEnabled();
        await expect(actions.getByRole("button", { name: "개인 성적표", exact: true })).toBeEnabled();
        await expect(actions.getByRole("button", { name: /OMR 스캔 등록/ })).toBeVisible();
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const sendBefore = (await send.boundingBox())!;
      const searchBefore = (await search.boundingBox())!;
      if (width > 390) {
        expect(Math.abs(sendBefore.y - searchBefore.y)).toBeLessThan(6);
      } else {
        expect(sendBefore.height).toBeGreaterThanOrEqual(44);
        await expect(search).toHaveAttribute("placeholder", "이름");
      }
      for (const checkbox of [first, page.getByRole("checkbox", { name: "전체 선택", exact: true })]) {
        await expect(checkbox).toBeVisible();
        expect(await checkbox.evaluate(node => {
          const cell = node.closest("th, td")!;
          const style = getComputedStyle(cell);
          return cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            - node.getBoundingClientRect().width;
        })).toBeGreaterThanOrEqual(0);
      }
      await page.screenshot({ path: testInfo.outputPath(`score-send-start-${width}.png`), animations: "disabled" });

      await select.press("Enter");
      await expect(clear).toBeFocused();
      await expect(send).toBeEnabled();
      await expect(first).toBeChecked();
      await expect(page.getByRole("checkbox", { name: "전체 선택", exact: true })).toBeChecked();
      await expect(send).toHaveAccessibleDescription("2명 선택됨");
      await expect(actions.getByRole("button", { name: "엑셀 다운로드" })).toBeEnabled();
      const bulk = actions.getByRole("button", { name: "성적 일괄 변경" });
      await expect(bulk).toBeDisabled();
      const sendAfter = (await send.boundingBox())!;
      expect(Math.abs(sendBefore.y - sendAfter.y)).toBeLessThan(2);
      expect(Math.abs(sendBefore.x - sendAfter.x)).toBeLessThan(2);
      await expect.poll(() => actions.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`score-send-selected-${width}.png`), animations: "disabled" });
      await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toHaveCount(0);
      await search.fill("학생2");
      await expect(actions).toContainText("현재 목록 밖 1명 포함");
      await clear.click();
      await expect(send).toBeDisabled();
      await search.fill("학생3");
      await expect(actions).toContainText("선택할 학생이 없습니다");
      await search.fill("학생2");
      await actions.getByRole("button", { name: "결과 선택 (1명)" }).click();
      await search.fill("");
      await expect(first).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: "자동저장학생2 선택" })).toBeChecked();
      await clear.click();
      await ensureScoreEditing(page);
      await first.check();
      await expect(send).toBeDisabled();
      await expect(send).toHaveAccessibleDescription(/점수 입력 마침/);
      await bulk.click();
      const bulkDialog = page.getByRole("dialog", { name: "성적 일괄 변경" });
      await expect(bulkDialog).toContainText("선택한 1명");
      await bulkDialog.getByRole("button", { name: "취소", exact: true }).click();
      await expect(bulkDialog).toBeHidden();
      expect(currentScores).toEqual([65, 0, null]);
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await expect(send).toBeEnabled();
      await expect(first).toBeChecked();
      await clear.click();
      await expect(send).toBeDisabled();
      await expect(select).toBeVisible();
      await expect(select).toBeFocused();
    });
  }

  test("미입력 점수가 있으면 수업결과 알림톡 모달을 열지 않는다", async ({ page }) => {
    await openScores(page, {
      initialScores: [65, null],
      nullScoresPassedFalse: true,
    });

    await page.getByRole("checkbox", { name: "자동저장학생2 선택" }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();

    await expect(page.getByText(/점수가 입력되지 않은 시험·과제가 1건 있습니다/)).toBeVisible();
    await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toHaveCount(0);
  });

  for (const width of [1366, 390]) {
    test(`@drawer-missing-score-row ${width}px 사라진 발송 대상은 이전 성적으로 열지 않고 정상 대상으로 복구한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, { initialScores: [65, 72], scoreSheetReadSequence: ["ready", "missing-first", "missing-first", "ready"] });
      await page.getByText("자동저장학생1", { exact: true }).first().click();
      const drawer = page.getByRole("complementary", { name: "자동저장학생1 학생 상세 열기", exact: true });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "알림톡", exact: true }).click();
      await expect(page.getByText("학생의 수강 또는 배정이 변경되었습니다. 목록에서 대상을 다시 선택해 주세요.", { exact: true })).toBeVisible();
      await expect(drawer).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`drawer-target-changed-${width}.png`), animations: "disabled" });
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toHaveCount(0);
      // The remaining valid student can immediately enter the normal modal.
      await page.getByText("자동저장학생2", { exact: true }).first().click();
      await page.getByRole("complementary", { name: "자동저장학생2 학생 상세 열기", exact: true }).getByRole("button", { name: "알림톡", exact: true }).click();
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toBeVisible();
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toContainText("자동저장학생2");
      // After roster restoration and reload, the original target also works normally.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText("자동저장학생1", { exact: true }).first().click();
      await page.getByRole("complementary", { name: "자동저장학생1 학생 상세 열기", exact: true }).getByRole("button", { name: "알림톡", exact: true }).click();
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toBeVisible();
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toContainText("자동저장학생1");
    });
  }

  for (const width of [1366, 390]) {
    test(`@drawer-pending-recovery ${width}px 단건 미확정 안내는 미응시 입력을 권하지 않고 채점 후 정상 복구한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, { initialScores: [65, 72], scoreSheetReadSequence: ["ready", "pending", "provisional", "ready"] });
      await page.getByText("자동저장학생1", { exact: true }).first().click();
      const drawer = page.getByRole("complementary", { name: "자동저장학생1 학생 상세 열기", exact: true });
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "알림톡", exact: true }).click();
      await expect(page.getByText("최신 성적에 서술형 점수 입력이 필요합니다. 입력을 완료한 뒤 다시 시도해 주세요.", { exact: true })).toBeVisible();
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toHaveCount(0);
      await drawer.getByRole("button", { name: "알림톡", exact: true }).click();
      await expect(page.getByText("채점을 확인 중인 시험이 1건 있습니다. 채점이 완료된 뒤 다시 시도해 주세요.", { exact: true })).toBeVisible();
      await expect(page.getByText(/점수를 입력하거나 \/로 미응시/)).toHaveCount(0);
      await expect(page.getByRole("dialog", { name: /^알림톡 발송/ })).toHaveCount(0);
      await drawer.getByRole("button", { name: "알림톡", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /^알림톡 발송/ });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("자동저장학생1");
    });
  }

  test("@score-selection 저장 직후 대상을 바꾸면 이전 학생의 발송창을 열지 않는다", async ({ page }) => {
    await openScores(page, { initialScores: [65, null], nullScoresPassedFalse: true });
    const first = page.getByRole("checkbox", { name: "자동저장학생1 선택" });
    const second = page.getByRole("checkbox", { name: "자동저장학생2 선택" });
    const send = page.getByRole("button", { name: "수업결과 알림톡 발송" });
    const dialog = page.getByRole("dialog", { name: /^알림톡 발송/ });
    await first.check();
    let reads = 0;
    let resume!: () => void;
    const paused = new Promise<void>(resolve => { resume = resolve; });
    const endpoint = "**/api/v1/results/admin/sessions/9002/scores/**";
    await page.route(endpoint, async route => {
      if (++reads === 2) await paused;
      await route.fallback();
    });
    try {
      await send.click();
      await expect.poll(() => reads).toBe(2);
      await first.uncheck();
      await second.check();
      await expect(send).toBeEnabled();
    } finally {
      resume();
    }
    await expect(first).not.toBeChecked();
    await expect(second).toBeChecked();
    await expect(dialog).toHaveCount(0);
    await send.click();
    await expect(page.getByText(/점수가 입력되지 않은 시험·과제가 1건 있습니다/)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(second).toBeChecked();
    expect(scorePatches).toHaveLength(0);
  });

  test("발송 직전 두 번째 조회가 서술형 대기로 바뀌면 이전 확정값으로 모달을 열지 않는다", async ({ page }) => {
    await openScores(page, {
      initialScores: [65, 52],
      scoreSheetReadSequence: ["ready", "ready", "pending"],
    });

    await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();

    await expect(page.getByText(/최신 성적에 서술형 점수 입력이 필요합니다/)).toBeVisible();
    await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toHaveCount(0);
  });

  for (const provisionalRead of [1, 2]) {
    test(`발송 전 ${provisionalRead}번째 조회의 미확정 시험은 확인 후 정상 발송 준비로 복구한다`, async ({ page }) => {
      await openScores(page, {
        initialScores: [65, 52],
        scoreSheetReadSequence: provisionalRead === 1
          ? ["ready", "provisional", "ready"]
          : ["ready", "ready", "provisional", "ready"],
      });
      await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
      await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
      await expect(page.getByText(/채점을 확인 중인 시험이 1건 있습니다/)).toBeVisible();
      await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toHaveCount(0);
      await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
      await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toBeVisible();
    });
  }

  test("발송 직전 두 번째 조회가 실패하면 발송창을 막고 다시 조회할 수 있다", async ({ page }) => {
    const readStates: NonNullable<ScoreRouteOptions["scoreSheetReadSequence"]> = ["ready", "ready", "error"];
    await openScores(page, { initialScores: [65, 52], scoreSheetReadSequence: readStates });

    const send = page.getByRole("button", { name: "수업결과 알림톡 발송" });
    const dialog = page.getByRole("dialog", { name: "알림톡 발송" });
    const refreshError = page.getByRole("alert").filter({ hasText: "최신 출결과 성적을 확인하지 못했습니다." });
    await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
    await send.click();

    await expect(refreshError).toBeVisible();
    await expect(dialog).toHaveCount(0);
    readStates.push("ready");
    await send.click();
    await expect(dialog).toBeVisible();
    await expect(refreshError).toHaveCount(0);
  });

  test("성적표 문구 조회 실패는 오래된 문구를 열지 않고 다시 시도를 안내한다", async ({ page }) => {
    await openScores(page, { initialScores: [65, 52] });
    let failTemplates = true;
    await page.route(
      (url) => url.pathname.endsWith("/api/v1/messaging/templates/"),
      (route) => failTemplates
        ? route.fulfill({ status: 503, json: { detail: "temporary template failure" } })
        : route.fulfill({ json: [{
            id: 991, category: "grades", name: "현재 기본 문구", body: "지금 저장된 성적 안내입니다.",
            is_user_default: true, is_system: false, updated_at: "2026-11-01T00:00:00Z",
          }] }),
    );

    await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();

    const dialog = page.getByRole("dialog", { name: "알림톡 발송" });
    const editor = dialog.getByRole("textbox", { name: "안내문", exact: true });
    await expect(dialog.getByRole("alert").filter({ hasText: "temporary template failure" })).toBeVisible();
    await expect(editor).toHaveText("");
    await expect(dialog.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
    failTemplates = false;
    await dialog.getByRole("button", { name: "문구 다시 불러오기", exact: true }).click();
    await expect(editor).toContainText("지금 저장된 성적 안내입니다.");
  });

  test("성적 알림 모달은 보호자와 학생 수신을 모두 선택할 수 있다", async ({ page }) => {
    const preflightTargets: string[] = [];
    const sendTargets: string[] = [];
    const sendModes: string[] = [];
    await page.route("**/messaging/send/preflight/", async (route) => {
      const payload = route.request().postDataJSON() as { send_to?: string };
      const sendTo = payload.send_to ?? "";
      preflightTargets.push(sendTo);
      await route.fulfill({
        json: {
          ok: true,
          can_send: true,
          mode: "now",
          send_to: sendTo,
          recipient: {
            selected: 1,
            resolved: 1,
            valid_phone: 1,
            skipped_no_phone: 0,
            duplicate_phone: 0,
            unique_phone: 1,
            invalid_or_deleted: 0,
            limit: 200,
          },
          template: {
            ok: true,
            source: "unified",
            name: "성적 안내",
            solapi_template_id: "KA01TP_TEST_SCORE",
            solapi_status: "APPROVED",
            detail: "발송 가능",
            uses_unified_template: true,
            template_type: "score",
          },
          preview_recipients: [{
            student_id: 9301,
            student_name: "자동저장학생1",
            phone: sendTo === "parent" ? "010****2222" : "010****3333",
            excluded: false,
            exclude_reason: "",
            full_message_body: "자동저장학생1 학생의 수업 결과입니다.",
          }],
          limits: { hourly_limit: 500, sent_last_hour: 0, remaining_this_hour: 500 },
          blockers: [],
          warnings: [],
        },
      });
    });
    await page.route("**/messaging/send/", async (route) => {
      const payload = route.request().postDataJSON() as {
        send_to?: string;
        message_mode?: string;
      };
      sendTargets.push(payload.send_to ?? "");
      sendModes.push(payload.message_mode ?? "");
      await route.fulfill({
        json: { detail: "접수", enqueued: 1, scheduled: 0, enqueue_failed: 0, skipped_no_phone: 0 },
      });
    });

    await openScores(page, { initialScores: [65, 52] });

    await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();

    const dialog = page.getByRole("dialog", { name: "알림톡 발송" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("checkbox", { name: "학부모" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "학생" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "학생" })).toBeEnabled();
    const editor = dialog.getByRole("textbox", { name: "안내문", exact: true });
    await expect(editor).toHaveText("");
    await editor.fill("학생별 성적을 안내드립니다.");
    await expect.poll(() => [...new Set(preflightTargets)].sort()).toEqual(["parent", "student"]);
    await dialog.getByRole("button", { name: "보낼 내용 확인" }).click();
    const combinedConfirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    const contacts = combinedConfirm.getByRole("table", { name: "학생별 알림톡 수신처" });
    await expect(contacts.getByText("자동저장학생1 수신처", { exact: true })).toBeVisible();
    const parent = contacts.getByRole("row", { name: /^학부모 / });
    const student = contacts.getByRole("row", { name: /^학생 / });
    await expect(parent.getByRole("cell", { name: "010****2222", exact: true })).toBeVisible();
    await expect(student.getByRole("cell", { name: "010****3333", exact: true })).toBeVisible();
    await expect(parent.getByRole("cell", { name: "발송 가능", exact: true })).toBeVisible();
    await expect(student.getByRole("cell", { name: "발송 가능", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await combinedConfirm.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await combinedConfirm.getByRole("button", { name: "돌아가기" }).click();
    await dialog.getByRole("checkbox", { name: "학부모" }).uncheck();
    await expect(dialog.getByRole("checkbox", { name: "학생" })).toBeChecked();
    await expect(dialog).not.toContainText("성적 알림은 보호자에게만 발송됩니다.");
    await expect.poll(() => preflightTargets.at(-1)).toBe("student");

    await dialog.getByRole("button", { name: "보낼 내용 확인" }).click();
    await page.getByRole("dialog", { name: "보내기 전 마지막 확인" })
      .getByRole("button", { name: "발송하기" })
      .click();
    await expect.poll(() => sendTargets).toEqual(["student"]);
    expect(sendModes).toEqual(["alimtalk"]);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("checkbox", { name: "자동저장학생1 선택" }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
    const reloadedDialog = page.getByRole("dialog", { name: "알림톡 발송" });
    await expect(reloadedDialog.getByRole("checkbox", { name: "학생" })).toBeEnabled();
    await expect(reloadedDialog.getByRole("checkbox", { name: "학생" })).toBeChecked();
    expect(await reloadedDialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });

  test("마지막 열을 테스트 오답으로 바꾸면 실제 오답 확인 완료 상태가 사용자별로 유지된다", async ({ page }, testInfo) => {
    await openScores(page, {
      initialScores: [52, 80, 100, null],
      initialCorrectionStatuses: ["PENDING", "COMPLETED", "NOT_REQUIRED", null],
      includeHomework: true,
      initialHomeworkScores: [100, 20],
    });

    const failingScoreCell = page.getByRole("cell", { name: "52/100", exact: true });
    const passingScoreCell = page.getByRole("cell", { name: "80/100", exact: true });
    await expect(failingScoreCell).toHaveAttribute("data-score-progress", "true");
    await expect(failingScoreCell).toHaveAttribute("data-pass-status", "fail");
    await expect(failingScoreCell.locator(".ds-score-value__earned")).toHaveText("52");
    await expect(failingScoreCell.locator(".ds-score-value__max")).toHaveText("100");
    await expect.poll(
      () => failingScoreCell.evaluate((cell) => getComputedStyle(cell).getPropertyValue("--score-progress").trim()),
    ).toBe("52%");
    await expect(passingScoreCell).toHaveAttribute("data-pass-status", "pass");
    await expect.poll(
      () => passingScoreCell.evaluate((cell) => getComputedStyle(cell).getPropertyValue("--score-progress").trim()),
    ).toBe("80%");

    await expect(page.getByRole("columnheader", { name: /^판정/ })).toBeVisible();
    await page.getByRole("button", { name: /표시 옵션/ }).click();
    const summaryMode = page.getByRole("group", { name: "마지막 열 표시" });
    await summaryMode.getByRole("button", { name: "테스트 오답", exact: true }).click();

    await expect(page.getByRole("columnheader", { name: /^테스트 오답/ })).toBeVisible();
    const reviewCells = page.locator('td[data-col-type="exam-review"]');
    await expect(reviewCells).toHaveCount(4);
    await expect(reviewCells.nth(0)).toContainText("미완료");
    await expect(reviewCells.nth(0)).toContainText("시험 1건");
    await expect(reviewCells.nth(1)).toContainText("완료");
    await expect(reviewCells.nth(1)).toContainText("시험 1건");
    await expect(reviewCells.nth(2)).toContainText("오답 없음");
    await expect(reviewCells.nth(3)).toContainText("채점 대기");

    const reviewFilter = page.getByRole("group", { name: "테스트 오답 확인 학생 필터" });
    await expect(reviewFilter.getByRole("button", { name: "전체 4명" })).toHaveAttribute("aria-pressed", "true");
    await expect(reviewFilter.getByRole("button", { name: "미완료 1명" })).toBeEnabled();
    await expect(reviewFilter.getByRole("button", { name: "채점 대기 1명" })).toBeEnabled();
    await expect(reviewFilter.getByRole("button", { name: "처리됨 2명" })).toBeEnabled();

    await reviewFilter.getByRole("button", { name: "미완료 1명" }).click();
    await expect(reviewCells).toHaveCount(1);
    await expect(page.getByText("자동저장학생1", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "현재 결과 선택" }).click();
    await expect(page.getByText("1명 선택됨", { exact: true })).toBeVisible();

    await page.getByRole("searchbox", { name: "학생 이름 검색" }).fill("학생2");
    await expect(reviewFilter.getByRole("button", { name: "전체 1명" })).toBeVisible();
    await expect(reviewFilter.getByRole("button", { name: "미완료 0명" })).toBeDisabled();
    await expect(page.getByText("조건에 맞는 학생이 없습니다")).toBeVisible();
    await reviewFilter.getByRole("button", { name: "처리됨 1명" }).click();
    await expect(page.getByText("자동저장학생2", { exact: true })).toBeVisible();
    await page.getByRole("searchbox", { name: "학생 이름 검색" }).fill("");
    await page.screenshot({ path: testInfo.outputPath("score-test-wrong-column-1366.png"), fullPage: true });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("columnheader", { name: /^테스트 오답/ })).toBeVisible();
    const reloadedViewOptions = page.getByRole("button", { name: /표시 옵션/ });
    await expect(reloadedViewOptions).toHaveAttribute("aria-expanded", "false");
    await reloadedViewOptions.click();
    await expect(page.getByRole("group", { name: "마지막 열 표시" }).getByRole("button", { name: "테스트 오답", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "테스트 오답 확인 학생 필터" }).getByRole("button", { name: "전체 4명" })).toHaveAttribute("aria-pressed", "true");

    await page.setViewportSize({ width: 390, height: 844 });
    const wrongTools = page.getByLabel("테스트 오답 빠른 필터");
    await wrongTools.scrollIntoViewIfNeeded();
    await expect(wrongTools).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-test-wrong-tools-390.png") });
    const tableScroller = page.locator(".ds-table-wrap--domain-scroll").filter({ has: page.locator(".ds-scores-table") });
    await tableScroller.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
    await expect(page.getByRole("columnheader", { name: /^테스트 오답/ })).toBeVisible();
    await tableScroller.screenshot({ path: testInfo.outputPath("score-test-wrong-column-390.png") });
  });

  test("Ymath 테넌트 기본값은 오답 확인이고 명시적 직원 설정은 유지된다", async ({ page }) => {
    await openScores(page, {
      initialScores: [52],
      initialCorrectionStatuses: ["PENDING"],
      scoreSummaryColumnDefault: "exam_wrong",
    });

    await expect(page.getByRole("columnheader", { name: /^테스트 오답/ })).toBeVisible();
    await page.getByRole("button", { name: /표시 옵션/ }).click();
    const summaryMode = page.getByRole("group", { name: "마지막 열 표시" });
    await expect(summaryMode.getByRole("button", { name: "테스트 오답", exact: true })).toHaveAttribute("aria-pressed", "true");

    await summaryMode.getByRole("button", { name: "종합 판정", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: /^판정/ })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("columnheader", { name: /^판정/ })).toBeVisible();
  });

  test("Ymath 학생 상세는 PASS 대신 오답 완료 상태와 같은 안전한 변경 액션만 제공한다", async ({ page }) => {
    await openScores(page, {
      initialScores: [52],
      initialCorrectionStatuses: ["PENDING"],
      scoreSummaryColumnDefault: "exam_wrong",
      assessmentStatusDisplay: "wrong_completion",
    }, 90_000);

    await page.getByText("자동저장학생1", { exact: true }).first().click();
    const drawer = page.getByRole("complementary", { name: /자동저장학생1 학생 상세/ });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".student-scores-drawer__verdict-value")).toHaveText("오답 미완료");
    await expect(drawer).not.toContainText(/PASS|보강\s?합격/);

    const correctionToggle = drawer.getByRole("button", {
      name: "오답 확인 필요; 눌러서 오답 확인 완료로 변경",
    });
    await correctionToggle.click();
    await expect.poll(() => correctionPatches.length).toBe(1);
    expect(correctionPatches[0]).toMatchObject({
      enrollment_id: 9201,
      source_type: "exam",
      source_id: 9101,
      completed: true,
    });
    await expect(drawer.locator(".student-scores-drawer__verdict-value")).toHaveText("오답 완료");
    await expect(drawer).not.toContainText(/PASS|보강\s?합격/);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".student-scores-drawer__verdict-value")).toHaveText("오답 완료");
    await expect.poll(() => drawer.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= window.innerWidth && element.scrollWidth <= element.clientWidth;
    })).toBe(true);
  });

  for (const viewport of [
    { width: 1366, height: 900, includeCorrectionPendingCounts: true },
    { width: 768, height: 1024, includeCorrectionPendingCounts: false },
    { width: 390, height: 844, includeCorrectionPendingCounts: true },
  ]) {
    test(`@clinic-followup-meaning ${viewport.width}px 이름의 클리닉 표시와 오답 미완료를 구분하고 완료 후 reload에도 유지한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openScores(page, {
        initialScores: [90, 55, 100, 90],
        initialCorrectionStatuses: ["PENDING", "COMPLETED", "NOT_REQUIRED", "COMPLETED"],
        includeHomework: true,
        homeworkAssignedRows: [true, true, true, true],
        initialHomeworkScores: [100, 100, 100, 100],
        rowClinicRequired: [false, true, false, false],
        rowNameHighlightClinicTarget: [false, true, false, false],
        rowNameHighlightFollowupRequired: [true, false, false, false],
        includeCorrectionPendingCounts: viewport.includeCorrectionPendingCounts,
        scoreSummaryColumnDefault: "exam_wrong",
        assessmentStatusDisplay: "wrong_completion",
      }, 90_000);

      const rowFor = (index: number) => page.locator("tbody tr").filter({ hasText: `자동저장학생${index}` });
      const nameCellFor = (index: number) => rowFor(index).locator('td[data-col-type="name"]');
      const firstNameCell = nameCellFor(1);
      await expect(firstNameCell.getByText("자동저장학생1", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(rowFor(1).getByRole("cell", { name: "90/100", exact: true })).toHaveAttribute("data-pass-status", "pass");
      await expect(firstNameCell.locator(".ds-student-name--clinic-highlight")).toHaveCount(0);
      await expect(firstNameCell.getByText("오답 미완료", { exact: true })).toBeVisible();
      const examReview = rowFor(1).locator('td[data-col-type="exam-review"]');
      const examBadge = examReview.getByLabel("시험 오답 상태: 미완료", { exact: true });
      await expect(examBadge).toHaveText("미완료");
      await expect(examReview.getByText("시험 1건", { exact: true })).toBeVisible();
      expect(await examBadge.evaluate(el => el.getBoundingClientRect().width <= el.closest("td")!.clientWidth)).toBe(true);
      await expect(rowFor(2).locator('td[data-col-type="exam-review"]').getByLabel("시험 오답 상태: 완료", { exact: true })).toHaveText("완료");
      // A real clinic flag stays yellow even when the separate follow-up flag is false.
      await expect(nameCellFor(2).locator(".ds-student-name--clinic-highlight")).toHaveCount(1);
      for (const index of [2, 3, 4]) {
        await expect(nameCellFor(index).getByText("오답 미완료", { exact: true })).toHaveCount(0);
      }
      for (const index of [3, 4]) {
        await expect(nameCellFor(index).locator(".ds-student-name--clinic-highlight")).toHaveCount(0);
      }
      await expect(firstNameCell.getByText("오답 미완료", { exact: true })).toHaveClass(/ds-badge--neutral/);
      await expect(firstNameCell.getByText("오답 미완료", { exact: true })).toHaveAttribute("aria-label", "오답 미완료");
      await firstNameCell.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`followup-table-${viewport.width}.png`), fullPage: true });

      for (const index of [1, 2, 3, 4]) {
        await nameCellFor(index).getByText(`자동저장학생${index}`, { exact: true }).click();
        const drawer = page.getByRole("complementary", { name: `자동저장학생${index} 학생 상세` });
        await expect(drawer).toBeVisible();
        const header = drawer.locator(".student-scores-drawer__header-info");
        await expect(header.locator(".ds-student-name--clinic-highlight")).toHaveCount(index === 2 ? 1 : 0);
        const pendingBadge = header.getByText("오답 미완료", { exact: true });
        if (index === 1) {
          await expect(pendingBadge).toBeVisible();
          await expect.poll(() => pendingBadge.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.left >= 0 && bounds.right <= window.innerWidth;
          })).toBe(true);
        } else {
          await expect(pendingBadge).toHaveCount(0);
        }
        await expect.poll(() => drawer.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= window.innerWidth
            && element.scrollWidth <= element.clientWidth;
        })).toBe(true);
        if (index <= 2) {
          await page.screenshot({ path: testInfo.outputPath(`followup-${index === 1 ? "pending" : "clinic"}-drawer-${viewport.width}.png`) });
        }
        await page.keyboard.press("Escape");
        await expect(drawer).not.toBeVisible();
      }

      await firstNameCell.getByText("자동저장학생1", { exact: true }).click();
      const drawer = page.getByRole("complementary", { name: "자동저장학생1 학생 상세" });
      await drawer.getByRole("button", {
        name: "오답 확인 필요; 눌러서 오답 확인 완료로 변경",
      }).click();
      await expect.poll(() => correctionPatches.length).toBe(1);
      expect(correctionPatches[0]).toEqual({
        enrollment_id: 9201,
        source_type: "exam",
        source_id: 9101,
        completed: true,
        note: "현장 보완 확인 완료",
        expected_updated_at: null,
      });
      await expect(drawer.locator(".student-scores-drawer__verdict-value")).toHaveText("오답 완료");
      await expect(drawer.locator(".student-scores-drawer__header-info").getByText("오답 미완료", { exact: true })).toHaveCount(0);
      await expect(firstNameCell.getByText("오답 미완료", { exact: true })).toHaveCount(0);
      expect(currentScores).toEqual([90, 55, 100, 90]);
      expect(currentHomeworkScores).toEqual([100, 100, 100, 100]);
      expect(scorePatches).toEqual([]);
      expect(homeworkPatches).toEqual([]);

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(firstNameCell.getByText("자동저장학생1", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(firstNameCell.locator(".ds-student-name--clinic-highlight")).toHaveCount(0);
      await expect(firstNameCell.getByText("오답 미완료", { exact: true })).toHaveCount(0);
      await expect(nameCellFor(2).locator(".ds-student-name--clinic-highlight")).toHaveCount(1);
      await expect(rowFor(1).getByRole("cell", { name: "90/100", exact: true })).toHaveAttribute("data-pass-status", "pass");
      await firstNameCell.getByText("자동저장학생1", { exact: true }).click();
      await expect(drawer.locator(".student-scores-drawer__verdict-value")).toHaveText("오답 완료");
      await expect(drawer.locator(".student-scores-drawer__header-info").getByText("오답 미완료", { exact: true })).toHaveCount(0);
      await expect(drawer.getByRole("button", {
        name: "오답 확인 완료; 눌러서 오답 확인 필요로 변경",
      })).toHaveAttribute("aria-pressed", "true");
      expect(correctionPatches).toHaveLength(1);
      await page.screenshot({ path: testInfo.outputPath(`followup-completed-reload-${viewport.width}.png`) });
    });
  }

  test("미배정 시험·과제는 셀과 상단에서 드러나고 누락 전부 배정으로 복구된다", async ({ page }, testInfo) => {
    await openScores(page, { includeHomework: true });

    await expect(page.getByText("총 2명", { exact: true })).toBeVisible();
    const assignmentNotice = page.getByRole("region", { name: "응시·제출 대상 미배정 안내" });
    await expect(assignmentNotice).toContainText("1명의 응시·제출 배정이 누락됐습니다");
    await expect(assignmentNotice).toContainText("시험 0칸 · 과제 1칸");
    await expect(page.getByRole("cell", { name: "자동저장학생1 · 단원 복습 제출 대상 미배정" })).toContainText("미배정");
    await page.screenshot({ path: testInfo.outputPath("score-entry-unassigned-visible-1366.png"), fullPage: true });

    await assignmentNotice.getByRole("button", { name: "누락 전부 배정" }).click();
    await expect.poll(() => assignmentPuts.length).toBe(2);
    expect(assignmentPuts.every((request) => request.enrollmentIds.join(",") === "9201,9202")).toBe(true);
    await expect(assignmentNotice).toHaveCount(0);
  });

  for (const width of [1366, 390]) {
    test(`결석 제외 학생은 명단에 남고 현재 평가 배정에서는 빠진다 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, {
        initialScores: [null, null],
        examAssignedRows: [false, false],
        includeHomework: true,
        homeworkAssignedRows: [false, false],
        attendanceStatuses: ["ABSENT", "ONLINE"],
        assessmentTodoEligible: [false, true],
      });
      await expect(page.getByText("총 2명", { exact: true })).toBeVisible();
      const absentRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
      await expect(page.getByText("영상 35%", { exact: true })).toBeVisible();
      await expect(absentRow.getByRole("checkbox", { name: "자동저장학생1 선택" })).toBeDisabled();
      await expect(page.getByRole("cell", { name: "자동저장학생1 · 주간 확인 결석 제외" })).toContainText("결석 제외");
      await expect(page.getByRole("cell", { name: "자동저장학생1 · 단원 복습 결석 제외" })).toContainText("결석 제외");
      const notice = page.getByRole("region", { name: "응시·제출 대상 미배정 안내" });
      await expect(notice).toContainText("1명의 응시·제출 배정이 누락됐습니다");
      await expect(notice).toContainText("시험 1칸 · 과제 1칸");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("cell", { name: "자동저장학생1 · 주간 확인 결석 제외" })).toBeVisible();
      await notice.getByRole("button", { name: "누락 전부 배정" }).click();
      await expect.poll(() => assignmentPuts.length).toBe(2);
      expect(assignmentPuts.every((request) => request.enrollmentIds.join(",") === "9202")).toBe(true);
      await expect(notice).toHaveCount(0);
      await expect(page.getByRole("cell", { name: "자동저장학생1 · 단원 복습 결석 제외" })).toBeVisible();
      await page.getByRole("button", { name: /표시 옵션/ }).click();
      await page.getByRole("group", { name: "마지막 열 표시" }).getByRole("button", { name: "테스트 오답", exact: true }).click();
      await expect(page.getByRole("group", { name: "테스트 오답 확인 학생 필터" }).getByRole("button", { name: "전체 2명" })).toHaveAttribute("aria-pressed", "true");
      await expect(absentRow).toBeVisible();
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(absentRow).toBeVisible();
      await expect(absentRow.getByRole("checkbox", { name: "자동저장학생1 선택" })).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`absent-assessment-${width}.png`), fullPage: true });
    });
  }

  for (const width of [1366, 390]) {
    test(`결석 전 이력 수정은 저장되고 오답 검토 인원과 표시 행은 일치한다 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, {
        initialScores: [75, 85],
        initialCorrectionStatuses: ["COMPLETED", "COMPLETED"],
        includeHomework: true,
        homeworkAssignedRows: [true, true],
        initialHomeworkScores: [70, 45],
        attendanceStatuses: ["ABSENT", "ONLINE"],
        assessmentTodoEligible: [false, true],
      });
      const absentRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
      await expect(absentRow.getByRole("checkbox", { name: "자동저장학생1 선택" })).toBeDisabled();
      await expect(absentRow.getByRole("cell", { name: "75/100", exact: true })).toBeVisible();
      await expect(absentRow.getByRole("cell", { name: "70/100", exact: true })).toBeVisible();
      await page.getByRole("button", { name: /표시 옵션/ }).click();
      await page.getByRole("group", { name: "마지막 열 표시" }).getByRole("button", { name: "테스트 오답", exact: true }).click();
      await ensureScoreEditing(page);
      const examCell = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력" });
      await examCell.fill("81");
      await page.keyboard.press("Control+s");
      await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(1);
      expect(scorePatches[0]).toMatchObject({ score: 81, max_score: 100 });
      await expect(scoreDraftStatus(page)).toContainText("저장됨");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("cell", { name: "81/100", exact: true })).toBeVisible();
      await expect(page.getByRole("cell", { name: "70/100", exact: true })).toBeVisible();

      await page.getByRole("button", { name: /표시 옵션/ }).click();
      const reviewFilter = page.getByRole("group", { name: "테스트 오답 확인 학생 필터" });
      await expect(reviewFilter.getByRole("button", { name: "전체 2명" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await expect(absentRow).toBeVisible();
      await page.getByRole("button", { name: "현재 결과 선택" }).click();
      await expect(absentRow.getByRole("checkbox", { name: "자동저장학생1 선택" })).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: "자동저장학생2 선택" })).toBeChecked();
      await reviewFilter.getByRole("button", { name: "처리됨 2명" }).click();
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await expect(page.locator("tbody tr").filter({ hasText: "자동저장학생2" })).toBeVisible();
      await page.getByRole("searchbox", { name: "학생 이름 검색" }).fill("학생1");
      await expect(reviewFilter.getByRole("button", { name: "전체 1명" })).toBeVisible();
      await expect(absentRow).toBeVisible();
      await expect(page.getByRole("button", { name: "현재 결과 선택" })).toBeDisabled();
      await page.getByRole("searchbox", { name: "학생 이름 검색" }).fill("");

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /표시 옵션/ }).click();
      await expect(page.getByRole("group", { name: "테스트 오답 확인 학생 필터" }).getByRole("button", { name: "전체 2명" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await expect(absentRow.getByRole("cell", { name: "81/100", exact: true })).toBeVisible();
      await page.getByRole("group", { name: "마지막 열 표시" }).getByRole("button", { name: "종합 판정", exact: true }).click();
      await expect(absentRow.getByRole("cell", { name: "81/100", exact: true })).toBeVisible();
      await expect(absentRow.getByRole("cell", { name: "70/100", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`absent-history-review-${width}.png`), fullPage: true });
    });
  }

  test("시험 만점 변경 뒤 모든 학생 셀과 저장이 현재 만점 하나를 사용한다", async ({ page }) => {
    await openScores(page, {
      initialScores: [97, 100],
      examMaxScore: 105,
      rowExamMaxScores: [97, 100],
    });

    await expect(page.getByRole("cell", { name: "97/105", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "100/105", exact: true })).toBeVisible();
    await ensureScoreEditing(page);

    const firstExamCell = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력" });
    await firstExamCell.fill("102");
    await page.keyboard.press("Control+s");
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(1);
    expect(scorePatches[0]).toMatchObject({ score: 102, max_score: 105 });

    await page.getByText("자동저장학생1", { exact: true }).first().click();
    const drawer = page.getByRole("complementary", { name: /자동저장학생1 학생 상세/ });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: /^주간 확인/ }).click();
    const firstAttempt = drawer.locator(".ssd-attempt-card").filter({ hasText: "1차 시험" });
    await expect(firstAttempt.locator(".ssd-attempt-card__score")).toHaveText("102");
    await expect(firstAttempt.locator(".ssd-attempt-card__max")).toHaveText("/ 105");
    await firstAttempt.getByTitle("점수 수정").click();
    const drawerScoreInput = firstAttempt.getByRole("spinbutton").first();
    await expect(drawerScoreInput).toHaveAttribute("max", "105");
    await drawerScoreInput.fill("103");
    await firstAttempt.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(2);
    expect(scorePatches[1]).toMatchObject({ score: 103, max_score: 105, attempt_index: 1 });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("cell", { name: "103/105", exact: true })).toBeVisible();
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem").filter({ hasText: "개인 성적표" }).click();
    const reportFrame = page.frameLocator('iframe[title="자동저장학생1 개인 성적표 미리보기"]');
    await expect(reportFrame.getByText("103 / 105", { exact: true })).toBeVisible();
    await expect(reportFrame.locator(".session-fact").filter({ hasText: "시험 평균" })).toContainText("98.1%");
  });

  test("시험 2개 합계는 각 시험의 현재 만점 합으로 표시한다", async ({ page }) => {
    await openScores(page, {
      initialScores: [97, 100],
      examMaxScore: 105,
      rowExamMaxScores: [97, 100],
      includeSecondExam: true,
    });

    const firstRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
    const summaryCell = firstRow.locator('[data-col-type="exam-summary"]');
    await expect(summaryCell).toContainText(/137\s*\/\s*155/);
    await expect(summaryCell).not.toContainText(/137\s*\/\s*137/);
  });

  for (const width of [1366, 1100, 390]) {
    test(`@attempt-sitting ${width}px 개별 재시험의 실시 차시만 확인하고 재조회·답안 상세까지 보존한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openScores(page, { initialScores: [88, 77], includeExamRetake: true });
      const regular = {
        id: 9002, lecture_title: "기본 영어", section_label: null, title: "정규 수업",
        order: 1, session_type: "REGULAR", date: "2026-08-30",
      };
      const supplement = {
        id: 9003, lecture_title: "집중 영어", section_label: "화목반", title: "심화 보충 수업 " + "독해와논리적추론".repeat(5),
        order: 2, session_type: "SUPPLEMENT", date: null,
      };
      const oldRevision = "a".repeat(64);
      const newRevision = "b".repeat(64);
      let revision = oldRevision;
      let saved: Array<typeof regular | typeof supplement> = [];
      let historyReads = 0;
      const posts: unknown[] = [];
      const joint = width === 1366;
      const conflict = width === 1100;
      const savedSitting = () => ({
        kind: saved.length > 1 ? "joint" : "single", sessions: saved, choices: [], revision: null,
      });
      await page.route("**/api/v1/results/admin/attempt-history/**", async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get("exam_id") !== "9101" || params.get("enrollment_id") !== "9201") return route.fallback();
        historyReads++;
        await route.fulfill({ json: {
          source_type: "exam", source_id: 9101, source_title: "주간 확인", pass_score: 60, max_score: 100,
          clinic_link_id: 9601, resolved: true,
          attempts: [
            { attempt_index: 1, attempt_id: 4301, source: "grade", score: 88, passed: true,
              sitting: { kind: "single", sessions: [regular], choices: [], revision: null } },
            { attempt_index: 2, attempt_id: 4712, source: "clinic", score: 90, passed: true,
              sitting: saved.length ? savedSitting() : {
                kind: "unconfirmed", sessions: [], choices: revision === oldRevision ? [regular, supplement] : [supplement], revision,
              } },
          ],
        } });
      });
      await page.route("**/api/v1/results/admin/exams/9101/enrollments/9201/", (route) => route.fulfill({ json: {
        target_type: "exam", target_id: 9101, enrollment_id: 9201, attempt_id: conflict ? 4712 : 4301,
        total_score: 88, max_score: 100, items: [], edit_state: {},
      } }));
      await page.route("**/api/v1/exams/9101/questions/", (route) => route.fulfill({ json: [] }));
      await page.route("**/api/v1/results/admin/exams/9101/enrollments/9201/attempts/4712/sitting/", async (route) => {
        expect(route.request().method()).toBe("POST");
        posts.push(route.request().postDataJSON());
        if (conflict && posts.length === 1) {
          revision = newRevision;
          return route.fulfill({ status: 409, json: { detail: "변경된 차시" } });
        }
        saved = joint ? [regular, supplement] : [supplement];
        if (width === 390) return route.fulfill({ status: 504, json: { detail: "저장 후 응답 유실" } });
        return route.fulfill({ json: { attempt_id: 4712, sitting: savedSitting() } });
      });

      const drawer = page.getByRole("complementary", { name: /자동저장학생1 학생 상세/ });
      const openHistory = async () => {
        await page.getByText("자동저장학생1", { exact: true }).first().click();
        await drawer.getByRole("button", { name: /^주간 확인/ }).click();
      };
      const first = drawer.locator(".ssd-attempt-card").filter({ hasText: "1차 시험" });
      const second = drawer.locator(".ssd-attempt-card").filter({ hasText: "2차 재시험" });
      const record = second.getByRole("button", { name: "실시 차시 기록" });
      const review = second.getByRole("button", { name: "선택 확인" });
      const confirm = second.getByRole("button", { name: "실시 차시 확정" });
      const selectedSummary = second.getByRole("status", { name: "실시 차시" });
      await openHistory();
      await expect(first.getByRole("status", { name: "실시 차시" })).toContainText(regular.title);
      await expect(first.getByRole("button", { name: "실시 차시 기록" })).toHaveCount(0);
      await record.click();
      await expect(second.getByRole("checkbox", { checked: true })).toHaveCount(0);
      await expect(review).toBeDisabled();
      await second.getByRole("checkbox", { name: /정규 수업/ }).check();
      await second.getByRole("button", { name: "기록 안 함" }).click();
      await record.click();
      await expect(review).toBeDisabled();
      if (joint) await second.getByRole("checkbox", { name: /정규 수업/ }).check();
      await second.getByRole("checkbox", { name: /심화 보충 수업/ }).check();
      expect(await second.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await review.click();
      await expect(second.getByRole("group", { name: "실시 차시 확인" })).toContainText("변경하거나 취소할 수 없습니다");
      expect(posts).toHaveLength(0);
      const initialReads = historyReads;
      await confirm.click();
      if (conflict) {
        await expect(second.getByRole("alert")).toContainText("최신 목록");
        await expect(review).toBeDisabled();
        await expect(second.getByRole("checkbox", { name: /정규 수업/ })).toHaveCount(0);
        await second.getByRole("checkbox", { name: /심화 보충 수업/ }).check();
        await review.click();
        await confirm.click();
      }
      await expect(selectedSummary).toContainText(supplement.title);
      await expect(selectedSummary).toContainText("집중 영어 · 화목반");
      if (joint) await expect(selectedSummary).toContainText("공동 실시");
      else await expect(selectedSummary).not.toContainText(regular.title);
      expect(historyReads).toBeGreaterThan(initialReads);
      await expect(record).toHaveCount(0);
      await page.reload({ waitUntil: "domcontentloaded" });
      await openHistory();
      await expect(selectedSummary).toContainText(supplement.title);
      await expect(first.locator(".ssd-attempt-card__score")).toHaveText("88");
      await expect(second.locator(".ssd-attempt-card__score")).toHaveText("90");
      await drawer.getByRole("button", { name: "답안 상세 보기" }).click();
      const dialog = page.getByRole("dialog", { name: /자동저장학생1 답안 상세/ });
      const summary = dialog.getByRole("status", { name: "실시 차시" });
      await expect(dialog.getByRole("button", { name: /2차 재시험/ })).toBeVisible();
      if (conflict) await expect(summary).toHaveCount(0);
      else await expect(summary).toContainText(regular.title);
      await dialog.getByRole("button", { name: /2차 재시험/ }).click();
      await expect(summary).toContainText(supplement.title);
      await expect(dialog.getByRole("button", { name: "실시 차시 기록" })).toHaveCount(0);
      expect(posts).toEqual([
        { session_ids: joint ? [9002, 9003] : [9003], revision: oldRevision, confirmed: true },
        ...(conflict ? [{ session_ids: [9003], revision: newRevision, confirmed: true }] : []),
      ]);
      expect(scorePatches).toHaveLength(0);
      expect(retakePatches).toHaveLength(0);
    });
  }

  test("학생 상세 2차 재시험은 당시 만점을 보존해 수정한다", async ({ page }) => {
    await openScores(page, {
      initialScores: [97, 100],
      examMaxScore: 105,
      rowExamMaxScores: [97, 100],
      includeExamRetake: true,
    });

    await page.getByRole("button", { name: "수정", exact: true }).click();
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await page.getByText("자동저장학생1", { exact: true }).first().click();
    const drawer = page.getByRole("complementary", { name: /자동저장학생1 학생 상세/ });
    await drawer.getByRole("button", { name: /^주간 확인/ }).click();
    const firstAttempt = drawer.locator(".ssd-attempt-card").filter({ hasText: "1차 시험" });
    const secondAttempt = drawer.locator(".ssd-attempt-card").filter({ hasText: "2차 재시험" });
    await expect(firstAttempt.locator(".ssd-attempt-card__max")).toHaveText("/ 105");
    await expect(secondAttempt.locator(".ssd-attempt-card__max")).toHaveText("/ 97");
    await expect(drawer.getByRole("button", { name: "실시 차시 기록" })).toHaveCount(0);

    await secondAttempt.getByTitle("점수 수정").click();
    const retakeScoreInput = secondAttempt.getByRole("spinbutton").first();
    await expect(retakeScoreInput).toHaveAttribute("max", "97");
    await retakeScoreInput.fill("96");
    await secondAttempt.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => retakePatches.length, { timeout: 10_000 }).toBe(1);
    expect(retakePatches[0]).toMatchObject({ attempt_index: 2, score: 96, max_score: 97 });
  });

  test("시험 미배정 학생은 클리닉 대상이나 이름 하이라이트로 남지 않고 새로고침해도 유지된다", async ({ page }, testInfo) => {
    await openScores(page, {
      initialScores: [85, 85],
      examAssignedRows: [false, true],
      rowClinicRequired: [false, false],
      rowNameHighlightClinicTarget: [false, false],
    }, 90_000);
    await expect(page.getByText("총 2명", { exact: true })).toBeVisible({ timeout: 90_000 });

    const firstRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
    const unassignedCell = firstRow.locator(".ds-scores-cell-unassigned");
    await expect(unassignedCell).toContainText("미배정");
    await expect(unassignedCell).toHaveAttribute("aria-label", "자동저장학생1 · 주간 확인 응시 대상 미배정");
    await expect(firstRow.locator('[data-col-type="clinic"]')).toContainText("-");
    await expect(firstRow.getByText("대상", { exact: true })).toHaveCount(0);
    await expect(firstRow.locator(".ds-student-name--clinic-highlight")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("exam-unassigned-not-clinic-1366.png"), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    const reloadedFirstRow = page.locator("tbody tr").filter({ hasText: "자동저장학생1" });
    await expect(reloadedFirstRow.locator(".ds-scores-cell-unassigned")).toContainText("미배정");
    await expect(reloadedFirstRow.getByText("대상", { exact: true })).toHaveCount(0);
    await expect(reloadedFirstRow.locator(".ds-student-name--clinic-highlight")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("exam-unassigned-not-clinic-390.png"), fullPage: true });
  });

  test("키보드 이동은 미배정 칸을 건너뛰고 배정된 과제 점수는 셀에서 저장한다", async ({ page }) => {
    await openScores(page, {
      includeHomework: true,
      homeworkMaxScore: 43,
      initialHomeworkScores: [null, 41],
    });
    await expect(page.getByRole("cell", { name: "41/43", exact: true })).toBeVisible();
    await ensureScoreEditing(page);

    const firstExamCell = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력" });
    const secondExamCell = page.getByRole("textbox", { name: "자동저장학생2 · 주간 확인 점수 입력" });
    const assignedHomeworkCell = page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });

    await firstExamCell.click();
    await firstExamCell.press("Tab");
    await expect(secondExamCell).toBeFocused();

    await assignedHomeworkCell.fill("42");
    await page.keyboard.press("Control+s");
    await expect.poll(() => homeworkPatches.at(-1)?.score, { timeout: 10_000 }).toBe(42);
    expect(homeworkPatches.at(-1)).toMatchObject({
      session_id: 9002,
      enrollment_id: 9202,
      homework_id: 9151,
      score: 42,
      max_score: 43,
    });
  });

  test("과제 미제출은 슬래시 뒤 Tab으로 확정하고 오른쪽 다음 셀로 이어간다", async ({ page }) => {
    await openScores(page, {
      includeHomework: true,
      homeworkMaxScore: 43,
      initialHomeworkScores: [null, 41],
      homeworkAssignedRows: [true, true],
    });
    await ensureScoreEditing(page);

    const firstHomeworkCell = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
    const secondExamCell = page.getByRole("textbox", { name: "자동저장학생2 · 주간 확인 점수 입력" });
    await firstHomeworkCell.scrollIntoViewIfNeeded();
    await firstHomeworkCell.click();
    await page.keyboard.type("/");
    await firstHomeworkCell.press("Tab");

    await expect(firstHomeworkCell).toHaveText("미제출");
    await expect(secondExamCell).toBeFocused();
    await page.keyboard.press("Control+s");
    await expect.poll(() => homeworkPatches.at(-1)?.meta_status, { timeout: 10_000 }).toBe("NOT_SUBMITTED");
    expect(homeworkPatches.at(-1)).toMatchObject({
      session_id: 9002,
      enrollment_id: 9201,
      homework_id: 9151,
      score: null,
      max_score: 43,
      meta_status: "NOT_SUBMITTED",
    });
  });

  for (const width of [1366, 390]) {
    test(`@score-keyboard 미제출과 Enter를 같은 성적표에서 저장하고 새로고침한다 (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, {
        includeHomework: true,
        initialScores: [55, 60],
        initialHomeworkScores: [50, 45],
        homeworkAssignedRows: [true, true],
      });
      await ensureScoreEditing(page);

      const firstExam = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력" });
      const firstHomework = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력" });
      const secondHomework = page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력" });

      // Move twice before the next paint. A deferred text selection on the old
      // editor must not move focus back or trigger a second blur/save.
      const destinationCell = await firstExam.evaluateHandle(element => element);
      const focusResult = await secondHomework.evaluate(async (previous, destination) => {
        previous.focus();
        destination.focus();
        let focusEvents = 0;
        const countFocus = () => { focusEvents += 1; };
        previous.addEventListener("focus", countFocus);
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        previous.removeEventListener("focus", countFocus);
        return { focusEvents, atDestination: document.activeElement === destination };
      }, destinationCell);
      await destinationCell.dispose();
      expect(focusResult).toEqual({ focusEvents: 0, atDestination: true });

      await firstHomework.fill("/");
      await firstExam.click();
      await expect(firstHomework).toHaveText("미제출");
      await expect.poll(() => currentHomeworkMetaStatuses[0]).toBe("NOT_SUBMITTED");

      await secondHomework.fill("/");
      await secondHomework.press("ArrowUp");
      await expect(firstHomework).toBeFocused();
      await expect.poll(() => currentHomeworkMetaStatuses[1]).toBe("NOT_SUBMITTED");
      expect(homeworkPatches).toEqual([
        expect.objectContaining({ enrollment_id: 9201, score: null, meta_status: "NOT_SUBMITTED" }),
        expect.objectContaining({ enrollment_id: 9202, score: null, meta_status: "NOT_SUBMITTED" }),
      ]);

      await firstExam.fill("62");
      await firstExam.press("Enter");
      await expect(firstHomework).toBeFocused();
      await expect.poll(() => currentScores[0]).toBe(62);
      await firstHomework.fill("71");
      await firstHomework.press("Enter");
      await expect(firstHomework).toBeFocused();
      await expect.poll(() => currentHomeworkScores).toEqual([71, null]);
      await firstHomework.press("Shift+Enter");
      await expect(firstExam).toBeFocused();

      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator('[data-score-cell="homework:9201:9151"]')).toContainText("71");
      await expect(page.locator('[data-score-cell="homework:9202:9151"]')).toContainText("미제출");
    });
  }

  test("@score-controls 완료형 과제는 한 번 눌러 저장하고 실행 취소·초기화·reload를 지원한다", async ({ page }) => {
    await openScores(page, {
      includeHomework: true,
      homeworkMaxScore: 1,
      homeworkGradingMode: "COMPLETION",
      initialHomeworkScores: [null, 0],
    });
    await ensureScoreEditing(page);

    const completionSelect = page.getByRole("group", {
      name: "자동저장학생2 · 단원 복습 완료 상태",
    });
    await expect(completionSelect.getByRole("button", { name: "미통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await completionSelect.getByRole("button", { name: "통과", exact: true }).click();

    await expect.poll(() => homeworkPatches.at(-1)?.score, { timeout: 10_000 }).toBe(1);
    expect(homeworkPatches.at(-1)).toMatchObject({
      enrollment_id: 9202,
      homework_id: 9151,
      max_score: 1,
    });
    await expect(completionSelect.getByRole("button", { name: "통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "성적 변경 실행 취소", exact: true }).click();
    await expect.poll(() => currentHomeworkScores[1]).toBe(0);
    await expect(completionSelect.getByRole("button", { name: "미통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "성적 변경 다시 실행", exact: true }).click();
    await expect.poll(() => currentHomeworkScores[1]).toBe(1);
    await completionSelect.getByRole("button", { name: "미입력으로 초기화" }).click();
    await expect.poll(() => currentHomeworkScores[1]).toBeNull();
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-score-cell="homework:9202:9151"]')).toContainText("미입력");
  });

  for (const width of [1366, 390]) {
    test("@score-controls 영상 보강을 보류로 저장하고 검사 결과로 바꾼다 " + width, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openScores(page, {
        includeHomework: true, homeworkMaxScore: 1, homeworkGradingMode: "COMPLETION",
        homeworkAssignedRows: [true, true], initialHomeworkScores: [null, 0],
      });
      await ensureScoreEditing(page);
      const cell = page.locator('[data-score-cell="homework:9201:9151"]');
      const more = cell.getByRole("button", { name: "과제 판정 더보기", exact: true });
      await expect(more).toBeHidden();
      await cell.click({ position: { x: 4, y: 4 } });
      await expect(more).toBeVisible();
      if (width === 1366) {
        await cell.getByRole("button", { name: "미입력으로 초기화", exact: true }).press("ArrowRight");
        await expect(more).toBeFocused();
        await more.press("Space");
      } else {
        expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await more.click();
      }
      await page.getByRole("menuitem", { name: "영상 보강", exact: true }).click();
      await expect.poll(() => currentHomeworkMetaStatuses[0]).toBe("VIDEO_MAKEUP");
      expect(homeworkPatches.at(-1)).toMatchObject({
        score: null, max_score: null, meta_status: "VIDEO_MAKEUP",
      });
      await expect(cell.getByRole("button", { name: "영상 보강 해제", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(cell).toContainText("영상 보강");
      await expect(cell.locator("..").getByText("검사 대기", { exact: true })).toBeVisible();
      await cell.scrollIntoViewIfNeeded();
      await expect(cell).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath("homework-video-makeup-" + width + ".png") });

      await ensureScoreEditing(page);
      await cell.getByRole("button", { name: "통과", exact: true }).click();
      await expect.poll(() => currentHomeworkScores[0]).toBe(1);
      expect(currentHomeworkMetaStatuses[0]).toBeNull();
      await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(cell).toHaveText("통과");
    });
  }

  test("점수 저장 성공과 남은 서술형 최종 반영을 구분하고 reload에도 값을 유지한다", async ({ page }) => {
    await openScores(page, { scorePatchProjectionReady: false });
    await ensureScoreEditing(page);
    const firstScoreCell = page.locator('[data-score-cell="exam:9201:9101:total:"]');

    await firstScoreCell.getByRole("textbox").fill("77");
    await page.keyboard.press("Control+s");

    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(1);
    await expect(page.getByText(
      "1건의 점수는 저장됐지만, 남은 서술형 채점이 필요합니다.",
      { exact: true },
    )).toBeVisible();
    expect(scorePatches[0]).toMatchObject({ score: 77, max_score: 100 });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-score-cell="exam:9201:9101:total:"]')).toContainText("77");
    expect(scorePatches).toHaveLength(1);
  });

  test("수정 중 자동 저장·단축키를 지원하고 완료하면 다시 잠긴다", async ({ page }, testInfo) => {
    await openScores(page);

    const editButton = page.getByRole("button", { name: "수정", exact: true });
    await expect(editButton).toBeVisible({ timeout: 30_000 });
    await expect(scoreDraftStatus(page)).toContainText("성적표 수정 잠김");
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("score-entry-locked-1366.png"), fullPage: true });
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(editButton).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-entry-locked-1100.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(editButton).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-entry-locked-390.png"), fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });

    await editButton.click();
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await expect(page.getByText("Ctrl+S 저장 · Ctrl+Z 실행 취소")).toBeVisible();
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "OMR 스캔 등록" })).toBeEnabled();
    const cells = page.locator(".ds-scores-cell-editable");
    await expect(cells.first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-entry-editing-1366.png"), fullPage: true });
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-entry-editing-1100.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await ensureScoreEditing(page);
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("score-entry-editing-390.png"), fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await ensureScoreEditing(page);

    await expect(cells.nth(0)).toHaveAttribute("role", "textbox", { timeout: 30_000 });
    await expect(cells.nth(0)).toHaveAttribute("aria-label", /자동저장학생1.*주간 확인/);
    await cells.nth(0).fill("");
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await expect(cells.nth(0)).toHaveText("65");
    expect(scorePatches).toHaveLength(0);

    failNextDraftCommit = true;
    await cells.nth(0).click();
    await cells.nth(0).press("Control+a");
    await page.keyboard.type("7");
    // eslint-disable-next-line no-restricted-syntax -- 다자리 입력 중간값이 autosave idle(900ms)을 지나도 PATCH되지 않는지 검증.
    await page.waitForTimeout(1_200);
    expect(scorePatches).toHaveLength(0);
    await page.keyboard.type("4");
    await cells.nth(0).press("Enter");
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(1);
    expect(scorePatches[0]).toMatchObject({ score: 74, max_score: 100 });
    await expect(scoreDraftStatus(page)).toContainText("자동 저장 실패");
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(editButton).toBeVisible();
    expect(scorePatches).toHaveLength(1);
    await editButton.click();
    await expect(scoreDraftStatus(page)).toContainText("저장됨");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "성적 변경 실행 취소", exact: true }).click();
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(2);
    expect(scorePatches[1]).toMatchObject({ score: 65, max_score: 100 });
    await expect(cells.nth(0)).toHaveText("65");

    await page.getByRole("button", { name: "성적 변경 다시 실행", exact: true }).click();
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(3);
    expect(scorePatches[2]).toMatchObject({ score: 74, max_score: 100 });
    await expect(cells.nth(0)).toHaveText("74");

    await cells.nth(0).fill("77");
    await page.keyboard.press("Control+s");
    await expect.poll(() => scorePatches.length, { timeout: 10_000 }).toBe(4);
    expect(scorePatches[3]).toMatchObject({ score: 77, max_score: 100 });
    expect(draftPuts.length).toBeGreaterThanOrEqual(4);

    await cells.nth(0).click();
    await page.keyboard.press("Control+z");
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(74);
    await page.keyboard.press("Control+z");
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(65);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(74);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(77);

    const patchCountBeforeNativeUndo = scorePatches.length;
    const searchInput = page.getByRole("searchbox", { name: "학생 이름 검색" });
    await searchInput.fill("자동");
    await searchInput.press("Control+z");
    await expect
      .poll(() => scorePatches.length)
      .toBe(patchCountBeforeNativeUndo);

    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(editButton).toBeVisible();
    await expect(scoreDraftStatus(page)).toContainText("성적표 수정 잠김");
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
    await expect(page.getByRole("cell", { name: /77\/100/ }).first()).toBeVisible();

    await editButton.click();
    await cells.nth(0).fill("77.5");
    await page.keyboard.press("Control+s");
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(77.5);
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(editButton).toBeVisible();
    await expect(page.getByRole("cell", { name: /77\.5\/100/ }).first()).toBeVisible();

    await editButton.click();
    delayNextScorePatchMs = 1_500;
    await cells.nth(0).fill("79");
    await cells.nth(0).press("Enter");
    await expect(scoreDraftStatus(page)).toContainText("자동 저장 중");
    await cells.nth(1).fill("81");
    await page.getByRole("tab", { name: "출결", exact: true }).first().click();
    await expect(page).toHaveURL(/\/attendance/);
    await expect(page.getByRole("button", { name: "수강생 등록", exact: true }).first()).toBeVisible();
    await expect.poll(() => scorePatches.at(-2)?.score, { timeout: 10_000 }).toBe(79);
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(81);
    await page.getByRole("tab", { name: "성적", exact: true }).first().click();
    await expect(editButton).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("cell", { name: /79\/100/ }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: /81\/100/ }).first()).toBeVisible();

    await editButton.click();
    failNextDraftPut = true;
    await cells.nth(0).fill("83");
    await page.getByRole("tab", { name: "출결", exact: true }).first().click();
    await expect(page).toHaveURL(/\/attendance/);
    // URL changes before the route transition commits; verify that the score panel really unmounted.
    await expect(page.getByRole("button", { name: "수강생 등록", exact: true }).first()).toBeVisible();
    await page.getByRole("tab", { name: "성적", exact: true }).first().click();
    const recoveryDialog = page.getByRole("dialog", { name: /임시저장된 변경 1건/ });
    await expect(recoveryDialog).toBeVisible({ timeout: 30_000 });
    await expect(recoveryDialog).toHaveAttribute("aria-modal", "true");
    await expect(editButton).toBeDisabled();
    await expect(page.getByRole("button", { name: "OMR 스캔 등록", includeHidden: true })).toBeDisabled();
    const releasedBeforeRecoveryNavigation = draftCommits.filter(
      (commit) => commit.release_lease === true,
    ).length;
    await page
      .getByRole("tab", { name: "출결", exact: true })
      .first()
      .evaluate((button) => (button as HTMLButtonElement).click());
    await expect(page).toHaveURL(/\/attendance/);
    await expect(recoveryDialog).toBeHidden();
    await expect(page.getByRole("button", { name: "수강생 등록", exact: true }).first()).toBeVisible();
    await expect
      .poll(
        () => draftCommits.filter((commit) => commit.release_lease === true).length,
        { timeout: 2_000 },
      )
      .toBe(releasedBeforeRecoveryNavigation);
    await page.getByRole("tab", { name: "성적", exact: true }).first().click();
    await expect(recoveryDialog).toBeVisible({ timeout: 10_000 });
    failNextDraftCommit = true;
    await recoveryDialog.getByRole("button", { name: "버리기" }).click();
    await expect(recoveryDialog).toBeVisible();
    await expect(recoveryDialog.getByRole("alert")).toContainText(/실패|failed|500/i);
    await recoveryDialog.getByRole("button", { name: "복원 후 수정" }).click();
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    await expect.poll(
      () => draftPuts.some((put) => put.take_over_same_user === true),
    ).toBe(true);
    await expect.poll(() => scorePatches.at(-1)?.score, { timeout: 10_000 }).toBe(83);
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(editButton).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".ds-scores-cell-editable")).toHaveCount(0);
    await expect(page.getByRole("cell", { name: /83\/100/ }).first()).toBeVisible();
    await expect(page.getByRole("dialog", { name: /임시저장된 변경/ })).toHaveCount(0);
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "OMR 스캔 등록" })).toBeEnabled();

    await editButton.click();
    failNextLeaseRelease = true;
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "입력 종료 다시 시도", exact: true })).toBeVisible();
    await expect(page.locator(".ds-scores-cell-editable").first()).toBeVisible();
    await page.getByRole("button", { name: "입력 종료 다시 시도", exact: true }).click();
    await expect(editButton).toBeVisible();
    await expect(scoreDraftStatus(page)).toContainText("성적표 수정 잠김");

    expect(scorePatchHeaders.length).toBeGreaterThan(0);
    for (const headers of scorePatchHeaders) {
      expect(headers["x-score-editor-client"]).toBeTruthy();
      expect(headers["x-score-session-id"]).toMatch(/^\d+$/);
    }
  });
});

async function downloadSelectedScores(page: Page, count: number) {
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "엑셀 다운로드", exact: true }).click();
  const download = await downloaded;
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toBe(`성적_${count}명.xlsx`);
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  return workbook.worksheets;
}

function checkScorePrintSetup(sheet: ExcelJS.Worksheet, orientation: "portrait" | "landscape", printArea: string, pagesWide = 1) {
  expect(sheet.pageSetup).toMatchObject({
    paperSize: 9, orientation, printArea, printTitlesRow: "1:1",
    fitToPage: true, fitToWidth: pagesWide, fitToHeight: 0, horizontalCentered: true, printTitlesColumn: "A:A",
    margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.55 },
  });
}

for (const width of [1366, 390]) {
  test(`@score-xlsx ${width}px 최신 조회 실패·사라진 대상 복구 후 A4 세로 엑셀에서 점수와 상태를 구분한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const readState: NonNullable<ScoreRouteOptions["scoreSheetReadSequence"]> = ["ready"];
    await openScores(page, {
      initialScores: [90, 0, null, 70, 80, 60], includeHomework: true,
      homeworkGradingMode: "COMPLETION", homeworkMaxScore: 1,
      initialHomeworkScores: [1, 0, null, null, null, 1],
      homeworkAssignedRows: [true, true, true, true, false, true],
      homeworkMetaStatuses: ["", "", "", "NOT_SUBMITTED"],
      scoreSheetReadSequence: readState,
    });
    for (let index = 1; index <= 6; index++) {
      await page.getByRole("checkbox", { name: `자동저장학생${index} 선택`, exact: true }).check();
    }
    const downloads: string[] = [];
    page.on("download", download => downloads.push(download.suggestedFilename()));
    const exportButton = page.getByRole("button", { name: "엑셀 다운로드", exact: true });
    readState[0] = "error";
    await exportButton.click();
    await expect(page.getByText("최신 성적을 불러오지 못했습니다. 다시 다운로드해 주세요.", { exact: true })).toBeVisible();
    expect(downloads).toEqual([]);
    readState[0] = "missing-first";
    await exportButton.click();
    await expect(page.getByText("학생의 수강 또는 배정이 변경되었습니다. 목록에서 대상을 다시 선택해 주세요.", { exact: true })).toBeVisible();
    expect(downloads).toEqual([]);
    readState[0] = "provisional";
    await page.reload({ waitUntil: "domcontentloaded" });
    for (let index = 1; index <= 6; index++) {
      await page.getByRole("checkbox", { name: `자동저장학생${index} 선택`, exact: true }).check();
    }
    const sheets = await downloadSelectedScores(page, 6);
    expect(sheets).toHaveLength(1);
    const [sheet] = sheets;
    checkScorePrintSetup(sheet, "portrait", "A1:C7");
    expect(sheet.getRows(1, 7)!.map(row => [1, 2, 3].map(col => row.getCell(col).value))).toEqual([
      ["이름", "주간 확인 (점수)", "단원 복습 (O/X)"],
      ["자동저장학생1", "채점 확인 중", "O"],
      ["자동저장학생2", 0, "X"],
      ["자동저장학생3", "미입력", "미입력"],
      ["자동저장학생4", 70, "미제출"],
      ["자동저장학생5", 80, "미배정"],
      ["자동저장학생6", 60, "O"],
    ]);
    expect(downloads).toHaveLength(1);
  });
}

test("@score-xlsx 수식형 이름·평가명은 텍스트로, 실제 0점은 숫자로 저장한다", async ({ page }) => {
  const names = ["=1+1", "+1", "-1", "@name", "\t=1+1", '따옴표",쉼표\n줄바꿈'];
  await openScores(page, { initialScores: names.map(() => 0), studentNames: names, examTitle: "=1+1" });
  await page.getByRole("checkbox", { name: "전체 선택", exact: true }).check();
  const [sheet] = await downloadSelectedScores(page, names.length);
  expect(sheet.getCell("B1").type).toBe(ExcelJS.ValueType.String);
  expect(sheet.getCell("B1").value).toBe("=1+1 (점수)");
  names.forEach((name, index) => {
    const cell = sheet.getCell(index + 2, 1);
    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe(name);
    expect(sheet.getCell(index + 2, 2).value).toBe(0);
  });
});

test("@score-xlsx 1100px 긴 명단과 넓은 성적표는 이름·열 제목을 반복하고 A4 가로로 나눈다", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  const extraExamTitles = Array.from({ length: 10 }, (_, i) => `고등 수학 심화 과정 주간 단원별 성취도 확인 평가 ${i + 1}`);
  const scores = Array.from({ length: 41 }, (_, i) => 50 + i);
  const readState: NonNullable<ScoreRouteOptions["scoreSheetReadSequence"]> = ["ready"];
  await openScores(page, {
    extraExamTitles, initialScores: scores, scoreSheetReadSequence: readState, includeHomework: true,
    initialHomeworkScores: scores.map(() => 85.5), homeworkAssignedRows: scores.map(() => true),
  });
  await page.getByRole("checkbox", { name: "전체 선택", exact: true }).check();
  await page.getByRole("checkbox", { name: "자동저장학생2 선택", exact: true }).uncheck();
  readState[0] = "pending";
  const sheets = await downloadSelectedScores(page, 40);
  expect(sheets).toHaveLength(1);
  const [sheet] = sheets;
  const names = scores.map((_, i) => `자동저장학생${i + 1}`).filter(name => name !== "자동저장학생2");
  const headers: ExcelJS.CellValue[] = [];
  const firstScores: ExcelJS.CellValue[] = [];
  checkScorePrintSetup(sheet, "landscape", "A1:M41", 2);
  expect(sheet.getRows(2, 40)!.map(row => row.getCell(1).value)).toEqual(names);
  expect(sheet.getRow(1).height).toBeGreaterThan(34);
  expect(sheet.getCell("C1").alignment.wrapText).toBe(true);
  for (let column = 2; column <= sheet.columnCount; column++) {
    expect(sheet.getColumn(column).width).toBeGreaterThanOrEqual(17);
    headers.push(sheet.getCell(1, column).value);
    firstScores.push(sheet.getCell(2, column).value);
  }
  expect(headers).toEqual(["주간 확인", ...extraExamTitles, "단원 복습"].map(title => `${title} (점수)`));
  expect(firstScores).toEqual(["서술형 입력 필요", ...extraExamTitles.map((_, i) => 70 + i), 85.5]);
});

for (const report of [
  { menu: "성적표 출력", title: "성적표 미리보기", width: 1366 },
  { menu: "클리닉 대상", title: "클리닉 대상자 미리보기", width: 390 },
  { menu: "익명 순위표", title: "익명 순위표 미리보기", width: 1366 },
] as const) {
  test(`@score-print-recovery ${report.menu} 최신 조회 실패 뒤 재시도하면 현재 성적을 출력한다`, async ({ page }) => {
    await page.setViewportSize({ width: report.width, height: 900 });
    const readState: NonNullable<ScoreRouteOptions["scoreSheetReadSequence"]> = ["ready"];
    const clinicRequired = [true];
    await openScores(page, {
      initialScores: [50], rowClinicRequired: clinicRequired,
      scoreOutputMode: report.menu === "익명 순위표" ? "anonymous_billboard" : undefined,
      scoreSheetReadSequence: readState,
    });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구", exact: true }).click();
    readState[0] = "error";
    await page.getByRole("menuitem").filter({ hasText: report.menu }).click();
    await expect(page.getByText("최신 성적을 불러오지 못했습니다. 다시 시도해 주세요.", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog", { name: report.title, exact: true })).toHaveCount(0);
    readState[0] = "ready";
    currentScores[0] = report.menu === "클리닉 대상" ? 95 : 55;
    clinicRequired[0] = false;
    await page.getByRole("menuitem").filter({ hasText: report.menu }).click();
    await expect(page.getByRole("dialog", { name: report.title, exact: true })).toBeVisible();
    const frame = page.frameLocator(`iframe[title="${report.title}"]`);
    if (report.menu === "클리닉 대상") {
      await expect(frame.locator("body")).toHaveAttribute("data-clinic-student-count", "0");
      await expect(frame.locator("body")).not.toContainText("자동저장학생1");
    } else {
      await expect(frame.locator("body")).toContainText("55");
      await expect(frame.locator("body")).not.toContainText("50 / 100");
    }
  });
}

for (const width of [1366, 390]) {
  test(`@billboard-fraction ${width}px 소수 만점 순위표는 학생을 유지하고 화면 안에서 내려받는다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      initialScores: [50, 40], includeSecondExam: true,
      examMaxScore: 61.1, secondExamMaxScore: 52.2, examTotalMaxScore: 113.3,
      scoreOutputMode: "anonymous_billboard",
      withOverdueReminder: true,
    });
    await expect(page.getByRole("complementary", { name: "이용료 기한 알림" })).toBeVisible();
    const open = async () => {
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "성적 도구", exact: true }).click();
      await page.getByRole("menuitem").filter({ hasText: "익명 순위표" }).click();
    };
    await open();
    const modal = page.getByRole("dialog", { name: "익명 순위표 미리보기", exact: true });
    const frame = page.frameLocator('iframe[title="익명 순위표 미리보기"]');
    await expect(frame.locator(".billboard-sub-row")).toContainText("응시 2명");
    await expect(frame.locator(".billboard-average")).toContainText("85 / 113.3");
    await expect(frame.locator(".score-cell").filter({ hasText: /^(90|80)$/ })).toHaveCount(2);
    await expect(frame.locator("body")).not.toContainText("자동저장학생");
    await expect.poll(() => modal.locator("iframe").evaluate(node => {
      const viewport = node.closest('[role="dialog"]')!.querySelector(".overflow-auto")!;
      return viewport.scrollWidth <= viewport.clientWidth + 1;
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`billboard-fraction-${width}.png`), animations: "disabled" });
    if (width === 390) {
      const downloaded = page.waitForEvent("download");
      await modal.getByRole("button", { name: "PDF 다운로드", exact: true }).click();
      const download = await downloaded;
      const path = testInfo.outputPath("fractional-billboard.pdf");
      await download.saveAs(path);
      const pdf = await readFile(path);
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.length).toBeGreaterThan(5_000);
    }
    await modal.getByRole("button", { name: "닫기", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await open();
    await expect(frame.locator(".billboard-sub-row")).toContainText("응시 2명");
  });
}

for (const width of [1366, 390]) {
  test(`@score-input-cancel ${width}px Escape는 시험·과제의 이번 입력을 취소하고 저장과 reload에도 이전 값을 유지한다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      initialScores: [65, 80, null],
      includeHomework: true,
      homeworkMaxScore: 100,
      homeworkAssignedRows: [true, true, true],
      initialHomeworkScores: [65, 0, null],
    });
    await ensureScoreEditing(page);
    for (const title of ["주간 확인", "단원 복습"]) {
      const cell = page.getByRole("textbox", { name: `자동저장학생1 · ${title} 점수 입력`, exact: true });
      await cell.fill("74");
      await cell.press("Escape");
      await expect(cell).toHaveText("65");
    }
    for (const [name, input, original] of [
      ["자동저장학생2", "", "0"],
      ["자동저장학생3", "8", ""],
    ]) {
      const cell = page.getByRole("textbox", { name: `${name} · 단원 복습 점수 입력`, exact: true });
      await cell.fill(input);
      await cell.press("Escape");
      await expect(cell).toHaveText(original);
    }
    await page.getByRole("button", { name: "성적 변경 실행 취소", exact: true }).click();
    await expect(page.getByText("이 화면에서 되돌릴 변경이 없습니다.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "성적 변경 다시 실행", exact: true }).click();
    await expect(page.getByText("다시 실행할 변경이 없습니다.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    expect(scorePatches).toHaveLength(0);
    expect(homeworkPatches).toHaveLength(0);
    await page.reload();
    await ensureScoreEditing(page);
    for (const title of ["주간 확인", "단원 복습"]) {
      await expect(page.getByRole("textbox", { name: `자동저장학생1 · ${title} 점수 입력`, exact: true })).toHaveText("65");
    }
    await expect(page.getByRole("textbox", { name: "자동저장학생2 · 단원 복습 점수 입력", exact: true })).toHaveText("0");
    await expect(page.getByRole("textbox", { name: "자동저장학생3 · 단원 복습 점수 입력", exact: true })).toHaveText("");
    await page.screenshot({ path: testInfo.outputPath(`score-input-cancel-${width}.png`), fullPage: true });
  });

  test(`@score-input-percent ${width}px 소수 만점의 백분율 입력은 점수를 보존해 저장하고 reload한다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      initialScores: [0.3, 1.5], examMaxScore: 1.5,
      includeHomework: true, homeworkMaxScore: 1.5,
      homeworkAssignedRows: [true, true], initialHomeworkScores: [0.25, 0.75],
    });
    await ensureScoreEditing(page);
    const exam = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력", exact: true });
    const homework = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력", exact: true });
    for (const [input, score] of [["100%", 1.5], ["50%", 0.75]] as const) {
      await exam.fill(input);
      await page.keyboard.press("Control+s");
      await expect.poll(() => scorePatches.at(-1)?.score).toBe(score);
      await homework.fill(input);
      await page.keyboard.press("Control+s");
      await expect.poll(() => homeworkPatches.at(-1)?.score).toBe(score);
    }
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    await page.reload();
    await ensureScoreEditing(page);
    await expect(exam).toHaveText("0.75");
    await expect(homework).toHaveText("0.75");
    await page.screenshot({ path: testInfo.outputPath(`score-input-percent-${width}.png`), fullPage: true });
  });
}

test("@score-input-percent 정수 만점도 백분율 계산 결과의 소수 점수를 보존한다", async ({ page }) => {
  await openScores(page, { initialScores: [0, 0], examMaxScore: 3 });
  await ensureScoreEditing(page);
  const exam = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력", exact: true });
  await exam.fill("50%");
  await page.keyboard.press("Control+s");
  await expect.poll(() => scorePatches.at(-1)?.score).toBe(1.5);
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  await page.reload();
  await ensureScoreEditing(page);
  await expect(exam).toHaveText("1.5");
});

test("@score-input-bare-percent 숫자 없는 퍼센트는 0점으로 저장하지 않고 올바른 입력으로 복구한다", async ({ page }) => {
  await openScores(page);
  await ensureScoreEditing(page);
  const exam = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력", exact: true });
  await exam.fill("%");
  await page.keyboard.press("Control+s");
  await expect(exam).toHaveText("65");
  expect(scorePatches).toHaveLength(0);
  await exam.fill("50%");
  await page.keyboard.press("Control+s");
  await expect.poll(() => scorePatches.at(-1)?.score).toBe(50);
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  await page.reload();
  await ensureScoreEditing(page);
  await expect(exam).toHaveText("50");
});

for (const width of [1366, 390]) {
  test(`@score-input-invalid ${width}px 잘못된 입력으로 끝난 셀의 중간 숫자는 저장되지 않는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, {
      includeHomework: true, homeworkMaxScore: 100,
      homeworkAssignedRows: [true, true], initialHomeworkScores: [65, 41],
    });
    for (const title of ["주간 확인", "단원 복습"]) {
      for (const invalid of ["7x", "101"]) {
        for (const endKey of ["Tab", "Enter"]) {
          await ensureScoreEditing(page);
          const cell = page.getByRole("textbox", { name: `자동저장학생1 · ${title} 점수 입력`, exact: true });
          await cell.click();
          await cell.fill("7");
          await cell.fill(invalid);
          await cell.press(endKey);
          await expect(cell).toHaveText("65");
          if (endKey === "Enter") {
            await expect(cell).toBeFocused();
            await cell.fill("75");
            await cell.press("Escape");
            await expect(cell).toHaveText("65");
          }
          await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
          await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
          expect(scorePatches).toHaveLength(0);
          expect(homeworkPatches).toHaveLength(0);
        }
      }
    }
    await page.reload();
    await ensureScoreEditing(page);
    for (const title of ["주간 확인", "단원 복습"]) {
      await expect(page.getByRole("textbox", { name: `자동저장학생1 · ${title} 점수 입력`, exact: true })).toHaveText("65");
    }
  });
}

test("@score-input-cancel 주관식 입력도 Escape로 취소하면 저장되지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openScores(page, { includeHomework: true, initialSubjectiveScores: [12, 0] });
  await page.getByRole("button", { name: /표시 옵션/ }).click();
  await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
  await ensureScoreEditing(page);
  await page.getByRole("group", { name: "시험 점수 입력 방식" }).getByRole("button", { name: "주관식", exact: true }).click();
  await page.getByRole("button", { name: "주관식 입력", exact: true }).click();
  const cell = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 주관식 점수 입력", exact: true });
  await cell.fill("18");
  await cell.press("Escape");
  await expect(cell).toHaveText("12");
  await page.getByRole("button", { name: "성적 변경 실행 취소", exact: true }).click();
  await expect(page.getByText("이 화면에서 되돌릴 변경이 없습니다.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
  await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  expect(scorePatches).toHaveLength(0);
  await page.reload();
  await page.getByRole("button", { name: /표시 옵션/ }).click();
  await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
  await expect(page.locator('[data-score-cell="exam:9201:9101:subjective:"]')).toContainText("12");
});

for (const responseTiming of ["취소 전", "취소 후"] as const) {
test(`@score-input-cancel 이전 과제 저장 응답이 ${responseTiming} 도착해도 저장 버전과 실행 취소·다시 실행을 유지한다`, async ({ page }) => {
  await openScores(page, {
    includeHomework: true, homeworkMaxScore: 100,
    homeworkAssignedRows: [true, true], initialHomeworkScores: [65, 41],
  });
  await ensureScoreEditing(page);
  let releasePatch!: () => void;
  const patchGate = new Promise<void>(resolve => { releasePatch = resolve; });
  let patchHeld = false;
  await page.route("**/api/v1/homework/scores/quick/", async route => {
    if (route.request().method() === "PATCH" && route.request().postDataJSON()?.score === 68 && !patchHeld) {
      patchHeld = true;
      await patchGate;
    }
    await route.fallback();
  });
  const homework = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력", exact: true });
  try {
    await homework.fill("68");
    await homework.press("Enter");
    await expect.poll(() => patchHeld).toBe(true);
    await homework.fill("79");
    const saved = page.waitForResponse(response => response.request().method() === "PATCH"
      && response.url().endsWith("/api/v1/homework/scores/quick/"));
    if (responseTiming === "취소 후") {
      await homework.press("Escape");
      await expect(homework).toHaveText("68");
      releasePatch();
      expect((await saved).status()).toBe(200);
    } else {
      const scoresRead = page.waitForResponse(response => response.request().method() === "GET"
        && response.url().includes("/sessions/9002/scores/"));
      releasePatch();
      expect((await saved).status()).toBe(200);
      await (await scoresRead).finished();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(homework).toHaveText("79");
      await homework.press("Escape");
      await expect(homework).toHaveText("68");
    }
    await expect.poll(() => homeworkPatches.at(-1)?.score).toBe(68);
    await page.getByRole("button", { name: "성적 변경 실행 취소", exact: true }).click();
    await expect.poll(() => homeworkPatches.at(-1)?.score).toBe(65);
    await homework.fill("79");
    await homework.press("Escape");
    await expect(homework).toHaveText("65");
    await page.getByRole("button", { name: "성적 변경 다시 실행", exact: true }).click();
    await expect.poll(() => homeworkPatches.at(-1)?.score).toBe(68);
    expect(homeworkPatches.some(patch => patch.score === 79)).toBe(false);
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    await page.reload();
    await ensureScoreEditing(page);
    await expect(homework).toHaveText("68");
  } finally {
    releasePatch();
  }
});
}

for (const width of [1366, 390]) {
  test(`주관식 저장 중 서버 점수가 갱신되면 확인 후 초안을 복원한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.clock.install();
    await page.setViewportSize({ width, height: 900 });
    await openScores(page, { initialScores: [65, 70], initialSubjectiveScores: [5, 6] });
    await ensureScoreEditing(page);
    await page.getByRole("group", { name: "시험 점수 입력 방식" })
      .getByRole("button", { name: "주관식", exact: true }).click();
    await page.getByRole("button", { name: "주관식 입력", exact: true }).click();

    const cell = page.locator('[data-score-cell="exam:9201:9101:subjective:"]');
    const input = cell.getByRole("textbox");
    let requiresReview = true;
    let conflictCount = 0;
    const conflict = {
      status: 409,
      json: { code: "SCORE_EDIT_STALE" },
    };
    await page.route("**/api/v1/results/admin/sessions/9002/score-draft/", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const body = route.request().postDataJSON();
      if (body.acknowledge_stale) {
        expect(body.changes).toEqual([{ type: "examSubjective", examId: 9101, enrollmentId: 9201, score: 12 }]);
        requiresReview = false;
      } else if (width === 1366 && requiresReview && body.changes.length > 0) {
        conflictCount += 1;
        currentSubjectiveScores[0] = 9;
        return route.fulfill(conflict);
      }
      return route.fallback();
    });
    await page.route("**/api/v1/results/admin/exams/9101/enrollments/9201/subjective/", async (route) => {
      if (width === 390 && requiresReview && route.request().method() === "PATCH") {
        conflictCount += 1;
        currentSubjectiveScores[0] = 9;
        return route.fulfill(conflict);
      }
      return route.fallback();
    });

    await input.fill("12");
    await page.keyboard.press("Control+s");
    const review = scoreDraftStatus(page).getByRole("button", { name: "최신 성적 확인" });
    await expect(review).toBeVisible();
    await expect(scoreDraftStatus(page)).toContainText("입력값은 보존했습니다");
    await expect(input).toHaveText("12");
    await expect(page.getByText("Request failed with status code 409", { exact: true })).toHaveCount(0);
    await review.scrollIntoViewIfNeeded();
    const reviewBounds = await review.boundingBox();
    expect(reviewBounds).not.toBeNull();
    expect(reviewBounds!.x).toBeGreaterThanOrEqual(0);
    expect(reviewBounds!.x + reviewBounds!.width).toBeLessThanOrEqual(width);

    await page.clock.runFor(5_250);
    expect(conflictCount).toBe(1);
    expect(currentSubjectiveScores).toEqual([9, 6]);
    await page.screenshot({ path: testInfo.outputPath(`stale-subjective-${width}.png`) });

    await review.click();
    const dialog = page.getByRole("dialog", { name: /임시저장된 변경 1건/ });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("서버 성적이 변경되었습니다");
    await expect(cell).toContainText("9");
    expect(currentSubjectiveScores).toEqual([9, 6]);
    const restore = dialog.getByRole("button", { name: "복원 후 수정" });
    await expect(restore).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath(`stale-subjective-review-${width}.png`) });
    await restore.click();
    await expect.poll(() => currentSubjectiveScores).toEqual([12, 6]);
    await expect(scoreDraftStatus(page)).toContainText("저장됨");
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    const viewOptions = page.getByRole("button", { name: /표시 옵션/ });
    await expect(viewOptions).toBeVisible({ timeout: 45_000 });
    await viewOptions.click();
    await page.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
    await expect(cell).toContainText("12");
  });
}

for (const saveMode of ["자동 저장", "점수 입력 마침"] as const) {
test(`@score-input-cancel ${saveMode} 대기 중 새 입력은 PATCH·반복 요청·조기 잠금 없이 취소 후 정상 저장한다`, async ({ page }) => {
  await openScores(page, {
    includeHomework: true, homeworkMaxScore: 100,
    homeworkAssignedRows: [true, true], initialHomeworkScores: [65, 41],
  });
  await ensureScoreEditing(page);
  let releaseDraft!: () => void;
  const draftGate = new Promise<void>(resolve => { releaseDraft = resolve; });
  let pendingPuts = 0;
  await page.route("**/api/v1/results/admin/sessions/9002/score-draft/", async route => {
    if (route.request().method() === "PUT" && route.request().postDataJSON()?.changes?.length) {
      pendingPuts += 1;
      if (pendingPuts === 1) await draftGate;
    }
    await route.fallback();
  });
  const homework = page.getByRole("textbox", { name: "자동저장학생1 · 단원 복습 점수 입력", exact: true });
  try {
    await homework.fill("68");
    if (saveMode === "자동 저장") await homework.press("Enter");
    else await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect.poll(() => pendingPuts).toBe(1);
    await homework.fill("79");
    const savedDraft = page.waitForResponse(response => response.request().method() === "PUT"
      && response.url().endsWith("/sessions/9002/score-draft/"));
    releaseDraft();
    expect((await savedDraft).status()).toBe(200);
    // eslint-disable-next-line no-restricted-syntax -- keep input active past the 900ms autosave window to detect repeated PUT/early PATCH.
    await page.waitForTimeout(1_200);
    expect(pendingPuts).toBe(1);
    expect(homeworkPatches).toHaveLength(0);
    await expect(homework).toHaveText("79");
    await expect(page.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    if (saveMode === "점수 입력 마침") {
      await expect(page.getByText("현재 입력을 마친 뒤 다시 저장해 주세요.", { exact: true })).toBeVisible();
    }
    await homework.press("Escape");
    await expect(homework).toHaveText("68");
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    expect(homeworkPatches.map(patch => patch.score)).toEqual([68]);
    await page.reload();
    await ensureScoreEditing(page);
    await expect(homework).toHaveText("68");
  } finally {
    releaseDraft();
  }
});
}

test("@billboard-fraction 여러 쪽 순위표의 마지막 순위까지 화면 맞춤과 100%로 확인한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await openScores(page, {
    initialScores: Array.from({ length: 37 }, (_, index) => 61 - index),
    includeSecondExam: true, examMaxScore: 61.1, secondExamMaxScore: 52.2,
    examTotalMaxScore: 113.3, scoreOutputMode: "anonymous_billboard",
  });
  await revealScoreManagement(page);
  await page.getByRole("button", { name: "성적 도구", exact: true }).click();
  await page.getByRole("menuitem").filter({ hasText: "익명 순위표" }).click();
  const modal = page.getByRole("dialog", { name: "익명 순위표 미리보기", exact: true });
  const frame = page.frameLocator('iframe[title="익명 순위표 미리보기"]');
  await expect(modal.getByText("A4 세로 2쪽", { exact: true })).toBeVisible();
  await expect(frame.locator(".billboard-page")).toHaveCount(2);
  const lastPage = frame.locator(".billboard-page").last();
  await expect(lastPage.locator(".rank-cell").first()).toHaveText("37");
  await expect(lastPage.locator(".score-cell").first()).toHaveText("65");
  await lastPage.scrollIntoViewIfNeeded();
  await expect(lastPage.locator(".rank-cell").first()).toBeInViewport();
  expect(await frame.locator("html").evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  const scale = modal.getByRole("combobox", { name: "익명 순위표 미리보기 배율" });
  await scale.selectOption("actual");
  await expect.poll(() => modal.locator(".billboard-print-preview__viewport").evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await scale.selectOption("fit");
  await expect.poll(() => modal.locator(".billboard-print-preview__viewport").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await lastPage.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("billboard-last-page-390.png"), animations: "disabled" });
  await modal.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(modal).toBeHidden();
});

for (const width of [1366, 1100, 390]) {
  test(`@score-controls ${width}px 추가 버튼과 통과형 직접 입력을 화면 안에서 조작한다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await openScores(page, { includeHomework: true, homeworkMaxScore: 1,
      homeworkGradingMode: "COMPLETION", homeworkAssignedRows: [true, true], initialHomeworkScores: [null, 0] });
    await revealScoreManagement(page);
    const additions = page.getByRole("group", { name: "시험·과제 추가와 답안 등록", exact: true });
    await expect(additions).toBeVisible({ timeout: 45_000 });
    await expect(additions.getByRole("button", { name: "시험 추가", exact: true })).toBeVisible();
    await expect(additions.getByRole("button", { name: "과제 추가", exact: true })).toBeVisible();
    if (width === 390) {
      expect((await additions.getByRole("button", { name: "과제 추가", exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await additions.getByRole("button", { name: "과제 추가", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("과제");
    await dialog.getByRole("button", { name: "취소", exact: true }).click();
    const actions = page.getByRole("group", { name: "선택 학생 작업", exact: true });
    await expect(actions.getByRole("button", { name: "수업결과 알림톡 발송" })).toBeDisabled();
    await expect(actions.getByRole("button", { name: "성적 일괄 변경" })).toHaveCount(0);
    if (width === 390) await page.setViewportSize({ width, height: 568 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구", exact: true }).click();
    const tools = page.getByRole("menu", { name: "성적 도구", exact: true });
    await expect(tools.getByRole("menuitem", { name: /과제 추가|시험 추가/ })).toHaveCount(0);
    await expect(tools.getByRole("menuitem", { name: /성적표 출력/ })).toBeVisible();
    const menuBounds = await tools.boundingBox();
    expect(menuBounds).not.toBeNull();
    expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
    expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(width);
    if (width === 390) {
      const bottomNav = await page.getByRole("navigation", { name: "하단 메뉴", exact: true }).boundingBox();
      expect(menuBounds!.y).toBeGreaterThanOrEqual(64);
      expect(menuBounds!.y + menuBounds!.height).toBeLessThanOrEqual(bottomNav!.y - 8);
      const lastTool = tools.getByRole("menuitem").last();
      await lastTool.scrollIntoViewIfNeeded();
      expect(await lastTool.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
      })).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("score-tools-390.png"), animations: "disabled" });
    }
    await page.keyboard.press("Escape");
    await expect(tools).toBeHidden();
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구", exact: true })).toBeFocused();
    if (width === 390) {
      await page.setViewportSize({ width, height: 1000 });
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "성적 도구", exact: true }).click();
      await tools.getByRole("button", { name: "성적 도구 닫기", exact: true }).click();
      await expect(tools).toBeHidden();
    }
    await ensureScoreEditing(page);
    const control = page.getByRole("group", { name: "자동저장학생1 · 단원 복습 완료 상태", exact: true });
    await control.scrollIntoViewIfNeeded();
    if (width === 390) {
      for (const button of await control.getByRole("button").all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    }
    await control.getByRole("button", { name: "통과", exact: true }).click();
    await expect.poll(() => currentHomeworkScores[0]).toBe(1);
    await expect(control.getByRole("button", { name: "통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await control.getByRole("button", { name: "통과", exact: true }).press("ArrowRight");
    await expect(control.getByRole("button", { name: "미통과", exact: true })).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(() => currentHomeworkScores[0]).toBe(0);
    await page.keyboard.press("o");
    await expect(control.getByRole("button", { name: "통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await expect(control.locator("button:focus")).toHaveCount(1);
    await expect(control.getByRole("button", { name: "통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("group", { name: "자동저장학생2 · 단원 복습 완료 상태" }).getByRole("button", { name: "미통과", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Shift+Enter");
    const firstExam = page.getByRole("textbox", { name: "자동저장학생1 · 주간 확인 점수 입력" });
    await expect(firstExam).toBeFocused();
    await firstExam.fill("55");
    await firstExam.press("Enter");
    await expect(control.getByRole("button", { name: "통과", exact: true })).toBeFocused();
    await page.keyboard.press("0");
    await expect(control.getByRole("button", { name: "미통과", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => currentHomeworkScores[0]).toBe(0);
    await page.keyboard.press("Delete");
    await expect.poll(() => currentHomeworkScores[0]).toBeNull();
    await page.keyboard.press("1");
    await expect.poll(() => currentHomeworkScores[0]).toBe(1);
    await page.keyboard.press("Backspace");
    await expect.poll(() => currentHomeworkScores[0]).toBeNull();
    await page.keyboard.press("x");
    await expect.poll(() => currentHomeworkScores[0]).toBe(0);
    await page.keyboard.press("Tab");
    const nextExam = page.getByRole("textbox", { name: "자동저장학생2 · 주간 확인 점수 입력" });
    await expect(nextExam).toBeFocused();
    await nextExam.press("Shift+Tab");
    await expect(control.getByRole("button", { name: "미통과", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Tab");
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".ds-scores-table") == null)).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`score-controls-${width}.png`), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-score-cell="homework:9201:9151"]')).toContainText("미통과", { timeout: 45_000 });
  });
}
