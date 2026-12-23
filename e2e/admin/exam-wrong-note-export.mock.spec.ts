import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function installApi(page: Page, options: {
  hasResults: boolean;
  passScore?: number;
  resultStatus?: "NOT_SUBMITTED" | "PROCESSING" | "PARTIAL" | "DONE" | "FAILED";
  remediated?: boolean;
  confirmedFirstScore?: number;
  sharedExam?: boolean;
  pdfResponse?: (route: Route, attempt: number) => Promise<void>;
}) {
  let exportCalls = 0;
  let analysisExportCalls = 0;
  const pdfRequests: Array<Record<string, string>> = [];
  const passScore = options.passScore ?? 60;
  const resultStatus = options.resultStatus ?? "DONE";
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/exams/77/") {
      await json(route, {
        id: 77,
        title: "7월 진단평가",
        exam_type: "regular",
        is_active: true,
        grading_mode: "choice",
        manual_grading_method: "correctness",
        max_score: 100,
        pass_score: passScore,
      });
      return;
    }
    if (path === "/results/admin/exams/77/summary/") {
      await json(route, {
        participant_count: options.hasResults ? 1 : 0,
        avg_score: options.hasResults ? 60 : 0,
        min_score: options.hasResults ? 60 : 0,
        max_score: options.hasResults ? 60 : 0,
        pass_count: options.hasResults ? 1 : 0,
        fail_count: 0,
        pass_rate: options.hasResults ? 1 : 0,
        clinic_count: 0,
      });
      return;
    }
    if (path === "/exams/77/lecture-assignments/") {
      const assignments = options.sharedExam
        ? [
            {
              lecture_id: 101,
              lecture_title: "A학교 강의",
              lecture_color: "#2563eb",
              lecture_chip_label: "A",
              pass_score: 60,
              uses_default_pass_score: true,
              roster_count: 1,
              selected_count: 1,
              sessions: [{ session_id: 1001, session_title: "중간고사", session_label: "1회차" }],
            },
            {
              lecture_id: 202,
              lecture_title: "B학교 강의",
              lecture_color: "#dc2626",
              lecture_chip_label: "B",
              pass_score: 70,
              uses_default_pass_score: false,
              roster_count: 1,
              selected_count: 1,
              sessions: [{ session_id: 2001, session_title: "중간고사", session_label: "1회차" }],
            },
          ]
        : [{
            lecture_id: 101,
            lecture_title: "공통수학2 정규반",
            lecture_color: "#2563eb",
            lecture_chip_label: "공",
            pass_score: passScore,
            uses_default_pass_score: true,
            roster_count: options.hasResults ? 1 : 0,
            selected_count: options.hasResults ? 1 : 0,
            sessions: [{ session_id: 1001, session_title: "진단평가", session_label: "1회차" }],
          }];
      await json(route, {
        exam_id: 77,
        default_pass_score: passScore,
        total_roster_count: assignments.reduce((sum, item) => sum + item.roster_count, 0),
        total_selected_count: assignments.reduce((sum, item) => sum + item.selected_count, 0),
        assignments,
      });
      return;
    }
    if (path === "/results/admin/exams/77/results/") {
      const lectureId = new URL(request.url()).searchParams.get("lecture_id");
      const sharedRows = [
        {
          enrollment_id: 901,
          student_name: "A학생",
          final_score: 65,
          exam_max_score: 100,
          ranking_score: 65,
          result_status: "DONE",
          passed: true,
          remediated: false,
          final_pass: true,
          achievement: "PASS",
          rank: 1,
          cohort_size: lectureId ? 1 : 2,
          lecture_id: 101,
          lecture_title: "A학교 강의",
          pass_score: 60,
        },
        {
          enrollment_id: 902,
          student_name: "B학생",
          final_score: 65,
          exam_max_score: 100,
          ranking_score: 65,
          result_status: "DONE",
          passed: false,
          remediated: false,
          final_pass: false,
          achievement: "FAIL",
          rank: 1,
          cohort_size: lectureId ? 1 : 2,
          lecture_id: 202,
          lecture_title: "B학교 강의",
          pass_score: 70,
        },
      ];
      const rows = options.sharedExam
        ? sharedRows.filter((row) => lectureId == null || String(row.lecture_id) === lectureId)
        : [{
        enrollment_id: 901,
        student_name: "김학생",
        final_score: 60,
        exam_max_score: 100,
        ranking_score: 60,
        result_status: resultStatus,
        passed: passScore > 0 ? true : null,
        remediated: options.remediated ?? false,
        final_pass: options.remediated || (passScore > 0 ? true : null),
        achievement: options.remediated ? "REMEDIATED" : passScore > 0 ? "PASS" : null,
        correction_status: "PENDING",
        rank: 1,
        cohort_size: 1,
        lecture_id: 101,
        lecture_title: "공통수학2 정규반",
        pass_score: passScore,
      }];
      await json(route, options.hasResults ? rows : []);
      return;
    }
    if (path === "/results/admin/exams/77/analysis-insights/") {
      const lectureId = new URL(request.url()).searchParams.get("lecture_id");
      const trends = options.sharedExam
        ? [
          { id: 901, name: "A학생", lecture: "A학교 강의", lectureId: "101", rate: 65, prior: 45, signal: "up" },
          { id: 902, name: "B학생", lecture: "B학교 강의", lectureId: "202", rate: 65, prior: 85, signal: "down" },
        ]
        : [{ id: 901, name: "김학생", lecture: "공통수학2 정규반", lectureId: "101", rate: 60, prior: 45, signal: "up" }];
      const scopedTrends = trends.filter((trend) => lectureId == null || trend.lectureId === lectureId);
      const score = options.confirmedFirstScore ?? (options.sharedExam ? 65 : 60);
      const count = options.hasResults && (resultStatus === "DONE" || options.confirmedFirstScore != null)
        ? scopedTrends.length : 0;
      const criteria = options.sharedExam ? count : passScore > 0 ? count : 0;
      const passes = options.sharedExam ? Number(count > 0 && lectureId !== "202") : Number(criteria > 0 && score >= passScore);
      await json(route, {
        recommended_cutoff: count ? Math.round(score / 5) * 5 : null,
        below_recommended_count: count ? Number(score < Math.round(score / 5) * 5) * count : null,
        scored_count: count,
        score_summary: {
          average: count ? score : null,
          median: count ? score : null,
          top_ten_average: count ? score : null,
          highest: count ? score : null,
          std_dev: count ? 0 : null,
          std_rate: count ? 0 : null,
          unscored_count: options.hasResults ? scopedTrends.length - count : 0,
          pass_criterion_count: criteria,
          pass_count: passes,
          remediated_count: options.remediated && count ? 1 : 0,
          distribution_counts: [20, 40, 60, 80, 100].map((limit) =>
            score > limit - 20 && score <= limit ? count : 0),
        },
        trend_threshold_pp: 10,
        trends: scopedTrends.slice(0, count).map((trend) => ({
          enrollment_id: trend.id,
          student_name: trend.name,
          lecture_title: trend.lecture,
          current_rate: score,
          previous_session_rate: trend.prior,
          cumulative_rate: trend.prior,
          prior_exam_count: 2,
          previous_delta_pp: score - trend.prior,
          cumulative_delta_pp: score - trend.prior,
          signal: trend.signal,
        })),
      });
      return;
    }
    if (path === "/results/admin/exams/77/questions/") {
      await json(route, options.hasResults ? [{
        question_id: 1001,
        question_number: 1,
        attempts: 1,
        correct: 0,
        accuracy: 0,
        avg_score: 0,
        max_score: 5,
      }] : []);
      return;
    }
    if (path === "/submissions/submissions/exams/77/") {
      await json(route, new URL(request.url()).searchParams.get("review_issues") === "1"
        ? { items: [], total: 0, next_cursor: null }
        : []);
      return;
    }
    if (path === "/results/admin/exams/77/wrong-note-export/") {
      exportCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: Buffer.from("PK mock xlsx"),
      });
      return;
    }
    if (path === "/results/admin/exams/77/analysis-export/") {
      const params = new URL(request.url()).searchParams;
      if (params.has("pdf_sheets")) {
        pdfRequests.push({ method: request.method(), ...Object.fromEntries(params) });
        if (options.pdfResponse) return options.pdfResponse(route, pdfRequests.length);
        return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF" });
      }
      analysisExportCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: Buffer.from("PK mock analysis xlsx"),
      });
      return;
    }
    await json(route, { detail: `Unhandled ${request.method()} ${path}` }, 404);
  });
  return {
    pdfRequests,
    get exportCalls() { return exportCalls; },
    get analysisExportCalls() { return analysisExportCalls; },
  };
}

