import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import { verifyAcceptedHomeworkNotices } from "../helpers/homeworkAcceptedNoticesRealuse";
import { verifyHomeworkReviewQueue } from "../helpers/homeworkReviewQueueRealuse";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
/**
 * Student homework media submission -> assistant discovery/preview and UI grading
 * -> student/parent projection, reload and login.
 * The browser writes only to the guarded loopback development API.
 */
import { expect, test } from "../fixtures/strictTest";
import { readFileSync } from "node:fs";
import { inspectionFeedback, verifyHomeworkInspectionEntry } from "../helpers/homeworkInspectionRealuse";
import type { APIRequestContext, Locator, Page, Route } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { SendPreflightResponse } from "@/app_admin/domains/messages/api/messages.api";
import type { StudentGradeReportLayout } from "@/shared/api/contracts/studentGradeReportLayout";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import {
  api,
  assertNoHorizontalOverflow,
  assertQaStudentParentRuntime,
  cleanupQaFamily,
  createQaFamily,
  expectApi,
  installQaStudentParentBoundary,
  loginAdmin,
  loginApi,
  loginThroughUi,
  logoutStudentApp,
  QA_API,
  QA_BASE,
  QA_TENANT,
  seedBrowserAuth,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
  type QaTokens,
} from "../helpers/qaStudentParentScenario";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle, waitForCondition } from "../helpers/wait";
import { applyHomeworkPreviewCsp, homeworkHeic } from "../helpers/homeworkHeicFixture";
import { emitHomeworkFlowFailure, verifyHomeworkCriteria, type HomeworkFlowCheckpoint } from "../helpers/homeworkCriteriaRealuse";
import { verifyMixedHomeworkScoreEdit } from "../helpers/verifyMixedHomeworkScoreEdit";
import { type CorrectionScores, verifyScoreCorrectionWhileEditing } from "../helpers/verifyScoreCorrectionWhileEditing";
import { verifyAssessmentTitle } from "../helpers/assessmentTitleRealuse";
import { withOwnedScoreLeaseCleanup } from "../helpers/scoreLeaseCleanup";

