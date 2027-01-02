import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { expect, test, type Page } from "../fixtures/strictTest";
import { guideRecording } from "../helpers/guideRecording";
import { gotoAndSettle } from "../helpers/wait";
import { PDFDocument } from "pdf-lib";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";
const LECTURE_ID = 501;
const SESSION_ID = 701;
const EXAM_ID = 801;
const ENROLLMENT_ID = 901;
const DONE_SUBMISSION_ID = 1801;
const NOID_SUBMISSION_ID = 1802;
const QUESTION_IDS = [1001, 1002] as const;

for (const width of [390, 1366]) {
  for (const discard of ["초기화", "모두 실행 취소"] as const) {
    test(`${width}px 보류된 채점표를 ${discard} 뒤 받아 새 버전으로 저장한다`, async ({ page }, testInfo) => {
      test.skip(!isLocalBase(BASE), "Local route-mock spec.");
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, { manualGradingMethod: "score" });
      let targetReads = 0;
      await page.route("**/api/v1/results/admin/clinic-targets/", async route => {
        targetReads += 1;
        await route.fulfill({ json: [{ enrollment_id: ENROLLMENT_ID, name_highlight_clinic_target: true }] });
      });
      let version = 1;
      let reads = 0;
      let scores = [10, 20];
      let weights = [40, 60];
      let failRead = false;
      let nextReadGate: Promise<void> | null = null;
      const writes: Array<{ apply: boolean; expectedVersion: string }> = [];
      await page.route(`**/results/admin/exams/${EXAM_ID}/manual-grading/`, async (route) => {
        if (route.request().method() === "GET") {
          reads += 1;
          if (nextReadGate) {
            const gate = nextReadGate;
            nextReadGate = null;
            await gate;
          }
          if (failRead) {
            await route.fulfill({ status: 503, json: { detail: "채점표 연결 확인이 필요합니다." } });
            return;
          }
          await route.fulfill({ json: {
            exam_id: EXAM_ID, exam_title: "7월 진단평가", grading_mode: "written", manual_grading_method: "score",
            has_manual_questions: true, exam_max_score: 100, question_score_total: 100, score_adjustment_total: 0,
            questions: QUESTION_IDS.map((id, index) => ({ question_id: id, number: index + 1, kind: "essay",
              max_score: weights[index], editable: true, entry_method: "score" })),
            rows: [{ enrollment_id: ENROLLMENT_ID, student_id: 100, student_name: "김학생", school: "", lectures: [],
              expected_version: `version-${version}`, is_not_submitted: false, exam_not_submitted_count: 0,
              cells: Object.fromEntries(QUESTION_IDS.map((id, index) => [id, {
                editable: true, entry_method: "score", state: "incorrect", score: scores[index], include_in_wrong_note: false,
              }])) }],
          } });
          return;
        }
        const body = route.request().postDataJSON() as { apply: boolean; question_scores?: Record<string, number>;
          rows: Array<{ expected_version: string; cells: Record<string, { score: number }> }> };
        writes.push({ apply: body.apply, expectedVersion: body.rows[0].expected_version });
        if (body.rows[0].expected_version !== `version-${version}`) {
          await route.fulfill({ status: 409, json: { detail: "성적 버전이 변경되었습니다." } });
          return;
        }
        expect(body.question_scores).toBeUndefined();
        const incomingScores = QUESTION_IDS.map((id) => body.rows[0].cells[id].score);
        if (body.apply) {
          scores = incomingScores;
          version += 1;
        }
        await route.fulfill({ json: { ok: true, applied: body.apply, exam_id: EXAM_ID, matched_count: 1,
          question_count: 2, overwrite_count: 1, not_submitted_count: 0, errors: [],
          rows: [{ enrollment_id: ENROLLMENT_ID, student_name: "김학생", total_score: incomingScores[0] + incomingScores[1],
            max_score: 100, will_overwrite: true, is_not_submitted: false, correct_count: 0, wrong_count: 2,
            review_count: 0, wrong_questions: [1, 2], review_questions: [] }],
        } });
      });
      await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}&examTab=results`);
      const grid = page.locator("[data-manual-grading-workspace]");
      await expect(grid.locator(".ds-student-name--clinic-highlight").filter({ hasText: "김학생" }).first()).toBeVisible();
      expect(targetReads).toBe(1);
      const score = grid.getByRole("spinbutton", { name: /김학생 2번 .*점 만점 점수/ });
      const firstWeight = grid.getByRole("spinbutton", { name: "1번 배점", exact: true });
      const secondWeight = grid.getByRole("spinbutton", { name: "2번 배점", exact: true });
      await firstWeight.fill("35");
      await secondWeight.fill("65");
      await score.fill("17");
      version = 2;
      scores = [12, 22];
      weights = [30, 70];
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.clock.setFixedTime(Date.now() + 20_000);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      const pending = grid.getByRole("status").filter({ hasText: "채점표에 새 정보가 있습니다." });
      await expect(pending).toBeVisible();
      await expect(score).toHaveValue("17");
      await expect(firstWeight).toHaveValue("35");
      const beforeDiscard = reads;
      failRead = width === 390;
      let releaseRead: (() => void) | undefined;
      if (width === 1366) {
        nextReadGate = new Promise<void>((resolve) => { releaseRead = resolve; });
        await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      }
      if (discard === "초기화") {
        await grid.getByRole("button", { name: "전체 초기화", exact: true }).click();
      } else {
        const undo = grid.getByRole("button", { name: "마지막 변경 실행 취소", exact: true });
        await undo.click();
        await expect(pending).toBeVisible();
        await undo.click();
        await expect(pending).toBeVisible();
        await undo.click();
      }
      if (failRead) {
        await expect(grid.getByRole("alert")).toContainText("입력한 내용은 유지됩니다.");
        await expect(firstWeight).toHaveValue("40");
        await expect(score).toHaveValue("20");
        await grid.screenshot({ path: testInfo.outputPath(`discard-error-${width}.png`) });
        failRead = false;
        await grid.getByRole("button", { name: "다시 불러오기", exact: true }).click();
      } else {
        await expect(grid.getByRole("status").filter({ hasText: "최신 채점표를 확인하고 있습니다." })).toBeVisible();
        await expect(score).toBeDisabled();
        await expect(firstWeight).toBeDisabled();
        expect(reads).toBe(beforeDiscard);
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await expect.poll(() => reads).toBeGreaterThan(beforeDiscard);
        await expect(score).toBeDisabled();
        await grid.screenshot({ path: testInfo.outputPath(`discard-loading-${width}.png`) });
        releaseRead?.();
      }
      await expect(firstWeight).toHaveValue("30");
      // Return the identical B snapshot again; its object can be structurally shared.
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.clock.setFixedTime(Date.now() + 40_000);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => reads).toBeGreaterThan(beforeDiscard);
      await expect(firstWeight).toHaveValue("30");
      await expect(secondWeight).toHaveValue("70");
      await expect(score).toHaveValue("22");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expect(grid.getByRole("button", { name: "마지막 변경 다시 실행", exact: true })).toBeDisabled();
      await score.fill("50");
      await grid.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await grid.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
      await expect.poll(() => version).toBe(3);
      expect(writes).toEqual([{ apply: false, expectedVersion: "version-2" }, { apply: true, expectedVersion: "version-2" }]);
      await expect(score).toHaveValue("50");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(score).toHaveValue("50");
      await expect(firstWeight).toHaveValue("30");
    });
  }
}

for (const width of [390, 1366]) {
  test(`${width}px 연결 복구로 채점표를 다시 받아도 확정 전 점수를 보존한다`, async ({ page }, testInfo) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const options: InstallApiOptions = { manualGradingMethod: "score", studentName: "김학생" };
    const apiState = await installApi(page, options);
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    await openAssessmentWorkAction(page, "results", "results");
    const grid = page.locator("[data-manual-grading-workspace]");
    const score = grid.getByRole("spinbutton", { name: /60점 만점 점수/ });
    await score.fill("17");
    const reads = apiState.manualSheetGetCount;
    options.studentName = "김학생(정보 수정)";
    let failRefresh = width === 390;
    await page.route(`**/results/admin/exams/${EXAM_ID}/manual-grading/`, async (route) => {
      if (failRefresh && route.request().method() === "GET") {
        await route.fulfill({ status: 503, json: { detail: "연결을 다시 확인해 주세요." } });
        return;
      }
      await route.fallback();
    });
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.clock.setFixedTime(Date.now() + 20_000);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    if (failRefresh) {
      await expect(grid.getByRole("alert")).toContainText("입력한 내용은 유지됩니다.");
      await expect(score).toHaveValue("17");
      await grid.screenshot({ path: testInfo.outputPath(`reconnect-error-${width}.png`) });
      failRefresh = false;
      await grid.getByRole("button", { name: "다시 불러오기", exact: true }).click();
    }
    await expect.poll(() => apiState.manualSheetGetCount).toBeGreaterThan(reads);
    await expect(grid.getByRole("status").filter({ hasText: "채점표에 새 정보가 있습니다." })).toBeVisible();
    await expect(score).toHaveValue("17");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await grid.screenshot({ path: testInfo.outputPath(`reconnect-preserved-${width}.png`) });
    await page.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await page.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect.poll(() => apiState.applied).toBe(true);
    await expect(score).toHaveValue("17");
    await expect(grid).toContainText("김학생(정보 수정)");
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "results", "results");
    await expect(score).toHaveValue("17");
  });

  test(`${width}px 연결 복구 뒤 미완성 정오를 이어서 입력하고 자동 저장한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const options: InstallApiOptions = { studentName: "김학생" };
    const apiState = await installApi(page, options);
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}&examTab=results`);
    const grid = page.locator("[data-manual-grading-workspace]");
    const row = grid.getByRole("row").filter({ hasText: "김학생" });
    const cells = row.locator("[data-manual-grade-cell]");
    await cells.first().press("o");
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("미저장 · 빈칸 입력 필요");
    options.studentName = "김학생(정보 수정)";
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.clock.setFixedTime(Date.now() + 20_000);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(grid.getByRole("status").filter({ hasText: "채점표에 새 정보가 있습니다." })).toBeVisible();
    await expect(row.getByRole("button", { name: / O$/ })).toHaveCount(1);
    expect(apiState.postedRows).toHaveLength(0);
    await cells.nth(1).press("x");
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    expect(apiState.postedRows).toHaveLength(1);
    expect(apiState.postedRows[0]).toEqual(expect.objectContaining({ rows: [expect.objectContaining({
      expected_version: null, cells: { [QUESTION_IDS[0]]: { state: "correct" }, [QUESTION_IDS[1]]: { state: "incorrect" } },
    })] }));
    await expect(row).toContainText("김학생(정보 수정)");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(row.getByRole("button", { name: / O$/ })).toHaveCount(1);
    await expect(row.getByRole("button", { name: / X$/ })).toHaveCount(1);
  });
}

for (const width of [390, 1366]) {
  test(`${width}px 문항 통계가 느리거나 실패해도 확정 성적을 보고 문항 통계만 다시 조회한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    await installApi(page, { gradingMode: "mixed", resultRows: [{
      enrollment_id: ENROLLMENT_ID, student_id: 100, student_name: "김학생",
      result_status: "DONE", ranking_score: 80, final_score: 80, rank: 1, cohort_size: 1,
    }] });
    let failStats = true;
    let finishFirstResponse!: () => void;
    const firstResponse = new Promise<void>((resolve) => { finishFirstResponse = resolve; });
    await page.route(`**/results/admin/exams/${EXAM_ID}/questions/**`, async (route) => {
      await firstResponse;
      if (failStats) {
        await route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
        return;
      }
      await route.fulfill({ json: [{
        question_id: QUESTION_IDS[1], question_number: 2, attempts: 1, correct: 0,
        accuracy: 0, avg_score: 40, max_score: 60,
      }] });
    });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    await openAssessmentWorkAction(page, "results", "results");
    const results = page.getByRole("region", { name: "시험 학생별 결과", exact: true });
    const priority = page.getByRole("region", { name: "문항별 정답률", exact: true });
    try {
      await expect(results).toContainText("김학생");
      await expect(priority).toContainText("문항 통계를 불러오는 중");
    } finally {
      finishFirstResponse();
    }
    await expect(priority).toContainText("문항 통계를 불러오지 못했습니다.");
    await expect(results).toContainText("80");
    await expect(page.getByText("공통 취약 문항이 뚜렷하지 않습니다.", { exact: false })).toHaveCount(0);
    failStats = false;
    await priority.getByRole("button", { name: "다시 시도" }).press("Enter");
    await expect(priority).toContainText("0.0%");
    await expect(results).toContainText("김학생");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test(`${width}px 학생 답안 상세에서 저장한 서술형 점수가 시험 통계에도 반영된다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    // Keep cached queries fresh: navigation must not conceal missing invalidation.
    await page.clock.setFixedTime(Date.now());
    await installApi(page, { gradingMode: "mixed", manualGradingMethod: "score" });
    let score = 0;
    let rejectFirstSave = width === 390;
    let release = { version: "review-1", published: false, pages: 2 };
    const scanPath = `**/api/v1/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/scan/`;
    await page.route(scanPath + "*/**", route => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") }));
    await page.route(scanPath, async route => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      expect(route.request().postDataJSON()).toEqual({ expected_version: "review-1", published: true, verified: true });
      release = { ...release, published: true, version: "review-2" };
      await route.fulfill({ json: release });
    });
    let writes = 0;
    const student = { enrollment_id: ENROLLMENT_ID, student_id: 100, student_name: "김학생" };
    const exam = { exam_id: EXAM_ID, title: "7월 진단평가", grading_mode: "mixed", manual_grading_method: "score",
      pass_score: 60, max_score: 100, choice_count: 1, essay_count: 1, objective_max_score: 40, subjective_max_score: 60 };
    await page.route(`**/results/admin/sessions/${SESSION_ID}/scores/`, (route) => route.fulfill({ json: {
      meta: { session_title: "1차시", lecture_title: "공통수학2 정규반", lecture_id: LECTURE_ID, exams: [exam], homeworks: [] },
      rows: [{ ...student, exams: [{ ...exam, block: { score: 40 + score, max_score: 100, objective_score: 40, subjective_score: score,
        passed: score >= 20, clinic_required: false, is_provisional: false } }], homeworks: [] }],
    } }));
    await page.route(`**/results/admin/sessions/${SESSION_ID}/score-draft/**`, (route) => route.fulfill({ json: {
      changes: [], stale: false, active_editors: [],
    } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/results/**`, (route) => route.fulfill({ json: { results: [{
      ...student, result_status: "DONE", ranking_score: 40 + score, final_score: 40 + score, rank: 1, cohort_size: 1,
    }] } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/questions/**`, (route) => route.fulfill({ json: [{
      question_id: QUESTION_IDS[1], question_number: 2, attempts: 1, correct: score === 60 ? 1 : 0,
      accuracy: score === 60 ? 1 : 0, avg_score: score, max_score: 60,
    }] }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/manual-grading/`, (route) => route.fulfill({ json: {
      exam_id: EXAM_ID, exam_title: exam.title, grading_mode: "mixed", manual_grading_method: "score",
      has_manual_questions: true, exam_max_score: 100, question_score_total: 100, score_adjustment_total: 0,
      questions: [
        { question_id: QUESTION_IDS[0], number: 1, kind: "choice", max_score: 40, editable: false, entry_method: "omr" },
        { question_id: QUESTION_IDS[1], number: 2, kind: "essay", max_score: 60, editable: true, entry_method: "score" },
      ],
      rows: [{ ...student, school: "", lectures: [], expected_version: `detail-${writes}`,
        is_not_submitted: false, exam_not_submitted_count: 0, cells: {
          [QUESTION_IDS[0]]: { editable: false, entry_method: "omr", state: "correct", score: 40, include_in_wrong_note: false },
          [QUESTION_IDS[1]]: { editable: true, entry_method: "score", state: score === 60 ? "correct" : "incorrect", score, include_in_wrong_note: false },
        } }],
    } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/`, (route) => route.fulfill({ json: {
      scan_publication: release,
      target_type: "exam", target_id: EXAM_ID, enrollment_id: ENROLLMENT_ID, total_score: 40 + score, max_score: 100,
      correct_answers: { [QUESTION_IDS[0]]: "1", [QUESTION_IDS[1]]: "해설 참조" },
      score_shape: { total_questions: 2, choice_count: 1, essay_count: 1, objective_max_score: 40, subjective_max_score: 60, total_max_score: 100 },
      items: [
        { question_id: QUESTION_IDS[0], question_number: 1, question_kind: "choice", answer: "1", is_correct: true, score: 40, max_score: 40 },
        { question_id: QUESTION_IDS[1], question_number: 2, question_kind: "essay", answer: "풀이", is_correct: score === 60, score, max_score: 60 },
      ],
    } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/items/${QUESTION_IDS[1]}/`, async (route) => {
      expect(route.request().method()).toBe("PATCH");
      expect(route.request().headers()["x-score-session-id"]).toBe(String(SESSION_ID));
      if (rejectFirstSave) {
        rejectFirstSave = false;
        await route.fulfill({ status: 409, json: { detail: "점수 저장 충돌" } });
        return;
      }
      score = route.request().postDataJSON().score;
      writes += 1;
      await route.fulfill({ json: { score } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    await openAssessmentWorkAction(page, "results", "results");
    await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
    const statistics = page.locator("details").filter({ has: page.locator("summary", { hasText: "전체 문항 통계 보기" }) });
    await expect(statistics).toContainText("0.0점");
    const viewLecture = LECTURE_ID + 1;
    const viewSession = SESSION_ID + 1;
    await page.route(`**/lectures/lectures/${viewLecture}/`, route => route.fulfill({ json: { id: viewLecture, title: "조회 강의 B", is_active: true } }));
    await page.route(`**/lectures/sessions/${viewSession}/`, route => route.fulfill({ json: { id: viewSession, lecture: viewLecture, title: "조회 차시 B", order: 1 } }));
    await page.route(`**/results/admin/sessions/${viewSession}/exams/**`, route => route.fulfill({ json:
      route.request().url().includes("/summary/") ? { session_id: viewSession, exams: [] } : [{ exam_id: EXAM_ID, title: exam.title, display_order: 0 }] }));
    const scopeReads: string[] = [];
    await page.route(`**/results/admin/exams/${EXAM_ID}/results/**`, route => {
      const scope = new URL(route.request().url()).searchParams.get("lecture_id");
      if (scope) scopeReads.push(scope);
      return route.fulfill({ json: { results: scope === String(viewLecture) ? [] : [{
        ...student, lecture_id: LECTURE_ID, lecture_title: "성적 강의 A", correction_session_id: SESSION_ID,
        result_status: "DONE", ranking_score: 40 + score, final_score: 40 + score, rank: 1, cohort_size: 1,
      }] } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${viewLecture}/sessions/${viewSession}/exams?exam_id=${EXAM_ID}&examTab=results&enrollmentId=${ENROLLMENT_ID}&scoreLectureId=${LECTURE_ID}`);
    const scoreLink = page.getByRole("link", { name: "성적 강의 A · 저장된 수강 성적 입력" });
    await expect(scoreLink).toBeVisible();
    expect(scopeReads).toContain(String(LECTURE_ID));
    expect(scopeReads).toContain(String(viewLecture));
    await scoreLink.click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${SESSION_ID}/scores\\?reviewExam=${EXAM_ID}&reviewEnrollment=${ENROLLMENT_ID}$`));
    const studentDrawer = page.locator(".student-scores-drawer");
    const answerDialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가 답안 상세" });
    // Both routes render the scan. The old read-only dialog can still receive
    // clicks while the destination score sheet is loading after the URL changes.
    const editScore = answerDialog.getByRole("button", { name: "성적 수정", exact: true });
    await expect(editScore).toBeVisible();
    const scan = answerDialog.getByRole("region", { name: "채점 원본" });
    await scan.getByRole("button", { name: /비공개 · 2쪽 보기/ }).click();
    await expect(scan.getByRole("button", { name: "1쪽 확인" })).toBeVisible();
    await expect(scan.getByRole("checkbox")).toBeDisabled();
    await scan.getByRole("button", { name: "2쪽", exact: true }).click();
    await scan.getByRole("checkbox").check();
    await scan.getByRole("button", { name: "본인에게 원본 공개" }).click();
    await expect(scan.getByRole("button", { name: /본인 공개 설정됨/ })).toBeVisible();
    await editScore.click();
    const input = answerDialog.getByRole("spinbutton", { name: "2번 서술형 점수", exact: true });
    await input.fill("60");
    await input.press("Tab");
    if (width === 390) {
      await expect(answerDialog.getByRole("alert")).toContainText("저장하지 못한 답안이 있습니다. 입력값을 유지했습니다.");
      expect(writes).toBe(0);
      await expect(input).toHaveValue("60");
      await answerDialog.getByRole("button", { name: "다시 저장", exact: true }).click();
    }
    await expect.poll(() => writes).toBe(1);
    await answerDialog.getByRole("button", { name: "완료", exact: true }).click();
    await answerDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await studentDrawer.getByRole("button", { name: "학생 성적 상세 닫기 (Esc)", exact: true }).click();
    await page.getByRole("tab", { name: "시험", exact: true }).click();
    await openAssessmentWorkAction(page, "results", "results");
    await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
    await expect(statistics).toContainText("60.0점");
    await expect(page.getByRole("region", { name: "시험 학생별 결과", exact: true })).toContainText("100");
    const grid = page.getByRole("region", { name: "혼합 채점 워크스페이스", exact: true });
    await expect(grid.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("60");
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "results", "results");
    await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
    await expect(statistics).toContainText("60.0점");
    await expect(grid.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("60");
  });
}

for (const width of [390, 1366]) {
  for (const source of ["오프라인 답안", "OMR 보정"] as const) {
    test(`${width}px ${source} 확정 후 선택한 강의의 성적과 문항 통계가 함께 갱신된다`, async ({ page }) => {
      test.skip(!isLocalBase(BASE), "Local route-mock spec.");
      await page.setViewportSize({ width, height: 900 });
      const result = {
        enrollment_id: ENROLLMENT_ID, student_name: "김학생", result_status: "DONE",
        rank: 1, ranking_score: 40, final_score: 40, cohort_size: 1,
        lecture_title: "공통수학2 정규반", lecture_chip_label: "수2",
      };
      const initialResults = [source === "OMR 보정" ? result : {
        ...result, enrollment_id: ENROLLMENT_ID + 1, student_name: "이학생",
      }];
      const apiState = await installApi(page, {
        gradingMode: "choice", editable: false,
        resultRows: initialResults,
        submissionRows: source === "OMR 보정" ? [{
          id: DONE_SUBMISSION_ID, enrollment_id: ENROLLMENT_ID, student_name: "김학생",
          status: "done", source: "omr_scan", score: 40, has_file: true,
          manual_review_required: false, detail_manual_review_required: false,
          manual_review_reasons: [], identifier_status: "matched",
        }] : [],
      });
      const saved = () => source === "OMR 보정"
        ? apiState.manualEditPostCount > 0
        : apiState.offlineAnswerWrites.some((write) => write.apply);
      await page.route(`**/exams/${EXAM_ID}/lecture-assignments/`, (route) => route.fulfill({ json: {
        exam_id: EXAM_ID, total_selected_count: 1, assignments: [{
          lecture_id: LECTURE_ID, lecture_title: "공통수학2 정규반", pass_score: 60,
          selected_count: 1, roster_count: 1, sessions: [],
        }],
      } }));
      await page.route(`**/results/admin/exams/${EXAM_ID}/results/**`, (route) => route.fulfill({ json: {
        results: saved() ? [{ ...result, ranking_score: 100, final_score: 100 }]
          : initialResults,
      } }));
      await page.route(`**/results/admin/exams/${EXAM_ID}/questions/**`, (route) => route.fulfill({ json: [{
        question_id: QUESTION_IDS[0], question_number: 1, attempts: saved() ? 1 : 0,
        correct: saved() ? 1 : 0, accuracy: saved() ? 1 : 0,
        avg_score: saved() ? 40 : 0, max_score: 40,
      }] }));
      let rejectFirstApply = width === 390;
      const writePath = source === "OMR 보정"
        ? `/submissions/submissions/${DONE_SUBMISSION_ID}/manual-edit/`
        : `/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/manual-answers/`;
      await page.route(`**${writePath}`, async (route) => {
        const request = route.request();
        if (rejectFirstApply && request.method() === "POST"
          && (source === "OMR 보정" || request.postDataJSON().apply)) {
          rejectFirstApply = false;
          await route.fulfill({ status: 409, json: { detail: "답안 저장 충돌. 확인 후 다시 시도해 주세요." } });
          return;
        }
        await route.fallback();
      });
      const openResults = async () => {
        await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
        await openAssessmentWorkAction(page, "results", "results");
      };
      await openResults();
      const scope = page.getByRole("group", { name: "성적 조회 강의 필터" });
      await scope.getByRole("button", { name: /공통수학2 정규반/ }).click();
      await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
      const statistics = page.locator("details").filter({ has: page.locator("summary", { hasText: "전체 문항 통계 보기" }) });
      await expect(statistics).toContainText("0.0점");
      if (source === "오프라인 답안") {
        await page.locator("summary").filter({ hasText: "답안 없는 시험 대상자" }).click();
        await page.getByRole("button", { name: "김학생 · 답안 입력" }).click();
        const editor = page.getByRole("region", { name: "김학생 오프라인 답안 입력" });
        await expect(editor.getByRole("button", { name: "채점 미리보기" })).toBeEnabled();
        await editor.getByRole("group", { name: "1번 답안" }).getByRole("button", { name: "4" }).click();
        await editor.getByRole("textbox", { name: "2번 숫자 답안" }).fill("7");
        await editor.getByRole("button", { name: "채점 미리보기" }).click();
        await expect(editor).toContainText("미리보기 · 100/100점");
        await expect(statistics).toContainText("0.0점");
        await editor.getByRole("button", { name: "답안 확정" }).click();
        if (width === 390) {
          await expect(editor).toContainText("답안 저장 충돌");
          expect(saved()).toBe(false);
          await expect(editor.getByRole("textbox", { name: "2번 숫자 답안" })).toHaveValue("7");
          await expect(statistics).toContainText("0.0점");
          await editor.getByRole("button", { name: "채점 미리보기" }).click();
          await editor.getByRole("button", { name: "답안 확정" }).click();
        }
        await expect(editor).not.toBeVisible();
        await page.getByRole("dialog").getByRole("button", { name: "닫기", exact: true }).click();
      } else {
        await page.getByRole("button", { name: "OMR 다시 보기", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "OMR 검토", exact: true });
        await dialog.locator(".orw-list-row").filter({ hasText: "김학생" }).click();
        await dialog.getByRole("button", { name: "4", exact: true }).click();
        await dialog.getByRole("button", { name: "저장 + 재채점", exact: true }).click();
        if (width === 390) {
          await expect(page.getByText("답안 저장 충돌. 확인 후 다시 시도해 주세요.", { exact: true })).toBeVisible();
          expect(saved()).toBe(false);
          await dialog.getByRole("button", { name: "저장 + 재채점", exact: true }).click();
        }
        await expect(page.getByText("저장 + 재채점 완료: 100점", { exact: true })).toBeVisible();
        await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      }
      const results = page.getByRole("region", { name: "시험 학생별 결과", exact: true });
      await expect(results).toContainText("100");
      await expect(statistics).toContainText("40.0점");
      await expect(statistics).toContainText("100.0%");
      await scope.getByRole("button", { name: /전체 성적/ }).click();
      await expect(results).toContainText("100");
      await expect(statistics).toContainText("40.0점");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await openResults();
      await expect(results).toContainText("100");
      await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
      await expect(statistics).toContainText("40.0점");
    });
  }
}

for (const width of [390, 1366]) {
  test(`${width}px 선지 분포는 복수 응답을 표시하고 등급컷 저장 충돌과 공개 철회를 복구한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    await installApi(page, { gradingMode: "mixed", manualGradingMethod: "score", resultRows: [] });
    await page.route(`**/exams/${EXAM_ID}/lecture-assignments/`, route => route.fulfill({ json: {
      exam_id: EXAM_ID, total_selected_count: 10, assignments: [{
        lecture_id: LECTURE_ID, lecture_title: "선택 강의", pass_score: 60, selected_count: 10, roster_count: 10, sessions: [],
      }],
    } }));
    let revision = 1;
    let published = false;
    let bands: Array<{ min_score: number; label: string }> = [];
    await page.route(`**/results/admin/exams/${EXAM_ID}/choice-analysis/**`, async route => {
      const req = route.request();
      expect(new URL(req.url()).searchParams.get("lecture_id")).toBe(String(LECTURE_ID));
      if (req.method() === "PUT") {
        const body = req.postDataJSON();
        expect(body.expected_version).toBe(String(revision));
        if (revision++ === 1) return route.fulfill({ status: 409, json: { detail: "설정 변경" } });
        published = body.published;
        if (body.grade_boundaries) bands = body.grade_boundaries;
      }
      return route.fulfill({ json: { lecture_id: LECTURE_ID, max_score: 100, version: String(revision),
        items: [{ question_id: 4, question_number: 1, respondents: 10, marks: [3, 7, 0, 0, 0], blank: 2, multiple: 2, other: 0 }],
        published, grade_boundaries: bands, needs_review: false } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    await openAssessmentWorkAction(page, "results", "results");
    const open = page.getByRole("button", { name: "선지 분포와 등급컷" });
    const modal = page.getByRole("dialog", { name: "선지 분포와 등급컷" });
    await open.click();
    await expect(modal).toContainText("무응답 2 · 복수 2");
    await expect(modal).toContainText("70%");
    await modal.getByRole("button", { name: "등급컷 입력" }).click();
    await modal.getByLabel("1단계 최저점").fill("80.25");
    await modal.getByRole("checkbox", { name: "학생·보호자에게 분석 공개" }).check();
    const save = async () => {
      await modal.getByRole("button", { name: "분석 설정 저장" }).click();
      await page.getByRole("button", { name: "공개 저장", exact: true }).click();
    };
    await save();
    await modal.getByRole("button", { name: "입력을 유지하고 최신 설정 불러오기" }).click();
    await expect(modal.getByLabel("1단계 최저점")).toHaveValue("80.25");
    await save();
    await expect(modal).toBeHidden();
    expect(published).toBe(true);
    await open.click();
    await expect(modal.getByLabel("1단계 최저점")).toHaveValue("80.25");
    expect(await modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await modal.getByRole("button", { name: "저장된 분석 공개 해제" }).click();
    await page.getByRole("button", { name: "공개 해제", exact: true }).click();
    await expect(modal).toBeHidden();
    expect(published).toBe(false);
  });
  for (const initialMode of ["choice", "mixed", "auto"] as const) {
  test(`${width}px ${initialMode} 주관식 바로가기에서 확정한 점수가 강의별 문항 통계에 즉시 반영된다`, async ({ page }, testInfo) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const result = {
      enrollment_id: ENROLLMENT_ID, student_name: "김학생", result_status: "DONE",
      rank: 1, ranking_score: 30, final_score: 30, cohort_size: 1,
      lecture_title: "공통수학2 정규반", lecture_chip_label: "수2",
    };
    const conflictOnSetup = initialMode === "choice" && width === 390;
    const apiState = await installApi(page, {
      gradingMode: initialMode === "auto" ? "mixed" : initialMode, manualGradingMethod: "score",
      omrAutoApply: initialMode === "auto", resultRows: [result], conflictOnGradingSetup: conflictOnSetup,
    });
    await page.route(`**/exams/${EXAM_ID}/lecture-assignments/`, (route) => route.fulfill({ json: {
      exam_id: EXAM_ID, total_selected_count: 1, assignments: [{
        lecture_id: LECTURE_ID, lecture_title: "공통수학2 정규반", pass_score: 60,
        selected_count: 1, roster_count: 1, sessions: [],
      }],
    } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/results/**`, (route) => route.fulfill({ json: {
      results: [{ ...result, ranking_score: apiState.applied ? 70 : 30, final_score: apiState.applied ? 70 : 30 }],
    } }));
    await page.route(`**/results/admin/exams/${EXAM_ID}/questions/**`, (route) => route.fulfill({ json: [{
      question_id: QUESTION_IDS[1], question_number: 2, attempts: 1,
      correct: apiState.applied ? 1 : 0, accuracy: apiState.applied ? 1 : 0,
      avg_score: apiState.applied ? 60 : 20, max_score: 60,
    }] }));
    const openResults = async () => {
      await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
      await openAssessmentWorkAction(page, "results", "results");
    };
    await openResults();
    const entry = page.getByRole("region", { name: "주관식·서술형 채점 안내" });
    const gradingGuide = entry.locator("summary").filter({ hasText: "채점 안내" });
    const explanation = entry.getByText("문항별 점수를 입력하면 정답률을 계산합니다.", { exact: false });
    await expect(gradingGuide).toBeVisible();
    await expect(explanation).toBeHidden();
    await gradingGuide.click();
    await expect(explanation).toBeVisible();
    await gradingGuide.click();
    if (initialMode === "choice") {
      await expect(entry).toContainText("서술형 1문항 · 채점 설정 필요");
      await entry.getByRole("button", { name: "서술형 채점 켜고 입력하기" }).click();
      if (conflictOnSetup) {
        await expect(entry.getByRole("alert")).toContainText("다른 화면에서 설정이 바뀌었습니다.");
        await entry.getByRole("button", { name: "서술형 채점 켜고 입력하기" }).click();
      }
      await expect.poll(() => apiState.examPatches).toContainEqual({
        grading_mode: "mixed", manual_grading_method: "score", choice_question_count: 1,
      });
    }
    await entry.getByRole("button", { name: "주관식·서술형 입력하기" }).click();
    if (initialMode === "auto") {
      await expect(entry).toContainText("자동 확정");
      expect(apiState.examPatches).toEqual([]);
    }
    const grid = page.getByRole("region", { name: "혼합 채점 워크스페이스", exact: true });
    await expect(grid.locator("..")).toBeFocused();
    await page.getByRole("group", { name: "성적 조회 강의 필터" }).getByRole("button", { name: /공통수학2 정규반/ }).click();
    await entry.getByRole("button", { name: "문항별 정답률 보기" }).click();
    const statistics = page.locator("details").filter({ has: page.locator("summary", { hasText: "전체 문항 통계 보기" }) });
    await expect(statistics).toHaveAttribute("open", "");
    await expect(statistics).toContainText("20.0점");
    await entry.screenshot({ path: testInfo.outputPath(`subjective-entry-${width}.png`) });
    const score = grid.getByRole("spinbutton", { name: /60점 만점 점수/ });
    await score.fill("60");
    await page.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await expect(statistics).toContainText("20.0점");
    apiState.failNextManualApply();
    await page.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect(page.getByText("manual grading version conflict", { exact: true })).toBeVisible();
    await expect(score).toHaveValue("60");
    await expect(statistics).toContainText("20.0점");
    await page.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect(statistics).toContainText("60.0점");
    await expect(statistics).toContainText("100.0%");
    await expect(page.getByRole("region", { name: "시험 학생별 결과", exact: true })).toContainText("70");
    await statistics.screenshot({ path: testInfo.outputPath(`subjective-statistics-${width}.png`) });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await openResults();
    await expect(score).toHaveValue("60");
    await entry.getByRole("button", { name: "문항별 정답률 보기" }).click();
    await expect(statistics).toContainText("60.0점");
  });
  }
}

