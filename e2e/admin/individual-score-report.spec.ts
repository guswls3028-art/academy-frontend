import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { readFile, writeFile } from "fs/promises";
import path from "path";
import type { Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

import { expect, test } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const LECTURE_ID = 990101;
const SESSION_ID = 990102;
const DENSE_EXAM_TITLE = "매우 긴 한국어 시험 제목으로 줄바꿈과 페이지 경계를 확인하는 누적 종합 평가 내용을 학부모에게 충분히 설명하는 평가";

type InstallApiOptions = {
  reportScores?: () => object | null;
  grades?: ReturnType<typeof studentGrades>;
  studentGradesUnavailable?: boolean;
  homeworkModes?: boolean;
  teacherPartialTotals?: boolean;
  teacherUnassigned?: boolean;
  teacherMixedAssignments?: boolean;
  provisionalExam?: boolean;
  totalState?: "zero" | "pending" | "none";
  denseReport?: boolean;
  reportAnalysis?: boolean;
  omrIssue?: boolean;
  omrIssueEnrollmentId?: number;
  omrIssueQueryFailure?: boolean;
  omrIssueQueryPartial?: boolean;
  primaryColor?: string;
  scoreRowCount?: number;
};

function isLocalBaseUrl(url: string) {
  return /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(url);
}

function extractJpegImages(pdfBytes: Uint8Array): Buffer[] {
  const images: Buffer[] = [];
  for (let start = 0; start < pdfBytes.length - 1; start += 1) {
    if (pdfBytes[start] !== 0xff || pdfBytes[start + 1] !== 0xd8) continue;
    for (let end = start + 2; end < pdfBytes.length - 1; end += 1) {
      if (pdfBytes[end] !== 0xff || pdfBytes[end + 1] !== 0xd9) continue;
      images.push(Buffer.from(pdfBytes.subarray(start, end + 2)));
      start = end + 1;
      break;
    }
  }
  return images;
}

async function sampleJpegPixel(
  page: Page,
  jpeg: Buffer,
  xRatio: number,
  yRatio: number,
): Promise<[number, number, number]> {
  return page.evaluate(async ({ dataUrl, xRatio: x, yRatio: y }) => {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("PDF raster sample canvas is unavailable");
    context.drawImage(image, 0, 0);
    const pixel = context.getImageData(
      Math.floor(image.naturalWidth * x),
      Math.floor(image.naturalHeight * y),
      1,
      1,
    ).data;
    return [pixel[0], pixel[1], pixel[2]] as [number, number, number];
  }, {
    dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    xRatio,
    yRatio,
  });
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

const scoreRows = [
  {
    enrollment_id: 9101,
    student_id: 7001,
    student_name: "김서윤",
    profile_photo_url: null,
    lecture_title: "중등 수학 심화",
    lecture_color: "#2563eb",
    lecture_chip_label: "수심",
    exams: [{
      exam_id: 3101,
      title: "방정식 단원평가",
      pass_score: 70,
      block: {
        score: 82,
        max_score: 100,
        passed: true,
        clinic_required: false,
        objective_score: 62,
        subjective_score: 20,
        remediated: false,
        final_pass: true,
        achievement: "PASS",
        meta: null,
      },
      items: [
        { question_id: 4928, question_kind: "choice", score: 4, max_score: 4 },
        { question_id: 4929, question_number: 2, question_kind: "choice", score: 0, max_score: 4 },
        { question_id: 4930, question_number: 3, question_kind: "essay", score: 3, max_score: 6 },
      ],
      attempt_count: 1,
      attempts: [],
    }],
    homeworks: [{
      homework_id: 4101,
      title: "방정식 오답 과제",
      block: {
        score: 90,
        max_score: 100,
        passed: true,
        clinic_required: false,
        achievement: "PASS",
        meta: null,
      },
      attempt_count: 1,
    }],
    updated_at: "2026-07-28T10:00:00+09:00",
    clinic_required: false,
    progress_completed: false,
    progress_status: "in_progress",
  },
  {
    enrollment_id: 9102,
    student_id: 7002,
    student_name: "박도윤",
    profile_photo_url: null,
    lecture_title: "중등 수학 심화",
    lecture_color: "#2563eb",
    lecture_chip_label: "수심",
    exams: [{
      exam_id: 3101,
      title: "방정식 단원평가",
      pass_score: 70,
      block: {
        score: 64,
        max_score: 100,
        passed: false,
        clinic_required: true,
        objective_score: 52,
        subjective_score: 12,
        remediated: false,
        final_pass: false,
        achievement: "FAIL",
        meta: null,
      },
      items: [
        { question_id: 4928, question_number: 1, question_kind: "choice", score: 4, max_score: 4 },
        { question_id: 4929, question_number: 2, question_kind: "choice", score: 0, max_score: 4 },
      ],
      attempt_count: 2,
      attempts: [],
    }],
    homeworks: [],
    updated_at: "2026-07-28T10:00:00+09:00",
    clinic_required: true,
    progress_completed: false,
    progress_status: "in_progress",
  },
];

function denseScoreRows() {
  return scoreRows.map((row, rowIndex) => rowIndex === 0 ? ({
    ...row,
    exams: row.exams.map((exam) => ({
      ...exam,
      title: DENSE_EXAM_TITLE,
      items: Array.from({ length: 16 }, (_, index) => ({
        question_id: 6000 + index,
        question_number: index + 1,
        question_kind: index % 4 === 0 ? "essay" : "choice",
        score: index % 2 === 0 ? 4 : 0,
        max_score: 4,
      })),
    })),
  }) : row);
}

function expandedScoreRows(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const source = scoreRows[index % scoreRows.length];
    return {
      ...source,
      enrollment_id: 9200 + index,
      student_id: 7200 + index,
      student_name: `테스트학생 ${String(index + 1).padStart(2, "0")}`,
      exams: source.exams.map((exam) => ({
        ...exam,
        block: { ...exam.block },
        items: exam.items?.map((item) => ({ ...item })),
        attempts: [...(exam.attempts ?? [])],
      })),
      homeworks: source.homeworks.map((homework) => ({
        ...homework,
        block: { ...homework.block },
      })),
    };
  });
}

function studentGrades(studentId: number) {
  const isFirst = studentId === 7001;
  const percentages = isFirst ? [70, 76, 82] : [72, 68, 64];
  return {
    exams: percentages.map((score, index) => ({
      exam_id: 3000 + index,
      enrollment_id: isFirst ? 9101 : 9102,
      title: `누적평가 ${index + 1}`,
      total_score: score,
      max_score: 100,
      is_pass: score >= 70,
      achievement: score >= 70 ? "PASS" : "FAIL",
      final_pass: score >= 70,
      retake_count: index === 2 && !isFirst ? 1 : 0,
      session_id: 990000 + index,
      session_title: `${index + 1}차시`,
      session_order: index + 1,
      session_regular_order: index + 1,
      session_date: `2026-07-${String(10 + index).padStart(2, "0")}`,
      lecture_id: LECTURE_ID,
      lecture_title: "중등 수학 심화",
      lecture_color: "#2563eb",
      lecture_chip_label: "수심",
      recorded_at: `2026-07-${String(10 + index).padStart(2, "0")}T18:00:00+09:00`,
    })),
    homeworks: [],
    exam_trend: percentages.map((score, index) => ({
      round_index: index + 1,
      exam_id: 3000 + index,
      enrollment_id: isFirst ? 9101 : 9102,
      title: `누적평가 ${index + 1}`,
      score,
      max_score: 100,
      score_pct: score,
      recorded_at: `2026-07-${String(10 + index).padStart(2, "0")}T18:00:00+09:00`,
      session_id: 990000 + index,
      session_title: `${index + 1}차시`,
      session_order: index + 1,
      session_regular_order: index + 1,
      session_date: `2026-07-${String(10 + index).padStart(2, "0")}`,
      lecture_id: LECTURE_ID,
      lecture_title: "중등 수학 심화",
      lecture_color: "#2563eb",
      lecture_chip_label: "수심",
      retake_count: index === 2 && !isFirst ? 1 : 0,
      archived: false,
    })),
    exam_summary: {
      scored_count: 3,
      average_score_pct: isFirst ? 76 : 68,
      latest_score_pct: isFirst ? 82 : 64,
      change_pct_points: isFirst ? 6 : -4,
      best_score_pct: isFirst ? 82 : 72,
    },
  };
}