for (const width of [1366, 390]) {
  test(`문항 유형 사전과 분류, 강의별 정답률 비교 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await installApi(page, { hasResults: true });
    let saved = false;
    const item = { subject: "수학", unit: "방정식", name: "활용" };
    await page.route("**/api/v1/results/admin/question-types/", (route) =>
      json(route, { version: "catalog", items: [{ ...item, id: 8, usage_count: saved ? 1 : 0 }] }));
    await page.route("**/api/v1/results/admin/exams/77/question-types/", (route) => {
      if (route.request().method() === "PUT") {
        expect(route.request().postDataJSON()).toEqual({ expected_version: "first", questions: [{ question_id: 9, type_id: 8 }] });
        saved = true;
      }
      return json(route, { version: saved ? "next" : "first", questions: [{ question_id: 9, question_number: 1, type_id: saved ? 8 : null }] });
    });
    await page.route("**/api/v1/results/admin/exams/77/question-types/report/**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.get("lecture_id")).toBe("101");
      const student = Number(params.get("enrollment_id")) || null;
      return json(route, {
        lecture_id: 101, enrollment_id: student, unclassified_count: saved ? 0 : 1,
        items: saved ? [{ ...item, type_id: 8, question_numbers: [1],
          group: { graded: 10, correct: 8, wrong: 2, rate: 80 },
          student: student ? { graded: 1, correct: 0, wrong: 1, rate: 0 } : null }] : [],
      });
    });
    await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, { timeout: 60_000 });
    await page.getByRole("button", { name: "문항 유형과 취약점" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "문항 유형과 취약점" });
    await expect(dialog.getByText(/미분류 1문항/)).toBeVisible();
    await dialog.getByRole("button", { name: "유형 사전" }).click();
    await expect(dialog.getByText(/수학 · 방정식 · 활용/)).toBeVisible();
    await dialog.getByRole("button", { name: "문항 분류", exact: true }).click();
    await dialog.getByRole("button", { name: /1번.*미분류/ }).click();
    await dialog.getByLabel("연결할 유형").selectOption("8");
    await dialog.getByRole("button", { name: "1문항에 적용" }).click();
    await dialog.getByRole("button", { name: "문항 분류 저장" }).click();
    await expect(dialog.getByRole("button", { name: "문항 분류 저장" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "유형별 성과" }).click();
    await dialog.getByLabel("비교할 학생").selectOption("901");
    await expect(dialog.getByText("0%", { exact: true })).toBeVisible();
    await expect(dialog.getByText("80%", { exact: true })).toBeVisible();
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("현재 사이트의 학생별 오답 엑셀을 데스크톱과 모바일에서 내려받는다", async ({ page }, testInfo) => {
  const calls = await installApi(page, { hasResults: true });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  const button = page.getByRole("button", { name: "학생별 틀린 문항 (엑셀)" });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  const desktopScreenshot = testInfo.outputPath("wrong-note-export-1920.png");
  await page.screenshot({ path: desktopScreenshot, fullPage: true });
  await testInfo.attach("wrong-note-export-1920", {
    path: desktopScreenshot,
    contentType: "image/png",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await button.scrollIntoViewIfNeeded();
  const bounds = await button.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  const mobileScreenshot = testInfo.outputPath("wrong-note-export-390.png");
  await page.screenshot({ path: mobileScreenshot, fullPage: true });
  await testInfo.attach("wrong-note-export-390", {
    path: mobileScreenshot,
    contentType: "image/png",
  });

  const downloadPromise = page.waitForEvent("download");
  await button.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("7월 진단평가_학생별_오답.xlsx");
  expect(calls.exportCalls).toBe(1);
});

test("provider 없이 주입된 Ymath 정책은 합격 대신 오답 완료 여부를 표시한다", async ({ page }) => {
  await installApi(page, { hasResults: true });
  await gotoAndSettle(
    page,
    `${BASE}/e2e-exam-results-export-harness.html?assessmentStatusDisplay=wrong_completion`,
    { timeout: 60_000 },
  );

  const table = page.getByRole("region", { name: "시험 학생별 결과" }).getByRole("table");
  await expect(table.getByRole("columnheader", { name: "오답" })).toBeVisible();
  await expect(table.getByText("오답 미완료", { exact: true })).toBeVisible();
  await expect(table.getByText("합격", { exact: true })).toHaveCount(0);
});

test("provider 없는 미지정 정책은 비 Ymath 합격 표시를 유지한다", async ({ page }) => {
  await installApi(page, { hasResults: true });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  const table = page.getByRole("region", { name: "시험 학생별 결과" }).getByRole("table");
  await expect(table.getByRole("columnheader", { name: "합격" })).toBeVisible();
  await expect(table.getByRole("cell").getByText("합격", { exact: true })).toBeVisible();
  await expect(table.getByText("오답 미완료", { exact: true })).toHaveCount(0);
});

test("시험 성적 지표와 학생별 변화를 확인하고 분석 리포트를 내려받는다", async ({ page }, testInfo) => {
  const calls = await installApi(page, { hasResults: true });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  await expect(page.getByRole("heading", { name: "시험 성적 분석" })).toBeVisible();
  await expect(page.getByText("수업 방향", { exact: true })).toHaveCount(0);
  await expect(page.getByText("추천 합격 컷", { exact: true })).toBeVisible();
  const distribution = page.getByRole("list", { name: "득점률 구간별 인원" });
  await expect(distribution.getByText("0명", { exact: true })).toHaveCount(4);
  await expect(distribution.getByText("1명", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "문항별 정답률" })).toBeVisible();
  await expect(page.getByText("1명 중 0명 정답", { exact: true })).toBeVisible();
  const trends = page.getByRole("region", { name: "학생별 성적 변화" });
  await trends.getByText("칭찬 참고", { exact: false }).click();
  await expect(trends.getByText("김학생", { exact: true })).toBeVisible();
  await expect(trends.getByText("45.0% (+15.0%p)", { exact: true })).toHaveCount(2);

  await page.setViewportSize({ width: 1280, height: 900 });
  const passSummary = page.getByText("합격 1 · 미달 0 · 기준 적용 1명 · 보충 완료 0", { exact: true });
  await expect(passSummary).toBeVisible();
  const passSummaryLayout = await passSummary.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      whiteSpace: style.whiteSpace,
    };
  });
  expect(passSummaryLayout.whiteSpace).toBe("normal");
  expect(passSummaryLayout.scrollWidth).toBeLessThanOrEqual(passSummaryLayout.clientWidth + 1);

  const desktopScreenshot = testInfo.outputPath("exam-score-analysis-1280.png");
  await page.screenshot({ path: desktopScreenshot, fullPage: true });
  await testInfo.attach("exam-score-analysis-1280", {
    path: desktopScreenshot,
    contentType: "image/png",
  });

  const reportButton = page.getByRole("button", { name: "수업 분석 리포트 (엑셀)" });
  const downloadPromise = page.waitForEvent("download");
  await reportButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("7월 진단평가_수업분석_리포트.xlsx");
  expect(calls.analysisExportCalls).toBe(1);
  expect(calls.pdfRequests).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("heading", { name: "시험 성적 분석" }).scrollIntoViewIfNeeded();
  const shell = page.getByRole("heading", { name: "시험 성적 분석" }).locator("xpath=ancestor::section");
  const box = await shell.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const hasChartOverflow = await distribution.evaluate((list) =>
    Array.from(list.children).some((item) => item.scrollWidth > item.clientWidth + 1),
  );
  expect(hasChartOverflow).toBe(false);
  const chartHeading = await page.getByRole("heading", { name: "점수 분포" }).boundingBox();
  expect(chartHeading?.height).toBeLessThan(30);
  await expect(trends.getByText("이전 누적 평균 (2회)", { exact: true })).toBeVisible();
  const mobileScreenshot = testInfo.outputPath("exam-score-analysis-390.png");
  await page.screenshot({ path: mobileScreenshot, fullPage: true });
  await testInfo.attach("exam-score-analysis-390", {
    path: mobileScreenshot,
    contentType: "image/png",
  });
});

for (const width of [1366, 390]) {
  test(`@exam-analysis-print ${width}px 강의 필터와 별개로 원하는 항목만 PDF 한 파일로 받는다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    if (width === 390) await page.emulateMedia({ reducedMotion: "reduce" });
    const calls = await installApi(page, { hasResults: true, sharedExam: true });
    await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, { timeout: 60_000 });
    await page.getByRole("button", { name: /B학교 강의 1명 귀가 기준 70점/ }).click();
    const report = page.getByRole("region", { name: "시험 성적 분석" });
    const print = report.getByRole("button", { name: "묶음 인쇄", exact: true });
    await expect(report.getByRole("button", { name: "전체 강의 분석 리포트 (엑셀)" })).toBeEnabled();
    await expect(report.getByRole("button", { name: "전체 강의 틀린 문항 (엑셀)" })).toBeEnabled();
    await print.scrollIntoViewIfNeeded();
    await expect(print).toBeInViewport({ ratio: 1 });
    await print.press("Enter");
    const dialog = page.getByRole("dialog", { name: "분석 리포트 묶음 인쇄", exact: true });
    await expect(dialog.getByText("7월 진단평가", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/화면의 강의 필터와 관계없이 전체 강의/)).toBeVisible();
    const option = (name: string) => dialog.getByRole("checkbox", { name, exact: true });
    for (const name of ["시험 요약", "문항 우선순위", "학생별 등수"]) await expect(option(name)).toBeChecked();
    await expect(option("성적 추이")).not.toBeChecked();
    await expect(option("학생별 답안")).not.toBeChecked();
    const submit = dialog.getByRole("button", { name: "PDF 다운로드", exact: true });
    await expect(submit).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("status")).toHaveText("3개 선택");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await dialog.getByRole("group", { name: "인쇄할 항목" }).evaluate(el =>
      Array.from(el.children).every(row => row.scrollWidth <= row.clientWidth + 1 && row.clientHeight >= 44),
    )).toBe(true);
    const shot = testInfo.outputPath(`analysis-print-${width}.png`);
    await page.screenshot({ path: shot, animations: "disabled" });
    await testInfo.attach(`analysis-print-${width}`, { path: shot, contentType: "image/png" });

    await dialog.getByRole("button", { name: "전체 선택", exact: true }).click();
    await expect(option("학생별 답안")).toBeChecked();
    await dialog.getByRole("button", { name: "전체 해제", exact: true }).click();
    await expect(submit).toBeDisabled();
    await expect(dialog.getByRole("status")).toHaveText("인쇄할 항목을 선택하세요.");
    expect(calls.pdfRequests).toEqual([]);
    await option("학생별 답안").press("Space");
    await option("시험 요약").check();
    await option("성적 추이").check();
    const downloaded = page.waitForEvent("download");
    await submit.click();
    const file = await downloaded;
    expect(await file.failure()).toBeNull();
    expect(file.suggestedFilename()).toBe("7월 진단평가_수업분석_묶음.pdf");
    expect(calls.pdfRequests).toEqual([{ method: "GET", pdf_sheets: "summary,trends,answers" }]);
    expect(calls.analysisExportCalls).toBe(0);
    await expect(dialog).toBeHidden();
    await expect(print).toBeFocused();
    await print.click();
    await expect(option("학생별 답안")).not.toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(print).toBeFocused();
  });
}

