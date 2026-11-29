import { expect, test, type Page } from "../fixtures/strictTest";
import { openStudentLearningFromHome } from "../helpers/studentLearningSummary";
import type { MyExamGradeSummary, MyGradesSummary, MyHomeworkGradeSummary } from "../../src/app_student/domains/grades/api/grades.api";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";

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
  return `e30.${payload}.ymath`;
}

type Viewer = "student" | "parent";

const unscoredExam: MyExamGradeSummary = {
  exam_id: 901, enrollment_id: 201, title: "미응시 통계 시험", total_score: null,
  max_score: 100, is_pass: null, achievement: "NOT_SUBMITTED", meta_status: "NOT_SUBMITTED",
  session_title: "1차시", lecture_title: "수학", submitted_at: null,
};
const unscoredHomework: MyHomeworkGradeSummary = {
  homework_id: 902, enrollment_id: 201, title: "통계 과제", score: null,
  max_score: 100, passed: null, session_title: "1차시", lecture_title: "수학",
};

const trendA = [
  {
    round_index: 1,
    exam_id: 301,
    enrollment_id: 201,
    title: "Ymath 주간 테스트 1회",
    score: 40,
    max_score: 50,
    score_pct: 80,
    recorded_at: "2026-07-01T18:00:00+09:00",
    session_id: 701,
    session_title: "1차시",
    session_order: 1,
    session_regular_order: 1,
    session_date: "2026-07-01",
    lecture_id: 501,
    lecture_title: "Ymath 중등 심화",
    lecture_color: "#2563eb",
    lecture_chip_label: "Y",
    rank: 3,
    percentile: 30,
    cohort_size: 10,
    cohort_avg: 75,
    retake_count: 1,
    archived: false,
  },
  {
    round_index: 2,
    exam_id: 302,
    enrollment_id: 201,
    title: "Ymath 주간 테스트 2회",
    score: 90,
    max_score: 100,
    score_pct: 90,
    recorded_at: "2026-07-08T18:00:00+09:00",
    session_id: 702,
    session_title: "2차시",
    session_order: 2,
    session_regular_order: 2,
    session_date: "2026-07-08",
    lecture_id: 501,
    lecture_title: "Ymath 중등 심화",
    lecture_color: "#2563eb",
    lecture_chip_label: "Y",
    rank: 2,
    percentile: 20,
    cohort_size: 10,
    cohort_avg: 78,
    retake_count: 1,
    archived: false,
  },
  {
    round_index: 3,
    exam_id: 303,
    enrollment_id: 202,
    title: "Ymath 경시 테스트 3회",
    score: 48,
    max_score: 50,
    score_pct: 96,
    recorded_at: "2026-07-15T18:00:00+09:00",
    session_id: 703,
    session_title: "3차시",
    session_order: 3,
    session_regular_order: 3,
    session_date: "2026-07-15",
    lecture_id: 502,
    lecture_title: "Ymath 경시 대비",
    lecture_color: "#7c3aed",
    lecture_chip_label: "경",
    rank: 1,
    percentile: 10,
    cohort_size: 10,
    cohort_avg: 82,
    retake_count: 2,
    archived: false,
  },
];

const trendB = [{
  ...trendA[0],
  exam_id: 401,
  enrollment_id: 211,
  title: "동생 진단 테스트",
  score: 35,
  max_score: 50,
  score_pct: 70,
}];

type TrendPoint = (typeof trendA)[number];

type LectureOption = {
  id: number;
  title: string;
  color: string | null;
  chip_label: string | null;
};

function lectureOptionsFor(points: TrendPoint[]): LectureOption[] {
  const options = new Map<number, LectureOption>();
  for (const point of points) {
    if (point.lecture_id == null || !point.lecture_title || options.has(point.lecture_id)) continue;
    options.set(point.lecture_id, {
      id: point.lecture_id,
      title: point.lecture_title,
      color: point.lecture_color,
      chip_label: point.lecture_chip_label,
    });
  }
  return Array.from(options.values());
}

function gradesFor(points: TrendPoint[]) {
  const latest = points.at(-1)?.score_pct ?? null;
  const previous = points.length > 1 ? points.at(-2)?.score_pct ?? null : null;
  const average = points.length
    ? Math.round((points.reduce((sum, point) => sum + point.score_pct, 0) / points.length) * 10) / 10
    : null;
  return {
    exams: [
      ...points.map((point, index) => ({
        exam_id: point.exam_id,
        enrollment_id: point.enrollment_id,
        title: point.title,
        total_score: point.score,
        max_score: point.max_score,
        is_pass: index === 1 ? false : true,
        achievement: index === 1 ? "REMEDIATED" : "PASS",
        remediated: index === 1,
        final_pass: true,
        meta_status: null,
        retake_count: point.retake_count,
        session_id: point.session_id,
        session_title: point.session_title,
        lecture_title: point.lecture_title,
        rank: point.rank,
        percentile: point.percentile,
        cohort_size: point.cohort_size,
        cohort_avg: point.cohort_avg,
        submitted_at: point.recorded_at,
        total_questions: 20,
        correct_count: index === 0 ? 18 : 17,
        wrong_count: index === 0 ? 2 : 3,
        wrong_question_numbers: index === 0 ? [7, 9] : [5, 11, 13],
        correction_status: index === 0 ? "COMPLETED" : "PENDING",
      })),
      {
        exam_id: 999,
        enrollment_id: points[0]?.enrollment_id ?? 201,
        title: "미응시 테스트",
        total_score: null,
        max_score: 100,
        is_pass: null,
        achievement: "NOT_SUBMITTED",
        meta_status: "NOT_SUBMITTED",
        retake_count: 0,
        session_title: "다음 차시",
        lecture_title: "Ymath 중등 심화",
        submitted_at: null,
      },
    ],
    homeworks: [
      {
        homework_id: 703,
        enrollment_id: points[0]?.enrollment_id ?? 201,
        title: "최근 차시 완료 과제",
        score: 45,
        max_score: 45,
        passed: true,
        achievement: "PASS",
        grading_mode: "SCORE",
        display_order: 0,
        session_id: 710,
        session_title: "10차시",
        session_order: 10,
        session_regular_order: 10,
        session_type: "REGULAR",
        lecture_id: 501,
        lecture_title: "Ymath 중등 심화",
        recorded_at: "2026-08-10T09:00:00Z",
      },
      {
        homework_id: 702,
        enrollment_id: points[0]?.enrollment_id ?? 201,
        title: "보강 검사 대기 과제",
        score: null,
        max_score: 20,
        passed: null,
        achievement: null,
        grading_mode: "SCORE",
        display_order: 0,
        session_id: 708,
        session_title: "오답 보강",
        session_order: 8,
        session_regular_order: null,
        session_type: "SUPPLEMENT",
        lecture_id: 501,
        lecture_title: "Ymath 중등 심화",
        recorded_at: null,
      },
      {
        homework_id: 701,
        enrollment_id: points[0]?.enrollment_id ?? 201,
        title: "1차시 미제출 과제",
        score: null,
        max_score: 30,
        passed: false,
        achievement: "NOT_SUBMITTED",
        meta_status: "NOT_SUBMITTED",
        grading_mode: "SCORE",
        display_order: 0,
        session_id: 701,
        session_title: "1차시",
        session_order: 1,
        session_regular_order: 1,
        session_type: "REGULAR",
        lecture_id: 501,
        lecture_title: "Ymath 중등 심화",
        recorded_at: null,
      },
    ],
    exam_trend: points,
    exam_summary: {
      scored_count: points.length,
      average_score_pct: average,
      latest_score_pct: latest,
      change_pct_points: latest != null && previous != null ? latest - previous : null,
      best_score_pct: points.length ? Math.max(...points.map((point) => point.score_pct)) : null,
    },
    labels: { pass: "", fail: "" },
  };
}

function analyticsFor(points: TrendPoint[]) {
  return {
    student: { id: points[0]?.enrollment_id === 211 ? 12 : 11, name: "학생" },
    date_range: { days: 365, from: "2025-07-17", to: "2026-07-17" },
    summary: {
      exam_count: points.length,
      scored_exam_count: points.length,
      avg_score_pct: points.length ? points.reduce((sum, point) => sum + point.score_pct, 0) / points.length : null,
      median_score_pct: points.at(Math.floor(points.length / 2))?.score_pct ?? null,
      pass_rate_pct: 100,
      not_submitted_count: 1,
      risk_level: "stable",
    },
    trends: points.map((point) => ({
      exam_id: point.exam_id,
      title: point.title,
      lecture_title: point.lecture_title,
      submitted_at: point.recorded_at,
      score_pct: point.score_pct,
      cohort_avg_pct: point.score_pct - 8,
      rank: 2,
      percentile: 20,
      cohort_size: 10,
    })),
    lecture_breakdown: [{ lecture_title: "Ymath 중등 심화", exam_count: points.length, avg_score_pct: 88 }],
    weak_questions: [{ question_number: 7, wrong_count: 2 }],
    homework: { assigned_count: 0, graded_count: 0, avg_score_pct: null, pass_rate_pct: null },
    highlights: {
      latest_exam: null,
      best_exam: null,
      weakest_exam: { exam_id: 301, title: "Ymath 주간 테스트 1회", score_pct: 80 },
    },
    insights: ["7번 문항을 먼저 복습해 보세요."],
  };
}