function denseStudentGrades(studentId: number) {
  const isFirst = studentId === 7001;
  const scores = Array.from({ length: 9 }, (_, index) => 60 + index);
  return {
    exams: scores.map((score, index) => ({
      exam_id: 5000 + index,
      enrollment_id: isFirst ? 9101 : 9102,
      title: `${DENSE_EXAM_TITLE} ${index + 1}`,
      total_score: score,
      max_score: 100,
      is_pass: score >= 70,
      achievement: score >= 70 ? "PASS" : "FAIL",
      final_pass: score >= 70,
      retake_count: 0,
      session_id: 995000 + index,
      session_title: `${index + 1}차시 ${DENSE_EXAM_TITLE}`,
      session_order: index + 1,
      session_regular_order: index + 1,
      session_date: `2026-07-${String(10 + index).padStart(2, "0")}`,
      lecture_id: LECTURE_ID,
      lecture_title: "중등 수학 심화",
      lecture_color: "#2563eb",
      lecture_chip_label: "수심",
      recorded_at: `2026-07-${String(10 + index).padStart(2, "0")}T18:00:00+09:00`,
    })),
    homeworks: [],
    exam_trend: scores.slice(-4).map((score, index) => ({
      round_index: index + 1,
      exam_id: 5005 + index,
      enrollment_id: isFirst ? 9101 : 9102,
      title: `${DENSE_EXAM_TITLE} ${index + 6}`,
      score,
      max_score: 100,
      score_pct: score,
      recorded_at: `2026-07-${String(15 + index).padStart(2, "0")}T18:00:00+09:00`,
      session_id: 995005 + index,
      session_title: `${index + 6}차시`,
      session_order: index + 6,
      session_regular_order: index + 6,
      session_date: `2026-07-${String(15 + index).padStart(2, "0")}`,
      lecture_id: LECTURE_ID,
      lecture_title: "중등 수학 심화",
      lecture_color: "#2563eb",
      lecture_chip_label: "수심",
      retake_count: 0,
      archived: false,
    })),
    exam_summary: {
      scored_count: 9,
      average_score_pct: 64,
      latest_score_pct: 68,
      change_pct_points: 1,
      best_score_pct: 68,
    },
  };
}