test("@exam-analysis-print 실패하거나 엑셀을 받으면 선택을 유지하고 중복 없이 PDF만 다시 받는다", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const downloads: string[] = [];
  page.on("download", download => downloads.push(download.suggestedFilename()));
  const calls = await installApi(page, {
    hasResults: true,
    pdfResponse: async (route, attempt) => {
      if (attempt === 1) return json(route, { detail: "분석 결과를 다시 확인해 주세요." }, 400);
      if (attempt === 2) return route.fulfill({
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: "PK mock",
      });
      await pending;
      await route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF" });
    },
  });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, { timeout: 60_000 });
  await page.getByRole("button", { name: "묶음 인쇄", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "분석 리포트 묶음 인쇄" });
  await dialog.getByRole("checkbox", { name: "시험 요약" }).uncheck();
  await dialog.getByRole("checkbox", { name: "학생별 등수" }).uncheck();
  await dialog.getByRole("button", { name: "PDF 다운로드" }).click();
  await expect(dialog.getByRole("alert")).toContainText("분석 결과를 다시 확인해 주세요.");
  const retry = dialog.getByRole("button", { name: "다시 시도" });
  await retry.click();
  await expect(dialog.getByRole("alert")).toContainText("인쇄용 PDF를 받지 못했습니다.");
  await expect(dialog.getByRole("status")).toHaveText("1개 선택");
  await expect(dialog.getByRole("checkbox", { name: "문항 우선순위" })).toBeChecked();
  expect(downloads).toEqual([]);
  const downloaded = page.waitForEvent("download");
  await retry.click();
  try {
    await expect(dialog.getByRole("button", { name: /PDF 준비 중/ })).toBeDisabled();
    await expect(dialog.getByRole("checkbox", { name: "시험 요약" })).toBeDisabled();
    await expect.poll(() => calls.pdfRequests.length).toBe(3);
  } finally {
    release();
  }
  await downloaded;
  await expect(dialog).toBeHidden();
  expect(downloads).toEqual(["7월 진단평가_수업분석_묶음.pdf"]);
  expect(calls.pdfRequests).toEqual(Array(3).fill({ method: "GET", pdf_sheets: "questions" }));
});