// Uploads, both staff viewports and family relogin took 701s together on the isolated host.
test.setTimeout(14 * 60_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type HomeworkSummary = {
  homework_id: number;
  title: string;
  score: number | null;
  passed: boolean;
  achievement: string;
  teacher_accepted?: boolean;
  inspection_status?: "VIDEO_MAKEUP" | null;
  submission_state?: "needs_submission" | "awaiting_review" | "reviewed";
  lecture_active?: boolean;
  submission_media_locked?: boolean;
};

type CreatedState = {
  family: QaFamily | null;
  previewFamily?: QaFamily;
  previewEnrollmentId?: number;
  unenteredEnrollmentId?: number;
  adminAccess: string;
  lectureId?: number;
  sessionId?: number;
  homeworkId?: number;
  completionHomeworkId?: number;
  staffId?: number;
  noticeTeacherId?: number;
  previewAttendanceId?: number;
  enrollmentId?: number;
  duplicateLectureId?: number;
  duplicateSessionId?: number;
  duplicateEnrollmentId?: number;
  duplicateHomeworkId?: number;
  sessionEnrollmentIds: number[];
};

const created: CreatedState = {
  family: null,
  adminAccess: "",
  sessionEnrollmentIds: [],
};
const runStamp = Date.now();
const todayKst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const lectureTitle = `QA 과제 projection ${runStamp}`;
const sessionTitle = `QA 과제 1차시 ${runStamp}`;
const homeworkTitle = `QA 과제 제출 채점 ${runStamp}`;
const completionTitle = `QA 준비물 통과형 ${runStamp}`;
// Camera/share-sheet files may carry a valid MIME type without an extension.
const uploadName = `qa-homework-${runStamp}`;
const parentUploadName = `qa-parent-homework-${runStamp}.png`;
const pdfUploadName = `qa-homework-paper-${runStamp}.pdf`;
const videoUploadName = `qa-homework-video-${runStamp}.mp4`;
const parentHomeworkComment = "QA 과제 피드백: 풀이 과정을 꼼꼼히 기록했습니다.\n가정에서는 틀린 문제의 계산 순서를 소리 내어 설명하고, 스스로 채점한 뒤 다시 확인하는 연습을 도와주세요.";

async function expectRealHomeworkVideo(container: Locator): Promise<void> {
  const video = container.locator("video");
  await expect.poll(() => video.evaluateAll((elements) => elements.some((element) => {
    const media = element as HTMLVideoElement;
    return media.videoWidth > 0 && media.videoHeight > 0 && media.readyState >= 2;
  })), { timeout: 180_000, intervals: [500, 1_000, 3_000] }).toBe(true);
  await video.evaluate(async (element) => {
    const media = element as HTMLVideoElement;
    media.muted = true;
    await media.play();
  });
  await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
}

async function verifyHomeworkFeedback(
  parentPage: Page,
  request: APIRequestContext,
  admin: QaTokens,
  studentName: string,
  parentAccess: string,
  selectedStudentId: number,
): Promise<void> {
  const context = await parentPage.context().browser()!.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  const layoutPath = "/core/student-grade-report-layout/";
  let reportLayoutToRestore: StudentGradeReportLayout | null = null;
  const checkpoint: HomeworkFlowCheckpoint = { phase: "feedback-setup", viewport: null, threshold: null };
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: admin.access }, async () => {
    try {
      const staffPage = await context.newPage();
      const boundary = await installQaStudentParentBoundary(staffPage, request);
      const guards = attachStrictBrowserGuards(staffPage);
      await seedBrowserAuth(staffPage, admin);
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
      await acknowledgeInitialAccountPromptsIfVisible(staffPage);
      const configPath = `/results/admin/sessions/${created.sessionId}/total-config/`;
      await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
      const totals = staffPage.getByRole("dialog", { name: "합산 설정", exact: true });
      await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).uncheck();
      await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
      await expect(totals).toBeHidden();
      expect((await expectApi<{ homework_ids: number[] }>(request, "GET", configPath, admin.access)).homework_ids).toEqual([]);
      await staffPage.reload();
      await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
      await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).check();
      await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
      await expect(totals).toBeHidden();
      expect((await expectApi<{ homework_ids: number[] }>(request, "GET", configPath, admin.access)).homework_ids).toEqual([created.homeworkId]);

      const completion = await expectApi<{ id: number; grading_mode: string }>(request, "POST", "/homeworks/", admin.access, {
        session: created.sessionId, session_id: created.sessionId, title: completionTitle,
        grading_mode: "COMPLETION", max_score: 1,
      }, [201]);
      created.completionHomeworkId = completion.id;
      expect(completion.grading_mode).toBe("COMPLETION");
      const [previewStudent, unenteredStudent] = created.previewFamily!.students;
      const previewAttendanceId = created.previewAttendanceId!;
      for (const homeworkId of [created.homeworkId, completion.id]) {
        await expectApi(request, "PUT", `/homework/assignments/?homework_id=${homeworkId}`, admin.access,
          { enrollment_ids: [created.enrollmentId, created.previewEnrollmentId] }, [200]);
      }
      const originalOrder = [created.homeworkId!, completion.id];
      const scoresPath = `/results/admin/sessions/${created.sessionId}/scores/`;
      const verifyMixed = async (order: number[], selected: number[], completionScore: number) => {
        const rendered = order;
        await expect.poll(() => staffPage.locator('[data-testid^="score-column-order-homework-"]').evaluateAll(nodes => nodes.map(node => Number(node.getAttribute("data-column-id"))))).toEqual(rendered);
        const [config, scores] = await Promise.all([
          expectApi<{ homework_ids: number[]; homework_order: number[] }>(request, "GET", configPath, admin.access),
          expectApi<{
            meta: { homeworks: Array<{ homework_id: number; grading_mode: string }> };
            rows: Array<{
              enrollment_id: number;
              homeworks: Array<{ homework_id: number; block: { score: number | null } }>;
              homework_total: { score: number | null; max_score: number };
            }>;
          }>(request, "GET", scoresPath, admin.access),
        ]);
        expect(config.homework_ids).toEqual(selected);
        expect(config.homework_order).toEqual(order);
        expect(scores.meta.homeworks.map(item => item.homework_id)).toEqual(order);
        expect(scores.meta.homeworks.find(item => item.homework_id === completion.id)?.grading_mode).toBe("COMPLETION");
        const row = scores.rows.find(item => item.enrollment_id === created.enrollmentId)!;
        expect(row.homeworks.find(item => item.homework_id === completion.id)?.block.score).toBe(completionScore);
        if (selected.length) expect(row.homework_total).toMatchObject({ score: 92, max_score: 100 });
      };
      // The isolated YMath fixture hides homework statistics by default. Exercise
      // the configurable section explicitly, preserving every other preference.
      const originalLayout = await expectApi<StudentGradeReportLayout>(request, "GET", layoutPath, admin.access);
      expect(originalLayout.sections.some(section => section.id === "homework_summary")).toBe(true);
      if (!originalLayout.sections.find(section => section.id === "homework_summary")!.visible) {
        reportLayoutToRestore = originalLayout;
        const visibleLayout = { ...originalLayout, sections: originalLayout.sections.map(section =>
          section.id === "homework_summary" ? { ...section, visible: true } : section) };
        expect(await expectApi<StudentGradeReportLayout>(request, "PATCH", layoutPath, admin.access, visibleLayout)).toEqual(visibleLayout);
        expect(await expectApi<StudentGradeReportLayout>(request, "GET", layoutPath, admin.access)).toEqual(visibleLayout);
      }
      // The completion task is newly assigned and ungraded. Check the saved hold
      // across the staff table, parent grades and the real server message preview.
      checkpoint.phase = "feedback-score-edit";
      checkpoint.viewport = 1366;
      await staffPage.reload();
      const editScores = staffPage.getByRole("button", { name: "수정", exact: true });
      const finishScoreEditing = staffPage.getByRole("button", { name: "점수 입력 마침", exact: true });
      await editScores.click();
      await expect(finishScoreEditing).toBeEnabled();
      const completionCell = staffPage.locator(
        '[data-score-cell="homework:' + created.enrollmentId + ':' + completion.id + '"]',
      );
      await completionCell.click({ position: { x: 4, y: 4 } });
      await completionCell.getByRole("button", { name: "과제 판정 더보기", exact: true }).click();
      const savedHold = staffPage.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === "/api/v1/homework/scores/quick/"
        && response.request().postDataJSON()?.meta_status === "VIDEO_MAKEUP");
      await staffPage.getByRole("menuitem", { name: "영상 보강", exact: true }).click();
      const holdResponse = await savedHold;
      expect(holdResponse.request().postDataJSON()).toMatchObject({ score: null, max_score: null });
      expect(holdResponse.status()).toBe(200);
      expect(await holdResponse.json()).toMatchObject({ score: null, meta: { status: "VIDEO_MAKEUP" } });
      await finishScoreEditing.click();
      await expect(editScores).toBeVisible();
      await staffPage.reload();
      await expect(completionCell).toContainText("영상 보강");

      await waitForHomeworkSummary(
        request,
        parentAccess,
        (row) => row.score === null && row.inspection_status === "VIDEO_MAKEUP",
        selectedStudentId,
        completion.id,
      );
      await gotoAndSettle(parentPage, QA_BASE + "/student/grades");
      await showAllHomeworkGrades(parentPage);
      const pendingCard = parentPage.locator(".stu-panel[data-session-type]")
        .filter({ has: parentPage.getByText(completionTitle, { exact: true }) });
      await expect(pendingCard.getByText("검사 대기", { exact: true })).toBeVisible();

      await staffPage.getByRole("checkbox", { name: studentName + " 선택", exact: true }).check();
      await staffPage.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click();
      const holdMessage = staffPage.getByRole("dialog", { name: "알림톡 발송" });
      await expect(holdMessage).toBeVisible();
      await holdMessage.getByRole("checkbox", { name: "학부모", exact: true }).check();
      await holdMessage.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await holdMessage.getByRole("textbox", { name: "안내문", exact: true }).fill("과제 확인\n");
      await holdMessage.getByRole("button", { name: completionTitle + " 넣기", exact: true }).click();
      await expect(holdMessage.getByLabel("현재 학생의 실제 발송 문구")).toContainText(completionTitle + ": 검사 대기");
      await holdMessage.getByRole("button", { name: "취소", exact: true }).click();
      await staffPage.getByRole("alertdialog", { name: "작성한 문구를 닫을까요?", exact: true })
        .getByRole("button", { name: "수정 내용 버리고 닫기", exact: true }).click();
      await expect(holdMessage).toBeHidden();

      for (const width of [1366, 390]) {
        checkpoint.phase = "feedback-score-edit";
        checkpoint.viewport = width as 1366 | 390;
        await verifyMixedHomeworkScoreEdit(staffPage, width, () => expectApi<CorrectionScores>(request, "GET", scoresPath, admin.access), {
          sessionId: created.sessionId!, enrollmentId: created.enrollmentId!, comparisonEnrollmentId: created.previewEnrollmentId!,
          homeworkId: created.homeworkId!, completionId: completion.id,
          studentName, comparisonName: previewStudent.name, homeworkTitle, completionTitle,
        });
        await verifyMixed(originalOrder, [created.homeworkId!], width === 1366 ? 1 : 0);
        checkpoint.phase = "feedback-correction";
        await verifyScoreCorrectionWhileEditing(staffPage, parentPage, () => expectApi<CorrectionScores>(request, "GET", scoresPath, admin.access), {
          sessionId: created.sessionId!, enrollmentId: created.enrollmentId!,
          homeworkId: created.homeworkId!, homeworkTitle, studentName, maxScore: 100,
        });
        // Put both items after the total, reorder there, and prove completion never enters the sum.
        checkpoint.phase = "feedback-order";
        await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
        await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).uncheck();
        await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
        await expect(totals).toBeHidden();
        const moved = staffPage.waitForResponse(response => response.request().method() === "PUT"
          && new URL(response.url()).pathname === `/api/v1${configPath}`);
        if (width === 1366) {
          await staffPage.locator(".scores-col-drag-handle").filter({ has: staffPage.getByRole("button", { name: `${completionTitle} 작업 선택`, exact: true }) }).dragTo(staffPage.locator(".scores-col-drag-handle").filter({ has: staffPage.getByRole("button", { name: `${homeworkTitle} 작업 선택`, exact: true }) }));
        } else await staffPage.getByRole("button", { name: `${completionTitle} 이전 순서로 이동`, exact: true }).click();
        expect((await moved).status()).toBe(200);
        await staffPage.reload();
        await verifyMixed([completion.id, created.homeworkId!], [], width === 1366 ? 1 : 0);
        // Restore scoring while preserving the completion item's stored position.
        await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
        await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).check();
        await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
        await expect(totals).toBeHidden();
        await staffPage.reload();
        await verifyMixed([completion.id, created.homeworkId!], [created.homeworkId!], width === 1366 ? 1 : 0);
        await staffPage.locator(`[data-score-cell="homework:${created.enrollmentId}:${completion.id}"]`).scrollIntoViewIfNeeded();
        await staffPage.screenshot({ path: test.info().outputPath(`real-mixed-homework-${width}.png`), animations: "disabled" });
        checkpoint.phase = "feedback-report";
        await revealScoreManagement(staffPage);
        await staffPage.getByRole("button", { name: "개인 성적표", exact: true }).click();
        const report = staffPage.getByRole("dialog");
        await report.getByRole("combobox", { name: "성적표 학생 선택" }).selectOption(String(created.enrollmentId));
        const preview = staffPage.frameLocator(`iframe[title="${studentName} 개인 성적표 미리보기"]`);
        const completionResult = preview.locator(".assessment-row").filter({ has: preview.getByText(completionTitle, { exact: true }) });
        await expect(completionResult.locator(".assessment-score")).toHaveText(width === 1366 ? "통과 (O)" : "미통과 (X)");
        await expect(preview.locator(".session-fact").filter({ hasText: "과제 총점" })).toHaveText("과제 총점92 / 100");
        await expect(preview.locator(".session-fact").filter({ hasText: "과제 평균" })).toHaveText("과제 평균92%");
        await completionResult.scrollIntoViewIfNeeded();
        const printOptions = report.locator("summary").filter({ hasText: "인쇄 배치와 성적 확인 QR" });
        await printOptions.click();
        await report.getByRole("checkbox", { name: "성적 확인 QR" }).check();
        await expect(preview.locator(".grade-qr img")).toBeVisible();
        await printOptions.click();
        const reportDownload = report.getByRole("button", { name: "개인 성적표 PDF 다운로드", exact: true });
        await expect(reportDownload).toBeInViewport({ ratio: 1 });
        const reportScroll = report.getByRole("region", { name: "성적표 미리보기" });
        await expect.poll(() => reportScroll.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await staffPage.screenshot({ path: test.info().outputPath(`real-homework-report-${width}.png`), animations: "disabled" });
        if (width === 390) {
          await report.getByRole("button", { name: "요약 1쪽", exact: true }).click();
          await expect(preview.locator(".student-report-page")).toHaveCount(1);
          const [download] = await Promise.all([
            staffPage.waitForEvent("download", { timeout: 60_000 }),
            reportDownload.click(),
          ]);
          expect(download.suggestedFilename()).toMatch(/^개인성적표_.+\.pdf$/);
          const pdfPath = await download.path();
          expect(pdfPath).toBeTruthy();
          const pdf = await PDFDocument.load(readFileSync(pdfPath!));
          expect(pdf.getPageCount()).toBe(1);
          const paper = pdf.getPage(0);
          expect(Math.round(paper.getWidth())).toBe(595);
          expect(Math.round(paper.getHeight())).toBe(842);
        }
        await report.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(report).toBeHidden();
        await revealScoreManagement(staffPage);
        await staffPage.getByRole("button", { name: "성적 도구", exact: true }).click();
        await staffPage.getByRole("menuitem", { name: /성적표 출력/ }).click();
        const teacherReport = staffPage.getByRole("dialog", { name: "성적표 미리보기", exact: true });
        await expect(teacherReport).toBeVisible();
        const teacherPreview = staffPage.frameLocator('iframe[title="성적표 미리보기"]');
        const teacherRow = teacherPreview.locator("tbody tr:not(.summary-row)").filter({ hasText: studentName });
        await expect(teacherRow.locator(`[data-homework-id="${completion.id}"]`)).toHaveText(width === 1366 ? "통과 (O)" : "미통과 (X)");
        await expect(teacherRow.locator('[data-total-kind="homework"]')).toHaveText("92 / 100");
        await expect.poll(() => teacherReport.locator(".score-print-preview__viewport").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await staffPage.screenshot({ path: test.info().outputPath(`real-teacher-homework-report-${width}.png`), animations: "disabled" });
        await teacherReport.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(teacherReport).toBeHidden();
        checkpoint.phase = "feedback-results";
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/assignments?homeworkId=${completion.id}`);
        await expect(staffPage.getByRole("heading", { name: completionTitle, exact: true })).toBeVisible();
        await openAssessmentWorkAction(staffPage, "results", "results");
        const resultTable = staffPage.getByRole("table");
        const resultRow = resultTable.getByRole("row").filter({ hasText: studentName });
        const completionMark = width === 1366 ? "O" : "X";
        const completionCell = resultRow.getByRole("cell", { name: completionMark, exact: true });
        await expect(resultTable.getByRole("columnheader", { name: "O/X", exact: true })).toBeVisible();
        await expect(completionCell).toBeVisible();
        await expect(staffPage.getByText("점수 분포 (%)", { exact: true })).toHaveCount(0);
        await resultRow.getByRole("button", { name: `${studentName} 결과 상세`, exact: true }).click();
        const detail = staffPage.getByRole("dialog", { name: `${studentName} 과제 결과`, exact: true });
        await expect(detail.getByText(completionMark, { exact: true })).toBeVisible();
        await detail.scrollIntoViewIfNeeded();
        await assertNoHorizontalOverflow(staffPage);
        await staffPage.screenshot({ path: test.info().outputPath(`real-homework-result-${width}.png`), animations: "disabled" });
        await staffPage.reload();
        await openAssessmentWorkAction(staffPage, "results", "results");
        await expect(completionCell).toBeVisible();
        await expect(staffPage.getByRole("button", { name: "평가 척도 설정" })).toHaveCount(0);
        checkpoint.phase = "homework-grade-scale";
        const bandLabel = width === 1366 ? "A" : "★★★★★";
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/assignments?homeworkId=${created.homeworkId}`);
        await expect(staffPage.getByRole("heading", { name: homeworkTitle, exact: true })).toBeVisible();
        await openAssessmentWorkAction(staffPage, "results", "results");
        await staffPage.getByRole("button", { name: "평가 척도 설정" }).click();
        const scale = staffPage.getByRole("dialog", { name: "평가 척도 설정" });
        await scale.getByRole("button", { name: width === 1366 ? "등급 예시" : "별점 예시" }).click();
        await scale.getByRole("button", { name: "변경 미리보기" }).click();
        await expect(scale).toContainText(`→ ${bandLabel}`);
        await assertNoHorizontalOverflow(staffPage);
        await scale.getByRole("button", { name: "평가 척도 저장" }).click();
        await expect(scale).toBeHidden();
        await staffPage.reload();
        await openAssessmentWorkAction(staffPage, "results", "results");
        await expect(resultRow).toContainText(`92 / 100 · ${bandLabel}`);
        checkpoint.phase = "feedback-restore-order";
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
        // Restore exact order via the same excluded-area UI before existing comment checks.
        await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
        await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).uncheck();
        await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
        await expect(totals).toBeHidden();
        const restored = staffPage.waitForResponse(response => response.request().method() === "PUT"
          && new URL(response.url()).pathname === `/api/v1${configPath}`);
        if (width === 1366) {
          await staffPage.locator(".scores-col-drag-handle").filter({ has: staffPage.getByRole("button", { name: `${homeworkTitle} 작업 선택`, exact: true }) }).dragTo(staffPage.locator(".scores-col-drag-handle").filter({ has: staffPage.getByRole("button", { name: `${completionTitle} 작업 선택`, exact: true }) }));
        } else await staffPage.getByRole("button", { name: `${homeworkTitle} 이전 순서로 이동`, exact: true }).click();
        expect((await restored).status()).toBe(200);
        await staffPage.reload();
        await staffPage.getByRole("button", { name: "과제 총점 합산 설정", exact: true }).click();
        await totals.getByRole("checkbox", { name: `${homeworkTitle} 합산에 포함`, exact: true }).check();
        await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
        await expect(totals).toBeHidden();
        await verifyMixed(originalOrder, [created.homeworkId!], width === 1366 ? 1 : 0);

        checkpoint.phase = "feedback-criteria";
        await verifyHomeworkCriteria(staffPage, parentPage, request, admin.access, {
          lectureId: created.lectureId!, sessionId: created.sessionId!, enrollmentId: created.enrollmentId!,
          homeworkId: created.homeworkId!, homeworkTitle, completionHomeworkId: completion.id,
          completionTitle, completionScore: width === 1366 ? 1 : 0, studentName,
          studentId: created.family!.students[0].id,
          comparisonStudent: { id: previewStudent.id, name: previewStudent.name,
            enrollmentId: created.previewEnrollmentId, score: 60, completionScore: width === 1366 ? 0 : 1 },
        }, width);

        await verifyHomeworkInspectionEntry(staffPage, homeworkTitle, studentName, created.enrollmentId!, width, test.info());
        checkpoint.phase = "feedback-post-criteria";
        await staffPage.getByRole("button", { name: `${homeworkTitle} 작업 선택`, exact: true }).click();
        await staffPage.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
        const comment = staffPage.getByRole("dialog", { name: "학부모 코멘트", exact: true });
        const text = `${parentHomeworkComment}\n${width}px 확인`;
        await comment.getByLabel(studentName, { exact: true }).fill(text);
        await comment.getByRole("button", { name: "학부모에게 공개", exact: true }).click();
        await expect(comment.getByRole("status").filter({ hasText: "학부모에게 공개했습니다." })).toBeVisible();
        await staffPage.reload();
        await staffPage.getByRole("button", { name: `${homeworkTitle} 작업 선택`, exact: true }).click();
        await staffPage.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
        await expect(comment.getByLabel(studentName, { exact: true })).toHaveValue(text);
        await assertNoHorizontalOverflow(staffPage);
        await staffPage.reload();

        await parentPage.setViewportSize({ width, height: 900 });
        // This parent already acknowledged the login prompts. Wait for the saved report itself.
        await parentPage.reload({ waitUntil: "domcontentloaded" });
        await showAllHomeworkGrades(parentPage);
        await expect(parentPage.getByText(`환산 ${bandLabel}`, { exact: true })).toBeVisible();
        const practice = parentPage.getByRole("region", { name: "과제 검사 결과", exact: true });
        await expect(practice).toContainText(width === 1366 ? "0/15문제 풀이" : "12/15문제 풀이");
        await expect(practice).toContainText(inspectionFeedback);
        await expect(parentPage.locator('aside[aria-label="학부모 코멘트"]')).toHaveCount(1);
        await expect(parentPage.locator('aside[aria-label="학부모 코멘트"]')).toContainText(text);
        await parentPage.locator("summary").filter({ hasText: "차시별 총점" }).click();
        const total = parentPage.getByRole("region", { name: `${lectureTitle} ${sessionTitle} 총점`, exact: true });
        await expect(total).toContainText("과제 총점");
        await expect(total).toContainText("92 / 100");
        const completionCard = parentPage.locator('.stu-panel[data-session-type]').filter({ has: parentPage.getByText(completionTitle, { exact: true }) });
        const totalBounds = await total.boundingBox();
        const completionBounds = await completionCard.boundingBox();
        expect(totalBounds && completionBounds && totalBounds.y < completionBounds.y).toBe(true);
        await expect(completionCard).toContainText("통과형 과제");
        await expect(completionCard.locator("strong")).toHaveText(width === 1366 ? "통과" : "미통과");
        await expect(parentPage.getByText("2건 · 평균 득점률 92%", { exact: true })).toBeVisible();
        await parentPage.getByRole("tab", { name: "추이 분석", exact: true }).click();
        await expect(parentPage.getByRole("region", { name: "과제 현황", exact: true }).getByText("92%", { exact: true })).toBeVisible();
        await parentPage.getByRole("tab", { name: "요약", exact: true }).click();
        await assertNoHorizontalOverflow(parentPage);
      }
      // Preview against the deployed API, with a disposable video enrollee and
      // the real assignment mapping. Stop at confirmation.
      expect(previewAttendanceId).toBeGreaterThan(0);
      const previewAttendancePath = `/lectures/attendance/${previewAttendanceId}/`;
      const sendRoute = "**/api/v1/messaging/send/";
      let sendAttempts = 0;
      const rejectSend = async (route: Route) => {
        sendAttempts += 1;
        await route.abort("blockedbyclient");
      };
      await staffPage.route(sendRoute, rejectSend);
      try {
        await expectApi(request, "PATCH", previewAttendancePath, admin.access, { status: "ONLINE" });
        // The mixed-selection recovery must use the real roster and grade API.
        // Enroll the ungraded sibling here so the earlier two-student assertions stay exact.
        checkpoint.phase = "preview-compose";
        checkpoint.viewport = 390;
        const [unentered] = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/bulk_create/", admin.access, {
          lecture: created.lectureId, students: [unenteredStudent.id],
        });
        created.unenteredEnrollmentId = unentered.id;
        const unenteredSessions = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/session-enrollments/bulk_create/", admin.access, {
          session: created.sessionId, enrollments: [unentered.id],
        });
        created.sessionEnrollmentIds.push(...unenteredSessions.map(row => row.id));
        const [unenteredAttendance] = await expectApi<Array<{ id: number }>>(request, "POST", "/lectures/attendance/bulk_create/", admin.access, {
          session: created.sessionId, students: [unenteredStudent.id],
        }, [201]);
        await expectApi(request, "PATCH", `/lectures/attendance/${unenteredAttendance.id}/`, admin.access, { status: "PRESENT" });
        await expectApi(request, "PUT", `/homework/assignments/?homework_id=${created.homeworkId}`, admin.access, {
          enrollment_ids: [created.enrollmentId, created.previewEnrollmentId, unentered.id],
        });
        await expectApi(request, "PUT", `/homework/assignments/?homework_id=${completion.id}`, admin.access, {
          enrollment_ids: [created.enrollmentId, created.previewEnrollmentId],
        });
        await staffPage.setViewportSize({ width: 390, height: 900 });
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
        const readyStudent = created.family!.students[0];
        const selection = (name: string) => staffPage.getByRole("checkbox", { name: `${name} 선택`, exact: true });
        const openAlimtalk = staffPage.getByRole("button", { name: "수업결과 알림톡 발송", exact: true });
        const composer = staffPage.getByRole("dialog", { name: "알림톡 발송" });
        await test.step("저장 후 성적 재조회 중 선택을 바꾸면 이전 학생의 발송창이 열리지 않는다", async () => {
          const ready = selection(readyStudent.name);
          const unentered = selection(unenteredStudent.name);
          await ready.check();
          const scores = (url: URL) => url.pathname === `/api/v1${scoresPath}`;
          const resume = Promise.withResolvers<void>();
          let validated = false;
          let held: Route | undefined;
          // Only pause the refresh after the initial validation returned. Both reads
          // still go through the isolated release guard and the actual score API.
          const pauseRefresh = async (route: Route) => {
            if (validated && !held && route.request().method() === "GET") {
              held = route;
              await resume.promise;
            }
            await route.fallback();
          };
          await staffPage.route(scores, pauseRefresh);
          try {
            await Promise.all([
              staffPage.waitForResponse(response =>
                scores(new URL(response.url())) && response.request().method() === "GET",
              { timeout: 10_000 }).then(response => {
                expect(response.status()).toBe(200);
                validated = true;
              }),
              openAlimtalk.click(),
            ]);
            await expect.poll(() => Boolean(held)).toBe(true);
            await expect(openAlimtalk).toHaveAttribute("aria-busy", "true");
            await ready.uncheck();
            await unentered.check();
            await expect(openAlimtalk).toBeEnabled();
            const finished = staffPage.waitForEvent("requestfinished", {
              predicate: request => request === held?.request(), timeout: 10_000,
            });
            resume.resolve();
            const refreshed = await finished;
            expect((await refreshed.response())?.status()).toBe(200);
          } finally {
            resume.resolve();
            await staffPage.unroute(scores, pauseRefresh);
          }
          await expect(composer).toBeHidden();
          await openAlimtalk.click();
          const issue = staffPage.getByRole("alert").filter({ hasText: "점수가 입력되지 않은 시험·과제가 1건" });
          await expect(issue).toBeVisible();
          await expect(issue).toContainText(unenteredStudent.name);
          await expect(ready).not.toBeChecked();
          await expect(unentered).toBeChecked();
          await expect(composer).toBeHidden();
        });
        for (const student of [readyStudent, unenteredStudent, previewStudent]) await selection(student.name).check();
        await openAlimtalk.click();
        await expect(composer.getByText(/입력되지 않은 시험·과제가 1건/)).toContainText(unenteredStudent.name);
        await composer.getByRole("button", { name: "미입력 학생 선택 해제", exact: true }).click();
        await expect(composer).toBeHidden();
        await expect(selection(unenteredStudent.name)).not.toBeChecked();
        await expect(selection(readyStudent.name)).toBeChecked();
        await expect(selection(previewStudent.name)).toBeChecked();
        await openAlimtalk.click();
        await expect(composer.getByText("출석·지각 1명", { exact: true })).toBeVisible();
        await expect(composer.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" })).not.toBeChecked();
        await composer.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
        const marker = "QA 미입력 학생 제외 후 성적 확인";
        const [gradeResponse] = await Promise.all([
          staffPage.waitForResponse((response) => {
            if (response.request().method() !== "POST" || new URL(response.url()).pathname !== "/api/v1/messaging/send/preflight/") return false;
            const payload = response.request().postDataJSON();
            return payload.block_category === "grades" && payload.send_to === "parent" && payload.raw_body === marker;
          }),
          composer.getByRole("textbox", { name: "안내문", exact: true }).fill(marker),
        ]);
        expect(gradeResponse.status()).toBe(200);
        expect(gradeResponse.request().postDataJSON().student_ids).toEqual([readyStudent.id]);
        const gradePreflight = await gradeResponse.json() as SendPreflightResponse;
        expect(gradePreflight).toMatchObject({ can_send: true, blockers: [], preview_recipients: [
          { student_id: readyStudent.id, excluded: false, full_message_body: expect.stringContaining(marker) },
        ] });
        expect(gradePreflight.preview_recipients).toHaveLength(1);
        await composer.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
        const gradeConfirmation = staffPage.getByRole("dialog", { name: "보내기 전 마지막 확인" });
        await expect(gradeConfirmation.getByLabel("카카오톡 실제 발송 미리보기").locator(".kakao-alimtalk-preview__body"))
          .toHaveText(gradePreflight.preview_recipients[0].full_message_body);
        await gradeConfirmation.getByRole("button", { name: "돌아가기", exact: true }).click();
        await composer.getByRole("button", { name: "취소", exact: true }).click();
        await staffPage.getByRole("alertdialog", { name: "작성한 문구를 닫을까요?" })
          .getByRole("button", { name: "수정 내용 버리고 닫기", exact: true }).click();
        await expect(composer).toBeHidden();

        for (const width of [1366, 390] as const) {
          checkpoint.phase = "preview-compose";
          checkpoint.viewport = width;
          await staffPage.setViewportSize({ width, height: 900 });
          await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
          await staffPage.getByRole("checkbox", { name: previewStudent.name + " 선택", exact: true }).check();
          const [response] = await Promise.all([
            staffPage.waitForResponse((response) => {
              const request = response.request();
              if (request.method() !== "POST" || new URL(response.url()).pathname !== "/api/v1/messaging/send/preflight/") return false;
              const payload = request.postDataJSON();
              return payload.video_makeup_homework === true && payload.send_to === "parent";
            }),
            staffPage.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click(),
          ]);
          const notice = staffPage.getByRole("dialog", { name: "알림톡 발송" });
          await expect(notice.getByRole("checkbox", { name: "학생", exact: true })).toBeChecked();
          checkpoint.phase = "preview-preflight";
          expect(response.status()).toBe(200);
          expect(response.request().postDataJSON()).toMatchObject({
            session_id: created.sessionId,
            student_ids: [previewStudent.id],
            block_category: "assignment",
          });
          const preflight = await response.json() as SendPreflightResponse;
          expect(preflight).toMatchObject({
            ok: true,
            can_send: true,
            send_to: "parent",
            blockers: [],
            template: {
              source: "unified",
              template_type: "attendance",
              solapi_status: "APPROVED",
              solapi_template_id: "KA01TP260406121126868FGddLmrDFUC",
            },
            video_makeup_homework_preview: {
              fingerprint: expect.any(String),
              recipients: [{
                student_id: previewStudent.id,
                homework_titles: expect.arrayContaining([completionTitle, homeworkTitle]),
              }],
              excluded: [],
            },
            preview_recipients: [{ student_id: previewStudent.id, excluded: false }],
          });
          await expect(notice.getByText("과제 안내 1명", { exact: true })).toBeVisible();
          await expect(notice.getByText("학생 번호 없음 1건 제외", { exact: true })).toBeVisible();
          checkpoint.phase = "preview-final";
          await notice.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
          const finalNotice = staffPage.getByRole("dialog", { name: "보내기 전 마지막 확인" });
          const renderedNotice = finalNotice.getByLabel("카카오톡 실제 발송 미리보기");
          await expect(renderedNotice.getByText("출석 안내", { exact: true })).toBeVisible();
          await expect(renderedNotice).toContainText("이번 차시는 영상으로 보강합니다.");
          const assigned = finalNotice.getByRole("list", { name: "배정 과제" });
          await expect(assigned.getByText(completionTitle, { exact: true })).toBeInViewport();
          await expect(assigned.getByText(homeworkTitle, { exact: true })).toBeInViewport();
          await expect(renderedNotice.locator(".kakao-alimtalk-preview__body"))
            .toHaveText(preflight.preview_recipients[0].full_message_body);
          await expect(finalNotice.getByText("학부모 1명", { exact: true })).toBeInViewport();
          await expect(finalNotice.getByText("과제 안내 학생 번호 없음 1건 제외", { exact: true })).toBeVisible();
          await expect(finalNotice.getByRole("button", { name: "발송하기", exact: true })).toBeInViewport();
          await assertNoHorizontalOverflow(staffPage);
          const name = `real-video-homework-notice-${width}`;
          const path = test.info().outputPath(`${name}.png`);
          await staffPage.screenshot({ path, animations: "disabled" });
          await test.info().attach(name, { path, contentType: "image/png" });
          await finalNotice.getByRole("button", { name: "돌아가기", exact: true }).click();
          await notice.getByRole("button", { name: "취소", exact: true }).click();
          await expect(notice).toBeHidden();
        }
        expect(sendAttempts).toBe(0);
      } finally {
        try {
          await expectApi(request, "PATCH", previewAttendancePath, admin.access, { status: "LATE" });
        } finally {
          await staffPage.unroute(sendRoute, rejectSend);
        }
      }
      // Keep later existing single-score-card/average assertions unchanged.
      await expectApi(request, "DELETE", `/homeworks/${completion.id}/`, admin.access, undefined, [204]);
      expect((await api(request, "GET", `/homeworks/${completion.id}/`, admin.access)).status).toBe(404);
      boundary.assertClean(); guards.assertZeroDefects();
    } catch (error) {
      emitHomeworkFlowFailure(error, checkpoint);
      throw error;
    }
  }, async () => {
    try {
      if (reportLayoutToRestore) {
        await expectApi(request, "PATCH", layoutPath, admin.access, reportLayoutToRestore);
        expect(await expectApi<StudentGradeReportLayout>(request, "GET", layoutPath, admin.access)).toEqual(reportLayoutToRestore);
      }
    } finally {
      await parentPage.setViewportSize({ width: 390, height: 844 });
    }
  });
}