async function installApi(
  page: Page,
  viewer: Viewer,
  options: {
    studentPoints?: TrendPoint[];
    beforeAnalytics?: () => boolean | Promise<boolean>;
    beforeSummary?: () => Promise<void>;
    reportLayout?: unknown;
    analyticsRequests?: string[];
    lectureOptions?: LectureOption[];
    omitLectureOptions?: boolean;
    gradeSummary?: Partial<MyGradesSummary>;
    wrongCompletionOnly?: boolean;
    examResultOverrides?: Record<string, unknown>;
  } = {},
): Promise<string[]> {
  const selectedHeaders: string[] = [];
  await page.addInitScript(({ token }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "ymath-refresh");
    localStorage.setItem("tenant_code", "ymath");
    sessionStorage.setItem("tenantCode", "ymath");
  }, { token: fakeJwt() });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith("/core/program/")) {
      await route.fulfill({ json: {
        tenantCode: "ymath",
        display_name: "Ymath",
        is_active: true,
        ui_config: {},
        feature_flags: options.wrongCompletionOnly === false ? {} : { assessment_status_display: "wrong_completion" },
      } });
      return;
    }
    if (path.endsWith("/core/me/")) {
      await route.fulfill({ json: viewer === "parent" ? {
        id: 2,
        username: "ymath-parent",
        name: "김학부모",
        is_staff: false,
        is_superuser: false,
        tenantRole: "parent",
        linkedStudents: [{ id: 11, name: "김첫째" }, { id: 12, name: "김둘째" }],
      } : {
        id: 1,
        username: "ymath-student",
        name: "김첫째",
        is_staff: false,
        is_superuser: false,
        tenantRole: "student",
        linkedStudents: [],
      } });
      return;
    }
    if (path.endsWith("/student/results/me/exams/302/items/")) {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path.endsWith("/student/results/me/exams/302/")) {
      await route.fulfill({ json: {
        exam_id: 302,
        attempt_id: 402,
        total_score: 90,
        max_score: 100,
        is_pass: false,
        final_pass: true,
        remediated: true,
        clinic_required: false,
        is_provisional: false,
        meta_status: null,
        submitted_at: "2026-07-08T18:00:00+09:00",
        can_retake: false,
        answer_visibility: "hidden",
        answers_visible: false,
        correction_status: "PENDING",
        clinic_retake: { attempt_index: 2, score: 80, pass_score: 60 },
        analysis: {
          total_questions: 20,
          correct_count: 17,
          wrong_count: 3,
          accuracy_rate: 85,
          wrong_question_numbers: [5, 11, 13],
        },
        ...options.examResultOverrides,
      } });
      return;
    }
    const rawSelectedId = request.headers()["x-student-id"];
    const selectedId = rawSelectedId ?? "11";
    const selectedPoints = selectedId === "12" ? trendB : (options.studentPoints ?? trendA);
    if (path.endsWith("/results/parent/assessment-comments/")) {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path.endsWith("/student/grades/analytics/")) {
      selectedHeaders.push(rawSelectedId ?? "missing");
      options.analyticsRequests?.push(path);
      if (await options.beforeAnalytics?.()) {
        await route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
        return;
      }
      await route.fulfill({ json: analyticsFor(selectedPoints) });
      return;
    }
    if (path.endsWith("/student/grades/")) {
      selectedHeaders.push(rawSelectedId ?? "missing");
      await options.beforeSummary?.();
      await route.fulfill({
        json: {
          ...gradesFor(selectedPoints),
          ...(!options.omitLectureOptions ? {
            lecture_options: options.lectureOptions ?? lectureOptionsFor(selectedPoints),
          } : {}),
          ...(selectedId === "11" ? options.gradeSummary : {}),
          ...(options.reportLayout ? { report_layout: options.reportLayout } : {}),
        },
      });
      return;
    }
    if (path.endsWith("/student/me/")) {
      await route.fulfill({ json: { id: Number(selectedId), name: selectedId === "12" ? "김둘째" : "김첫째", is_student: true } });
      return;
    }
    await route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } });
  });
  return selectedHeaders;
}