test("서술형 채점 활성화 응답이 늦어도 이동한 시험의 포커스를 가져오지 않는다", async ({ page }) => {
  test.skip(!isLocalBase(BASE), "Local route-mock spec.");
  const apiState = await installApi(page, { gradingMode: "choice", manualGradingMethod: "score" });
  const nextExamId = EXAM_ID + 1;
  await page.route(`**/results/admin/sessions/${SESSION_ID}/exams/`, (route) => route.fulfill({ json: [
    { exam_id: EXAM_ID, title: "7월 진단평가", display_order: 0 },
    { exam_id: nextExamId, title: "다음 서술형 시험", display_order: 1 },
  ] }));
  await page.route(`**/exams/${nextExamId}/`, (route) => route.fulfill({ json: {
    id: nextExamId, title: "다음 서술형 시험", exam_type: "regular", subject: "MATH",
    session_ids: [SESSION_ID], grading_mode: "written", manual_grading_method: "score",
    max_score: 100, pass_score: 60, is_active: true, updated_at: "2026-07-30T09:00:00+09:00",
  } }));
  await page.route(`**/exams/${nextExamId}/questions/`, (route) => route.fulfill({ json: [] }));
  await page.route(`**/results/admin/exams/${nextExamId}/manual-grading/`, (route) => route.fulfill({ json: {
    exam_id: nextExamId, exam_title: "다음 서술형 시험", grading_mode: "written", manual_grading_method: "score",
    has_manual_questions: false, exam_max_score: 100, question_score_total: 0, score_adjustment_total: 0,
    questions: [], rows: [],
  } }));
  await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}&examTab=results`);
  const release = apiState.holdNextGradingSetup();
  await page.getByRole("button", { name: "서술형 채점 켜고 입력하기" }).click();
  await expect.poll(() => apiState.examPatches.length).toBe(1);
  await page.getByRole("button", { name: /다음 서술형 시험 만점/ }).click();
  await expect(page).toHaveURL(new RegExp(`examId=${nextExamId}`));
  await expect(page.getByRole("heading", { name: "다음 서술형 시험", exact: true })).toBeVisible();
  await openAssessmentWorkAction(page, "results", "results");
  await expect(page.getByTestId("assessment-action-results")).toHaveAttribute("aria-pressed", "true");
  const currentAction = page.getByRole("button", { name: "문항별 정답률 보기", exact: true });
  await currentAction.focus();
  const response = page.waitForResponse((res) => res.url().endsWith(`/exams/${EXAM_ID}/`) && res.request().method() === "PATCH");
  release();
  await response;
  // Let cache invalidation and the queued animation frame finish before asserting focus.
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(currentAction).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`examId=${nextExamId}`));
});

test("서술형 문항이 없으면 채점 화면에서 실제 문항 설정으로 이동한다", async ({ page }) => {
  test.skip(!isLocalBase(BASE), "Local route-mock spec.");
  await installApi(page, { gradingMode: "choice", hasQuestions: false });
  await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
  await openAssessmentWorkAction(page, "results", "results");
  const entry = page.getByRole("region", { name: "주관식·서술형 채점 안내" });
  await expect(entry).toContainText("등록된 주관식·서술형 문항이 없습니다.");
  await entry.getByRole("button", { name: "문항·답안 설정하기" }).click();
  await expect(page.getByTestId("assessment-action-answers")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "문항·답안 준비", exact: true })).toBeVisible();
});

async function openGradingWithExcel(page: Page, method: "score" | "correctness") {
  const apiState = await installApi(page, { manualGradingMethod: method, initialStates: ["incorrect", "incorrect"] });
  await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}&examTab=results`);
  const grid = page.locator("[data-manual-grading-workspace]");
  const row = grid.locator("tbody tr").filter({ hasText: "김학생" });
  const excel = page.getByRole("region", { name: "엑셀로 채점 결과 넣기", exact: true });
  const toggle = page.locator("summary").filter({ hasText: "엑셀로 채점 결과 넣기" });
  await expect(toggle).toBeVisible({ timeout: 45_000 });
  await expect(excel).toBeHidden();
  await toggle.click();
  await excel.locator('input[type="file"]').setInputFiles({
    name: "문항별채점.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from("synthetic backend-owned result import fixture"),
  });
  const apply = excel.getByRole("button", { name: "1명 결과 반영", exact: true });
  await expect(apply).toBeVisible();
  return { apiState, grid, row, excel, apply };
}