async function waitForHomeworkSummary(
  request: APIRequestContext,
  token: string,
  predicate: (row: HomeworkSummary) => boolean,
  selectedStudentId?: number,
  homeworkId = created.homeworkId,
): Promise<HomeworkSummary> {
  let latest: HomeworkSummary | undefined;
  await waitForCondition(async () => {
    const response = await request.get(`${QA_API}/api/v1/student/grades/`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Tenant-Code": QA_TENANT,
        ...(selectedStudentId ? { "X-Student-Id": String(selectedStudentId) } : {}),
      },
      timeout: 60_000,
    });
    if (response.status() !== 200) return false;
    const body = await response.json() as { homeworks?: HomeworkSummary[] };
    latest = (body.homeworks ?? []).find((row) => row.homework_id === homeworkId);
    return Boolean(latest && predicate(latest));
  }, { timeoutMs: 45_000, intervalMs: 750, description: "student/parent homework summary" });
  if (!latest) throw new Error("homework projection never became authoritative");
  return latest;
}

async function openHomeWithGradeRows(page: Page, selectedStudentId?: number) {
  const [response] = await Promise.all([
    page.waitForResponse(async (candidate) => {
      const url = new URL(candidate.url());
      if (candidate.request().method() !== "GET" || url.pathname !== "/api/v1/student/grades/"
        || url.searchParams.get("scope") !== "rows") return false;
      await candidate.finished();
      return true;
    }, { timeout: 45_000 }),
    page.goto(`${QA_BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 30_000 }),
  ]);
  expect(response.status()).toBe(200);
  if (selectedStudentId !== undefined) {
    expect(response.request().headers()["x-student-id"]).toBe(String(selectedStudentId));
  }
  const data = await response.json() as { exams: unknown[]; homeworks: HomeworkSummary[] };
  expect(Object.keys(data).sort()).toEqual(["exams", "homeworks"]);
  return data.homeworks;
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!created.adminAccess) return;
  const failures: string[] = [];
  const remove = async (method: string, path: string, accepted = [200, 202, 204, 404]) => {
    try {
      const result = await api(request, method, path, created.adminAccess);
      if (!accepted.includes(result.status)) failures.push(`${method} ${path} -> ${result.status}`);
    } catch (error) {
      failures.push(`${method} ${path} -> ${String(error)}`);
    }
  };
  if (created.completionHomeworkId) await remove("DELETE", `/homeworks/${created.completionHomeworkId}/`);
  if (created.homeworkId) await remove("DELETE", `/homeworks/${created.homeworkId}/`);
  if (created.duplicateHomeworkId) await remove("DELETE", `/homeworks/${created.duplicateHomeworkId}/`);
  for (const id of created.sessionEnrollmentIds) {
    await remove("DELETE", `/enrollments/session-enrollments/${id}/`);
  }
  if (created.enrollmentId) await remove("DELETE", `/enrollments/${created.enrollmentId}/`);
  if (created.previewEnrollmentId) await remove("DELETE", `/enrollments/${created.previewEnrollmentId}/`);
  if (created.unenteredEnrollmentId) await remove("DELETE", `/enrollments/${created.unenteredEnrollmentId}/`);
  if (created.duplicateEnrollmentId) await remove("DELETE", `/enrollments/${created.duplicateEnrollmentId}/`);
  if (created.sessionId) await remove("DELETE", `/lectures/sessions/${created.sessionId}/`);
  if (created.duplicateSessionId) await remove("DELETE", `/lectures/sessions/${created.duplicateSessionId}/`);
  if (created.lectureId) await remove("DELETE", `/lectures/lectures/${created.lectureId}/`);
  if (created.duplicateLectureId) await remove("DELETE", `/lectures/lectures/${created.duplicateLectureId}/`);
  if (created.noticeTeacherId) await remove("DELETE", `/staffs/${created.noticeTeacherId}/`);
  if (created.staffId) await remove("DELETE", `/staffs/${created.staffId}/`);
  // Staff deletion deactivates membership; the exact qa-* tenant teardown owns
  // the remaining synthetic User/token/audit cleanup and its zero-residue proof.
  for (const family of [created.family, created.previewFamily]) {
    try { await cleanupQaFamily(request, created.adminAccess, family ?? null); }
    catch (error) { failures.push(`family cleanup: ${String(error)}`); }
  }
  for (const [label, path] of [
    ...(created.completionHomeworkId ? [["completion homework", `/homeworks/${created.completionHomeworkId}/`] as const] : []),
    ...(created.homeworkId ? [[`homework ${created.homeworkId}`, `/homeworks/${created.homeworkId}/`] as const] : []),
    ...(created.sessionId ? [[`session ${created.sessionId}`, `/lectures/sessions/${created.sessionId}/`] as const] : []),
    ...(created.lectureId ? [[`lecture ${created.lectureId}`, `/lectures/lectures/${created.lectureId}/`] as const] : []),
    ...(created.duplicateHomeworkId ? [["duplicate homework", `/homeworks/${created.duplicateHomeworkId}/`] as const] : []),
    ...(created.duplicateSessionId ? [["duplicate session", `/lectures/sessions/${created.duplicateSessionId}/`] as const] : []),
    ...(created.duplicateLectureId ? [["duplicate lecture", `/lectures/lectures/${created.duplicateLectureId}/`] as const] : []),
    ...(created.noticeTeacherId ? [[`notice teacher ${created.noticeTeacherId}`, `/staffs/${created.noticeTeacherId}/`] as const] : []),
    ...(created.staffId ? [[`staff ${created.staffId}`, `/staffs/${created.staffId}/`] as const] : []),
  ]) {
    const residue = await api(request, "GET", path, created.adminAccess);
    if (residue.status !== 404) failures.push(`verify ${label} absent -> ${residue.status}`);
  }
  if (failures.length) throw new Error(`student/parent homework cleanup failed:\n${failures.join("\n")}`);
}

async function seedHomework(request: APIRequestContext, adminAccess: string, family: QaFamily): Promise<void> {
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminAccess, {
    title: lectureTitle,
    name: "QA과제",
    subject: "수학",
    description: "qa-* student submit and parent homework projection",
    start_date: todayKst,
    lecture_time: "금 19:00 ~ 21:00",
    color: "#7c3aed",
    chip_label: "과제",
    is_active: true,
  });
  created.lectureId = Number(lecture.id);
  const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminAccess, {
    lecture: created.lectureId,
    title: sessionTitle,
    date: todayKst,
    order: 1,
  });
  created.sessionId = Number(session.id);
  const enrollments = await expectApi<Array<{ id: number }>>(
    request,
    "POST",
    "/enrollments/bulk_create/",
    adminAccess,
    { lecture: created.lectureId, students: [family.students[0].id] },
  );
  created.enrollmentId = Number(enrollments[0].id);
  const sessionEnrollments = await expectApi<Array<{ id: number }>>(
    request,
    "POST",
    "/enrollments/session-enrollments/bulk_create/",
    adminAccess,
    { session: created.sessionId, enrollments: [created.enrollmentId] },
  );
  created.sessionEnrollmentIds = sessionEnrollments.map((row) => Number(row.id));
  const homework = await expectApi<{ id: number }>(request, "POST", "/homeworks/", adminAccess, {
    session_id: created.sessionId,
    session: created.sessionId,
    title: homeworkTitle,
  });
  created.homeworkId = Number(homework.id);
  await expectApi(
    request,
    "PUT",
    `/homework/assignments/?homework_id=${created.homeworkId}`,
    adminAccess,
    { enrollment_ids: [created.enrollmentId] },
    [200],
  );
}

async function seedSameTitleLecture(request: APIRequestContext): Promise<void> {
  const token = created.adminAccess;
  const previousDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(runStamp - 86_400_000);
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", token, {
    title: lectureTitle.replace("QA ", "QA  "), name: "QA동명강좌", subject: "수학", start_date: previousDay, is_active: true,
  });
  created.duplicateLectureId = lecture.id;
  const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", token, {
    lecture: lecture.id, title: `QA 동명 강좌 차시 ${runStamp}`, date: previousDay, order: 1,
  });
  created.duplicateSessionId = session.id;
  const enrollments = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/bulk_create/", token, {
    lecture: lecture.id, students: [created.family!.students[0].id],
  });
  created.duplicateEnrollmentId = enrollments[0].id;
  const sessionEnrollments = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/session-enrollments/bulk_create/", token, {
    session: session.id, enrollments: [created.duplicateEnrollmentId],
  });
  created.sessionEnrollmentIds.push(...sessionEnrollments.map((row) => row.id));
  const homework = await expectApi<{ id: number }>(request, "POST", "/homeworks/", token, {
    session: session.id, session_id: session.id, title: `QA 동명 강좌 과제 ${runStamp}`,
  });
  created.duplicateHomeworkId = homework.id;
  const attendance = await expectApi<Array<{ id: number }>>(request, "POST", "/lectures/attendance/bulk_create/", token, {
    session: session.id, students: [created.family!.students[0].id],
  }, [201]);
  expect(attendance).toHaveLength(1);
  await expectApi(request, "PATCH", `/lectures/attendance/${attendance[0].id}/`, token, { status: "ONLINE" });
  await expectApi(request, "PUT", `/homework/assignments/?homework_id=${homework.id}`, token, {
    enrollment_ids: [created.duplicateEnrollmentId],
  }, [200]);
}

async function assertSeparateHomeworkGroups(page: Page): Promise<void> {
  await expect(page.getByText(lectureTitle, { exact: true })).toHaveCount(2);
  await expect(page.getByText("1건 · 평균 득점률 92%", { exact: true })).toBeVisible();
  await expect(page.getByText(`QA 동명 강좌 과제 ${runStamp}`, { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page);
}

async function showAllHomeworkGrades(page: Page): Promise<void> {
  await page.getByRole("button", { name: "과제 현황" }).click({ timeout: 30_000 });
  await page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: /^전체 / }).click();
}

type HomeworkGradingPhase = "navigation" | "options" | "editing" | "save" | "reload";

async function emitHomeworkGradingState(page: Page, phase: HomeworkGradingPhase, failed: boolean, cellSelector: string, documentTimeOrigin: number | null) {
  const state = await page.evaluate(({ selector, initialDocument }) => {
    const visible = (element: Element | null) => Boolean(element?.getClientRects().length);
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
    const options = buttons.filter((button) => button.textContent?.trim().startsWith("표시 옵션"));
    const option = options[0] ?? null;
    const rect = option?.getBoundingClientRect();
    const hit = rect ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : null;
    const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(visible);
    const hasDialog = (label: string) => dialogs.some((dialog) => dialog.textContent?.includes(label));
    const cell = document.querySelector(selector);
    return {
      route: /\/sessions\/\d+\/scores\/?$/.test(location.pathname) ? "scores"
        : location.pathname.includes("/login") ? "login"
          : location.pathname.includes("/workspace/mobile") ? "mobile" : "other",
      viewport: window.innerWidth === 390 ? "390" : window.innerWidth === 1366 ? "1366" : "other",
      documentChanged: initialDocument !== null && performance.timeOrigin !== initialDocument,
      optionsCount: Math.min(options.length, 2), optionsVisible: visible(option),
      optionsEnabled: option !== null && !option.disabled,
      optionsExpanded: option?.getAttribute("aria-expanded") === "true",
      optionsInsideViewport: Boolean(rect && rect.x >= 0 && rect.y >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight),
      optionsCenterHitsControl: Boolean(option && hit && (hit === option || option.contains(hit))),
      dialogVisible: dialogs.length > 0,
      accountGuideVisible: hasDialog("계정 안내"), passwordRecommendationVisible: hasDialog("비밀번호 변경 권장"),
      scoreHelpVisible: hasDialog("성적표 보기 안내") || hasDialog("빠른 성적 입력 안내"),
      recoveryDialogVisible: dialogs.some((dialog) => /복구|이전 입력/.test(dialog.textContent ?? "")),
      editButtonVisible: buttons.some((button) => button.textContent?.trim() === "수정" && visible(button)),
      saveAndLockVisible: buttons.some((button) => button.textContent?.trim() === "점수 입력 마침" && visible(button)),
      targetCellVisible: visible(cell), targetInputVisible: visible(cell?.querySelector("input") ?? null),
    };
  }, { selector: cellSelector, initialDocument: documentTimeOrigin }).catch(() => ({ stateUnavailable: true }));
  // Fixed categories and UI booleans only: no DOM, labels, identities, URLs, or API bodies.
  console.info(JSON.stringify({ releaseHomeworkGradingState: { schema: "homework-grading-ui/v1", phase, failed, ...state } }));
}

async function gradeHomework(
  page: Page, request: APIRequestContext, username: string, password: string, staffAccess: string,
  studentName: string,
  verifyFileAcceptance: (staffPage: Page) => Promise<void>,
): Promise<void> {
  const context = await page.context().browser()!.newContext({ serviceWorkers: "block" });
  const staffPage = await context.newPage();
  const boundary = await installQaStudentParentBoundary(staffPage, request);
  const browser = attachStrictBrowserGuards(staffPage);
  const cellSelector = `[data-score-cell="homework:${created.enrollmentId}:${created.homeworkId}"]`;
  let gradingPhase: HomeworkGradingPhase = "navigation";
  let documentTimeOrigin: number | null = null;
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: staffAccess }, async () => {
    try {
      await gotoAndSettle(staffPage, `${QA_BASE}/login/${QA_TENANT}`);
      await staffPage.getByTestId("login-username").fill(username);
      await staffPage.getByTestId("login-password").fill(password);
      await staffPage.getByTestId("login-submit").click();
      await expect(staffPage).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
      await acknowledgeInitialAccountPromptsIfVisible(staffPage);
      const clockInChoice = staffPage.getByRole("dialog", {
        name: "오늘 어떤 방식으로 시작할까요?", exact: true,
      });
      await expect(clockInChoice).toBeVisible();
      await clockInChoice.getByRole("button", { name: /^출근하지 않고 로그인/ }).click();
      await expect(clockInChoice).toBeHidden();
      for (const [width, value, previousScore] of [[390, 0, null], [1366, 92, 0]] as const) {
        gradingPhase = "navigation";
        await staffPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
        documentTimeOrigin = await staffPage.evaluate(() => performance.timeOrigin);
        gradingPhase = "options";
        await emitHomeworkGradingState(staffPage, gradingPhase, false, cellSelector, documentTimeOrigin);
        const options = staffPage.getByRole("button", { name: /표시 옵션/ });
        if (await options.getAttribute("aria-expanded") === "false") await options.click();
        gradingPhase = "editing";
        const cell = staffPage.locator(cellSelector);
        const finishEditing = staffPage.getByRole("button", { name: "점수 입력 마침", exact: true });
        const drawer = staffPage.getByRole("complementary", { name: `${studentName} 학생 상세` });
        const homeworkCard = drawer.getByRole("button", { name: new RegExp(`^${homeworkTitle}`) });
        const scoreInput = cell.getByRole("textbox");
        let commitScore = () => scoreInput.press("Enter");
        if (width === 390) {
          // Finish the blank sheet's automatic bulk mode to exercise the single-student lease.
          await expect(cell.getByRole("textbox")).toBeVisible();
          await finishEditing.click();
          await expect(staffPage.getByRole("button", { name: "수정", exact: true })).toBeVisible();
          await staffPage.getByRole("region", { name: "차시 성적표" }).getByText(studentName, { exact: true }).click();
          await homeworkCard.click();
          await drawer.getByRole("button", { name: "점수 입력", exact: true }).click();
          const editor = drawer.getByRole("form", { name: `${homeworkTitle} 점수 입력` });
          await editor.getByRole("spinbutton", { name: "과제 점수" }).fill(String(value));
          commitScore = () => editor.getByRole("button", { name: "저장", exact: true }).click();
        } else {
          await expect(cell).toContainText(String(previousScore));
          await staffPage.getByRole("button", { name: "수정", exact: true }).click();
          await expect(scoreInput).toBeVisible();
          await scoreInput.fill("/");
          const marked = staffPage.waitForResponse((response) => (
            response.request().method() === "PATCH"
            && new URL(response.url()).pathname === "/api/v1/homework/scores/quick/"
          ));
          await options.click();
          const markedResponse = await marked;
          expect(markedResponse.status()).toBe(200);
          expect(await markedResponse.json()).toMatchObject({ score: null, meta: { status: "NOT_SUBMITTED" } });
          await expect(scoreInput).toHaveText("미제출");
          await scoreInput.fill(String(value));
        }
        gradingPhase = "save";
        const saved = staffPage.waitForResponse((response) => (
          response.request().method() === "PATCH"
          && new URL(response.url()).pathname === "/api/v1/homework/scores/quick/"
        ));
        await commitScore();
        const response = await saved;
        expect(response.status()).toBe(200);
        expect(await response.json()).toMatchObject({ score: value, passed: value === 92 });
        if (width !== 390) await finishEditing.click();
        await expect(staffPage.getByRole("button", { name: "수정", exact: true })).toBeVisible();
        if (width === 390) {
          await expect(homeworkCard).toContainText(String(value));
          await expect(cell).toContainText(String(value));
          await assertNoHorizontalOverflow(staffPage);
          await test.info().attach("assistant-homework-drawer-390", {
            body: await drawer.screenshot(), contentType: "image/png",
          });
        }
        gradingPhase = "reload";
        const [refreshed] = await Promise.all([
          staffPage.waitForResponse(r => r.request().method() === "GET" &&
            new URL(r.url()).pathname === `/api/v1/results/admin/sessions/${created.sessionId}/scores/`),
          staffPage.reload({ waitUntil: "domcontentloaded" }),
        ]);
        expect(refreshed.status()).toBe(200);
        const { rows } = await refreshed.json() as { rows: Array<{ enrollment_id: number }> };
        expect(rows.filter(row => row.enrollment_id === created.enrollmentId)).toMatchObject([{
          homework_progress_refresh: null,
          homeworks: expect.arrayContaining([
            expect.objectContaining({ homework_id: created.homeworkId, block: expect.objectContaining({ score: value }) }),
          ]),
        }]);
        await expect(cell).toContainText(String(value));
        await expect(staffPage.getByText(/점수 저장됨 · 진도 반영 중|진도 반영 확인 필요/)).toHaveCount(0);
        await assertNoHorizontalOverflow(staffPage);
        await test.info().attach(`assistant-homework-grading-${width}`, {
          body: await staffPage.screenshot({ fullPage: true }), contentType: "image/png",
        });
        if (width === 390) await verifyFileAcceptance(staffPage);
      }
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/mobile/homeworks/${created.homeworkId}`);
      await expect(staffPage.getByText("점수 입력 완료", { exact: true })).toBeVisible();
      await staffPage.getByRole("button", { name: "제출물 확인" }).click();
      const scoredSheet = staffPage.getByRole("dialog").filter({ hasText: "점수가 입력되어 성적 화면에서 결과를 관리합니다." });
      await expect(scoredSheet).toBeVisible();
      await expect(scoredSheet.getByRole("button", { name: "확인 완료 취소" })).toHaveCount(0);
      await scoredSheet.getByRole("button", { name: "닫기" }).click();
      boundary.assertClean();
      browser.assertZeroDefects();
    } catch (error) {
      await emitHomeworkGradingState(staffPage, gradingPhase, true, cellSelector, documentTimeOrigin);
      throw error;
    }
  });
}