test.describe("학생·학부모 회차별 누적 성적", () => {
  test.skip(!isLocalBase(BASE), "Local route-mock visual contract spec.");
  test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

  for (const viewer of ["student", "parent"] as const) {
    test(`${viewer}: 열람 기록 응답 전에 시험 결과가 표시된다`, async ({ page }) => {
      const isParent = viewer === "parent";
      await page.setViewportSize({ width: isParent ? 1366 : 390, height: 900 });
      await installApi(page, viewer);
      const activityPath = "/api/v1/students/me/activity/exam-result-open/";
      const activityRequests: Array<{ child?: string; body: unknown }> = [];
      const releaseActivity = Promise.withResolvers<void>();
      await page.route(`**${activityPath}`, async (route) => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fallback();
        expect(request.method()).toBe("POST");
        activityRequests.push({ child: request.headers()["x-student-id"], body: request.postDataJSON() });
        await releaseActivity.promise;
        await route.fulfill({ status: 202, json: { accepted: !isParent } });
      });
      try {
        await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        if (isParent) {
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
          await expect(page).toHaveURL(/\/student\/dashboard/);
          await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        }
        await page.getByRole("link", { name: /Ymath 주간 테스트 2회/ }).click();
        await expect.poll(() => activityRequests).toEqual([{ child: isParent ? "11" : undefined, body: { exam_id: 302 } }]);
        await expect(page.getByText("정답 17 / 20문항", { exact: true })).toBeVisible();
        const activityResponse = page.waitForResponse((response) =>
          new URL(response.url()).pathname === activityPath && response.request().method() === "POST"
        );
        releaseActivity.resolve();
        expect((await activityResponse).status()).toBe(202);
      } finally {
        releaseActivity.resolve();
      }
    });
  }

  test("공개 풀이 기록과 과제 점수·온라인 제출 상태를 구분한다", async ({ page }) => {
    const inspection: MyHomeworkGradeSummary = {
      ...unscoredHomework, lecture_id: 501, title: "현장 풀이 기록", grading_mode: "SCORE",
      achievement: "NOT_SUBMITTED", passed: false, submission_state: "needs_submission",
      practice_inspection: { solved: 3, total: 5, feedback: "두 문제를 더 확인해요." },
    };
    const rows: MyHomeworkGradeSummary[] = [
      inspection,
      { ...inspection, homework_id: 903, title: "통과형 제출물", grading_mode: "COMPLETION",
        submission_state: "awaiting_review", achievement: null, passed: null },
      { ...inspection, homework_id: 904, title: "영상 보강 풀이", inspection_status: "VIDEO_MAKEUP" },
      { ...inspection, homework_id: 905, title: "채점된 풀이", score: 0, achievement: "FAIL" },
    ];
    await installApi(page, "student", { studentPoints: [], gradeSummary: { exams: [], homeworks: rows } });
    await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /과제 검사 결과 4건 보기/ }).click();
    const card = (title: string) => page.locator(".stu-panel[data-session-type]").filter({
      has: page.getByText(title, { exact: true }),
    });
    const practice = card("현장 풀이 기록");
    await expect(practice.getByRole("region", { name: "과제 검사 결과" })).toContainText("3/5문제 풀이");
    await expect(practice).toContainText("점수 미입력");
    await expect(practice).toContainText("온라인 제출 필요");
    await expect(practice).not.toContainText("미제출");
    await expect(practice.getByRole("progressbar")).toHaveCount(0);
    await expect(card("통과형 제출물")).toContainText("통과 판정 미입력");
    await expect(card("통과형 제출물")).toContainText("온라인 제출물 확인 대기");
    await expect(card("영상 보강 풀이")).toContainText("영상 보강 검사 대기");
    await expect(card("영상 보강 풀이")).not.toContainText("온라인 제출 필요");
    await expect(card("채점된 풀이")).toContainText("0/100");
    await expect(card("채점된 풀이").getByRole("progressbar")).toHaveAttribute("value", "0");
  });

  for (const viewer of ["student", "parent"] as const) {
    for (const width of [1366, 390]) {
      for (const entry of ["tab", "link"] as const) {
        test(`@grade-stats-intent ${viewer} ${width}px ${entry} 분석 파일만 요약 응답과 병렬로 읽는다`, async ({ page }, testInfo) => {
          await page.setViewportSize({ width, height: 900 });
          let releaseSummary!: () => void;
          const held = new Promise<void>(resolve => { releaseSummary = resolve; });
          const analyticsRequests: string[] = [];
          const summaryHeaders: string[] = [];
          const staticRequests: string[] = [];
          page.on("request", request => {
            const path = new URL(request.url()).pathname;
            if (path.endsWith("/GradesStatsTab.tsx") || /\/GradesStatsTab-[^/]+\.js$/.test(path)) {
              staticRequests.push(path);
            }
            if (path.endsWith("/student/grades/")) {
              summaryHeaders.push(request.headers()["x-student-id"] ?? "missing");
            }
          });
          const selectedHeaders = await installApi(page, viewer, {
            analyticsRequests, beforeSummary: () => held,
          });
          try {
            await page.goto(`${BASE}/student/grades${entry === "link" ? "?tab=stats" : ""}`, { waitUntil: "domcontentloaded" });
            if (viewer === "parent") {
              await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
              expect(summaryHeaders).toEqual([]);
              expect(staticRequests).toEqual([]);
              // Restore the normal tenant+parent-scoped saved choice without
              // detouring through Dashboard (which also reads grades).
              await page.evaluate(() => localStorage.setItem("parent_selected_student_id_ymath_2", "11"));
              await page.reload({ waitUntil: "domcontentloaded" });
            }
            await expect.poll(() => summaryHeaders.length).toBe(1);
            if (entry === "tab") {
              // Ordinary summary entry must not fetch the optional module.
              expect(staticRequests).toEqual([]);
              await page.getByRole("tab", { name: "추이 분석", exact: true }).click();
            }
            // This must happen while the real summary request is still held.
            await expect.poll(() => staticRequests.length).toBe(1);
            expect(analyticsRequests).toEqual([]);
            expect(summaryHeaders).toEqual([viewer === "parent" ? "11" : "missing"]);
          } finally {
            releaseSummary();
          }
          await expect(page.getByTestId("student-score-trend")).toBeVisible();
          await expect.poll(() => analyticsRequests.length).toBe(1);
          expect(summaryHeaders).toHaveLength(1);
          expect(selectedHeaders).toEqual(viewer === "parent" ? ["11", "11"] : ["missing", "missing"]);
          await testInfo.attach("stats-intent-order", { contentType: "application/json", body: JSON.stringify({
            viewer, width, entry, staticBeforeSummary: true, summaryRequests: summaryHeaders.length,
            analyticsRequests: analyticsRequests.length, selectedHeaders,
          }) });
        });
      }
    }
  }

  for (const viewer of ["student", "parent"] as const) {
    for (const width of [1366, 390]) {
      test(`@grade-provisional ${viewer} ${width}px 미확정 시험은 미응시가 아니며 완료 후 점수·평균을 복구한다`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const pending: MyExamGradeSummary = { ...unscoredExam, title: "확인 중 온라인 평가", lecture_id: 501,
          achievement: null, meta_status: null, is_provisional: true, grading_status: null };
        const summary: Partial<MyGradesSummary> = { exams: [pending, { ...pending, exam_id: 903,
          title: "서술형 대기 평가", grading_status: "subjective_pending" }], homeworks: [] };
        await installApi(page, viewer, { studentPoints: [], gradeSummary: summary, wrongCompletionOnly: false });
        await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        if (viewer === "parent") {
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
          await expect(page).toHaveURL(/\/student\/dashboard/);
          await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        }
        const card = page.getByRole("link", { name: /확인 중 온라인 평가/ });
        await expect(card).toContainText("채점 확인 중");
        await expect(card).not.toContainText(/미응시|불합격|합격|전 문항 정답/);
        await expect(card.getByTestId("grade-wrong-summary")).toHaveCount(0);
        await expect(page.getByRole("link", { name: /서술형 대기 평가/ })).toContainText("서술형 채점 중");
        await expect(page.getByText(/평균 득점률/)).toHaveCount(0);
        await card.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`provisional-${viewer}-${width}.png`), animations: "disabled" });
        summary.exams![0] = { ...pending, total_score: 60, is_pass: true, achievement: "PASS", is_provisional: false };
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(card).toContainText("60/100점");
        await expect(card).not.toContainText("채점 확인 중");
        await expect(page.getByText(/평균 득점률 60%/)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }

  for (const viewer of ["student", "parent"] as const) {
    for (const width of [390, 1366]) {
      test(`${viewer}: OX 과제는 점수 평균에서 제외하고 완료율에는 반영한다 ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const scored: MyHomeworkGradeSummary = {
          ...unscoredHomework, lecture_id: 501, grading_mode: "SCORE",
          title: "점수형 과제", score: 92, passed: true, achievement: "PASS",
        };
        const completion: MyHomeworkGradeSummary[] = [
          { ...scored, homework_id: 903, title: "통과형 확인", grading_mode: "COMPLETION", score: 1, max_score: 1 },
          { ...scored, homework_id: 904, title: "통과형 보완", grading_mode: "COMPLETION", score: 0, max_score: 1, passed: false, achievement: "FAIL" },
        ];
        const summary: Partial<MyGradesSummary> = { exams: [], homeworks: [scored, ...completion] };
        await installApi(page, viewer, { studentPoints: [], wrongCompletionOnly: false, gradeSummary: summary });
        await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        if (viewer === "parent") {
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
          await expect(page).toHaveURL(/\/student\/dashboard/);
          await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        }
        await page.getByRole("button", { name: "과제 현황 3" }).click();
        await page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: "전체 3" }).click();
        await expect(page.getByText("3건 · 평균 득점률 92%", { exact: true })).toBeVisible();
        await page.getByRole("tab", { name: "추이 분석", exact: true }).click();
        const homework = page.getByRole("region", { name: "과제 현황", exact: true });
        await expect(homework.getByText("92%", { exact: true })).toBeVisible();
        await expect(homework.getByText("3/3건", { exact: true })).toBeVisible();
        await expect(homework.getByText("67%", { exact: true })).toBeVisible();
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(homework.getByText("92%", { exact: true })).toBeVisible();

        // An actual zero is still a scored grade; internal O/X values are not.
        summary.homeworks = [{ ...scored, score: 0, passed: false, achievement: "FAIL" }, ...completion];
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(homework.getByText("0%", { exact: true })).toBeVisible();
        await expect(homework.getByText("33%", { exact: true })).toBeVisible();

        summary.homeworks = completion;
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(homework.getByText("해당 없음", { exact: true })).toBeVisible();
        await expect(homework.getByText("통과형 과제는 점수 평균에 포함하지 않습니다.", { exact: true })).toBeVisible();
        await expect(homework.getByText("2/2건", { exact: true })).toBeVisible();
        await expect(homework.getByText("50%", { exact: true })).toBeVisible();
        await expect(homework.getByText("미채점", { exact: true })).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await homework.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`completion-only-${viewer}-${width}.png`) });
        await page.getByRole("tab", { name: "요약", exact: true }).click();
        await page.getByRole("button", { name: "과제 현황 2" }).click();
        const homeworkSummaryUrl = (url: URL) => url.searchParams.get("view") === "homework" && !url.searchParams.has("tab");
        await expect(page).toHaveURL(homeworkSummaryUrl);
        await expect(page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: "확인 필요 1", exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByText("확인할 과제가 없습니다.", { exact: true })).toHaveCount(0);
        await page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: "전체 2" }).click();
        await expect(page.getByText("2건", { exact: true })).toBeVisible();
        await expect(page.getByText(/평균 득점률/)).toHaveCount(0);
        summary.homeworks = completion.map((item) => ({ ...item, score: 1, passed: true, achievement: "PASS" }));
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(homeworkSummaryUrl);
        await expect(page.getByText("확인할 과제가 없습니다.", { exact: true })).toBeVisible();
        await expect(page.getByText(/모든 과제를 완료했습니다/)).toBeVisible();
        const brandHome = page.getByTestId("stu-topbar-brand-home");
        await expect(page.locator('.stu-topbar a[href="/student/dashboard"]')).toHaveCount(1);
        await expect(brandHome).toHaveAccessibleName(/.+ 홈$/);
        await expect(brandHome).toHaveAttribute("href", "/student/dashboard");
        const target = await brandHome.boundingBox();
        expect(target?.height).toBeGreaterThanOrEqual(44);
        if (width === 390) {
          await brandHome.click();
        } else {
          await brandHome.focus();
          await brandHome.press("Enter");
        }
        await expect(page).toHaveURL(/\/student\/dashboard/);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(brandHome).toBeVisible();
        if (viewer === "parent") {
          const selectedChild = page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" });
          await expect(selectedChild).toHaveAttribute("aria-selected", "true");
        }
        if (width === 390) {
          if (viewer === "student") await page.getByText("자주 쓰는 일", { exact: true }).click();
          const actionLabel = page.getByText(viewer === "parent" ? "내 질문·답변" : "과제 사진 제출", { exact: true });
          await expect(actionLabel).toBeVisible();
          expect(await actionLabel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        }
        await testInfo.attach(`branded-home-${viewer}-${width}.png`, {
          body: await page.screenshot({ animations: "disabled" }),
          contentType: "image/png",
        });
        await page.goBack();
        await expect(page).toHaveURL(homeworkSummaryUrl);
        await expect(page.getByRole("tab", { name: "요약", exact: true })).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("button", { name: "과제 현황 2", exact: true })).toHaveAttribute("aria-pressed", "true");

        await brandHome.click();
        if (viewer === "student") await openStudentLearningFromHome(page);
        const learning = page.getByRole("region", { name: "학습 현황", exact: true });
        const passedHomework = learning.getByRole("link", { name: /과제 통과/ });
        await expect(passedHomework).toHaveAttribute("href", "/student/grades?view=homework");
        await expect(passedHomework).toContainText(/100\s*%/);
        await passedHomework.click();
        await expect(page).toHaveURL(homeworkSummaryUrl);
        await expect(page.getByText(/모든 과제를 완료했습니다/)).toBeVisible();
      });
    }
  }

  for (const viewer of ["student", "parent"] as const) {
    test(`${viewer}: 오답 완료 모드의 과제 완료율은 홈과 성적에서 전체 과제를 기준으로 한다`, async ({ page }) => {
      await page.setViewportSize({ width: viewer === "parent" ? 1366 : 390, height: 900 });
      await installApi(page, viewer, {
        studentPoints: [], wrongCompletionOnly: true, gradeSummary: { exams: [], homeworks: [
          { ...unscoredHomework, score: 90, passed: true, achievement: "PASS" },
          { ...unscoredHomework, homework_id: 904, achievement: "NOT_SUBMITTED" },
        ] },
      });
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
      if (viewer === "parent") {
        await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
      }
      if (viewer === "student") await openStudentLearningFromHome(page);
      const homeworkTile = page.getByRole("link", { name: /과제 완료/ });
      await expect(homeworkTile).toContainText(/50\s*%/);
      await expect(homeworkTile).toContainText("전체 과제");
      await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
      const homework = page.getByRole("region", { name: "과제 현황" });
      await expect(homework.getByText("완료율", { exact: true })).toBeVisible();
      await expect(homework.getByText("50%", { exact: true })).toBeVisible();
      await expect(homework.getByText("1/2건", { exact: true })).toBeVisible();
    });

    test(`${viewer}: 원시험 미응시 이력과 보강 합격을 각각 표시한다`, async ({ page }) => {
      await page.setViewportSize({ width: viewer === "parent" ? 1366 : 390, height: 900 });
      const remediated = {
        ...unscoredExam, exam_id: 302, title: "미응시 정정 후 보강 시험",
        meta_status: "NOT_SUBMITTED", achievement: "REMEDIATED",
      } as const;
      const childHeaders = await installApi(page, viewer, {
        studentPoints: [], wrongCompletionOnly: false, gradeSummary: { exams: [remediated], homeworks: [] },
        examResultOverrides: { total_score: null, meta_status: "NOT_SUBMITTED", achievement: "REMEDIATED", submitted_at: null },
      });
      const resultUrl = `${BASE}/student/exams/302/result`;
      await page.goto(resultUrl, { waitUntil: "domcontentloaded" });
      if (viewer === "parent") {
        await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
        await expect(page).toHaveURL(/\/student\/dashboard/);
        await page.goto(resultUrl, { waitUntil: "domcontentloaded" });
      }
      for (const reload of [false, true]) {
        if (reload) await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByText("원시험 미응시", { exact: true })).toBeVisible();
        await expect(page.getByText("보강 합격", { exact: true })).toBeVisible();
        await expect(page.getByText("이 시험은 응시하지 않았습니다.", { exact: true })).toHaveCount(0);
        await expect(page.getByText("문항별 결과", { exact: true })).toHaveCount(0);
      }
      await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
      const summary = page.getByRole("region", { name: "시험 성적 요약" });
      await expect(summary.getByText("100%", { exact: true })).toBeVisible();
      await expect(summary.getByText("미채점", { exact: true })).toBeVisible();
      if (viewer === "parent") expect(childHeaders).toContain("11");
    });

    test(`${viewer}: 미응시는 중립 상태이고 점수 없는 교사 확인·보강은 처리 완료에 반영한다`, async ({ page }) => {
      await page.setViewportSize({ width: viewer === "parent" ? 1366 : 390, height: 900 });
      const headers = await installApi(page, viewer, {
        studentPoints: [],
        wrongCompletionOnly: false,
        gradeSummary: {
          exams: [unscoredExam],
          homeworks: [
            { ...unscoredHomework, teacher_resolved: true },
            { ...unscoredHomework, homework_id: 904, achievement: "REMEDIATED", teacher_resolved: false },
          ],
        },
      });
      await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
      if (viewer === "parent") {
        await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
        await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
        await expect(page).toHaveURL(/\/student\/dashboard/);
        await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
      }

      const summary = page.getByRole("region", { name: "시험 성적 요약" });
      const homework = page.getByRole("region", { name: "과제 현황" });
      for (const reload of [false, true]) {
        if (reload) await page.reload({ waitUntil: "domcontentloaded" });
        await expect(summary.getByText("미채점", { exact: true })).toBeVisible();
        await expect(summary.getByText("미판정", { exact: true })).toBeVisible();
        await expect(summary.getByText("미판정", { exact: true })).not.toHaveClass(/valueDanger/);
        await expect(summary.getByText("0%", { exact: true })).toHaveCount(0);
        await expect(summary.locator("circle[stroke]")).toHaveAttribute("stroke", "var(--stu-text-muted)");
        await expect(homework.getByText("미채점", { exact: true })).toBeVisible();
        await expect(homework.getByText("100%", { exact: true })).toBeVisible();
        await expect(homework.getByText("2/2건", { exact: true })).toBeVisible();
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      if (viewer === "parent") {
        expect(headers).toContain("11");
        expect(headers).not.toContain("missing");
      }
    });
  }

  for (const viewer of ["student", "parent"] as const) {
    for (const width of [390, 1366]) {
      test(`@exam-analysis-isolation ${viewer} ${width}px: 시험지 지연·실패와 독립적으로 분석하고 목록을 재시도한다`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const headers = await installApi(page, viewer, {
          wrongCompletionOnly: false,
          gradeSummary: {
            exams: [{
              ...unscoredExam, total_score: 0, is_pass: false, achievement: "FAIL",
              meta_status: null, submitted_at: "2026-07-08T18:00:00+09:00",
            }],
            homeworks: [],
          },
        });
        if (viewer === "parent") {
          await page.addInitScript(() => localStorage.setItem("parent_selected_student_id_ymath_2", "11"));
        }
        let releaseList!: () => void;
        const heldList = new Promise<void>((resolve) => { releaseList = resolve; });
        const listHeaders: string[] = [];
        let successfulRetries = 0;
        await page.route(/\/api\/v1\/student\/exams\/(?:\?.*)?$/, async (route) => {
          listHeaders.push(route.request().headers()["x-student-id"] ?? "missing");
          await heldList;
          const retryClicked = await page.evaluate(() =>
            document.documentElement.dataset.examListRetryClicked === "true");
          if (!retryClicked) {
            await route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
            return;
          }
          successfulRetries += 1;
          await route.fulfill({ json: { items: [{
            id: 903, title: "복구된 시험지", open_at: null, close_at: null,
            allow_retake: false, max_attempts: 1, pass_score: 60, max_score: 100,
          }] } });
        });
        try {
          await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded" });
          await expect.poll(() => listHeaders.length).toBe(1);
          await page.getByRole("tab", { name: "결과 분석", exact: true }).click();
          const summary = page.getByRole("region", { name: "시험 분석 요약" });
          // The grade request and real zero result must finish before the held list.
          await expect(summary).toBeVisible();
          await expect(summary.getByText("0%", { exact: true }).first()).toBeVisible();
          await expect(summary.getByText("미채점", { exact: true })).toHaveCount(0);
          // The normal notification badge may share or precede this rows read.
          expect(headers.length).toBeGreaterThan(0);
          expect(new Set(headers)).toEqual(new Set([viewer === "parent" ? "11" : "missing"]));
          releaseList();
          await page.getByRole("tab", { name: "시험지", exact: true }).click();
          await expect(page.getByText("시험을 불러오지 못했습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
          await page.getByRole("tab", { name: "결과 분석", exact: true }).click();
          await expect(summary).toBeVisible();
          await expect(page.getByText("시험을 불러오지 못했습니다", { exact: true })).toHaveCount(0);
          await page.getByRole("tab", { name: "시험지", exact: true }).click();
          const retry = page.getByRole("button", { name: "다시 시도", exact: true });
          // Only the actual user click permits a successful response; background
          // retries cannot recover the list and detach the button before this click.
          await retry.evaluate((button) => button.addEventListener("click", () => {
            document.documentElement.dataset.examListRetryClicked = "true";
          }, { once: true }));
          await retry.click();
          await expect(page.getByText("복구된 시험지", { exact: true })).toBeVisible();
          expect(successfulRetries).toBe(1);
          expect(new Set(listHeaders)).toEqual(new Set([viewer === "parent" ? "11" : "missing"]));
          expect(new Set(headers)).toEqual(new Set([viewer === "parent" ? "11" : "missing"]));
          await expect.poll(() => page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        } finally {
          releaseList();
        }
      });

      test(`${viewer} ${width}px: 시험 분석은 채점 중인 제출과 실제 0점을 구분한다`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const submittedExam: MyExamGradeSummary = {
          ...unscoredExam, title: "서술형 채점 대기", achievement: null, meta_status: null,
          grading_status: "subjective_pending", is_provisional: true, submitted_at: "2026-07-08T18:00:00+09:00",
        };
        const gradeSummary = { exams: [submittedExam], homeworks: [] };
        const headers = await installApi(page, viewer, { studentPoints: [], wrongCompletionOnly: false, gradeSummary });
        await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded" });
        if (viewer === "parent") {
          await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
          await expect(page).toHaveURL(/\/student\/dashboard/);
          await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded" });
        }

        await page.getByRole("tab", { name: "결과 분석", exact: true }).click();
        const summary = page.getByRole("region", { name: "시험 분석 요약" });
        const submitted = summary.getByText("응시완료", { exact: true }).locator("..");
        const passRate = summary.getByText("합격률", { exact: true }).locator("..");
        await expect(summary.getByText("미채점", { exact: true })).toBeVisible();
        await expect(passRate.getByText("미판정", { exact: true })).toBeVisible();
        await expect(submitted.getByText("1건", { exact: true })).toBeVisible();
        await expect(summary.getByText("0%", { exact: true })).toHaveCount(0);

        gradeSummary.exams = [{
          ...submittedExam, total_score: 0, is_pass: false, achievement: "FAIL",
          grading_status: null, is_provisional: false,
        }];
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(summary.getByText("0%", { exact: true })).toHaveCount(2);
        await expect(passRate.getByText("0%", { exact: true })).toHaveClass(/valueDanger/);
        await expect(submitted.getByText("1건", { exact: true })).toBeVisible();
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        if (viewer === "parent") expect([...new Set(headers)]).toEqual(["11"]);
      });
    }
  }

  test("시험 분석은 오답 완료 모드에서 교사의 오답 완료 판정을 사용한다", async ({ page }) => {
    await installApi(page, "student", {
      studentPoints: [],
      gradeSummary: {
        exams: [{
          ...unscoredExam, total_score: 30, achievement: "FAIL", meta_status: null,
          is_pass: false, correction_status: "COMPLETED",
        }],
      },
    });
    await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "결과 분석", exact: true }).click();
    const summary = page.getByRole("region", { name: "시험 분석 요약" });
    await expect(summary.getByText("오답 완료율", { exact: true }).locator("..").getByText("100%", { exact: true })).toBeVisible();
    await expect(summary.getByText("합격률", { exact: true })).toHaveCount(0);
  });

  test("실제 0점과 불합격은 시험과 과제에서 0% 실패 상태로 표시한다", async ({ page }) => {
    await installApi(page, "student", {
      studentPoints: [],
      wrongCompletionOnly: false,
      gradeSummary: {
        exams: [{ ...unscoredExam, total_score: 0, is_pass: false, achievement: "FAIL", meta_status: null }],
        homeworks: [{ ...unscoredHomework, score: 0, passed: false, achievement: "FAIL" }],
      },
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
    for (const name of ["시험 성적 요약", "과제 현황"]) {
      const summary = page.getByRole("region", { name });
      await expect(summary.getByText("0%", { exact: true })).toHaveCount(2);
      await expect(summary.getByText(/미채점|미판정/)).toHaveCount(0);
      await expect(summary.getByText("합격률", { exact: true }).locator("..").getByText("0%", { exact: true })).toHaveClass(/valueDanger/);
    }
    await expect(page.getByRole("region", { name: "시험 성적 요약" }).locator("circle[stroke]")).toHaveAttribute("stroke", "var(--stu-danger)");
  });

  test("약점 강좌는 미판정을 제외하고 실제 실패만 합격률 경고에 포함한다", async ({ page }) => {
    const mathExam: MyExamGradeSummary = { ...unscoredExam, total_score: 10, achievement: null, meta_status: null };
    const englishExam: MyExamGradeSummary = { ...mathExam, exam_id: 905, enrollment_id: 202, lecture_title: "영어", total_score: 90, is_pass: true };
    const summary: Partial<MyGradesSummary> = {
      exams: [
        mathExam,
        { ...mathExam, exam_id: 903, total_score: 20 },
        { ...mathExam, exam_id: 904, total_score: 60, is_pass: true },
        englishExam,
      ],
      homeworks: [
        { ...unscoredHomework, teacher_resolved: true },
        { ...unscoredHomework, homework_id: 903, score: 80, passed: true },
      ],
    };
    await installApi(page, "student", { studentPoints: [], wrongCompletionOnly: false, gradeSummary: summary });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
    const weakness = page.getByRole("region", { name: "약점 강좌" });
    await expect(weakness).toContainText("30%");
    await expect(weakness).not.toContainText("합격률");
    await expect(page.getByRole("region", { name: "과제 현황" }).getByText("80%", { exact: true })).toBeVisible();

    summary.exams = [{ ...mathExam, total_score: 0 }, englishExam];
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(weakness).toContainText("0%");
    await expect(weakness).not.toContainText("합격률");

    summary.exams = [{ ...mathExam, total_score: 0, is_pass: false, achievement: "FAIL" }, englishExam];
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(weakness).toContainText("합격률도 0%입니다.");
  });

  for (const width of [390, 1366]) {
    test(`동명 강좌의 시험·과제와 평균은 합쳐지지 않는다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, "student", {
        studentPoints: [], wrongCompletionOnly: false,
        gradeSummary: {
          exams: [
            { ...unscoredExam, lecture_id: 501, title: "첫 강좌 시험", total_score: 10, max_score: 50, achievement: "FAIL", meta_status: null, is_pass: false },
            { ...unscoredExam, exam_id: 903, enrollment_id: 202, lecture_id: 502, lecture_title: "<b>수학</b>", title: "둘째 강좌 시험", total_score: 100, achievement: "PASS", meta_status: null, is_pass: true },
          ],
          homeworks: [
            { ...unscoredHomework, lecture_id: 501, title: "첫 강좌 과제", score: 10, max_score: 50, passed: false },
            { ...unscoredHomework, homework_id: 903, enrollment_id: 202, lecture_id: 502, lecture_title: "<b>수학</b>", title: "둘째 강좌 과제", score: 100, passed: true },
          ],
        },
      });
      await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
      await expect(page.getByText("수학", { exact: true })).toHaveCount(2);
      await page.getByRole("button", { name: "과제 현황 2" }).click();
      await page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: "전체 2" }).click();
      await expect(page.getByText("1건 · 평균 득점률 20%", { exact: true })).toBeVisible();
      await expect(page.getByText("1건 · 평균 득점률 100%", { exact: true })).toBeVisible();
      await expect(page.getByText("첫 강좌 과제", { exact: true })).toBeVisible();
      await expect(page.getByText("둘째 강좌 과제", { exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("group", { name: "과제 상태 필터" }).getByRole("button", { name: "전체 2" }).click();
      await expect(page.getByText("첫 강좌 과제", { exact: true })).toBeVisible();
      await expect(page.getByText("수학", { exact: true })).toHaveCount(2);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await page.screenshot({ path: `test-results/assessment-groups/homework-${width}.png`, fullPage: true });
    });
  }

  test("학생은 강좌별 성장선과 등수 우선 지표를 확인한다", async ({ page }) => {
    const firstLectureTitle = "[26년 여름방학] 고1 Hyper 정규반 공통수학2 Routine";
    const secondLectureTitle = "[26년 여름방학] 고1 Hyper 특강 대수 Remake";
    const emptyLectureTitle = "[26년 여름방학] 고1 Hyper 주말 클리닉";
    const studentPoints = trendA.map((point) => ({
      ...point,
      lecture_title: point.lecture_id === 501 ? firstLectureTitle : secondLectureTitle,
    }));
    await installApi(page, "student", {
      studentPoints,
      lectureOptions: [
        { id: 501, title: firstLectureTitle, color: "#2563eb", chip_label: "Y" },
        { id: 502, title: secondLectureTitle, color: "#7c3aed", chip_label: "경" },
        { id: 503, title: emptyLectureTitle, color: "#16a34a", chip_label: "클" },
      ],
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chart = page.getByTestId("student-score-trend");
    await expect(chart).toBeVisible();
    const lectureSelect = chart.getByRole("combobox", { name: "강좌별 성적 추이" });
    await expect(lectureSelect).toHaveValue("501");
    await expect(lectureSelect.getByRole("option")).toHaveCount(3);
    await expect(lectureSelect.getByRole("option").first()).toHaveText(`[Y] ${firstLectureTitle}`);
    await expect(lectureSelect.getByRole("option").last()).toHaveText(`[클] ${emptyLectureTitle}`);
    await expect(lectureSelect.getByRole("option", { name: "전체", exact: true })).toHaveCount(0);

    const metricButtons = chart.getByRole("group", { name: "성적 추이 기준" }).getByRole("button");
    await expect(metricButtons).toHaveText(["등수", "상위 %", "득점률"]);
    await expect(chart.getByRole("button", { name: "등수", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(chart).toContainText("같은 시험 응시자 중 1차 응시 점수 기준 내 등수입니다.");
    await expect(chart).toContainText("최근2등 / 10명");
    await expect(chart).toContainText("누적2회");
    await expect(chart).not.toContainText("첫 회차 대비");
    await expect(chart.getByText("1회차", { exact: true })).toBeVisible();
    await expect(chart.getByText("2회차", { exact: true })).toBeVisible();
    await expect(chart.getByText("3회차", { exact: true })).toHaveCount(0);
    await expect(chart.locator(".recharts-line-dots circle")).toHaveCount(2);
    await page.screenshot({ path: "test-results/student-score-trend/student-390-initial.png", fullPage: true });
    await chart.getByRole("button", { name: "상위 %", exact: true }).click();
    await expect(chart).toContainText("최근20%");
    await expect(chart).toContainText("직전 대비10%p 상승");
    await chart.getByRole("button", { name: "득점률", exact: true }).click();
    await expect(chart).toContainText("최근90%");

    await lectureSelect.selectOption("502");
    await expect(chart).toContainText("최근96%");
    await expect(chart).toContainText("누적1회");
    await expect(chart.getByText("1회차", { exact: true })).toBeVisible();
    await expect(chart.getByText("2회차", { exact: true })).toHaveCount(0);
    await expect(chart.locator(".recharts-line-dots circle")).toHaveCount(1);
    await chart.locator(".recharts-line-dots circle").hover();
    await expect(chart).toContainText("48 / 50점 · 득점률 96%");
    await expect(chart).not.toContainText("미응시 테스트");
    await expect(page.getByRole("region", { name: "성적 비교" })).toBeVisible();

    await chart.getByRole("button", { name: "등수", exact: true }).click();
    await lectureSelect.selectOption("503");
    await expect(chart).toContainText("이 강좌에는 아직 연결할 점수가 없습니다.");
    await expect(chart.getByRole("button", { name: "등수", exact: true })).toBeDisabled();
    await expect(chart.getByRole("button", { name: "상위 %", exact: true })).toBeDisabled();
    await expect(chart.getByRole("button", { name: "득점률", exact: true })).toHaveAttribute("aria-pressed", "true");
    await lectureSelect.selectOption("501");
    await expect(chart.getByRole("button", { name: "등수", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(chart).toContainText("최근2등 / 10명");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-score-trend/student-390.png", fullPage: true });
  });

  test("석차가 없는 강좌도 세 지표 순서와 비교 데이터 안내를 유지한다", async ({ page }) => {
    const scoreOnlyPoints = trendA.slice(0, 2).map((point) => ({
      ...point,
      rank: null,
      percentile: null,
      cohort_size: null,
    }));
    await installApi(page, "student", {
      studentPoints: scoreOnlyPoints,
      lectureOptions: [
        { id: 501, title: "고1 Hyper 정규반", color: "#2563eb", chip_label: "Y" },
      ],
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chart = page.getByTestId("student-score-trend");
    const metricButtons = chart.getByRole("group", { name: "성적 추이 기준" }).getByRole("button");
    await expect(chart.getByRole("combobox", { name: "강좌별 성적 추이" })).toHaveCount(0);
    await expect(chart.getByTestId("student-score-trend-current-lecture")).toContainText("고1 Hyper 정규반");
    await expect(chart.getByTestId("student-score-trend-current-lecture")).toContainText("수강 중");
    await expect(metricButtons).toHaveText(["등수", "상위 %", "득점률"]);
    await expect(chart.getByRole("button", { name: "등수", exact: true })).toBeDisabled();
    await expect(chart.getByRole("button", { name: "상위 %", exact: true })).toBeDisabled();
    await expect(chart.getByRole("button", { name: "득점률", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(chart).toContainText("등수와 상위 %는 학원에서 공개한 항목만 표시합니다.");
    await expect(chart).toContainText("최근90%");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-score-trend/student-score-only-390.png", fullPage: true });
  });

  test("응시 인원을 숨겨도 등수 추이를 유지하고 비공개 비율을 하위권으로 계산하지 않는다", async ({ page }) => {
    await installApi(page, "student", {
      studentPoints: trendA.map((point) => ({ ...point, percentile: null, cohort_size: null })),
      lectureOptions: [{ id: 501, title: "고1 Hyper 정규반", color: "#2563eb", chip_label: "Y" }],
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
    const chart = page.getByTestId("student-score-trend");
    await expect(chart.getByRole("button", { name: "등수", exact: true })).toBeEnabled();
    await expect(chart.getByRole("button", { name: "상위 %", exact: true })).toBeDisabled();
    await chart.getByRole("button", { name: "등수", exact: true }).click();
    await expect(chart).toContainText("최근2등");
    await expect(chart).not.toContainText("/ 10명");
    await expect(page.getByRole("region", { name: "내 위치 분석", exact: true })).toHaveCount(0);
    await expect(page.getByText("평균 등수", { exact: true }).first()).toBeVisible();
  });

  test("시험 카드에서 교사가 확인한 오답 완료와 미완료 상태를 바로 확인한다", async ({ page }) => {
    await installApi(page, "student");
    await page.setViewportSize({ width: 1100, height: 820 });
    await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });

    const completedCard = page.getByRole("link").filter({ hasText: "Ymath 주간 테스트 1회" });
    const pendingCard = page.getByRole("link").filter({ hasText: "Ymath 주간 테스트 2회" });
    const waitingCard = page.getByRole("link").filter({ hasText: "미응시 테스트" });
    await expect(completedCard).toContainText("오답 완료");
    await expect(pendingCard).toContainText("오답 미완료");
    await expect(waitingCard).toContainText("채점 대기");
    await expect(completedCard).not.toContainText(/PASS|보강\s?합격|합격/);
    await expect(pendingCard).not.toContainText(/PASS|보강\s?합격|합격/);
    await expect(waitingCard).not.toContainText(/PASS|보강\s?합격|합격/);
    await expect(completedCard).toContainText("7번, 9번");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    await pendingCard.click();
    const correctionStatus = page.getByRole("region", { name: "테스트 오답 확인 상태" });
    await expect(correctionStatus).toContainText("오답 미완료");
    await expect(page.locator("main")).not.toContainText(/PASS|보강\s?합격/);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.setViewportSize({ width: 390, height: 844 });

    const correctionFilter = page.getByRole("group", { name: "테스트 오답 확인 필터" });
    await expect(correctionFilter.getByRole("button", { name: "전체 4" })).toHaveAttribute("aria-pressed", "true");
    await correctionFilter.getByRole("button", { name: "확인 필요 2" }).click();
    await expect(completedCard).toHaveCount(0);
    await expect(pendingCard).toBeVisible();
    await correctionFilter.getByRole("button", { name: "처리됨 1" }).click();
    await expect(completedCard).toBeVisible();
    await expect(pendingCard).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-correction-status/student-grade-cards-390.png", fullPage: true });
  });

  test("학생 과제 현황은 차시순·정규 보강·채점 상태를 안전하게 구분한다", async ({ page }) => {
    await installApi(page, "student");
    await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "과제 현황 3" }).click();

    const cards = page.locator("[data-session-order]");
    const homeworkFilter = page.getByRole("group", { name: "과제 상태 필터" });
    await expect(homeworkFilter.getByRole("button", { name: "확인 필요 2" })).toHaveAttribute("aria-pressed", "true");
    await expect(cards).toHaveCount(2);
    await expect(page.getByText("최근 차시 완료 과제", { exact: true })).toHaveCount(0);
    await homeworkFilter.getByRole("button", { name: "전체 3" }).click();
    await expect(cards).toHaveCount(3);
    await expect.poll(() => cards.evaluateAll((items) => items.map((item) => item.getAttribute("data-session-order"))))
      .toEqual(["10", "8", "1"]);
    await expect(cards.nth(0)).toContainText("45/45");
    await expect(cards.nth(1)).toContainText("검사 전");
    await expect(cards.nth(2)).toContainText("미제출");
    await expect(page.getByText(/null\//)).toHaveCount(0);

    await page.getByRole("combobox", { name: "과제 정렬" }).selectOption("session_asc");
    await expect.poll(() => cards.evaluateAll((items) => items.map((item) => item.getAttribute("data-session-order"))))
      .toEqual(["1", "8", "10"]);

    await page.getByRole("combobox", { name: "과제 수업 범위" }).selectOption("SUPPLEMENT");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("보강 검사 대기 과제");

    await page.getByRole("combobox", { name: "과제 수업 범위" }).selectOption("all");
    await homeworkFilter.getByRole("button", { name: "확인 필요 2" }).click();
    await expect(cards).toHaveCount(2);
    await expect(page.getByText("최근 차시 완료 과제", { exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-homework-ledger/student-homework-390.png", fullPage: true });
  });

  test("학원 설정에 따라 성장 그래프 섹션을 숨기고 순서를 바꾼다", async ({ page }) => {
    await installApi(page, "student", {
      reportLayout: {
        version: 2,
        sections: [
          { id: "score_comparison", visible: true },
          { id: "score_trend", visible: true },
          { id: "lecture_average", visible: true },
          { id: "improvement_priority", visible: false },
          { id: "exam_summary", visible: false },
          { id: "rank_position", visible: false },
          { id: "weakest_lecture", visible: false },
          { id: "homework_summary", visible: false },
        ],
        score_comparison_metrics: {
          average_score: true,
          pass_rate: false,
          status: false,
        },
      },
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const comparison = page.getByRole("region", { name: "성적 비교" });
    const trend = page.getByTestId("student-score-trend");
    await expect(comparison).toBeVisible();
    await expect(trend).toBeVisible();
    await expect(page.getByRole("region", { name: "강좌별 평균" })).toBeVisible();
    await expect(comparison.getByText("평균 득점률", { exact: true })).toBeVisible();
    await expect(comparison.getByText("통과율", { exact: true })).toHaveCount(0);
    await expect(comparison.getByText("상태", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "보완 우선순위" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "시험 성적 요약" })).toHaveCount(0);
    await expect.poll(async () => comparison.evaluate((node, trendSelector) => {
      const trendNode = document.querySelector(trendSelector);
      return Boolean(trendNode && (node.compareDocumentPosition(trendNode) & Node.DOCUMENT_POSITION_FOLLOWING));
    }, '[data-testid="student-score-trend"]')).toBe(true);
  });

  test("분석 기반 섹션을 모두 숨기면 분석 API를 호출하지 않는다", async ({ page }) => {
    const analyticsRequests: string[] = [];
    await installApi(page, "student", {
      analyticsRequests,
      reportLayout: {
        version: 2,
        sections: [
          { id: "score_trend", visible: true },
          { id: "score_comparison", visible: false },
          { id: "lecture_average", visible: false },
          { id: "improvement_priority", visible: false },
          { id: "exam_summary", visible: false },
          { id: "rank_position", visible: false },
          { id: "weakest_lecture", visible: false },
          { id: "homework_summary", visible: false },
        ],
        score_comparison_metrics: {
          average_score: true,
          pass_rate: true,
          status: true,
        },
      },
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("student-score-trend")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(analyticsRequests).toHaveLength(0);
  });

  test("학부모가 자녀를 바꾸면 선택한 자녀의 누적 성적만 다시 표시한다", async ({ page }) => {
    const selectedHeaders = await installApi(page, "parent");
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
    expect(selectedHeaders).toEqual([]);
    const switcher = page.getByRole("tablist", { name: "자녀 선택" });
    await switcher.getByRole("tab", { name: "김첫째" }).click();
    await expect(page).toHaveURL(/\/student\/dashboard/);
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chart = page.getByTestId("student-score-trend");
    await expect(chart).toContainText("누적2회");
    await expect(chart).toContainText("최근2등 / 10명");
    await switcher.getByRole("tab", { name: "김둘째" }).click();
    await expect(page).toHaveURL(/\/student\/dashboard/);
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    await expect(chart).toContainText("누적1회");
    await expect(chart).toContainText("최근3등 / 10명");
    await expect(chart).not.toContainText("최근96%");
    await expect(chart.getByRole("combobox", { name: "강좌별 성적 추이" })).toHaveCount(0);
    await expect(chart.getByTestId("student-score-trend-current-lecture")).toHaveAccessibleName("현재 강좌: [Y] Ymath 중등 심화");
    expect(selectedHeaders).toContain("11");
    expect(selectedHeaders).toContain("12");
    expect(selectedHeaders).not.toContain("missing");
    await page.screenshot({ path: "test-results/student-score-trend/parent-child-b-390.png", fullPage: true });
  });

  test("다자녀 학부모의 데스크톱 최초 진입도 선택 전에는 학생 요청과 탐색을 열지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("parent_selected_student_id_ymath", "11");
      localStorage.setItem("parent_selected_student_id_ymath_2", "999999");
    });
    const requestsBeforeSelection: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith("/api/v1/")) return;
      if (url.pathname.startsWith("/api/v1/core/")) return;
      requestsBeforeSelection.push(url.pathname);
    });
    await installApi(page, "parent");
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "자녀 선택" })).toBeVisible();
    await expect(page.locator(".stu-topbar")).toHaveCount(0);
    await expect(page.locator(".stu-tabbar")).toHaveCount(0);
    await expect.poll(() => requestsBeforeSelection).toEqual([]);
    await expect.poll(() => page.evaluate(() => ({
      legacy: localStorage.getItem("parent_selected_student_id_ymath"),
      invalidScoped: localStorage.getItem("parent_selected_student_id_ymath_2"),
    }))).toEqual({ legacy: null, invalidScoped: null });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("학생 다크 모드에서도 성장선과 글자 대비가 유지된다", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("hakwonplus:student-theme-mode", "dark");
    });
    await installApi(page, "student", { omitLectureOptions: true });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const app = page.locator("[data-app='student']");
    await expect(app).toHaveAttribute("data-student-dark", "true");
    const chart = page.getByTestId("student-score-trend");
    await expect(chart).toBeVisible();
    await expect(chart.getByRole("combobox", { name: "강좌별 성적 추이" })).toBeVisible();
    await expect(chart).toContainText("최근2등 / 10명");
    await expect(chart.locator(".recharts-line-dots circle")).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-score-trend/student-dark-390.png", fullPage: true });
  });

  test("비교 분석만 다시 시도하고 독립적인 성적 빈 상태는 유지한다", async ({ page }) => {
    let failed = true;
    let finishRetry!: () => void;
    const retryResponse = new Promise<void>((resolve) => { finishRetry = resolve; });
    const analyticsRequests: string[] = [];
    await installApi(page, "student", {
      studentPoints: [],
      analyticsRequests,
      beforeAnalytics: async () => {
        if (!failed) await retryResponse;
        return failed;
      },
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chart = page.getByTestId("student-score-trend");
    await expect(chart).toContainText("아직 연결할 점수가 없습니다.");
    await expect(chart).toContainText("첫 시험 점수가 입력되면 1회차 성적이 이곳에 표시됩니다.");
    await expect(page.getByText("비교 분석을 불러오지 못했습니다.", { exact: false })).toBeVisible();
    const failedRequests = analyticsRequests.length;
    failed = false;
    const retry = page.getByRole("button", { name: "비교 분석 다시 시도" });
    try {
      await retry.focus();
      await retry.press("Enter");
      await expect(retry).toBeFocused();
      await expect(retry).toBeDisabled();
      await expect(page.getByRole("status").filter({ hasText: "비교 분석을 다시 불러오는 중입니다." })).toBeVisible();
      await expect(chart).toContainText("아직 연결할 점수가 없습니다.");
      await expect.poll(() => analyticsRequests.length).toBe(failedRequests + 1);
    } finally {
      finishRetry();
    }
    await expect(page.getByRole("region", { name: "성적 비교" })).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("긴 시험 이력은 페이지를 밀지 않고 그래프 안에서 스크롤된다", async ({ page }) => {
    const longTrend = Array.from({ length: 14 }, (_, index): TrendPoint => ({
      ...trendA[0],
      round_index: index + 1,
      exam_id: 500 + index,
      title: `Ymath 누적 테스트 ${index + 1}회`,
      score: 30 + index,
      score_pct: 60 + index * 2,
      recorded_at: `2026-07-${String(index + 1).padStart(2, "0")}T18:00:00+09:00`,
      session_order: index + 1,
      session_regular_order: index + 1,
      session_date: `2026-07-${String(index + 1).padStart(2, "0")}`,
    }));
    await installApi(page, "student", { studentPoints: longTrend });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chartPaper = page.getByTestId("student-score-trend-chart");
    await expect(page.getByTestId("student-score-trend")).toContainText("누적14회");
    await expect.poll(() => chartPaper.evaluate((element) => {
      const scroller = element.parentElement;
      return Boolean(scroller && scroller.scrollWidth > scroller.clientWidth);
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("데스크톱에서 한 강좌는 선택 상자 대신 컴팩트한 현재 강좌 티켓으로 표시한다", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApi(page, "student", {
      studentPoints: trendA.slice(0, 2),
      lectureOptions: [
        { id: 501, title: "[26년 여름방학] 고1 Hyper 정규반 공통수학2 Routine", color: "#2563eb", chip_label: "Y" },
      ],
    });
    await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });

    const chart = page.getByTestId("student-score-trend");
    const currentLecture = chart.getByTestId("student-score-trend-current-lecture");
    await expect(chart.getByRole("combobox", { name: "강좌별 성적 추이" })).toHaveCount(0);
    await expect(currentLecture).toContainText("[26년 여름방학] 고1 Hyper 정규반 공통수학2 Routine");
    await expect(currentLecture).toContainText("수강 중");
    const geometry = await chart.evaluate((node) => {
      const lecture = node.querySelector<HTMLElement>('[data-testid="student-score-trend-current-lecture"]');
      const metrics = node.querySelector<HTMLElement>('[data-testid="student-score-trend-metric-switch"]');
      if (!lecture || !metrics) return null;
      const lectureRect = lecture.getBoundingClientRect();
      const metricsRect = metrics.getBoundingClientRect();
      return {
        lectureWidth: lectureRect.width,
        sameRow: Math.abs(lectureRect.top - metricsRect.top) < 24,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry?.lectureWidth).toBeLessThanOrEqual(520);
    expect(geometry?.sameRow).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-score-trend/student-single-lecture-1440.png", fullPage: true });
  });
  test("@assessment-comment-race 자녀 전환 뒤 늦게 도착한 이전 자녀 코멘트를 표시하지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await installApi(page, "parent");
    let releaseFirst!: () => void;
    const firstResponseGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    let firstRequestStarted!: () => void;
    const firstRequested = new Promise<void>(resolve => { firstRequestStarted = resolve; });
    const requestedChildren: string[] = [];
    await page.route("**/api/v1/results/parent/assessment-comments/", async route => {
      const childId = route.request().headers()["x-student-id"] ?? "missing";
      requestedChildren.push(childId);
      if (childId === "11") {
        firstRequestStarted();
        await firstResponseGate;
      }
      await route.fulfill({ json: { items: [{
        session_id: 701, assessment_kind: "exam", assessment_id: 301,
        text: childId === "11" ? "늦게 도착한 첫째 코멘트" : "현재 선택한 둘째 코멘트",
        version: 1, updated_at: "2026-10-19T09:00:00Z",
      }] } });
    });
    try {
      await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
      await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
      await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
      await firstRequested;
      await expect(page.getByRole("status").filter({ hasText: "학부모 코멘트를 불러오는 중" })).toBeVisible();
      await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김둘째" }).click();
      await expect(page).toHaveURL(/\/student\/dashboard/);
      await page.getByRole("button", { name: "메뉴 열기", exact: true }).click();
      await page.getByRole("dialog", { name: "메뉴", exact: true }).getByRole("link", { name: "성적", exact: true }).click();
      await expect(page.getByText("현재 선택한 둘째 코멘트", { exact: true })).toBeVisible();
      const lateResponse = page.waitForResponse(response => response.url().includes("/results/parent/assessment-comments/")
        && response.request().headers()["x-student-id"] === "11");
      releaseFirst();
      await (await lateResponse).finished();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(page.getByText("현재 선택한 둘째 코멘트", { exact: true })).toBeVisible();
      await expect(page.getByText("늦게 도착한 첫째 코멘트", { exact: true })).toHaveCount(0);
      await page.reload();
      await expect(page.getByText("현재 선택한 둘째 코멘트", { exact: true })).toBeVisible();
      await expect(page.getByText("늦게 도착한 첫째 코멘트", { exact: true })).toHaveCount(0);
      expect(requestedChildren).toContain("11");
      expect(requestedChildren).toContain("12");
      expect(requestedChildren).not.toContain("missing");
    } finally { releaseFirst(); }
  });

  for (const width of [1366, 390]) {
    test(`@assessment-feedback ${width}px 학부모 코멘트 요청이 성적 응답을 기다리지 않는다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, "parent");
      await page.addInitScript(() => localStorage.setItem("parent_selected_student_id_ymath_2", "11"));

      let releaseGrades!: () => void;
      const gradesGate = new Promise<void>(resolve => { releaseGrades = resolve; });
      const gradeRequests: { child: string; scope: string | null }[] = [];
      const commentRequests: string[] = [];
      await page.route((url) => url.pathname === "/api/v1/student/grades/", async route => {
        gradeRequests.push({ child: route.request().headers()["x-student-id"] ?? "missing",
          scope: new URL(route.request().url()).searchParams.get("scope") });
        await gradesGate;
        await route.fallback();
      });
      await page.route("**/api/v1/results/parent/assessment-comments/", async route => {
        commentRequests.push(route.request().headers()["x-student-id"] ?? "missing");
        await route.fulfill({ json: { items: [{
          session_id: 9999, assessment_kind: "exam", assessment_id: 9999,
          assessment_title: "점수 입력 전 평가", session_title: "예정 차시",
          text: "성적 응답이 늦어도 미리 받은 코멘트입니다.",
          version: 1, updated_at: "2026-10-19T09:00:00Z",
        }] } });
      });

      const summaryComment = page.getByRole("region", { name: "성적 입력 전 학부모 코멘트" });
      try {
        await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        await expect.poll(() => gradeRequests).toEqual([{ child: "11", scope: null }]);
        await expect.poll(() => commentRequests).toEqual(["11"]);
        await expect(summaryComment).toHaveCount(0);
      } finally {
        releaseGrades();
      }
      await expect(summaryComment).toContainText("성적 응답이 늦어도 미리 받은 코멘트입니다.");
      expect(gradeRequests).toEqual([{ child: "11", scope: null }]);
      await page.goto(`${BASE}/student/grades?tab=stats`, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("student-score-trend")).toBeVisible();
      expect(commentRequests).toEqual(["11"]);
    });

    for (const viewer of ["parent", "student"] as const) {
      test(`@assessment-feedback ${width}px ${viewer} 평가별 코멘트와 자녀 범위`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await installApi(page, viewer);
        const requests: string[] = [];
        await page.route("**/api/v1/results/parent/assessment-comments/", async route => {
          const child = route.request().headers()["x-student-id"] ?? "missing";
          requests.push(child);
          await route.fulfill({ json: { items: child === "11" ? [{
            session_id: 701, assessment_kind: "exam", assessment_id: 301,
            assessment_title: "Ymath 주간 테스트 1회", session_title: "1차시", lecture_title: "Ymath 중등 심화",
            text: "첫째의 첫 시험 관찰입니다.", version: 1, updated_at: "2026-10-19T09:00:00Z",
          }, {
            session_id: 9999, assessment_kind: "exam", assessment_id: 9999,
            assessment_title: "점수 입력 전 평가", session_title: "예정 차시", lecture_title: "Ymath 중등 심화",
            text: "미채점이어도 전달되는 관찰입니다.", version: 1, updated_at: "2026-10-19T09:00:00Z",
          }] : [] } });
        });
        await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
        if (viewer === "parent") {
          await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김첫째" }).click();
          await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
          const firstCard = page.getByRole("link", { name: /Ymath 주간 테스트 1회/ }).locator("..");
          await expect(firstCard.locator('aside[aria-label="학부모 코멘트"]')).toContainText("첫째의 첫 시험 관찰입니다.");
          const otherCard = page.getByRole("link", { name: /Ymath 주간 테스트 2회/ }).locator("..");
          await expect(otherCard.locator('aside[aria-label="학부모 코멘트"]')).toHaveCount(0);
          const unscoredComments = page.getByRole("region", { name: "성적 입력 전 학부모 코멘트" });
          await expect(unscoredComments).toContainText("점수 입력 전 평가");
          await expect(unscoredComments).not.toContainText("첫째의 첫 시험 관찰입니다.");
          await page.reload();
          await expect(firstCard).toContainText("첫째의 첫 시험 관찰입니다.");
          expect(requests.every(id => id === "11")).toBe(true);
          await page.screenshot({ path: testInfo.outputPath(`assessment-parent-card-${width}.png`), fullPage: true });
          await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김둘째" }).click();
          await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
          await expect.poll(() => requests).toContain("12");
          await expect(page.getByText("첫째의 첫 시험 관찰입니다.", { exact: true })).toHaveCount(0);
        } else {
          await expect(page.getByRole("link", { name: /Ymath 주간 테스트 1회/ })).toBeVisible();
          await page.reload();
          await expect(page.getByRole("link", { name: /Ymath 주간 테스트 1회/ })).toBeVisible();
          expect(requests).toEqual([]);
          await expect(page.locator('aside[aria-label="학부모 코멘트"]')).toHaveCount(0);
          await page.screenshot({ path: testInfo.outputPath(`assessment-student-no-comment-${width}.png`), fullPage: true });
        }
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      });
    }
  }

});