for (const width of [390, 1366]) {
  test(`@excel-draft-consumer ${width}px 미확정 점수는 엑셀 반영을 막고 확정 후에만 갱신한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const { apiState, grid, row, excel, apply } = await openGradingWithExcel(page, "score");
    const firstScore = row.getByRole("spinbutton", { name: /40점 만점 점수/ });
    await firstScore.fill("35");
    await apply.click();
    await expect(excel.getByRole("alert")).toContainText(/직접 채점|확정|저장/);
    expect(apiState.excelApplyStates).toHaveLength(0);
    await expect(firstScore).toHaveValue("35");
    await grid.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await grid.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect.poll(() => apiState.manualSheetGetEvents.some((event) => event.applied)).toBe(true);
    const releaseExcel = apiState.holdNextExcelApply();
    await apply.click();
    await expect.poll(() => apiState.excelApplyStates.length).toBe(1);
    expect(apiState.excelApplyStates[0]).toEqual([35, 20]);
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(true);
    await row.locator('input[type="number"]').first().evaluate((element) => (element as HTMLInputElement).focus());
    await expect(row.locator('input[type="number"]').first()).not.toBeFocused();
    releaseExcel();
    await expect(excel).toContainText("채점 결과를 반영했습니다");
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(false);
    await expect(firstScore).toHaveValue("0");
    await expect(row.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("60");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(grid).toBeVisible({ timeout: 45_000 });
    await expect(firstScore).toHaveValue("0");
    await expect(row.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("60");
    expect(apiState.excelApplyStates).toHaveLength(1);
  });

  test(`@excel-draft-consumer ${width}px 정오 저장이 끝난 다음 엑셀을 반영하고 편집 잠금을 해제한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const { apiState, grid, row, excel, apply } = await openGradingWithExcel(page, "correctness");
    const releaseManual = apiState.holdNextManualApply();
    await row.locator("[data-manual-grade-cell]").first().press("o");
    await expect.poll(() => apiState.postedRows.length).toBe(1);
    const releaseExcel = apiState.holdNextExcelApply();
    await apply.click();
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(true);
    expect(apiState.excelApplyStates).toHaveLength(0);
    releaseManual();
    await expect.poll(() => apiState.excelApplyStates.length).toBe(1);
    expect(apiState.excelApplyStates[0]).toEqual([40, 0]);
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(true);
    releaseExcel();
    await expect(excel).toContainText("채점 결과를 반영했습니다");
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(false);
    await expect(row.locator("[data-manual-grade-cell]").nth(0)).toHaveText("X");
    await expect(row.locator("[data-manual-grade-cell]").nth(1)).toHaveText("O");
    expect(apiState.postedRows).toHaveLength(1);
  });

  test(`@excel-draft-consumer ${width}px 실패한 정오 초안은 엑셀로 덮지 않고 재시도 뒤 반영한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const { apiState, grid, row, excel, apply } = await openGradingWithExcel(page, "correctness");
    apiState.failNextManualApply();
    await row.locator("[data-manual-grade-cell]").first().press("o");
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장 실패");
    await apply.click();
    await expect(excel.getByRole("alert")).toContainText(/직접 채점|재시도|저장/);
    expect(apiState.excelApplyStates).toHaveLength(0);
    expect(apiState.postedRows).toHaveLength(1);
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(false);
    await expect(row.locator("[data-manual-grade-cell]").first()).toHaveText("O");
    await row.getByRole("button", { name: "김학생 자동 저장 재시도" }).click();
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    await apply.click();
    await expect(excel).toContainText("채점 결과를 반영했습니다");
    expect(apiState.excelApplyStates).toEqual([[40, 0]]);
    expect(apiState.postedRows).toHaveLength(2);
    await expect(row.locator("[data-manual-grade-cell]").nth(0)).toHaveText("X");
    await expect(row.locator("[data-manual-grade-cell]").nth(1)).toHaveText("O");
  });

  test(`@excel-draft-consumer ${width}px 엑셀 반영 중 같은 시험에 재진입해도 잠금을 유지한다`, async ({ page }) => {
    test.skip(!isLocalBase(BASE), "Local route-mock spec.");
    await page.setViewportSize({ width, height: 900 });
    const { apiState, grid, row, apply } = await openGradingWithExcel(page, "score");
    const releaseExcel = apiState.holdNextExcelApply();
    await apply.click();
    await expect.poll(() => apiState.excelApplyStates.length).toBe(1);
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(grid).toHaveCount(0);
    await openAssessmentWorkAction(page, "results", "results");
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(true);
    await expect(page.getByRole("status").filter({ hasText: "수동 채점 저장과 엑셀 반영" })).toBeVisible();
    const firstInput = row.locator('input[type="number"]').first();
    await firstInput.evaluate((element) => (element as HTMLInputElement).focus());
    await expect(firstInput).not.toBeFocused();
    releaseExcel();
    await expect.poll(() => grid.evaluate((element) => Boolean(element.closest("[inert]")))).toBe(false);
    const firstScore = row.getByRole("spinbutton", { name: /40점 만점 점수/ });
    await expect(firstScore).toHaveValue("0");
    await expect(row.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("60");
    await firstScore.fill("25");
    await expect(firstScore).toHaveValue("25");
    expect(apiState.excelApplyStates).toHaveLength(1);
  });
}

test("온라인 서술형 답안을 모바일과 데스크톱에서 열고 점수를 입력한다", async ({ page }) => {
  test.skip(!isLocalBase(BASE), "Local route-mock spec.");
  const studentName = "QA online-written-submission-20261021 자녀 1";
  const answer = "첫 번째 줄에서 풀이의 근거를 설명합니다.\n두 번째 줄에서 계산 과정과 결론을 충분히 길게 작성합니다.";
  await installApi(page, {
    gradingMode: "mixed", manualGradingMethod: "score", onlineWrittenAnswer: answer, studentName,
    resultRows: [{
      enrollment_id: ENROLLMENT_ID, student_name: studentName, result_status: "DONE",
      rank: 1, ranking_score: 40, final_score: 40, cohort_size: 1, achievement: "FAIL",
      lecture_title: "공통수학2 정규반", lecture_chip_label: "수2",
    }],
  });
  for (const width of [390, 1100, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    await openAssessmentWorkAction(page, "results", "results");
    const results = page.getByRole("region", { name: "시험 학생별 결과", exact: true });
    await expect(results.getByRole(width === 390 ? "button" : "row").filter({ hasText: studentName })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: studentName })).toHaveCount(width === 390 ? 1 : 2);
    const row = page.getByRole("region", { name: "혼합 채점 워크스페이스", exact: true })
      .getByRole("row").filter({ hasText: studentName });
    await expect(row).toHaveCount(1);
    const summary = row.locator("summary").filter({ hasText: "학생 답안" });
    await summary.evaluate((element) => element.scrollIntoView({ block: "center", inline: "center" }));
    await expect.poll(() => summary.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = range.getBoundingClientRect();
      return rect.width > 0 && [rect.left + 1, rect.right - 1].every((x) =>
        element.contains(document.elementFromPoint(x, rect.top + rect.height / 2)));
    })).toBe(true);
    await summary.click();
    await expect(row.locator("details[open] div")).toHaveText(answer);
    await row.getByRole("spinbutton", { name: /60점 만점 점수/ }).fill("35");
    await expect(row.getByRole("spinbutton", { name: /60점 만점 점수/ })).toHaveValue("35");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

if (process.env.GUIDE_MEDIA_CAPTURE === "1") {
  test("@guide-recording 시험 문항별 직접 채점", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "manual-grading", title: "시험 문항별 직접 채점", topics: ["admin/grade-exam"] });
    const state = await installApi(page);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
    const tab = page.getByTestId("assessment-step-results");
    await recording.screen("대상 시험 확인", "해당 차시에서 채점할 시험을 확인하고 채점·결과를 엽니다.", tab);
    await openAssessmentWorkAction(page, "results", "results");
    const row = page.getByRole("row").filter({ hasText: "김학생" });
    const cells = row.locator("[data-manual-grade-cell]");
    await expect(cells).toHaveCount(2);
    await recording.screen("학생과 문항 확인", "대상 학생 행에서 문항별 정오를 입력합니다. 이 예시는 정오 방식이며 점수 방식은 배점 안에서 점수를 입력합니다.", row);
    await cells.nth(0).press("o");
    await recording.screen("미입력 문항 확인", "정답은 O, 오답은 X로 입력합니다. 빈칸이 남아 있으면 미저장 안내를 확인하고 행을 완성합니다.", page.getByRole("status", { name: "정오 자동 저장 상태" }));
    await cells.nth(1).press("x");
    const saved = page.getByRole("status", { name: "정오 자동 저장 상태" });
    await expect(saved).toContainText("저장됨");
    await recording.screen("저장됨 확인", "입력 뒤 저장됨 표시를 확인합니다. 저장 중에는 화면을 닫지 않습니다.", saved);
    await expect.poll(() => state.postedRows.length).toBe(1);
    await page.reload();
    await openAssessmentWorkAction(page, "results", "results");
    await expect(row.getByRole("button", { name: "O" })).toHaveCount(1);
    await expect(row.getByRole("button", { name: "X" })).toHaveCount(1);
    await recording.screen("다시 열어 결과 확인", "시험을 다시 열어 학생의 문항별 결과가 유지되는지 확인합니다.", row);
    await recording.finish();
  });
}

function isLocalBase(value: string): boolean {
  try {
    return ["127.0.0.1", "localhost"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

function fakeJwt(): string {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
  })).toString("base64url");
  return `e30.${payload}.manual-grading`;
}

type GradeState = "correct" | "incorrect" | "review" | null;

async function chooseExamHeaderAction(
  page: Page,
  action: "정오표 작성" | "문항별 점수 입력" | "OMR 검토" | "시험 설정",
) {
  const trigger = page.getByRole("button", {
    name: "7월 진단평가 작업 선택",
  });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const menu = page.getByRole("menu", {
    name: "7월 진단평가 작업 선택",
  });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: new RegExp(`^${action}`) }).click();
}

function contrastRatio(foreground: string, background: string): number {
  const channels = (value: string): number[] => {
    const match = value.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    if (match == null) throw new Error(`Unsupported computed color: ${value}`);
    return match.slice(1, 4).map(Number);
  };
  const luminance = (value: string): number => {
    const linear = channels(value).map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const light = Math.max(luminance(foreground), luminance(background));
  const dark = Math.min(luminance(foreground), luminance(background));
  return (light + 0.05) / (dark + 0.05);
}

type InstallApiOptions = {
  workbookToken?: string;
  answerKeyScenario?: {
    answers: Record<string, string> | null;
    questions?: Array<{ id: number; number: number; score: number; question_kind: "choice" | "essay" }>;
    omrDefaultsGate?: Promise<void>;
    score: number;
    reads: number;
    writes: Array<Record<string, string>>;
    methods?: string[];
    scoresAtRegrade?: number[];
    recalculations?: number;
    scorePatches?: number;
    failNextWrite?: boolean;
    failReads: boolean;
    readGate?: Promise<void>;
    needsReview?: Array<{ submission_id: number; detail: string }>;
  };
  examType?: "regular" | "template";
  gradingMode?: "choice" | "written" | "mixed";
  manualGradingMethod?: "correctness" | "score";
  validateScoreBounds?: boolean;
  editable?: boolean;
  hasQuestions?: boolean;
  initialStates?: [GradeState, GradeState];
  segmentationStatus?: "none" | "review_required" | "ready";
  segmentationEngine?: string;
  segmentationCropAdjustable?: boolean;
  segmentationWarnings?: { id: number; approved: boolean };
  previewUnavailable?: boolean;
  sheetSize?: {
    students: number;
    questions: number;
  };
  resultRows?: Array<Record<string, unknown>>;
  submissionRows?: Array<Record<string, unknown>>;
  omrBatches?: Array<Record<string, unknown>>;
  examCloseAt?: string | null;
  failFirstRotateRescan?: boolean;
  onlineWrittenAnswer?: string;
  studentName?: string;
  conflictOnGradingSetup?: boolean;
  objectiveStatus?: "omr_pending" | "omr_restore" | "omr_review_required" | "omr_processing";
  /** Beta OMR 교사 채점란에서 읽은 서술형(QUESTION_IDS[1]) 점수 제안 */
  omrEssayScore?: { status: "ok" | "out_of_range" | "needs_check"; score: number | null };
  omrAutoApply?: boolean;
};

async function installApi(page: Page, options: InstallApiOptions = {}) {
  let applied = false;
  let hasQuestions = options.hasQuestions ?? true;
  let manualSheetGetCount = 0;
  const postedRows: unknown[] = [];
  const offlineAnswerWrites: Array<{ answers: Record<string, string>; apply: boolean; preview_token?: string }> = [];
  let offlineAnswers: Record<string, string> | null = null;
  const persistedQuestionScores: Record<string, number> = {};
  const examPatches: unknown[] = [];
  const manualEditGetIds: number[] = [];
  const manualEditBodies: unknown[] = [];
  const confirmedEnrollmentBySubmission = new Map<number, number>();
  let inventoryPresignCount = 0;
  let previewRequestCount = 0;
  let manualEditPostCount = 0;
  const rotateRescanBodies: Array<Record<string, unknown>> = [];
  let failNextPreview = false;
  let failNextManualApply = false;
  let failManualSheetGetAfterPostCount: number | null = null;
  let nextManualApplyDelayMs = 0;
  let nextManualApplyGate: Promise<void> | null = null;
  let nextGradingSetupGate: Promise<void> | null = null;
  let nextExcelApplyGate: Promise<void> | null = null;
  const excelApplyStates: number[][] = [];
  const manualSheetGetEvents: Array<{ applied: boolean; failureArmed: boolean }> = [];
  let gradingMode = options.gradingMode ?? "written";
  let manualGradingMethod =
    options.manualGradingMethod ?? "correctness";
  const editable = options.editable ?? true;
  const initialStates = options.initialStates ?? [null, null];
  const questionEditable = () => [
    editable && gradingMode === "written",
    editable && gradingMode !== "choice",
  ] as const;

  type PersistedCell = {
    answer?: string;
    editable: boolean;
    entry_method: "correctness" | "score" | "omr";
    state: GradeState;
    score: number | null;
    include_in_wrong_note: boolean;
  };
  type PersistedRow = {
    expectedVersion: string | null;
    isNotSubmitted: boolean;
    cells: Record<string, PersistedCell>;
  };
  const persistedRows = new Map<number, PersistedRow>();
  let conflictOnGradingSetup = options.conflictOnGradingSetup ?? false;
  let examUpdatedAt = "2026-07-30T09:00:00+09:00";
  const ensurePersistedRow = (
    enrollmentId: number,
    studentIndex = 0,
    questionCount = options.sheetSize?.questions ?? QUESTION_IDS.length,
  ): PersistedRow => {
    const current = persistedRows.get(enrollmentId);
    if (current) return current;
    const cells = Object.fromEntries(
      Array.from({ length: questionCount }, (_, questionIndex) => {
        const questionId = QUESTION_IDS[0] + questionIndex;
        const state = studentIndex === 0 && questionIndex < initialStates.length
          ? initialStates[questionIndex]
          : null;
        const maxScore = options.sheetSize ? 100 / questionCount : questionIndex === 0 ? 40 : 60;
        const isEditable = options.sheetSize
          ? editable && gradingMode !== "choice"
          : questionEditable()[questionIndex] ?? (editable && gradingMode !== "choice");
        return [String(questionId), {
          ...(questionIndex === 1 && options.onlineWrittenAnswer
            ? { answer: options.onlineWrittenAnswer } : {}),
          editable: isEditable,
          entry_method: isEditable ? manualGradingMethod : "omr",
          state,
          score: manualGradingMethod === "score"
            ? questionIndex === 0 ? 10 : options.omrEssayScore ? null : 20
            : state === "correct" ? maxScore : 0,
          include_in_wrong_note: state === "review",
        } satisfies PersistedCell];
      }),
    );
    const created = {
      expectedVersion: null,
      isNotSubmitted: options.resultRows?.some((row) => row.enrollment_id === enrollmentId && row.result_status === "NOT_SUBMITTED") ?? false,
      cells,
    };
    persistedRows.set(enrollmentId, created);
    return created;
  };

  const tenant = options.workbookToken ? "jeongseongwon-lab" : "hakwonplus";
  await page.addInitScript(({ token, tenant }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "manual-grading-refresh");
    localStorage.setItem("tenant_code", tenant);
    sessionStorage.setItem("tenantCode", tenant);
  }, { token: options.workbookToken ?? fakeJwt(), tenant });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });

    if (method === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/core/program/") {
      await json({
        tenantCode: tenant,
        display_name: "Academy",
        is_active: true,
        ui_config: {},
        feature_flags: {},
      });
      return;
    }
    if (path === "/core/me/") {
      await json({
        id: 1,
        username: "manual-grading-admin",
        name: "채점 관리자",
        is_staff: true,
        is_superuser: false,
        tenantRole: "admin",
        must_change_password: false,
      });
      return;
    }
    if (path === `/lectures/lectures/${LECTURE_ID}/`) {
      await json({
        id: LECTURE_ID,
        title: "공통수학2 정규반",
        name: "공통수학2 정규반",
        subject: "MATH",
        color: "#2563eb",
        chip_label: "수2",
        is_active: true,
      });
      return;
    }
    if (path === "/lectures/lectures/") {
      await json({
        count: 1,
        results: [{
          id: LECTURE_ID,
          title: "공통수학2 정규반",
          name: "공통수학2 정규반",
          subject: "MATH",
          color: "#2563eb",
          chip_label: "수2",
          is_active: true,
        }],
      });
      return;
    }
    if (path === `/lectures/sessions/${SESSION_ID}/`) {
      await json({
        id: SESSION_ID,
        lecture: LECTURE_ID,
        order: 1,
        regular_order: 1,
        title: "1차시",
        display_label: "1차시",
        date: "2026-07-30",
        lecture_title: "공통수학2 정규반",
        lecture_color: "#2563eb",
        lecture_chip_label: "수2",
      });
      return;
    }
    if (path === "/lectures/sessions/") {
      await json({
        count: 1,
        results: [{
          id: SESSION_ID,
          lecture: LECTURE_ID,
          order: 1,
          regular_order: 1,
          title: "1차시",
          display_label: "1차시",
          date: "2026-07-30",
        }],
      });
      return;
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/exams/`) {
      await json([{
        exam_id: EXAM_ID,
        title: "7월 진단평가",
        open_at: null,
        close_at: options.examCloseAt ?? null,
        allow_retake: false,
        max_attempts: 1,
        display_order: 0,
      }]);
      return;
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/exams/summary/`) {
      await json({
        session_id: SESSION_ID,
        exams: [{
          exam_id: EXAM_ID,
          max_score: 100,
          pass_score: 60,
          participant_count: applied ? 1 : 0,
        }],
      });
      return;
    }
    if (path === "/homework/policies/" || path === "/homeworks/") {
      await json({ count: 0, results: [] });
      return;
    }
    if (path === `/exams/${EXAM_ID}/` || (options.answerKeyScenario && path === `/exams/${EXAM_ID}/structure/ensure/`)) {
      if (method === "PATCH") {
        const body = request.postDataJSON() as {
          grading_mode?: "choice" | "written" | "mixed";
          manual_grading_method?: "correctness" | "score";
        };
        examPatches.push(body);
        if (body.grading_mode && nextGradingSetupGate) {
          const gate = nextGradingSetupGate;
          nextGradingSetupGate = null;
          await gate;
        }
        if (options.conflictOnGradingSetup && body.grading_mode) {
          if (conflictOnGradingSetup) {
            conflictOnGradingSetup = false;
            examUpdatedAt = "2026-07-30T09:01:00+09:00";
            await json({ code: "stale_resource" }, 409);
            return;
          }
          if (request.headers()["x-expected-updated-at"] !== examUpdatedAt) {
            await json({ code: "stale_resource" }, 409);
            return;
          }
        }
        gradingMode = body.grading_mode ?? gradingMode;
        manualGradingMethod =
          body.manual_grading_method ?? manualGradingMethod;
        for (const row of persistedRows.values()) {
          Object.entries(row.cells).forEach(([questionId, cell]) => {
            cell.editable = questionEditable()[Number(questionId) - QUESTION_IDS[0]] ?? false;
            cell.entry_method = cell.editable ? manualGradingMethod : "omr";
          });
        }
      }
      await json({
        id: EXAM_ID,
        title: "7월 진단평가",
        session_ids: [SESSION_ID],
        description: "답변형 정오 입력 검증",
        subject: options.answerKeyScenario?.questions ? "국어" : "MATH",
        exam_type: options.examType ?? "regular",
        is_active: true,
        allow_retake: false,
        max_attempts: 1,
        pass_score: 60,
        max_score: 100,
        grading_mode: options.omrAutoApply ? "choice" : gradingMode,
        manual_grading_method: options.omrAutoApply ? "correctness" : manualGradingMethod,
        choice_question_count: options.answerKeyScenario?.questions?.filter(({ question_kind }) => question_kind === "choice").length
          ?? (options.answerKeyScenario ? 2 : 0),
        segmentation_status: options.segmentationWarnings?.approved ? "ready" : options.segmentationStatus ?? "ready",
        source_filename: (options.segmentationStatus ?? "ready") === "ready" ? "july.pdf" : "",
        display_order: 0,
        open_at: null,
        close_at: options.examCloseAt ?? null,
        template_exam_id: null,
        structure_owner_id: EXAM_ID,
        can_edit_structure: true,
        answer_visibility: "hidden",
        created_at: "2026-07-30T09:00:00+09:00",
        updated_at: examUpdatedAt,
      });
      return;
    }
    if (path === `/exams/${EXAM_ID}/assets/`) {
      await json(method === "POST" ? {
        id: 3001,
        exam: EXAM_ID,
        asset_type: "omr_sheet",
        file_key: "fixtures/answer-sheet.pptx",
        file_type: "application/octet-stream",
        file_size: 20,
      } : []);
      return;
    }
    if (path === `/submissions/submissions/exams/${EXAM_ID}/` && method === "GET") {
      const rows = options.submissionRows ?? [];
      if (url.searchParams.get("review_issues") === "1") {
        await json({ items: rows.filter((row) => row.status !== "done"), total: rows.filter((row) => row.status !== "done").length, next_cursor: null });
      } else {
        await json(rows);
      }
      return;
    }
    if (path === `/submissions/submissions/exams/${EXAM_ID}/candidates/` && method === "GET") {
      const candidates = [{
        enrollment_id: ENROLLMENT_ID,
        student_name: "박서연",
        student_phone_last4: "3333",
        parent_phone_last4: "2222",
        lecture_title: "공통수학2 정규반",
        lecture_color: "#2563eb",
        lecture_chip_label: "수2",
        already_matched: false,
      }];
      await json(url.searchParams.has("session_id") ? { session_id: SESSION_ID, candidates } : candidates);
      return;
    }
    if (path === "/submissions/submissions/omr/batches/" && method === "GET") {
      await json(options.omrBatches ?? []);
      return;
    }
    if (path === "/storage/inventory/presign/" && method === "POST") {
      inventoryPresignCount += 1;
      await json({ detail: "submission 파일은 inventory presign 대상이 아닙니다." }, 404);
      return;
    }
    const previewMatch = path.match(/^\/submissions\/submissions\/(\d+)\/preview\/$/);
    if (previewMatch && method === "GET") {
      previewRequestCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (failNextPreview) {
        failNextPreview = false;
        await json({ detail: "preview unavailable" }, 404);
        return;
      }
      await json({ url: `${BASE}/favicon.svg?submission=${previewMatch[1]}` });
      return;
    }
    const manualEditMatch = path.match(/^\/submissions\/submissions\/(\d+)\/manual-edit\/$/);
    if (manualEditMatch) {
      const submissionId = Number(manualEditMatch[1]);
      if (method === "POST") {
        const payload = request.postDataJSON() as {
          identifier?: { enrollment_id?: number } | null;
        };
        manualEditPostCount += 1;
        manualEditBodies.push(payload);
        const enrollmentId = Number(payload.identifier?.enrollment_id);
        if (Number.isFinite(enrollmentId) && enrollmentId > 0) {
          confirmedEnrollmentBySubmission.set(submissionId, enrollmentId);
          const row = options.submissionRows?.find(
            (candidate) => Number(candidate.id) === submissionId,
          );
          if (row) {
            Object.assign(row, {
              enrollment_id: enrollmentId,
              student_name: "박서연",
              status: "done",
              score: 100,
              manual_review_required: false,
              detail_manual_review_required: false,
              manual_review_reasons: [],
              identifier_status: "matched",
            });
          }
        }
        await json({
          submission_id: submissionId,
          status: "done",
          score: 100,
          enrollment_id: confirmedEnrollmentBySubmission.get(submissionId) ?? null,
        });
        return;
      }
      manualEditGetIds.push(submissionId);
      const selectedRow = options.submissionRows?.find(
        (row) => Number(row.id) === submissionId,
      );
      const confirmedEnrollmentId = confirmedEnrollmentBySubmission.get(submissionId);
      const needsIdentification =
        submissionId === NOID_SUBMISSION_ID && confirmedEnrollmentId == null;
      const manualReviewRequired = Boolean(
        selectedRow?.detail_manual_review_required ??
          selectedRow?.manual_review_required ??
          needsIdentification,
      );
      const scanSvg = encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="white"/><text x="40" y="70" font-size="38">OMR scan</text><circle cx="220" cy="240" r="24" fill="#1d4ed8"/></svg>',
      );
      await json({
        submission_id: submissionId,
        submission_status: String(
          selectedRow?.status ?? (needsIdentification ? "needs_identification" : "done"),
        ),
        enrollment_id: needsIdentification
          ? null
          : confirmedEnrollmentId ?? Number(
              selectedRow?.detail_enrollment_id ??
                selectedRow?.enrollment_id ??
                ENROLLMENT_ID,
            ),
        target_type: "exam",
        target_id: EXAM_ID,
        identifier: null,
        answers: selectedRow?.status === "dispatched" ? [] : [{
          question_id: QUESTION_IDS[0],
          question_no: 1,
          answer: "2",
          omr: {
            marking: "blank",
            confidence: 0,
            status: "review",
            rect: { x: 150, y: 180, w: 180, h: 120 },
            bubble_rects: [{ label: "2", x: 196, y: 216, w: 48, h: 48 }],
          },
        }],
        scan_image_url: `data:image/svg+xml,${scanSvg}`,
        original_scan_image_url: selectedRow?.original_only ? "" : `data:image/svg+xml,${scanSvg}`,
        scan_image_is_aligned: !selectedRow?.original_only,
        scan_image_size: { width: 800, height: 600 },
        meta: {
          identifier_status: String(
            selectedRow?.identifier_status ?? (needsIdentification ? "missing" : "matched"),
          ),
          manual_review: {
            required: manualReviewRequired,
            reasons: Array.isArray(selectedRow?.manual_review_reasons)
              ? selectedRow.manual_review_reasons
              : needsIdentification
                ? ["ANSWER_SCORE_AMBIGUOUS"]
                : [],
          },
        },
        duplicate_siblings: [],
      });
      return;
    }
    const rotateRescanMatch = path.match(/^\/submissions\/submissions\/(\d+)\/rotate-rescan\/$/);
    if (rotateRescanMatch && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      rotateRescanBodies.push(payload);
      if (options.failFirstRotateRescan && rotateRescanBodies.length === 1) {
        await json({ detail: "synthetic rotate response timeout" }, 504);
        return;
      }
      const sourceId = Number(rotateRescanMatch[1]);
      const submissionId = sourceId + 10_000;
      const source = options.submissionRows?.find((row) => row.id === sourceId);
      if (source) {
        options.submissionRows?.unshift({ ...source, id: submissionId, status: "dispatched", score: null });
      }
      await json({
        submission_id: submissionId,
        status: "dispatched",
        rotation_degrees: payload.rotation_degrees,
        created: true,
      }, 201);
      return;
    }
    if (path === `/exams/${EXAM_ID}/questions/init/` && method === "POST") {
      hasQuestions = true;
      await json(QUESTION_IDS.map((id, index) => ({
        id,
        sheet: 1,
        number: index + 1,
        question_kind: "choice",
        score: index === 0 ? 40 : 60,
      })));
      return;
    }
    if (path === `/exams/${EXAM_ID}/segmentation-review/`) {
      const previewSvg = encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="white"/><text x="60" y="100" font-size="48">3. Ymath 문제</text><path d="M60 180H740M60 300H740M60 420H740" stroke="black" stroke-width="8"/><text x="60" y="650" font-size="44" fill="#dc2626">선생님 원본 해설</text></svg>',
      );
      const sourceAttachmentSvg = encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="white"/><text x="60" y="100" font-size="48">삽입 그림 원본</text><text x="60" y="220" font-size="36" fill="#dc2626">교직원 직접 확인</text></svg>',
      );
      const mixedPair = options.segmentationWarnings?.id === 3004;
      await json({
        exam_id: EXAM_ID,
        status: "review_required",
        source_filename: "ymath-teacher.hwp",
        paired_source_status: "partial",
        ...(options.segmentationWarnings ? {
          grading_mode: options.segmentationWarnings.id >= 3003 ? "mixed"
            : options.segmentationWarnings.id === 3002 ? "choice" : "written",
          choice_question_count: mixedPair ? 2 : 1,
          ambiguous_question_numbers: [3, 3],
          source_issues: ["missing_question_numbers", "unmatched_answer_numbers",
            "unmatched_teacher_explanation_numbers", "question_image_quality"],
          missing_question_numbers: [2, 1, 2],
          unmatched_answer_numbers: [4],
          unmatched_teacher_explanation_numbers: [5],
          requires_segmentation_acknowledgement: true,
        } : { source_issues: ["answer_coverage_incomplete"] }),
        answer_source_requested: true,
        explanation_source_requested: true,
        items: (mixedPair ? [1, 2] : [3]).map((number, index) => ({
          id: (options.segmentationWarnings?.id ?? 3001) + index,
          ...(options.segmentationWarnings ? {
            quality_flags: options.segmentationWarnings.id === 3001
              ? ["question_overlap", "figure_clipped", "choices_clipped"] : ["image_missing"],
          } : {}),
          position: index + 1,
          number,
          detected_number: number,
          page_index: 2,
          included: true,
          engine: options.segmentationEngine ?? "hwp_endnote",
          problem_crop_ratio: mixedPair || options.segmentationCropAdjustable === false ? 1 : 0.3,
          crop_adjustable: options.segmentationCropAdjustable ?? true,
          problem_image_url: `data:image/svg+xml,${previewSvg}`,
          explanation_text: "",
          explanation_image_url: options.previewUnavailable ? "" : `data:image/svg+xml,${previewSvg}`,
          source_render_mode: "source_content_reconstruction",
          source_attachment_image_url: `data:image/svg+xml,${sourceAttachmentSvg}`,
          source_attachment_requires_review: true,
          has_teacher_explanation: true,
          answer: "4",
          answer_source_image_url: `data:image/svg+xml,${sourceAttachmentSvg}`,
          answer_missing: false,
          explanation_missing: false,
        })),
      });
      return;
    }
    const allocationQuestions = options.answerKeyScenario?.questions;
    if (allocationQuestions) {
      if (path === `/exams/${EXAM_ID}/omr/defaults/`) {
        await options.answerKeyScenario?.omrDefaultsGate;
        const choiceNumbers = allocationQuestions.filter(({ question_kind }) => question_kind === "choice").map(({ number }) => number);
        const essayNumbers = allocationQuestions.filter(({ question_kind }) => question_kind === "essay").map(({ number }) => number);
        await json({
          mc_count: choiceNumbers.length, essay_count: essayNumbers.length, n_choices: 5,
          question_types: allocationQuestions.map(({ question_kind }) => question_kind),
          choice_question_numbers: choiceNumbers, essay_question_numbers: essayNumbers,
        });
        return;
      }
      if (path === `/exams/${EXAM_ID}/questions/`) {
        await json(allocationQuestions.map((question) => ({ ...question, sheet: 1801 })));
        return;
      }
      if (method === "PATCH") {
        const question = allocationQuestions.find(({ id }) => path === `/exams/questions/${id}/`);
        if (question) {
          question.score = Number(request.postDataJSON().score);
          await json({ ...question, sheet: 1801 });
          return;
        }
      }
    }
    if (options.answerKeyScenario && path === `/exams/${EXAM_ID}/omr/defaults/`) {
      await json({ mc_count: 2, essay_count: 0, question_types: ["choice", "choice"], n_choices: 5, choice_question_numbers: [1, 2], essay_question_numbers: [] });
      return;
    }
    if (options.answerKeyScenario && path === `/exams/${EXAM_ID}/questions/`) {
      await json(QUESTION_IDS.map((id, index) => ({ id, sheet: 1801, number: index + 1, score: index ? 99 : options.answerKeyScenario!.score, question_kind: "choice" })));
      return;
    }
    if (options.answerKeyScenario && path === `/exams/questions/${QUESTION_IDS[0]}/` && method === "PATCH") {
      options.answerKeyScenario.score = Number(request.postDataJSON().score);
      options.answerKeyScenario.scorePatches = (options.answerKeyScenario.scorePatches ?? 0) + 1;
      await json({ id: QUESTION_IDS[0], sheet: 1801, number: 1, score: options.answerKeyScenario.score, question_kind: "choice" });
      return;
    }
    if (options.answerKeyScenario && path === `/exams/${EXAM_ID}/recalculate/` && method === "POST") {
      options.answerKeyScenario.recalculations = (options.answerKeyScenario.recalculations ?? 0) + 1;
      await json({ exam_id: EXAM_ID, total: 1, graded: 1, skipped: 0, failed: [], needs_review: [] });
      return;
    }
    if (options.answerKeyScenario && (path === "/exams/answer-keys/" || path === "/exams/answer-keys/1801/")) {
      const state = options.answerKeyScenario;
      if (method === "GET") {
        state.reads += 1;
        await state.readGate;
        if (state.failReads) { await json({ detail: "답안을 불러오지 못했습니다." }, 503); return; }
        await json(state.answers ? [{ id: 1801, exam: EXAM_ID, answers: state.answers }] : []);
      } else {
        if (state.failNextWrite) {
          state.failNextWrite = false;
          await json({ detail: "정답 저장이 일시 실패했습니다." }, 503);
          return;
        }
        const previousAnswers = state.answers;
        state.answers = request.postDataJSON().answers;
        state.writes.push({ ...state.answers });
        state.methods?.push(method);
        const changed = JSON.stringify(previousAnswers) !== JSON.stringify(state.answers);
        if (changed) state.scoresAtRegrade?.push(state.score);
        await json({
          id: 1801, exam: EXAM_ID, answers: state.answers,
          ...(changed ? { regrade: [{ exam_id: EXAM_ID, graded: 1, manual_graded: 0, failed: [], needs_review: state.needsReview ?? [] }] } : {}),
        }, method === "POST" ? 201 : 200);
      }
      return;
    }
    if (
      path === `/exams/${EXAM_ID}/questions/` ||
      path === `/exams/${EXAM_ID}/explanations/`
    ) {
      await json([]);
      return;
    }
    if (path === "/exams/answer-keys/") {
      await json([]);
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/manual-answers/`) {
      if (method === "GET") {
        await json({ exam_id: EXAM_ID, enrollment_id: ENROLLMENT_ID,
          expected_version: offlineAnswers ? "offline-v1" : null, answers: offlineAnswers ?? {} });
        return;
      }
      const body = request.postDataJSON() as { answers: Record<string, string>; apply: boolean; preview_token?: string };
      offlineAnswerWrites.push(body);
      const firstCorrect = body.answers[String(QUESTION_IDS[0])] === (options.workbookToken ? "CDB" : "4");
      const secondCorrect = body.answers[String(QUESTION_IDS[1])] === (options.workbookToken ? "cat / deep-rooted" : "7");
      const total = (firstCorrect ? 40 : 0) + (secondCorrect ? 60 : 0);
      if (body.apply) {
        offlineAnswers = { ...body.answers };
        options.resultRows = [{ enrollment_id: ENROLLMENT_ID, student_name: "김학생",
          rank: 1, ranking_score: total, final_score: total, cohort_size: 1,
          result_status: "DONE", achievement: total >= 60 ? "PASS" : "FAIL",
          lecture_title: "공통수학2 정규반", lecture_chip_label: "수2" }];
      }
      await json({ exam_id: EXAM_ID, enrollment_id: ENROLLMENT_ID,
        expected_version: body.apply ? "offline-v1" : null,
        objective_score: total, total_score: total, max_score: 100,
        subjective_pending: false, applied: body.apply,
        preview_token: "offline-preview-v1",
        questions: [
          { question_id: QUESTION_IDS[0], number: 1, answer: body.answers[String(QUESTION_IDS[0])], is_correct: firstCorrect, score: firstCorrect ? 40 : 0, max_score: 40 },
          { question_id: QUESTION_IDS[1], number: 2, answer: body.answers[String(QUESTION_IDS[1])], is_correct: secondCorrect, score: secondCorrect ? 60 : 0, max_score: 60 },
        ] });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/result-import/` && method === "POST") {
      const apply = /name="apply"/.test(request.postData() ?? "");
      if (apply) {
        const persisted = ensurePersistedRow(ENROLLMENT_ID);
        excelApplyStates.push(QUESTION_IDS.map((id) => persisted.cells[String(id)].score ?? 0));
        if (nextExcelApplyGate) {
          const gate = nextExcelApplyGate;
          nextExcelApplyGate = null;
          await gate;
        }
        QUESTION_IDS.forEach((id, index) => {
          const cell = persisted.cells[String(id)];
          cell.state = index === 0 ? "incorrect" : "correct";
          cell.score = index === 0 ? 0 : 60;
          cell.include_in_wrong_note = index === 0;
        });
        persisted.expectedVersion = `excel-${excelApplyStates.length}`;
        applied = true;
      }
      await json({
        ok: true, applied: apply, exam_id: EXAM_ID, exam_title: "7월 진단평가", filename: "문항별채점.xlsx",
        worksheet_names: ["성적"], matched_count: 1, question_count: 2, overwrite_count: 1, not_submitted_count: 0,
        errors: [], warnings: [], rows: [{
          sheet: "성적", row: 2, enrollment_id: ENROLLMENT_ID, student_name: "김학생", lectures: [],
          correct_count: 1, wrong_count: 1, wrong_questions: [1], review_count: 0, review_questions: [],
          total_score: 60, max_score: 100, will_overwrite: true, is_not_submitted: false, exam_not_submitted_count: 0,
        }],
      });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/manual-grading/`) {
      if (method === "GET") {
        const failureArmed =
          failManualSheetGetAfterPostCount != null &&
          postedRows.length > failManualSheetGetAfterPostCount;
        manualSheetGetEvents.push({ applied, failureArmed });
        if (failureArmed) {
          await json({ detail: "manual grading sheet refresh failed" }, 503);
          return;
        }
        manualSheetGetCount += 1;
        await json({
          exam_id: EXAM_ID,
          exam_title: "7월 진단평가",
          grading_mode: gradingMode,
          ...(options.omrAutoApply ? { omr_essay_score_marks: {
            enabled: true, beta: true, auto_apply_supported: true, proposal_count: 0, needs_check_count: 0,
          } } : {}),
          manual_grading_method: manualGradingMethod,
          has_manual_questions:
            hasQuestions && questionEditable().some(Boolean),
          exam_max_score: 100,
          question_score_total: hasQuestions ? 100 : 0,
          score_adjustment_total: 0,
          questions: !hasQuestions ? [] : options.sheetSize
            ? Array.from({ length: options.sheetSize.questions }, (_, index) => ({
                question_id: QUESTION_IDS[0] + index,
                number: index + 1,
                kind: "essay",
                answer_type: "written",
                max_score: persistedQuestionScores[String(QUESTION_IDS[0] + index)] ?? 100 / options.sheetSize!.questions,
                editable: editable && gradingMode !== "choice",
                entry_method:
                  editable && gradingMode !== "choice"
                    ? manualGradingMethod
                    : "omr",
              }))
            : [
            {
              question_id: QUESTION_IDS[0],
              number: 1,
              kind: gradingMode === "written" ? "essay" : "choice",
              answer_type: options.workbookToken ? "workbook:order:3" : gradingMode === "written" ? "written" : "choice",
              max_score: 40,
              editable: questionEditable()[0],
              entry_method: questionEditable()[0]
                ? manualGradingMethod
                : "omr",
            },
            {
              question_id: QUESTION_IDS[1],
              number: 2,
              kind: options.workbookToken ? "choice" : "essay",
              answer_type: options.workbookToken ? "workbook:blank:2" :
                gradingMode === "choice"
                  ? "numeric_short_answer"
                  : "written",
              max_score: 60,
              editable: questionEditable()[1],
              entry_method: questionEditable()[1]
                ? manualGradingMethod
                : "omr",
            },
          ],
          rows: options.sheetSize
            ? Array.from({ length: options.sheetSize.students }, (_, studentIndex) => {
              const enrollmentId = ENROLLMENT_ID + studentIndex;
              const persisted = ensurePersistedRow(
                enrollmentId,
                studentIndex,
                options.sheetSize!.questions,
              );
              return ({
                enrollment_id: enrollmentId,
                student_name:
                  studentIndex === 0
                    ? "김학생"
                    : `테스트학생 ${String(studentIndex + 1).padStart(2, "0")}`,
                school: "테스트고",
                lectures: [{
                  id: LECTURE_ID,
                  lecture_name: "공통수학2 정규반",
                  color: "#2563eb",
                  chip_label: "수2",
                }],
                expected_version: persisted.expectedVersion,
                is_not_submitted: persisted.isNotSubmitted,
                exam_not_submitted_count: 0,
                cells: persisted.cells,
              });
            })
            : (() => {
              const persisted = ensurePersistedRow(ENROLLMENT_ID);
              return [{
            enrollment_id: ENROLLMENT_ID,
            student_name: options.studentName ?? "김학생",
            school: "테스트고",
            lectures: [{
              id: LECTURE_ID,
              lecture_name: "공통수학2 정규반",
              color: "#2563eb",
              chip_label: "수2",
            }],
            expected_version: persisted.expectedVersion,
            is_not_submitted: persisted.isNotSubmitted,
            exam_not_submitted_count: 0,
            objective_status: options.objectiveStatus ?? null,
            cells: persisted.cells,
            ...(options.omrEssayScore
              ? { omr_essay_scores: { [String(QUESTION_IDS[1])]: { ...options.omrEssayScore, submission_id: 9001 } } }
              : {}),
          }];
            })(),
          ...(options.omrEssayScore
            ? {
                omr_essay_score_marks: {
                  enabled: true,
                  beta: true,
                  proposal_count: options.omrEssayScore.status === "ok" ? 1 : 0,
                  needs_check_count: options.omrEssayScore.status === "ok" ? 0 : 1,
                },
              }
            : {}),
        });
        return;
      }

      const body = request.postDataJSON() as {
        apply?: boolean;
        question_scores?: Record<string, number>;
        rows?: Array<{
          enrollment_id: number;
          attendance?: "present" | "absent";
          cells?: Record<string, {
            state?: GradeState;
            score?: number;
            include_in_wrong_note?: boolean;
          }>;
        }>;
      };
      postedRows.push(body);
      if (manualGradingMethod === "correctness") {
        const errors = (body.rows ?? []).flatMap((row, rowIndex) => {
          if (row.attendance === "absent") return [];
          return Object.entries(row.cells ?? {}).flatMap(([questionId, cell]) =>
            cell.state === "correct" || cell.state === "incorrect" || cell.state === "review"
              ? []
              : [{ row: rowIndex + 1, field: `question_${questionId}`, message: "정오를 입력해 주세요." }]
          );
        });
        if (errors.length > 0) {
          await json({ ok: false, applied: false, errors, rows: [], matched_count: 0 }, body.apply ? 400 : 200);
          return;
        }
      }
      if (options.validateScoreBounds && manualGradingMethod === "score") {
        const errors = (body.rows ?? []).flatMap((row, rowIndex) => {
          if (row.attendance === "absent") return [];
          return Object.entries(row.cells ?? {}).flatMap(([questionId, cell]) => {
            const maxScore = body.question_scores?.[questionId] ?? persistedQuestionScores[questionId]
              ?? (options.sheetSize ? 100 / options.sheetSize.questions
                : Number(questionId) === QUESTION_IDS[0] ? 40 : 60);
            return typeof cell.score !== "number" || !Number.isFinite(cell.score)
              || cell.score < 0 || cell.score > maxScore
              ? [{ row: rowIndex + 1, field: `question_${questionId}`, message: `0점부터 ${maxScore}점까지 입력할 수 있습니다.` }]
              : [];
          });
        });
        if (errors.length > 0) {
          await json({ ok: false, applied: false, errors, rows: [], matched_count: 0 }, body.apply ? 400 : 200);
          return;
        }
      }
      if (body.apply === true && nextManualApplyDelayMs > 0) {
        const delay = nextManualApplyDelayMs;
        nextManualApplyDelayMs = 0;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (body.apply === true && nextManualApplyGate) {
        const gate = nextManualApplyGate;
        nextManualApplyGate = null;
        await gate;
      }
      if (body.apply === true && failNextManualApply) {
        failNextManualApply = false;
        for (const row of body.rows ?? []) {
          ensurePersistedRow(row.enrollment_id).expectedVersion = "version-conflict";
        }
        await json({ detail: "manual grading version conflict" }, 409);
        return;
      }
      if (body.apply === true) {
        applied = true;
        if (options.validateScoreBounds) Object.assign(persistedQuestionScores, body.question_scores);
        for (const row of body.rows ?? []) {
          const persisted = ensurePersistedRow(row.enrollment_id);
          persisted.isNotSubmitted = row.attendance === "absent";
          for (const [questionId, patch] of Object.entries(row.cells ?? {})) {
            const cell = persisted.cells[questionId];
            if (!cell) continue;
            if ("state" in patch) {
              cell.state = patch.state ?? null;
              const questionIndex = Number(questionId) - QUESTION_IDS[0];
              const maxScore = options.sheetSize
                ? 100 / options.sheetSize.questions
                : questionIndex === 0 ? 40 : 60;
              cell.score = patch.state === "correct" ? maxScore : 0;
              cell.include_in_wrong_note = patch.state === "review";
            }
            if (typeof patch.score === "number") cell.score = patch.score;
            if (typeof patch.include_in_wrong_note === "boolean") {
              cell.include_in_wrong_note = patch.include_in_wrong_note;
            }
          }
          persisted.expectedVersion = `version-${postedRows.length}`;
        }
      }
      await json({
        ok: true,
        applied: body.apply === true,
        exam_id: EXAM_ID,
        exam_title: "7월 진단평가",
        grading_mode: gradingMode,
        manual_grading_method: manualGradingMethod,
        matched_count: 1,
        question_count: 2,
        overwrite_count: 0,
        not_submitted_count: 0,
        objective_pending_count: options.objectiveStatus === "omr_pending" ? 1 : 0,
        errors: [],
        rows: [{
          enrollment_id: ENROLLMENT_ID,
          student_name: "김학생",
          objective_status: options.objectiveStatus ?? null,
          correct_count: 2,
          wrong_count: 0,
          wrong_questions: [],
          review_count: 1,
          review_questions: [2],
          total_score: 100,
          max_score: 100,
          will_overwrite: false,
          is_not_submitted: false,
        }],
      });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/summary/`) {
      const resultCount = options.resultRows?.length ?? (applied ? 1 : 0);
      await json({
        avg_score: applied ? 100 : 0,
        max_score: applied ? 100 : 0,
        participant_count: resultCount,
        pass_count: applied ? 1 : 0,
        fail_count: 0,
      });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/results/`) {
      await json({
        count: options.resultRows?.length ?? 0,
        next: null,
        previous: null,
        results: options.resultRows ?? [],
      });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/analysis-insights/`) {
      const count = options.resultRows?.length ?? 0;
      await json({
        recommended_cutoff: null,
        below_recommended_count: null,
        scored_count: count,
        score_summary: {
          average: 80,
          median: 80,
          top_ten_average: 80,
          highest: 80,
          std_dev: 0,
          std_rate: 0,
          unscored_count: 0,
          pass_criterion_count: count,
          pass_count: count,
          remediated_count: 0,
          distribution_counts: [0, 0, 0, count, 0],
        },
        trend_threshold_pp: 10,
        trends: [],
      });
      return;
    }
    if (path === `/results/admin/exams/${EXAM_ID}/questions/`) {
      await json([]);
      return;
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/scores/`) {
      await json({
        meta: {
          session_title: "1차시",
          lecture_title: "공통수학2 정규반",
          lecture_id: LECTURE_ID,
          exams: [{
            exam_id: EXAM_ID,
            title: "7월 진단평가",
            pass_score: 60,
            max_score: 100,
            grading_mode: gradingMode,
            manual_grading_method: manualGradingMethod,
            choice_count: gradingMode === "written" ? 0 : 2,
            essay_count: gradingMode === "choice" ? 0 : 2,
            display_order: 0,
          }],
          homeworks: [],
        },
        rows: [{
          enrollment_id: ENROLLMENT_ID,
          student_id: 100,
          student_name: "김학생",
          lecture_title: "공통수학2 정규반",
          lecture_color: "#2563eb",
          lecture_chip_label: "수2",
          exams: [{
            exam_id: EXAM_ID,
            title: "7월 진단평가",
            pass_score: 60,
            block: {
              score: applied ? 100 : null,
              max_score: 100,
              passed: applied ? true : null,
              clinic_required: false,
            },
          }],
          homeworks: [],
          updated_at: "2026-07-30T10:00:00+09:00",
        }],
      });
      return;
    }

    await json({ count: 0, results: [] });
  });

  return {
    get applied() {
      return applied;
    },
    get manualSheetGetCount() {
      return manualSheetGetCount;
    },
    get inventoryPresignCount() {
      return inventoryPresignCount;
    },
    get previewRequestCount() {
      return previewRequestCount;
    },
    get manualEditPostCount() {
      return manualEditPostCount;
    },
    rotateRescanBodies,
    manualEditGetIds,
    manualEditBodies,
    offlineAnswerWrites,
    manualSheetGetEvents,
    failNextPreview() {
      failNextPreview = true;
    },
    failNextManualApply() {
      failNextManualApply = true;
    },
    failNextManualSheetGet() {
      failManualSheetGetAfterPostCount = postedRows.length;
    },
    resumeManualSheetGet() {
      failManualSheetGetAfterPostCount = null;
    },
    delayNextManualApply(delayMs = 700) {
      nextManualApplyDelayMs = delayMs;
    },
    holdNextManualApply() {
      let release!: () => void;
      nextManualApplyGate = new Promise<void>((resolve) => { release = resolve; });
      return release;
    },
    holdNextGradingSetup() {
      let release!: () => void;
      nextGradingSetupGate = new Promise<void>((resolve) => { release = resolve; });
      return release;
    },
    holdNextExcelApply() {
      let release!: () => void;
      nextExcelApplyGate = new Promise<void>((resolve) => { release = resolve; });
      return release;
    },
    excelApplyStates,
    examPatches,
    postedRows,
  };
}