function missingHomeworkPreview(request: APIRequestContext) {
  return expectApi<{ total_count: number; preview_token: string | null; recipients: Array<{ student_id: number }> }>(
    request, "POST", "/messaging/manual-notification/preview/", created.adminAccess!,
    { trigger: "assignment_not_submitted", send_to: "parent",
      context_source: { type: "assignment_not_submitted", homework_id: created.homeworkId } },
  );
}

async function prepareHomeworkNoticeRoster(request: APIRequestContext) {
  // A separate disposable parent avoids phone deduplication hiding a student's preview.
  created.previewFamily = await createQaFamily(request, created.adminAccess, "homework-preview", 2);
  const [previewStudent] = created.previewFamily.students;
  const previewEnrollments = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/bulk_create/", created.adminAccess, {
    lecture: created.lectureId, students: [previewStudent.id],
  });
  created.previewEnrollmentId = previewEnrollments[0].id;
  const previewSessionEnrollments = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/session-enrollments/bulk_create/", created.adminAccess, {
    session: created.sessionId, enrollments: [created.previewEnrollmentId],
  });
  created.sessionEnrollmentIds.push(...previewSessionEnrollments.map(row => row.id));
  // The preview must use two eligible parents; an unmarked student is
  // deliberately excluded by the class score message attendance rule.
  for (const [studentId, status] of [[created.family!.students[0].id, "PRESENT"], [previewStudent.id, "LATE"]] as const) {
    const attendance = await expectApi<Array<{ id: number }>>(request, "POST", "/lectures/attendance/bulk_create/",
      created.adminAccess, { session: created.sessionId, students: [studentId] }, [201]);
    expect(attendance).toHaveLength(1);
    await expectApi(request, "PATCH", `/lectures/attendance/${attendance[0].id}/`, created.adminAccess, { status });
    if (studentId === previewStudent.id) created.previewAttendanceId = attendance[0].id;
  }
  await expectApi(request, "PUT", `/homework/assignments/?homework_id=${created.homeworkId}`, created.adminAccess,
    { enrollment_ids: [created.enrollmentId, created.previewEnrollmentId] });
}