test("성적 분석에 실패해도 문항 통계와 다운로드를 계속 사용할 수 있다", async ({ page }) => {
  await installApi(page, { hasResults: true });
  let fail = true;
  await page.route("**/results/admin/exams/77/analysis-insights/", async (route) => {
    if (fail) return json(route, { detail: "temporarily unavailable" }, 503);
    await route.fallback();
  });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`);
  const report = page.getByRole("region", { name: "시험 성적 분석" });
  await expect(report.getByText("시험 성적 분석을 불러오지 못했습니다.")).toBeVisible();
  await expect(report.getByRole("heading", { name: "문항별 정답률" })).toBeVisible();
  await expect(report.getByRole("button", { name: "학생별 틀린 문항 (엑셀)" })).toBeEnabled();
  await expect(report.getByRole("button", { name: "수업 분석 리포트 (엑셀)" })).toBeEnabled();
  fail = false;
  await report.getByRole("button", { name: "다시 시도", exact: true }).press("Enter");
  await expect(report.getByText("칭찬 참고", { exact: false })).toBeVisible();
});

test("대표 재시험이 채점 중이어도 확정된 1차 점수로 시험 분석을 표시한다", async ({ page }) => {
  await installApi(page, { hasResults: true, resultStatus: "PARTIAL", confirmedFirstScore: 73 });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`);
  const report = page.getByRole("region", { name: "시험 성적 분석" });
  await expect(report.getByText("중앙값 73.0점", { exact: true })).toBeVisible();
  await expect(report.getByText("75점", { exact: true })).toBeVisible();
  const band = report.getByRole("listitem").filter({ hasText: ">60–80%" });
  await expect(band.getByText("1명", { exact: true })).toBeVisible();
  await expect(report.getByRole("button", { name: "수업 분석 리포트 (엑셀)" })).toBeEnabled();
  await report.getByText("칭찬 참고", { exact: false }).click();
  await expect(report.getByText("73.0%", { exact: true })).toBeVisible();
  await expect(report.getByText("45.0% (+28.0%p)", { exact: true })).toHaveCount(2);
});