test.describe("답안 초기 로드와 입력 보존", () => {
  test.skip(!isLocalBase(BASE), "Local route-mock spec.");
  test.use({ serviceWorkers: "block" });

  for (const width of [390, 1366]) {
    test(`워크북 해설 업로드는 여러 칸 정답 지원 여부를 전달한다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const workbookToken = createLocalJwt("jeongseongwon-lab");
      const origin = await installPreviewOrigin(page, BASE, undefined, { token: workbookToken, role: "teacher" });
      await installApi(page, { workbookToken, gradingMode: "choice", segmentationStatus: "review_required",
        segmentationWarnings: { id: 3001, approved: false } });
      await page.route("**/exams/pdf-extract/", route => route.fulfill({
        status: 202, json: { job_id: "mock-workbook", processing_started: true },
      }));
      await page.route("**/jobs/mock-workbook/", route => route.fulfill({
        json: { status: "DONE", result: { total_questions: 2, paired_source_status: "complete" } },
      }));
      await page.goto(`${origin}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
      await openAssessmentWorkAction(page, "materials", "source");
      await page.getByRole("button", { name: "정답·해설 보완 인식" }).click();
      const dialog = page.getByRole("dialog").filter({ hasText: "시험 자료 올리기" });
      await dialog.getByRole("button", { name: "정답지·해설지가 따로 있어요" }).click();
      const inputs = dialog.locator('input[type="file"]');
      for (const i of [0, 2]) {
        await inputs.nth(i).setInputFiles({
          name: `test-${i}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("mock PDF"),
        });
      }
      const upload = page.waitForRequest("**/exams/pdf-extract/");
      await dialog.getByRole("button", { name: "원본 보존 및 번호 인식" }).click();
      await dialog.getByRole("button", { name: "확인", exact: true }).click();
      const body = (await upload).postDataBuffer()!.toString();
      expect(body).toContain('name="explanation_file"');
      expect(body).toContain('name="workbook_answers"\r\n\r\nordered_v1');
    });

    test(`워크북 검수와 정답 편집은 유형과 대체 답을 보존한다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const workbookToken = createLocalJwt("jeongseongwon-lab");
      const origin = await installPreviewOrigin(page, BASE, undefined, { token: workbookToken, role: "teacher" });
      const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
        answers: { "1001": "[순서] D-B-C", "1002": "[빈칸] cat / phrase" },
        score: 1, reads: 0, writes: [], failReads: false,
      };
      const scenario = { id: 3001, approved: false };
      await installApi(page, { workbookToken, gradingMode: "choice", answerKeyScenario: state,
        segmentationStatus: "review_required", segmentationWarnings: scenario });
      const url = `${origin}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`;
      const image = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"/>');
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/`, route => route.fulfill({ json: {
        exam_id: EXAM_ID, status: "review_required", grading_mode: "choice", choice_question_count: 2,
        answer_source_requested: true, items: Object.values(state.answers!).map((answer, i) => ({
          id: 3001 + i, number: i + 1, position: i + 1, included: true, answer,
          image_version: "v1", problem_image_url: image, explanation_image_url: image,
        })),
      } }));
      const approved: string[][] = [];
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/approve/`, route => {
        const items = route.request().postDataJSON().items as Array<{ answer: string }>;
        approved.push(items.map(item => item.answer));
        state.answers = { "1001": items[0].answer, "1002": items[1].answer };
        scenario.approved = true;
        return route.fulfill({ json: { exam_id: EXAM_ID, status: "ready", total_questions: 2 } });
      });
      await page.goto(url);
      await openAssessmentWorkAction(page, "materials", "source");
      const review = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
      const order = review.getByLabel("1번 정답", { exact: true });
      await expect(order).toHaveValue("D-B-C");
      await order.fill("BB");
      await expect(review.getByRole("button", { name: "2개 문항 확정" })).toBeDisabled();
      await order.fill("C-D-B");
      await review.getByRole("button", { name: "2개 문항 확정" }).click();
      await expect.poll(() => approved).toEqual([["[순서] C-D-B", "[빈칸] cat / phrase"]]);
      const openKey = async () => {
        await page.goto(url);
        await openAssessmentWorkAction(page, "policy", "answers");
        await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
      };
      await openKey();
      const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
      await expect(dialog.getByLabel("1번 정답", { exact: true })).toHaveValue("C-D-B");
      const blank = dialog.getByLabel("2번 정답", { exact: true });
      await blank.fill("cat|a cat / deep-rooted phrase");
      expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
      await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
      expect(state.writes.at(-1)).toMatchObject({ "1001": "[순서] C-D-B", "1002": "[빈칸] cat|a cat / deep-rooted phrase" });
      await dialog.getByRole("button", { name: "취소", exact: true }).click();
      await openKey();
      await expect(blank).toHaveValue("cat|a cat / deep-rooted phrase");
    });

    test(`워크북 오프라인 입력은 칸 수 오류를 고친 뒤 미리보기와 확정을 구분한다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const workbookToken = createLocalJwt("jeongseongwon-lab");
      const origin = await installPreviewOrigin(page, BASE, undefined, { token: workbookToken, role: "teacher" });
      const api = await installApi(page, { workbookToken, gradingMode: "choice", editable: false, resultRows: [] });
      await page.goto(`${origin}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
      await openAssessmentWorkAction(page, "results", "results");
      await page.locator("summary").filter({ hasText: "답안 없는 시험 대상자" }).click();
      await page.getByRole("button", { name: "김학생 · 답안 입력" }).click();
      const editor = page.getByRole("region", { name: "김학생 오프라인 답안 입력" });
      await editor.getByLabel("1번 답안", { exact: true }).fill("CDB");
      const second = editor.getByLabel("2번 답안", { exact: true });
      await second.fill("cat");
      await editor.getByRole("button", { name: "채점 미리보기" }).click();
      await expect(second).toBeFocused();
      expect(api.offlineAnswerWrites).toHaveLength(0);
      await second.fill("cat / deep-rooted");
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
      await page.getByRole("button", { name: "김학생 · 답안 입력" }).click();
      await expect(second).toHaveValue("cat / deep-rooted");
      await expect(editor).toContainText("이 탭에서 작성하던 답안을 복원했습니다.");
      await editor.getByRole("button", { name: "채점 미리보기" }).click();
      await expect(editor).toContainText("미리보기 · 100/100점");
      await editor.getByRole("button", { name: "답안 확정" }).click();
      await expect(editor).toBeHidden();
      expect(api.offlineAnswerWrites.map(write => write.apply)).toEqual([false, true]);
      expect(api.offlineAnswerWrites[1].answers).toEqual({ "1001": "CDB", "1002": "cat / deep-rooted" });
    });
  }

  for (const width of [1366, 390]) {
    test(`자동 배점 설정을 미리 보고 저장한다 (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 850 });
      await page.route("**/*", (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
      const questions = Array.from({ length: 20 }, (_, index) => ({
        id: 1001 + index,
        number: index + 1,
        score: 1,
        question_kind: index === 19 ? "essay" as const : "choice" as const,
      }));
      let releaseOmrDefaults!: () => void;
      const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
        questions,
        omrDefaultsGate: new Promise<void>((resolve) => { releaseOmrDefaults = resolve; }),
        answers: { "1001": "3", "1020": "원래 서술형 답안" },
        score: 1, reads: 0, writes: [], failReads: false, failNextWrite: width === 390,
      };
      await installApi(page, { gradingMode: "mixed", answerKeyScenario: state });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, { waitUntil: "domcontentloaded" });
      const openAnswers = async () => {
        await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 30_000 });
        await openAssessmentWorkAction(page, "policy", "answers");
        await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
        return page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
      };
      let editor = await openAnswers();
      const choiceCount = editor.locator(".answer-key-panel--choice").getByRole("spinbutton", { name: "문항 수", exact: true });
      const essayCount = editor.locator(".answer-key-panel--essay").getByRole("spinbutton", { name: "문항 수", exact: true });
      try {
        await expect(choiceCount).toHaveValue("19");
        await expect(essayCount).toHaveValue("1");
      } finally {
        releaseOmrDefaults();
      }
      const openAllocation = () => editor.getByRole("button", { name: "자동 배점 설정", exact: true }).click();
      const allocation = page.getByRole("dialog", { name: "자동 배점 설정", exact: true });
      const choice = allocation.getByRole("textbox", { name: "선택형 목표 총점" });
      const essay = allocation.getByRole("textbox", { name: "서술형 목표 총점" });
      const method = allocation.getByRole("combobox", { name: "선택형 배점 방식" });
      const apply = allocation.getByRole("button", { name: "편집기에 적용", exact: true });
      await openAllocation();
      await expect(apply).toBeDisabled();
      await choice.fill("2");
      await expect(allocation.getByText("0점 문항이 17개 생깁니다.")).toBeVisible();
      await choice.fill("95.5");
      await expect(choice).toHaveAttribute("aria-invalid", "true");
      await expect(apply).toBeDisabled();
      await method.selectOption("decimal");
      await expect(allocation.getByText("14문항 × 5점 + 5문항 × 5.1점")).toBeVisible();
      await method.selectOption("decimal-with-base");
      await expect(allocation.getByText("19문항 × 5점 + 기본점수 0.5점")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(allocation).toBeHidden();
      await expect(editor.getByRole("button", { name: "자동 배점 설정", exact: true })).toBeFocused();
      await expect(editor.getByRole("button", { name: "저장 (총 20점)" })).toBeVisible();

      await openAllocation();
      await choice.fill("95");
      await apply.click();
      await expect(editor.getByRole("button", { name: "저장 (총 96점)" })).toBeVisible();
      await expect(editor.locator(".answer-key-row--essay .answer-key-row__score-val")).toHaveText("1점");
      await openAllocation();
      await choice.fill("95");
      await essay.fill("5");
      await expect(allocation.getByText("19문항 × 5점")).toBeVisible();
      await expect(allocation.getByText("1문항 × 5점")).toBeVisible();
      await expect(allocation.getByText("적용 후 합계 100점")).toBeVisible();
      expect(await allocation.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await allocation.screenshot({ path: testInfo.outputPath("answer-key-allocation.png") });
      await apply.click();
      expect(questions.map(({ score }) => score)).toEqual(Array(20).fill(1));
      expect(state.writes).toHaveLength(0);
      const save = editor.getByRole("button", { name: "저장 (총 100점)", exact: true });
      await save.click();
      if (width === 390) {
        await expect(page.getByText(/배점이 일부 저장됐을 수 있습니다/)).toBeVisible();
        expect(state.writes).toHaveLength(0);
        await save.click();
      }
      await expect.poll(() => state.writes.length).toBe(1);
      await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
      expect(state.recalculations).toBe(1);
      await expect(save).toBeEnabled();
      expect(questions.map(({ score }) => score)).toEqual(Array(20).fill(5));
      expect(state.answers).toEqual({ "1001": "3", "1020": "원래 서술형 답안" });
      await page.reload({ waitUntil: "domcontentloaded" });
      editor = await openAnswers();
      await expect(editor.locator(".answer-key-row__score-val")).toHaveText(Array(20).fill("5점"));
      await expect(choiceCount).toHaveValue("19");
      await expect(essayCount).toHaveValue("1");
    });
  }

  for (const { width, existingKey } of [
    { width: 1366, existingKey: false },
    { width: 390, existingKey: true },
  ]) {
    test(`${width}px에서 ${existingKey ? "기존 정답 수정" : "첫 정답 등록"}의 예외 정답을 저장·복원한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/*", (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
      const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
        answers: existingKey ? { "1001": "3", "1002": "2" } : null,
        score: 1, reads: 0, writes: [], methods: [], scoresAtRegrade: [], recalculations: 0,
      };
      await installApi(page, { gradingMode: "choice", answerKeyScenario: state });
      const openAnswers = async () => {
        await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 30_000 });
        await openAssessmentWorkAction(page, "policy", "answers");
        await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
        return page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
      };
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, { waitUntil: "domcontentloaded" });
      const dialog = await openAnswers();
      const row = dialog.locator(".answer-key-row--choice").first();
      await expect(row).toBeVisible();
      if (!existingKey) await row.getByRole("checkbox", { name: "1번 3번 선택지" }).click();
      await row.getByRole("button", { name: "+ 예외 정답" }).click();
      await row.getByRole("checkbox", { name: "1번 5번 선택지" }).click();
      await expect(row).toContainText("3번 또는 5번, 둘 다 선택해도 정답");
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
      await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
      expect(state.writes.at(-1)?.["1001"]).toBe("3|5|3,5");
      await dialog.getByRole("button", { name: "취소", exact: true }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      await openAnswers();
      await expect(row.getByRole("checkbox", { name: "1번 3번 선택지" })).toBeChecked();
      await expect(row.getByRole("checkbox", { name: "1번 5번 선택지" })).toBeChecked();
      await expect(row).toContainText("3번 또는 5번, 둘 다 선택해도 정답");
      await row.getByRole("checkbox", { name: "1번 5번 선택지" }).click();
      await row.getByRole("checkbox", { name: "1번 5번 선택지" }).click();
      await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
      await expect.poll(() => state.writes.length).toBe(2);
      expect(state.writes.at(-1)?.["1001"]).toBe("3|5|3,5");
    });
  }

  for (const width of [390, 1366]) {
    test(`${width}px 정답표 수정·재채점 후 같은 강의의 문항 통계를 즉시 다시 읽는다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const answerKey = {
        answers: { "1001": "3", "1002": "2" },
        score: 1, reads: 0, writes: [] as Record<string, string>[],
      };
      await installApi(page, {
        gradingMode: "choice", answerKeyScenario: answerKey,
        resultRows: [{
          enrollment_id: ENROLLMENT_ID, student_name: "김학생", result_status: "DONE",
          rank: 1, ranking_score: 40, final_score: 40, cohort_size: 1,
          lecture_title: "공통수학2 정규반", lecture_chip_label: "수2",
        }],
      });
      await page.route(`**/exams/${EXAM_ID}/lecture-assignments/`, (route) => route.fulfill({ json: {
        exam_id: EXAM_ID, total_selected_count: 1, assignments: [{
          lecture_id: LECTURE_ID, lecture_title: "공통수학2 정규반", pass_score: 60,
          selected_count: 1, roster_count: 1, sessions: [],
        }],
      } }));
      const lectureReads: boolean[] = [];
      await page.route(`**/results/admin/exams/${EXAM_ID}/questions/**`, (route) => {
        const isLecture = new URL(route.request().url()).searchParams.get("lecture_id") === String(LECTURE_ID);
        const regraded = answerKey.writes.length === 1;
        if (isLecture) lectureReads.push(regraded);
        return route.fulfill({ json: [{
          question_id: QUESTION_IDS[0], question_number: 1, attempts: 1,
          correct: Number(regraded), accuracy: Number(regraded), avg_score: regraded ? 1 : 0, max_score: 1,
        }] });
      });
      // Keep the primed cache fresh regardless of browser execution speed.
      await page.clock.setFixedTime(new Date());
      await gotoAndSettle(page, `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`);
      const openResults = () => openAssessmentWorkAction(page, "results", "results");
      const selectLecture = () => page.getByRole("group", { name: "성적 조회 강의 필터" })
        .getByRole("button", { name: /공통수학2 정규반/ }).click();
      const statistics = page.locator("details").filter({ has: page.locator("summary", { hasText: "전체 문항 통계 보기" }) });
      await openResults();
      await selectLecture();
      await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
      await expect(statistics).toContainText("0.0점");
      expect(lectureReads).toEqual([false]);

      await openAssessmentWorkAction(page, "policy", "settings");
      await openAssessmentWorkAction(page, "policy", "answers");
      await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
      const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
      const row = dialog.locator(".answer-key-row--choice").first();
      await row.getByRole("checkbox", { name: "1번 3번 선택지" }).click();
      await row.getByRole("checkbox", { name: "1번 4번 선택지" }).click();
      await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
      await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
      expect(answerKey.writes).toEqual([{ "1001": "4", "1002": "2" }]);
      await dialog.getByRole("button", { name: "취소", exact: true }).click();

      await openResults();
      await selectLecture();
      await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
      await expect(statistics).toContainText("1.0점");
      await expect(statistics).toContainText("100.0%");
      expect(lectureReads).toEqual([false, true]);
    });
  }

  test("정답 변경 뒤 확인 대상이 있으면 시험 결과로 이어진다", async ({ page }) => {
    await page.route("**/*", (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
    const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
      answers: { "1001": "3", "1002": "2" },
      score: 1, reads: 0, writes: [], failReads: false,
      needsReview: [{ submission_id: 4101, detail: "manual_override" }],
    };
    await installApi(page, { gradingMode: "choice", answerKeyScenario: state });
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 30_000 });
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
    const row = dialog.locator(".answer-key-row--choice").first();
    await row.getByRole("button", { name: "+ 예외 정답" }).click();
    await row.getByRole("checkbox", { name: "1번 5번 선택지" }).click();
    await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
    await expect(page.getByText(/확인 대상 1건/)).toBeVisible();
    await expect(page.getByText(/OMR 검토에서 미식별 스캔/)).toBeVisible();
    await page.getByRole("button", { name: "시험 결과 열기" }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams\\?examId=${EXAM_ID}&examTab=results`));
  });

  test("기존의 하나만 허용하는 정답은 명시적으로 바꾸기 전까지 유지한다", async ({ page }) => {
    await page.route("**/*", (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
    const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
      answers: { "1001": "3|5", "1002": "2" },
      score: 1, reads: 0, writes: [], methods: [], scoresAtRegrade: [], recalculations: 0,
    };
    await installApi(page, { gradingMode: "choice", answerKeyScenario: state });
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 30_000 });
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
    const row = dialog.locator(".answer-key-row--choice").first();
    await expect(row).toContainText("3·5 중 하나만 선택해야 정답");
    await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
    await expect.poll(() => state.writes.length).toBe(1);
    expect(state.writes[0]?.["1001"]).toBe("3|5");
    await row.getByRole("button", { name: "함께 선택해도 정답 처리" }).click();
    await expect(row).toContainText("3번 또는 5번, 둘 다 선택해도 정답");
    await dialog.getByRole("button", { name: /^저장 \(총/ }).click();
    await expect.poll(() => state.writes.length).toBe(2);
    expect(state.writes[1]?.["1001"]).toBe("3|5|3,5");
  });

  for (const width of [1366, 390]) {
    for (const mode of ["deferred", "fast", "retry-empty"] as const) {
      test(`${mode} · ${width}px에서 정답과 배점 저장·복원`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.route("**/*", (route) => new URL(route.request().url()).origin === BASE ? route.continue() : route.abort());
        let release: (() => void) | undefined;
        const state: NonNullable<InstallApiOptions["answerKeyScenario"]> = {
          answers: mode === "retry-empty" ? null : { "1001": "1", "1002": "2" },
          score: 1, reads: 0, writes: [], methods: [], failReads: mode === "retry-empty",
          scoresAtRegrade: [], recalculations: 0,
          readGate: mode === "deferred" ? new Promise<void>((resolve) => { release = resolve; }) : undefined,
        };
        await installApi(page, { gradingMode: "choice", answerKeyScenario: state });
        const openAnswers = async () => {
          await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 30_000 });
          await openAssessmentWorkAction(page, "policy", "answers");
          await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
          return page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
        };
        await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, { waitUntil: "domcontentloaded" });
        const dialog = await openAnswers();
        const row = dialog.locator(".answer-key-row--choice").first();
        const choice = (value: string) => row.getByRole("checkbox", { name: `1번 ${value}번 선택지`, exact: true });
        if (mode === "deferred") {
          await expect(dialog.getByRole("status")).toHaveText("답안을 불러오는 중입니다.");
          await expect(row).toHaveCount(0);
          release!();
          state.readGate = undefined;
        } else if (mode === "retry-empty") {
          await expect(dialog.getByRole("alert")).toContainText("답안을 불러오지 못했습니다.");
          // The shared GET transport also has two retries per query attempt.
          expect(state.reads).toBeLessThanOrEqual(9);
          await expect(row).toHaveCount(0);
          state.failReads = false;
          const retry = dialog.getByRole("button", { name: "답안 다시 불러오기", exact: true });
          await retry.focus();
          await retry.press("Enter");
        }
        await expect(row).toBeVisible();
        if (mode !== "retry-empty") await expect(choice("1")).toBeChecked();
        // Same sequential selection as the official OMR journey, now after real hydration.
        for (const value of ["1", "2"]) {
          if (await choice(value).isChecked() !== (value === "2")) await row.locator(".answer-key-omr-label").nth(Number(value) - 1).click();
        }
        await expect(choice("1")).not.toBeChecked();
        await expect(choice("2")).toBeChecked();
        if (mode === "deferred") {
          const priorReads = state.reads;
          state.answers = { "1001": "3", "1002": "2" };
          await page.evaluate(() => {
            window.dispatchEvent(new Event("offline"));
            window.dispatchEvent(new Event("online"));
          });
          await expect.poll(() => state.reads).toBeGreaterThan(priorReads);
          await expect(choice("2")).toBeChecked();
          await expect(choice("3")).not.toBeChecked();
        }
        await row.getByRole("button", { name: "+5", exact: true }).click();
        await row.getByRole("button", { name: "+5", exact: true }).click();
        await dialog.getByRole("button", { name: "저장 (총 110점)", exact: true }).click();
        await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
        expect(state.writes.at(-1)?.["1001"]).toBe("2");
        expect(state.score).toBe(11);
        expect(state.scoresAtRegrade).toEqual([11]);
        expect(state.methods?.[0]).toBe(mode === "retry-empty" ? "POST" : "PUT");
        await expect(choice("2")).toBeChecked();
        expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        await dialog.getByRole("button", { name: "취소", exact: true }).click();
        if (mode === "deferred") {
          state.readGate = new Promise<void>((resolve) => { release = resolve; });
          state.answers = { "1001": "4", "1002": "2" };
          await openAnswers();
          await expect(dialog.getByRole("status")).toHaveText("답안을 불러오는 중입니다.");
          await expect(row).toHaveCount(0);
          release!();
          state.readGate = undefined;
          await expect(choice("4")).toBeChecked();
          await expect(choice("2")).not.toBeChecked();
          await dialog.getByRole("button", { name: "취소", exact: true }).click();
          state.answers = { "1001": "2", "1002": "2" };
        }
        await page.reload({ waitUntil: "domcontentloaded" });
        await openAnswers();
        await expect(choice("2")).toBeChecked();
        await expect(row.locator(".answer-key-row__score-val")).toHaveText("11점");
        await row.locator(".answer-key-omr-label").nth(1).click();
        await row.locator(".answer-key-omr-label").nth(0).click();
        await row.getByRole("button", { name: "점수 초기화", exact: true }).click();
        await row.getByRole("button", { name: "+1", exact: true }).click();
        await dialog.getByRole("button", { name: "저장 (총 100점)", exact: true }).click();
        await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
        expect(state.writes.at(-1)?.["1001"]).toBe("1");
        expect(state.score).toBe(1);
        expect(state.scoresAtRegrade).toEqual([11, 1]);
        expect(state.recalculations).toBe(0);
        await page.reload({ waitUntil: "domcontentloaded" });
        await openAnswers();
        await expect(choice("1")).toBeChecked();
        await expect(choice("2")).not.toBeChecked();
        await expect(row.locator(".answer-key-row__score-val")).toHaveText("1점");
        if (mode === "fast" && width === 390) {
          await row.getByRole("button", { name: "+1", exact: true }).click();
          await dialog.getByRole("button", { name: "저장 (총 101점)", exact: true }).click();
          await expect(page.getByText("저장·재채점되었습니다.", { exact: true })).toBeVisible();
          expect(state.recalculations).toBe(1);
          expect(state.score).toBe(2);
          state.failNextWrite = true;
          await row.getByRole("button", { name: "+5", exact: true }).click();
          await row.locator(".answer-key-omr-label").nth(0).click();
          await row.locator(".answer-key-omr-label").nth(1).click();
          await dialog.getByRole("button", { name: "저장 (총 106점)", exact: true }).click();
          await expect(page.getByText(/배점이 일부 저장됐을 수 있습니다/)).toBeVisible();
          expect(state.score).toBe(7);
          expect(state.answers?.["1001"]).toBe("1");
          expect(state.scoresAtRegrade).toEqual([11, 1]);
          const patchesAfterFailure = state.scorePatches;
          await dialog.getByRole("button", { name: "저장 (총 106점)", exact: true }).click();
          await expect(page.getByText("저장·재채점되었습니다.", { exact: true }).last()).toBeVisible();
          expect(state.scorePatches).toBe(patchesAfterFailure);
          expect(state.scoresAtRegrade).toEqual([11, 1, 7]);
          expect(state.recalculations).toBe(1);
          await page.reload({ waitUntil: "domcontentloaded" });
          await openAnswers();
          await expect(choice("2")).toBeChecked();
          await expect(row.locator(".answer-key-row__score-val")).toHaveText("7점");
        }
      });
    }
  }
});

test.describe("문항별 직접 채점", () => {
  test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

  test.use({
    viewport: { width: 1100, height: 900 },
    serviceWorkers: "block",
  });

  test("정오 변경 한 번을 행별 atomic autosave로 확정하고 재조회한다", async ({ page }) => {
    const apiState = await installApi(page);

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible();
    await openAssessmentWorkAction(page, "results", "results");

    const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
    const cells = studentRow.locator("[data-manual-grade-cell]");
    await expect(cells).toHaveCount(2);
    await cells.nth(0).press("o");
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("미저장 · 빈칸 입력 필요");
    expect(apiState.postedRows).toHaveLength(0);
    await cells.nth(1).press("x");

    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    await expect.poll(() => apiState.postedRows.length).toBe(1);
    expect(apiState.postedRows[0]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({
        enrollment_id: ENROLLMENT_ID,
        expected_version: null,
        attendance: "present",
        cells: {
          [String(QUESTION_IDS[0])]: { state: "correct" },
          [String(QUESTION_IDS[1])]: { state: "incorrect" },
        },
      })],
    }));
    expect(apiState.postedRows[0]).not.toHaveProperty("question_scores");
    await expect.poll(() => apiState.manualSheetGetCount).toBeGreaterThan(1);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible();
    await openAssessmentWorkAction(page, "results", "results");
    const reloadedRow = page.getByRole("row").filter({ hasText: "김학생" });
    await expect(reloadedRow.getByRole("button", { name: "O" })).toHaveCount(1);
    await expect(reloadedRow.getByRole("button", { name: "X" })).toHaveCount(1);
  });

  for (const width of [1100, 390]) {
    test(`${width}px 저장 중 되돌린 빈칸은 미저장으로 유지하고 완성한 행만 다시 저장한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const apiState = await installApi(page);
      const releaseApply = apiState.holdNextManualApply();
      await page.goto(
        `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
        { waitUntil: "domcontentloaded" },
      );
      await openAssessmentWorkAction(page, "results", "results");
      const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
      const cells = studentRow.locator("[data-manual-grade-cell]");
      const status = page.getByRole("status", { name: "정오 자동 저장 상태" });

      try {
        await page.getByRole("button", { name: "빈칸 2칸 O로", exact: true }).click();
        await expect.poll(() => apiState.postedRows.length).toBe(1);
        await page.keyboard.press("Control+z");
        await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);
      } finally {
        releaseApply();
      }

      await expect(status).toContainText("미저장 · 빈칸 입력 필요");
      expect(apiState.postedRows).toHaveLength(1);
      await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);
      await expect.poll(() => page.evaluate(() => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      })).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("incomplete-draft.png"), fullPage: true });

      await page.getByTestId("assessment-step-policy").click();
      await expect(page.getByText("저장하지 않은 설정이 있습니다", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "계속 편집", exact: true }).click();
      await cells.nth(0).press("o");
      await expect(status).toContainText("미저장 · 빈칸 입력 필요");
      expect(apiState.postedRows).toHaveLength(1);
      await cells.nth(1).press("0");
      await expect(status).toContainText("저장됨");
      expect(apiState.postedRows).toHaveLength(2);
      expect(apiState.postedRows[1]).toEqual(expect.objectContaining({
        apply: true,
        rows: [expect.objectContaining({
          expected_version: "version-1",
          cells: {
            [String(QUESTION_IDS[0])]: { state: "correct" },
            [String(QUESTION_IDS[1])]: { state: "review" },
          },
        })],
      }));
      await page.reload({ waitUntil: "domcontentloaded" });
      await openAssessmentWorkAction(page, "results", "results");
      await expect(studentRow.getByRole("button", { name: "O" })).toHaveCount(1);
      await expect(studentRow.getByRole("button", { name: "오답노트" })).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath("completed-reloaded.png"), fullPage: true });
    });
  }

  test("저장 중 새 generation을 보존하고 최신 version으로 직렬 저장한다", async ({ page }) => {
    const apiState = await installApi(page, { initialStates: ["incorrect", "correct"] });
    apiState.delayNextManualApply();

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await openAssessmentWorkAction(page, "results", "results");
    const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
    const cells = studentRow.locator("[data-manual-grade-cell]");

    await cells.nth(0).press("o");
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장 중");
    await cells.nth(1).press("x");
    await expect.poll(() => page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    })).toBe(true);

    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    await expect.poll(() => apiState.postedRows.length).toBe(2);
    expect(apiState.postedRows[0]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({ expected_version: null })],
    }));
    expect(apiState.postedRows[1]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({
        expected_version: "version-1",
        cells: {
          [String(QUESTION_IDS[0])]: { state: "correct" },
          [String(QUESTION_IDS[1])]: { state: "incorrect" },
        },
      })],
    }));
  });

  test("commit 뒤 sheet 확인 실패는 POST를 재생하지 않고 조회만 재시도한다", async ({ page }) => {
    const apiState = await installApi(page, { initialStates: ["incorrect", "incorrect"] });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await openAssessmentWorkAction(page, "results", "results");
    apiState.failNextManualSheetGet();
    const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
    await studentRow.locator("[data-manual-grade-cell]").first().press("o");

    await expect.poll(() => apiState.manualSheetGetEvents.length).toBeGreaterThan(1);
    expect(apiState.manualSheetGetEvents).toContainEqual({ applied: true, failureArmed: true });
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장 실패");
    await page.getByTestId("assessment-step-policy").click();
    await expect(page.getByText("저장하지 않은 설정이 있습니다", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "계속 편집", exact: true }).click();
    apiState.resumeManualSheetGet();
    await studentRow.getByRole("button", { name: "김학생 자동 저장 재시도" }).click();

    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    await expect.poll(() => apiState.postedRows.length).toBe(1);
    await expect.poll(() => apiState.manualSheetGetCount).toBeGreaterThan(1);
  });

  test("비커밋 apply 충돌 뒤 재시도는 최신 정오와 갱신 version을 보존한다", async ({ page }) => {
    const apiState = await installApi(page, { initialStates: ["incorrect", "incorrect"] });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await openAssessmentWorkAction(page, "results", "results");
    apiState.failNextManualApply();
    const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
    await studentRow.locator("[data-manual-grade-cell]").first().press("o");

    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장 실패");
    await studentRow.getByRole("button", { name: "김학생 자동 저장 재시도" }).click();
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    await expect.poll(() => apiState.postedRows.length).toBe(2);
    expect(apiState.postedRows[0]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({
        expected_version: null,
        cells: expect.objectContaining({
          [String(QUESTION_IDS[0])]: { state: "correct" },
        }),
      })],
    }));
    expect(apiState.postedRows[1]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({
        expected_version: "version-conflict",
        cells: expect.objectContaining({
          [String(QUESTION_IDS[0])]: { state: "correct" },
        }),
      })],
    }));

    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "results", "results");
    const reloadedRow = page.getByRole("row").filter({ hasText: "김학생" });
    await expect(reloadedRow.getByRole("button", { name: "O" })).toHaveCount(1);
  });

  test("390px SessionScores 닫기는 pending correctness 저장을 flush한 뒤 닫는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const apiState = await installApi(page);
    apiState.delayNextManualApply();

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");
    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    await dialog.locator("[data-manual-grade-cell]").first().press("o");
    await expect(dialog.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("미저장 · 빈칸 입력 필요");
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(page.getByText("정오 자동 저장 또는 배점 확정을 마친 뒤 닫아 주세요.", { exact: true })).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(apiState.postedRows).toHaveLength(0);
    await dialog.locator("[data-manual-grade-cell]").nth(1).press("x");
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => apiState.postedRows.length).toBe(1);
    await chooseExamHeaderAction(page, "정오표 작성");
    await expect(dialog.locator("[data-manual-grade-cell]").nth(0)).toHaveAccessibleName("김학생 1번 O");
    await expect(dialog.locator("[data-manual-grade-cell]").nth(1)).toHaveAccessibleName("김학생 2번 X");
  });

  test("문제지와 해설을 형식 제한 없이 각각 선택한다", async ({ page }) => {
    await installApi(page, { segmentationStatus: "none" });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible();
    await openAssessmentWorkAction(page, "materials", "source");
    await page.getByRole("button", { name: "시험 자료 업로드", exact: true }).click();

    const dialog = page.getByRole("dialog").filter({ hasText: "시험 자료 올리기" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("한 파일", { exact: true })).toBeVisible();
    await expect(dialog.getByText("문제지 + 정답지", { exact: true })).toBeVisible();
    await expect(dialog.getByText("문제·정답·해설", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "정답지·해설지가 따로 있어요" }).click();
    await expect(dialog.getByText("문제 파일", { exact: true })).toBeVisible();
    await expect(dialog.getByText("정답지 파일 (선택)", { exact: true })).toBeVisible();
    await expect(dialog.getByText("선생님 해설지 파일 (선택)", { exact: true })).toBeVisible();

    const fileInputs = dialog.locator('input[type="file"]');
    await expect(fileInputs).toHaveCount(3);
    expect(await fileInputs.nth(0).getAttribute("accept")).toBeNull();
    expect(await fileInputs.nth(1).getAttribute("accept")).toBeNull();
    await fileInputs.nth(0).setInputFiles({
      name: "student-problems.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("DOCX problem fixture"),
    });
    await fileInputs.nth(1).setInputFiles({
      name: "teacher-answers.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("PDF answer fixture"),
    });
    await fileInputs.nth(2).setInputFiles({
      name: "teacher-explanations.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: Buffer.from("PPTX explanation fixture"),
    });

    await expect(dialog.getByText(/인식하지 못한 번호도 실패로 숨기지 않고/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "원본 보존 및 번호 인식" })).toBeEnabled();
  });

  test("템플릿 OMR 원본도 PDF 변환 없이 선택한다", async ({ page }) => {
    await installApi(page, { examType: "template", segmentationStatus: "none" });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await openAssessmentWorkAction(page, "materials", "source");
    const input = page.getByLabel("OMR 답안지 파일 선택");
    await expect(input).toBeVisible();
    expect(await input.getAttribute("accept")).toBeNull();
    await input.setInputFiles({
      name: "answer-sheet.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: Buffer.from("PPTX OMR source fixture"),
    });
    await expect(page.getByText("answer-sheet.pptx", { exact: true })).toBeVisible();
    await expect(page.getByText(/안전한 원본을 최대 50MB/)).toBeVisible();
  });

  test("390px에서도 다형식 문제·해설 업로드 모달이 잘리지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installApi(page, { segmentationStatus: "none" });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible();
    await openAssessmentWorkAction(page, "materials", "source");
    const uploadButton = page.getByRole("button", { name: "시험 자료 업로드", exact: true });
    await uploadButton.scrollIntoViewIfNeeded();
    await uploadButton.click();

    const dialog = page.getByRole("dialog").filter({ hasText: "시험 자료 올리기" });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveClass(/ant-zoom-(?:appear|enter)/);
    await dialog.getByRole("button", { name: "정답지·해설지가 따로 있어요" }).click();
    const fileInputs = dialog.locator('input[type="file"]');
    await expect(fileInputs).toHaveCount(3);
    await fileInputs.nth(0).setInputFiles({
      name: "student-problems.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("DOCX problem fixture"),
    });
    await fileInputs.nth(1).setInputFiles({
      name: "teacher-answers.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("PDF answer fixture"),
    });
    await fileInputs.nth(2).setInputFiles({
      name: "teacher-explanations.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      buffer: Buffer.from("PPTX explanation fixture"),
    });
    await expect(dialog.getByRole("button", { name: "원본 보존 및 번호 인식" })).toBeVisible();

    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((dialogBox?.x ?? 0) + (dialogBox?.width ?? 0)).toBeLessThanOrEqual(390);
  });

  for (const width of [1366, 390]) {
    test(`${width}px 통합 PDF 해설 쪽으로 이동해 다시 자르면 원본 페이지 선택을 해제하고 답안을 보존한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const scenario = { id: 3001, approved: false };
      await installApi(page, { segmentationStatus: "review_required", segmentationWarnings: scenario });
      const pdf = await PDFDocument.create();
      for (const w of [210, 220, 230, 240, 250]) pdf.addPage([w, 360]);
      const bytes = Buffer.from(await pdf.save());
      const icon = "data:image/svg+xml," + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="white"/></svg>',
      );
      let version = 1;
      let downloads = 0;
      const row = () => ({
        id: 3001, number: 3, engine: "pdf", position: 1, included: true, image_version: String(version),
        page_index: 1, explanation_page_index: 3, answer: "4",
        problem_image_url: icon, explanation_image_url: icon, source_attachment_image_url: icon,
        source_render_mode: "source_region_preserved", manual_explanation: version > 1,
        explanation_text: version === 1 ? "확인하지 않은 자동 인식 내용" : "",
        explanation_text_requires_review: version === 1,
      });
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/`, route => route.fulfill({ json: {
        exam_id: EXAM_ID, status: "review_required", grading_mode: "written", items: [row()],
      } }));
      await page.route(`**/exams/${EXAM_ID}/question-images/**`, route => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataBuffer()!.toString("latin1");
          expect(body).toContain('name="kind"\r\n\r\nexplanation');
          expect(body).toContain('name="image_version"\r\n\r\n1');
          version++;
          return route.fulfill({ json: { id: 3001, number: 3, status: "review_required" } });
        }
        const source = new URL(route.request().url()).searchParams.get("source");
        if (source === "original") {
          downloads++;
          return route.fulfill({ contentType: "application/pdf", body: bytes });
        }
        if (source) return route.fulfill({ contentType: "image/svg+xml", body: decodeURIComponent(icon.split(",")[1]) });
        return route.fulfill({ json: { status: "review_required", sources: ["problem", "explanation"],
          explanation_uses_problem_source: true, items: [row()] } });
      });
      const writes: unknown[] = [];
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/approve/`, route => {
        writes.push(route.request().postDataJSON());
        scenario.approved = true;
        return route.fulfill({ json: { exam_id: EXAM_ID, status: "ready", total_questions: 1 } });
      });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, {
        waitUntil: "domcontentloaded",
      });
      await openAssessmentWorkAction(page, "materials", "source");
      const review = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
      await expect(review.getByText("해설 원본 4쪽")).toBeVisible();
      const ocr = review.getByRole("checkbox", { name: /이 텍스트가 원본과 같을 때만/ });
      await expect(ocr).toBeVisible();
      await expect(ocr).not.toBeChecked();
      await review.getByRole("textbox", { name: "3번 정답" }).fill("2");
      await review.getByRole("button", { name: /원본 페이지 직접 확인/ }).click();
      await review.getByRole("button", { name: "3번 해설 확대·수정" }).click();
      const modal = page.getByRole("dialog").filter({ hasText: /문제·해설 이미지|3번 (문제|해설) 이미지/ });
      const original = modal.getByRole("button", { name: "등록 원본에서 자르기" });
      const canvas = modal.locator("canvas");
      await original.click();
      await expect(canvas).toHaveJSProperty("width", 720);
      await modal.getByRole("button", { name: "선택 취소" }).click();
      await modal.getByRole("button", { name: "닫기", exact: true }).last().click();
      await page.getByRole("button", { name: "캡처 등록·수정" }).click();
      await modal.getByRole("button", { name: "3번 문제 확대·수정" }).click();
      await original.click();
      await expect(canvas).toHaveJSProperty("width", 660);
      await modal.getByRole("button", { name: "선택 취소" }).click();
      await modal.getByRole("button", { name: "목록으로" }).click();
      await modal.getByRole("button", { name: "3번 해설 확대·수정" }).click();
      await original.click();
      await expect(canvas).toHaveJSProperty("width", 720);
      await modal.getByRole("button", { name: "영역 초기화" }).click();
      const jump = modal.getByRole("spinbutton", { name: "이동할 쪽" });
      await jump.fill("6");
      await modal.getByRole("button", { name: "쪽 이동" }).click();
      await expect(modal.getByRole("alert")).toContainText("1~5");
      const save = modal.getByRole("button", { name: "선택 영역 저장" });
      await expect(save).toBeEnabled();
      await jump.fill("5");
      await jump.press("Enter");
      await expect(canvas).toHaveJSProperty("width", 750);
      await expect(save).toBeDisabled();
      await modal.getByRole("button", { name: "이전 쪽" }).click();
      await expect(canvas).toHaveJSProperty("width", 720);
      await expect.poll(() => modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
      expect(downloads).toBe(2);
      await modal.getByRole("button", { name: "영역 초기화" }).click();
      await save.click();
      await expect(modal.getByText(/3번 해설 이미지를 저장했습니다/)).toBeVisible();
      await modal.getByRole("button", { name: "닫기", exact: true }).last().click();
      await expect(review.getByRole("button", { name: /직접 등록 권장/ })).toHaveAttribute("data-active", "");
      await expect(ocr).toHaveCount(0);
      await review.getByRole("button", { name: "1개 문항 확정" }).click();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ items: [{ id: 3001, answer: "2", image_version: "2",
        explanation_variant: "reconstructed", include_explanation_text: false }] });
    });

    test(`${width}px 혼합형의 선택형 수는 명시적으로만 변경하며 원본 높이를 보존한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const scenario = { id: 3004, approved: false };
      await installApi(page, { segmentationStatus: "review_required", segmentationWarnings: scenario });
      const writes: Array<{ items: Array<Record<string, unknown>> }> = [];
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/approve/`, (route) => {
        writes.push(route.request().postDataJSON());
        scenario.approved = true;
        return route.fulfill({ json: { exam_id: EXAM_ID, status: "ready", total_questions: 2 } });
      });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, {
        waitUntil: "domcontentloaded",
      });
      await openAssessmentWorkAction(page, "materials", "source");
      const region = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
      const confirm = region.getByRole("checkbox", { name: /원본과 대조해/ });
      const count = region.getByRole("spinbutton", { name: "선택형 문항 수" });
      const approve = region.getByRole("button", { name: "2개 문항 확정" });
      await expect(count).toHaveValue("2");
      await confirm.check();
      await expect(approve).toBeDisabled();
      await count.fill("1");
      await expect(confirm).not.toBeChecked();
      await expect(region.getByText(/선택형 문항 수가 2개에서 1개로/)).toBeVisible();
      await expect(region.getByText("답변형 문항 번호", { exact: true })).toBeVisible();
      await expect.poll(() => region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
      await confirm.check();
      await approve.click();
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]).toMatchObject({ reviewed_grading_mode: "mixed", reviewed_choice_count: 2, mixed_choice_count: 1 });
      for (const item of writes[0].items) expect(item).not.toHaveProperty("problem_crop_ratio");
    });

    test(`${width}px 혼합형에서 한 문항만 남으면 보완 방법을 안내한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, {
        segmentationStatus: "review_required",
        segmentationWarnings: { id: 3003, approved: false },
      });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, {
        waitUntil: "domcontentloaded",
      });
      await openAssessmentWorkAction(page, "materials", "source");
      const region = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
      await region.getByRole("checkbox", { name: /원본과 대조해/ }).check();
      await expect(region.getByText(/혼합형은 선택형과 답변형을 각각/)).toBeVisible();
      await expect(region.getByRole("button", { name: "1개 문항 확정" })).toBeDisabled();
      await expect(region.getByRole("button", { name: "수록 번호 정리" })).toHaveCount(0);
      await expect.poll(() => region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    });

    test(`${width}px 문항 누락 경고와 원본 대조 확인을 검수 후보별로 적용한다`, async ({ page }, testInfo) => {
      const scenario = { id: 3001, approved: false };
      const writes: Array<{ items: Array<{ answer: string; id: number }>; acknowledge_segmentation_warnings?: boolean }> = [];
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, { segmentationStatus: "review_required", segmentationWarnings: scenario });
      await page.route(`**/exams/${EXAM_ID}/segmentation-review/approve/`, async (route) => {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1) {
          await route.fulfill({ status: 409, json: { detail: "검수 내용을 확인하고 다시 시도해 주세요." } });
          return;
        }
        scenario.approved = true;
        await route.fulfill({ json: { exam_id: EXAM_ID, status: "ready", total_questions: 1 } });
      });
      await page.route("**/exams/pdf-extract/", async (route) => {
        expect(route.request().postDataBuffer()!.toString()).not.toContain('name="workbook_answers"');
        scenario.id = 3002;
        await route.fulfill({ status: 202, json: { job_id: "mock-resplit", processing_started: true } });
      });
      await page.route("**/jobs/mock-resplit/", (route) => route.fulfill({
        json: { status: "DONE", result: { total_questions: 1, paired_source_status: "partial" } },
      }));

      const url = `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`;
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await openAssessmentWorkAction(page, "materials", "source");
      const region = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
      const confirm = region.getByRole("checkbox", { name: /원본과 대조해/ });
      const approve = region.getByRole("button", { name: "1개 문항 확정" });
      await expect(region.getByText("누락이 의심되는 문항 1, 2번")).toBeVisible();
      await expect(region.getByText("연결되지 않은 정답 4번")).toBeVisible();
      await expect(region.getByText("연결되지 않은 해설 5번")).toBeVisible();
      await expect(region.getByText("중복되거나 대응이 불확실한 원번호 3번")).toBeVisible();
      await expect(region.getByText("원본 3쪽 · 3번")).toBeVisible();
      await expect(region.getByText("문항 겹침 의심 · 그림 잘림 의심 · 선택지 잘림 의심")).toBeVisible();
      await expect(region).not.toContainText("question_overlap");
      await expect(approve).toBeDisabled();
      await expect.poll(() => region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
      await region.getByRole("alert").screenshot({ path: testInfo.outputPath("warnings.png") });

      await confirm.check();
      await expect(approve).toBeEnabled();
      await region.getByRole("button", { name: "수록", exact: true }).click();
      await expect(confirm).not.toBeChecked();
      await region.getByRole("button", { name: "제외", exact: true }).click();
      await confirm.check();
      await region.getByRole("textbox", { name: "3번 정답" }).fill("1");
      await expect(confirm).not.toBeChecked();
      await expect(approve).toBeDisabled();
      await confirm.check();
      await page.getByRole("button", { name: "정답·해설 보완 인식" }).click();
      const dialog = page.getByRole("dialog").filter({ hasText: "시험 자료 올리기" });
      await dialog.locator('input[type="file"]').first().setInputFiles({
        name: "resplit.pdf", mimeType: "application/pdf", buffer: Buffer.from("mock PDF"),
      });
      await dialog.getByRole("button", { name: "원본 보존 및 번호 인식" }).click();
      await dialog.getByRole("button", { name: "확인", exact: true }).click();
      await expect(region.getByText("문제 이미지 누락")).toBeVisible();
      await expect(confirm).not.toBeChecked();
      await expect(region.getByRole("textbox", { name: "3번 정답" })).toHaveValue("4");
      await confirm.check();
      await expect(approve).toBeDisabled();
      await expect.poll(() => region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
      await region.getByRole("button", { name: "수록 번호 정리" }).click();
      await expect(confirm).not.toBeChecked();
      await expect(region.getByText("원본 3쪽 · 3번")).toBeVisible();
      const answer = region.getByRole("textbox", { name: "1번 정답" });
      await expect(answer).toHaveValue("4");
      await answer.clear();
      await expect(region.getByText("선택형 1번 정답을 입력해 주세요.")).toBeVisible();
      await confirm.check();
      await expect(approve).toBeDisabled();
      await answer.fill("2");
      await confirm.check();
      await region.locator("footer").screenshot({ path: testInfo.outputPath("approval.png") });
      await approve.click();
      await expect(page.getByText("검수 내용을 확인하고 다시 시도해 주세요.").first()).toBeVisible();
      await expect(answer).toHaveValue("2");
      await expect(confirm).toBeChecked();
      await approve.click();
      await expect(page.getByText("시험지 원본 준비 완료", { exact: true })).toBeVisible();
      expect(writes).toHaveLength(2);
      expect(writes[0]).toEqual(writes[1]);
      expect(writes[1].acknowledge_segmentation_warnings).toBe(true);
      expect(writes[1].items[0]).toMatchObject({ id: 3002, number: 1, answer: "2" });
      await page.reload({ waitUntil: "domcontentloaded" });
      await openAssessmentWorkAction(page, "materials", "source");
      await expect(page.getByText("시험지 원본 준비 완료", { exact: true })).toBeVisible();
      await expect(region).toHaveCount(0);
    });
  }

  test("한글 조절용 이미지 로드 실패 후 검수 입력을 보존해 복구한다", async ({ page }) => {
    const options = { segmentationStatus: "review_required" as const, previewUnavailable: true };
    await installApi(page, options);
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`, {
      waitUntil: "domcontentloaded",
    });
    await openAssessmentWorkAction(page, "materials", "source");
    const region = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
    const answer = region.getByRole("textbox", { name: "3번 정답" });
    await answer.fill("2");
    await expect(region.getByText(/조절용 원본을 불러오지 못해/)).toBeVisible();
    await expect(region.getByRole("slider")).toHaveCount(0);
    options.previewUnavailable = false;
    await region.getByRole("button", { name: "미리보기 다시 불러오기" }).click();
    const slider = region.getByRole("slider", { name: "3번 문제 영역 높이" });
    await expect(slider).toHaveValue("30");
    await expect(answer).toHaveValue("2");
    await slider.fill("54");
    await region.getByRole("button", { name: "처음 높이로 되돌리기" }).click();
    await expect(slider).toHaveValue("30");
  });

  test("단일 HWP 문항은 문제 영역을 원본 해설 위에서 직접 조절한다", async ({ page }) => {
    await installApi(page, { segmentationStatus: "review_required" });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );
    await openAssessmentWorkAction(page, "materials", "source");
    const slider = page.getByRole("slider", { name: "3번 문제 영역 높이" });
    await expect(slider).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /원본과 대조해/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "1개 문항 확정" })).toBeEnabled();
    await expect(slider).toHaveValue("30");
    await slider.fill("42");
    await expect(slider).toHaveValue("42");
    await expect(page.getByText("42%", { exact: true })).toBeVisible();
    await expect(page.getByLabel("3번 문제 영역 미리보기")).toBeVisible();
    const endnote = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 1200;
      canvas.getContext("2d")!.fillRect(20, 460, 100, 20);
      return canvas.toDataURL().split(",")[1];
    }), "base64");
    await page.route(`**/exams/${EXAM_ID}/question-images/**`, route => {
      const params = new URL(route.request().url()).searchParams;
      if (!params.has("kind")) return route.fulfill({ json: { status: "review_required", sources: [], items: [] } });
      expect(params.get("kind")).toBe("explanation");
      return route.fulfill({ contentType: "image/png", body: endnote });
    });
    await page.getByRole("button", { name: "3번 문제 확대·수정", exact: true }).click();
    const editor = page.getByRole("dialog").filter({ hasText: "3번 문제 이미지" });
    await editor.getByRole("button", { name: "이 이미지 자르기" }).click();
    await expect(editor.locator("canvas")).toHaveJSProperty("height", 504);
    await editor.getByRole("button", { name: "선택 취소" }).click();
    await editor.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(slider).toHaveValue("42");
    const writes: Array<Record<string, unknown>> = [];
    await page.route("**/exams/*/segmentation-review/approve/", (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { exam_id: EXAM_ID, status: "ready", total_questions: 1 } });
    });
    await page.getByRole("button", { name: "1개 문항 확정" }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).not.toHaveProperty("acknowledge_segmentation_warnings");
    expect(writes[0]).toMatchObject({ items: [{ problem_crop_ratio: 0.42 }] });
  });

  test("한글 본문 문제와 미주 해설을 구조로 분리한 후보를 표시한다", async ({ page }) => {
    await installApi(page, {
      segmentationStatus: "review_required",
      segmentationEngine: "hwp_body_endnote",
      segmentationCropAdjustable: false,
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );

    await openAssessmentWorkAction(page, "materials", "source");
    await expect(page.getByText("한글 본문·미주 분리", { exact: true })).toBeVisible();
    await expect(page.getByRole("slider", { name: "3번 문제 영역 높이" })).toHaveCount(0);
    await expect(page.getByAltText("3번 문제 후보")).toBeVisible();
    await expect(page.getByAltText("3번 번호 확정 원문 해설")).toBeVisible();
    const explanationChoice = page.getByRole("group", { name: "3번 해설 원본 선택" });
    await expect(explanationChoice.getByRole("button", { name: /본문·수식/ })).toHaveAttribute("data-active", "");
    const reviewRegion = page.getByRole("region", { name: "문항·정답·해설 맞춤 확인" });
    await expect(page.getByRole("textbox", { name: "3번 정답" })).toHaveValue("4");
    await expect(page.getByText("부분 인식 · 확정 전 보완 필요", { exact: true })).toBeVisible();
    await reviewRegion.screenshot({ path: "test-results/hwp-explanation-review/default-1100.png" });
    await explanationChoice.getByRole("button", { name: /삽입 그림/ }).click();
    await expect(page.getByAltText("3번 삽입 그림")).toBeVisible();
    await expect(page.getByText(/표지나 인접 문항이 섞일 수 있습니다/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileExplanationChoice = page.getByRole("group", { name: "3번 해설 원본 선택" });
    await mobileExplanationChoice.getByRole("button", { name: /삽입 그림/ }).click();
    await expect(page.getByAltText("3번 삽입 그림")).toBeVisible();
    await mobileExplanationChoice.scrollIntoViewIfNeeded();
    await expect.poll(() => reviewRegion.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
    await reviewRegion.screenshot({ path: "test-results/hwp-explanation-review/source-attachment-390.png" });
  });

  test("O·X는 자동 저장하고 배점 변경은 미리 확인한 뒤 명시적으로 확정한다", async ({ page }) => {
    const apiState = await installApi(page);

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { waitUntil: "domcontentloaded" },
    );

    await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({ timeout: 45_000 });
    await openAssessmentWorkAction(page, "results", "results");
    await expect(page.getByRole("heading", { name: "정오 직접입력", exact: true })).toBeVisible();

    const excelToggle = page.locator("summary").filter({ hasText: "엑셀로 채점 결과 넣기" });
    await excelToggle.click();
    const excelImport = page.getByRole("region", { name: "엑셀로 채점 결과 넣기", exact: true });
    await expect(excelImport.getByText(/오답노트·노트·복습 또는 기존 숫자 0/)).toBeVisible();
    await expect(excelImport).not.toContainText("Ymath");
    await excelToggle.click();

    await page.getByRole("button", { name: "배점 빠른 입력", exact: true }).click();
    const weightList = page.getByRole("textbox", { name: "문항 배점 빠른 입력" });
    await weightList.fill("30");
    await page.getByRole("button", { name: "배점 적용", exact: true }).click();
    await expect(page.getByText(/수정 가능한 2문항.*현재 1개/)).toBeVisible();
    await weightList.fill("30, 70");
    await page.getByRole("button", { name: "배점 적용", exact: true }).click();
    await expect(page.getByText("배점 합계 100점 / 시험 만점 100점", { exact: true })).toBeVisible();
    await expect(page.getByRole("spinbutton", { name: "1번 배점", exact: true })).toHaveValue("30");
    await expect(page.getByRole("spinbutton", { name: "2번 배점", exact: true })).toHaveValue("70");
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("spinbutton", { name: "1번 배점", exact: true })).toHaveValue("40");
    await page.keyboard.press("Control+y");
    await expect(page.getByRole("spinbutton", { name: "1번 배점", exact: true })).toHaveValue("30");

    const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
    const cells = studentRow.getByRole("button", { name: "미입력" });
    await expect(cells).toHaveCount(2);
    await page.getByRole("button", { name: "전원 결시로 설정", exact: true }).click();
    await expect(studentRow.getByRole("button", { name: "결시", exact: true })).toBeVisible();
    await page.keyboard.press("Control+z");
    await expect(studentRow.getByRole("button", { name: "응시", exact: true })).toBeVisible();
    await cells.nth(0).evaluate((element) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", "\t.");
      element.dispatchEvent(new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboard,
      }));
    });
    await expect(studentRow.getByRole("button", { name: "O" })).toHaveCount(1);
    await expect(studentRow.getByRole("button", { name: "X" })).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);
    await page.keyboard.press("Control+y");
    await expect(studentRow.getByRole("button", { name: "X" })).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);

    await page.getByRole("button", { name: "빈칸 2칸 O로", exact: true }).click();
    await expect(studentRow.getByRole("button", { name: "O" })).toHaveCount(2);
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    const filledRequestCount = apiState.postedRows.length;
    const pausedAt = await page.evaluate(() => Date.now());
    await page.clock.install({ time: pausedAt - 60 * 60 * 1000 });
    await page.clock.pauseAt(pausedAt);
    await page.keyboard.press("Control+z");
    await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);
    await page.clock.runFor(500);
    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("미저장 · 빈칸 입력 필요");
    expect(apiState.postedRows).toHaveLength(filledRequestCount);
    await expect(studentRow.getByRole("button", { name: "미입력" })).toHaveCount(2);
    await page.clock.resume();

    await cells.nth(0).press("o");
    await studentRow.getByRole("button", { name: "미입력" }).press("0");
    await expect(studentRow.getByRole("button", { name: "O" })).toHaveCount(1);
    await expect(studentRow.getByRole("button", { name: "오답노트" })).toHaveCount(1);

    await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
    const autosaveRequestCount = apiState.postedRows.length;
    expect(autosaveRequestCount).toBeGreaterThan(0);

    await page.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await expect(page.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "1명 성적 확정", exact: true }).click();

    await expect.poll(() => apiState.applied).toBe(true);
    await expect.poll(() => apiState.postedRows.length).toBe(autosaveRequestCount + 2);
    expect(apiState.postedRows.slice(-2)).toEqual([
      expect.objectContaining({
        apply: false,
        question_scores: {
          [String(QUESTION_IDS[0])]: 30,
          [String(QUESTION_IDS[1])]: 70,
        },
        expected_question_scores: {
          [String(QUESTION_IDS[0])]: 40,
          [String(QUESTION_IDS[1])]: 60,
        },
        rows: [expect.objectContaining({
          enrollment_id: ENROLLMENT_ID,
          attendance: "present",
          cells: {
            [String(QUESTION_IDS[0])]: { state: "correct" },
            [String(QUESTION_IDS[1])]: { state: "review" },
          },
        })],
      }),
      expect.objectContaining({
        apply: true,
        question_scores: {
          [String(QUESTION_IDS[0])]: 30,
          [String(QUESTION_IDS[1])]: 70,
        },
        rows: [expect.objectContaining({
          enrollment_id: ENROLLMENT_ID,
          attendance: "present",
        })],
      }),
    ]);

    await expect(studentRow.getByRole("button", { name: "O" })).toHaveCount(1);
    await expect(studentRow.getByRole("button", { name: "오답노트" })).toHaveCount(1);
    await expect(page.getByText("확정 전 변경사항", { exact: true })).toHaveCount(0);
  });

  test("OMR 없는 학생의 답안을 미리 채점한 뒤 한 번에 확정한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    const apiState = await installApi(page, { gradingMode: "choice", editable: false, resultRows: [] });
    let attendanceStatus = "ONLINE";
    let rosterReads = 0;
    await page.route("**/lectures/attendance/?**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("ordering") !== "name") return route.fallback();
      expect(params.get("session")).toBe(String(SESSION_ID));
      rosterReads += 1;
      return route.fulfill({ json: {
        count: 1, next: null, results: [{ id: 1, enrollment_id: ENROLLMENT_ID, status: attendanceStatus }],
      } });
    });
    await gotoAndSettle(page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { timeout: 60_000 });
    await openAssessmentWorkAction(page, "results", "results");

    const missing = page.getByRole("region", { name: "답안 없는 시험 대상자" });
    const missingToggle = page.locator("summary").filter({ hasText: "답안 없는 시험 대상자" });
    await expect(missingToggle).toContainText("1명");
    await expect(missing).toBeHidden();
    expect(rosterReads).toBe(0);
    await missingToggle.click();
    await expect(missing).toContainText("출결 영상");
    await expect(missing).toContainText("답안 미등록");
    await missing.getByRole("button", { name: "김학생 · 답안 입력" }).click();
    const editor = page.getByRole("region", { name: "김학생 오프라인 답안 입력" });
    await expect(editor).toBeVisible();
    expect((await editor.boundingBox())?.width).toBeGreaterThanOrEqual(360);
    await expect(editor.getByRole("button", { name: "채점 미리보기" })).toBeEnabled();
    await editor.getByRole("group", { name: "1번 답안" }).getByRole("button", { name: "4" }).click();
    await editor.getByRole("textbox", { name: "2번 숫자 답안" }).fill("7");
    await editor.getByRole("button", { name: "채점 미리보기" }).click();
    await expect(editor).toContainText("미리보기 · 100/100점");
    await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toContainText("결과 0명");
    await editor.screenshot({ path: testInfo.outputPath("offline-answer-desktop.png") });

    await page.setViewportSize({ width: 390, height: 844 });
    attendanceStatus = "INACTIVE";
    await gotoAndSettle(page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { timeout: 60_000 });
    await openAssessmentWorkAction(page, "results", "results");
    await missingToggle.click();
    await expect(missing).toContainText("출결 부재");
    await missing.getByRole("button", { name: "김학생 · 답안 입력" }).click();
    expect((await editor.boundingBox())?.width).toBeGreaterThanOrEqual(380);
    expect((await editor.getByRole("heading", { name: "김학생 · 오프라인 답안 입력" }).boundingBox())?.y).toBeGreaterThanOrEqual(56);
    expect((await editor.getByRole("group", { name: "1번 답안" }).getByRole("button", { name: "4" }).boundingBox())?.width).toBeGreaterThanOrEqual(44);
    await expect(editor.getByRole("button", { name: "채점 미리보기" })).toBeEnabled();
    await editor.getByRole("group", { name: "1번 답안" }).getByRole("button", { name: "4" }).click();
    await editor.getByRole("textbox", { name: "2번 숫자 답안" }).fill("7");
    await editor.getByRole("button", { name: "채점 미리보기" }).click();
    await expect(editor).toContainText("미리보기 · 100/100점");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await editor.screenshot({ path: testInfo.outputPath("offline-answer-390.png") });
    await editor.getByRole("button", { name: "답안 확정" }).click();
    await expect.poll(() => apiState.offlineAnswerWrites.filter((write) => write.apply).length).toBe(1);
    expect(apiState.offlineAnswerWrites.find((write) => write.apply)?.preview_token).toBe("offline-preview-v1");
    await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toContainText("김학생");
    await expect(missingToggle).toContainText("0명");
  });

  test("결시로 기록된 학생도 늦은 오프라인 답안을 입력할 수 있다", async ({ page }) => {
    await installApi(page, { gradingMode: "choice", editable: false, resultRows: [{
      enrollment_id: ENROLLMENT_ID, student_name: "김학생", result_status: "NOT_SUBMITTED",
      meta_status: "NOT_SUBMITTED", final_score: null, ranking_score: null,
    }] });
    await page.route("**/lectures/attendance/?**", (route) => route.fulfill({ json: {
      count: 0, next: null, results: [],
    } }));
    await gotoAndSettle(page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { timeout: 60_000 });
    await openAssessmentWorkAction(page, "results", "results");
    const missing = page.getByRole("region", { name: "답안 없는 시험 대상자" });
    const missingToggle = page.locator("summary").filter({ hasText: "답안 없는 시험 대상자" });
    await expect(missingToggle).toContainText("1명");
    await missingToggle.click();
    await expect(missing).toContainText("결시 처리");
    await expect(missing).toContainText("이 차시 출결 기록 없음");
    await missing.getByRole("button", { name: "김학생 · 답안 입력" }).click();
    await expect(page.getByRole("region", { name: "김학생 오프라인 답안 입력" })).toBeVisible();
  });

  test("학생별 결과가 1차 등수 점수와 최종점수를 구분하고 전체 행을 정렬·필터한다", async ({ page }, testInfo) => {
    page.setDefaultTimeout(30_000);
    page.setDefaultNavigationTimeout(60_000);
    await installApi(page, {
      resultRows: [
        {
          enrollment_id: 902,
          student_name: "이도규",
          first_submission_method: "online",
          exam_max_score: 20,
          rank: 2,
          ranking_score: 19,
          final_score: 20,
          cohort_size: 3,
          result_status: "DONE",
          achievement: "FAIL",
          passed: false,
          final_pass: false,
          clinic_required: false,
          lecture_title: "공통수학2 정규반",
          lecture_color: "#3b82f6",
          lecture_chip_label: "수2",
        },
        {
          enrollment_id: 901,
          student_name: "심하윤",
          first_submission_method: "paper",
          exam_max_score: 20,
          rank: 1,
          ranking_score: 20,
          final_score: 19,
          cohort_size: 3,
          result_status: "DONE",
          achievement: "FAIL",
          passed: false,
          final_pass: false,
          clinic_required: false,
          lecture_title: "공통수학2 정규반",
          lecture_color: "#3b82f6",
          lecture_chip_label: "수2",
        },
        {
          enrollment_id: 903,
          student_name: "한경석",
          rank: null,
          ranking_score: null,
          final_score: null,
          cohort_size: null,
          result_status: "NOT_SUBMITTED",
          meta_status: "NOT_SUBMITTED",
          achievement: "NOT_SUBMITTED",
          passed: null,
          final_pass: null,
          clinic_required: false,
          lecture_title: "공통수학2 정규반",
          lecture_color: "#3b82f6",
          lecture_chip_label: "수2",
        },
      ],
    });
    await page.route(`**/results/admin/exams/${EXAM_ID}/enrollments/${ENROLLMENT_ID}/`, (route) => route.fulfill({ json: {
      enrollment_id: ENROLLMENT_ID, total_score: 20, max_score: 100, attempt_id: 1,
      items: [{
        question_id: QUESTION_IDS[0], question_number: 1, answer: "4",
        score: 20, max_score: 40, is_correct: false,
      }],
    } }));
    await gotoAndSettle(
      page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
      { timeout: 60_000 },
    );
    await page.setViewportSize({ width: 1600, height: 900 });
    await openAssessmentWorkAction(page, "results", "results");

    const resultRegion = page.getByRole("region", { name: "시험 학생별 결과" });
    const resultRows = resultRegion.locator("tbody tr");
    await expect(resultRegion).toContainText("1차점수 기준 · 동점 인원 반영");
    await expect(resultRows).toHaveCount(3);
    await expect(resultRows.nth(0)).toContainText("심하윤");
    await expect(resultRows.nth(0)).toContainText("최종 19");
    await expect(resultRows.nth(0)).toContainText("완료");
    await expect(resultRows.nth(1)).toContainText("이도규");
    const table = resultRegion.getByRole("table");
    expect((await table.boundingBox())!.width).toBeGreaterThan((await resultRegion.boundingBox())!.width * 0.95);
    const answerButton = resultRegion.getByRole("button", { name: "심하윤 답안 상세" });
    await answerButton.press("Enter");
    const answer = page.getByRole("dialog", { name: "심하윤 답안 상세" });
    await expect(answer.getByRole("tab", { name: "답안지" })).toBeVisible();
    expect((await answer.boundingBox())!.height).toBeLessThan(620);
    await answer.screenshot({ path: testInfo.outputPath("answer-detail-desktop.png") });
    await page.keyboard.press("Escape");
    await expect(answer).toBeHidden();
    await expect(answerButton).toBeFocused();
    await resultRegion.screenshot({ path: testInfo.outputPath("results-desktop-1600.png") });

    const method = resultRegion.getByRole("combobox", { name: "1차 제출 방식" });
    await expect(resultRegion).toContainText("전체 · 확정 2명 · 평균 19.5점");
    await method.selectOption("online");
    await expect(resultRegion).toContainText("온라인 · 확정 1명 · 평균 19점");
    await expect(resultRows).toHaveCount(1);
    await expect(resultRows.first()).toContainText("이도규");
    await expect(resultRegion.locator('[title="1명 중 1등 · 1차 점수 기준"]')).toBeVisible();
    await method.selectOption("all");
    await resultRegion.getByRole("combobox", { name: "시험 결과 정렬" }).selectOption("final_score");
    await expect(resultRows.nth(0)).toContainText("이도규");
    await resultRegion.getByRole("combobox", { name: "시험 결과 상태 필터" }).selectOption("waiting");
    await expect(resultRows).toHaveCount(1);
    await expect(resultRows.nth(0)).toContainText("한경석");
    await expect(resultRows.nth(0)).toContainText("미제출");

    await resultRegion.getByRole("combobox", { name: "시험 결과 상태 필터" }).selectOption("all");
    await resultRegion.getByRole("searchbox", { name: "시험 결과 학생 검색" }).fill("심하");
    await expect(resultRows).toHaveCount(1);
    await expect(resultRows.nth(0)).toContainText("심하윤");

    await resultRegion.getByRole("searchbox", { name: "시험 결과 학생 검색" }).fill("");
    await resultRegion.getByRole("combobox", { name: "시험 결과 정렬" }).selectOption("rank");
    await page.setViewportSize({ width: 390, height: 844 });
    await openAssessmentWorkAction(page, "results", "results");
    await expect(resultRegion).toBeVisible();
    await resultRegion.scrollIntoViewIfNeeded();
    await method.selectOption("paper");
    await expect(resultRegion).toContainText("종이 OMR · 확정 1명 · 평균 20점");
    await expect(resultRegion.locator("button:visible")).toHaveCount(1);
    await method.selectOption("all");
    const mobileResultRows = resultRegion.locator("button:visible");
    await expect(mobileResultRows).toHaveCount(3);
    await expect(mobileResultRows.nth(0)).toContainText("심하윤");
    await expect(mobileResultRows.nth(0)).toContainText("수2");
    await expect(mobileResultRows.nth(0)).toContainText("1차 20점");
    await expect(mobileResultRows.nth(0)).toContainText("최종 19점");
    await expect(mobileResultRows.nth(0)).toContainText("완료");
    const firstMobileName = mobileResultRows.nth(0).locator(".student-name-chip__name");
    await expect.poll(() => firstMobileName.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
    await expect.poll(() => page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    )).toBe(true);
    await expect.poll(() => resultRegion.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
    await mobileResultRows.nth(0).click();
    await expect(answer).toBeInViewport();
    await expect(answer.getByRole("tab", { name: "답안지" })).toBeVisible();
    const mobileAnswer = (await answer.boundingBox())!;
    expect(mobileAnswer.x).toBeGreaterThanOrEqual(0);
    expect(mobileAnswer.x + mobileAnswer.width).toBeLessThanOrEqual(390);
    await answer.screenshot({ path: testInfo.outputPath("answer-detail-390.png") });
    await page.keyboard.press("Escape");
    await expect(mobileResultRows.nth(0)).toBeFocused();
    await resultRegion.screenshot({ path: testInfo.outputPath("results-mobile-390.png") });
    await page.screenshot({ path: testInfo.outputPath("results-mobile-page-390.png"), fullPage: true });
  });

  test.describe("운영체제·브라우저 단축키", { tag: "@manual-grading-shortcuts" }, () => {
    for (const shortcut of [
      { platform: "Win32", modifier: "Control", label: "Ctrl" },
      { platform: "MacIntel", modifier: "Meta", label: "⌘" },
    ] as const) {
      test(`${shortcut.label} 단축키로 실행 취소·다시 실행·즉시 저장을 처리한다`, async ({ page }) => {
        await page.addInitScript(({ platform }) => {
          Object.defineProperty(navigator, "platform", {
            configurable: true,
            get: () => platform,
          });
        }, { platform: shortcut.platform });
        const apiState = await installApi(page);

        await gotoAndSettle(
          page,
          `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
          { timeout: 60_000 },
        );
        await expect(page.getByRole("heading", { name: "7월 진단평가", exact: true })).toBeVisible({
          timeout: 60_000,
        });
        await openAssessmentWorkAction(page, "results", "results");
        await expect(page.getByRole("heading", { name: "정오 직접입력", exact: true })).toBeVisible();

        const hints = page.getByLabel("정오표 입력 도움말");
        await expect(hints.getByText("방향키 셀 이동", { exact: true })).toBeVisible();
        await expect(hints.getByText("Space 상태 변경", { exact: true })).toBeVisible();
        await expect(hints.getByText("Enter 아래 칸", { exact: true })).toBeVisible();
        await expect(hints.getByText(`${shortcut.label}+V 엑셀 붙여넣기`, { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "마지막 변경 실행 취소" })).toBeVisible();
        await expect(page.getByRole("button", { name: "마지막 변경 다시 실행" })).toBeVisible();

        const pausedAt = await page.evaluate(() => Date.now());
        await page.clock.install({ time: pausedAt - 60 * 60 * 1000 });
        await page.clock.pauseAt(pausedAt);
        const studentRow = page.getByRole("row").filter({ hasText: "김학생" });
        const firstCell = studentRow.locator('[data-row-index="0"][data-column-index="0"]');
        await firstCell.press("o");
        await page.keyboard.press(`${shortcut.modifier}+z`);
        await expect(firstCell).toHaveAccessibleName("김학생 1번 미입력");
        await page.keyboard.press(`${shortcut.modifier}+Shift+z`);
        await expect(firstCell).toHaveAccessibleName("김학생 1번 O");
        await studentRow.locator('[data-row-index="0"][data-column-index="1"]').press("x");

        await page.evaluate(() => {
          window.addEventListener("keydown", (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
              document.documentElement.dataset.saveShortcutPrevented = String(event.defaultPrevented);
            }
          });
        });
        await page.keyboard.press(`${shortcut.modifier}+s`);
        await expect(page.getByRole("status", { name: "정오 자동 저장 상태" })).toContainText("저장됨");
        await expect.poll(() => page.locator("html").getAttribute("data-save-shortcut-prevented")).toBe("true");
        await expect.poll(() => apiState.applied).toBe(true);
        await expect.poll(() => apiState.postedRows.length).toBe(1);
        await page.clock.runFor(500);
        expect(apiState.postedRows).toHaveLength(1);
        await page.clock.resume();
        await page.reload();
        await openAssessmentWorkAction(page, "results", "results");
        await expect(page.getByRole("row").filter({ hasText: "김학생" }).locator('[data-row-index="0"][data-column-index="0"]'))
          .toHaveAccessibleName("김학생 1번 O");
        expect(apiState.postedRows).toHaveLength(1);
      });
    }
  });

  test("한글 입력 상태에서도 영문 물리키로 O·X·오답노트를 연속 입력한다", async ({ page }) => {
    await installApi(page);

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    const cells = dialog.locator("[data-manual-grade-cell]");
    await expect(cells).toHaveCount(2);
    const cdp = await page.context().newCDPSession(page);
    const pressPhysicalKey = async (
      key: string,
      code: string,
      virtualKeyCode: number,
    ) => {
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: virtualKeyCode,
        nativeVirtualKeyCode: virtualKeyCode,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode: virtualKeyCode,
        nativeVirtualKeyCode: virtualKeyCode,
      });
    };

    await expect(cells.first()).toBeFocused();
    await pressPhysicalKey("ㅐ", "KeyO", 79);
    await expect(cells.nth(0)).toHaveAccessibleName("김학생 1번 O");
    await expect(cells.nth(1)).toBeFocused();

    await pressPhysicalKey("ㅌ", "KeyX", 88);
    await expect(cells.nth(1)).toHaveAccessibleName("김학생 2번 X");

    await cells.nth(0).focus();
    await pressPhysicalKey("0", "Digit0", 48);
    await expect(cells.nth(0)).toHaveAccessibleName("김학생 1번 오답노트");
    await expect(cells.nth(1)).toBeFocused();

    await dialog.getByRole("button", { name: "단축키 설정" }).click();
    const correctShortcut = dialog.getByRole("textbox", { name: "정답 단축키" });
    const incorrectShortcut = dialog.getByRole("textbox", { name: "오답 단축키" });
    const reviewShortcut = dialog.getByRole("textbox", { name: "오답노트 단축키" });
    await correctShortcut.press("a");
    await incorrectShortcut.press("s");
    await reviewShortcut.press("d");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByText("A 키", { exact: true })).toBeVisible();
    await expect(dialog.getByText("S 키", { exact: true })).toBeVisible();
    await expect(dialog.getByText("D 키", { exact: true })).toBeVisible();

    await cells.nth(0).focus();
    await pressPhysicalKey("ㅁ", "KeyA", 65);
    await expect(cells.nth(1)).toBeFocused();
    await pressPhysicalKey("ㅇ", "KeyD", 68);
    await expect(cells.nth(0)).toHaveAccessibleName("김학생 1번 O");
    await expect(cells.nth(1)).toHaveAccessibleName("김학생 2번 오답노트");
  });

  for (const width of [390, 1366]) {
    test(`성적 탭의 시험 성적 분석이 ${width}px에서 현재 강의의 리포트로 바로 이동한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await installApi(page, {
        resultRows: [{
          enrollment_id: ENROLLMENT_ID, student_name: "김학생", result_status: "DONE",
          rank: 1, ranking_score: 80, final_score: 80, cohort_size: 1,
        }],
      });

      await gotoAndSettle(
        page,
        `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
        { timeout: 30_000 },
      );
      await revealScoreManagement(page);
      const shortcut = page.getByRole("button", { name: "시험 성적 분석", exact: true });
      await expect(shortcut).toBeEnabled({ timeout: 60_000 });
      const [analysis] = await Promise.all([
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname.endsWith(`/exams/${EXAM_ID}/analysis-insights/`)
            && url.searchParams.get("lecture_id") === String(LECTURE_ID);
        }, { timeout: 25_000 }),
        shortcut.click(),
      ]);
      expect(analysis.ok()).toBe(true);
      await expect(page.locator("[data-manual-grade-cell]").first()).toBeVisible();
      const report = page.getByRole("region", { name: "시험 성적 분석", exact: true });
      await expect(report).toBeFocused();
      await expect(report.getByRole("heading", { name: "시험 성적 분석" })).toBeInViewport();
      await expect(report).toContainText("80.0점");
      await expect(page.getByRole("dialog", { name: "분석할 시험 선택" })).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await testInfo.attach("성적 탭에서 연 시험 분석", {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      });
      await page.goBack();
      await revealScoreManagement(page);
      await expect(page.getByRole("button", { name: "시험 성적 분석", exact: true })).toBeVisible();
    });
  }

  test("선택형 시험명은 직접 채점표 대신 OMR 검토를 연다", async ({ page }) => {
    await installApi(page, {
      gradingMode: "choice",
      editable: false,
      initialStates: ["correct", "incorrect"],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "OMR 검토");

    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog).toBeVisible();
    await expect(omrDialog.getByText("7월 진단평가", { exact: true })).toBeVisible();
    await expect(omrDialog.getByRole("button", { name: "OMR 답안 등록" })).toBeVisible();
    await expect(omrDialog.getByText("등록된 OMR 답안이 없습니다.", { exact: true })).toBeVisible();

    // Exercise the entry transition itself, without relying on CI frame timing.
    const motionStyle = await page.addStyleTag({ content: ".admin-modal { animation-duration: 4s !important; animation-delay: -1s !important; animation-play-state: paused !important; }" });
    await omrDialog.getByRole("button", { name: "OMR 답안 등록" }).click();
    const uploadDialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await expect(uploadDialog).toBeVisible();
    await expect(uploadDialog.getByText("7월 진단평가", { exact: true })).toBeVisible();
    await expect(uploadDialog.getByText("스캔본·촬영 사진 선택", { exact: true })).toBeVisible();
    // The visible appear-start frame precedes the frame that creates the animation.
    await expect.poll(() => uploadDialog.evaluate((dialog) =>
      (dialog.closest(".admin-modal") ?? dialog).getAnimations().filter((animation) =>
        Number(animation.effect?.getTiming().duration) > 0).length,
    )).toBeGreaterThan(0);
    const closeBounds = await uploadDialog.evaluate((dialog) => {
      const panel = dialog.closest(".admin-modal") ?? dialog;
      const animations = panel.getAnimations().filter((animation) =>
        Number(animation.effect?.getTiming().duration) > 0);
      const close = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent?.trim() === "닫기")!;
      const at = (fraction: number) => {
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) * fraction;
        }
        const { x, y, width, height } = close.getBoundingClientRect();
        return { x, y, width, height };
      };
      const early = at(0.25);
      const late = at(0.75);
      for (const animation of animations) animation.play();
      return { count: animations.length, early, late };
    });
    expect(closeBounds.count).toBeGreaterThan(0);
    expect(closeBounds.early).toEqual(closeBounds.late);
    await motionStyle.evaluate((style) => style.remove());
    await test.info().attach("omr-upload-desktop", {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(omrDialog).toBeVisible();
    await expect(page.getByRole("heading", { name: "OMR 자동채점 결과" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "입력 내용 확인", exact: true })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await omrDialog.getByRole("button", { name: "OMR 답안 등록" }).click();
    await expect(uploadDialog).toBeVisible();
    const mobileBounds = await uploadDialog.boundingBox();
    expect(mobileBounds!.x).toBeGreaterThanOrEqual(0);
    expect(mobileBounds!.x + mobileBounds!.width).toBeLessThanOrEqual(390);
    await test.info().attach("omr-upload-390", {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(omrDialog).toBeVisible();
  });

  test("제출 목록은 안전한 미리보기와 식별 대상 직접 검토·표시 회전을 제공한다", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const apiState = await installApi(page, {
      gradingMode: "choice",
      editable: false,
      submissionRows: [
        {
          id: DONE_SUBMISSION_ID,
          enrollment_id: ENROLLMENT_ID,
          student_name: "완료 학생",
          status: "done",
          source: "omr_scan",
          score: 85,
          file_key: "tenants/hakwonplus/submissions/done.png",
          file_type: "image/png",
          file_size: 2048,
          lecture_title: "공통수학2 정규반",
          lecture_color: "#2563eb",
          lecture_chip_label: "수2",
          created_at: "2026-08-26T16:59:00+09:00",
          has_file: true,
          manual_review_required: false,
          manual_review_reasons: ["IDENTIFIER_NO_ENROLLMENT_MATCH", "IDENTIFIER_INCOMPLETE"],
          identifier_status: "matched",
        },
        {
          id: NOID_SUBMISSION_ID,
          enrollment_id: 0,
          student_name: "",
          status: "needs_identification",
          source: "omr_scan",
          score: null,
          file_key: "tenants/hakwonplus/submissions/noid.png",
          file_type: "image/png",
          file_size: 2048,
          lecture_title: "공통수학2 정규반",
          lecture_color: "#2563eb",
          lecture_chip_label: "수2",
          created_at: "2026-08-26T16:59:00+09:00",
          has_file: true,
          manual_review_required: true,
          manual_review_reasons: ["IDENTIFIER_NO_ENROLLMENT_MATCH", "ANSWER_SCORE_AMBIGUOUS"],
          identifier_status: "missing",
        },
      ],
      failFirstRotateRescan: true,
    });

    await gotoAndSettle(
      page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
    );
    await openAssessmentWorkAction(page, "submissions", "submissions");

    const viewButton = page.getByRole("button", { name: "보기", exact: true });
    await expect(viewButton).toBeVisible();
    const popupPromise = page.waitForEvent("popup");
    await viewButton.evaluate((button) => {
      button.click();
      button.click();
    });
    const popup = await popupPromise;
    await expect.poll(() => apiState.previewRequestCount).toBe(1);
    // The counter increments before the deferred response. Finish that request
    // before arming a failure for the next logical preview operation.
    await expect(popup).toHaveURL(`${BASE}/favicon.svg?submission=${DONE_SUBMISSION_ID}`);
    expect(apiState.inventoryPresignCount).toBe(0);
    expect(page.context().pages()).toHaveLength(2);
    await popup.close();

    apiState.failNextPreview();
    const failedPopupPromise = page.waitForEvent("popup");
    await viewButton.evaluate((button) => {
      button.click();
      button.click();
    });
    const failedPopup = await failedPopupPromise;
    await expect.poll(() => apiState.previewRequestCount).toBe(2);
    await expect.poll(() => failedPopup.isClosed()).toBe(true);
    await expect(page.getByRole("status").filter({ hasText: "파일을 열 수 없습니다." })).toHaveCount(1);

    const recoveredPopupPromise = page.waitForEvent("popup");
    await viewButton.click();
    const recoveredPopup = await recoveredPopupPromise;
    await expect(recoveredPopup).toHaveURL(`${BASE}/favicon.svg?submission=${DONE_SUBMISSION_ID}`);
    expect(apiState.previewRequestCount).toBe(3);
    await expect(page.getByRole("status").filter({ hasText: "파일을 열 수 없습니다." })).toHaveCount(0);
    await recoveredPopup.close();

    await page.getByRole("button", { name: "식별하기", exact: true }).click();
    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog).toBeVisible();
    await expect.poll(() => apiState.manualEditGetIds[0]).toBe(NOID_SUBMISSION_ID);
    await expect(omrDialog.locator(".orw-list-row--active")).toContainText("미식별 학생");
    const completedRow = omrDialog.locator(".orw-list-row").filter({ hasText: "완료 학생" });
    await expect(completedRow.locator(".orw-list-row__reasons")).toHaveCount(0);
    await expect(omrDialog.getByText(/IDENTIFIER_|ANSWER_/)).toHaveCount(0);
    const reviewCallout = omrDialog.getByRole("region", { name: "지금 확인할 내용" });
    await expect(reviewCallout).toContainText("학생 연결이 필요합니다.");
    await expect(reviewCallout).toContainText("희미하거나 겹친 표시가 있어 답안 확인이 필요합니다.");
    await reviewCallout.getByRole("button", { name: "학생 연결하기", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "학생 선택", exact: true });
    await expect(picker).toBeVisible();
    await picker.getByRole("button", { name: "닫기", exact: true }).click();
    await reviewCallout.getByRole("button", { name: "답안 수정하기", exact: true }).click();
    await expect(omrDialog.locator(".orw-q-row--focused")).toHaveCount(1);

    const transformedStage = omrDialog.locator(".orw-scan-pane__img-wrap");
    await expect(transformedStage.getByAltText("OMR 스캔 원본")).toBeVisible();
    await expect(transformedStage.locator(".orw-bbox-overlay")).toBeVisible();
    await expect(transformedStage).toHaveCSS("transition-duration", "0s");
    expect(await transformedStage.evaluate((stage) => {
      const image = stage.querySelector("img");
      const overlay = stage.querySelector(".orw-bbox-overlay");
      return image?.parentElement === stage && overlay?.parentElement === stage;
    })).toBe(true);

    const scanFrame = omrDialog.locator(".orw-scan-pane__stage");
    const scanBody = omrDialog.locator(".orw-scan-pane__body");
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "0");
    await omrDialog.getByRole("button", { name: "확대" }).click();
    await omrDialog.getByRole("button", { name: "확대" }).click();
    const zeroFrame = await scanFrame.boundingBox();
    expect(zeroFrame).not.toBeNull();

    await omrDialog.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "90");
    await expect(transformedStage).toHaveCSS("transform", /matrix/);
    const ninetyFrame = await scanFrame.boundingBox();
    expect(ninetyFrame).not.toBeNull();
    expect(Math.abs((ninetyFrame?.width ?? 0) - (zeroFrame?.height ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs((ninetyFrame?.height ?? 0) - (zeroFrame?.width ?? 0))).toBeLessThanOrEqual(1);
    const ninetyScroll = await scanBody.evaluate((body) => {
      const stage = body.querySelector<HTMLElement>(".orw-scan-pane__stage");
      const style = getComputedStyle(body);
      return {
        scrollWidth: body.scrollWidth,
        scrollHeight: body.scrollHeight,
        requiredWidth: (stage?.offsetWidth ?? 0) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        requiredHeight: (stage?.offsetHeight ?? 0) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      };
    });
    expect(ninetyScroll.scrollWidth + 1).toBeGreaterThanOrEqual(ninetyScroll.requiredWidth);
    expect(ninetyScroll.scrollHeight + 1).toBeGreaterThanOrEqual(ninetyScroll.requiredHeight);

    await omrDialog.getByRole("button", { name: "왼쪽으로 90도 회전" }).click();
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "0");
    await omrDialog.getByRole("button", { name: "왼쪽으로 90도 회전" }).click();
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "270");
    const twoSeventyFrame = await scanFrame.boundingBox();
    expect(twoSeventyFrame).not.toBeNull();
    expect(Math.abs((twoSeventyFrame?.width ?? 0) - (zeroFrame?.height ?? 0))).toBeLessThanOrEqual(1);
    expect(Math.abs((twoSeventyFrame?.height ?? 0) - (zeroFrame?.width ?? 0))).toBeLessThanOrEqual(1);
    await omrDialog.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "0");
    await omrDialog.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    await omrDialog.locator(".orw-list-row").filter({ hasText: "완료 학생" }).click();
    await expect.poll(() => apiState.manualEditGetIds).toContain(DONE_SUBMISSION_ID);
    await expect(transformedStage).toHaveAttribute("data-display-rotation", "0");

    await omrDialog.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    await expect(transformedStage.locator(".orw-bbox-overlay")).toHaveCount(0);
    await omrDialog.getByRole("button", { name: "이 방향으로 다시 읽기" }).click();
    await page.getByRole("button", { name: "다시 읽기", exact: true }).click();
    await expect.poll(() => apiState.rotateRescanBodies).toHaveLength(1);
    expect(apiState.rotateRescanBodies[0]).toMatchObject({ rotation_degrees: 90 });
    expect(apiState.rotateRescanBodies[0].client_request_id).toEqual(expect.any(String));
    await omrDialog.getByRole("button", { name: "이 방향으로 다시 읽기" }).click();
    await page.getByRole("button", { name: "다시 읽기", exact: true }).click();
    await expect.poll(() => apiState.rotateRescanBodies).toHaveLength(2);
    expect(apiState.rotateRescanBodies[1]).toMatchObject({ rotation_degrees: 90 });
    expect(apiState.rotateRescanBodies[1].client_request_id).toBe(
      apiState.rotateRescanBodies[0].client_request_id,
    );

    expect(apiState.manualEditPostCount).toBe(0);
    expect(apiState.inventoryPresignCount).toBe(0);
  });

  for (const width of [1280, 390]) {
    test(`원본만 있는 처리 중 OMR을 270도 다시 읽고 완료 답안을 확인한다 (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const submissionRows: Array<Record<string, unknown>> = [{
        id: DONE_SUBMISSION_ID, enrollment_id: ENROLLMENT_ID, student_name: "판독 학생",
        source: "omr_scan", status: "dispatched", has_file: true, original_only: true,
        created_at: "2026-11-22T18:37:00+09:00", score: null, manual_review_required: false,
        manual_review_reasons: [], identifier_status: "matched",
      }];
      const state = await installApi(page, { gradingMode: "choice", editable: false, submissionRows });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await chooseExamHeaderAction(page, "OMR 검토");
      const review = page.getByRole("dialog", { name: "OMR 검토" });
      await review.locator(".orw-list-row").filter({ hasText: "판독 학생" }).click();
      await expect(review.getByText(/답안지를 판독하고 있습니다/)).toBeVisible();
      if (width === 390) await review.getByRole("tab", { name: "원본" }).click();
      await review.getByRole("button", { name: "왼쪽으로 90도 회전" }).click();
      await review.getByRole("button", { name: "이 방향으로 다시 읽기" }).click();
      await page.getByRole("button", { name: "다시 읽기", exact: true }).click();
      const newId = DONE_SUBMISSION_ID + 10_000;
      await expect.poll(() => state.manualEditGetIds.at(-1)).toBe(newId);
      expect(state.rotateRescanBodies).toEqual([
        expect.objectContaining({ rotation_degrees: 270, client_request_id: expect.any(String) }),
      ]);
      Object.assign(submissionRows.find((row) => row.id === newId)!, { status: "done", score: 85 });
      await review.getByRole("button", { name: "검토 현황 새로고침" }).click();
      if (width === 390) await review.getByRole("tab", { name: "확인" }).click();
      await expect(review.locator(".orw-edit-pane__status")).toHaveText("상태 완료");
      await expect(review.getByText(/답안지를 판독하고 있습니다/)).toHaveCount(0);
      expect(submissionRows.find((row) => row.id === DONE_SUBMISSION_ID)?.status).toBe("dispatched");
      expect(state.manualEditPostCount).toBe(0);
    });
  }

  test("제출관리 OMR 원장은 선택한 10장의 실패 상태와 재접수 경로를 유지한다", async ({ page }) => {
    const batchId = "11111111-2222-4333-8444-555555555555";
    const statuses = [
      "completed", "completed", "completed", "completed",
      "processing", "processing", "received", "needs_identification", "failed", "superseded",
    ] as const;
    await installApi(page, {
      gradingMode: "choice",
      editable: false,
      omrBatches: [{
        id: batchId,
        exam_id: EXAM_ID,
        session_id: SESSION_ID,
        lecture_id: LECTURE_ID,
        total_count: 10,
        counts: {
          pending_admission: 0,
          received: 1,
          duplicate: 0,
          processing: 2,
          completed: 4,
          needs_identification: 1,
          failed: 1,
          superseded: 1,
        },
        pending_admission_ordinals: [],
        failed_ordinals: [9],
        admission_failed_ordinals: [9],
        duplicate_ordinals: [],
        items: statuses.map((status, index) => ({
          id: `${batchId}:${index + 1}`,
          ordinal: index + 1,
          admission_status: status === "failed" ? "failed" : "received",
          status,
          submission_id: status === "failed" ? null : 2000 + index,
          submission_status: status === "failed" ? null : status === "completed" ? "done" : status,
          identifier_status: status === "needs_identification" ? "no_match" : null,
          failure_code: status === "failed" ? "empty_file" : null,
          failure_message: status === "failed" ? "빈 파일은 접수할 수 없습니다." : null,
        })),
        terminal: true,
        overall_status: "failed",
        completion_notice_claimed: false,
        created_at: "2026-09-05T10:55:30+09:00",
        updated_at: "2026-09-05T10:55:38+09:00",
      }],
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(
      page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams?examId=${EXAM_ID}`,
    );
    await openAssessmentWorkAction(page, "submissions", "submissions");

    const ledger = page.getByRole("region", { name: "OMR 업로드 원장" });
    await expect(ledger.getByText("OMR 10장", { exact: true })).toBeVisible();
    await expect(ledger.getByTestId("omr-ledger-item")).toHaveCount(10);
    await expect(ledger.getByText("답안지 9", { exact: true })).toBeVisible();
    await expect(ledger.getByText("빈 파일은 접수할 수 없습니다.", { exact: true })).toBeVisible();
    expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);

    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "submissions", "submissions");
    const reloadedLedger = page.getByRole("region", { name: "OMR 업로드 원장" });
    await expect(reloadedLedger.getByTestId("omr-ledger-item")).toHaveCount(10);
    await reloadedLedger.getByRole("button", { name: "미접수 파일 다시 선택" }).click();
    await expect(page).toHaveURL(new RegExp(
      `/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores\\?omrRetryBatchId=${batchId}&omrRetryExamId=${EXAM_ID}$`,
    ));
  });

  test("이미 매칭된 검토 대상은 현재 학생을 그대로 확정해 점수를 표시한다", async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "choice",
      editable: false,
      submissionRows: [{
        id: DONE_SUBMISSION_ID,
        enrollment_id: ENROLLMENT_ID,
        student_name: "김태윤",
        status: "done",
        source: "omr_scan",
        score: null,
        file_key: "tenants/hakwonplus/submissions/fuzzy.png",
        created_at: "2026-08-30T18:47:00+09:00",
        has_file: true,
        manual_review_required: false,
        detail_manual_review_required: false,
        manual_review_reasons: ["IDENTIFIER_FUZZY_MATCH"],
        identifier_status: "matched",
      }],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "OMR 검토");

    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog.getByText("학생 확인 필요", { exact: true })).toBeVisible();
    await expect(omrDialog.getByText(/답안 인식은 끝났습니다/)).toBeVisible();
    const confirmButton = omrDialog.getByRole("button", {
      name: "김태윤으로 확정하고 점수 표시",
    });
    await expect(confirmButton).toBeEnabled();
    await confirmButton.click();

    await expect.poll(() => apiState.manualEditPostCount).toBe(1);
    expect(apiState.manualEditBodies).toEqual([
      expect.objectContaining({
        identifier: { enrollment_id: ENROLLMENT_ID },
        note: "omr_review_ui_confirm_match",
      }),
    ]);
    await expect(page.getByText("저장 + 재채점 완료: 100점")).toBeVisible();
  });

  test("종료된 시험의 IDENTIFIER_INCOMPLETE 답안은 학생 연결 후 재채점되어 모바일 새로고침에도 유지된다", async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "choice",
      editable: false,
      examCloseAt: "2026-09-06T20:00:00+09:00",
      submissionRows: [{
        id: NOID_SUBMISSION_ID,
        enrollment_id: 0,
        student_name: "",
        status: "needs_identification",
        source: "omr_scan",
        score: null,
        file_key: "tenants/hakwonplus/submissions/incomplete.png",
        created_at: "2026-09-06T19:40:00+09:00",
        has_file: true,
        manual_review_required: true,
        detail_manual_review_required: true,
        manual_review_reasons: ["IDENTIFIER_INCOMPLETE"],
        identifier_status: "incomplete",
      }],
    });
    await page.setViewportSize({ width: 390, height: 844 });

    const scoresUrl = `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`;
    await page.goto(scoresUrl, { waitUntil: "domcontentloaded" });
    await chooseExamHeaderAction(page, "OMR 검토");

    let omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog).toBeVisible();
    await omrDialog.locator(".orw-list-row").filter({ hasText: "미식별 학생" }).click();
    await omrDialog.getByRole("button", { name: "학생 검색·연결" }).click();

    const picker = page.getByRole("dialog", { name: "학생 선택" });
    await expect(picker).toBeVisible();
    await picker.getByRole("textbox", { name: "학생 검색" }).fill("박서연");
    await picker.getByRole("button", { name: /박서연/ }).click();
    await expect(omrDialog.getByText("박서연", { exact: true })).toBeVisible();

    await omrDialog.getByRole("button", { name: "저장 + 재채점" }).click();
    await expect.poll(() => apiState.manualEditPostCount).toBe(1);
    expect(apiState.manualEditBodies).toEqual([
      expect.objectContaining({
        identifier: { enrollment_id: ENROLLMENT_ID },
        note: "omr_review_ui",
      }),
    ]);
    await expect(page.getByText("저장 + 재채점 완료: 100점")).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await chooseExamHeaderAction(page, "OMR 검토");
    omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    const persistedRow = omrDialog.locator(".orw-list-row").filter({ hasText: "박서연" });
    await expect(persistedRow).toContainText("100점");
    expect(await omrDialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });

  test("목록과 상세의 현재 학생이 다르면 식별자 확정을 막는다", async ({ page }) => {
    await installApi(page, {
      gradingMode: "choice",
      editable: false,
      submissionRows: [{
        id: DONE_SUBMISSION_ID,
        enrollment_id: ENROLLMENT_ID,
        detail_enrollment_id: ENROLLMENT_ID + 1,
        student_name: "김태윤",
        status: "done",
        source: "omr_scan",
        score: null,
        file_key: "tenants/hakwonplus/submissions/fuzzy-mismatch.png",
        created_at: "2026-08-30T18:47:00+09:00",
        has_file: true,
        manual_review_required: false,
        detail_manual_review_required: false,
        manual_review_reasons: ["IDENTIFIER_FUZZY_MATCH"],
        identifier_status: "matched_fuzzy",
      }],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "OMR 검토");

    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog.getByText("학생 확인 필요", { exact: true })).toHaveCount(0);
    await expect(omrDialog.getByRole("button", { name: "변경 사항 없음" })).toBeDisabled();
  });

  test("390px에서는 목록에서 학생을 고른 뒤 확인 패널과 CTA를 화면 안에 표시한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const apiState = await installApi(page, {
      gradingMode: "choice",
      editable: false,
      submissionRows: [{
        id: DONE_SUBMISSION_ID,
        enrollment_id: ENROLLMENT_ID,
        student_name: "김태윤",
        status: "done",
        source: "omr_scan",
        score: null,
        file_key: "tenants/hakwonplus/submissions/fuzzy-mobile.png",
        created_at: "2026-08-30T18:47:00+09:00",
        has_file: true,
        manual_review_required: false,
        detail_manual_review_required: false,
        manual_review_reasons: ["IDENTIFIER_FUZZY_MATCH"],
        identifier_status: "matched",
      }],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "OMR 검토");

    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog.getByRole("tab", { name: "목록" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await omrDialog
      .locator(".orw-list-row__name")
      .filter({ hasText: /^김태윤$/ })
      .click();
    await expect(omrDialog.getByRole("tab", { name: "확인" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const confirmButton = omrDialog.getByRole("button", {
      name: "김태윤으로 확정하고 점수 표시",
    });
    await expect(confirmButton).toBeVisible();
    await expect(confirmButton).toBeEnabled();
    const box = await confirmButton.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(apiState.manualEditPostCount).toBe(0);

    await omrDialog.getByRole("tab", { name: "원본" }).click();
    await expect(omrDialog.getByRole("img", { name: "OMR 스캔 원본" })).toBeVisible();
    await omrDialog.getByRole("button", { name: "오른쪽으로 90도 회전" }).click();
    const rotateRescanButton = omrDialog.getByRole("button", {
      name: "이 방향으로 다시 읽기",
    });
    await expect(rotateRescanButton).toBeVisible();
    const rotateRescanBox = await rotateRescanButton.boundingBox();
    expect(rotateRescanBox).not.toBeNull();
    expect(rotateRescanBox!.x).toBeGreaterThanOrEqual(0);
    expect(rotateRescanBox!.x + rotateRescanBox!.width).toBeLessThanOrEqual(390);
    expect(apiState.rotateRescanBodies).toHaveLength(0);
  });

  test("답안 검토 사유는 학생 확정으로 우회하지 않는다", async ({ page }) => {
    await installApi(page, {
      gradingMode: "choice",
      editable: false,
      submissionRows: [{
        id: DONE_SUBMISSION_ID,
        enrollment_id: ENROLLMENT_ID,
        student_name: "김태윤",
        status: "done",
        source: "omr_scan",
        score: null,
        file_key: "tenants/hakwonplus/submissions/answer-review.png",
        created_at: "2026-08-30T18:47:00+09:00",
        has_file: true,
        manual_review_required: true,
        manual_review_reasons: ["ANSWER_SCORE_AMBIGUOUS"],
        identifier_status: "matched",
      }],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "OMR 검토");

    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog.getByText("학생 확인 필요", { exact: true })).toHaveCount(0);
    await expect(omrDialog.getByRole("button", { name: "변경 사항 없음" })).toBeDisabled();
  });

  test("시험명 메뉴에서 시험 설정을 열고 현재 값을 확인한다", async ({ page }) => {
    await installApi(page);

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "시험 설정");

    const settingsDialog = page.getByRole("dialog").filter({
      hasText: "시험 설정",
    });
    await expect(settingsDialog).toBeVisible();
    await expect(settingsDialog.getByRole("textbox", { name: "시험명" })).toHaveValue("7월 진단평가");
    await expect(settingsDialog.getByRole("spinbutton", { name: /^만점/ })).toHaveValue("100");
    await expect(settingsDialog.getByRole("spinbutton", { name: /^합격 기준/ })).toHaveValue("60");
    await expect(
      settingsDialog.getByRole("button", {
        name: /직접 정오 입력/,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await settingsDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(settingsDialog).toHaveCount(0);
  });

  test("시험 설정에서 OMR 시험을 정오표 직접입력으로 전환한다", async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "choice",
      manualGradingMethod: "score",
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    const examTrigger = page.getByRole("button", {
      name: "7월 진단평가 작업 선택",
    });
    await examTrigger.click();
    const actionMenu = page.getByRole("menu", {
      name: "7월 진단평가 작업 선택",
    });
    await expect(
      actionMenu.getByRole("menuitem", { name: /^정오표 작성/ }),
    ).toBeDisabled();
    await actionMenu.getByRole("menuitem", { name: /^시험 설정/ }).click();

    const settingsDialog = page.getByRole("dialog").filter({
      hasText: "시험 설정",
    });
    await settingsDialog.getByRole("button", {
      name: /직접 정오 입력/,
    }).click();
    await settingsDialog.getByRole("button", {
      name: "저장",
      exact: true,
    }).click();
    await expect(settingsDialog).toHaveCount(0);
    await expect.poll(() => apiState.examPatches).toEqual([
      expect.objectContaining({
        grading_mode: "written",
        manual_grading_method: "correctness",
      }),
    ]);

    await examTrigger.click();
    const refreshedMenu = page.getByRole("menu", {
      name: "7월 진단평가 작업 선택",
    });
    const manualAction = refreshedMenu.getByRole("menuitem", {
      name: /^정오표 작성/,
    });
    await expect(manualAction).toBeEnabled();
    await manualAction.click();
    await expect(
      page.getByRole("dialog").filter({
        hasText: "7월 진단평가 정오 직접입력",
      }),
    ).toBeVisible();
  });

  test("46명 20문항 표를 10%까지 조망하고 한 스크롤 영역에서 배율을 유지한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await installApi(page, {
      sheetSize: {
        students: 46,
        questions: 20,
      },
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");

    let dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("학생 46명", { exact: true })).toBeVisible();
    await expect(dialog.getByText("문항 20개", { exact: true })).toBeVisible();
    await expect(dialog.getByText("오답노트", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText("정답 · 복습", { exact: true })).toHaveCount(0);

    const scaleSelect = dialog.getByLabel("채점표 배율 선택");
    const initialScale = Number(await scaleSelect.inputValue());
    expect(initialScale).toBeGreaterThanOrEqual(50);
    expect(initialScale).toBeLessThanOrEqual(70);
    const layout = await dialog.evaluate((element) => {
      const body = element.querySelector<HTMLElement>(".scores-manual-grading-modal__body");
      const workspace = element.querySelector<HTMLElement>("[data-manual-grading-workspace]");
      const tableWrap = element.querySelector<HTMLElement>("[data-manual-grading-table-wrap]");
      const table = tableWrap?.querySelector<HTMLTableElement>("table");
      const footer = workspace?.querySelector<HTMLElement>("footer");
      if (!body || !workspace || !tableWrap || !table || !footer) return null;
      const bodyRect = body.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();
      const tableWrapRect = tableWrap.getBoundingClientRect();
      return {
        bodyOverflowY: getComputedStyle(body).overflowY,
        footerBottomDelta: footerRect.bottom - bodyRect.bottom,
        tableHeight: tableWrap.clientHeight,
        tableVerticalOverflow: tableWrap.scrollHeight - tableWrap.clientHeight,
        tableVisualHorizontalOverflow: tableRect.width - tableWrapRect.width,
        tableZoom: getComputedStyle(table).zoom,
      };
    });
    expect(layout).not.toBeNull();
    expect(layout?.bodyOverflowY).toBe("hidden");
    expect(layout?.footerBottomDelta).toBeLessThanOrEqual(1);
    expect(layout?.tableHeight).toBeGreaterThanOrEqual(175);
    expect(layout?.tableVerticalOverflow).toBeGreaterThan(0);
    expect(layout?.tableVisualHorizontalOverflow).toBeLessThanOrEqual(20);
    expect(layout?.tableZoom).toBe(String(initialScale / 100));

    await dialog.getByRole("button", { name: "채점표 확대" }).click();
    const enlargedScale = initialScale + 10;
    await expect(scaleSelect).toHaveValue(String(enlargedScale));
    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem("academy.manual-grading-table-scale.v1"),
    )).toBe(String(enlargedScale));

    await scaleSelect.selectOption("10");
    await expect(scaleSelect).toHaveValue("10");
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toBeVisible();
    await expect(dialog.locator("[data-manual-grade-cell]").first()).toBeDisabled();
    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem("academy.manual-grading-table-scale.v1"),
    )).toBe("10");
    const overviewLayout = await dialog.evaluate((element) => {
      const tableWrap = element.querySelector<HTMLElement>("[data-manual-grading-table-wrap]");
      const table = tableWrap?.querySelector<HTMLTableElement>("table");
      if (!tableWrap || !table) return null;
      return {
        horizontalOverflow: tableWrap.scrollWidth - tableWrap.clientWidth,
        verticalOverflow: tableWrap.scrollHeight - tableWrap.clientHeight,
        tableZoom: getComputedStyle(table).zoom,
      };
    });
    expect(overviewLayout).not.toBeNull();
    expect(overviewLayout?.horizontalOverflow).toBeLessThanOrEqual(1);
    expect(overviewLayout?.verticalOverflow).toBeLessThan(layout?.tableVerticalOverflow ?? 0);
    expect(overviewLayout?.tableZoom).toBe("0.1");

    await dialog.getByRole("button", { name: "화면 맞춤" }).click();
    await expect(scaleSelect).toHaveValue(String(initialScale));
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toHaveCount(0);
    await expect(dialog.locator("[data-manual-grade-cell]").first()).toBeEnabled();

    await dialog.getByRole("button", { name: "전체 조망" }).click();
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toBeVisible();

    await scaleSelect.selectOption("50");
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toHaveCount(0);
    await expect(dialog.locator("[data-manual-grade-cell]").first()).toBeEnabled();

    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await chooseExamHeaderAction(page, "정오표 작성");
    dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    await expect(dialog.getByLabel("채점표 배율 선택")).toHaveValue("50");

    const cells = dialog.locator("[data-manual-grade-cell]");
    await cells.nth(0).click();
    for (let index = 0; index < 20; index += 1) {
      await page.keyboard.press("o");
    }
    await expect(cells.nth(19)).toHaveAccessibleName("김학생 20번 O");
    await expect(cells.nth(20)).toBeFocused();

    await cells.first().evaluate((element) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", "0\t오답노트");
      element.dispatchEvent(new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboard,
      }));
    });
    await expect(cells.nth(0)).toHaveAccessibleName("김학생 1번 오답노트");
    await expect(cells.nth(1)).toHaveAccessibleName("김학생 2번 오답노트");
    await expect(cells.nth(0)).toHaveText("노트");
    await expect(cells.nth(1)).toHaveText("노트");
    await dialog.getByLabel("채점표 배율 선택").selectOption("10");
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toBeVisible();
  });

  test("390px에서도 10% 전체 조망 컨트롤을 모두 사용할 수 있다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installApi(page, {
      sheetSize: {
        students: 31,
        questions: 20,
      },
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    const scaleControl = dialog.locator('[role="group"][aria-label="채점표 배율"]');
    await expect(dialog.getByRole("button", { name: "전체 조망" })).toBeVisible();
    await expect(dialog.getByLabel("채점표 배율 선택")).toBeVisible();
    const mobileScaleLayout = await scaleControl.evaluate((element) => {
      const toolbar = element.parentElement;
      if (!toolbar) return null;
      const controlRect = element.getBoundingClientRect();
      const toolbarRect = toolbar.getBoundingClientRect();
      return {
        height: controlRect.height,
        leftDelta: toolbarRect.left - controlRect.left,
        rightDelta: controlRect.right - toolbarRect.right,
      };
    });
    expect(mobileScaleLayout).not.toBeNull();
    expect(mobileScaleLayout?.height).toBeGreaterThanOrEqual(60);
    expect(mobileScaleLayout?.leftDelta).toBeLessThanOrEqual(1);
    expect(mobileScaleLayout?.rightDelta).toBeLessThanOrEqual(1);

    await dialog.getByLabel("채점표 배율 선택").selectOption("10");
    await expect(dialog.getByText("전체 조망 중", { exact: false })).toBeVisible();
    await expect(dialog.locator("[data-manual-grade-cell]").first()).toBeDisabled();
    await expect(dialog.locator("[data-manual-grading-table-wrap] th").nth(1)).toHaveCSS("left", "auto");
    await expect(dialog.locator("[data-manual-grading-table-wrap] tbody tr").first().locator("td").nth(1)).toHaveCSS("left", "auto");
  });

  test("짧은 모바일 화면에서도 모든 채점 설정과 저장 버튼에 접근한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await installApi(page, {
      gradingMode: "choice",
      manualGradingMethod: "score",
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "시험 설정");

    const settingsDialog = page.getByRole("dialog").filter({
      hasText: "시험 설정",
    });
    const modalBodyScroller = settingsDialog.locator(
      ".modal-body",
    );
    await expect(modalBodyScroller).toHaveCSS("overflow-y", "auto");
    await expect(
      settingsDialog.getByRole("button", {
        name: /직접 점수 입력/,
      }),
    ).toBeVisible();

    const publishButton = settingsDialog.getByRole("button", {
      name: /성적 통계 게시/,
    });
    await publishButton.scrollIntoViewIfNeeded();
    await expect(publishButton).toBeVisible();
    const saveButton = settingsDialog.getByRole("button", {
      name: "저장",
      exact: true,
    });
    await expect(saveButton).toBeVisible();
    for (const target of [publishButton, saveButton]) {
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(600);
    }
  });

  test("혼합형은 OMR 문항을 잠그고 별도 결과 보정으로 이동한다", async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "mixed",
      initialStates: ["correct", null],
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 혼합 채점",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(
      "OMR 문항은 잠그고 직접 채점 문항만 입력해 함께 확정합니다.",
      { exact: true },
    )).toBeVisible();
    await expect(dialog.locator('[aria-label="김학생 1번 자동채점 O"]')).toBeVisible();
    await expect(dialog.getByRole("button", { name: "미입력" })).toHaveCount(1);
    await expect(dialog.getByText("이 시험 작업", { exact: true })).toBeVisible();
    await expect(dialog.getByText("직접 문항 입력 중", { exact: true })).toBeVisible();

    await dialog.getByRole("button", { name: "OMR 답안 등록" }).click();
    const uploadDialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await expect(uploadDialog).toBeVisible();
    await expect(uploadDialog.getByText("7월 진단평가", { exact: true })).toBeVisible();
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "OMR 결과 보정" }).click();
    const omrDialog = page.getByRole("dialog", { name: "OMR 검토" });
    await expect(omrDialog).toBeVisible();
    await omrDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(omrDialog).toHaveCount(0);
    await expect.poll(() => apiState.manualSheetGetCount).toBeGreaterThan(1);
  });

  test("문항이 없으면 정답 등록과 문항 수 빠른 시작을 제공한다", async ({ page }) => {
    await installApi(page, {
      gradingMode: "written",
      editable: true,
      hasQuestions: false,
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "정오표 작성");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    await expect(dialog.getByRole("button", { name: "객관식 답안 등록" })).toBeVisible();
    await dialog.getByRole("button", { name: "문항 수로 바로 시작" }).click();
    await dialog.getByRole("spinbutton", { name: "전체 문항 수", exact: true }).fill("2");
    await dialog.getByRole("button", { name: "채점표 만들기", exact: true }).click();

    await expect(dialog.getByRole("heading", { name: "정오 직접입력", exact: true })).toBeVisible();
    await expect(dialog.getByRole("spinbutton", { name: "1번 배점", exact: true })).toHaveValue("40");
    await expect(dialog.getByRole("spinbutton", { name: "2번 배점", exact: true })).toHaveValue("60");
  });

  for (const width of [1366, 1100, 390]) {
    test(`서술형 점수의 표시 상한 그대로 입력해 확정하고 재조회한다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const apiState = await installApi(page, {
        manualGradingMethod: "score",
        sheetSize: { students: 1, questions: 6 },
        validateScoreBounds: true,
      });
      const openSheet = async () => {
        await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "domcontentloaded" });
        await chooseExamHeaderAction(page, "문항별 점수 입력");
        const opened = page.getByRole("dialog").filter({ hasText: "7월 진단평가 문항별 점수 입력" });
        await opened.getByRole("combobox", { name: "채점표 배율 선택" }).selectOption(width === 390 ? "50" : "100");
        return opened;
      };
      let dialog = await openSheet();
      let cells = dialog.locator("input[data-manual-grade-cell]");
      await expect(cells).toHaveCount(6);
      const weights = dialog.getByRole("spinbutton", { name: /^\d+번 배점$/ });
      for (const scale of ["100", "50"]) {
        await dialog.getByRole("combobox", { name: "채점표 배율 선택" }).selectOption(scale);
        const geometry = await weights.evaluateAll((elements) => elements.map((element) => {
          const input = element as HTMLInputElement;
          const header = input.closest("th")!;
          const headRect = header.getBoundingClientRect();
          const inputRect = input.getBoundingClientRect();
          const style = getComputedStyle(input);
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d")!;
          context.font = style.font;
          const neededWidth = context.measureText(input.value).width
            + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 18;
          const bodyCell = header.closest("table")!.tBodies[0].rows[0].cells[header.cellIndex];
          const bodyRect = bodyCell.getBoundingClientRect();
          const nextRect = header.nextElementSibling?.getBoundingClientRect();
          return {
            textFits: input.clientWidth >= neededWidth,
            insideHeader: inputRect.left >= headRect.left && inputRect.right <= headRect.right,
            alignedBody: Math.abs(bodyRect.left - headRect.left) < 1 && Math.abs(bodyRect.right - headRect.right) < 1,
            noAdjacentOverlap: !nextRect || nextRect.left >= headRect.right - 1,
          };
        }));
        expect(geometry).toEqual(Array(6).fill({ textFits: true, insideHeader: true, alignedBody: true, noAdjacentOverlap: true }));
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
      await weights.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`exact-score-weights-${width}.png`) });
      for (let index = 0; index < 6; index += 1) {
        // Read the editable value visible in the weight header, not a hidden max attribute.
        const displayedMaximum = await weights.nth(index).inputValue();
        await expect(weights.nth(index)).toHaveAttribute("title", `${displayedMaximum}점`);
        await cells.nth(index).fill(displayedMaximum);
      }
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await expect(dialog.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true })).toBeVisible();
      for (const cell of await cells.all()) {
        await expect(cell).toHaveAttribute("max", String(100 / 6));
        await expect(cell).toHaveAccessibleName(new RegExp(`${String(100 / 6).replaceAll(".", "\\.")}점 만점 점수$`));
      }
      await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
      await expect.poll(() => apiState.applied).toBe(true);
      await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
      const published = apiState.postedRows.at(-1) as { rows: Array<{ cells: Record<string, { score: number }> }> };
      expect(Object.values(published.rows[0].cells).map((cell) => cell.score)).toEqual(Array(6).fill(100 / 6));
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      dialog = await openSheet();
      cells = dialog.locator("input[data-manual-grade-cell]");
      for (const cell of await cells.all()) await expect(cell).toHaveValue(String(100 / 6));
      await cells.first().fill("17");
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await expect(dialog.getByText("확정 전에 수정할 항목이 있습니다.", { exact: true })).toBeVisible();
      await expect(cells.first()).toHaveValue("17");
      await cells.first().fill("0");
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
      await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      dialog = await openSheet();
      await expect(dialog.locator("input[data-manual-grade-cell]").first()).toHaveValue("0");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  for (const width of [1366, 390]) {
    test(`시험 작업 메뉴가 열리는 중에도 클릭 위치를 유지한다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, { manualGradingMethod: "score" });
      let releaseAnalysisModule!: () => void;
      const analysisModuleReady = new Promise<void>((resolve) => { releaseAnalysisModule = resolve; });
      page.once("close", releaseAnalysisModule);
      if (width === 390) {
        // Let the compact session picker move the trigger during the press.
        await page.route("**/SessionBlock.tsx*", async (route) => {
          await analysisModuleReady;
          await route.continue();
        });
      }
      await page.route("**/SessionExamAnalysisAction.tsx*", async (route) => {
        await analysisModuleReady;
        await route.continue();
      });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "domcontentloaded" });
      // Hold the real entrance motion at its first frame, then finish it between
      // pointer down/up. A scaling popup used to move the action out of the click.
      const motionHold = await page.addStyleTag({ content: ".ant-popover { animation-play-state: paused !important; }" });
      await revealScoreManagement(page);
      const analysis = page.getByRole("button", { name: "시험 성적 분석", exact: true });
      await expect(analysis).toBeDisabled();
      const analysisWidth = () => analysis.evaluate((button) => button.getBoundingClientRect().width);
      const loadingAnalysisWidth = await analysisWidth();
      const management = page.locator(".scores-management");
      if (width === 390) await expect(management.getByText("차시를 불러오는 중…")).toBeVisible();
      const trigger = page.getByRole("button", { name: "7월 진단평가 작업 선택" });
      await expect(trigger).toBeVisible();
      await trigger.click();
      const menu = page.getByRole("menu", { name: "7월 진단평가 작업 선택" });
      await expect(menu).toBeVisible();
      await expect.poll(() => menu.evaluate((element) => element.closest(".ant-popover")!.getAnimations().length)).toBe(1);
      await menu.evaluate((element) => {
        for (const animation of element.closest(".ant-popover")!.getAnimations()) animation.currentTime = 1;
      });
      const action = menu.getByRole("menuitem", { name: /^문항별 점수 입력/ });
      const pressedItem = await action.elementHandle();
      const measureAction = () => pressedItem.evaluate((item) => {
        const { x, y, width, height } = item.getBoundingClientRect();
        const popupTop = item.closest(".ant-popover")!.getBoundingClientRect().top;
        return { x, y, width, height, yInPopup: y - popupTop };
      });
      const before = await measureAction();
      const point = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
      const pointerHitsPressedItem = () => pressedItem.evaluate((item, { x, y }) =>
        item.ownerDocument.elementFromPoint(x, y)?.closest('[role="menuitem"]') === item, point);

      await page.mouse.move(point.x, point.y);
      expect(await pointerHitsPressedItem(), "Pointer down must hit the intended action").toBe(true);
      await page.mouse.down();
      releaseAnalysisModule();
      await expect(analysis).toBeEnabled();
      if (width === 390) {
        await expect(management.getByRole("group", { name: "수업 보기 방식" })).toBeVisible();
      }
      expect(await pointerHitsPressedItem(), "Pointer must stay on the pressed action before motion finishes").toBe(true);
      await menu.evaluate(async (element) => {
        for (const animation of element.closest(".ant-popover")!.getAnimations()) animation.finish();
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      });
      const after = await measureAction();
      expect(await pointerHitsPressedItem(), "Pointer up must hit the original pressed action").toBe(true);
      await page.mouse.up();
      expect(Math.abs(await analysisWidth() - loadingAnalysisWidth)).toBeLessThan(1);
      expect(Math.abs(after.x - before.x)).toBeLessThan(1);
      if (width === 390) expect(Math.abs(after.y - before.y)).toBeLessThan(1);
      expect(Math.abs(after.yInPopup - before.yInPopup)).toBeLessThan(1);
      expect(Math.abs(after.width - before.width)).toBeLessThan(1);
      const dialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가 문항별 점수 입력" });
      await expect(dialog.locator("input[data-manual-grade-cell]")).toHaveCount(2);
      await expect(dialog.locator("input[data-manual-grade-cell]").first()).toBeInViewport();
      const screenshotPath = testInfo.outputPath(`exam-action-open-${width}.png`);
      await dialog.screenshot({ path: screenshotPath });
      await testInfo.attach(`exam-action-open-${width}`, { path: screenshotPath, contentType: "image/png" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await motionHold.evaluate((element) => element.remove());
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await chooseExamHeaderAction(page, "문항별 점수 입력");
      await expect(dialog.locator("input[data-manual-grade-cell]")).toHaveCount(2);
      await expect(dialog.locator("input[data-manual-grade-cell]").first()).toBeInViewport();
    });

    test(`직접 고친 미세 배점을 점수와 함께 저장하고 재조회한다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const apiState = await installApi(page, {
        manualGradingMethod: "score", sheetSize: { students: 1, questions: 6 }, validateScoreBounds: true,
      });
      const openSheet = async () => {
        await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "domcontentloaded" });
        await chooseExamHeaderAction(page, "문항별 점수 입력");
        const dialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가 문항별 점수 입력" });
        await dialog.getByRole("combobox", { name: "채점표 배율 선택" }).selectOption(width === 390 ? "50" : "100");
        return dialog;
      };
      let dialog = await openSheet();
      const firstQuestionMax = dialog.getByRole("spinbutton", { name: "1번 배점", exact: true });
      await expect(firstQuestionMax).toBeVisible({ timeout: 30_000 });
      const cells = dialog.locator("input[data-manual-grade-cell]");
      const previousScore = await cells.first().inputValue();
      await firstQuestionMax.fill("16.6667");
      await expect(firstQuestionMax).toBeFocused();
      await expect(firstQuestionMax).toHaveValue("16.6667");
      await expect(cells.first()).toHaveValue(previousScore);
      for (let index = 0; index < 6; index += 1) await cells.nth(index).fill(index === 0 ? "16.6667" : String(100 / 6));
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await expect(dialog.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true })).toBeVisible();
      expect(apiState.postedRows.at(-1)).toMatchObject({
        question_scores: { [QUESTION_IDS[0]]: 16.6667 },
        expected_question_scores: { [QUESTION_IDS[0]]: 100 / 6 },
      });
      await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
      await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
      expect(apiState.postedRows.at(-1)).toMatchObject({
        apply: true, question_scores: { [QUESTION_IDS[0]]: 16.6667 },
        expected_question_scores: { [QUESTION_IDS[0]]: 100 / 6 },
      });
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      dialog = await openSheet();
      await expect(dialog.getByRole("spinbutton", { name: "1번 배점", exact: true })).toHaveValue("16.6667");
      await expect(dialog.locator("input[data-manual-grade-cell]").first()).toHaveValue("16.6667");
      // A numerically identical re-entry must not emit a spurious weight update.
      await dialog.getByRole("spinbutton", { name: "1번 배점", exact: true }).fill("16.666700");
      await dialog.locator("input[data-manual-grade-cell]").first().fill("0");
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await expect(dialog.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true })).toBeVisible();
      expect(apiState.postedRows.at(-1)).not.toHaveProperty("question_scores");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test("점수형 문항도 셀 전체에서 편집하고 방향키로 이동한다", async ({ page }) => {
    const apiState = await installApi(page, { manualGradingMethod: "score" });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "문항별 점수 입력");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 문항별 점수 입력",
    });
    const cells = dialog.locator("input[data-manual-grade-cell]");
    await expect(cells).toHaveCount(2);
    await expect(cells.first()).toBeFocused();
    await page.keyboard.type("25");
    await expect(cells.first()).toHaveValue("25");
    await page.keyboard.press("ArrowRight");
    await expect(cells.nth(1)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(cells.first()).toBeFocused();
    await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await expect(dialog.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect.poll(() => apiState.postedRows.length).toBe(2);
    expect(apiState.postedRows).toEqual([
      expect.objectContaining({ apply: false }),
      expect.objectContaining({ apply: true }),
    ]);
  });

  test("혼합형 OMR 대기 학생도 서술형을 저장하고 엑셀 점수 열을 한 번에 붙여넣는다", async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "mixed",
      manualGradingMethod: "score",
      objectiveStatus: "omr_pending",
    });

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "문항별 점수 입력");
    const dialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가" });
    const badge = dialog.getByText("OMR 대기", { exact: true });
    await expect(badge).toBeVisible();
    await expect(dialog.locator("[title*='답안지가 매칭되면 자동으로 합산']")).toHaveCount(1);

    const essay = dialog.locator("input[data-manual-grade-cell]").first();
    await expect(essay).toBeVisible();
    const initialValue = await essay.inputValue();
    await essay.focus();
    // 범위를 벗어난 값이 섞이면 아무 칸도 바꾸지 않는다.
    await essay.evaluate((input) => {
      const data = new DataTransfer();
      data.setData("text", "75\n10\n");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(page.getByText(/0점~만점 범위를 벗어난 값/)).toBeVisible();
    await expect(essay).toHaveValue(initialValue);
    await essay.evaluate((input) => {
      const data = new DataTransfer();
      data.setData("text", "45점\r\n50\r\n");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(essay).toHaveValue("45");
    await expect(page.getByText("1칸을 붙여넣었습니다.")).toBeVisible();

    await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await expect(dialog.getByText("1명 · 결시 0명 · OMR 대기 1명 · 성적 계산 완료", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect.poll(() => apiState.postedRows.length).toBe(2);
    expect(apiState.postedRows[1]).toEqual(expect.objectContaining({
      apply: true,
      rows: [expect.objectContaining({
        attendance: "present",
        cells: expect.objectContaining({ [String(QUESTION_IDS[1])]: expect.objectContaining({ score: 45 }) }),
      })],
    }));
  });

  for (const width of [1366, 390]) {
    test(`${width}px OMR 교사 채점란 점수를 빈 서술형 칸에 채우고 확정한다 (Beta)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const apiState = await installApi(page, {
        gradingMode: "mixed",
        manualGradingMethod: "score",
        omrEssayScore: { status: "ok", score: 47.5 },
      });
      await page.goto(
        `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
        { waitUntil: "domcontentloaded" },
      );
      await chooseExamHeaderAction(page, "문항별 점수 입력");
      const dialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가" });
      const essay = dialog.getByRole("spinbutton", { name: /60점 만점 점수/ });
      await expect(essay).toHaveValue("");
      // 제안은 저장 전까지 값이 아니다: 빈 칸에 안내로만 보인다.
      await expect(essay).toHaveAttribute("placeholder", "제안 47.5");
      const fill = dialog.getByRole("button", { name: "OMR 점수 1칸 채우기", exact: true });
      await expect(fill).toBeVisible();
      await expect(dialog.getByRole("group", { name: "OMR 서술형 점수" })).toContainText("Beta");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await essay.focus();
      const focusDetail = await essay.getAttribute("data-omr-focus");
      expect(focusDetail).toMatch(/.+ · .+ · OMR 47\.5$/);
      await expect(dialog.getByText(focusDetail!, { exact: true })).toBeVisible();
      await dialog.screenshot({ path: testInfo.outputPath(`omr-essay-fill-before-${width}.png`) });
      expect(apiState.postedRows).toHaveLength(0);

      await essay.fill("0");
      const compare = dialog.getByRole("button", { name: "기존 점수 1칸 유지 · 판독값 비교", exact: true });
      const selectCell = dialog.getByRole("combobox", { name: "OMR 확인할 학생과 문항 선택" });
      await expect(selectCell.locator("option").nth(1)).toContainText("입력 0점 · 판독 47.5점");
      await selectCell.selectOption({ index: 1 });
      await expect(essay).toBeFocused();
      await expect(essay).toHaveValue("0");
      await expect(dialog.getByText(/기존 점수 1칸 유지/)).toBeVisible();
      await compare.click();
      await expect(essay).toBeFocused();
      await expect(essay).toHaveValue("0");
      await expect(dialog.getByRole("img", { name: "OMR 47.5", exact: true })).toBeVisible();
      expect(apiState.postedRows).toHaveLength(0);
      await essay.fill("");
      await expect(compare).toHaveCount(0);
      await expect(selectCell).toHaveCount(0);
      await fill.click();
      await expect(essay).toHaveValue("47.5");
      await expect(page.getByText(/OMR 점수 1칸을 채웠습니다\. 확인 후 저장해야 반영됩니다\./)).toBeVisible();
      await expect(dialog.getByRole("button", { name: "OMR 점수 0칸 채우기", exact: true })).toBeDisabled();
      expect(apiState.postedRows).toHaveLength(0);

      // 실행 취소로 채우기 전 상태로 돌아간다.
      await dialog.getByRole("button", { name: /실행 취소/ }).first().click();
      await expect(essay).toHaveValue("");
      await dialog.getByRole("button", { name: "OMR 점수 1칸 채우기", exact: true }).click();
      await expect(essay).toHaveValue("47.5");

      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await dialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
      await expect.poll(() => apiState.postedRows.length).toBe(2);
      expect(apiState.postedRows[1]).toEqual(expect.objectContaining({
        apply: true,
        rows: [expect.objectContaining({
          cells: expect.objectContaining({ [String(QUESTION_IDS[1])]: expect.objectContaining({ score: 47.5 }) }),
        })],
      }));
      await dialog.screenshot({ path: testInfo.outputPath(`omr-essay-fill-saved-${width}.png`) });
    });
  }

  for (const [reason, proposal, hint] of [
    ["읽지 못한 칸", { status: "needs_check", score: null }, "OMR 확인"],
    ["배점 초과", { status: "out_of_range", score: 61 }, "OMR 61 배점 초과"],
    ["지원하지 않는 소수 자릿수", { status: "ok", score: 12.34 }, "OMR 확인"],
  ] as const) {
  test(`OMR 교사 채점란 ${reason}은 채우지 않고 확인 필요로 표시한다 (Beta)`, async ({ page }) => {
    const apiState = await installApi(page, {
      gradingMode: "mixed",
      manualGradingMethod: "score",
      omrEssayScore: proposal,
    });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await chooseExamHeaderAction(page, "문항별 점수 입력");
    const dialog = page.getByRole("dialog").filter({ hasText: "7월 진단평가" });
    const essay = dialog.getByRole("spinbutton", { name: /60점 만점 점수/ });
    await expect(essay).toHaveAttribute("placeholder", hint);
    await expect(dialog.getByRole("combobox", { name: "OMR 확인할 학생과 문항 선택" })).toContainText(hint);
    await expect(dialog.getByRole("button", { name: "OMR 점수 0칸 채우기", exact: true })).toBeDisabled();
    const unresolved = dialog.getByRole("button", { name: /확인 필요 1칸.*이동/ });
    await unresolved.click();
    await expect(essay).toBeFocused();
    await essay.fill("0");
    await expect(unresolved).toHaveCount(0);
    await essay.fill("");
    await expect(unresolved).toBeVisible();
    await essay.fill("12.3");
    await expect(unresolved).toHaveCount(0);
    await expect(essay).toHaveValue("12.3");
    // 직접 입력한 값은 그대로 두고, 판독 결과는 모서리 표시로만 남긴다.
    await expect(dialog.getByRole("img", { name: hint })).toBeVisible();
    expect(apiState.postedRows).toHaveLength(0);
  });
  }

  test("성적표 시험명에서 열고 단축키를 바꾸면 자동 이동과 함께 저장된다", async ({ page }, testInfo) => {
    await installApi(page);

    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    const editAction = page.locator(".scores-edit-action");
    await revealScoreManagement(page);
    const toolsTrigger = page.getByRole("button", { name: "성적 도구", exact: true });
    const scoreTab = page.getByRole("tab", { name: "성적", exact: true, selected: true });
    const attendanceTab = page.getByRole("tab", { name: "출결", exact: true, selected: false });
    await expect(editAction).toBeVisible();
    await expect(toolsTrigger).toBeVisible();
    await expect(scoreTab).toBeVisible();
    await expect(attendanceTab).toBeVisible();
    await expect(editAction).toHaveCSS("min-height", "38px");
    await expect(toolsTrigger).toHaveCSS("border-top-width", "1px");

    const activeTabVisual = await scoreTab.evaluate((tab) => {
      const style = getComputedStyle(tab);
      return {
        backgroundImage: style.backgroundImage,
        borderRadius: style.borderRadius,
        borderBottomColor: style.borderBottomColor,
        fontWeight: Number(style.fontWeight),
        height: tab.getBoundingClientRect().height,
      };
    });
    expect(activeTabVisual.backgroundImage).toBe("none");
    expect(activeTabVisual.borderRadius).toBe("0px");
    expect(activeTabVisual.fontWeight).toBeGreaterThanOrEqual(700);
    expect(activeTabVisual.height).toBeGreaterThanOrEqual(44);
    await expect(scoreTab).toHaveCSS("border-bottom-style", "solid");
    await expect(scoreTab).toHaveCSS("border-bottom-width", "2px");
    expect(activeTabVisual.borderBottomColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(activeTabVisual.borderBottomColor).not.toBe("transparent");
    expect(activeTabVisual.borderBottomColor).not.toBe(await attendanceTab.evaluate(tab => getComputedStyle(tab).borderBottomColor));
    await attendanceTab.focus();
    await page.keyboard.press("Tab");
    await expect(scoreTab).toBeFocused();
    await expect(scoreTab).toBeInViewport({ ratio: 1 });
    await expect(scoreTab).toHaveCSS("outline-style", "solid");
    expect(await scoreTab.evaluate(tab => Number.parseFloat(getComputedStyle(tab).outlineWidth))).toBeGreaterThanOrEqual(2);

    await attendanceTab.hover();
    const inactiveHoverVisual = await attendanceTab.evaluate((tab) => {
      const style = getComputedStyle(tab);
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
      };
    });
    expect(inactiveHoverVisual.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(inactiveHoverVisual.color).not.toBe(inactiveHoverVisual.backgroundColor);

    const toolbarVisual = await toolsTrigger.evaluate((button) => {
      const label = button.querySelector<HTMLElement>(".ds-button__label");
      const chevronSlot = button.querySelector<HTMLElement>(".ds-button__right");
      if (label == null || chevronSlot == null) {
        return null;
      }
      const buttonStyle = getComputedStyle(button);
      const labelRect = label.getBoundingClientRect();
      const chevronRect = chevronSlot.getBoundingClientRect();
      return {
        boxShadow: buttonStyle.boxShadow,
        backgroundImage: buttonStyle.backgroundImage,
        centerDelta: Math.abs(
          (labelRect.top + labelRect.height / 2) -
          (chevronRect.top + chevronRect.height / 2),
        ),
        chevronWidth: chevronRect.width,
        chevronHeight: chevronRect.height,
      };
    });
    expect(toolbarVisual).not.toBeNull();
    expect(toolbarVisual?.boxShadow).not.toBe("none");
    expect(toolbarVisual?.backgroundImage).not.toBe("none");
    expect(toolbarVisual?.centerDelta).toBeLessThanOrEqual(1);
    expect(toolbarVisual?.chevronWidth).toBe(18);
    expect(toolbarVisual?.chevronHeight).toBe(18);

    const toolsColorBeforeHover = await toolsTrigger.evaluate(
      (button) => getComputedStyle(button).color,
    );
    await toolsTrigger.hover();
    await expect.poll(() => toolsTrigger.evaluate(
      (button) => getComputedStyle(button).color,
    )).toBe(toolsColorBeforeHover);

    await page.evaluate(() => {
      const probe = document.createElement("button");
      probe.type = "button";
      probe.className = "ds-button";
      probe.dataset.intent = "primary";
      probe.dataset.contrastProbe = "true";
      probe.setAttribute("aria-pressed", "true");
      probe.textContent = "선택됨";
      probe.style.position = "fixed";
      probe.style.top = "8px";
      probe.style.left = "8px";
      probe.style.zIndex = "9999";
      document.body.append(probe);
    });
    const contrastProbe = page.locator('[data-contrast-probe="true"]');
    const selectedButtonColors = await contrastProbe.evaluate((button) => {
      const style = getComputedStyle(button);
      return { color: style.color, background: style.backgroundColor };
    });
    expect(contrastRatio(
      selectedButtonColors.color,
      selectedButtonColors.background,
    )).toBeGreaterThanOrEqual(4.5);
    await contrastProbe.hover();
    const selectedButtonHoverColors = await contrastProbe.evaluate((button) => {
      const style = getComputedStyle(button);
      return { color: style.color, background: style.backgroundColor };
    });
    expect(contrastRatio(
      selectedButtonHoverColors.color,
      selectedButtonHoverColors.background,
    )).toBeGreaterThanOrEqual(4.5);
    await contrastProbe.evaluate((button) => button.remove());

    await toolsTrigger.click();
    await expect(page.getByRole("menu", { name: "성적 도구" })).toBeVisible();
    await expect(toolsTrigger).toHaveAttribute("aria-expanded", "true");
    await toolsTrigger.click();
    await expect(page.getByRole("menu", { name: "성적 도구" })).toBeHidden();

    for (const viewport of [
      { width: 1366, height: 900 },
      { width: 1100, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.querySelectorAll<HTMLElement>("*").forEach((element) => {
          if (element.scrollTop !== 0) element.scrollTop = 0;
        });
      });
      const screenshotPath = testInfo.outputPath(`scores-workbench-${viewport.width}.png`);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      await testInfo.attach(`scores-workbench-${viewport.width}`, {
        path: screenshotPath,
        contentType: "image/png",
      });
      await revealScoreManagement(page);
      await expect(toolsTrigger).toBeVisible();
      const responsiveLayout = await toolsTrigger.evaluate((button) => {
        const label = button.querySelector<HTMLElement>(".ds-button__label");
        const chevronSlot = button.querySelector<HTMLElement>(".ds-button__right");
        const toolbar = button.closest<HTMLElement>(".domain-list-toolbar");
        if (label == null || chevronSlot == null || toolbar == null) {
          return null;
        }
        const labelRect = label.getBoundingClientRect();
        const chevronRect = chevronSlot.getBoundingClientRect();
        return {
          centerDelta: Math.abs(
            (labelRect.top + labelRect.height / 2) -
            (chevronRect.top + chevronRect.height / 2),
          ),
          toolbarOverflow: toolbar.scrollWidth - toolbar.clientWidth,
        };
      });
      expect(responsiveLayout).not.toBeNull();
      expect(responsiveLayout?.centerDelta).toBeLessThanOrEqual(1);
      expect(responsiveLayout?.toolbarOverflow).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1920, height: 1080 });

    await chooseExamHeaderAction(page, "정오표 작성");

    const dialog = page.getByRole("dialog").filter({
      hasText: "7월 진단평가 정오 직접입력",
    });
    await expect(dialog).toBeVisible();
    const cells = dialog.locator("[data-manual-grade-cell]");
    await expect(cells).toHaveCount(2);
    await expect(cells.first()).toBeFocused();
    const spreadsheetCell = await cells.first().evaluate((control) => {
      const tableCell = control.closest("td");
      if (!(tableCell instanceof HTMLTableCellElement)) return null;
      const controlRect = control.getBoundingClientRect();
      const cellRect = tableCell.getBoundingClientRect();
      const controlStyle = getComputedStyle(control);
      const cellStyle = getComputedStyle(tableCell);
      return {
        leftInset: Math.abs(controlRect.left - cellRect.left),
        topInset: Math.abs(controlRect.top - cellRect.top),
        rightInset: Math.abs(cellRect.right - controlRect.right),
        bottomInset: Math.abs(cellRect.bottom - controlRect.bottom),
        borderRadius: controlStyle.borderRadius,
        cursor: controlStyle.cursor,
        outlineStyle: cellStyle.outlineStyle,
        outlineWidth: cellStyle.outlineWidth,
        outlineOffset: cellStyle.outlineOffset,
      };
    });
    expect(spreadsheetCell).not.toBeNull();
    expect(spreadsheetCell?.leftInset).toBeLessThanOrEqual(1);
    expect(spreadsheetCell?.topInset).toBeLessThanOrEqual(1);
    expect(spreadsheetCell?.rightInset).toBeLessThanOrEqual(1);
    expect(spreadsheetCell?.bottomInset).toBeLessThanOrEqual(1);
    expect(spreadsheetCell?.borderRadius).toBe("0px");
    expect(spreadsheetCell?.cursor).toBe("cell");
    expect(spreadsheetCell?.outlineStyle).toBe("solid");
    expect(spreadsheetCell?.outlineWidth).toBe("2px");
    expect(spreadsheetCell?.outlineOffset).toBe("-2px");

    await page.keyboard.press("Shift+?");
    await expect(dialog.getByText("정오 입력 단축키", { exact: true })).toBeVisible();
    await dialog.getByRole("textbox", { name: "정답 단축키" }).press("a");
    await dialog.getByRole("textbox", { name: "오답 단축키" }).press("s");
    await dialog.getByRole("textbox", { name: "오답노트 단축키" }).press("d");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();

    await expect(dialog.getByText("A 키", { exact: true })).toBeVisible();
    await expect(dialog.getByText("D 키", { exact: true })).toBeVisible();
    await expect(dialog.getByText("오답노트", { exact: true }).first()).toBeVisible();
    await cells.first().focus();
    await page.keyboard.press("a");
    await expect(cells.nth(1)).toBeFocused();
    await page.keyboard.press("d");
    await expect(cells.first()).toHaveAccessibleName("김학생 1번 O");
    await expect(cells.nth(1)).toHaveAccessibleName("김학생 2번 오답노트");

    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem("academy.manual-grading-shortcuts.v1"),
    )).toBe(JSON.stringify({ correct: "A", incorrect: "S", review: "D" }));
  });
});