async function verifyStudentHomeworkFiles(
  staffPage: Page,
  parentPage: Page,
  request: APIRequestContext,
  studentId: number,
  studentAccess: string,
  parentAccess: string,
) {
  const region = staffPage.getByRole("region", { name: "온라인 과제 제출물", exact: true });
  const card = region.getByRole("article").filter({ hasText: uploadName });
  const fileTile = (filename: string) => region.getByRole("button", { name: "미리보기", exact: true }).filter({
    has: staffPage.getByText(filename, { exact: true }),
  });
  const pcPath = `${QA_BASE}/workspace/students/${studentId}`;
  const mobilePath = `${QA_BASE}/workspace/mobile/students/${studentId}`;
  const path = `/api/v1/submissions/submissions/homework/${created.homeworkId}/acceptance/`;
  const changeAcceptance = async (accepted: boolean) => {
    const expectedButton = accepted ? "통과" : "통과 인정 취소";
    const saved = staffPage.waitForResponse(response => response.request().method() === "PATCH"
      && new URL(response.url()).pathname === path);
    await card.getByRole("button", { name: expectedButton, exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toMatchObject({ enrollment_id: created.enrollmentId, accepted });
    expect(await response.json()).toMatchObject({ teacher_accepted: accepted });
  };

  for (const width of [1366, 390]) {
    const mobile = width === 390;
    await staffPage.setViewportSize({ width, height: 900 });
    await staffPage.goto(mobile ? mobilePath : pcPath, { waitUntil: "domcontentloaded" });
    const tab = staffPage.getByRole(mobile ? "button" : "tab", { name: "제출물", exact: true });
    await expect(tab).toBeVisible();
    await applyHomeworkPreviewCsp(staffPage);
    await tab.click();
    await expect(card.getByRole("heading", { name: homeworkTitle, exact: true })).toBeVisible();
    await expect(card.getByRole("group", { name: "제출 파일", exact: true })).toBeVisible();
    for (const fileName of [uploadName, parentUploadName]) {
      const tile = fileTile(fileName);
      await tile.scrollIntoViewIfNeeded();
      const thumbnail = tile.getByRole("img", { name: /^\d+번 제출 사진$/ });
      await expect(thumbnail).toBeVisible();
      await expect.poll(() => thumbnail.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    await expect(fileTile(videoUploadName)).toBeVisible();
    await fileTile(uploadName).click();
    const enlarged = staffPage.getByRole("dialog").filter({ has: staffPage.getByRole("img", { name: `${uploadName} 과제 제출 미리보기`, exact: true }) });
    const fullPhoto = enlarged.getByRole("img", { name: `${uploadName} 과제 제출 미리보기`, exact: true });
    await expect(fullPhoto).toBeVisible();
    await expect.poll(() => fullPhoto.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(640);
    await assertNoHorizontalOverflow(staffPage);
    await enlarged.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(enlarged).toBeHidden();
    await staffPage.screenshot({ path: test.info().outputPath(`student-homework-files-${width}.png`) });

    if (!mobile) {
      await changeAcceptance(true);
      await expect(card.getByRole("status").filter({ hasText: "통과 인정됨" })).toBeVisible();
      const passed = (row: HomeworkSummary) => row.score === 0 && row.teacher_accepted === true && row.passed === true && row.submission_media_locked === true;
      await waitForHomeworkSummary(request, studentAccess, passed);
      await waitForHomeworkSummary(request, parentAccess, passed, studentId);
      await parentPage.goto(`${QA_BASE}/student/grades?view=homework&homework_status=all`, { waitUntil: "domcontentloaded" });
      const grade = parentPage.locator(".stu-panel[data-session-type]").filter({ has: parentPage.getByText(homeworkTitle, { exact: true }) });
      await expect(grade).toContainText("과제 통과 인정");
      await expect(grade).toContainText("0/100");
    } else {
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(card.getByRole("status").filter({ hasText: "통과 인정됨" })).toBeVisible();
      await changeAcceptance(false);
      await expect(card.getByRole("button", { name: "통과", exact: true })).toBeVisible();
      const reverted = (row: HomeworkSummary) => row.score === 0 && row.teacher_accepted === false && row.passed === false && row.submission_media_locked === false;
      await waitForHomeworkSummary(request, studentAccess, reverted);
      await waitForHomeworkSummary(request, parentAccess, reverted, studentId);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(card.getByRole("button", { name: "통과", exact: true })).toBeVisible();

      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/mobile/homeworks/${created.homeworkId}`);
      const selectedStudent = created.family!.students[0];
      await staffPage.getByLabel(`${selectedStudent.name} 통과 대상 선택`, { exact: true }).check();
      await staffPage.getByRole("button", { name: "선택 1명 통과", exact: true }).click();
      const saving = staffPage.waitForResponse(res => res.request().method() === "PATCH" && new URL(res.url()).pathname === path);
      await staffPage.getByRole("alertdialog").getByRole("button", { name: "1명 통과 처리", exact: true }).click();
      const saved = await saving;
      expect(saved.status()).toBe(200);
      expect(saved.request().postDataJSON()).toMatchObject({ enrollment_id: created.enrollmentId, accepted: true });
      const bulkPassed = (row: HomeworkSummary) => row.score === 0 && row.teacher_accepted === true && row.passed;
      await waitForHomeworkSummary(request, studentAccess, bulkPassed);
      await waitForHomeworkSummary(request, parentAccess, bulkPassed, studentId);

      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(staffPage.getByText("통과 인정됨", { exact: true })).toBeVisible();
      await assertNoHorizontalOverflow(staffPage);
      await staffPage.getByRole("button", { name: "통과 인정 취소", exact: true }).click();
      await waitForHomeworkSummary(request, studentAccess, reverted);
      await waitForHomeworkSummary(request, parentAccess, reverted, studentId);
      await prepareHomeworkNoticeRoster(request);
      const teacherName = `qa-homework-teacher-${runStamp}`;
      const teacher = await expectApi<{ id: number }>(request, "POST", "/staffs/", created.adminAccess, {
        name: `QA 과제 강사 ${runStamp}`, role: "TEACHER", username: teacherName,
        password: selectedStudent.password, is_manager: false,
      }, [201]);
      created.noticeTeacherId = teacher.id;
      const teacherTokens = await loginApi(request, teacherName, selectedStudent.password);
      expect(await expectApi(request, "GET", "/core/me/", teacherTokens.access)).toMatchObject({ tenantRole: "teacher" });
      const studentTokens = await loginApi(request, selectedStudent.ps_number, selectedStudent.password);
      await verifyAcceptedHomeworkNotices(staffPage, request, {
        teacherTokens, studentTokens, student: selectedStudent, control: created.previewFamily!.students[0],
        homeworkId: created.homeworkId!, homeworkTitle, lectureId: created.lectureId!, sessionId: created.sessionId!,
      });
      await waitForHomeworkSummary(request, parentAccess, bulkPassed, studentId);
      await parentPage.reload({ waitUntil: "domcontentloaded" });
      const parentGrade = parentPage.locator(".stu-panel[data-session-type]").filter({ has: parentPage.getByText(homeworkTitle, { exact: true }) });
      await expect(parentGrade).toContainText("과제 통과 인정");
      await expect(parentGrade).toContainText("0/100");
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await staffPage.getByRole("button", { name: "통과 인정 취소", exact: true }).click();
      await waitForHomeworkSummary(request, studentAccess, reverted);

    }
  }
}

test.describe.serial("[real-use] 학생과 학부모의 과제 제출", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.beforeAll(() => {
    assertQaStudentParentRuntime();
  });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("390px 학생·학부모 파일 제출, 직접 확인·취소, 채점·reload/relogin·desktop을 완료한다", async ({ page, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    created.adminAccess = admin.access;
    created.family = await createQaFamily(request, admin.access, "homework", 1, { withStudentPhones: true });
    const student = created.family.students[0];
    await seedHomework(request, admin.access, created.family);
    await seedSameTitleLecture(request);
    await verifyAssessmentTitle(page, request, admin, {
      kind: "homework", id: created.homeworkId!, title: homeworkTitle,
      lectureId: created.lectureId!, sessionId: created.sessionId!,
    });

    const studentTokens = await loginApi(request, student.ps_number, student.password);
    await waitForHomeworkSummary(
      request,
      studentTokens.access,
      (row) => row.achievement === "NOT_SUBMITTED" && row.passed === false,
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await loginThroughUi(page, student.ps_number, student.password);
    await gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 });
    const todo = page.locator("[data-guide='dash-todo']");
    const otherTitle = `QA 동명 강좌 과제 ${runStamp}`;
    const pendingHomework = todo.getByRole("link", { name: /^과제 제출 필요 2건/ });
    await expect(pendingHomework).toBeVisible();
    const shortcuts = page.getByText("전체 바로가기", { exact: true });
    const submitShortcut = page.getByRole("link", { name: /^자료 제출·확인/ });
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const help = page.getByRole("button", { name: "학생 사용 가이드", exact: true });
      const profile = page.getByRole("button", { name: "프로필 메뉴", exact: true });
      await expect(profile).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`student-home-${width}.png`), animations: "disabled" });
      await page.getByRole("button", { name: "학습 도우미에게 물어보기" }).click();
      const helper = page.getByRole("dialog", { name: "학습 도우미" });
      await helper.getByRole("button", { name: "제출할 거 있어?" }).click();
      const task = helper.getByRole("link").filter({ hasText: homeworkTitle });
      await expect(task).toHaveAttribute("href",
        `/student/submit/assignment?sessionId=${created.sessionId}&homeworkId=${created.homeworkId}`);
      await expect(helper.getByRole("link").filter({ hasText: otherTitle })).toBeVisible();
      await expect(helper.getByRole("alert")).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`student-assistant-${width}.png`), animations: "disabled" });
      await helper.getByRole("button", { name: "닫기" }).click();
      await help.click();
      const guide = page.getByRole("dialog", { name: "학생 사용 가이드", exact: true });
      await guide.getByRole("button", { name: "풀이 사진 제출하기" }).click();
      const picture = guide.getByRole("img");
      await expect.poll(() => picture.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(guide.getByRole("heading", { name: "완료 확인" })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`student-help-${width}.png`) });
      await guide.getByRole("button", { name: "가이드 닫기" }).click();
      await expect(help).toBeFocused();
      await shortcuts.click();
      await submitShortcut.scrollIntoViewIfNeeded();
      await expect(submitShortcut).toBeInViewport();
      const label = submitShortcut.getByText("자료 제출·확인", { exact: true });
      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (width === 390) {
        const photoShortcut = page.getByRole("link", { name: /^과제 사진 제출/ });
        const [photo, submit] = await Promise.all([photoShortcut.boundingBox(), submitShortcut.boundingBox()]);
        expect(photo).not.toBeNull();
        expect(submit).not.toBeNull();
        expect(photo!.width).toBeCloseTo(submit!.width, 0);
        expect(photo!.y + photo!.height).toBeLessThanOrEqual(submit!.y);
        const detail = photoShortcut.getByText("사진 찍기·앨범에서 선택", { exact: true });
        expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      await assertNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`student-submission-shortcut-${width}.png`) });
      await shortcuts.click();
    }
    await shortcuts.click();
    await expect(pendingHomework).toContainText(homeworkTitle);
    await expect(pendingHomework).toContainText(otherTitle);
    const scopedSubmission = `${QA_BASE}/student/submit/assignment?sessionId=${created.sessionId}&homeworkId=${created.homeworkId}`;
    const otherDraftName = `qa-unsubmitted-other-session-${runStamp}.png`;
    const uploadPath = (homeworkId: number) => `/api/v1/submissions/submissions/homework/${homeworkId}/media/`;
    const targetList = page.locator("[data-guide='submit-target']");
    const initialTarget = targetList.getByRole("button").filter({ has: page.getByText(homeworkTitle, { exact: true }) });
    const otherTarget = targetList.getByRole("button").filter({ has: page.getByText(otherTitle, { exact: true }) });
    const submissionSummary = targetList.getByRole("button", { pressed: true });
    const allTargets = page.getByRole("link", { name: "전체 목록 보기" });
    const uploadRequests: string[] = [];
    const observeUpload = (entry: import("@playwright/test").Request) => {
      const pathname = new URL(entry.url()).pathname;
      if (entry.method() === "POST" && pathname.startsWith("/api/v1/submissions/submissions/homework/") && pathname.endsWith("/media/")) {
        uploadRequests.push(pathname);
      }
    };
    page.on("request", observeUpload);
    await expect(page.getByRole("link", { name: /^과제 사진 제출/ })).toHaveAttribute("href", "/student/submit/assignment");
    await pendingHomework.click();
    const assignmentLink = page.locator(`a[href="${new URL(scopedSubmission).pathname}${new URL(scopedSubmission).search}"]`);
    await expect(assignmentLink).toBeVisible();
    await assignmentLink.click();
    await expect(page).toHaveURL(scopedSubmission);
    await expect(page.getByRole("heading", { name: "과제 제출" })).toBeVisible();
    await expect(submissionSummary).toContainText(homeworkTitle);
    const submitDocument = await page.evaluate(() => performance.timeOrigin);
    await allTargets.click();
    await expect(otherTarget).toHaveCount(1);
    await otherTarget.click();
    await expect(submissionSummary).toContainText(otherTitle);
    const picker = page.locator("input[type='file']").first();
    await expect(picker).toBeEnabled();
    await picker.setInputFiles({
      name: otherDraftName,
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(page.getByText(otherDraftName, { exact: true })).toBeVisible();
    await expect(page.getByText(/아직 제출 전이에요.*이 기기에서.*24시간 보관/)).toBeVisible();
    await page.getByRole("button", { name: "학생 사용 가이드", exact: true }).click();
    await page.getByRole("dialog", { name: "학생 사용 가이드" }).getByRole("button", { name: "풀이 사진 제출하기" }).click();
    await page.getByRole("button", { name: "가이드 닫기" }).click();
    await expect(page.getByText(otherDraftName, { exact: true })).toBeVisible();
    expect(uploadRequests).toEqual([]);
    await page.goBack();
    await expect(page).toHaveURL(scopedSubmission);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(submitDocument);
    await expect(otherTarget).toHaveCount(0);
    await expect(page.getByText(otherDraftName, { exact: true })).toHaveCount(0);
    await expect(submissionSummary).toContainText(homeworkTitle);
    expect(uploadRequests).toEqual([]);

    await page.setViewportSize({ width: 1366, height: 900 });
    await allTargets.click();
    await otherTarget.click();
    await expect(submissionSummary).toContainText(otherTitle);
    await expect(page.getByText(otherDraftName, { exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(scopedSubmission);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(submitDocument);
    await expect(otherTarget).toHaveCount(0);
    await expect(page.getByText(otherDraftName, { exact: true })).toHaveCount(0);
    await expect(submissionSummary).toContainText(homeworkTitle);
    expect(uploadRequests).toEqual([]);
    await assertNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await applyHomeworkPreviewCsp(page);
    const [camera] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "사진 찍기", exact: true }).click(),
    ]);
    expect(camera.isMultiple()).toBe(false);
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    await camera.setFiles({
      name: uploadName,
      mimeType: "image/heic",
      buffer: homeworkHeic,
    });
    await expect(page.getByText(uploadName, { exact: true })).toBeVisible();
    await expect.poll(() => page.getByRole("img", { name: "선택한 과제 사진 미리보기" })
      .evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(384);
    const staffUsername = `qa-homework-assistant-${runStamp}`;
    const staff = await expectApi<{ id: number }>(request, "POST", "/staffs/", admin.access, {
      name: `QA 숙제 조교 ${runStamp}`,
      role: "ASSISTANT",
      username: staffUsername,
      password: student.password,
      is_manager: false,
    }, [201]);
    created.staffId = Number(staff.id);
    const staffTokens = await loginApi(request, staffUsername, student.password);
    const staffIdentity = await expectApi<{ tenantRole: string; first_login_guide_required: boolean }>(request, "GET", "/core/me/", staffTokens.access);
    expect(staffIdentity.tenantRole).toBe("staff");
    expect(staffIdentity.first_login_guide_required).toBe(true);
    const staffContext = await page.context().browser()!.newContext({
      viewport: { width: 390, height: 844 }, serviceWorkers: "block",
    });
    await withOwnedScoreLeaseCleanup(staffContext, request, { sessionId: created.sessionId!, actorAccess: staffTokens.access }, async () => {
      const staffPage = await staffContext.newPage();
      const staffBoundary = await installQaStudentParentBoundary(staffPage, request);
      const staffBrowser = attachStrictBrowserGuards(staffPage);
      const pendingForHomework = async () => {
        const result = await expectApi<{ homework_review_by_homework: Record<string, number> }>(
          request, "GET", "/results/admin/teacher-dashboard-counts/", staffTokens.access,
        );
        expect(result.homework_review_by_homework).toBeDefined();
        return result.homework_review_by_homework[String(created.homeworkId)] ?? 0;
      };
      const expectHomeworkClearedFromPending = async (homeworkChoice: Locator) => {
        await expect(staffPage).toHaveURL(/[?&]homework=pending(?:&|$)/);
        const empty = staffPage.getByText("확인 대기 과제가 없습니다", { exact: true });
        const list = staffPage.getByRole("list", { name: "확인 대기 학생 제출물", exact: true });
        await expect(empty.or(list)).toBeVisible();
        await expect(homeworkChoice).toHaveCount(0);
      };
      await seedBrowserAuth(staffPage, staffTokens);
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/mobile/homeworks/${created.homeworkId}`, { timeout: 30_000 });
      await expect(staffPage.getByRole("heading", { name: homeworkTitle, exact: true })).toBeVisible();
      // Newly created assistants must complete the real first-login UI before
      // interacting with the detail rendered underneath its modal.
      await acknowledgeInitialAccountPromptsIfVisible(staffPage);
      const acknowledgedIdentity = await expectApi<{ first_login_guide_required: boolean }>(request, "GET", "/core/me/", staffTokens.access);
      expect(acknowledgedIdentity.first_login_guide_required).toBe(false);

      await test.step("조교 연락처 조회와 수동 알림톡 권한", async () => {
        const manualSendRequests: string[] = [];
        const observeManualSend = (entry: import("@playwright/test").Request) => {
          const path = new URL(entry.url()).pathname;
          if (entry.method() === "POST" && /^\/api\/v1\/messaging\/send\//.test(path)) {
            manualSendRequests.push(path);
          }
        };
        staffPage.on("request", observeManualSend);
        try {
          const main = staffPage.getByRole("main");
          for (const width of [1366, 390]) {
            await staffPage.setViewportSize({ width, height: 844 });
            await gotoAndSettle(staffPage, `${QA_BASE}/workspace/mobile/students`);
            const rosterResponse = staffPage.waitForResponse((response) => {
              const url = new URL(response.url());
              return response.request().method() === "GET" && url.pathname === "/api/v1/students/"
                && url.searchParams.get("search") === student.name;
            });
            await main.getByPlaceholder("이름, 아이디, 전화번호, 학교").fill(student.name);
            expect((await rosterResponse).status()).toBe(200);
            const row = main.getByRole("button").filter({ has: staffPage.getByText(student.name, { exact: true }) });
            const formattedPhone = student.parent_phone.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
            const contact = row.getByRole("link", { name: `부 ${formattedPhone}`, exact: true });
            await expect(contact).toBeVisible();
            await expect(contact).toHaveAttribute("href", `tel:${student.parent_phone}`);
            await main.getByRole("button", { name: "선택", exact: true }).click();
            await row.click();
            await expect(main.getByText("1명 선택됨", { exact: true })).toBeVisible();
            await expect(main.getByRole("button", { name: "태그", exact: true })).toBeVisible();
            await assertNoHorizontalOverflow(staffPage);
            await main.getByRole("button", { name: "알림톡", exact: true }).click();
            const compose = staffPage.getByRole("dialog", { name: "1명에게 알림톡" });
            const body = "이번 주 과제를 확인해 주세요.";
            await compose.getByLabel("선생님 안내문 (자유롭게 수정)").fill(body);
            for (const [recipient, target] of [["학부모", "parent"], ["학생", "student"]]) {
              await compose.getByRole("button", { name: recipient, exact: true }).click();
              const preflight = staffPage.waitForResponse(res => res.request().method() === "POST"
                && new URL(res.url()).pathname === "/api/v1/messaging/send/preflight/");
              await compose.getByRole("button", { name: "수신자별 발송 문구 확인" }).click();
              const checked = await preflight;
              expect(checked.status()).toBe(200);
              expect(checked.request().postDataJSON()).toMatchObject({ student_ids: [student.id], send_to: target, message_mode: "alimtalk" });
              const expectedPhone = target === "parent" ? student.parent_phone : student.phone;
              expect(expectedPhone).toMatch(/^010\d{8}$/);
              expect(student.phone).not.toBe(student.parent_phone);
              expect((await checked.json()).preview_recipients).toMatchObject([
                { student_id: student.id, phone: expectedPhone, excluded: false },
              ]);
              const review = staffPage.getByRole("dialog", { name: "보내기 전 마지막 확인" });
              await expect(review.getByLabel("카카오톡 실제 발송 미리보기")).toContainText(body);
              await expect(review.getByRole("button", { name: recipient + " 1건 발송하기", exact: true })).toBeEnabled();
              await assertNoHorizontalOverflow(staffPage);
              await review.getByRole("button", { name: "문구 수정", exact: true }).click();
            }
            await compose.getByRole("button", { name: "닫기", exact: true }).click();
          }
          expect(manualSendRequests).toEqual(Array(4).fill("/api/v1/messaging/send/preflight/"));
        } finally {
          staffPage.off("request", observeManualSend);
        }
      });
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/mobile/notifications`);
      await staffPage.getByRole("button", { name: "과제 제출 확인", exact: true }).click();
      const mobileHomeworkChoice = staffPage.getByRole("link").filter({ hasText: homeworkTitle });
      await expect(mobileHomeworkChoice).toContainText(lectureTitle);
      await assertNoHorizontalOverflow(staffPage);
      await expect.poll(pendingForHomework).toBe(0);
      await mobileHomeworkChoice.click();
      await expect(staffPage.getByRole("heading", { name: homeworkTitle, exact: true })).toBeVisible();
      await staffPage.getByRole("button", { name: "과제 검사", exact: true }).click();
      const mobileInspection = staffPage.getByRole("dialog", { name: "과제 검사", exact: true });
      await mobileInspection.getByLabel("학생 선택").selectOption(String(created.enrollmentId));
      await mobileInspection.getByLabel("학생·학부모용 코멘트").fill("예제 풀이를 가져왔어요.");
      await mobileInspection.getByRole("button", { name: /^저장(하고 다음 학생)?$/ }).click();
      await expect(mobileInspection.getByRole("status").filter({ hasText: "검사 결과를 저장했습니다." })).toBeVisible();
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await staffPage.getByRole("button", { name: "과제 검사", exact: true }).click();
      await mobileInspection.getByLabel("학생 선택").selectOption(String(created.enrollmentId));
      await expect(mobileInspection.getByLabel("학생·학부모용 코멘트")).toHaveValue("예제 풀이를 가져왔어요.");
      await assertNoHorizontalOverflow(staffPage);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      const fileRow = staffPage.locator('[class*="fileRow"]').filter({ hasText: uploadName });
      const submissionRow = staffPage.locator('[class*="row"]').filter({
        has: staffPage.getByText(student.name, { exact: true }),
      });
      await expect(fileRow).toHaveCount(0);
      const originalUpload = page.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === uploadPath(created.homeworkId!),
      );
      const initiallyMissing = await missingHomeworkPreview(request);
      expect(initiallyMissing.recipients.map(row => row.student_id)).toEqual([student.id]);
      expect(initiallyMissing.preview_token).toBeTruthy();
      await page.getByRole("button", { name: "파일 1개 제출하기" }).click();
      expect((await originalUpload).status()).toBe(201);
      await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible({ timeout: 45_000 });
      const [submittedMedia, otherMedia] = await Promise.all([
        expectApi<{ files: Array<{ original_filename: string; status: string }> }>(
          request, "GET", `/submissions/submissions/homework/${created.homeworkId}/media/?enrollment_id=${created.enrollmentId}`,
          studentTokens.access,
        ),
        expectApi<{ files: unknown[] }>(
          request, "GET", `/submissions/submissions/homework/${created.duplicateHomeworkId}/media/?enrollment_id=${created.duplicateEnrollmentId}`,
          studentTokens.access,
        ),
      ]);
      expect(submittedMedia.files).toEqual([expect.objectContaining({ original_filename: uploadName, status: "uploaded" })]);
      expect(otherMedia.files).toEqual([]);
      await allTargets.click();
      await otherTarget.click();
      await expect(page.getByText(otherDraftName, { exact: true })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(scopedSubmission);
      await expect(submissionSummary).toContainText(homeworkTitle);
      expect(uploadRequests).toEqual([uploadPath(created.homeworkId!)]);
      page.off("request", observeUpload);
      await expect(initialTarget).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await page.reload({ waitUntil: "domcontentloaded" });
      await initialTarget.click();
      await applyHomeworkPreviewCsp(page);
      await page.getByRole("region", { name: "이미 제출한 파일" }).getByRole("button", { name: "미리보기", exact: true }).click();
      await expect.poll(() => page.getByRole("img", { name: `${uploadName} 제출 파일` })
        .evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(640);
      await waitForHomeworkSummary(
        request,
        studentTokens.access,
        (row) => row.submission_state === "awaiting_review" && row.score === null,
      );
      await page.getByRole("link", { name: "과제 확인 결과", exact: true }).click();
      const allHomework = page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: /^전체/ });
      await expect(allHomework).toHaveAttribute("aria-pressed", "true");
      expect((await missingHomeworkPreview(request)).recipients).toEqual([]);
      // The isolated qa-* runner uses the mock provider. An obsolete reviewed set must create no batch.
      const changed = await expectApi<{ code: string }>(request, "POST", "/messaging/manual-notification/confirm/",
        admin.access, { preview_token: initiallyMissing.preview_token }, [409]);
      expect(changed.code).toBe("preview_changed");
      const submittedCard = page.locator(".stu-panel[data-session-type]").filter({ has: page.getByText(homeworkTitle, { exact: true }) });
      await expect(submittedCard).toContainText("온라인 제출물 확인 대기");
      const studentHomeRows = await openHomeWithGradeRows(page);
      expect(studentHomeRows).toContainEqual(expect.objectContaining({
        homework_id: created.homeworkId,
        submission_state: "awaiting_review",
        score: null,
      }));
      const remainingHomework = todo.getByRole("link", { name: "사진 제출하기" }).locator("..");
      await expect(page.getByRole("region", { name: "제출 확인" }).getByRole("link", { name: "낸 파일 보기" })).toHaveAttribute("href", new URL(scopedSubmission).pathname + new URL(scopedSubmission).search);
      await expect(remainingHomework).toBeVisible();
      await expect(remainingHomework).toContainText(otherTitle);
      await expect(remainingHomework).not.toContainText(homeworkTitle);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(remainingHomework).toBeVisible();
      await expect(remainingHomework).toContainText(otherTitle);
      await expect(remainingHomework).not.toContainText(homeworkTitle);
      await page.getByRole("button", { name: "학습 도우미에게 물어보기" }).click();
      const helper = page.getByRole("dialog", { name: "학습 도우미" });
      await helper.getByRole("button", { name: "제출할 거 있어?" }).click();
      await expect(helper.getByRole("link").filter({ hasText: otherTitle })).toBeVisible();
      await expect(helper).not.toContainText(homeworkTitle);
      await helper.getByRole("button", { name: "닫기" }).click();
      await assertNoHorizontalOverflow(page);
      // Keep the assistant detail open: discovery must not depend on navigation
      // or manual reload after the student's successful submission.
      await staffPage.bringToFront();
      await expect(fileRow).toBeVisible({ timeout: 30_000 });
      const pendingBadge = staffPage.getByRole("link", { name: /^확인 대기 과제 제출 [0-9]+건 열기$/ });
      await expect(pendingBadge).toBeVisible({ timeout: 40_000 });
      const startingCount = Number((await pendingBadge.getAttribute("aria-label"))?.match(/(\d+)건/)?.[1]);
      expect(startingCount).toBeGreaterThan(0);
      await pendingBadge.click();
      await expect(mobileHomeworkChoice).toContainText(student.name);
      await expect(mobileHomeworkChoice).toContainText(lectureTitle);
      await expect(staffPage.getByRole("listitem").filter({ has: mobileHomeworkChoice })
        .getByRole("button", { name: `${student.name} 제출 파일 1개 미리보기` })).toBeVisible();
      await expect(mobileHomeworkChoice).toHaveAttribute("href", /reviewEnrollment=\d+/);
      await expect(staffPage.getByRole("link").filter({ hasText: otherTitle })).toHaveCount(0);
      await assertNoHorizontalOverflow(staffPage);
      await staffPage.screenshot({ path: testInfo.outputPath("assistant-homework-finder-390.png") });
      await mobileHomeworkChoice.click();
      await expect(fileRow).toBeVisible();
      await applyHomeworkPreviewCsp(staffPage);
      await expect.poll(() => fileRow.locator("img").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await staffPage.getByRole("button", { name: "통과", exact: true }).click();
      await expect(staffPage.getByText("통과 인정됨", { exact: true })).toBeVisible();
      await expect.poll(pendingForHomework).toBe(0);
      if (startingCount === 1) await expect(pendingBadge).toHaveCount(0);
      else await expect(pendingBadge).toHaveAttribute("aria-label", `확인 대기 과제 제출 ${startingCount - 1}건 열기`);
      await waitForHomeworkSummary(request, studentTokens.access, row => row.score === null && row.passed === true && row.teacher_accepted === true);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await staffPage.getByRole("button", { name: "통과 인정 취소", exact: true }).click();
      await expect.poll(pendingForHomework).toBe(1);
      await expect(pendingBadge).toHaveAttribute("aria-label", `확인 대기 과제 제출 ${startingCount}건 열기`);
      await staffPage.getByRole("button", { name: "제출물 확인" }).click();
      const preview = staffPage.getByRole("dialog", { name: `${student.name} 제출 확인` });
      const image = preview.getByRole("img", { name: /과제 제출 미리보기/ });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(preview.getByRole("button", { name: "직접 확인 완료" })).toBeEnabled();
      const previewEvidence = testInfo.outputPath("heic-preview-and-confirm-ready-390.png");
      await staffPage.screenshot({ path: previewEvidence });
      await testInfo.attach("heic-preview-and-confirm-ready-390", { path: previewEvidence, contentType: "image/png" });
      const completed = staffPage.waitForResponse((response) => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/results/admin/sessions/${created.sessionId}/score-correction/`);
      await preview.getByRole("button", { name: "직접 확인 완료" }).click();
      await staffPage.getByRole("alertdialog").getByRole("button", { name: "확인 완료", exact: true }).click();
      expect((await completed).status()).toBe(200);
      // The refreshed status can appear in both the list and the still-open
      // preview before the mutation finishes closing it.
      await expect(preview).toBeHidden();
      await expect(submissionRow).toHaveCount(1);
      await expect(submissionRow.getByText("확인 완료", { exact: true })).toBeVisible();
      await expect.poll(pendingForHomework).toBe(0);
      await staffPage.getByRole("button", { name: "뒤로 가기", exact: true }).click();
      await expectHomeworkClearedFromPending(mobileHomeworkChoice);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expectHomeworkClearedFromPending(mobileHomeworkChoice);
      await staffPage.getByRole("button", { name: "전체 과제 보기", exact: true }).click();
      await mobileHomeworkChoice.click();
      await expect(submissionRow.getByText("확인 완료", { exact: true })).toBeVisible();
      const completedRows = await expectApi<Array<{ enrollment_id: number; teacher_reviewed: boolean; teacher_review_source: string | null }>>(
        request, "GET", `/submissions/submissions/homework/${created.homeworkId}/`, staffTokens.access,
      );
      expect(completedRows).toEqual(expect.arrayContaining([expect.objectContaining({
        enrollment_id: created.enrollmentId, teacher_reviewed: true, teacher_review_source: "manual",
      })]));
      await waitForHomeworkSummary(request, studentTokens.access, (row) => row.score === null && row.submission_media_locked === true);
      await page.getByText("전체 바로가기", { exact: true }).click();
      await page.getByRole("link", { name: /^자료 제출·확인/ }).click();
      await page.getByRole("link", { name: "과제 확인 결과", exact: true }).click();
      await expect(submittedCard).toContainText("교사 확인 완료");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(allHomework).toHaveAttribute("aria-pressed", "true");
      await expect(submittedCard).toContainText("교사 확인 완료");
      await assertNoHorizontalOverflow(page);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(fileRow).toBeVisible();
      await expect(submissionRow.getByText("확인 완료", { exact: true })).toBeVisible();
      await staffPage.getByRole("button", { name: "제출물 확인" }).click();
      const reviewedSheet = staffPage.getByRole("dialog", { name: `${student.name} 제출 확인` });
      const cancelled = staffPage.waitForResponse((response) => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/results/admin/sessions/${created.sessionId}/score-correction/`);
      await reviewedSheet.getByRole("button", { name: "확인 완료 취소" }).click();
      await staffPage.getByRole("alertdialog").getByRole("button", { name: "확인 취소" }).click();
      expect((await cancelled).status()).toBe(200);
      await expect(reviewedSheet).toBeHidden();
      await expect(submissionRow.getByText("확인 대기", { exact: true })).toBeVisible();
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(submissionRow.getByText("확인 대기", { exact: true })).toBeVisible();
      const cancelledRows = await expectApi<Array<{ enrollment_id: number; teacher_reviewed: boolean; teacher_review_source: string | null }>>(
        request, "GET", `/submissions/submissions/homework/${created.homeworkId}/`, staffTokens.access,
      );
      expect(cancelledRows).toEqual(expect.arrayContaining([expect.objectContaining({
        enrollment_id: created.enrollmentId, teacher_reviewed: false, teacher_review_source: null,
      })]));
      await waitForHomeworkSummary(request, studentTokens.access, (row) => row.submission_state === "awaiting_review"
        && row.score === null && row.submission_media_locked === false);
      await expect(staffPage.getByRole("dialog", { name: "계정 안내" })).toBeHidden();
      await assertNoHorizontalOverflow(staffPage);
      await testInfo.attach("assistant-homework-submission-390", {
        body: await staffPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await staffPage.setViewportSize({ width: 1366, height: 900 });
      await expect(fileRow).toBeVisible();
      await assertNoHorizontalOverflow(staffPage);
      await testInfo.attach("assistant-homework-submission-1366", {
        body: await staffPage.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/results/submissions`, { timeout: 30_000 });
      await staffPage.getByRole("button", { name: /^알림(?:$| \(일부 로드 실패\)$)/ }).click();
      await staffPage.getByRole("button", { name: /확인 대기 과제 제출/ }).click();
      const pendingList = staffPage.getByRole("list", { name: "확인 대기 학생 제출물" });
      const pcHomeworkChoice = pendingList.getByRole("link").filter({ hasText: homeworkTitle }).filter({ hasText: student.name });
      await expect(pcHomeworkChoice).toContainText(lectureTitle);
      await expect(pcHomeworkChoice).toContainText(sessionTitle);
      const focusedPath = `/workspace/results/submissions?homework=${created.homeworkId}&homeworkList=pending&reviewEnrollment=${created.enrollmentId}&queuePage=1`;
      await expect(pcHomeworkChoice).toHaveAttribute("href", focusedPath);
      await expect(staffPage.getByRole("link").filter({ hasText: otherTitle })).toHaveCount(0);
      await assertNoHorizontalOverflow(staffPage);
      await staffPage.screenshot({ path: testInfo.outputPath("assistant-homework-finder-1366.png") });
      await pcHomeworkChoice.click();
      await expect(staffPage).toHaveURL(QA_BASE + focusedPath);
      await expect(staffPage.getByRole("heading", { name: "학생 제출 확인", exact: true })).toBeVisible();
      const studentCard = staffPage.getByRole("article").filter({ has: staffPage.getByText(student.name, { exact: true }) });
      await expect(studentCard).toContainText(lectureTitle);
      await expect(studentCard).toContainText(sessionTitle);
      await expect(studentCard).toContainText(uploadName);
      await applyHomeworkPreviewCsp(staffPage);
      const pcComplete = studentCard.getByRole("button", { name: "직접 확인 완료" });
      const pcCancel = studentCard.getByRole("button", { name: "확인 완료 취소" });
      await expect(pcComplete).toBeDisabled();
      await studentCard.locator('[class*="fileRow"]').filter({ hasText: uploadName }).getByRole("button", { name: "미리보기" }).click();
      const pcPreview = staffPage.getByRole("dialog").filter({ hasText: uploadName });
      const pcImage = pcPreview.getByRole("img", { name: /과제 제출 미리보기/ });
      await expect.poll(() => pcImage.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await pcPreview.getByRole("button", { name: "닫기" }).click();
      await expect(pcComplete).toBeEnabled();
      const stalePcReview = await api(request, "PATCH", `/results/admin/sessions/${created.sessionId}/score-correction/`, staffTokens.access, {
        enrollment_id: created.enrollmentId, source_type: "homework", source_id: created.homeworkId,
        completed: true, note: "QA 오래된 파일 묶음 확인", expected_media_set_fingerprint: "0".repeat(64),
      });
      expect(stalePcReview.status).toBe(409);
      expect(stalePcReview.body).toMatchObject({ code: "HOMEWORK_MEDIA_CHANGED" });
      await waitForHomeworkSummary(request, studentTokens.access, (row) => row.score === null && row.submission_media_locked === false);
      const pcSaved = staffPage.waitForResponse((response) => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/results/admin/sessions/${created.sessionId}/score-correction/`);
      await pcComplete.click();
      await staffPage.getByRole("alertdialog").getByRole("button", { name: "확인 완료", exact: true }).click();
      const pcSavedResponse = await pcSaved;
      expect(pcSavedResponse.status()).toBe(200);
      expect(pcSavedResponse.request().postDataJSON()).toMatchObject({
        enrollment_id: created.enrollmentId, source_type: "homework", source_id: created.homeworkId,
        completed: true, expected_media_set_fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      await expect(pcCancel).toBeEnabled();
      await waitForHomeworkSummary(request, studentTokens.access, (row) => row.score === null && row.submission_media_locked === true);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(pcCancel).toBeEnabled();
      await staffPage.getByRole("button", { name: "과제 목록으로 돌아가기", exact: true }).click();
      await expectHomeworkClearedFromPending(pcHomeworkChoice);
      await staffPage.getByRole("button", { name: "전체 과제 보기", exact: true }).click();
      const allHomeworkChoice = staffPage.getByRole("list", { name: "검토할 과제" }).getByRole("link")
        .filter({ hasText: homeworkTitle }).filter({ hasText: lectureTitle });
      await allHomeworkChoice.click();
      await expect(staffPage.getByRole("heading", { name: "과제 제출 검수", exact: true })).toBeVisible();
      await expect(pcCancel).toBeEnabled();
      await assertNoHorizontalOverflow(staffPage);
      await testInfo.attach("assistant-homework-pc-review-1366", {
        body: await staffPage.screenshot({ fullPage: true }), contentType: "image/png",
      });
      await staffPage.setViewportSize({ width: 390, height: 844 });
      await assertNoHorizontalOverflow(staffPage);
      await testInfo.attach("assistant-homework-pc-review-390", {
        body: await staffPage.screenshot({ fullPage: true }), contentType: "image/png",
      });
      const pcCancelled = staffPage.waitForResponse((response) => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/results/admin/sessions/${created.sessionId}/score-correction/`);
      await pcCancel.click();
      await staffPage.getByRole("alertdialog").getByRole("button", { name: "확인 취소", exact: true }).click();
      const pcCancelledResponse = await pcCancelled;
      expect(pcCancelledResponse.status()).toBe(200);
      expect(pcCancelledResponse.request().postDataJSON()).toMatchObject({
        enrollment_id: created.enrollmentId, source_type: "homework", source_id: created.homeworkId, completed: false,
      });
      await expect.poll(pendingForHomework).toBe(1);
      await waitForHomeworkSummary(request, studentTokens.access, (row) => row.score === null && row.submission_media_locked === false);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(pcComplete).toBeDisabled();

      await test.step("과제 알림에서 두 강의의 제출을 이어 보고 일괄 통과", async () => {
        await verifyHomeworkReviewQueue(page, staffPage, request, studentTokens.access, staffTokens.access, [
          { homeworkId: created.homeworkId!, sessionId: created.sessionId!, enrollmentId: created.enrollmentId!, title: homeworkTitle, filename: uploadName },
          { homeworkId: created.duplicateHomeworkId!, sessionId: created.duplicateSessionId!, enrollmentId: created.duplicateEnrollmentId!, title: otherTitle, filename: otherDraftName },
        ]);
      });

      // A real HEVC object must survive submission/reload and display actual
      // moving frames for the student, assistant and selected-child parent.
      await gotoAndSettle(page, `${QA_BASE}/student/submit/assignment`, { timeout: 30_000 });
      await page.locator("[data-guide='submit-target'] button").filter({
        has: page.getByText(homeworkTitle, { exact: true }),
      }).click();
      const pdf = await PDFDocument.create();
      pdf.addPage().drawText("Synthetic homework page");
      await expect(page.getByRole("button", { name: /PDF 선택/ })).toBeEnabled();
      await page.locator("input[type='file']").first().setInputFiles([{
        name: pdfUploadName, mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
      }, {
        name: videoUploadName,
        mimeType: "video/mp4",
        buffer: readFileSync(new URL("../fixtures/files/homework-hevc.mp4", import.meta.url)),
      }]);
      await page.getByRole("button", { name: "파일 2개 제출하기" }).click();
      await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible({ timeout: 45_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator("[data-guide='submit-target'] button").filter({
        has: page.getByText(homeworkTitle, { exact: true }),
      }).click();
      await page.getByRole("region", { name: "이미 제출한 파일" }).locator("[data-status]")
        .filter({ hasText: pdfUploadName }).getByRole("button", { name: "미리보기", exact: true }).click();
      await expect(page.getByRole("link", { name: "PDF 원본 열기" })).toHaveAttribute("href", /^https:\/\//);
      await page.getByRole("button", { name: "미리보기 닫기", exact: true }).click();
      await page.getByRole("region", { name: "이미 제출한 파일" }).locator("[data-status]")
        .filter({ hasText: videoUploadName }).getByRole("button", { name: "미리보기", exact: true }).click();
      await expectRealHomeworkVideo(page.getByRole("region", { name: "제출 파일 미리보기" }));
      await assertNoHorizontalOverflow(page);
      await page.getByRole("button", { name: "미리보기 닫기", exact: true }).click();
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/assignments?homeworkId=${created.homeworkId}`);
      await openAssessmentWorkAction(staffPage, "submissions", "submissions");
      await staffPage.locator('[class*="fileRow"]').filter({ hasText: pdfUploadName })
        .getByRole("button", { name: "미리보기", exact: true }).click();
      const staffPaper = staffPage.getByRole("dialog").filter({ hasText: pdfUploadName });
      await expect(staffPaper.getByRole("link", { name: "PDF 원본 열기" })).toHaveAttribute("href", /^https:\/\//);
      await staffPaper.getByRole("button", { name: "닫기", exact: true }).click();
      await staffPage.locator('[class*="fileRow"]').filter({ hasText: videoUploadName })
        .getByRole("button", { name: "미리보기", exact: true }).click();
      const staffVideo = staffPage.getByRole("dialog").filter({ hasText: videoUploadName });
      await expectRealHomeworkVideo(staffVideo);
      await assertNoHorizontalOverflow(staffPage);
      await testInfo.attach("assistant-homework-real-video-390", {
        body: await staffPage.screenshot({ fullPage: true }), contentType: "image/png",
      });
      await staffVideo.getByRole("button", { name: "닫기", exact: true }).click();
      staffBoundary.assertClean();
      staffBrowser.assertZeroDefects();
    });
    await expectApi<{ files: Array<{ original_filename: string }> }>(
      request,
      "GET",
      `/submissions/submissions/homework/${created.homeworkId}/media/?enrollment_id=${created.enrollmentId}`,
      studentTokens.access,
    ).then((media) => {
      expect(media.files).toContainEqual(expect.objectContaining({ original_filename: uploadName }));
    });

    await test.step("학생 파일 확인 후 학부모 전환을 위해 로그아웃", () => logoutStudentApp(page), { box: true });
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    const parentTokens = await loginApi(request, created.family.parentPhone, created.family.parentPassword);
    const parentSummary = await waitForHomeworkSummary(
      request,
      parentTokens.access,
      (row) => row.submission_state === "awaiting_review" && row.score === null,
      student.id,
    );
    expect(parentSummary.lecture_active).toBe(true);
    expect(parentSummary.submission_media_locked).toBe(false);
    const browserGradesResponses: Array<import("@playwright/test").Response> = [];
    page.on("response", (response) => {
      if (response.request().method() === "GET" && new URL(response.url()).pathname === "/api/v1/student/grades/") {
        browserGradesResponses.push(response);
      }
    });
    await gotoAndSettle(page, `${QA_BASE}/student/submit/assignment`, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "과제 제출" })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => browserGradesResponses.length).toBeGreaterThan(0);
    const browserGradesResponse = browserGradesResponses.at(-1)!;
    expect(browserGradesResponse.request().headers()["x-student-id"]).toBe(String(student.id));
    expect(browserGradesResponse.status()).toBe(200);
    const browserGrades = await browserGradesResponse.json() as { homeworks?: HomeworkSummary[] };
    const browserHomework = browserGrades.homeworks?.find((row) => row.homework_id === created.homeworkId);
    expect(browserHomework).toMatchObject({
      title: homeworkTitle,
      submission_state: "awaiting_review",
      lecture_active: true,
      submission_media_locked: false,
    });
    await expect(page.getByText("학부모 계정은 직접 제출할 수 없습니다.")).toHaveCount(0);
    const parentHomeworkTarget = page.locator("[data-guide='submit-target'] button").filter({
      has: page.getByText(homeworkTitle, { exact: true }),
    });
    // Scope the title to a selectable target. A page-wide text locator can
    // match the same title in another surface and fail Playwright strict mode.
    await expect(parentHomeworkTarget).toHaveCount(1, { timeout: 30_000 });
    await expect(parentHomeworkTarget).toBeVisible();
    await parentHomeworkTarget.click();
    await page.locator("input[type='file']").first().setInputFiles({
      name: parentUploadName,
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await page.getByRole("button", { name: "파일 1개 제출하기" }).click();
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible({ timeout: 45_000 });

    const parentMediaResponse = await request.get(
      `${QA_API}/api/v1/submissions/submissions/homework/${created.homeworkId}/media/?enrollment_id=${created.enrollmentId}`,
      {
        headers: {
          Authorization: `Bearer ${parentTokens.access}`,
          "X-Tenant-Code": QA_TENANT,
          "X-Student-Id": String(student.id),
        },
        timeout: 60_000,
      },
    );
    expect(parentMediaResponse.status()).toBe(200);
    const parentMedia = await parentMediaResponse.json() as { files: Array<{ original_filename: string }> };
    expect(parentMedia.files.map((file) => file.original_filename)).toEqual(
      expect.arrayContaining([uploadName, pdfUploadName, videoUploadName, parentUploadName]),
    );

    await waitForHomeworkSummary(
      request,
      parentTokens.access,
      (row) => row.submission_state === "awaiting_review" && row.score === null
        && row.lecture_active === true && row.submission_media_locked === false,
      student.id,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(parentHomeworkTarget).toHaveCount(1, { timeout: 30_000 });
    await expect(parentHomeworkTarget).toBeVisible();
    await parentHomeworkTarget.click();
    await expect(page.getByText(uploadName, { exact: true })).toBeVisible();
    await expect(page.getByText(parentUploadName, { exact: true })).toBeVisible();
    await page.getByRole("region", { name: "이미 제출한 파일" }).locator("[data-status]")
      .filter({ hasText: videoUploadName }).getByRole("button", { name: "미리보기", exact: true }).click();
    await expectRealHomeworkVideo(page.getByRole("region", { name: "제출 파일 미리보기" }));
    await page.getByRole("button", { name: "미리보기 닫기", exact: true }).click();
    await assertNoHorizontalOverflow(page);

    await gradeHomework(page, request, staffUsername, student.password, staffTokens.access, student.name,
      staffPage => verifyStudentHomeworkFiles(staffPage, page, request, student.id, studentTokens.access, parentTokens.access));
    await waitForHomeworkSummary(request, parentTokens.access, (row) => row.score === 92, student.id);
    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    await showAllHomeworkGrades(page);
    const scoredHomeworkCard = page.locator('.stu-panel[data-session-type]').filter({
      has: page.getByText(homeworkTitle, { exact: true }),
    });
    await expect(scoredHomeworkCard).toHaveCount(1);
    await expect(scoredHomeworkCard.getByText("92/100", { exact: true })).toBeVisible();
    await assertSeparateHomeworkGroups(page);
    await verifyHomeworkFeedback(page, request, admin, student.name, parentTokens.access, student.id);

    await page.reload({ waitUntil: "domcontentloaded" });
    await showAllHomeworkGrades(page);
    await expect(page.getByText(homeworkTitle).first()).toBeVisible();
    await assertSeparateHomeworkGroups(page);
    await test.step("성적 새로고침 후 학부모 재로그인을 위해 로그아웃", () => logoutStudentApp(page), { box: true });
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    await showAllHomeworkGrades(page);
    await expect(page.getByText(homeworkTitle).first()).toBeVisible();
    await expect(page.locator('aside[aria-label="학부모 코멘트"]')).toContainText(parentHomeworkComment);
    const parentHomeRows = await openHomeWithGradeRows(page, student.id);
    expect(parentHomeRows).toContainEqual(expect.objectContaining({ homework_id: created.homeworkId, score: 92 }));
    await page.getByRole("link", { name: /과제 검사 결과 .*건 보기/ }).click();
    await expect(page.getByRole("region", { name: "과제 검사 결과", exact: true })).toContainText(inspectionFeedback);

    await test.step("학부모 검사 결과 확인 후 학생 전환을 위해 로그아웃", () => logoutStudentApp(page), { box: true });
    await loginThroughUi(page, student.ps_number, student.password);
    const graded = await waitForHomeworkSummary(
      request,
      studentTokens.access,
      (row) => row.score === 92 && row.passed === true && row.achievement === "PASS",
    );
    expect(graded.title).toBe(homeworkTitle);
    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    await showAllHomeworkGrades(page);
    await expect(scoredHomeworkCard).toHaveCount(1);
    await expect(scoredHomeworkCard.getByText("92/100", { exact: true })).toBeVisible();
    await expect(page.locator('aside[aria-label="학부모 코멘트"]')).toHaveCount(0);
    await expect(page.getByText(parentHomeworkComment, { exact: false })).toHaveCount(0);
    await page.getByRole("button", { name: /^시험 성적/ }).click();
    await page.getByRole("button", { name: /과제 검사 결과 .*건 보기/ }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "과제 검사 결과", exact: true })).toContainText(inspectionFeedback, { timeout: 30_000 });
    await expect(page.getByRole("region", { name: "과제 검사 결과", exact: true })).toContainText("12/15문제 풀이");
    await showAllHomeworkGrades(page);

    await page.setViewportSize({ width: 1366, height: 900 });
    await assertSeparateHomeworkGroups(page);
    await test.info().attach("same-title-homework-groups-1366", {
      body: await page.screenshot({ fullPage: true }), contentType: "image/png",
    });
    await assertNoHorizontalOverflow(page);
    boundary.assertClean();
    browser.assertZeroDefects();
  });
});