async function installApi(page: Page, options: InstallApiOptions = {}) {
  const baseUrl = getBaseUrl("admin");
  test.skip(!isLocalBaseUrl(baseUrl), "개인 성적표 route-mock 검증은 로컬 dev 서버 전용");
  const token = createLocalJwt();
  const corsHeaders = {
    "access-control-allow-origin": baseUrl,
    "access-control-allow-headers": "authorization,content-type,x-client,x-client-version,x-tenant-code",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,OPTIONS",
  };
  const initialScoreRows = options.homeworkModes
    ? scoreRows.map((row) => ({
        ...row,
        exam_total: { score: 82, max_score: 100, selected_count: 1, scored_count: 1, complete: true },
        homework_total: { score: 25, max_score: 50, selected_count: 1, scored_count: 1, complete: true },
        homeworks: [
          { ...scoreRows[0].homeworks[0], block: { ...scoreRows[0].homeworks[0].block, score: 25, max_score: 50 } },
          ...[
            { id: 4102, title: "준비물 확인", score: 1, passed: true, status: "PASS" },
            { id: 4103, title: "풀이 설명", score: 0, passed: false, status: "FAIL" },
            { id: 4104, title: "오답 확인", score: null, passed: null, status: "UNSET" },
            { id: 4105, title: "학습일지", score: null, passed: null, status: "NOT_SUBMITTED" },
          ].map((item) => ({
            homework_id: item.id,
            title: item.title,
            block: { score: item.score, max_score: 1, passed: item.passed, meta: { status: item.status } },
          })),
        ],
      }))
    : options.scoreRowCount
    ? expandedScoreRows(options.scoreRowCount)
    : options.denseReport
      ? denseScoreRows()
      : scoreRows;
  const activeScoreRows = initialScoreRows.map((row, index) => {
    if (options.reportAnalysis && index === 0) return {
      ...row,
      exams: row.exams.map((exam) => ({
        ...exam,
        block: { ...exam.block, score: 85, objective_score: 65, subjective_score: 20 },
        items: Array.from({ length: 20 }, (_, i) => ({
          question_id: 6000 + i, question_number: i + 1, question_kind: i < 15 ? "choice" : "essay",
          score: [5, 6, 19].includes(i) ? 0 : 5, max_score: 5,
        })),
      })),
    };
    if (options.teacherMixedAssignments && index > 0) return {
      ...row,
      exams: [],
      homeworks: row.homeworks.filter(homework => homework.homework_id === 4102),
      exam_total: { score: null, max_score: 0, selected_count: 0, scored_count: 0, complete: true },
      homework_total: { score: null, max_score: 0, selected_count: 0, scored_count: 0, complete: true },
    };
    if (options.provisionalExam) return {
      ...row,
      exam_total: { score: null, max_score: 100, selected_count: 1, scored_count: 0, complete: false },
      exams: row.exams.map((exam) => ({ ...exam, block: { ...exam.block, is_provisional: true } })),
    };
    if (options.teacherPartialTotals) return {
      ...row,
      exam_total: { score: 82.25, max_score: 200.25, selected_count: 2, scored_count: 1, complete: false },
      exams: [{ ...row.exams[0], exam_id: 3103, title: "합산 제외 시험", block: { ...row.exams[0].block, score: 55 } },
        ...row.exams.map(exam => ({ ...exam, block: { ...exam.block, score: 82.25 } })), { ...row.exams[0], exam_id: 3102, title: "추가 미채점 시험",
        block: { ...row.exams[0].block, score: null, passed: null } }],
    };
    if (!options.totalState) return row;
    const score = options.totalState === "zero" ? 0 : null;
    const total = {
      score,
      max_score: options.totalState === "none" ? 0 : 100,
      selected_count: options.totalState === "none" ? 0 : 1,
      scored_count: options.totalState === "zero" ? 1 : 0,
      complete: options.totalState === "zero",
    };
    return {
      ...row,
      exam_total: total,
      homework_total: total,
      exams: row.exams.map((exam) => ({ ...exam, block: { ...exam.block, score } })),
      homeworks: row.homeworks.map((homework) => ({ ...homework, block: { ...homework.block, score } })),
    };
  });
  let studentGradesRequestCount = 0;
  let studentGradesUnavailable = options.studentGradesUnavailable ?? false;
  let omrIssueResolved = false;
  let policy: "private" | "error" | "sizeHidden" | "published" = "private";
  let analysisReads = 0;

  await page.route("**/version.json?*", async (route) => {
    await route.fulfill({ status: 404, contentType: "text/plain", body: "" });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const url = new URL(request.url());
    const pathname = url.pathname;
    const fulfill = (json: unknown) => route.fulfill({
      status: 200,
      headers: corsHeaders,
      contentType: "application/json",
      json,
    });

    if (options.reportAnalysis && pathname.endsWith("/exams/") && url.searchParams.get("session_id") === String(SESSION_ID)) {
      await fulfill([{ id: 3101, title: "방정식 단원평가", max_score: 100,
        student_results_published: true, student_rank_published: policy !== "private",
        student_cohort_size_published: policy === "published" }]);
      return;
    }
    if (options.reportAnalysis && pathname.includes("/results/admin/exams/3101/")) {
      expect(url.searchParams.get("lecture_id")).toBe(String(LECTURE_ID));
      if (pathname.endsWith("/analysis-insights/")) {
        analysisReads++;
        await fulfill(policy === "error" ? {} : {
          scored_count: 28, score_summary: { average: 72.4, median: 75.75, highest: 98, distribution_counts: [1, 1, 4, 17, 5] },
          trends: [{ enrollment_id: 9101, current_rate: 85 }],
        });
        return;
      }
      if (pathname.endsWith("/results/")) {
        expect(policy).toBe("published");
        const scores = [
          98, 95, 92, 90, 85, 80, 79.5, 79, 78.5, 78, 77.5, 77, 76.5, 76,
          75.5, 75, 74.5, 74, 73.5, 73, 71.7, 64, 60, 58, 56, 50, 40, 20,
        ];
        await fulfill({
          selected_lecture_id: LECTURE_ID, count: scores.length, next: null, previous: null,
          results: scores.map((score, index) => ({
            lecture_id: LECTURE_ID, enrollment_id: score === 85 ? 9101 : score === 64 ? 9102 : 9300 + index,
            result_status: "DONE", is_provisional: false, exam_score: score, exam_max_score: 100,
            rank: index + 1, ranking_score: score, percentile: Number(((index + 1) / scores.length * 100).toFixed(1)),
            cohort_size: scores.length, cohort_avg: 72.4,
          })),
        });
        return;
      }
      if (pathname.endsWith("/questions/")) {
        await fulfill(Array.from({ length: 20 }, (_, i) => ({
          question_id: 6000 + i, attempts: 28, accuracy: i === 19 ? 0.64 : (27 - (i * 7 % 13)) / 28,
        })));
        return;
      }
    }
    if (pathname.endsWith("/token/refresh/")) {
      await fulfill({ access: token, refresh: `${token}-refresh` });
      return;
    }
    if (pathname.endsWith("/core/program/")) {
      await fulfill({
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스 테스트",
        ui_config: {
          logo_url: "/tenants/hakwonplus/icon.png",
          primary_color: options.primaryColor ?? "#2563EB",
        },
        feature_flags: {},
        is_active: true,
      });
      return;
    }
    if (pathname.endsWith("/core/me/")) {
      await fulfill({
        id: 12,
        username: "report-admin",
        name: "관리자",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
      return;
    }
    if (pathname.endsWith(`/lectures/lectures/${LECTURE_ID}/`)) {
      await fulfill({ id: LECTURE_ID, title: "중등 수학 심화", color: "#2563eb", chip_label: "수심" });
      return;
    }
    if (pathname.endsWith(`/lectures/sessions/${SESSION_ID}/`)) {
      await fulfill({ id: SESSION_ID, lecture: LECTURE_ID, order: 4, title: "4차시", date: "2026-07-28" });
      return;
    }
    if (pathname.endsWith("/lectures/attendance/")) {
      await fulfill({
        count: 2,
        next: null,
        previous: null,
        page_size: 500,
        results: activeScoreRows.map((row, index) => ({
          id: 8000 + index,
          enrollment_id: row.enrollment_id,
          student_id: row.student_id,
          student_name: row.student_name,
          status: index === 0 ? "PRESENT" : "LATE",
        })),
      });
      return;
    }
    if (pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/scores/`)) {
      if (options.reportScores) {
        const report = options.reportScores();
        if (report) await fulfill(report);
        else await route.fulfill({ status: 503, headers: corsHeaders, json: { detail: "unavailable" } });
        return;
      }
      await fulfill({
        meta: {
          session_title: "4차시",
          lecture_title: "중등 수학 심화",
          lecture_id: LECTURE_ID,
          ...(options.teacherPartialTotals ? { total_config: { version: 1, exam_ids: [3101, 3102], homework_ids: [4101] } } : {}),
          exams: [...(options.teacherPartialTotals ? [{ exam_id: 3103, title: "합산 제외 시험", pass_score: 70, max_score: 100, display_order: 0 }] : []), {
            exam_id: 3101,
            title: "방정식 단원평가",
            pass_score: 70,
            max_score: 100,
            display_order: 1,
            questions: options.reportAnalysis
              ? Array.from({ length: 20 }, (_, i) => ({ question_id: 6000 + i, number: i + 1, max_score: 5, kind: i < 15 ? "choice" : "essay" }))
              : options.denseReport
              ? Array.from({ length: 16 }, (_, index) => ({
                  question_id: 6000 + index,
                  number: index + 1,
                  max_score: 4,
                  kind: index % 4 === 0 ? "essay" : "choice",
                }))
              : [
                  { question_id: 4928, number: 1, max_score: 4, kind: "choice" },
                  { question_id: 4929, number: 2, max_score: 4, kind: "choice" },
                  { question_id: 4930, number: 3, max_score: 6, kind: "essay" },
                ],
          }, ...(options.teacherPartialTotals ? [{ exam_id: 3102, title: "추가 미채점 시험", pass_score: 70, max_score: 100.25, display_order: 2 }] : [])],
          homeworks: [{
            homework_id: 4101,
            title: "방정식 오답 과제",
            unit: null,
            max_score: options.homeworkModes ? 50 : 100,
            grading_mode: "SCORE",
            display_order: 1,
          }, ...(options.homeworkModes ? [
            { homework_id: 4102, title: "준비물 확인", unit: null, max_score: 1, grading_mode: "COMPLETION", display_order: 2 },
            { homework_id: 4103, title: "풀이 설명", unit: null, max_score: 1, grading_mode: "COMPLETION", display_order: 3 },
            { homework_id: 4104, title: "오답 확인", unit: null, max_score: 1, grading_mode: "COMPLETION", display_order: 4 },
            { homework_id: 4105, title: "학습일지", unit: null, max_score: 1, grading_mode: "COMPLETION", display_order: 5 },
          ] : []), ...(options.teacherUnassigned ? [{ homework_id: 4106, title: "미배정 확인", grading_mode: "COMPLETION", max_score: 1, display_order: 6 }] : [])],
        },
        rows: activeScoreRows,
      });
      return;
    }
    if (pathname.endsWith("/submissions/submissions/exams/3101/") || pathname.endsWith("/submissions/submissions/exams/3102/")) {
      const issue = {
        id: 9001, enrollment_id: options.omrIssueEnrollmentId ?? 0,
        student_name: options.omrIssueEnrollmentId ? "다른 학생" : "", status: "needs_identification",
        source: "OMR_SCAN", score: null, created_at: "2026-07-28T10:00:00+09:00",
        file_key: "scan.jpg", has_file: true, manual_review_required: true,
        manual_review_reasons: ["IDENTIFIER_INCOMPLETE"], identifier_status: "no_match",
      };
      if (url.searchParams.get("review_issues") === "1") {
        if (options.omrIssueQueryFailure) {
          await route.fulfill({ status: 503, headers: corsHeaders, contentType: "application/json", json: { detail: "unavailable" } });
          return;
        }
        const selectedIds = url.searchParams.get("enrollment_ids")?.split(",").map(Number) ?? [];
        const selected = options.omrIssue && !omrIssueResolved && (
          !url.searchParams.has("enrollment_ids")
          || (issue.enrollment_id === 0 && url.searchParams.get("include_unbound") !== "0")
          || selectedIds.includes(issue.enrollment_id)
        );
        if (options.omrIssueQueryPartial) {
          await fulfill({ items: [], total: 1, next_cursor: null });
          return;
        }
        await fulfill({ items: selected ? [issue] : [], total: selected ? 1 : 0, next_cursor: null });
      } else {
        // 최신 200건에 없는 오래된 식별 실패를 재현한다.
        await fulfill([]);
      }
      return;
    }
    if (pathname.endsWith("/results/admin/student-grades/")) {
      studentGradesRequestCount += 1;
      if (studentGradesUnavailable) {
        await route.fulfill({ status: 503, headers: corsHeaders, json: { detail: "unavailable" } });
        return;
      }
      const studentId = Number(url.searchParams.get("student_id"));
      await fulfill(options.grades ?? (options.denseReport ? denseStudentGrades(studentId) : studentGrades(studentId)));
      return;
    }
    if (pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/score-draft/`)) {
      await fulfill({ changes: [] });
      return;
    }
    if (pathname.endsWith("/results/admin/clinic-targets/") || pathname.endsWith("/staffs/currently-working/")) {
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
    analysisReads: () => analysisReads,
    setPolicy: (value: "private" | "error" | "sizeHidden" | "published") => { policy = value; },
    getStudentGradesRequestCount: () => studentGradesRequestCount,
    restoreStudentGrades: () => { studentGradesUnavailable = false; },
    resolveOmrIssue: () => { omrIssueResolved = true; },
  };
}

test.describe("개인 성적표", () => {
  test("종이 성적표 QR은 학생 정보 없이 이 학원의 로그인 성적 화면을 연다", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await installApi(page);
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    const image = frame.getByRole("img", { name: "로그인 후 성적 확인 QR" });
    await expect(frame.locator("h1")).toHaveText("김서윤");
    await expect(image).toHaveCount(0);
    await dialog.getByRole("button", { name: "요약 1쪽", exact: true }).click();
    await dialog.getByRole("button", { name: "총평 쓰기" }).click();
    await dialog.getByRole("textbox", { name: "김서윤 선생님 총평" }).fill("이름 아래에서 하단으로");
    await dialog.locator("summary").filter({ hasText: "인쇄 배치와 성적 확인 QR" }).click();
    await dialog.getByRole("checkbox", { name: "최근 학습 흐름" }).uncheck();
    await dialog.getByLabel("총평 위치").selectOption("bottom");
    await dialog.getByRole("checkbox", { name: "성적 확인 QR" }).check();
    await dialog.getByLabel("QR 크기").selectOption("large");
    await dialog.getByLabel("QR 위치").selectOption("left");
    await expect(frame.locator(".grade-qr.left.large img")).toBeVisible();
    await expect(frame.locator(".teacher-comment + .report-footer")).toBeAttached();
    await expect(frame.locator(".trend-panel")).toHaveCount(0);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
    ]);
    const [paper] = extractJpegImages(await readFile((await download.path())!));
    expect(paper).toBeTruthy();
    const decoded = await page.evaluate(async (jpg) => {
      const src = "/node_modules/qr-scanner/qr-scanner.min.js";
      const { default: Scanner } = await import(src);
      const sheet = new Image();
      sheet.src = jpg;
      await sheet.decode();
      const box = document.createElement("canvas");
      box.width = box.height = Math.round(sheet.naturalWidth * 0.21);
      box.getContext("2d")!.drawImage(sheet, 0, 0);
      return (await Scanner.scanImage(box, { returnDetailedScanResult: true })).data;
    }, "data:image/jpeg;base64," + paper.toString("base64"));
    expect(decoded).toBe(new URL("/student/grades", page.url()).href);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(image).toBeVisible();
    expect(await frame.locator("body").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await dialog.getByRole("button", { name: "배치 초기화" }).click();
    await expect(image).toHaveCount(0);
    await expect(frame.locator(".teacher-comment")).toHaveText("선생님 총평이름 아래에서 하단으로");
  });

  test("채점 대기·미배정 항목을 제외하고 상세에 배정된 평가 전체를 출력한다", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const source = scoreRows[0];
    const definitions = ["매칭 시험", "검토 시험", "보강 시험", "미입력 시험", "영점 시험"].map((title, index) => ({
      title, exam_id: 3101 + index, max_score: 100, pass_score: 0, display_order: index + 1,
      grading_mode: index < 2 ? "mixed" : "written",
    }));
    const blocks = [
      { score: 82, grading_status: "subjective_pending", grading_pending_reason: "objective_pending" },
      { score: 76, grading_status: "subjective_pending", grading_pending_reason: "manual_review_required" },
      { score: null, meta: { status: "NOT_SUBMITTED" }, achievement: "REMEDIATED", final_pass: true },
      { score: null },
      { score: 0 },
    ];
    const exams = definitions.map((exam, i) => ({
      ...exam, ranking_score: i === 4 ? 0 : null,
      block: { passed: null, max_score: 100, clinic_required: false, ...blocks[i] },
      items: i < 2 ? source.exams[0].items : [],
    }));
    const homeworkMeta = ["다른 학생 전용", "검사 과제", "제출 과제", "검수 과제"].map((title, index) => ({
      title, homework_id: 4101 + index, grading_mode: "COMPLETION", max_score: 1, display_order: index + 1,
    }));
    const homeworks = homeworkMeta.slice(1).map((item, index) => ({
      ...item, block: { score: null, passed: null, teacher_accepted: index === 0, max_score: 1,
        clinic_required: false, submission_state: index === 1 ? "needs_submission" : "awaiting_review" },
    }));
    const grades = studentGrades(7001);
    for (const [index, item] of definitions.slice(0, 2).entries()) {
      Object.assign(grades.exams[2 - index], item, { session_id: SESSION_ID });
      Object.assign(grades.exam_trend[2 - index], item, { session_id: SESSION_ID });
    }
    // Earlier staff-only provisional result and a different enrollment must not change the average.
    const earlier = { ...grades.exams[0], exam_id: 4000, title: "이전 보류 시험", total_score: 99, is_provisional: true };
    grades.exams.push(earlier, { ...grades.exams[0], exam_id: 4001, title: "다른 수강 기록", enrollment_id: 9102 });
    grades.exam_trend.push({ ...grades.exam_trend[0], exam_id: 4000, score_pct: 99 },
      { ...grades.exam_trend[0], exam_id: 4001, score_pct: 100, enrollment_id: 9102 });
    const meta = { lecture_id: LECTURE_ID, exams: definitions, homeworks: homeworkMeta };
    await installApi(page, { reportScores: () => ({ meta, rows: [{ ...source, exams, homeworks }] }), grades });
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    await expect(frame.locator(".history-table")).toContainText("누적평가 1");
    await expect(frame.locator(".assessment-row .status")).toHaveText([
      "OMR 매칭 대기", "검토 필요", "보강통과", "미입력", "입력됨", "검사 완료", "제출 필요", "검수 대기",
    ]);
    await expect(frame.locator(".assessment-score").nth(4)).toHaveText("0 / 100");
    await expect(frame.locator(".assessment-title").first()).not.toContainText("통과 0점");
    await expect(frame.locator("body")).not.toContainText("다른 학생 전용");
    await expect(frame.locator(".history-result")).toHaveText(["채점 중", "채점 중", "통과", "채점 중"]);
    await expect(frame.locator(".history-table")).not.toContainText("다른 수강 기록");
    await expect(frame.locator(".history-table")).not.toContainText(/82 \/ 100|76 \/ 100/);
    await expect(frame.locator(".trend-score")).toHaveText(["70"]);
    await expect(frame.locator(".flow-metric").filter({ hasText: "평균" })).toContainText("70%");
    await expect(frame.locator(".item-table")).toHaveCount(0);
    await expect(frame.locator(".coaching-box")).toContainText("제출이 필요한 평가가 2건");
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
    ]);
    const pdfPath = testInfo.outputPath("report-continuation.pdf");
    await download.saveAs(pdfPath);
    expect((await PDFDocument.load(await readFile(pdfPath))).getPageCount()).toBe(2);
    await expect(frame.locator('[data-page="2"] .assessment-row')).toHaveCount(2);
    await dialog.getByRole("button", { name: "요약 1쪽" }).click();
    await expect(frame.locator(".student-report-page")).toHaveCount(1);
    await expect(frame.locator("body")).toContainText("총 8건 중 6건");
  });

  test("출력 직전 변경·조회 실패·취소를 거쳐 총평을 유지하고 최신 성적표만 내려받는다", async ({ page }) => {
    test.setTimeout(120_000);
    const downloads: string[] = [];
    page.on("download", download => downloads.push(download.suggestedFilename()));
    const rows = structuredClone(scoreRows);
    const meta = {
      lecture_id: LECTURE_ID,
      exams: [{ exam_id: 3101, title: "방정식 단원평가", display_order: 1, max_score: 100, pass_score: 70 }],
      homeworks: [{ homework_id: 4101, title: "방정식 오답 과제", grading_mode: "SCORE", max_score: 100, display_order: 1 }],
    };
    let failed = false;
    await installApi(page, { reportScores: () => failed ? null : { meta, rows } });
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    const download = dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" });
    await expect(frame.locator(".assessment-score").first()).toHaveText("82 / 100");
    await dialog.getByRole("button", { name: "총평 쓰기" }).click();
    await dialog.getByRole("textbox", { name: "김서윤 선생님 총평" }).fill("확인용 총평");
    rows[0].exams[0].block.score = 89;
    await download.click();
    await expect(dialog.getByText(/성적이나 배정이 변경되었습니다/)).toBeVisible();
    await expect(frame.locator(".assessment-score").first()).toHaveText("89 / 100");
    failed = true;
    await download.click();
    await expect(dialog.getByText(/최신 성적을 확인하지 못했습니다/)).toBeVisible({ timeout: 20_000 });
    failed = false;
    let resume!: () => void;
    const held = new Promise<void>(resolve => { resume = resolve; });
    await page.route("**/results/admin/student-grades/**", async route => {
      if (route.request().method() === "GET") await held;
      await route.fallback();
    });
    await dialog.getByRole("button", { name: "여러 명 출력" }).click();
    const request = page.waitForRequest(req => req.method() === "GET" && req.url().includes("/student-grades/"));
    await download.click();
    await request;
    await expect(dialog.getByRole("button", { name: "요약 1쪽" })).toBeDisabled();
    await expect(dialog.getByRole("checkbox", { name: "박도윤 성적표 출력 선택" })).toBeDisabled();
    await dialog.getByRole("button", { name: "생성 취소" }).click();
    await expect(download).toBeEnabled();
    resume();
    await expect(frame.locator(".teacher-comment")).toContainText("확인용 총평");
    await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), download.click()]);
    await expect(dialog.getByRole("button", { name: "닫기", exact: true })).toBeVisible();
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toContain("김서윤");
  });

  test("미배정 학생을 선택해도 다른 학생의 성적표가 대신 출력되지 않는다", async ({ page }) => {
    await installApi(page, { teacherMixedAssignments: true });
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    const peer = page.getByRole("checkbox", { name: "박도윤 선택", exact: true });
    await expect(peer).toBeVisible({ timeout: 30_000 });
    await peer.check();
    await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toContainText("배정된 평가가 없습니다");
    await expect(dialog.locator("iframe")).toHaveCount(0);
    const download = dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" });
    await expect(download).toBeDisabled();
    await dialog.getByRole("button", { name: "출력 대상 다시 선택" }).click();
    await dialog.getByRole("checkbox", { name: "김서윤 성적표 출력 선택" }).check();
    await expect(dialog.frameLocator("iframe").locator("h1")).toHaveText("김서윤");
    await expect(dialog.getByText("김서윤 출력 · 상세", { exact: true })).toBeVisible();
    await expect(download).toBeEnabled();
  });


  test("학생별 총평과 공개 범위를 지키며 20문항과 반 비교를 PDF에 담는다", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const api = await installApi(page, { reportAnalysis: true });
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await revealScoreManagement(page);
    const entry = page.getByRole("button", { name: "개인 성적표", exact: true });
    await expect(entry).toBeVisible({ timeout: 30_000 });
    await entry.click();
    const dialog = page.getByRole("dialog");
    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    const comment = "연립방정식의 풀이 과정이 정확해졌습니다. 6번과 7번은 부호를 확인하고, 20번은 식을 세운 뒤 대입해서 답을 검산해 보세요.";
    await dialog.getByRole("button", { name: "총평 쓰기" }).click();
    const input = dialog.getByRole("textbox", { name: "김서윤 선생님 총평" });
    await input.fill("<b>학생별 총평</b>");
    await expect(frame.locator(".teacher-comment span")).toHaveText("<b>학생별 총평</b>");
    await input.fill(comment);
    const selector = dialog.getByRole("combobox", { name: "성적표 학생 선택" });
    await selector.selectOption("9102");
    await expect(dialog.getByRole("textbox", { name: "박도윤 선생님 총평" })).toHaveValue("");
    await expect(page.frameLocator('iframe[title="박도윤 개인 성적표 미리보기"]').locator(".teacher-comment")).toHaveCount(0);
    await selector.selectOption("9101");
    await expect(input).toHaveValue(comment);
    await dialog.getByRole("button", { name: "총평 접기" }).click();
    await dialog.getByRole("button", { name: "단원 설정", exact: true }).click();
    const unitInput = page.getByLabel("문항 번호와 단원명", { exact: true });
    const saveUnits = page.getByRole("button", { name: "저장하고 적용", exact: true });
    await unitInput.fill("1-4 다항식의 연산\n4-9 인수분해");
    await expect(unitInput).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert").filter({ hasText: "4번이 중복됩니다" })).toBeVisible();
    await expect(saveUnits).toBeDisabled();
    await unitInput.fill("1-4 다항식의 연산\n5-9 인수분해\n10-13 복소수\n14-17 나머지정리\n18-20 이차방정식");
    await expect(page.getByText("5개 단원 · 20 / 20문항 배정")).toBeVisible();
    await saveUnits.click();
    await expect(unitInput).toBeHidden();
    const units = frame.locator(".unit-table tbody tr");
    const factoring = units.filter({ hasText: "인수분해" });
    await expect(units).toHaveCount(5);
    await expect(factoring).toContainText("60%");
    await expect(frame.locator(".unit-priority")).toContainText("인수분해 · 감점 10점");
    await expect(frame.locator(".unit-radar")).toBeVisible();
    const position = frame.locator(".rank-position");
    const compare = dialog.getByRole("checkbox", { name: "반 비교" });
    await compare.check();
    await expect(dialog.getByText(/비교할 시험이 없습니다/)).toBeVisible();
    await expect(position).toHaveCount(0);
    expect(api.analysisReads()).toBe(0);
    await compare.uncheck();
    api.setPolicy("error");
    await compare.check();
    await expect(dialog.getByText(/반 비교 조회에 실패/)).toBeVisible();
    api.setPolicy("sizeHidden");
    await dialog.getByRole("button", { name: "비교 다시 불러오기" }).click();
    await expect(frame.locator(".compare-values")).toContainText("72.4점");
    await expect(frame.locator(".compare-values")).not.toContainText("중앙값");
    await expect(frame.locator(".score-bands")).toHaveCount(0);
    await expect(position).toHaveCount(0);
    await compare.uncheck();
    api.setPolicy("published");
    await compare.check();
    await expect(frame.locator(".band--mine")).toContainText("나 · 5명");
    await expect(frame.locator(".compare-values")).toContainText("중앙값 75.75점");
    await expect(position).toContainText("5등");
    await expect(position).toContainText("상위 17.9%");
    await expect(frame.locator(".teacher-comment")).toContainText(comment);
    await expect(frame.locator(".review-note")).toContainText("6번, 7번, 20번");
    await expect(frame.locator(".item-table tbody tr")).toHaveCount(20);
    await expect(frame.locator(".item-table tr.needs-review")).toHaveCount(3);
    await expect(frame.locator(".item-table tbody tr").last()).toContainText("64%");
    await expect(frame.locator(".student-report-page")).toHaveCount(2);
    await expect(frame.locator("body")).not.toContainText("박도윤");
    // Capture the exact desktop document outside the modal's scrolling viewport.
    const html = await frame.locator("html").evaluate(node => "<!doctype html>" + node.outerHTML);
    const proof = await page.context().newPage();
    try {
      await proof.setViewportSize({ width: 1366, height: 2400 });
      const proofUrl = new URL("/individual-report-print-preview.html", page.url()).href;
      await proof.route(proofUrl, route => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
      await proof.goto(proofUrl);
      const sheets = proof.locator(".student-report-page");
      await expect(sheets).toHaveCount(2);
      for (const i of [0, 1]) {
        await sheets.nth(i).screenshot({ path: testInfo.outputPath(`analysis-desktop-page-${i + 1}.png`), animations: "disabled" });
      }
    } finally {
      await proof.close();
    }
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(frame.locator(".history-table")).toHaveCSS("display", width === 390 ? "block" : "table");
      expect(await frame.locator(".history-table td, .item-table td").evaluateAll((cells) =>
        cells.every((cell) => cell.scrollWidth <= cell.clientWidth + 1))).toBe(true);
      await expect.poll(() => frame.locator("html").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      for (const [i, target] of [".teacher-comment", ".analysis", ".history-table", ".item-table"].entries()) {
        await frame.locator(target).first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`analysis-${width}-${i}.png`), animations: "disabled" });
      }
    }
    const reads = api.analysisReads();
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
    ]);
    expect(api.analysisReads()).toBeGreaterThan(reads);
    const file = testInfo.outputPath("individual-analysis.pdf");
    await download.saveAs(file);
    expect((await PDFDocument.load(await readFile(file))).getPageCount()).toBe(2);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await page.reload();
    await revealScoreManagement(page);
    await entry.click();
    await expect(frame.locator("h1")).toHaveText("김서윤");
    await expect(frame.locator(".teacher-comment")).toHaveCount(0);
    await expect(compare).not.toBeChecked();
    await expect(position).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "단원 수정", exact: true })).toBeVisible();
    await expect(units).toHaveCount(5);
    await expect(factoring).toContainText("60%");
    await dialog.getByRole("button", { name: "단원 수정", exact: true }).click();
    await page.getByRole("button", { name: "이 시험 입력 비우기" }).click();
    await page.getByRole("checkbox", { name: /내 계정에 단원 설정 저장/ }).uncheck();
    await page.getByRole("button", { name: "이번에만 적용", exact: true }).click();
    await expect(units).toHaveCount(0);
    await dialog.getByRole("button", { name: "단원 설정", exact: true }).click();
    await expect(unitInput).toHaveValue("");
    await saveUnits.click();
    await expect(unitInput).toBeHidden();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toBeHidden();
    await revealScoreManagement(page);
    await entry.click();
    await expect(frame.locator(".item-table tbody tr")).toHaveCount(20);
    await expect(units).toHaveCount(0);
  });


  for (const width of [1366, 390]) {
    test(`@assessment-report-provisional ${width}px 미확정 시험은 점수·평균·문항 분석으로 확정 표시하지 않는다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await installApi(page, { provisionalExam: true });
      await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      const tools = page.getByRole("button", { name: "성적 도구", exact: true });
      await expect(tools).toBeVisible();
      await page.setViewportSize({ width, height: 900 });
      await revealScoreManagement(page);
      await tools.click();
      const menu = page.getByRole("menu", { name: "성적 도구", exact: true });
      await menu.getByRole("menuitem", { name: /^개인 성적표/ }).click();
      const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
      const assessment = frame.locator(".assessment-row").filter({ has: frame.getByText("방정식 단원평가", { exact: true }) });
      await expect(assessment.locator(".status")).toHaveText("채점 확인 중");
      await expect(assessment.locator(".assessment-score")).toHaveText("- / 100");
      await expect(assessment.locator(".assessment-title")).not.toContainText("객관");
      await expect(frame.locator(".session-fact").filter({ hasText: "시험 평균" })).toHaveText("시험 평균-");
      await expect(frame.locator(".session-fact").filter({ hasText: "시험 총점" })).toHaveText("시험 총점- / 100집계 중 · 0/1개 입력");
      await expect(frame.getByRole("heading", { name: "현재 시험 문항별 득점", exact: true })).toHaveCount(0);
      await expect(frame.locator(".coaching-box")).toContainText("채점 확인 중인 시험이 1건");
      if (width === 390) {
        const pending = frame.locator(".session-fact--total small");
        expect(await pending.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(10);
        expect(await frame.locator(".session-fact--total").evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth))).toBe(true);
      }
      await assessment.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`report-provisional-${width}.png`), animations: "disabled" });
    });
  }

  for (const [totalState, expected] of [
    ["zero", "0 / 100"],
    ["pending", "- / 100집계 중 · 0/1개 입력"],
    ["none", "합산 없음"],
  ] as const) {
    test(`@assessment-report-total ${totalState} 총점은 미입력·0점·합산 없음이 구분된다`, async ({ page }) => {
      await installApi(page, { totalState });
      await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
      const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
      for (const label of ["시험 총점", "과제 총점"]) {
        const fact = frame.locator(".session-fact").filter({ hasText: label });
        await expect(fact).toHaveText(`${label}${expected}`);
        await expect(fact.locator("small")).toHaveCount(totalState === "pending" ? 1 : 0);
      }
    });
  }

  for (const width of [1366, 390]) {
    test(`@assessment-homework-report ${width}px 합불 과제와 선택 총점이 미리보기·PDF에서 구분된다`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, { homeworkModes: true });
      await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "개인 성적표", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
      const assessment = (title: string) => frame.locator(".assessment-row").filter({ has: frame.getByText(title, { exact: true }) });
      await expect(assessment("준비물 확인").locator(".assessment-score")).toHaveText("통과 (O)");
      await expect(assessment("풀이 설명").locator(".assessment-score")).toHaveText("미통과 (X)");
      await expect(assessment("오답 확인").locator(".assessment-score")).toHaveText("미입력");
      await expect(assessment("학습일지").locator(".assessment-score")).toHaveText("미제출");
      await expect(assessment("방정식 오답 과제").locator(".assessment-score")).toHaveText("25 / 50");
      await expect(frame.locator(".session-fact").filter({ hasText: "과제 평균" })).toHaveText("과제 평균50%");
      await expect(frame.locator(".session-fact").filter({ hasText: "시험 총점" })).toHaveText("시험 총점82 / 100");
      await expect(frame.locator(".session-fact").filter({ hasText: "과제 총점" })).toHaveText("과제 총점25 / 50");
      await expect(frame.locator(".student-report-page")).toHaveCount(2);
      expect(await frame.locator(".student-report-page").evaluateAll((pages) => pages.every((reportPage) => {
        const footer = reportPage.querySelector(".report-footer")!.getBoundingClientRect();
        return Array.from(reportPage.children).filter((child) => !child.classList.contains("report-footer"))
          .every((child) => child.getBoundingClientRect().bottom <= footer.top + 2);
      }))).toBe(true);
      await frame.locator(".student-report-page").first().screenshot({ path: testInfo.outputPath(`homework-modes-${width}.png`), animations: "disabled" });
      if (width === 390) {
        await frame.locator(".assessment-list").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath("homework-modes-mobile-assessments.png"), animations: "disabled" });
        await frame.locator(".session-summary").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath("homework-modes-mobile-totals.png"), animations: "disabled" });
      }
      if (width === 1366) {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
        ]);
        const output = testInfo.outputPath("homework-modes.pdf");
        await download.saveAs(output);
        const pdfBytes = await readFile(output);
        const pdf = await PDFDocument.load(pdfBytes);
        expect(pdf.getPageCount()).toBe(2);
        const pageImages = extractJpegImages(pdfBytes);
        expect(pageImages.length).toBeGreaterThanOrEqual(2);
        await writeFile(testInfo.outputPath("homework-modes-export-page1.jpg"), pageImages[0]);
      }
    });
  }

  test("최신 성적 재조회가 실패하면 오래된 성적표를 열지 않는다", async ({ page }) => {
    await installApi(page);
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });
    await revealScoreManagement(page);
    const reportButton = page.getByRole("button", { name: "개인 성적표", exact: true });
    await expect(reportButton).toBeVisible({ timeout: 30_000 });
    await page.route((url) => url.pathname.endsWith(`/results/admin/sessions/${SESSION_ID}/scores/`), async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await reportButton.click();
    await expect(page.getByText("최신 성적을 불러오지 못했습니다. 다시 시도해 주세요.")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("최신 200건 밖의 식별 실패 OMR을 출력 전에 드러내고 검토 화면으로 안내한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installApi(page, { omrIssue: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "commit", timeout: 30_000 });
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toContainText("OMR 1건을 먼저 확인해 주세요.");
    await expect(dialog.getByRole("alert")).toContainText("미식별 스캔 #9001");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF" })).toBeDisabled();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByRole("button", { name: "시험 OMR 검토로 이동" }).click();
    await expect(page).toHaveURL(/exams\?examId=3101/);
    await expect(page).toHaveURL(/reviewSubmissionId=9001/);
  });

  test("미해결 OMR 조회 실패 시 출력이 잠기고 다시 확인할 수 있다", async ({ page }) => {
    await installApi(page, { omrIssueQueryFailure: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toContainText("OMR 검토 현황을 불러오지 못했습니다.");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "다시 확인" })).toBeVisible();
  });

  test("미해결 OMR 목록이 일부만 오면 정상으로 간주하지 않는다", async ({ page }) => {
    await installApi(page, { omrIssueQueryPartial: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "commit", timeout: 30_000 });
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toContainText("OMR 검토 현황을 불러오지 못했습니다.");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF" })).toBeDisabled();
  });

  test("미식별 답안을 처리한 뒤 다시 열면 성적표 출력을 복구한다", async ({ page }) => {
    const api = await installApi(page, { omrIssue: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "commit", timeout: 30_000 });
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF" })).toBeDisabled();
    api.resolveOmrIssue();
    await page.reload({ waitUntil: "commit", timeout: 30_000 });
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "개인 성적표 PDF" })).toBeEnabled();
  });

  test("다른 학생의 OMR 검토 건은 선택한 학생의 성적표를 막지 않는다", async ({ page }) => {
    await installApi(page, { omrIssue: true, omrIssueEnrollmentId: 9102 });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF" })).toBeEnabled();
    await expect(dialog.getByText("OMR 1건을 먼저 확인해 주세요.")).toHaveCount(0);
  });

  test("학생 전환, 1·2쪽 미리보기, 단일·다중 PDF 다운로드", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    const apiTracker = await installApi(page);
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });

    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "개인 성적표", exact: true })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "개인 성적표", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("개인 성적표", { exact: true })).toBeVisible();
    await expect(dialog.locator(".student-score-report-students")).toHaveCount(0);
    const firstFrame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    await expect(firstFrame.locator(".student-report-page")).toHaveCount(2);
    await expect(firstFrame.locator("h1")).toHaveText("김서윤");
    await expect(firstFrame.locator("body")).toContainText("중등 수학 심화");
    await expect(firstFrame.getByText("최근 3회 학습 흐름", { exact: true })).toBeVisible();
    await expect(firstFrame.locator(".trend-round")).toHaveText(["1회차", "2회차", "3회차"]);
    await expect(firstFrame.locator(".trend-date")).toHaveText(["07.10", "07.11", "07.12"]);
    await expect(firstFrame.locator(".report-topline").first()).toHaveCSS("background-color", "rgb(37, 99, 235)");
    await expect(firstFrame.locator(".report-brand-logo").first()).toHaveAttribute("src", "/tenants/hakwonplus/icon.png");
    await expect(firstFrame.locator(".assessment-table-head")).toContainText("현재 평가");
    await expect(firstFrame.locator(".assessment-table-head")).toHaveCSS("background-color", "rgb(234, 242, 255)");
    await expect(firstFrame.locator(".assessment-title").first()).toContainText("객관 62점");
    await expect(firstFrame.locator(".assessment-title strong").first()).toHaveCSS("white-space", "normal");
    await expect(firstFrame.locator("body")).not.toContainText("9101");
    await expect(firstFrame.locator(".item-table")).toContainText("1번");
    await expect(firstFrame.locator("body")).not.toContainText("4928");
    await expect(firstFrame.locator(".report-footer")).toContainText(["1 / 2", "2 / 2"]);
    await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();

    const secondGradesResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith("/results/admin/student-grades/")
        && url.searchParams.get("student_id") === "7002";
    });
    await dialog.getByRole("combobox", { name: "성적표 학생 선택" }).selectOption("9102");
    await secondGradesResponse;
    const secondFrame = page.frameLocator('iframe[title="박도윤 개인 성적표 미리보기"]');
    await expect(secondFrame.locator("h1")).toHaveText("박도윤");
    await expect(secondFrame.locator(".flow-metric").first()).toContainText("64%");
    await expect(secondFrame.locator("body")).not.toContainText("김서윤");

    await dialog.getByRole("button", { name: "요약 1쪽" }).click();
    await expect(secondFrame.locator(".student-report-page")).toHaveCount(1);
    await expect(secondFrame.locator(".report-footer")).toContainText("1 / 1");
    await dialog.getByRole("button", { name: "상세 2쪽" }).click();
    await expect(secondFrame.locator(".student-report-page")).toHaveCount(2);
    await page.screenshot({
      path: testInfo.outputPath("individual-score-report-preview.png"),
      fullPage: false,
    });
    await secondFrame.locator('[data-page="1"]').screenshot({
      path: testInfo.outputPath("individual-score-report-page-1.png"),
    });
    await secondFrame.locator('[data-page="2"]').screenshot({
      path: testInfo.outputPath("individual-score-report-page-2.png"),
    });

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 90_000 }),
      dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
    ]);
    expect(download.suggestedFilename()).toContain("박도윤");
    const outputPath = testInfo.outputPath("student-score-report.pdf");
    await download.saveAs(outputPath);
    const pdfBytes = await readFile(path.resolve(outputPath));
    expect(pdfBytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBe(2);
    expect(pdfBytes.byteLength).toBeLessThan(2_000_000);

    await dialog.getByRole("button", { name: "여러 명 출력" }).click();
    const students = dialog.getByRole("complementary", { name: "출력할 학생" });
    await students.getByRole("button", { name: "이전 학생" }).click();
    await expect(firstFrame.locator("h1")).toHaveText("김서윤");
    await expect(dialog.getByText(/김서윤 학생은 출력 대상에서 제외/)).toBeVisible();
    await expect(students.getByRole("checkbox", { name: "박도윤 성적표 출력 선택" })).toBeChecked();
    await expect(students.getByRole("checkbox", { name: "김서윤 성적표 출력 선택" })).not.toBeChecked();
    const reportSearch = students.getByRole("searchbox", { name: "성적표 학생 검색" });
    await reportSearch.fill("김서윤");
    await expect(students.getByRole("button", { name: "다음 학생" })).toBeDisabled();
    await expect(students.getByText("검색 결과 밖의 1명도 출력 대상입니다.")).toBeVisible();
    await students.getByRole("button", { name: "검색 결과 1명만 선택" }).click();
    await expect(students.getByRole("checkbox", { name: "김서윤 성적표 출력 선택" })).toBeChecked();
    await expect(dialog.getByText(/김서윤 출력 · 상세/)).toBeVisible();
    await students.getByRole("button", { name: "전체 2명 선택" }).click();
    await reportSearch.clear();
    await expect(students.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await dialog.getByRole("checkbox", { name: "김서윤 성적표 출력 선택" }).uncheck();
    await dialog.getByRole("checkbox", { name: "김서윤 성적표 출력 선택" }).check();
    const [batchDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 120_000 }),
      dialog.getByRole("button", { name: "2명 성적표 PDF 다운로드" }).click(),
    ]);
    expect(batchDownload.suggestedFilename()).toContain("2명");
    const batchOutputPath = testInfo.outputPath("student-score-report-2-students.pdf");
    await batchDownload.saveAs(batchOutputPath);
    const batchPdfBytes = await readFile(path.resolve(batchOutputPath));
    const batchPdf = await PDFDocument.load(batchPdfBytes);
    expect(batchPdf.getPageCount()).toBe(4);
    expect(batchPdfBytes.byteLength).toBeLessThan(4_000_000);

    const separateFiles = dialog.getByRole("checkbox", { name: "학생별 PDF로 분리 (ZIP)" });
    await separateFiles.check();
    const [archive] = await Promise.all([
      page.waitForEvent("download", { timeout: 90_000 }),
      dialog.getByRole("button", { name: "2명 성적표 ZIP 다운로드" }).click(),
    ]);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await readFile(await archive.path() as string));
    const names = Object.keys(zip.files);
    expect(names).toEqual(["01_김서윤_개인성적표.pdf", "02_박도윤_개인성적표.pdf"]);
    for (const name of names) {
      const bytes = await zip.files[name].async("uint8array");
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
    }
    await separateFiles.uncheck();

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(dialog.locator(".student-score-report-students")).toBeVisible();
    expect(await dialog.locator(".student-score-report-preview__scroll").evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1
    )).toBe(true);
    expect(await dialog.locator(".student-score-report-data-state").evaluate((element) =>
      element.getBoundingClientRect().height
    )).toBeLessThan(30);
    await page.screenshot({
      path: testInfo.outputPath("individual-score-report-preview-1100.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 780, height: 760 });
    const scrollRegion = dialog.getByRole("region", { name: "성적표 미리보기" });
    await expect.poll(() => scrollRegion.evaluate((element) => {
      const paper = element.querySelector("iframe")!;
      return element.scrollWidth === element.clientWidth
        && Math.abs(paper.getBoundingClientRect().width - paper.parentElement!.clientWidth) < 2
        && element.scrollHeight > element.clientHeight;
    })).toBe(true);
    await scrollRegion.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(dialog.getByText("개인 성적표", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "2명 성적표 PDF 다운로드" })).toBeInViewport({ ratio: 1 });

    const requestCountBeforeReopen = apiTracker.getStudentGradesRequestCount();
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toBeHidden();
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();
    await expect.poll(() => apiTracker.getStudentGradesRequestCount()).toBeGreaterThan(requestCountBeforeReopen);
    await expect(page.getByRole("dialog").getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
  });

  test("390px 모바일에서 학생 전환과 읽기용 재배치", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const apiTracker = await installApi(page, { studentGradesUnavailable: true });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });

    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("status").filter({ hasText: "누적 성적 조회 실패" })).toBeVisible();
    apiTracker.restoreStudentGrades();
    await dialog.getByRole("button", { name: "다시 불러오기" }).click();
    await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
    const mobileStudentSelect = dialog.getByRole("combobox", { name: "성적표 학생 선택" });
    await expect(mobileStudentSelect).toBeVisible();
    const students = dialog.getByRole("complementary", { name: "출력할 학생" });
    await expect(students).toBeHidden();
    await page.setViewportSize({ width: 390, height: 568 });
    await dialog.getByRole("button", { name: "여러 명 출력" }).click();
    await expect(students).toBeVisible();
    const search = students.getByRole("searchbox", { name: "성적표 학생 검색" });
    await search.fill("없는 학생");
    await expect(students.getByRole("button", { name: "검색 결과 0명만 선택" })).toBeDisabled();
    await expect(students.getByRole("button", { name: "다음 학생" })).toBeDisabled();
    await search.fill("박도윤");
    await expect(students.getByText("검색 결과 밖의 1명도 출력 대상입니다.")).toBeVisible();
    await expect(students.getByRole("button", { name: "검색 결과 1명만 선택" })).toBeEnabled();
    expect(await students.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await students.getByRole("checkbox", { name: "박도윤 성적표 출력 선택" }).check();
    await expect(dialog.getByRole("button", { name: "2명 성적표 PDF 다운로드" })).toBeInViewport({ ratio: 1 });
    await students.getByRole("checkbox", { name: "박도윤 성적표 출력 선택" }).uncheck();
    await dialog.getByRole("button", { name: "학생 목록 닫기" }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    await expect(frame.locator(".student-report-page")).toHaveCount(2);
    await expect(frame.locator(".current-grid")).toHaveCSS("grid-template-columns", /^\d+(?:\.\d+)?px$/);
    await expect(frame.locator(".history-table thead")).toBeHidden();
    expect(await frame.locator("html").evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1
    )).toBe(true);
    expect(await frame.locator(".student-report-page").first().evaluate((element) =>
      element.scrollWidth <= element.clientWidth + 1
    )).toBe(true);

    await mobileStudentSelect.selectOption("9102");
    const secondFrame = page.frameLocator('iframe[title="박도윤 개인 성적표 미리보기"]');
    await expect(secondFrame.locator("h1")).toHaveText("박도윤");
    await expect(secondFrame.locator(".flow-metric").first()).toContainText("64%");
    await expect(dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("individual-score-report-preview-390.png"),
      fullPage: false,
    });
    await secondFrame.locator('[data-page="1"]').screenshot({
      path: testInfo.outputPath("individual-score-report-mobile-page-1.png"),
    });
    await secondFrame.locator('[data-page="2"]').screenshot({
      path: testInfo.outputPath("individual-score-report-mobile-page-2.png"),
    });
    await dialog.locator(".student-score-report-preview__scroll").evaluate((element) => {
      element.scrollTo({ top: 0 });
    });
  });

  test("긴 한국어·16문항은 3쪽으로 분리하고 밝은 브랜드색 대비를 보장", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await installApi(page, { denseReport: true, primaryColor: "#f97316" });
    const baseUrl = getBaseUrl("admin");
    await page.goto(`${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`, { waitUntil: "load" });

    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "성적 도구" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /개인 성적표/ }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "상세 3쪽" })).toBeVisible();
    const frame = page.frameLocator('iframe[title="김서윤 개인 성적표 미리보기"]');
    await expect(frame.locator(".student-report-page")).toHaveCount(3);
    await expect(frame.locator(".report-topline").first()).toHaveCSS("background-color", "rgb(249, 115, 22)");
    await expect(frame.locator(".report-topline").first()).toHaveCSS("color", "rgb(23, 32, 51)");
    await expect(dialog.getByRole("button", { name: "상세 3쪽" })).toHaveCSS("color", "rgb(23, 32, 51)");

    const pageFits = await frame.locator(".student-report-page").evaluateAll((pages) => pages.map((page) => {
      const footer = page.querySelector<HTMLElement>(".report-footer");
      const content = Array.from(page.querySelectorAll<HTMLElement>(":scope > :not(.report-footer)"));
      const contentBottom = content.reduce(
        (bottom, child) => Math.max(bottom, child.getBoundingClientRect().bottom),
        0,
      );
      return footer
        ? page.scrollWidth <= page.clientWidth + 1
          && page.scrollHeight <= page.clientHeight + 1
          && contentBottom <= footer.getBoundingClientRect().top + 1
        : false;
    }));
    expect(pageFits).toEqual([true, true, true]);
    await expect(frame.locator('[data-page="2"] .item-table')).toHaveCount(0);
    await expect(frame.locator('[data-page="3"] .item-table tbody tr')).toHaveCount(16);
    expect(await frame.locator('[data-page="2"] .history-table th').evaluateAll((headers) =>
      headers.every((header) => {
        const range = document.createRange();
        range.selectNodeContents(header);
        const fontSize = Number.parseFloat(getComputedStyle(header).fontSize);
        return range.getBoundingClientRect().height <= fontSize * 1.6;
      })
    )).toBe(true);
    expect(await frame.locator('[data-page="3"] .detail-grid .section-heading h2').first().evaluate((heading) => {
      const range = document.createRange();
      range.selectNodeContents(heading);
      const fontSize = Number.parseFloat(getComputedStyle(heading).fontSize);
      return range.getBoundingClientRect().height <= fontSize * 1.6;
    })).toBe(true);

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 90_000 }),
      dialog.getByRole("button", { name: "개인 성적표 PDF 다운로드" }).click(),
    ]);
    const outputPath = testInfo.outputPath("student-score-report-dense.pdf");
    await download.saveAs(outputPath);
    const pdfBytes = await readFile(path.resolve(outputPath));
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdfBytes.byteLength).toBeLessThan(3_000_000);
    const pageImages = extractJpegImages(pdfBytes);
    expect(pageImages).toHaveLength(3);
    for (const pageImage of pageImages) {
      const [red, green, blue] = await sampleJpegPixel(page, pageImage, 0.5, 0.025);
      expect(Math.abs(red - 249)).toBeLessThanOrEqual(18);
      expect(Math.abs(green - 115)).toBeLessThanOrEqual(18);
      expect(Math.abs(blue - 22)).toBeLessThanOrEqual(18);
    }
    await page.screenshot({
      path: testInfo.outputPath("individual-score-report-dense-preview.png"),
      fullPage: false,
    });
  });
});

test.describe("교사용 전체 성적표", () => {
  test("@teacher-total-assignment 미배정 학생은 총점 완료 인원의 분모에서 제외한다", async ({ page }) => {
    await installApi(page, { homeworkModes: true, teacherMixedAssignments: true });
    await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /성적표 출력/ }).click();
    await expect(page.getByRole("dialog", { name: "성적표 미리보기", exact: true })).toBeVisible();
    const frame = page.frameLocator('iframe[title="성적표 미리보기"]');
    const unassigned = frame.locator("tbody tr:not(.summary-row)").filter({ hasText: "박도윤" });
    await expect(unassigned.locator('[data-total-kind="exam"]')).toHaveText("합산 없음");
    await expect(unassigned.locator('[data-total-kind="homework"]')).toHaveText("합산 없음");
    await expect(frame.locator(".summary-row .total-cell")).toHaveText(["완료 1/1", "완료 1/1"]);
  });

  for (const width of [1366, 390]) {
    test(`@teacher-assessment-pdf ${width}px 합불·미확정·서버 총점을 전체 성적표에 구분한다`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 900 });
      await installApi(page, { homeworkModes: true, provisionalExam: true, teacherUnassigned: true });
      await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "성적 도구" }).click();
      await page.getByRole("menuitem", { name: /성적표 출력/ }).click();
      const dialog = page.getByRole("dialog", { name: "성적표 미리보기" });
      await expect(page.getByRole("dialog", { name: "성적표 미리보기", exact: true })).toBeVisible();
      const viewport = dialog.locator(".score-print-preview__viewport");
      const zoom = dialog.getByRole("combobox", { name: "성적표 미리보기 배율" });
      await expect(zoom).toHaveValue("fit");
      await expect.poll(() => viewport.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      const frame = page.frameLocator('iframe[title="성적표 미리보기"]');
      const row = frame.locator("tbody tr:not(.summary-row)").filter({ hasText: "김서윤" });
      await expect(row).toContainText("통과 (O)");
      await expect(row).toContainText("미통과 (X)");
      await expect(row).toContainText("미입력");
      await expect(row).toContainText("미제출");
      await expect(row).toContainText("미배정");
      await expect(row).toContainText("채점 확인 중");
      await expect(row.locator('[data-total-kind="exam"]')).toContainText("집계 중 · 0/1");
      await expect(row.locator('[data-total-kind="homework"]')).toHaveText("25 / 50");
      await expect(frame.locator('.summary-row [data-homework-id="4102"]')).toContainText("통과 2/2");
      await expect(frame.locator('.summary-row [data-exam-id="3101"]')).toHaveText("-");
      await expect(frame.locator('.summary-row [data-exam-pass-id="3101"]')).toHaveText("0/0");
      await expect(frame.locator(".summary-metric").filter({ hasText: "최종 통과" })).toContainText("0명");
      const pages = frame.locator(".score-report-page");
      await expect(pages).toHaveCount(1);
      expect(await pages.evaluateAll(nodes => nodes.every(node => node.scrollHeight <= node.clientHeight + 2 && node.scrollWidth <= node.clientWidth + 2))).toBe(true);
      await pages.first().screenshot({ path: testInfo.outputPath(`teacher-mixed-${width}.png`), animations: "disabled" });
      await page.screenshot({ path: testInfo.outputPath(`teacher-preview-fit-${width}.png`), animations: "disabled" });
      if (width === 390) {
        await expect(dialog.getByRole("button", { name: "PDF 다운로드", exact: true })).toBeInViewport();
        await expect(dialog.getByRole("button", { name: "닫기", exact: true })).toBeInViewport();
        await zoom.selectOption("actual");
        await expect.poll(() => viewport.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
        await viewport.evaluate(node => { node.scrollLeft = node.scrollWidth - node.clientWidth; });
        await expect.poll(() => viewport.evaluate(node => node.scrollLeft > 0)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath("teacher-mixed-mobile-right.png"), animations: "disabled" });
        await zoom.selectOption("fit");
        await expect.poll(() => viewport.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await page.setViewportSize({ width: 1366, height: 900 });
        await expect.poll(() => viewport.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await page.setViewportSize({ width: 390, height: 900 });
        await expect.poll(() => viewport.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      }
      if (width === 1366) {
        const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "PDF 다운로드", exact: true }).click()]);
        const output = testInfo.outputPath("teacher-mixed.pdf");
        await download.saveAs(output);
        const bytes = await readFile(output);
        expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
        // The teacher exporter embeds PNG pages; JPEG byte scanning would
        // produce false image artifacts from compressed streams.
      }
    });
  }

  for (const state of ["zero", "pending", "none", "partial"] as const) {
    test(`@teacher-total-state ${state} 서버 총점을 새로 계산하지 않고 구분한다`, async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await installApi(page, state === "partial" ? { teacherPartialTotals: true } : { totalState: state });
      await page.goto(`${getBaseUrl("admin")}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await revealScoreManagement(page);
      await page.getByRole("button", { name: "성적 도구" }).click();
      await page.getByRole("menuitem", { name: /성적표 출력/ }).click();
      await expect(page.getByRole("dialog", { name: "성적표 미리보기", exact: true })).toBeVisible();
      const frame = page.frameLocator('iframe[title="성적표 미리보기"]');
      const row = frame.locator("tbody tr:not(.summary-row)").filter({ hasText: "김서윤" });
      const examTotal = row.locator('[data-total-kind="exam"]');
      if (state === "zero") await expect(examTotal).toHaveText("0 / 100");
      else if (state === "none") await expect(examTotal).toHaveText("합산 없음");
      else if (state === "partial") {
        await expect(examTotal).toContainText("82.25 / 200.25");
        await expect(examTotal).toContainText("집계 중 · 1/2");
        expect(await row.locator("td").evaluateAll(cells => cells.flatMap(cell => cell.hasAttribute("data-exam-id")
          ? [`exam:${cell.getAttribute("data-exam-id")}`] : cell.getAttribute("data-total-kind") === "exam" ? ["total:exam"] : []))).toEqual(["exam:3103", "exam:3101", "exam:3102", "total:exam"]);
      } else {
        await expect(examTotal).toContainText("- / 100");
        await expect(examTotal).toContainText("집계 중 · 0/1");
      }
      if (state !== "partial") await expect(row.locator('[data-total-kind="homework"]')).toHaveText(await examTotal.textContent() ?? "");
    });
  }

  test("브랜드 로고와 긴 학생 목록을 A4 가로 여러 쪽에 맞춰 다운로드", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await installApi(page, { primaryColor: "#0f766e", scoreRowCount: 25 });
    const baseUrl = getBaseUrl("admin");
    await page.goto(
      `${baseUrl}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "load" },
    );

    await revealScoreManagement(page);
    await page.getByRole("button", { name: "성적 도구" }).click();
    await page.getByRole("menuitem", { name: /성적표 출력/ }).click();

    const dialog = page.getByRole("dialog", { name: "성적표 미리보기" });
    await expect(dialog.getByText("25명 · A4 가로 3쪽", { exact: true })).toBeVisible();
    const frame = page.frameLocator('iframe[title="성적표 미리보기"]');
    await expect(frame.locator(".score-report-page")).toHaveCount(3);
    await expect(frame.locator(".report-brand-logo").first()).toHaveAttribute(
      "src",
      "/tenants/hakwonplus/icon.png",
    );
    await expect(frame.locator(".report-topline").first()).toHaveCSS(
      "background-color",
      "rgb(15, 118, 110)",
    );
    await expect(frame.locator("tbody tr:not(.summary-row)")).toHaveCount(25);
    const pageFits = await frame.locator(".score-report-page").evaluateAll((pages) =>
      pages.map((reportPage) =>
        reportPage.scrollHeight <= reportPage.clientHeight + 2
        && reportPage.scrollWidth <= reportPage.clientWidth + 2
      ),
    );
    expect(pageFits).toEqual([true, true, true]);
    await frame.locator(".score-report-page").first().screenshot({
      path: testInfo.outputPath("teacher-score-report-page-1.png"),
    });

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 120_000 }),
      dialog.getByRole("button", { name: "PDF 다운로드" }).click(),
    ]);
    const outputPath = testInfo.outputPath("teacher-score-report.pdf");
    await download.saveAs(outputPath);
    const pdfBytes = await readFile(path.resolve(outputPath));
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBe(3);
    expect(pdfBytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(pdfBytes.byteLength).toBeLessThan(2_000_000);
  });
});