test("저장된 채점 결과가 없으면 오답 엑셀 버튼과 이유를 함께 비활성화한다", async ({ page }) => {
  await installApi(page, { hasResults: false });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  const button = page.getByRole("button", { name: "학생별 틀린 문항 (엑셀)" });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("title", "채점 결과가 저장되면 내려받을 수 있습니다.");
  await expect(page.getByRole("button", { name: "수업 분석 리포트 (엑셀)" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "묶음 인쇄" })).toBeDisabled();
});

test("합격 기준 미설정 결과를 합격으로 오인하지 않는다", async ({ page }) => {
  await installApi(page, { hasResults: true, passScore: 0 });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  await expect(page.getByText("기준 미설정", { exact: true })).toBeVisible();
  await expect(page.getByText(/합격 1 · 미달 0/)).toHaveCount(0);
});

test("채점 중 결과를 확정 통계와 다운로드에서 제외한다", async ({ page }) => {
  await installApi(page, { hasResults: true, resultStatus: "PROCESSING" });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  await expect(page.getByText("아직 분석할 확정 채점 결과가 없습니다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "수업 분석 리포트 (엑셀)" })).toBeDisabled();
});

test("수동 통과 학생을 보충 완료로 별도 집계한다", async ({ page }) => {
  await installApi(page, { hasResults: true, remediated: true });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  await expect(page.getByText(/보충 완료 1/)).toBeVisible();
});

test("공유 시험은 전체와 강의별 성적을 각 강의 커트라인으로 전환한다", async ({ page }, testInfo) => {
  await installApi(page, { hasResults: true, sharedExam: true });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html`, {
    timeout: 60_000,
  });

  await expect(page.getByRole("heading", { name: "어느 강의 성적을 볼까요?" })).toBeVisible();
  await expect(page.getByRole("button", { name: /전체 성적 2명 강의별 컷 적용/ })).toHaveAttribute("aria-pressed", "true");
  const studentResults = page.getByRole("region", { name: "시험 학생별 결과" });
  await expect(studentResults.getByText("A학생", { exact: true }).last()).toBeVisible();
  await expect(studentResults.getByText("B학생", { exact: true }).last()).toBeVisible();
  await expect(page.getByText("합격 1 · 미달 1 · 기준 적용 2명 · 보충 완료 0", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /B학교 강의 1명 귀가 기준 70점/ }).click();
  await expect(page.getByRole("button", { name: /B학교 강의 1명 귀가 기준 70점/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /전체 성적 2명 강의별 컷 적용/ })).toBeVisible();
  await expect(studentResults.getByText("B학생", { exact: true }).last()).toBeVisible();
  await expect(studentResults.getByText("A학생", { exact: true })).toHaveCount(0);
  await expect(page.getByText("합격 0 · 미달 1 · 기준 적용 1명 · 보충 완료 0", { exact: true })).toBeVisible();
  const scopedTrends = page.getByRole("region", { name: "학생별 성적 변화" });
  await expect(scopedTrends.getByText("칭찬 참고 0명", { exact: true })).toBeVisible();
  await scopedTrends.getByText("상담 참고", { exact: false }).click();
  await expect(scopedTrends.getByText("B학생", { exact: true })).toBeVisible();
  await expect(scopedTrends.getByText("A학생", { exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const scopePanel = page.getByRole("heading", { name: "어느 강의 성적을 볼까요?" }).locator("xpath=ancestor::section");
  const box = await scopePanel.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const screenshot = testInfo.outputPath("shared-exam-scope-390.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  await testInfo.attach("shared-exam-scope-390", {
    path: screenshot,
    contentType: "image/png",
  });
});

test("시험 설정에서 다른 강의 차시와 귀가 기준을 390px에서도 선택한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html?visual=assignments`, {
    timeout: 60_000,
  });

  const panel = page.getByRole("heading", { name: "시험을 보는 강의" }).locator("xpath=ancestor::section");
  await expect(page.getByText("2개 강의", { exact: true })).toBeVisible();
  await expect(page.getByText("전체 강의 대상 2명", { exact: true })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "A학교 강의 귀가 기준 점수" })).toHaveValue("60");
  await expect(page.getByRole("spinbutton", { name: "B학교 강의 귀가 기준 점수" })).toHaveValue("70");

  const panelBox = await panel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.x).toBeGreaterThanOrEqual(0);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(390);

  await page.getByRole("button", { name: "강의 추가" }).click();
  const dialog = page.getByRole("dialog", { name: "이 시험에 강의 추가" });
  await dialog.getByRole("radio", { name: "B학교 강의", exact: true }).click();
  await expect(dialog.getByRole("spinbutton")).toHaveValue("70");
  await dialog.getByRole("radio", { name: "C학교 강의", exact: true }).click();
  await dialog.getByRole("group", { name: "시험 차시 선택" }).getByRole("checkbox", { name: "8월 진단평가" }).check();
  await expect(dialog.getByRole("spinbutton")).toHaveValue("60");
  await dialog.getByRole("button", { name: "선택한 차시 담고 다른 강의 고르기" }).click();
  await expect(dialog.getByText("연결 예정 · 1개 차시")).toBeVisible();
  await dialog.getByRole("radio", { name: "D학교 강의", exact: true }).click();
  await dialog.getByRole("group", { name: "시험 차시 선택" }).getByRole("checkbox", { name: "8월 진단평가" }).check();
  await expect(dialog.getByRole("button", { name: "2개 차시 연결" })).toBeEnabled();

  const screenshot = testInfo.outputPath("shared-exam-assignments-390.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  await testInfo.attach("shared-exam-assignments-390", {
    path: screenshot,
    contentType: "image/png",
  });
  await dialog.getByRole("button", { name: "2개 차시 연결" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(panel.getByText("4개 강의", { exact: true })).toBeVisible();
});

test("여러 강의 연결에서 일부 실패하면 성공한 차시는 유지하고 실패한 차시만 재시도한다", async ({ page }) => {
  await gotoAndSettle(page, `${BASE}/e2e-exam-results-export-harness.html?visual=assignments&failOnce=4001`, {
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "강의 추가" }).click();
  const dialog = page.getByRole("dialog", { name: "이 시험에 강의 추가" });
  await dialog.getByRole("radio", { name: "C학교 강의", exact: true }).click();
  await dialog.getByRole("group", { name: "시험 차시 선택" }).getByRole("checkbox", { name: "8월 진단평가" }).check();
  await dialog.getByRole("button", { name: "선택한 차시 담고 다른 강의 고르기" }).click();
  await dialog.getByRole("radio", { name: "D학교 강의", exact: true }).click();
  await dialog.getByRole("group", { name: "시험 차시 선택" }).getByRole("checkbox", { name: "8월 진단평가" }).check();
  await dialog.getByRole("button", { name: "2개 차시 연결" }).click();
  await expect(dialog.getByText("연결 예정 · 1개 차시")).toBeVisible();
  await expect(dialog.getByText(/D학교 강의 · 8월 진단평가/)).toBeVisible();
  await expect(page.getByText("3개 강의", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "1개 차시 연결" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("4개 강의", { exact: true })).toBeVisible();
});

for (const width of [1366, 390]) {
  test(`제출 링크에서 닫은 답안은 강의 범위를 바꿔도 닫혀 있다 · ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await installApi(page, { hasResults: true, sharedExam: true });
    await page.route(/\/results\/admin\/exams\/77\/enrollments\/(901|902)\/$/, (route) => json(route, {
      target_type: "exam", target_id: 77, enrollment_id: Number(new URL(route.request().url()).pathname.split("/").at(-2)), total_score: 65,
      max_score: 100, items: [], questions: [],
    }));
    await page.route("**/results/admin/attempt-history/**", (route) => json(route, { attempts: [] }));
    await page.route("**/exams/77/questions/", (route) => json(route, []));
    await page.route("**/core/program/", (route) => json(route, { display_name: "합성 학원", ui_config: {} }));

    // Two separate inbox entries can produce exactly the same exam/score URL.
    const link = `${BASE}/e2e-exam-results-export-harness.html?exam_id=77&examTab=results&enrollmentId=901&scoreLectureId=101`;
    await gotoAndSettle(page, link);
    const drawer = page.getByRole("dialog", { name: "A학생 답안 상세" });
    const all = page.getByRole("button", { name: /전체 성적 2명/ });
    const scopeB = page.getByRole("button", { name: /B학교 강의 1명/ });
    const rows = page.getByRole("region", { name: "시험 학생별 결과" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "닫기" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL((url) =>
      !url.searchParams.has("enrollmentId") && url.searchParams.get("scoreLectureId") === "101"
      && url.searchParams.get("exam_id") === "77" && url.searchParams.get("examTab") === "results",
    );
    await scopeB.click();
    await expect(rows.getByText("B학생", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(rows.getByText("A학생", { exact: true })).toHaveCount(0);
    await expect(drawer).toHaveCount(0);
    await all.click();
    await scopeB.click();
    await all.click();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(rows.getByText("A학생", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(drawer).toHaveCount(0);

    await gotoAndSettle(page, link);
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "닫기" }).click();
    await expect(drawer).toHaveCount(0);
    const nextStudentLink = new URL(link);
    nextStudentLink.searchParams.set("enrollmentId", "902");
    nextStudentLink.searchParams.set("scoreLectureId", "202");
    await gotoAndSettle(page, nextStudentLink.href);
    await expect(page.getByRole("dialog", { name: "B학생 답안 상세" })).toBeVisible();
    await expect(drawer).toHaveCount(0);
  });
}
