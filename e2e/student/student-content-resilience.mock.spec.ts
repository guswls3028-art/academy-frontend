import { expect, test, type Locator, type Page } from "../fixtures/strictTest";
import { verifyStudentHomeGuide } from "../helpers/studentHomeGuide";
import { openStudentLearningFromHome, verifyStudentLearningSummary } from "../helpers/studentLearningSummary";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { assertReleaseRequestSafe } from "../helpers/releaseApiBoundary";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";
const IS_LOCAL_BASE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE);
const matchesSessionsApi = (url: URL) => url.pathname === "/api/v1/student/sessions/me/";
const matchesGradesApi = (url: URL) => url.pathname === "/api/v1/student/grades/";

function fakeJwt(): string {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
  })).toString("base64url");
  return `e30.${payload}.student-content`;
}

function emptyGrades(examId?: number) {
  return {
    exams: examId == null ? [] : [{
      exam_id: examId,
      enrollment_id: 301,
      title: "공통 진단평가",
      total_score: 80,
      max_score: 100,
      is_pass: true,
      achievement: "PASS",
      meta_status: null,
      session_title: "1차시",
      lecture_title: "수학",
      submitted_at: new Date().toISOString(),
    }],
    homeworks: [],
    exam_trend: [],
    exam_summary: {
      scored_count: examId == null ? 0 : 1,
      average_score_pct: examId == null ? null : 80,
      latest_score_pct: examId == null ? null : 80,
      change_pct_points: null,
      best_score_pct: examId == null ? null : 80,
    },
  };
}

function escapedHtml(text: string, tag = "span"): string {
  return `&amp;amp;lt;${tag} style=&amp;amp;quot;color: red&amp;amp;quot;&amp;amp;gt;${text}&amp;amp;lt;/${tag}&amp;amp;gt;`;
}

async function assertNoRenderedHtmlLeak(page: Page) {
  const leakPattern = /<\/?(?:p|div|span|strong|em|table|tr|td|h[1-6])\b|&(?:amp;)*(?:lt|gt);/i;
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toMatch(leakPattern);
  const attributeLeaks = await page.locator("[aria-label], [title], [alt], [placeholder]").evaluateAll((elements) => (
    elements.flatMap((element) => ["aria-label", "title", "alt", "placeholder"].map((attribute) => ({
      attribute,
      value: element.getAttribute(attribute) ?? "",
    }))).filter(({ value }) => /<\/?(?:p|div|span|strong|em|table|tr|td|h[1-6])\b|&(?:amp;)*(?:lt|gt);/i.test(value))
  ));
  expect(attributeLeaks).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

async function installStudentApi(
  page: Page,
  options: {
    programTenantCode?: string;
    learningFeatures?: boolean;
    profileId?: () => number;
    examId?: number;
    legacyHtml?: boolean;
    sameIdClinic?: boolean;
    weeklySchedule?: boolean;
    failDataRequests?: boolean;
    lectureNotices?: boolean;
    parentReadOnly?: boolean;
    parentDashboard?: boolean;
    imageNotice?: boolean;
    imageDeliveryFailure?: boolean;
    notificationClinic?: "retry-success" | "failure";
    failProfile?: boolean;
    pendingSubmittedExam?: boolean;
    completedFollowupExam?: "retest" | "correction";
    pendingTodoSubmission?: () => boolean;
  } = {},
) {
  let firstImageAttempts = 0;
  let firstImageAvailable = false;
  let rejectFirstImageRequest: (() => void) | undefined;
  const firstImageFailureGate = new Promise<void>((resolve) => {
    rejectFirstImageRequest = resolve;
  });
  let notificationClinicAttempts = 0;
  let allowNotificationClinicRetry: (() => void) | undefined;
  const notificationClinicRetryGate = new Promise<void>((resolve) => {
    allowNotificationClinicRetry = resolve;
  });
  await page.addInitScript(({ token }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "student-content-refresh");
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, { token: fakeJwt() });

  if (options.imageDeliveryFailure) {
    await page.route("**/mock/broken-image-701.png", async (route) => {
      await route.fulfill({ status: 403, body: "" });
    });
  }

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const profileId = options.profileId?.() ?? 11;

    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith("/core/program/")) {
      await route.fulfill({ json: {
        tenantCode: options.programTenantCode ?? "hakwonplus",
        learning_features_enabled: options.learningFeatures,
        display_name: options.legacyHtml ? escapedHtml("학원플러스", "strong") : "학원플러스",
        is_active: true,
        ui_config: options.legacyHtml ? { login_title: escapedHtml("학원플러스", "span") } : {},
        feature_flags: options.completedFollowupExam === "correction"
          ? { assessment_status_display: "wrong_completion" } : {},
      } });
      return;
    }
    if (path.endsWith("/core/me/")) {
      await route.fulfill({ json: {
        id: profileId,
        username: `student-${profileId}`,
        name: options.legacyHtml ? escapedHtml("학생 이름", "strong") : `학생 ${profileId}`,
        is_staff: false,
        is_superuser: false,
        tenantRole: options.parentDashboard ? "parent" : "student",
        linkedStudents: options.parentDashboard ? [{ id: 11, name: "학생 11" }] : [],
      } });
      return;
    }
    if (path.endsWith("/community/review-chat/rooms/")) return route.fulfill({ json: { rooms: [] } });
    if (options.failDataRequests) {
      await route.fulfill({ status: 503, json: { detail: "temporary student API failure" } });
      return;
    }
    if (path.endsWith("/results/parent/assessment-comments/")) {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (path.endsWith("/student/me/")) {
      if (options.failProfile) {
        await route.fulfill({ status: 503, json: { detail: "profile failure" } });
        return;
      }
      await route.fulfill({ json: {
        id: profileId,
        username: `student-${profileId}`,
        name: options.legacyHtml ? escapedHtml("학생 이름", "strong") : `학생 ${profileId}`,
        displayName: options.legacyHtml ? escapedHtml("학생 이름", "span") : `학생 ${profileId}`,
        is_student: true,
        isParentReadOnly: options.parentReadOnly ?? false,
      } });
      return;
    }
    if (path.endsWith("/clinic/participants/") && options.notificationClinic) {
      notificationClinicAttempts += 1;
      if (options.notificationClinic === "failure" || notificationClinicAttempts === 1) {
        await route.fulfill({ status: 503, json: { detail: "notification failure" } });
        return;
      }
      await notificationClinicRetryGate;
      await route.fulfill({ json: [] });
      return;
    }
    if (path.endsWith("/student/dashboard/")) {
      await route.fulfill({ json: options.legacyHtml ? {
        notices: [{ id: 81, title: escapedHtml("이번 주 안내", "strong"), created_at: "2026-08-03T09:00:00+09:00", is_urgent: true }],
        today_sessions: [
          { id: 24, title: escapedHtml("정규 수업", "p"), date: "2026-08-03", status: "OPEN", type: "session", start_time: "18:00:00" },
          ...(options.sameIdClinic ? [{ id: 24, title: "오답 보강", date: "2026-08-03", status: "OPEN", type: "clinic", start_time: "19:00:00" }] : []),
          ...(options.weeklySchedule ? [
            { id: 25, title: "늦은 수업", date: "2026-08-03", type: "session", start_time: "20:00:00" },
            { id: -1, title: "어법 보강", date: "2026-08-03", status: "대기 중", type: "clinic", start_time: "17:00:00" },
            { id: -2, title: "독해 보강", date: "2026-08-03", status: "예약됨", type: "clinic", start_time: "19:00:00" },
          ] : []),
        ],
        badges: {},
        tenant_info: { name: escapedHtml("학원플러스", "span"), phone: "02-0000-0000", headquarters_phone: "02-0000-0000", academies: [] },
      } : { notices: [], today_sessions: [], badges: {}, tenant_info: null } });
      return;
    }
    if (path.endsWith("/student/sessions/me/")) {
      await route.fulfill({ json: options.legacyHtml ? [{
        id: 24,
        title: escapedHtml("정규 수업", "p"),
        date: "2026-08-03",
        status: "OPEN",
        type: "session",
        start_time: "18:00:00",
      }] : [] });
      return;
    }
    if (path.endsWith("/student/sessions/24/")) {
      await route.fulfill({ json: {
        id: 24,
        title: options.legacyHtml ? escapedHtml("정규 수업", "p") : "정규 수업",
        date: "2026-08-03",
        status: "OPEN",
        type: "session",
        start_time: "18:00:00",
      } });
      return;
    }
    if (path.endsWith("/student/attendance/summary/")) {
      await route.fulfill({ json: options.legacyHtml ? {
        summary: { total: 1, present: 1, absent: 0, late: 0, early_leave: 0, runaway: 0 },
        recent: [{ session_id: 24, lecture_title: escapedHtml("수학 강의", "strong"), session_title: escapedHtml("정규 수업", "p"), date: "2026-08-03", status: "PRESENT" }],
      } : { summary: { total: 0, present: 0, absent: 0, late: 0, early_leave: 0, runaway: 0 }, recent: [] } });
      return;
    }
    if (path.endsWith("/student/exams/")) {
      if (options.pendingSubmittedExam) {
        await route.fulfill({ json: { items: [
          { title: "아직 제출하지 않은 시험", attempt_count: 0 },
          { title: "제출한 온라인 시험", attempt_count: 1, submission_pending: true },
          { title: "처리가 실패한 시험", attempt_count: 1, submission_pending: false },
          { title: "채점 완료 시험", attempt_count: 1, has_result: true,
            pass_score: options.completedFollowupExam === "retest" ? 70 : 50 },
        ].map((exam, index) => ({
          id: 501 + index,
          open_at: new Date().toISOString(),
          close_at: null,
          allow_retake: false,
          max_attempts: 1,
          pass_score: 60,
          max_score: 100,
          has_result: false,
          ...exam,
        })) } });
        return;
      }
      await route.fulfill({ json: { items: options.legacyHtml ? [{
        id: 501,
        title: escapedHtml("진단 평가", "strong"),
        description: escapedHtml("시험 안내", "p"),
        open_at: "2026-08-01T09:00:00+09:00",
        close_at: "2026-08-31T23:59:00+09:00",
        allow_retake: false,
        max_attempts: 1,
        pass_score: 60,
        max_score: 100,
        status: "OPEN",
        has_result: false,
        attempt_count: 0,
      }] : [] } });
      return;
    }
    if (path.endsWith("/student/video/me/")) {
      await route.fulfill({ json: {
        public: null,
        lectures: [{
          id: 71,
          title: "&amp;amp;lt;strong style=&amp;amp;quot;color: red&amp;amp;quot;&amp;amp;gt;고등 수학&amp;amp;lt;/strong&amp;amp;gt;",
          enrollment_id: 301,
          video_count: 1,
          total_duration: 420,
          thumbnail_url: null,
          sessions: [{
            id: 24,
            title: "&amp;amp;lt;p&amp;amp;gt;1차시 · 미적분&amp;amp;lt;/p&amp;amp;gt;",
            order: 1,
            date: "2026-08-03",
          }],
        }],
        archived_lectures: [{
          id: 72,
          title: "2026 겨울 종강반",
          video_count: 6,
          completed_count: 4,
          watch_duration: 5400,
          play_count: 9,
        }],
      } });
      return;
    }
    if (path.endsWith("/student/video/sessions/24/videos/")) {
      await route.fulfill({ json: { items: [{
        id: 501,
        session_id: 24,
        enrollment_id: 301,
        title: "&amp;amp;lt;span class=&amp;amp;quot;legacy-title&amp;amp;quot;&amp;amp;gt;극한의 기본&amp;amp;lt;/span&amp;amp;gt;",
        status: "READY",
        source_type: "YOUTUBE",
        youtube_video_id: "dQw4w9WgXcQ",
        youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        thumbnail_url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
        duration: 420,
        progress: 0,
        completed: false,
        allow_skip: true,
        max_speed: 2,
        show_watermark: false,
        access_mode: "FREE_REVIEW",
        order: 1,
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        is_liked: false,
        created_at: "2026-08-03T09:00:00+09:00",
      }] } });
      return;
    }
    if (path.endsWith("/student/video/videos/501/playback/")) {
      await route.fulfill({ json: {
        video: {
          id: 501,
          session_id: 24,
          enrollment_id: 301,
          title: "&amp;amp;lt;span&amp;amp;gt;극한의 기본&amp;amp;lt;/span&amp;amp;gt;",
          status: "READY",
          source_type: "YOUTUBE",
          youtube_video_id: "dQw4w9WgXcQ",
          youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          thumbnail_url: null,
          duration: 420,
          progress: 0,
          completed: false,
          allow_skip: true,
          max_speed: 2,
          show_watermark: false,
          access_mode: "FREE_REVIEW",
          order: 1,
          view_count: 0,
          like_count: 0,
          comment_count: 0,
          is_liked: false,
          created_at: "2026-08-03T09:00:00+09:00",
        },
        policy: {
          allow_seek: true,
          playback_rate: { max: 2, ui_control: true },
          watermark: { enabled: false, mode: "overlay", fields: [] },
          concurrency: { max_sessions: 1, max_devices: 1 },
          access_mode: "FREE_REVIEW",
          source: {
            type: "YOUTUBE",
            provider: "youtube",
            youtube_video_id: "dQw4w9WgXcQ",
          },
        },
      } });
      return;
    }
    if (path.endsWith("/student/video/videos/501/comments/")) {
      await route.fulfill({ json: { comments: [], total: 0 } });
      return;
    }
    if (path.endsWith("/clinic/sessions/")) {
      await route.fulfill({ json: options.legacyHtml ? [{
        id: 91,
        title: escapedHtml("보강 클리닉", "strong"),
        date: "2026-08-10",
        start_time: "18:00:00",
        end_time: "19:00:00",
        location: escapedHtml("2층 학습실", "span"),
        participant_count: 0,
        booked_count: 0,
        max_participants: 8,
        is_full: false,
        target_lecture_names: [{ id: 71, title: escapedHtml("수학 강의", "strong"), chip_label: escapedHtml("수학", "span") }],
      }] : [] });
      return;
    }
    if (path.endsWith("/clinic/idcard/")) {
      await route.fulfill({ json: options.legacyHtml ? {
        current_targets: [{
          clinic_link_id: 1,
          enrollment_id: 301,
          lecture_id: 71,
          lecture_title: escapedHtml("수학 강의", "strong"),
          lecture_chip_label: escapedHtml("수학", "span"),
          session_id: 24,
          session_order: 1,
          session_title: escapedHtml("정규 수업", "p"),
          source_type: "exam",
        }],
        current_result: "FAIL",
        passcard_state: "CLINIC_REQUIRED",
      } : { current_targets: [], current_result: "SUCCESS", passcard_state: "PASSED" } });
      return;
    }
    if (path.endsWith("/community/posts/77/")) {
      await route.fulfill({ json: options.imageNotice ? imageNotice() : {
        id: 77,
        title: "긴 안내문",
        content: "&amp;amp;lt;p style=&amp;amp;quot;width: 960px; margin-left: 240px; font-size: 44px&amp;amp;quot;&amp;amp;gt;학생과 학부모님께 드리는 안내입니다.&amp;amp;lt;/p&amp;amp;gt;&amp;amp;lt;table style=&amp;amp;quot;width: 900px&amp;amp;quot;&amp;amp;gt;&amp;amp;lt;tbody&amp;amp;gt;&amp;amp;lt;tr&amp;amp;gt;&amp;amp;lt;td&amp;amp;gt;아주긴주소https://example.com/abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789&amp;amp;lt;/td&amp;amp;gt;&amp;amp;lt;td&amp;amp;gt;두 번째 칸도 화면 안에서 읽혀야 합니다.&amp;amp;lt;/td&amp;amp;gt;&amp;amp;lt;/tr&amp;amp;gt;&amp;amp;lt;/tbody&amp;amp;gt;&amp;amp;lt;/table&amp;amp;gt;",
        post_type: "notice",
        created_at: "2026-08-02T09:00:00+09:00",
        updated_at: "2026-08-02T09:00:00+09:00",
        is_pinned: false,
        is_urgent: false,
        mappings: [],
        attachments: [],
      } });
      return;
    }
    if (path.endsWith("/community/posts/77/attachments/701/download/") && options.imageNotice) {
      firstImageAttempts += 1;
      if (!firstImageAvailable) {
        if (options.imageDeliveryFailure) {
          await route.fulfill({ json: { url: `${BASE}/mock/broken-image-701.png`, original_name: "첫 번째 이미지.png" } });
        } else {
          await firstImageFailureGate;
          await route.fulfill({ status: 503, json: { detail: "temporary presign failure" } });
        }
      } else {
        await route.fulfill({ json: { url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", original_name: "첫 번째 이미지.png" } });
      }
      return;
    }
    if (path.endsWith("/community/posts/77/attachments/702/download/") && options.imageNotice) {
      await route.fulfill({ json: { url: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", original_name: "두 번째 이미지.png" } });
      return;
    }
    if (path.endsWith("/student/grades/")) {
      if (options.pendingTodoSubmission) {
        const pending = options.pendingTodoSubmission();
        await route.fulfill({ json: {
          ...emptyGrades(),
          exams: [{
            exam_id: 701, enrollment_id: 301, title: "재제출 시험",
            total_score: 40, max_score: 100, is_pass: false,
            achievement: "FAIL", submission_pending: pending,
            session_title: "1차시", lecture_title: "수학", submitted_at: new Date().toISOString(),
          }],
          homeworks: [{
            homework_id: 801, enrollment_id: 301, title: "재제출 과제",
            score: 4, max_score: 10, passed: false, achievement: "FAIL",
            submission_state: pending ? "awaiting_review" : "needs_submission",
            submission_media_locked: false, session_title: "1차시", lecture_title: "수학",
          }],
        } });
        return;
      }
      if (options.completedFollowupExam) {
        const grades = emptyGrades(504);
        grades.exams[0] = {
          ...grades.exams[0], title: "채점 완료 시험", total_score: 60,
          is_pass: options.completedFollowupExam === "correction",
          achievement: options.completedFollowupExam === "correction" ? "PASS" : "FAIL",
        };
        await route.fulfill({ json: {
          ...grades,
          exams: grades.exams.map((exam) => ({ ...exam, correction_status: "PENDING" })),
        } });
        return;
      }
      await route.fulfill({ json: options.legacyHtml ? {
        exams: [{
          exam_id: 501,
          enrollment_id: 301,
          session_id: options.learningFeatures || options.programTenantCode === "jeongseongwon-lab" ? 24 : undefined,
          title: escapedHtml("중간고사", "strong"),
          total_score: 80,
          max_score: 100,
          is_pass: true,
          achievement: "PASS",
          meta_status: null,
          session_title: escapedHtml("정규 수업", "p"),
          lecture_title: escapedHtml("수학 강의", "strong"),
          submitted_at: new Date().toISOString(),
        }],
        homeworks: [{
          homework_id: 601,
          enrollment_id: 301,
          session_id: options.learningFeatures || options.programTenantCode === "jeongseongwon-lab" ? 24 : undefined,
          is_weekly_omr: !!options.weeklySchedule,
          title: escapedHtml("과제 제목", "strong"),
          score: null,
          max_score: 100,
          passed: false,
          achievement: "NOT_SUBMITTED",
          session_title: escapedHtml("정규 수업", "p"),
          lecture_title: escapedHtml("수학 강의", "strong"),
        }],
        exam_trend: [],
        exam_summary: { scored_count: 1, average_score_pct: 80, latest_score_pct: 80, change_pct_points: null, best_score_pct: 80 },
        lecture_options: [{ id: 71, title: escapedHtml("수학 강의", "strong"), color: null, chip_label: escapedHtml("수학", "span") }],
        labels: { pass: escapedHtml("통과", "span"), fail: escapedHtml("재도전", "span") },
      } : emptyGrades(options.examId) });
      return;
    }
    if (path.endsWith("/student/grades/analytics/")) {
      await route.fulfill({ json: {
        summary: { exam_count: 0, scored_exam_count: 0, avg_score_pct: null, median_score_pct: null, pass_rate_pct: null, not_submitted_count: 0, risk_level: "insufficient" },
        trends: options.legacyHtml ? [{ exam_id: 501, title: escapedHtml("중간고사", "strong"), lecture_title: escapedHtml("수학 강의", "strong"), submitted_at: "2026-08-03T09:00:00+09:00", score_pct: 80, cohort_avg_pct: 70, rank: 1, percentile: 90, cohort_size: 10 }] : [],
        lecture_breakdown: options.legacyHtml ? [{ lecture_title: escapedHtml("수학 강의", "strong"), exam_count: 1, avg_score_pct: 80 }] : [],
        weak_questions: [],
        homework: { assigned_count: 0, graded_count: 0, avg_score_pct: null, pass_rate_pct: null },
        highlights: options.legacyHtml ? { latest_exam: { exam_id: 501, title: escapedHtml("중간고사", "strong"), score_pct: 80 }, best_exam: null, weakest_exam: null } : { latest_exam: null, best_exam: null, weakest_exam: null },
        insights: options.legacyHtml ? [escapedHtml("학습 흐름이 안정적입니다", "p")] : [],
      } });
      return;
    }
    if (path.endsWith("/clinic/participants/")) {
      await route.fulfill({ json: options.legacyHtml ? [{
        id: 301,
        session: 91,
        session_title: escapedHtml("보강 클리닉", "strong"),
        session_date: "2026-08-10",
        session_start_time: "18:00:00",
        session_location: escapedHtml("2층 학습실", "span"),
        status: "pending",
        memo: escapedHtml("복습 요청", "p"),
        created_at: "2026-08-03T09:00:00+09:00",
      }] : [] });
      return;
    }
    if (path.endsWith("/community/posts/notices/") || path.endsWith("/community/posts/board/") || path.endsWith("/community/posts/materials/")) {
      if (options.imageNotice && path.endsWith("/community/posts/notices/")) {
        await route.fulfill({ json: [imageNotice()] });
        return;
      }
      const lectureNoticeRows = options.lectureNotices && path.endsWith("/community/posts/notices/") ? [{
        id: 91,
        post_type: "notice",
        title: "수학 I 개강 안내",
        content: "<p>교재와 필기도구를 준비해 주세요.</p>",
        created_by: 1,
        created_by_display: "담당 선생님",
        created_at: "2026-08-08T09:00:00+09:00",
        mappings: [{ id: 11, post: 91, node: 11, created_at: "2026-08-08T09:00:00+09:00", node_detail: { id: 11, level: "COURSE", lecture: 71, session: null, lecture_title: "고등 수학", session_title: null } }],
        attachments: [],
      }, {
        id: 92,
        post_type: "notice",
        title: "수학 II 휴강 안내",
        content: "<p>다음 주 수업 일정을 확인해 주세요.</p>",
        created_by: 1,
        created_by_display: "담당 선생님",
        created_at: "2026-08-07T09:00:00+09:00",
        mappings: [{ id: 12, post: 92, node: 12, created_at: "2026-08-07T09:00:00+09:00", node_detail: { id: 12, level: "COURSE", lecture: 72, session: null, lecture_title: "수학 II", session_title: null } }],
        attachments: [],
      }, {
        id: 93,
        post_type: "notice",
        title: "1차시 준비물 안내",
        content: "<p>프린트를 가져오세요.</p>",
        created_by: 1,
        created_by_display: "담당 선생님",
        created_at: "2026-08-06T09:00:00+09:00",
        mappings: [{ id: 13, post: 93, node: 13, created_at: "2026-08-06T09:00:00+09:00", node_detail: { id: 13, level: "SESSION", lecture: 71, session: 24, lecture_title: "고등 수학", session_title: "1차시 · 미적분" } }],
        attachments: [],
      }] : null;
      await route.fulfill({ json: lectureNoticeRows ?? (options.legacyHtml ? [{
        id: 81,
        post_type: path.includes("notices") ? "notice" : path.includes("materials") ? "materials" : "board",
        title: escapedHtml("커뮤니티 안내", "strong"),
        content: "<p>안내 본문</p>",
        created_by: 1,
        created_by_display: escapedHtml("담당 선생님", "span"),
        created_at: "2026-08-03T09:00:00+09:00",
        mappings: [{ id: 1, post: 81, node: 1, created_at: "2026-08-03T09:00:00+09:00", node_detail: { id: 1, level: "SESSION", lecture: 71, session: 24, lecture_title: escapedHtml("수학 강의", "strong"), session_title: escapedHtml("정규 수업", "p") } }],
        attachments: [],
      }] : []) });
      return;
    }
    if (path.endsWith("/community/posts/")) {
      await route.fulfill({ json: { count: options.legacyHtml ? 1 : 0, next: null, previous: null, results: options.legacyHtml ? [{
        id: 82,
        post_type: "qna",
        title: escapedHtml("질문 제목", "strong"),
        content: "<p>질문 본문</p>",
        created_by: 11,
        created_by_display: escapedHtml("학생 이름", "span"),
        created_at: "2026-08-03T09:00:00+09:00",
        replies_count: 0,
        mappings: [],
        attachments: [],
      }] : [] } });
      return;
    }
    if (path.endsWith("/community/posts/my-activity/")) {
      await route.fulfill({ json: {
        is_student: true,
        days: 30,
        post_count: 1,
        reply_count: 0,
        received_likes: 0,
        rank: 1,
        total_active_students: 1,
        badges: options.legacyHtml ? [{ key: "first-post", label: escapedHtml("첫 글", "span") }] : [],
      } });
      return;
    }
    await route.fulfill({ json: { count: 0, next: null, previous: null, results: [] } });
  });
  return {
    firstImageAttempts: () => firstImageAttempts,
    allowFirstImage: () => { firstImageAvailable = true; },
    rejectFirstImage: () => rejectFirstImageRequest?.(),
    notificationClinicAttempts: () => notificationClinicAttempts,
    allowNotificationClinicRetry: () => allowNotificationClinicRetry?.(),
  };
}

function imageNotice() {
  return {
    id: 77,
    title: "이미지 공지",
    content: "<p>첨부 이미지를 확인해 주세요.</p>",
    post_type: "notice",
    created_by: 1,
    created_by_display: "담당 선생님",
    created_at: "2026-08-27T09:00:00+09:00",
    updated_at: "2026-08-27T09:00:00+09:00",
    is_pinned: false,
    is_urgent: false,
    mappings: [],
    attachments: [
      { id: 701, original_name: "첫 번째 이미지.png", content_type: "image/png", size_bytes: 1200 },
      { id: 702, original_name: "두 번째 이미지.png", content_type: "image/png", size_bytes: 1300 },
    ],
  };
}

test.describe("학원플러스 공통 학습 홈", () => {
  test.skip(!IS_LOCAL_BASE, "Requires a loopback asset server and synthetic API.");
  test.use({ serviceWorkers: "block" });

  test("학부모도 메시지로 이동할 수 있고 선택한 자녀의 과제 현황을 안내받는다", async ({ page }) => {
    const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com");
    await installStudentApi(page, { learningFeatures: true, parentDashboard: true });
    await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "우리 아이 요약" })).toBeVisible();
    const messages = page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "메시지" });
    await expect(messages).toHaveAttribute("href", "/student/messages");
    await expect(messages.locator("svg.stu-icon path")).toHaveCount(2);
    await page.getByRole("button", { name: "학습 도우미에게 물어보기" }).click();
    const bot = page.getByRole("dialog", { name: "학습 도우미" });
    await expect(bot).toContainText("학생 11");
    await bot.getByRole("button", { name: "과제 현황" }).click();
    await expect(bot.getByRole("link", { name: "과제 현황" })).toHaveAttribute("href", "/student/grades?view=homework");
    await expect(bot.getByText(/주간지/)).toHaveCount(0);
  });

  for (const width of [1366, 390]) {
    test(`학습형 메뉴는 보이지 않는 알림을 조회하지 않고 홈에서 집계를 시작한다 ${width}px`, async ({ page }) => {
      await page.clock.install();
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com");
      await installStudentApi(page, { learningFeatures: true, parentDashboard: width === 1366 });
      const reads: string[] = [];
      page.on("request", request => {
        if (request.method() !== "GET") return;
        const url = new URL(request.url());
        if (url.pathname === "/api/v1/clinic/participants/") reads.push("clinic");
        if (matchesGradesApi(url)) reads.push("grades");
        const kind = url.searchParams.get("post_type");
        if (url.pathname === "/api/v1/community/posts/" && (kind === "qna" || kind === "counsel")) reads.push(kind);
      });
      await page.goto(`${origin}/student/sessions`, { waitUntil: "domcontentloaded" });
      const tabs = page.getByRole("navigation", { name: "하단 메뉴" });
      await expect(tabs.getByRole("link", { name: "메시지" })).toBeVisible();
      await expect(page.getByRole("button", { name: "이전 달" })).toBeVisible();
      await page.clock.fastForward(65_000);
      expect(reads).toEqual([]);
      await tabs.getByRole("link", { name: "홈", exact: true }).click();
      await expect.poll(() => [...reads].sort()).toEqual(["clinic", "counsel", "grades", "qna"]);
      await expect(page).toHaveURL(/\/student\/dashboard$/);
    });

    test(`기존 카드·아이콘을 유지하고 일정·출석·숙제와 하단 메뉴를 제공한다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com");
      await installStudentApi(page, { learningFeatures: true, legacyHtml: true, sameIdClinic: true });
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const tabs = page.getByRole("navigation", { name: "하단 메뉴" });
      await expect(tabs.getByRole("link")).toHaveText(["홈", "영상", "자료", "숙제", "메시지"]);
      await expect(tabs.locator("svg.stu-icon")).toHaveCount(5);
      const messages = tabs.getByRole("link", { name: "메시지" });
      await expect(messages).toHaveAttribute("href", "/student/messages");
      await expect(messages.locator("svg.stu-icon path")).toHaveCount(2);
      await expect(tabs.getByRole("link", { name: "숙제" })).toHaveAttribute("href", "/student/submit/assignment");
      await expect(page.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
      const schedule = page.getByRole("region", { name: "오늘 수업" }).locator("a.stu-panel");
      await expect(schedule.filter({ hasText: "정규 수업" })).toHaveAttribute("href", "/student/sessions/24");
      const clinic = schedule.filter({ hasText: "오답 보강" });
      await expect(clinic).toContainText("오늘 클리닉");
      await expect(clinic).toHaveAttribute("href", "/student/clinic");
      await expect(page.getByRole("region", { name: "출석 · 성적" }).getByRole("link", { name: /중간고사.*80점/ })).toHaveAttribute("href", "/student/exams/501/result");
      await expect(page.getByRole("region", { name: "자주 쓰는 일" }).locator("a > span > svg.stu-icon")).toHaveCount(3);
      const submission = "/student/submit/assignment?sessionId=24&homeworkId=601";
      await expect(page.getByRole("link", { name: "숙제 1개가 남았어요" })).toHaveAttribute("href", submission);
      const action = page.getByRole("link", { name: "사진 제출하기", exact: true });
      await expect(action).toHaveAttribute("href", submission);
      await expect(action.locator("..")).toHaveCSS("border-top-width", "1px");
      await expect(page.getByText("할 일을 확인하고 있어요")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`hakwonplus-home-${width}.png`), animations: "disabled", fullPage: true });
    });
  }
});

test.describe("정성원영어 검토본 학생 홈", () => {
  test.skip(!IS_LOCAL_BASE, "Requires a loopback asset server and synthetic API.");
  test.use({ serviceWorkers: "block" });
  const tenant = "jeongseongwon-lab";

  async function expectAbove(first: Locator, second: Locator) {
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
    expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1);
  }

  for (const parentDashboard of [false, true]) {
    test(`정성원영어 ${parentDashboard ? "학부모" : "학생"} 납부 알림 재시도와 취소 후 재확인`, async ({ page }) => {
      await page.setViewportSize({ width: parentDashboard ? 1366 : 390, height: 844 });
      const origin = await installPreviewOrigin(page, BASE);
      await installStudentApi(page, { programTenantCode: tenant, parentDashboard });
      const headers: Array<string | undefined> = [];
      let state = "error";
      await page.route("**/api/v1/student/fees/**", async route => {
        if (route.request().method() !== "GET") return route.fallback();
        if (!new URL(route.request().url()).pathname.endsWith("/payments/")) return route.fulfill({ json: [] });
        headers.push(route.request().headers()["x-student-id"]);
        if (state === "error") return route.fulfill({ status: 400, json: { detail: "다시 확인해 주세요." } });
        const payment = { id: 10, amount: 50000, invoice_number: "QA-10", payment_method_display: "계좌이체" };
        return route.fulfill({ json: state === "cancelled" ? [] : [
          { ...payment, paid_at: new Date(Date.now() - 60_000).toISOString() },
          { ...payment, id: 20, paid_at: new Date(Date.now() - 8 * 86_400_000).toISOString() },
        ] });
      });
      await page.goto(`${origin}/student/notifications`, { waitUntil: "domcontentloaded" });
      const retry = page.getByRole("button", { name: "납부 내역 다시 불러오기" });
      await expect(retry).toBeVisible();
      state = "paid";
      await retry.click();
      const item = page.getByRole("link", { name: /납부가 확인되었습니다/ });
      await expect(item).toHaveCount(1);
      await expect(item).toBeVisible();
      expect(await item.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await item.click();
      await expect(page).toHaveURL(/\/student\/fees$/);
      await expect(page.getByText(/계좌이체 ·/).first()).toBeVisible();
      state = "cancelled";
      const before = headers.length;
      await page.goBack();
      await expect.poll(() => headers.length).toBeGreaterThan(before);
      await expect(page.getByText("납부 내역을 확인하고 있습니다.")).toHaveCount(0);
      await expect(item).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      expect(headers.every(value => value === (parentDashboard ? "11" : undefined))).toBe(true);
    });
  }

  test("정성원영어 학생은 카드 전체와 필터를 누르고 긴 공지와 출석 안내를 읽는다", async ({ page }) => {
    const origin = await installPreviewOrigin(page, BASE);
    await installStudentApi(page, { programTenantCode: tenant, legacyHtml: true });
    const lecture = "겨울방학 고등 영어 심화 독해와 문장 구조 분석 실전 모의고사 특강";
    await page.route("**/api/v1/community/posts/notices/**", route =>
      route.request().method() !== "GET" ? route.fallback() : route.fulfill({ json: [{
        id: 77, title: "시험 준비물 안내", content: "<p>필기구와 교재를 준비해 주세요.</p>", post_type: "notice",
        created_at: "2026-08-03T09:00:00+09:00", attachments: [],
        mappings: [{ node_detail: { level: "SESSION", lecture: 71, lecture_title: lecture, session: 24, session_title: "정규 수업" } }],
      }] }),
    );
    await page.goto(`${origin}/student/grades`, { waitUntil: "domcontentloaded" });
    const exam = page.getByRole("link", { name: /중간고사.*80\/100점/ });
    const homework = page.getByRole("button", { name: "과제 현황 1" });
    const pending = page.getByRole("button", { name: "확인 필요 0" });
    await expect(exam).toBeVisible();
    for (const width of [1366, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await exam.evaluate(link => link.getBoundingClientRect().width >= link.parentElement!.clientWidth - 1)).toBe(true);
      expect((await homework.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await pending.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    }
    await pending.click();
    await expect(page.getByText("조건에 맞는 시험이 없습니다.")).toBeVisible();
    await page.getByRole("button", { name: "전체 1", exact: true }).click();
    await expect(exam).toBeVisible();
    await homework.click();
    await expect(page).toHaveURL(/\?view=homework$/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(homework).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("과제 제목", { exact: true })).toBeVisible();

    await page.goto(`${origin}/student/notices`, { waitUntil: "domcontentloaded" });
    const notice = page.getByRole("link", { name: /시험 준비물 안내/ });
    await expect(notice.getByText(lecture)).toBeVisible();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expectAbove(notice.getByText(lecture), notice.getByText("2026-08-03"));
      expect(await notice.evaluate(card => card.scrollWidth - card.clientWidth)).toBeLessThanOrEqual(1);
    }
    await notice.click();
    await expect(page.getByText("긴 안내문", { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto(`${origin}/student/attendance/scan`, { waitUntil: "domcontentloaded" });
    const camera = page.getByRole("region", { name: "QR 카메라" });
    await expect(camera).toBeVisible();
    expect(await camera.evaluate(frame => frame.getBoundingClientRect().right <= frame.parentElement!.getBoundingClientRect().right + 1)).toBe(true);
    await page.getByText("카메라 사용이 어려운가요?", { exact: true }).click();
    await expect(page.getByLabel("출결 QR 링크")).toHaveAttribute("placeholder", "QR 링크를 붙여 넣으세요");
  });

  test("학부모의 자녀 이름과 상단 로고는 작은 화면에서도 알림과 겹치지 않는다", async ({ page }) => {
    const origin = await installPreviewOrigin(page, BASE);
    await installStudentApi(page, { programTenantCode: tenant, parentDashboard: true, parentReadOnly: true });
    const name = "가상수강생 학생 학부모님";
    await page.route("**/api/v1/student/me/", route => route.request().method() !== "GET"
      ? route.fallback() : route.fulfill({ json: { id: 11, name: "가상수강생", displayName: name, is_student: true, isParentReadOnly: true } }));
    await page.goto(`${origin}/student/menu`, { waitUntil: "domcontentloaded" });
    const brand = page.getByTestId("stu-topbar-brand-home");
    const profile = page.getByRole("button", { name: "프로필 메뉴" });
    await expect(profile.getByText(name)).toBeVisible();
    for (const width of [1100, 501, 411, 390, 389, 388, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const logo = (await brand.boundingBox())!;
      const bell = (await page.getByTestId("stu-topbar-notif-bell").boundingBox())!;
      expect(logo.width).toBeGreaterThanOrEqual(44);
      expect(logo.x + logo.width).toBeLessThanOrEqual(bell.x + 1);
      expect(await brand.evaluate(link => [link, ...link.children].every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
      expect(await profile.getByText(name).evaluate(label => label.scrollHeight <= label.clientHeight + 1)).toBe(true);
    }
    await profile.click();
    await page.getByRole("button", { name: "내 정보", exact: true }).click();
    await expect(page.getByText(/자녀 정보는 읽기 전용/)).toBeVisible();
  });

  for (const width of [1366, 1100, 390]) {
    test(`주간지 바로가기와 당일 클리닉 승인 상태·일정 펼치기 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE);
      await installStudentApi(page, { programTenantCode: tenant, legacyHtml: true, weeklySchedule: true });
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const schedule = page.getByRole("region", { name: "오늘 수업" });
      await expect(schedule.getByRole("link").first()).toContainText("클리닉 대기");
      await expect(schedule.getByRole("link", { name: /클리닉 확정.*독해 보강/ })).toHaveAttribute("href", "/student/clinic");
      await expect(schedule.getByRole("link")).toHaveCount(3);
      await schedule.getByRole("button", { name: "오늘 일정 1건 더 보기" }).click();
      await expect(schedule.getByRole("link").last()).toContainText("늦은 수업");
      await expect(page.getByRole("link", { name: "OMR 답안 제출하기" })).toHaveAttribute("href", "/student/submit/assignment?sessionId=24&homeworkId=601");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`jsw-schedule-${width}.png`), fullPage: true });
      await schedule.getByRole("button", { name: "일정 접기" }).click();
      await expect(schedule.getByRole("link")).toHaveCount(3);
    });

    test(`긴급 공지·오류 뒤에 학습 현황과 바로가기를 배치하고 일정을 연다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE);
      await installStudentApi(page, { programTenantCode: tenant, legacyHtml: true });
      let gradesAvailable = false;
      await page.route(matchesGradesApi, (route) => {
        if (route.request().method() !== "GET" || gradesAvailable) return route.fallback();
        return route.fulfill({ status: 503, json: { detail: "synthetic grade failure" } });
      });
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });

      const failure = page.getByRole("alert").filter({ hasText: "일부 정보를 확인하지 못했어요" });
      const urgent = page.getByRole("link", { name: /긴급.*이번 주 안내/ });
      const learning = page.getByRole("region", { name: "학습 현황" });
      const actions = page.getByRole("region", { name: "자주 쓰는 일" });
      const todo = page.locator("[data-guide='dash-todo']");
      const attendance = page.getByRole("region", { name: "출석 · 성적" });
      await expect(attendance.getByText("현장", { exact: true })).toBeVisible();
      await expect(attendance.getByText("정규 수업")).toBeVisible();
      await expect(attendance.getByRole("link", { name: "출결 전체 보기" })).toHaveAttribute("href", "/student/attendance");
      const tabs = page.getByRole("navigation", { name: "하단 메뉴" });
      await expect(tabs.getByRole("link")).toHaveText(["홈", "영상", "자료", "숙제", "메시지"]);
      await expect(tabs.locator("svg.stu-icon")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: /반가워요,/ })).toBeVisible();
      await expect(tabs.getByRole("link", { name: "숙제" })).toHaveAttribute("href", "/student/submit/assignment");
      await expectAbove(failure, urgent);
      const wordmark = page.getByTestId("stu-topbar-brand-home").getByRole("img", { name: "정성원영어" });
      await expect(wordmark).toHaveAttribute("src", "/tenants/jeongseongwon-lab/logo.png");
      await expect.poll(() => wordmark.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const mark = await wordmark.boundingBox();
      expect(Math.abs(mark!.x + mark!.width / 2 - width / 2)).toBeLessThanOrEqual(2);
      await expect(page.getByRole("button", { name: "학생 사용 가이드" })).toBeVisible();
      await expect(page.getByRole("button", { name: "학습 도우미에게 물어보기" })).toBeVisible();
      await expect(page.getByRole("link", { name: "QR 출석" })).toBeVisible();
      const today = page.getByRole("region", { name: "오늘 수업" });
      await expect(today.getByRole("link", { name: /정규 수업.*18:00/ })).toHaveAttribute("href", "/student/sessions/24");
      await expect(today).not.toContainText(/LIVE|진행 중|남은 시간/);
      await expectAbove(urgent, today);
      await expectAbove(today, attendance);
      await expectAbove(attendance, actions);
      await expectAbove(actions, todo);
      await expectAbove(todo, learning);
      // A background retry must not recover this fixture before the user acts.
      await page.exposeFunction("recoverMockGrades", () => { gradesAvailable = true; });
      const retry = failure.getByRole("button", { name: "다시 시도" });
      await retry.evaluate(button => button.addEventListener("click", () => {
        void (window as Window & { recoverMockGrades(): Promise<void> }).recoverMockGrades();
      }, { once: true, capture: true }));
      await retry.click();
      expect(gradesAvailable).toBe(true);
      await expect(failure).toHaveCount(0);
      await expect(learning.getByRole("alert")).toHaveCount(0);
      await expect(learning.getByRole("link", { name: /시험 합격/ })).toContainText("100%");
      await expect(attendance.getByRole("link", { name: /중간고사.*80점/ })).toHaveAttribute("href", "/student/exams/501/result");
      const submission = "/student/submit/assignment?sessionId=24&homeworkId=601";
      await expect(page.getByRole("link", { name: "숙제 1개가 남았어요" })).toHaveAttribute("href", submission);
      await expect(todo.getByRole("link", { name: "사진 제출하기" })).toHaveAttribute("href", submission);
      await expect(actions.getByRole("link", { name: /질의응답/ })).toBeVisible();
      expect(await actions.getByRole("link").evaluateAll((links) => links.map(link => link.getAttribute("href")))).toEqual([
        "/student/sessions", "/student/qna", "/student/clinic",
      ]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      await expect(todo).not.toContainText("할 일을 확인하고 있어요");
      await expect(failure).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`student-home-${width}.png`), animations: "disabled" });
      await attendance.getByRole("link", { name: "출결 전체 보기" }).click();
      await expect(page).toHaveURL(`${origin}/student/attendance`);
      const history = page.getByRole("region", { name: "차시별 출결 · 성적" });
      await expect(history.getByRole("link", { name: /중간고사.*80점/ })).toHaveAttribute("href", "/student/exams/501/result");
      await expect(history.getByText("출결 이력", { exact: false })).toBeVisible();
      await expect(history.locator('a[href^="/student/sessions/"]')).toHaveCount(0);
      await page.goBack();
      const schedule = actions.getByRole("link", { name: /일정.*수업 일정 보기/ });
      if (width === 1100) {
        await schedule.focus();
        await expect(schedule).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        await schedule.click();
      }
      await expect(page).toHaveURL(`${origin}/student/sessions`);
      await expect(page.getByText("내 일정", { exact: true }).first()).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText("내 일정", { exact: true }).first()).toBeVisible();
      await page.goBack();
      await expectAbove(actions, learning);
      await tabs.getByRole("link", { name: "자료" }).click();
      await expect(page).toHaveURL(/\/student\/community\?tab=materials$/);
      await expect(tabs.getByRole("link", { name: "자료" })).toHaveAttribute("aria-current", "page");
      await tabs.getByRole("link", { name: "메시지" }).click();
      await expect(page.getByRole("link", { name: "상담 신청" })).toBeVisible();
      await page.getByRole("link", { name: "내 상담 내역" }).click();
      await expect(page).toHaveURL(/\/student\/community\?tab=counsel$/);
      await expect(page.getByRole("button", { name: "상담 신청하기" })).toBeVisible();
    });
  }

  for (const width of [1366, 390]) {
    test(`출석과 공개 성적을 차시별로 연결하고 0점, 미공개, 조회 실패를 구분한다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const origin = await installPreviewOrigin(page, BASE);
      await installStudentApi(page, { programTenantCode: tenant, legacyHtml: true });
      const recent = [24, 23, 22, 21, 20].map((id, index) => ({
        session_id: id, lecture_title: "고등 영어 독해와 어법 실전반", session_title: `${id}차시`,
        date: `2026-08-${id}`, status: ["PRESENT", "LATE", "ONLINE", "ABSENT", "PRESENT"][index],
        can_view_session: id !== 21, qr_checked_in_at: id === 24 ? "2026-08-24T09:03:00Z" : null,
      }));
      await page.route("**/api/v1/student/attendance/summary/", route => route.request().method() !== "GET" ? route.fallback() : route.fulfill({ json: {
        summary: { total: 5, present: 3, absent: 1, late: 1, early_leave: 0, runaway: 0 }, recent,
      } }));
      let offline = false;
      const scored = { exam_id: 501, enrollment_id: 301, session_id: 24, title: "어법 확인", total_score: 0, max_score: 10 };
      await page.route(matchesGradesApi, route => {
        if (route.request().method() !== "GET") return route.fallback();
        if (offline) return route.fulfill({ status: 503, json: { detail: "연결 끊김" } });
        return route.fulfill({ json: { homeworks: [], exams: [
          scored,
          { ...scored, exam_id: 502, title: "전국 연합 모의고사 독해 실전 평가", total_score: 87.5, max_score: 100 },
          { ...scored, exam_id: 503, title: "주간 복습", total_score: 8, session_id: 20 },
          { ...scored, exam_id: 504, title: "미공개 시험", student_results_published: false },
          { ...scored, exam_id: 505, title: "채점 전", total_score: null },
          { ...scored, exam_id: 506, title: "채점 중", grading_status: "subjective_pending" },
          { ...scored, exam_id: 507, title: "임시 채점", is_provisional: true },
          { ...scored, exam_id: 508, title: "미응시 시험", meta_status: "NOT_SUBMITTED" },
          { ...scored, exam_id: 509, title: "다른 차시", session_id: 25 },
        ] } });
      });
      await page.route("**/api/v1/student/results/me/exams/501/", route => route.request().method() !== "GET" ? route.fallback()
        : route.fulfill({ json: { ...scored, student_results_published: true, attempt_id: 9, is_pass: false, can_retake: false, items: [] } }));
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const home = page.getByRole("region", { name: "출석 · 성적" });
      const scoreLinks = (region: Locator) => region.locator('a[href$="/result"]');
      await expect(scoreLinks(home)).toHaveCount(2);
      await expect(home.getByText("주간 복습")).toHaveCount(0);
      await home.getByRole("link", { name: "출결 전체 보기" }).click();
      const history = page.getByRole("region", { name: "차시별 출결 · 성적" });
      await expect(scoreLinks(history)).toHaveCount(3);
      await expect(history.getByRole("link", { name: /주간 복습.*8점/ })).toHaveAttribute("href", "/student/exams/503/result");
      const session = history.getByRole("link", { name: /24차시/ });
      await expect(session).toHaveAttribute("href", "/student/sessions/24");
      await expect(session).toContainText("QR 18:03");
      if (width === 390) {
        const badge = session.getByText("현장", { exact: true });
        await expect(badge).toHaveCSS("white-space", "nowrap");
        const row = await session.boundingBox();
        const score = await history.getByRole("link", { name: /어법 확인.*0점/ }).boundingBox();
        expect(score!.y).toBeGreaterThanOrEqual(row!.y + row!.height - 1);
      }
      await expect(history.getByRole("link", { name: /21차시/ })).toHaveCount(0);
      await expect(history).not.toContainText(/미공개 시험|채점 전|채점 중|임시 채점|미응시 시험|다른 차시/);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await testInfo.attach(`attendance-results-${width}`, {
        body: await page.screenshot({ animations: "disabled", fullPage: true }), contentType: "image/png",
      });
      const zero = history.getByRole("link", { name: /어법 확인.*0점/ });
      await zero.click();
      await expect(page).toHaveURL(`${origin}/student/exams/501/result`);
      await expect(page.getByText("0 / 10점", { exact: true })).toBeVisible();
      await page.goBack();
      await expect(zero).toBeVisible();
      if (width === 390) {
        offline = true;
        await page.reload({ waitUntil: "domcontentloaded" });
        const error = history.getByRole("alert");
        await expect(error).toContainText("성적을 불러오지 못했어요", { timeout: 20_000 });
        await expect(scoreLinks(history)).toHaveCount(0);
        await expect(session).toBeVisible();
        await page.exposeFunction("resumeAttendanceGrades", () => { offline = false; });
        const retry = error.getByRole("button", { name: "다시 시도" });
        await retry.evaluate(button => button.addEventListener("click", () => {
          void (window as Window & { resumeAttendanceGrades(): Promise<void> }).resumeAttendanceGrades();
        }, { once: true, capture: true }));
        await retry.click();
        expect(offline).toBe(false);
        await expect(zero).toBeVisible();
      }
      await session.click();
      await expect(page).toHaveURL(`${origin}/student/sessions/24`);
      await expect(page.getByText("정규 수업", { exact: true }).first()).toBeVisible();
    });
  }

  for (const [hostname, wrongCode, rightCode] of [
    ["www.xn--oj4bo6fugp3an0c.com", "hakwonplus", tenant],
    ["hakwonplus.com", tenant, "hakwonplus"],
  ]) {
    test(`다른 학원의 프로그램 응답을 거부하고 같은 주소에서 복구한다 · ${hostname}`, async ({ page }) => {
      const origin = await installPreviewOrigin(page, BASE, hostname);
      await installStudentApi(page, { programTenantCode: wrongCode });
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
      await expect(page.getByText(/접속한 주소와 학원 정보가 일치하지 않습니다/)).toBeVisible();
      await expect(page.getByTestId("stu-topbar-brand-home")).toHaveCount(0);
      await expect(page.locator("html[data-jsw-workspace], [data-jsw-student]")).toHaveCount(0);
      await page.route("**/api/v1/core/program/", route => route.fulfill({ json: {
        tenantCode: rightCode, display_name: "QA", is_active: true, ui_config: {}, feature_flags: {},
      } }));
      await page.getByRole("button", { name: "다시 시도" }).click();
      await expect(page.getByTestId("stu-topbar-brand-home")).toBeVisible();
      await expect(page.locator("[data-jsw-student]")).toHaveCount(rightCode === tenant ? 1 : 0);
      await expect(page).toHaveURL(`${origin}/student/dashboard`);
    });
  }

  for (const scenario of [
    { label: "종료된 검수 호스트일 때", programTenantCode: tenant, hostname: new URL(BASE).host, parent: false },
    { label: "학부모일 때", programTenantCode: tenant, hostname: undefined, parent: true },
  ]) {
    test(`${scenario.label} 기존 홈을 유지한다`, async ({ page }) => {
      const origin = await installPreviewOrigin(page, BASE, scenario.hostname);
      await installStudentApi(page, { programTenantCode: scenario.programTenantCode, parentDashboard: scenario.parent });
      await page.goto(`${origin}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const learning = page.getByRole("region", { name: "학습 현황" });
      const actions = page.getByRole("region", { name: "자주 쓰는 일" });
      await expect(page.getByTestId("stu-topbar-brand-home")).toBeVisible();
      await expect(page.locator("[data-jsw-student]")).toHaveCount(0);
      if (scenario.parent) {
        await expectAbove(page.getByRole("region", { name: "우리 아이 요약" }), learning);
        await page.getByRole("button", {name:"학습 도우미에게 물어보기"}).click();
        const bot = page.getByRole("dialog").filter({has: page.getByLabel("질문 입력")});
        await expect(bot).toContainText("학생 11");
        await bot.getByLabel("질문 입력").fill("주간지 코멘트를 보려면?");
        await bot.getByRole("button",{name:"보내기"}).click();
        await expect(bot.getByRole("link",{name:"주간지 보기"})).toHaveAttribute("href","/student/submit/assignment");
        await bot.getByRole("button",{name:"닫기"}).click();
        await expect(actions).toHaveCount(0);
        const parentActions = page.getByRole("region", { name: "학부모 주요 확인" });
        await expect(parentActions.getByRole("link", { name: /일정/ }).filter({ hasText: "수업 일정" })).toHaveAttribute("href", "/student/sessions");
      } else {
        await expect(actions).toHaveCount(0);
        await expect(learning).toHaveCount(0);
        await expect(page.getByText("자주 쓰는 일", { exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "홈으로" })).toHaveCount(0);
      }
      await page.route("**/api/v1/student/attendance/summary/", route => route.request().method() !== "GET" ? route.fallback() : route.fulfill({ json: {
        summary: { total: 1, present: 1, absent: 0, late: 0, early_leave: 0, runaway: 0 },
        recent: [{ session_id: 24, lecture_title: "수학 강의", session_title: "정규 수업", date: "2026-08-03", status: "PRESENT", can_view_session: true }],
      } }));
      await page.goto(`${origin}/student/attendance`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "최근 출결 (1)" })).toBeVisible();
      await expect(page.getByRole("link", { name: /수학 강의.*현장/ })).toHaveAttribute("href", "/student/sessions/24");
      await expect(page.getByRole("region", { name: "차시별 출결 · 성적" })).toHaveCount(0);
    });
  }
});

test.describe("알림·공지 이어보기", () => {
  test.skip(!IS_LOCAL_BASE, "Local route-mock contract spec.");
  test.use({ serviceWorkers: "block" });
  for (const width of [1366, 390]) {
    test(`학생 홈에서 그림 가이드와 기존 프로필, 메뉴를 독립적으로 사용한다 ${width}px`, async ({ page }, testInfo) => {
      await installStudentApi(page);
      await page.setViewportSize({ width, height: 844 });
      await page.route(matchesGradesApi, route => route.fulfill({ json: {
        ...emptyGrades(),
        homeworks: [{ homework_id: 801, enrollment_id: 301, session_id: 24, title: "이차함수 연습문제",
          session_title: "3차시", lecture_title: "수학", passed: false, achievement: "NOT_SUBMITTED",
          submission_state: "needs_submission", lecture_active: true, learning_todo_eligible: true }],
      } }));
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("link", { name: "사진 제출하기" })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`student-home-${width}.png`), animations: "disabled" });
      await verifyStudentHomeGuide(page, testInfo, width);
      await page.getByRole("button", { name: "프로필 메뉴", exact: true }).click();
      await expect(page.getByRole("button", { name: "내 정보", exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`student-profile-${width}.png`), animations: "disabled" });
      await page.getByRole("button", { name: "내 정보", exact: true }).click();
      await expect(page).toHaveURL(/\/student\/profile$/);
      await page.getByRole("button", { name: "메뉴 열기" }).click();
      const drawer = page.getByRole("navigation", { name: "학생 메뉴" });
      await expect(drawer.getByRole("link", { name: "학습 현황" })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`student-menu-${width}.png`), animations: "disabled" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
  for (const width of [390, 1366]) {
    test(`공지 탭과 강의 범위를 상세·새로고침·목록 복귀까지 유지한다 ${width}px`, async ({ page }, testInfo) => {
      await installStudentApi(page, { lectureNotices: true });
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/api/v1/community/posts/91/", (route) => route.fulfill({ json: {
        id: 91, title: "수학 I 개강 안내", content: "<p>교재와 필기도구를 준비해 주세요.</p>",
        post_type: "notice", created_at: new Date().toISOString(), mappings: [], attachments: [],
      } }));
      await page.goto(`${BASE}/student/notices?tab=lecture&lecture=71`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page.getByRole("link", { name: /수학 I 개강 안내/ })).toBeVisible({ timeout: 30_000 });
      await page.getByRole("link", { name: /수학 I 개강 안내/ }).click();
      await expect(page).toHaveURL(/\/notices\/91\?tab=lecture&lecture=71$/);
      await page.reload();
      await page.getByRole("link", { name: "목록으로 돌아가기" }).click();
      await expect(page).toHaveURL(/\/notices\?tab=lecture&lecture=71$/);
      await expect(page.getByText("고등 수학 공지만 보고 있어요", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: /차시공지/ }).click();
      await expect(page).toHaveURL(/\/notices\?tab=session$/);
      await page.reload();
      await expect(page.getByRole("button", { name: /차시공지/ })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText("1차시 준비물 안내", { exact: true })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("button", { name: /강의공지/ })).toHaveAttribute("aria-pressed", "true");
      await assertNoRenderedHtmlLeak(page);
      await page.screenshot({ path: testInfo.outputPath(`notice-return-${width}.png`), animations: "disabled" });
    });

    test(`알림 목록과 배지는 잘못된 날짜를 제외하고 갱신 시 7일이 지난 성적을 지운다 ${width}px`, async ({ page }) => {
      const now = Date.now();
      await page.clock.install({ time: now });
      await installStudentApi(page);
      await page.setViewportSize({ width, height: 900 });
      const grades = emptyGrades(701);
      grades.exams[0].submitted_at = new Date(now - 7 * 86_400_000 + 45_000).toISOString();
      grades.exams.push({ ...grades.exams[0], exam_id: 702, title: "날짜 오류", submitted_at: "invalid" });
      await page.route(matchesGradesApi, route => route.fulfill({ json: grades }));
      let outstanding = 0;
      await page.route("**/api/v1/results/school-reports/me/outstanding/", route => {
        if (route.request().method() !== "GET") return route.fallback();
        outstanding += 1;
        return route.fulfill({ json: { results: [{ academic_year: 2026, semester: 1, exam_round: "first" }] } });
      });
      await page.goto(`${BASE}/student/notifications`, { waitUntil: "domcontentloaded" });
      const tabs = page.getByRole("navigation", { name: "하단 메뉴" });
      await expect(page.getByText("1개 알림", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /공통 진단평가/ })).toBeVisible();
      await expect(tabs.getByRole("link", { name: "알림", exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => localStorage.getItem("stu:seen-notifications:hakwonplus:11"))).toContain("grade:701");
      expect(await page.evaluate(() => localStorage.getItem("stu:seen-notifications:hakwonplus:11"))).not.toContain("grade:702");
      await page.clock.fastForward(95_000);
      await expect(page.getByText("최근 학습 알림이 없습니다")).toBeVisible();
      expect(outstanding).toBe(0);
      await tabs.getByRole("link", { name: "홈", exact: true }).click();
      await expect(page.getByLabel("미제출 성적 안내")).toBeVisible();
      expect(outstanding).toBe(1);
    });

    test(`알림 상담 실패를 재시도하고 표시된 항목만 읽음 처리한다 ${width}px`, async ({ page }, testInfo) => {
      await installStudentApi(page);
      await page.setViewportSize({ width, height: 900 });
      let failCounsel = true;
      const attempts = { qna: 0, counsel: 0 };
      await page.route("**/api/v1/community/posts/?**", (route) => {
        const type = new URL(route.request().url()).searchParams.get("post_type");
        if (type !== "qna" && type !== "counsel") return route.fallback();
        attempts[type] += 1;
        if (type === "counsel" && failCounsel) return route.fulfill({ status: 400, json: { detail: "상담 조회 실패" } });
        return route.fulfill({ json: { count: 1, results: [{
          id: type === "qna" ? 981 : 982, title: type === "qna" ? "수학 학습 질문" : "다음 학기 학습 계획에 대한 상담 답변을 확인해 주세요",
          post_type: type, content: "<p>확인 부탁드립니다.</p>", created_by: 11,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(), replies_count: 1,
          mappings: [], attachments: [],
        }] } });
      });
      await page.goto(`${BASE}/student/notifications`);
      await expect(page.getByText("알림을 불러오지 못했습니다", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("stu:seen-notifications:")))).toEqual([]);
      const before = attempts.counsel;
      failCounsel = false;
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(page.getByRole("link", { name: /다음 학기 학습 계획/ })).toBeVisible();
      await expect(page.getByText("2개 알림", { exact: true })).toBeVisible();
      expect(attempts.counsel).toBeGreaterThan(before);
      // One initial query plus the explicit recovery refresh, shared by list and badge.
      expect(attempts.qna).toBe(2);
      await expect.poll(() => page.evaluate(() => localStorage.getItem("stu:seen-notifications:hakwonplus:11"))).toContain("counsel:982");
      await assertNoRenderedHtmlLeak(page);
      await page.screenshot({ path: testInfo.outputPath(`notifications-${width}.png`), animations: "disabled" });
      await page.reload();
      await expect(page.getByText("2개 알림", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "알림", exact: true }).first()).toBeVisible();
    });
  }
});

test.describe("학생 학습 도우미", () => {
  test.skip(!IS_LOCAL_BASE, "Local route-mock contract spec.");
  test.use({ serviceWorkers: "block" });

  const trigger = (page: Page) => page.getByRole("button", { name: "학습 도우미에게 물어보기" });
  const surveys = (url: URL) => url.pathname === "/api/v1/surveys/student/";
  const outstanding = (url: URL) => url.pathname === "/api/v1/results/school-reports/me/outstanding/";
  const empty = "지금 제출하거나 응시할 항목이 없어요.";

  async function openAssistant(page: Page) {
    await page.goto(BASE + "/student/dashboard", { waitUntil: "domcontentloaded" });
    await trigger(page).click();
    const dialog = page.getByRole("dialog", { name: "학습 도우미" });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  for (const width of [1366, 1100, 390]) {
    test("제출할 항목만 골라 정확한 차시로 이동한다 " + width, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await installStudentApi(page);
      const title = "다항식의 나눗셈과 나머지정리 심화 연습 " + "단원별서술형오답풀이".repeat(4);
      const row = {
        enrollment_id: 301, session_id: 24, session_title: "정규 수업", lecture_title: "수학",
        score: null, max_score: 100, passed: false, achievement: "NOT_SUBMITTED",
        submission_state: "needs_submission", submission_media_locked: false,
        lecture_active: true, learning_todo_eligible: true,
      };
      await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
        ...emptyGrades(), homeworks: [
          { ...row, homework_id: 601, title: escapedHtml(title) },
          { ...row, homework_id: 602, title: "검토 중 과제", submission_state: "awaiting_review" },
          { ...row, homework_id: 603, title: "교사 확인 과제", teacher_resolved: true },
          { ...row, homework_id: 604, title: "종강 과제", lecture_active: false },
          { ...row, homework_id: 605, title: "결석 과제", learning_todo_eligible: false },
        ],
      } }));
      await page.route((url) => url.pathname === "/api/v1/student/exams/", (route) => route.fulfill({ json: { items: [
        { id: 701, title: "열린 진단평가", open_at: null, close_at: null, has_result: false, submission_pending: false },
        { id: 702, title: "채점 중 시험", submission_pending: true },
        { id: 703, title: "채점 완료 시험", has_result: true },
        { id: 704, title: "시작 전 시험", open_at: new Date(Date.now() + 86_400_000).toISOString() },
        { id: 705, title: "마감 시험", close_at: new Date(Date.now() - 60_000).toISOString() },
      ] } }));
      await page.route(outstanding, (route) => route.fulfill({ json: {
        results: [{ academic_year: 2026, semester: 2, exam_round: "second" }],
      } }));
      const survey = { kind: "general", status: "open", opens_at: null, closes_at: null };
      const answered = Array.from({ length: 30 }, (_, i) => ({
        ...survey, id: i + 1, title: "응답한 설문", answered: true, can_respond: true,
      }));
      await page.route(surveys, (route) => {
        const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
        const results = offset === 0 ? answered : [
          { ...survey, id: 31, title: "마감 설문", answered: false, can_respond: false },
          { ...survey, id: 32, title: "시험 범위 조사", answered: false, can_respond: true },
        ];
        return route.fulfill({ json: { count: 32, results } });
      });
      const dialog = await openAssistant(page);
      await dialog.getByRole("button", { name: "제출할 거 있어?" }).click();
      const assignment = dialog.getByRole("link", { name: /다항식의 나눗셈/ });
      await expect(assignment).toHaveAttribute("href", "/student/submit/assignment?sessionId=24&homeworkId=601");
      await expect(dialog.getByRole("link", { name: /열린 진단평가/ })).toHaveAttribute("href", "/student/exams/701");
      await expect(dialog.getByRole("link", { name: /2학기 기말/ })).toHaveAttribute("href",
        "/student/submit/school-report?academic_year=2026&semester=2&exam_round=second");
      await expect(dialog.getByRole("link", { name: /시험 범위 조사/ })).toHaveAttribute("href", "/student/surveys/32");
      await expect(dialog).not.toContainText(/검토 중 과제|교사 확인 과제|종강 과제|결석 과제|채점 중 시험|채점 완료 시험|시작 전 시험|마감 시험|응답한 설문|마감 설문/);
      await assignment.scrollIntoViewIfNeeded();
      await expect(assignment).toBeInViewport();
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await assertNoRenderedHtmlLeak(page);
      await page.screenshot({ path: testInfo.outputPath("assistant-" + width + ".png"), animations: "disabled" });
      await assignment.click();
      await expect(page).toHaveURL(/\/student\/submit\/assignment\?sessionId=24&homeworkId=601$/);
      await expect(page.locator('[class*="submitSummary"]')).toContainText(title);
      await expect(dialog).toBeHidden();
    });
  }

  test("직접 쓴 질문과 추천 질문으로 영상·숙제·성적을 찾는다", async ({ page }) => {
    await installStudentApi(page);
    const dialog = await openAssistant(page);
    const input = dialog.getByLabel("질문 입력");
    await input.fill("동영상은 어디서 볼 수 있어요?");
    await input.press("Enter");
    await expect(dialog.getByRole("link", { name: "영상 보기" })).toHaveAttribute("href", "/student/video");
    await input.fill("숙제는 어디에 제출해요?");
    await dialog.getByRole("button", { name: "보내기" }).click();
    await expect(dialog.getByRole("link", { name: "과제 제출" })).toHaveAttribute("href", "/student/submit/assignment");
    await dialog.getByRole("button", { name: "성적 어디서 봐?" }).click();
    await expect(dialog.getByRole("link", { name: "시험 성적" })).toHaveAttribute("href", "/student/grades");
    const homework = dialog.getByRole("link", { name: "과제 현황" });
    await expect(homework).toHaveAttribute("href", "/student/grades?view=homework");
    await homework.click();
    await expect(page).toHaveURL(/\/student\/grades\?view=homework$/);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /^과제 현황/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("안 낸 숙제와 알림 설정을 구분한다", async ({ page }) => {
    await installStudentApi(page);
    const dialog = await openAssistant(page);
    const input = dialog.getByLabel("질문 입력");
    await input.fill("나 숙제 뭐 안 냈어?");
    await input.press("Enter");
    await expect(dialog).toContainText(empty);
    await input.fill("숙제 미제출 알림 어떻게 켜?");
    await input.press("Enter");
    await expect(dialog).toContainText("이 기기에서 알림을 켜거나 끌 수 있어요");
    await expect(dialog.getByRole("button", { name: "미제출 알림" })).toHaveAttribute("aria-expanded", "false");
  });

  test("설문 조회 실패를 빈 결과와 구분하고 다시 확인한다", async ({ page }) => {
    await installStudentApi(page);
    let failure = true;
    await page.route(surveys, (route) => failure
      ? route.fulfill({ status: 503, json: { detail: "temporary survey failure" } })
      : route.fulfill({ json: { count: 0, results: [] } }));
    const dialog = await openAssistant(page);
    await dialog.getByRole("button", { name: "제출할 거 있어?" }).click();
    const retry = dialog.getByRole("button", { name: "다시 확인" });
    await expect(retry).toBeVisible({ timeout: 15_000 });
    await expect(dialog).not.toContainText(empty);
    failure = false;
    await retry.click();
    await expect(dialog).toContainText(empty);
    await expect(retry).toBeHidden();
    await dialog.getByRole("button", { name: "닫기" }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger(page)).toBeFocused();
  });

  async function installPush(page: Page, mode: "fresh" | "stale" | "deny" | "unsupported") {
    await installStudentApi(page);
    await page.addInitScript((mode) => {
      const events: string[] = [];
      Object.defineProperty(window, "studentPushEvents", { value: events });
      class Permission {
        static permission: NotificationPermission = mode === "stale" ? "granted" : "default";
        static async requestPermission() {
          events.push("permission");
          return this.permission = mode === "deny" ? "denied" : "granted";
        }
      }
      Object.defineProperty(window, "Notification", { value: Permission });
      Object.defineProperty(window, "PushManager", { value: mode === "unsupported" ? undefined : class {} });
      let endpoint = mode === "stale" ? "https://push.example/previous" : "";
      const subscription = () => ({
        endpoint,
        getKey: (name: string) => new Uint8Array(name === "auth" ? [3, 4] : [1, 2]).buffer,
        unsubscribe: async () => { events.push("disconnect"); endpoint = ""; return true; },
      });
      const registration = {
        scope: location.origin + "/student/",
        active: { scriptURL: location.origin + "/student-sw.js", state: "activated" },
        pushManager: {
          getSubscription: async () => endpoint ? subscription() : null,
          subscribe: async (options: PushSubscriptionOptionsInit) => {
            if (!options.userVisibleOnly || !options.applicationServerKey || endpoint) throw Error("Invalid push request");
            events.push("connect");
            endpoint = "https://push.example/current";
            return subscription();
          },
        },
      };
      // App startup installs the shared offline worker separately. Even reading its
      // push subscription would cross scopes, so record that as an unexpected action.
      const root = {
        scope: location.origin + "/",
        active: { scriptURL: location.origin + "/sw.js", state: "activated" },
        pushManager: {
          getSubscription: async () => { events.push("root-read"); return null; },
          subscribe: async () => { events.push("root-subscribe"); throw Error("Wrong worker"); },
        },
      };
      let studentRegistered = Boolean(endpoint);
      Object.defineProperty(navigator, "serviceWorker", { value: {
        getRegistration: async (scope: string) => studentRegistered && scope === "/student/" ? registration : root,
        register: async (script: string, options: RegistrationOptions) => {
          if (script === "/sw.js" && options.scope === "/") return root;
          events.push(script + " " + options.scope);
          studentRegistered = true;
          return registration;
        },
      } });
    }, mode);
    const calls: string[] = [];
    let subscribed = false;
    await page.route("**/api/v1/student/push/**", (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      const action = new URL(request.url()).pathname.split("/").filter(Boolean).pop()!;
      calls.push(action);
      if (action === "vapid-key") return route.fulfill({ json: { public_key: "BA" + "A".repeat(85) } });
      const payload = request.postDataJSON();
      if (payload.endpoint === "https://push.example/previous") {
        expect(action).toBe("status");
        return route.fulfill({ json: { subscribed: false } });
      }
      expect(payload.endpoint).toBe("https://push.example/current");
      if (action === "subscribe") {
        expect(payload).toEqual({ endpoint: "https://push.example/current", p256dh_key: "AQI=", auth_key: "AwQ=" });
        subscribed = true;
      } else if (action === "unsubscribe") subscribed = false;
      return route.fulfill({ json: { subscribed } });
    });
    return { calls, events: () => page.evaluate(() => Reflect.get(window, "studentPushEvents")) };
  }

  test("이 기기에서 직접 켜고 끈 알림만 등록하고 상태 확인은 구독을 바꾸지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { calls, events } = await installPush(page, "fresh");
    const dialog = await openAssistant(page);
    const settings = dialog.getByRole("button", { name: "미제출 알림" });
    await settings.click();
    await expect(dialog).toContainText("과제·시험·성적표·설문 중 남은 일이 있으면");
    await expect(dialog).toContainText("이 기기에서 꺼져 있어요.");
    expect(await events()).toEqual([]);
    expect(calls).toEqual([]);
    await dialog.getByRole("button", { name: "알림 켜기" }).click();
    await expect(dialog).toContainText("이 기기에서 켜져 있어요.");
    await settings.click();
    await settings.click();
    await expect(dialog.getByRole("button", { name: "알림 끄기" })).toBeEnabled();
    expect(calls).toEqual(["vapid-key", "subscribe", "status"]);
    await dialog.getByRole("button", { name: "알림 끄기" }).click();
    await expect(dialog).toContainText("이 기기에서 꺼져 있어요.");
    expect(calls).toEqual(["vapid-key", "subscribe", "status", "unsubscribe"]);
    expect(await events()).toEqual(["permission", "/student-sw.js /student/", "connect", "disconnect"]);
    await assertNoRenderedHtmlLeak(page);
  });

  test("다른 계정의 기기 연결은 동의한 뒤에만 새 구독으로 교체한다", async ({ page }) => {
    const { calls, events } = await installPush(page, "stale");
    const dialog = await openAssistant(page);
    await dialog.getByRole("button", { name: "미제출 알림" }).click();
    await expect(dialog).toContainText("이전 학습 알림 연결을 교체");
    expect(calls).toEqual(["status"]);
    expect(await events()).toEqual([]);
    await dialog.getByRole("button", { name: "알림 켜기" }).click();
    await expect(dialog).toContainText("이 기기에서 켜져 있어요.");
    expect(calls).toEqual(["status", "vapid-key", "subscribe"]);
    expect(await events()).toEqual(["/student-sw.js /student/", "disconnect", "connect"]);
  });

  for (const mode of ["deny", "unsupported"] as const) {
    test("알림을 사용할 수 없을 때 구독하지 않고 이유를 안내한다 " + mode, async ({ page }) => {
      const { calls, events } = await installPush(page, mode);
      const dialog = await openAssistant(page);
      await dialog.getByRole("button", { name: "미제출 알림" }).click();
      if (mode === "deny") await dialog.getByRole("button", { name: "알림 켜기" }).click();
      await expect(dialog).toContainText(mode === "deny" ? /알림이 차단됐어요/ : /알림을 지원하지 않아요|홈 화면에 추가/);
      expect(calls).toEqual([]);
      expect(await events()).toEqual(mode === "deny" ? ["permission"] : []);
      await expect(dialog.getByRole("button", { name: "알림 켜기" })).toHaveCount(0);
    });
  }

  test("서버가 해지를 확인해야 기기의 알림 연결을 해제한다", async ({ page }) => {
    const { events } = await installPush(page, "fresh");
    const dialog = await openAssistant(page);
    await dialog.getByRole("button", { name: "미제출 알림" }).click();
    await dialog.getByRole("button", { name: "알림 켜기" }).click();
    await page.route("**/api/v1/student/push/unsubscribe/", (route) =>
      route.fulfill({ json: { subscribed: true } }), { times: 1 });
    const disconnect = dialog.getByRole("button", { name: "알림 끄기" });
    await disconnect.click();
    await expect(dialog).toContainText("알림 설정을 변경하지 못했어요");
    expect(await events()).not.toContain("disconnect");
    await dialog.getByRole("button", { name: "다시 확인" }).click();
    await disconnect.click();
    await expect(dialog).toContainText("이 기기에서 꺼져 있어요.");
    expect(await events()).toContain("disconnect");
  });

  test("알림에서 열면 미제출 목록을 확인하고 닫은 뒤 새로고침해도 다시 열리지 않는다", async ({ page }) => {
    await installStudentApi(page);
    await page.goto(BASE + "/student/dashboard?assistant=pending", { waitUntil: "domcontentloaded" });
    const dialog = page.getByRole("dialog", { name: "학습 도우미" });
    await expect(dialog).toContainText(empty);
    await dialog.getByRole("button", { name: "닫기" }).click();
    await expect(page).toHaveURL(/\/student\/dashboard$/);
    await page.reload();
    await expect(trigger(page)).toHaveAttribute("aria-expanded", "false");
    await expect(dialog).toBeHidden();
  });

  test("학부모 홈에서 학생 전용 질문이나 개인 제출 요청을 열지 않는다", async ({ page }) => {
    await installStudentApi(page, { parentDashboard: true });
    const requests: string[] = [];
    await page.route((url) => surveys(url) || outstanding(url), (route) => {
      requests.push(route.request().url());
      return route.fulfill({ json: { count: 0, results: [] } });
    });
    await page.goto(BASE + "/student/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "우리 아이 요약" })).toBeVisible();
    await expect(trigger(page)).toHaveCount(0);
    expect(requests).toEqual([]);
  });
});

test.describe("학생·학부모 콘텐츠 안정성", () => {
  test.skip(!IS_LOCAL_BASE, "Local route-mock contract spec.");

  for (const width of [390, 1100, 1366]) {
    for (const parentDashboard of [false, true]) {
      test(`학습 현황은 조회 대기·집계 범위를 구분하고 상세 내역을 연다 ${width} ${parentDashboard ? "학부모" : "학생"}`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.clock.setFixedTime(new Date("2026-10-21T00:10:00+09:00"));
        await installStudentApi(page, { parentDashboard });
        const observedScreens = new Set<string>();
        await page.route("**/api/v1/students/me/activity/", async (route) => {
          const request = route.request();
          if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
          const payload = request.postDataJSON();
          // Exercise the real screen emitter against the production contract; fulfill locally.
          expect(assertReleaseRequestSafe({
            mode: "readonly", apiOrigin: "https://api.hakwonplus.com",
            webOrigin: "https://hakwonplus.com", tenantCode: "hakwonplus",
          }, "https://api.hakwonplus.com/api/v1/students/me/activity/", request.method(),
          request.headers()["x-tenant-code"], payload)).toBe("observation");
          observedScreens.add(payload.screen_id);
          await route.fulfill({ status: 204 });
        });
        let releaseGrades!: () => void;
        const gradesReady = new Promise<void>((resolve) => { releaseGrades = resolve; });
        const grades = emptyGrades(701);
        const gradeScopes: (string | null)[] = [];
        // Old results remain part of the explicitly labelled whole-history rate.
        grades.exams[0].submitted_at = "2025-01-01T09:00:00+09:00";
        await page.route(matchesGradesApi, async (route) => {
          const scope = new URL(route.request().url()).searchParams.get("scope");
          gradeScopes.push(scope);
          await gradesReady;
          await route.fulfill({ json: scope === "rows" && width < 1366
            ? { exams: grades.exams, homeworks: grades.homeworks }
            : grades });
        });
        const schedule = [
          { id: 21, title: "기간 밖 수업", date: "2026-09-23" },
          { id: 22, title: "기간 첫날 수업", date: "2026-09-24" },
          { id: 23, title: "오늘 클리닉", date: "2026-10-21", type: "clinic" },
          { id: 24, title: "내일 수업", date: "2026-10-22" },
        ];
        const scopes: (string | null)[] = [];
        await page.route(matchesSessionsApi, (route) => {
          const scope = new URL(route.request().url()).searchParams.get("scope");
          scopes.push(scope);
          return route.fulfill({ json: scope === "home"
            ? { items: schedule.slice(1), has_any_sessions: true }
            : schedule });
        });
        await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded", timeout: 120_000 });
        const card = page.getByRole("region", { name: "학습 현황", exact: true });
        const sessions = card.getByRole("link", { name: /수업·클리닉/ });
        const exams = card.getByRole("link", { name: /시험 합격/ });
        await expect(sessions).toContainText("2회");
        expect(scopes).toEqual(["home"]);
        await expect(exams).toContainText("확인 중");
        await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
        releaseGrades();
        await expect(exams).toContainText("100%");
        await expect(exams).toContainText("전체 판정 결과");
        await expect(card.getByRole("link", { name: /과제 통과/ })).toContainText("기록 없음");
        await expect(page.getByRole("link", { name: "알림", exact: true }).first()).toBeVisible();
        expect(gradeScopes).toEqual(["rows"]);
        await assertNoRenderedHtmlLeak(page);
        const screenshotPath = testInfo.outputPath(`learning-status-${width}-${parentDashboard}.png`);
        await card.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
        await card.screenshot({ path: screenshotPath });
        await testInfo.attach("learning-status", { path: screenshotPath, contentType: "image/png" });
        await verifyStudentLearningSummary(page, BASE);
        expect(scopes).toContain(null);
        expect(gradeScopes).toContain(null);
        await page.reload();
        await expect(exams).toContainText("100%");
        await expect(sessions).toContainText("2회");
        await assertNoRenderedHtmlLeak(page);
        await expect.poll(() => [...observedScreens].sort()).toEqual(parentDashboard ? [] : [
          "student.dashboard.home", "student.grades.home", "student.session.list",
        ]);
      });
    }
  }

  for (const mode of ["홈", "목록", "되돌리기", "자녀 전환"] as const) {
    const switchChild = mode === "자녀 전환";
    const undoEarly = mode === "되돌리기" || switchChild;
    const name = switchChild ? "자녀 전환 중 대기 중인 일정 되돌리기는 처음 선택한 자녀에게 적용된다"
      : undoEarly ? "일정 되돌리기는 같은 항목의 늦은 숨김 이후 저장된다"
        : `일정 숨기기는 ${mode}에서 실패한 항목만 복구한다`;
    test(name, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.clock.setFixedTime(new Date("2026-10-21T09:00:00+09:00"));
      await installStudentApi(page, { parentDashboard: switchChild });
      if (switchChild) {
        await page.route("**/api/v1/core/me/", (route) => route.fulfill({ json: {
          id: 11, username: "parent-11", name: "보호자", is_staff: false, is_superuser: false,
          tenantRole: "parent", linkedStudents: [{ id: 11, name: "학생 11" }, { id: 12, name: "학생 12" }],
        } }));
      }
      const recent = { id: 21, title: "최근 수업", date: "2026-10-20" };
      const other = { id: 23, title: "다른 최근 수업", date: "2026-10-19" };
      const older = { id: 22, title: "이전 수업", date: "2026-09-12" };
      const hidden = new Set<number>();
      const siblingHidden = new Set([recent.id]);
      await page.route(matchesSessionsApi, (route) => {
        const selectedHidden = route.request().headers()["x-student-id"] === "12" ? siblingHidden : hidden;
        const showing = [other, recent].filter((session) => !selectedHidden.has(session.id));
        return route.fulfill({
          json: new URL(route.request().url()).searchParams.get("scope") === "home"
            ? { items: showing, has_any_sessions: true }
            : [older, ...showing],
        });
      });
      let completeHide!: () => void;
      const hideResponse = new Promise<void>((resolve) => { completeHide = resolve; });
      const hidePosts: number[] = [];
      const undoPosts: number[] = [];
      const undoChildren: (string | undefined)[] = [];
      await page.route("**/api/v1/student/sessions/hide/", async (route) => {
        const { id } = route.request().postDataJSON() as { id: number };
        if (switchChild) expect(route.request().headers()["x-student-id"]).toBe("11");
        expect([recent.id, other.id]).toContain(id);
        hidePosts.push(id);
        if (id === other.id) {
          hidden.add(id);
          return route.fulfill({ json: { hidden_ids: [id] } });
        }
        await hideResponse;
        if (undoEarly) {
          hidden.add(id);
          return route.fulfill({ json: { hidden_ids: [...hidden] } });
        }
        await route.fulfill({ status: 400, json: { detail: "일정 숨기기를 다시 시도해주세요." } });
      });
      await page.route("**/api/v1/student/sessions/unhide/", async (route) => {
        const { id } = route.request().postDataJSON() as { id: number };
        const studentId = route.request().headers()["x-student-id"];
        const selectedHidden = studentId === "12" ? siblingHidden : hidden;
        undoPosts.push(id);
        undoChildren.push(studentId);
        selectedHidden.delete(id);
        return route.fulfill({ json: { hidden_ids: [...selectedHidden] } });
      });
      await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
      const selectChild = (id: number) => page.getByRole("tab", { name: `학생 ${id}`, exact: true });
      if (switchChild) await selectChild(11).click();
      const card = page.getByRole("region", { name: "학습 현황", exact: true });
      const schedule = card.getByRole("link", { name: /수업·클리닉/ });
      const pastTab = page.getByRole("button", { name: /^지난 일정(?: \d+)?$/ });
      const row = (id: number) => page.locator(`a[href="/student/sessions/${id}"]`);
      const hideRow = async (id: number) => {
        await row(id).scrollIntoViewIfNeeded();
        const bounds = await row(id).boundingBox();
        if (!bounds) throw new Error("Recent session row has no layout");
        const y = bounds.y + bounds.height / 2;
        await page.mouse.move(bounds.x + bounds.width * 0.8, y);
        await page.mouse.down();
        await page.mouse.move(bounds.x + bounds.width * 0.2, y, { steps: 8 });
        await page.mouse.up();
        await expect(row(id)).toHaveCount(0);
      };
      try {
        await expect(schedule).toContainText("2회");
        await schedule.click();
        await pastTab.click();
        await hideRow(recent.id);
        if (undoEarly) await page.getByRole("button", { name: "되돌리기", exact: true }).click();
        if (switchChild) {
          await expect.poll(() => hidePosts).toEqual([recent.id]);
          await selectChild(12).click();
          await expect(selectChild(12)).toHaveAttribute("aria-selected", "true");
          await expect(schedule).toContainText("1회");
        } else {
          await hideRow(other.id);
          await expect.poll(() => hidden.has(other.id)).toBe(true);
          expect(hidePosts).toEqual([recent.id, other.id]);
        }
        expect(undoPosts).toEqual([]);
        if (mode === "홈") {
          await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "홈", exact: true }).click();
          await openStudentLearningFromHome(page);
          await expect(schedule).toContainText("0회");
          await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
        }
      } finally {
        completeHide();
      }
      if (switchChild) {
        await expect.poll(() => undoChildren).toEqual(["11"]);
        expect(undoPosts).toEqual([recent.id]);
        await expect(schedule).toContainText("1회");
        await selectChild(11).click();
        await expect(schedule).toContainText("2회");
        await page.reload();
        await expect(selectChild(11)).toHaveAttribute("aria-selected", "true");
        await expect(schedule).toContainText("2회");
        return;
      }
      if (undoEarly) {
        await expect(row(recent.id)).toBeVisible();
        await expect(row(other.id)).toHaveCount(0);
        expect(undoPosts).toEqual([recent.id]);
        await expect(page.getByText(`숨김 · ${other.title}`, { exact: true })).toBeVisible();
        await page.reload();
        await pastTab.click();
        await expect(row(recent.id)).toBeVisible();
        await expect(row(other.id)).toHaveCount(0);
        await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "홈", exact: true }).click();
        await openStudentLearningFromHome(page);
        await expect(schedule).toContainText("1회");
        return;
      }
      if (mode === "목록") {
        await expect(row(recent.id)).toBeVisible();
        await expect(row(other.id)).toHaveCount(0);
        await expect(page.getByText(`숨김 · ${other.title}`, { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "되돌리기", exact: true }).click();
        await expect(row(other.id)).toBeVisible();
        expect(undoPosts).toEqual([other.id]);
        await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "홈", exact: true }).click();
        await openStudentLearningFromHome(page);
        await expect(schedule).toContainText("2회");
        return;
      }
      await expect(schedule).toContainText("1회");
      await schedule.click();
      await pastTab.click();
      await expect(row(recent.id)).toBeVisible();
      await expect(row(other.id)).toHaveCount(0);
    });
  }

  for (const source of ["grades", "sessions"] as const) {
    test(`학습 현황은 ${source} 실패를 0으로 숨기지 않고 재시도로 복구한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installStudentApi(page, { parentDashboard: true });
      let retryArmed = false;
      let recovered = false;
      let dataReads = 0;
      let meReads = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.endsWith("/core/me/")) meReads += 1;
      });
      await page.route(source === "grades" ? matchesGradesApi : matchesSessionsApi, async (route) => {
        dataReads += 1;
        if (retryArmed && !recovered) {
          recovered = await page.evaluate(() => document.documentElement.dataset.qaLearningStatusRetry === "true");
        }
        return route.fulfill(recovered
          ? { json: source === "grades" ? emptyGrades() : [] }
          : { status: 400, json: { detail: "temporary read failure" } });
      });
      await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
      const card = page.getByRole("region", { name: "학습 현황", exact: true });
      await expect(card.getByRole("alert")).toContainText(source === "grades" ? "성적을 불러오지 못했어요" : "일정을 불러오지 못했어요");
      await expect(card.getByText("확인 필요", { exact: true }).first()).toBeVisible();
      await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
      if (source === "grades") await expect(card.getByRole("link", { name: /수업·클리닉/ })).toContainText("0회");
      const screenshotPath = testInfo.outputPath(`learning-status-${source}-error.png`);
      await card.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
      await card.screenshot({ path: screenshotPath });
      await testInfo.attach("learning-status-error", { path: screenshotPath, contentType: "image/png" });
      const beforeRetry = dataReads;
      const beforeMe = meReads;
      // The notification hook can independently refetch grades. Only the
      // trusted click on this card should recover the mock response.
      await page.evaluate(() => {
        document.addEventListener("click", (event) => {
          if (!(event.target instanceof Element) || !event.isTrusted) return;
          const button = event.target.closest('section[aria-label="학습 현황"] button');
          if (button?.textContent?.trim() === "다시 시도") {
            document.documentElement.dataset.qaLearningStatusRetry = "true";
          }
        }, { capture: true });
      });
      retryArmed = true;
      await card.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(card.getByRole("alert")).toHaveCount(0);
      await expect(card.getByText("아직 학습 기록이 없어요")).toBeVisible();
      expect(recovered).toBe(true);
      // Notification counts independently read grades too; only document reload is forbidden.
      expect(dataReads).toBeGreaterThan(beforeRetry);
      expect(meReads).toBe(beforeMe);
      await page.reload();
      await expect(card.getByText("아직 학습 기록이 없어요")).toBeVisible();
      await assertNoRenderedHtmlLeak(page);
    });
  }

  test("학습 현황은 실제 0%·보강 완료·미응시·결과 대기를 성적 통계와 같은 기준으로 계산한다", async ({ page }) => {
    await installStudentApi(page);
    const grades = emptyGrades(701);
    grades.exams[0].is_pass = false;
    grades.exams[0].achievement = "FAIL";
    await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
      ...grades,
      exams: grades.exams,
      homeworks: [{ homework_id: 801, enrollment_id: 301, title: "제출할 과제", passed: false, achievement: "FAIL" }],
    } }));
    await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: "학습 현황", exact: true });
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("0%");
    await expect(card.getByRole("link", { name: /과제 통과/ })).toContainText("0%");
    await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
    await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
      ...grades,
      exams: [
        ...grades.exams,
        { ...grades.exams[0], exam_id: 702, is_pass: null, achievement: "REMEDIATED" },
        { ...grades.exams[0], exam_id: 703, is_pass: false, achievement: "NOT_SUBMITTED", meta_status: "NOT_SUBMITTED" },
      ],
    } }));
    await page.reload();
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("50%");
    await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
      ...grades, exams: [{ ...grades.exams[0], is_pass: null, achievement: null }],
    } }));
    await page.reload();
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("결과 대기");
  });

  for (const parentDashboard of [false, true]) {
    test(`학습 현황과 성적 통계의 과제 판정이 일치한다 ${parentDashboard ? "학부모" : "학생"}`, async ({ page }) => {
      await page.setViewportSize({ width: parentDashboard ? 390 : 1366, height: 900 });
      await installStudentApi(page, { parentDashboard });
      const unjudged = {
        homework_id: 801, enrollment_id: 301, title: "판정 대기 과제",
        score: null, max_score: 100, passed: null, achievement: null,
      };
      let homeworks: object[] = [{
        ...unjudged,
        practice_inspection: { solved: 0, total: 15, feedback: "다음 풀이 방법을 확인하세요." },
      }];
      const selections: string[] = [];
      await page.route(matchesGradesApi, (route) => {
        const scope = new URL(route.request().url()).searchParams.get("scope");
        selections.push(route.request().headers()["x-student-id"] ?? "");
        return route.fulfill({ json: scope === "rows" ? { exams: [], homeworks } : { ...emptyGrades(), homeworks } });
      });
      const openDashboard = () => page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
      const learningStatus = page.getByRole("region", { name: "학습 현황", exact: true });
      const passRate = learningStatus.getByRole("link", { name: /과제 통과/ });
      await openDashboard();
      await expect(passRate).toContainText("결과 대기");
      await expect(learningStatus.getByRole("link", { name: "과제 검사 결과 1건 보기" }))
        .toHaveAttribute("href", "/student/grades?view=homework&homework_status=inspection");
      homeworks = [unjudged, { ...unjudged, homework_id: 802, title: "교사 확인 과제", teacher_resolved: true }];
      await page.reload();
      await expect(passRate).toContainText("100%");
      await expect(passRate).toContainText("전체 판정 결과");
      await passRate.click();
      await expect(page).toHaveURL(/\/student\/grades\?view=homework/);
      await page.getByRole("tab", { name: "추이 분석", exact: true }).click();
      const summary = page.getByRole("region", { name: "과제 현황", exact: true });
      await expect(summary).toContainText("100%");
      homeworks = [unjudged, { ...unjudged, homework_id: 802, passed: false, achievement: "FAIL", score: 0 }];
      await openDashboard();
      await expect(passRate).toContainText("0%");
      if (parentDashboard) expect(selections.every((id) => id === "11")).toBe(true);
    });
  }

  for (const date of ["2026-09-23", "2026-10-22"]) {
    test(`학습 현황은 집계 기간 밖 일정 ${date}을 기록 없음으로 오인하지 않는다`, async ({ page }) => {
      const parentDashboard = date === "2026-10-22";
      await page.setViewportSize({ width: parentDashboard ? 390 : 1366, height: 900 });
      await page.clock.setFixedTime(new Date("2026-10-21T00:10:00+09:00"));
      await installStudentApi(page, { parentDashboard });
      await page.route(matchesSessionsApi, (route) => route.fulfill({ json: {
        items: date === "2026-10-22" ? [{ id: 21, title: "기간 밖 수업", date }] : [],
        has_any_sessions: true,
      } }));
      await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
      const card = page.getByRole("region", { name: "학습 현황", exact: true });
      await expect(card.getByRole("link", { name: /수업·클리닉/ })).toContainText("0회");
      await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("기록 없음");
      await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
      await page.reload();
      await expect(card.getByRole("link", { name: /수업·클리닉/ })).toContainText("0회");
      await expect(card.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
      await assertNoRenderedHtmlLeak(page);
    });
  }

  test("학습 현황의 오답 완료율은 판정 대기와 미응시를 제외한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installStudentApi(page, { parentDashboard: true, completedFollowupExam: "correction" });
    const grades = emptyGrades(701);
    await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
      ...grades,
      exams: [
        { ...grades.exams[0], correction_status: "COMPLETED" },
        { ...grades.exams[0], exam_id: 702, correction_status: "NOT_REQUIRED" },
        { ...grades.exams[0], exam_id: 703, correction_status: "PENDING" },
        { ...grades.exams[0], exam_id: 704, correction_status: null },
        { ...grades.exams[0], exam_id: 705, correction_status: "PENDING", achievement: "NOT_SUBMITTED", meta_status: "NOT_SUBMITTED" },
      ],
    } }));
    await page.goto(`${BASE}/student/dashboard?view=learning`, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("region", { name: "학습 현황", exact: true });
    await expect(card.getByRole("link", { name: /오답 완료/ })).toContainText("67%");
    await page.reload();
    await expect(card.getByRole("link", { name: /오답 완료/ })).toContainText("67%");
    await assertNoRenderedHtmlLeak(page);
  });

  test("학습 현황은 오프라인 자녀 전환 중 이전 값이나 0을 표시하지 않고 연결 후 복구한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date("2026-10-21T09:00:00+09:00"));
    await installStudentApi(page, { parentDashboard: true });
    await page.route("**/api/v1/core/me/", (route) => route.fulfill({ json: {
      id: 11, username: "parent-11", name: "보호자", is_staff: false, is_superuser: false,
      tenantRole: "parent", linkedStudents: [{ id: 11, name: "학생 11" }, { id: 12, name: "학생 12" }],
    } }));
    const selectedReads: string[] = [];
    await page.route(matchesSessionsApi, (route) => route.fulfill({ json:
      route.request().headers()["x-student-id"] === "11"
        ? [{ id: 21, title: "첫째만의 수업", date: "2026-10-21" }] : [],
    }));
    await page.route(matchesGradesApi, (route) => {
      const selectedId = route.request().headers()["x-student-id"];
      selectedReads.push(selectedId);
      const grades = emptyGrades(701);
      const passed = selectedId === "11";
      return route.fulfill({ json: {
        ...grades, exams: [{ ...grades.exams[0], is_pass: passed, achievement: passed ? "PASS" : "FAIL" }],
      } });
    });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await page.getByRole("tab", { name: "학생 11", exact: true }).click();
    const card = page.getByRole("region", { name: "학습 현황", exact: true });
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("100%");
    await expect(card.getByRole("link", { name: /수업·클리닉/ })).toContainText("1회");
    // Pause queries through the browser connectivity event while keeping Vite assets available.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.getByRole("tab", { name: "학생 12", exact: true }).click();
    await expect(page.getByRole("tab", { name: "학생 12", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("status").filter({ hasText: "연결을 기다리고 있어요" })).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(page.getByText("아직 학습 기록이 없어요")).toHaveCount(0);
    selectedReads.length = 0;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("0%");
    await expect(card.getByRole("link", { name: /수업·클리닉/ })).toContainText("0회");
    expect(selectedReads.length).toBeGreaterThan(0);
    expect(selectedReads.every((id) => id === "12")).toBe(true);
    await page.reload();
    await expect(page.getByRole("tab", { name: "학생 12", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(card.getByRole("link", { name: /시험 합격/ })).toContainText("0%");
    await assertNoRenderedHtmlLeak(page);
  });

  for (const width of [390, 1366]) {
    for (const area of ["detail", "payments"] as const) {
      test(`수납 ${area} 조회 실패를 구분하고 다시 시도해 복구한다 ${width}`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await installStudentApi(page);
        let recovered = false;
        const invoice = {
          id: 701, invoice_number: "INV-202610-001", billing_year: 2026, billing_month: 10,
          total_amount: 120000, paid_amount: 50000, outstanding_amount: 70000,
          status: "PARTIAL", status_display: "부분 납부", due_date: "2026-10-31", paid_at: null,
        };
        await page.route("**/api/v1/student/fees/**", async (route) => {
          const path = new URL(route.request().url()).pathname;
          const isDetail = path.endsWith("/invoices/701/");
          const isPayments = path.endsWith("/payments/");
          if (!recovered && (area === "detail" ? isDetail : isPayments)) {
            await route.fulfill({ status: 400, json: { detail: "조회를 다시 시도해 주세요." } });
            return;
          }
          await route.fulfill({ json: isDetail
            ? { ...invoice, items: [{ id: 901, description: "<p>10월 수학 수업료</p>", amount: 120000 }] }
            : isPayments ? [{ id: 801, invoice_number: invoice.invoice_number, amount: 50000,
              payment_method_display: "계좌이체", paid_at: "2026-10-09T09:00:00+09:00" }]
              : [invoice] });
        });
        await page.goto(`${BASE}/student/fees`, { waitUntil: "domcontentloaded" });
        const invoiceButton = page.getByRole("button", { name: /2026\.10/ });
        await expect(invoiceButton).toBeVisible();
        if (area === "detail") await invoiceButton.click();
        const errorText = area === "detail" ? "청구서 상세를 불러오지 못했습니다" : "납부 내역을 불러오지 못했습니다";
        await expect(page.getByText(errorText)).toBeVisible();
        await expect(page.getByText("납부 내역이 없습니다")).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath(`fees-${area}-error-${width}.png`), fullPage: true });
        recovered = true;
        await page.getByRole("button", { name: "다시 시도", exact: true }).click();
        await expect(page.getByText(errorText)).toHaveCount(0);
        await expect(page.getByText(area === "detail" ? "10월 수학 수업료" : /계좌이체 ·/)).toBeVisible();
        if (area === "detail") {
          await expect(invoiceButton).toHaveAttribute("aria-expanded", "true");
          await invoiceButton.click();
          await expect(page.getByText("10월 수학 수업료")).toHaveCount(0);
          await invoiceButton.click();
          await expect(page.getByText("10월 수학 수업료")).toBeVisible();
        }
        await assertNoRenderedHtmlLeak(page);
        await page.reload();
        await expect(invoiceButton).toBeVisible();
        await expect(page.getByText(/계좌이체 ·/)).toBeVisible();
        await invoiceButton.click();
        await expect(page.getByText("10월 수학 수업료")).toBeVisible();
        await assertNoRenderedHtmlLeak(page);
      });
    }
  }

  for (const width of [390, 1366]) {
    test(`현재 학습만 집계하고 과거 기록과 예정 시험으로 연결한다 ${width}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installStudentApi(page);
      const exam = { ...emptyGrades(701).exams[0], total_score: 40, is_pass: false, achievement: "FAIL", lecture_active: true };
      const homework = {
        homework_id: 801, enrollment_id: 301, title: "현재 제출 과제", score: null,
        max_score: 10, passed: false, achievement: "NOT_SUBMITTED", submission_state: "needs_submission",
        session_title: "1차시", lecture_title: "현재 수학", lecture_active: true,
      };
      await page.route(matchesGradesApi, (route) => route.fulfill({ json: {
        ...emptyGrades(),
        exams: [
          { ...exam, title: "현재 확인 시험", learning_todo_eligible: true },
          { ...exam, exam_id: 702, title: "종강 특강 시험", lecture_title: "방학특강", lecture_id: 72, lecture_active: false, learning_todo_eligible: false },
          { ...exam, exam_id: 703, title: "결석 시험 기록", learning_todo_eligible: false },
          { ...exam, exam_id: 704, title: "선생님 완료 시험", teacher_resolved: true },
          { ...exam, exam_id: 705, title: "채점 중 시험", submission_pending: true },
        ],
        homeworks: [
          { ...homework, learning_todo_eligible: true },
          { ...homework, homework_id: 802, title: "종강 특강 과제", lecture_title: "방학특강", lecture_id: 72, lecture_active: false, learning_todo_eligible: false },
          { ...homework, homework_id: 803, title: "개강 전 과제", learning_todo_eligible: false },
          { ...homework, homework_id: 804, title: "검토 대기 과제", submission_state: "awaiting_review" },
        ],
      } }));
      await page.route("**/api/v1/student/dashboard/", (route) => route.fulfill({ json: {
        notices: [], today_sessions: [], badges: { clinic_upcoming: true, clinic_upcoming_count: 2 },
      } }));
      await page.route((url) => url.pathname === "/api/v1/student/exams/", (route) => {
        expect(new URL(route.request().url()).searchParams.get("include_upcoming")).toBe("true");
        return route.fulfill({ json: { items: [
          { id: 711, title: "시작일 없는 미응시 시험", open_at: null, close_at: null },
          { id: 712, title: "내일 예정 시험", open_at: new Date(Date.now() + 86_400_000).toISOString(), close_at: null },
          { id: 713, title: "결석 이력 시험", open_at: null, learning_todo_eligible: false },
          { id: 701, title: "현재 확인 시험", open_at: null },
          { id: 702, title: "새 수강에 다시 배정된 시험", open_at: null },
        ] } });
      });
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const todo = page.locator("[data-guide='dash-todo']");
      await expect(todo.getByText("7건", { exact: true })).toBeVisible();
      await expect(todo.getByRole("link", { name: /시험 확인 필요 1건/ })).toHaveAttribute("href", "/student/grades");
      await expect(todo.getByRole("link", { name: /과제 제출 필요 1건/ })).toHaveAttribute("href", "/student/grades?view=homework");
      await expect(todo.getByText(/종강 특강|결석 시험|선생님 완료|개강 전|검토 대기|채점 중/)).toHaveCount(0);
      await assertNoRenderedHtmlLeak(page);
      await testInfo.attach(`todo-current-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(todo.getByText("7건", { exact: true })).toBeVisible();
      await todo.getByRole("link", { name: /과제 제출 필요/ }).click();
      await expect(page).toHaveURL(/\/student\/grades\?view=homework$/);
      await expect(page.getByText("종료된 강의 과제", { exact: true })).toBeVisible();
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
      await todo.getByRole("link", { name: /확인할 시험/ }).click();
      await expect(page.getByRole("region", { name: "예정 시험" }).getByText("내일 예정 시험", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /내일 예정 시험/ })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "응시 가능" }).getByRole("link", { name: /시작일 없는 미응시 시험/ })).toHaveAttribute("href", "/student/exams/711");
      await expect(page.getByRole("region", { name: "응시 가능" }).getByRole("link", { name: /새 수강에 다시 배정된 시험/ })).toHaveAttribute("href", "/student/exams/702");
      await assertNoRenderedHtmlLeak(page);
      await testInfo.attach(`todo-exams-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });

    test(`학부모 성적 조회 실패는 안정 상태로 표시하지 않고 복구한다 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installStudentApi(page, { parentDashboard: true });
      let releaseDashboard!: () => void;
      const dashboardReady = new Promise<void>((resolve) => { releaseDashboard = resolve; });
      await page.route("**/api/v1/student/dashboard/", async (route) => {
        await dashboardReady;
        await route.fallback();
      });
      let failed = true;
      let recoveredReads = 0;
      await page.route(matchesGradesApi, (route) => {
        if (failed) return route.fulfill({ status: 503, json: { detail: "temporary grade failure" } });
        recoveredReads += 1;
        return route.fulfill({ json: emptyGrades() });
      });
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
      const summary = page.getByRole("region", { name: "우리 아이 요약" });
      const schedule = summary.getByText("오늘 일정", { exact: true }).locator("..");
      try {
        await expect(schedule).toContainText("확인 중");
      } finally {
        releaseDashboard();
      }
      await expect(summary.getByText("확인 필요", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
      await expect(summary.getByText("정리됨", { exact: true })).toHaveCount(0);
      await expect(summary.getByText("안정", { exact: true })).toHaveCount(0);
      await expect(schedule).toContainText("0개");
      await expect(summary.getByText("보충 필요", { exact: true }).locator("..")).toContainText("확인 필요");
      const failure = page.getByRole("alert").filter({ hasText: "일부 정보를 확인하지 못했어요" });
      await expect(page.getByRole("link", { name: "알림 수 확인 실패" })).toBeVisible({ timeout: 15_000 });
      failed = false;
      await failure.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(summary.getByText("정리됨", { exact: true })).toBeVisible();
      expect(recoveredReads).toBe(1);
      await assertNoRenderedHtmlLeak(page);
    });
  }

  for (const width of [1366, 390]) {
    test(`제출한 과제와 재시험은 할 일에서 빠지고 검토 후 재제출 필요 상태가 돌아온다 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      let submitted = false;
      await installStudentApi(page, { pendingTodoSubmission: () => submitted });
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const todo = page.locator("[data-guide='dash-todo']");
      await expect(todo.getByRole("link", { name: /시험 확인 필요/ })).toBeVisible();
      await expect(todo.getByRole("link", { name: /과제 제출 필요/ })).toBeVisible();

      submitted = true;
      await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(todo.getByRole("link", { name: /시험 확인 필요/ })).toHaveCount(0);
      await expect(todo.getByRole("link", { name: /과제 제출 필요/ })).toHaveCount(0);
      await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page.getByRole("button", { name: /제출됨 · 파일 수정 가능.*재제출 과제/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /재제출 시험/ })).toHaveCount(0);

      submitted = false;
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(todo.getByRole("link", { name: /시험 확인 필요/ })).toBeVisible();
      await expect(todo.getByRole("link", { name: /과제 제출 필요/ })).toBeVisible();
      await assertNoRenderedHtmlLeak(page);
    });
  }

  for (const width of [1366, 1100, 390]) {
    test(`제출한 시험은 채점 전에도 예정 시험 할 일에서 빠진다 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installStudentApi(page, { pendingSubmittedExam: true });
      await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      for (let pass = 0; pass < 2; pass += 1) {
        const todo = page.locator("[data-guide='dash-todo']");
        await expect(todo.getByText(/확인할 시험 2건/)).toBeVisible();
        await expect(todo.getByText("아직 제출하지 않은 시험, 처리가 실패한 시험", { exact: true })).toBeVisible();
        await expect(todo.getByText(/제출한 온라인 시험/)).toHaveCount(0);
        await assertNoRenderedHtmlLeak(page);
        if (pass === 0) await page.reload({ waitUntil: "domcontentloaded" });
      }
      await page.goto(`${BASE}/student/exams`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page.getByText("제출한 온라인 시험", { exact: true })).toBeVisible();
      await expect(page.getByText("채점 대기", { exact: true }).first()).toBeVisible();
    });
  }
  for (const mode of ["retest", "correction"] as const) {
    for (const width of [1366, 390]) {
      test(`제출 후 예정 시험에서 빠져도 ${mode} 할 일은 유지한다 ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await installStudentApi(page, { pendingSubmittedExam: true, completedFollowupExam: mode });
        await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        for (let pass = 0; pass < 2; pass += 1) {
          const todo = page.locator("[data-guide='dash-todo']");
          const upcoming = todo.getByRole("link", { name: /^확인할 시험 / });
          const followup = todo.getByRole("link", { name: mode === "correction" ? /^오답 미완료 / : /^시험 확인 필요 / });
          await expect(todo.getByRole("heading", { name: "확인할 일이 있어요", exact: true })).toBeVisible();
          await expect(upcoming).toContainText("아직 제출하지 않은 시험, 처리가 실패한 시험");
          await expect(followup).toContainText("채점 완료 시험");
          await expect(upcoming.filter({ hasText: "채점 완료 시험" })).toHaveCount(0);
          await assertNoRenderedHtmlLeak(page);
          if (pass === 0) await page.reload({ waitUntil: "domcontentloaded" });
        }
      });
    }
  }
  test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

  test("여러 번 이스케이프된 공지 HTML을 안전하게 복원하고 붙여넣기 레이아웃을 격리한다", async ({ page }) => {
    await installStudentApi(page);
    await page.goto(`${BASE}/student/notices/77`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const content = page.locator(".stu-html-content");
    await expect(content).toContainText("학생과 학부모님께 드리는 안내입니다.");
    await expect(content).not.toContainText("<p style=");
    await expect(content.locator("p")).toHaveCount(1);
    await expect(content.locator("[style]")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    await page.setViewportSize({ width: 320, height: 720 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect.poll(() => content.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left >= -1 && rect.right <= window.innerWidth + 1;
    })).toBe(true);
  });

  test("같은 기기의 다른 학생은 동일 시험의 새 성적 읽음 상태를 공유하지 않는다", async ({ page }) => {
    let profileId = 11;
    await installStudentApi(page, { profileId: () => profileId, examId: 501 });

    await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("1개의 알림")).toBeVisible();

    await page.goto(`${BASE}/student/notifications`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("공통 진단평가", { exact: true })).toBeVisible();
    await expect(page.getByLabel("1개의 알림")).toHaveCount(0);

    profileId = 22;
    await page.goto(`${BASE}/student/grades`, { waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("1개의 알림")).toBeVisible();
  });

  test("학부모 내 비밀번호는 읽기 전용 학생 프로필이 아닌 공용 계정 API로 변경한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installStudentApi(page, { parentReadOnly: true });
    await page.goto(`${BASE}/student/profile`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect(page.getByText("학부모 계정으로 로그인 중입니다.")).toBeVisible();
    await page.getByRole("button", { name: "비밀번호 변경하기" }).click();
    await page.getByPlaceholder("현재 비밀번호", { exact: true }).fill("old-parent-password");
    await page.getByPlaceholder("새 비밀번호", { exact: true }).fill("new-parent-password");
    await page.getByPlaceholder("새 비밀번호 확인").fill("new-parent-password");
    const checklist = page.getByRole("group", { name: "새 비밀번호 확인 사항" });
    await expect(checklist).toContainText("4자 이상");
    await expect(checklist).toContainText("현재 비밀번호와 다름");
    await expect(checklist).toContainText("확인 입력과 일치");
    await page.getByRole("button", { name: "새 비밀번호 보기" }).click();
    await expect(page.getByPlaceholder("새 비밀번호", { exact: true })).toHaveAttribute("type", "text");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const passwordRequest = page.waitForRequest((request) => (
      request.method() === "POST"
      && new URL(request.url()).pathname.endsWith("/core/change-password/")
    ));
    await page.getByRole("button", { name: "비밀번호 변경", exact: true }).click();

    const request = await passwordRequest;
    expect(request.postDataJSON()).toEqual({
      old_password: "old-parent-password",
      new_password: "new-parent-password",
    });
  });

  test("커뮤니티 첫 화면에서 질문·답변·공지·자료·게시판·상담을 바로 찾고 딥링크를 유지한다", async ({ page }) => {
    await installStudentApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect(page.getByRole("heading", { name: "커뮤니티에서 무엇을 할까요?" })).toBeVisible();
    const questionAction = page.getByRole("button", { name: "질문하기", exact: true });
    await expect(questionAction).toBeVisible();
    await expect(page.getByText("모르는 문제나 수업 내용을 선생님께 바로 물어보세요.", { exact: true })).toBeVisible();
    await expect(questionAction).toHaveCSS("padding-top", "13px");
    expect(await questionAction.evaluate((element) => getComputedStyle(element).backgroundImage)).not.toBe("none");
    for (const entry of ["내 질문과 답변", "공지", "자료", "게시판", "상담"]) {
      await expect(page.getByRole("button", { name: new RegExp(`^${entry}`) })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: /^내 질문과 답변/ })).toHaveCSS("padding-top", "10px");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    const materialsEntry = page.getByRole("button", { name: /^자료/ });
    await materialsEntry.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/student\/community\?tab=materials$/);
    await expect(page.getByText("등록된 자료가 없습니다", { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "자료실", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "커뮤니티 처음으로", exact: true })).toHaveCSS("border-top-width", "1px");

    const tabs = page.getByRole("group", { name: "커뮤니티 메뉴" });
    await tabs.getByRole("button", { name: "자료실", exact: true }).focus();
    await page.keyboard.press("Home");
    await expect(tabs.getByRole("button", { name: "공지사항", exact: true })).toBeFocused();
    await expect(page).toHaveURL(/\/student\/community\?tab=notice$/);
    await page.keyboard.press("End");
    await expect(tabs.getByRole("button", { name: "상담", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.getByRole("button", { name: "공지사항", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.getByRole("button", { name: "상담", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.getByRole("button", { name: "QnA", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.getByRole("button", { name: "자료실", exact: true })).toBeFocused();
    await expect(tabs.getByRole("button", { name: "자료실", exact: true })).toHaveAttribute("tabindex", "0");

    await page.getByRole("button", { name: "QnA", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/community\?tab=qna$/);
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toBeVisible();
    await page.getByPlaceholder("질문 제목").fill("뒤로가기로 보존할 질문");
    await expect(page.locator(".community-draft-status")).toContainText("초안 저장됨");

    await page.goBack();
    await expect(page).toHaveURL(/\/student\/community\?tab=materials$/);
    await expect(page.getByPlaceholder("질문 제목")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "자료실", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.goForward();
    await expect(page).toHaveURL(/\/student\/community\?tab=qna$/);
    await expect(page.getByPlaceholder("질문 제목")).toHaveCount(0);
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("뒤로가기로 보존할 질문");
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page.getByRole("button", { name: "QnA", exact: true })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "커뮤니티 처음으로", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/community$/);
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(page.getByRole("heading", { name: "커뮤니티에서 무엇을 할까요?" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto(`${BASE}/student/community?tab=invalid`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "커뮤니티에서 무엇을 할까요?" })).toBeVisible();
  });

  test("학생 홈과 메뉴의 게시판·자료실 링크가 목록, 상세, 첨부파일까지 연결된다", async ({ page }, testInfo) => {
    await installStudentApi(page);
    const board = {
      id: 181, post_type: "board", title: "게시판 안내", content: "<p>함께 읽는 글입니다.</p>",
      created_by: 1, created_by_display: "담당 선생님", created_at: "2026-09-20T09:00:00+09:00",
      mappings: [], attachments: [],
    };
    const materials = {
      id: 182, post_type: "materials", title: "1차시 학습 자료", content: "<p>복습 자료입니다.</p>",
      created_by: 1, created_by_display: "담당 선생님", created_at: "2026-09-20T09:00:00+09:00",
      mappings: [], attachments: [{ id: 1701, original_name: "복습.pdf", content_type: "application/pdf", size_bytes: 1024 }],
    };
    await page.route(/\/community\/posts\/(board|materials)\/(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: [route.request().url().includes("/board/") ? board : materials] });
    });
    await page.route(/\/community\/posts\/(181|182)\/(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: route.request().url().includes("/181/") ? board : materials });
    });
    await page.route(/\/community\/posts\/182\/attachments\/1701\/download\/(?:\?.*)?$/, async (route) => {
      await route.fulfill({ json: {
        url: "data:application/pdf;base64,JVBERi0xLjQKJUVPRgo=",
        original_name: "복습.pdf",
      } });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const shortcuts = page.locator("details").filter({ has: page.locator("summary", { hasText: "자주 쓰는 일" }) });
    await shortcuts.locator("summary").click();
    await expect(shortcuts).toBeVisible();
    const boardLink = shortcuts.getByRole("link", { name: /게시판/ });
    const materialsLink = shortcuts.getByRole("link", { name: /자료실/ });
    await expect(boardLink).toHaveAttribute("href", "/student/community?tab=board");
    await expect(materialsLink).toHaveAttribute("href", "/student/community?tab=materials");
    expect((await boardLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const mobileScreenshot = testInfo.outputPath("student-content-shortcuts-390.png");
    await page.screenshot({ path: mobileScreenshot, fullPage: true });
    await testInfo.attach("student-content-shortcuts-390", { path: mobileScreenshot, contentType: "image/png" });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1366, height: 900 });
    const desktopScreenshot = testInfo.outputPath("student-content-shortcuts-1366.png");
    await page.screenshot({ path: desktopScreenshot, fullPage: true });
    await testInfo.attach("student-content-shortcuts-1366", { path: desktopScreenshot, contentType: "image/png" });
    await page.setViewportSize({ width: 390, height: 844 });

    await boardLink.click();
    await expect(page).toHaveURL(/\/student\/community\?tab=board$/);
    await expect(page.getByRole("button", { name: "게시판", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /게시판 안내/ }).click();
    await expect(page.getByRole("heading", { name: "게시판 안내" })).toBeVisible();
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page.getByRole("button", { name: /게시판 안내/ })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "게시판", exact: true })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "메뉴 열기" }).click();
    const drawer = page.getByRole("dialog", { name: "메뉴" });
    await expect(drawer.getByRole("link", { name: "커뮤니티", exact: true })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "게시판", exact: true })).toHaveAttribute("href", "/student/community?tab=board");
    await drawer.getByRole("link", { name: "자료실", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/community\?tab=materials$/);
    await page.getByRole("button", { name: /1차시 학습 자료/ }).click();
    await expect(page.getByRole("heading", { name: "1차시 학습 자료" })).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /복습.pdf/ }).click();
    expect((await downloadPromise).suggestedFilename()).toBe("복습.pdf");
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page.getByRole("button", { name: /1차시 학습 자료/ })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "자료실", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await expect(page).toHaveURL(/\/student\/community\?tab=board$/);
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("게시판·자료실 직접 URL은 조회 실패 뒤 재시도로 빈 상태를 구분한다", async ({ page }) => {
    await installStudentApi(page);
    const recover = { board: false, materials: false };
    await page.route(/\/community\/posts\/(board|materials)\/(?:\?.*)?$/, async (route) => {
      const kind = route.request().url().includes("/board/") ? "board" : "materials";
      if (recover[kind]) {
        await route.fulfill({ json: [] });
      } else {
        await route.fulfill({ status: 503, json: { detail: "temporary content failure" } });
      }
    });

    await page.setViewportSize({ width: 390, height: 844 });
    for (const [kind, error, empty] of [
      ["board", "게시물을 불러오지 못했습니다", "등록된 게시물이 없습니다"],
      ["materials", "자료를 불러오지 못했습니다", "등록된 자료가 없습니다"],
    ] as const) {
      await page.goto(`${BASE}/student/community?tab=${kind}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page.getByText(error, { exact: true })).toBeVisible();
      recover[kind] = true;
      await page.getByRole("button", { name: "다시 시도" }).click();
      await expect(page.getByText(empty, { exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });

  test("영상 홈·차시·재생목록은 다중 이스케이프 HTML을 일반 텍스트로만 표시한다", async ({ page }) => {
    await installStudentApi(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect(page.getByText("고등 수학", { exact: true })).toBeVisible();
    await assertNoRenderedHtmlLeak(page);

    await page.locator('a[href="/student/video/courses/71"]').click();
    await expect(page.getByRole("heading", { name: "고등 수학" })).toBeVisible();
    await expect(page.getByText("1차시 · 미적분", { exact: true })).toBeVisible();
    await assertNoRenderedHtmlLeak(page);

    await page.getByRole("link", { name: /1차시 · 미적분/ }).click();
    await expect(page.getByText("극한의 기본", { exact: true })).toBeVisible();
    await assertNoRenderedHtmlLeak(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoRenderedHtmlLeak(page);
  });

  for (const width of [390, 1366]) {
    for (const detail of ["course", "session"] as const) {
      test(`영상 목록에서 11초 뒤 ${detail}로 이동해도 강의 목록을 재사용한다 (${width}px)`, async ({ page }) => {
        await installStudentApi(page);
        await page.setViewportSize({ width, height: 900 });
        const isCatalogGet = (request: { method(): string; url(): string }) =>
          request.method() === "GET" && new URL(request.url()).pathname === "/api/v1/student/video/me/";
        let catalogGets = 0;
        page.on("request", (request) => { if (isCatalogGet(request)) catalogGets++; });
        const firstCatalog = page.waitForResponse((response) => isCatalogGet(response.request()));
        await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        expect((await firstCatalog).status()).toBe(200);
        const course = page.locator('a[href="/student/video/courses/71"]');
        const session = page.getByRole("link", { name: /1차시 · 미적분/ });
        await expect(course).toBeVisible();
        await page.evaluate(() => { document.documentElement.dataset.catalogTestDocument = "initial"; });

        if (detail === "session") {
          await course.click();
          await expect(session).toBeVisible();
        }
        expect(catalogGets).toBe(1);
        const clock = await page.evaluate(() => Date.now());
        await page.clock.setFixedTime(clock + 11_000);

        await (detail === "course" ? course : session).click();
        if (detail === "course") {
          await expect(page).toHaveURL(/\/student\/video\/courses\/71$/);
          await expect(page.getByRole("heading", { name: "고등 수학" })).toBeVisible();
          await expect(session).toBeVisible();
        } else {
          await expect(page).toHaveURL(/\/student\/video\/sessions\/24(?:\?|$)/);
          await expect(page.getByText("극한의 기본", { exact: true })).toBeVisible();
        }
        await expect(page.locator("html")).toHaveAttribute("data-catalog-test-document", "initial");
        expect(catalogGets).toBe(1);
      });
    }
  }

  test("종료 강의는 현재 강의 뒤 접힌 읽기 전용 시청 기록으로 표시한다", async ({ page }) => {
    await installStudentApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const ended = page.getByTestId("ended-lecture-history");
    await expect(page.getByText("고등 수학", { exact: true })).toBeVisible();
    await expect(ended).toContainText("종료된 강의");
    await expect(page.getByText("2026 겨울 종강반", { exact: true })).not.toBeVisible();
    await ended.locator("summary").click();
    await expect(page.getByText("2026 겨울 종강반", { exact: true })).toBeVisible();
    await expect(ended).toContainText("4/6");
    await expect(ended).toContainText("9회");
    await expect(ended).toContainText("1시간 30분 시청");
    await expect(ended.locator("a")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("공지 상세는 이미지 presign 실패를 파일별 오류와 재시도로 복구한다", async ({ page }) => {
    const scenario = await installStudentApi(page, { imageNotice: true });
    await page.goto(`${BASE}/student/notices/77`, { waitUntil: "domcontentloaded", timeout: 120_000 });

    await expect(page.getByText("이미지 로딩 중…").first()).toBeVisible();
    scenario.rejectFirstImage();
    await expect(page.getByRole("alert", { name: "첫 번째 이미지.png 미리보기 오류" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    const attemptsBeforeRetry = scenario.firstImageAttempts();
    scenario.allowFirstImage();
    await page.getByRole("button", { name: "첫 번째 이미지.png 다시 시도" }).click();
    await expect(page.getByRole("img", { name: "첫 번째 이미지.png" })).toBeVisible();
    expect(scenario.firstImageAttempts()).toBeGreaterThan(attemptsBeforeRetry);
  });

  test("커뮤니티 공지 상세도 이미지 presign 실패를 파일별로 재시도한다", async ({ page }) => {
    const scenario = await installStudentApi(page, { imageNotice: true });
    await page.goto(`${BASE}/student/community?tab=notice`, { waitUntil: "domcontentloaded", timeout: 120_000 });

    const noticeRow = page.getByText("이미지 공지", { exact: true });
    await expect(noticeRow).toBeVisible({ timeout: 30_000 });
    await noticeRow.click();
    await expect(page.getByText("이미지 로딩 중…").first()).toBeVisible();
    scenario.rejectFirstImage();
    await expect(page.getByRole("alert", { name: "첫 번째 이미지.png 미리보기 오류" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    const attemptsBeforeRetry = scenario.firstImageAttempts();
    scenario.allowFirstImage();
    await page.getByRole("button", { name: "첫 번째 이미지.png 다시 시도" }).click();
    await expect(page.getByRole("img", { name: "첫 번째 이미지.png" })).toBeVisible();
    expect(scenario.firstImageAttempts()).toBeGreaterThan(attemptsBeforeRetry);
  });

  test("공지 상세는 presign 성공 뒤 이미지 응답 실패도 파일별로 재시도한다", async ({ page }) => {
    const scenario = await installStudentApi(page, { imageNotice: true, imageDeliveryFailure: true });
    await page.goto(`${BASE}/student/notices/77`, { waitUntil: "domcontentloaded", timeout: 120_000 });

    await expect(page.getByRole("alert", { name: "첫 번째 이미지.png 미리보기 오류" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    const attemptsBeforeRetry = scenario.firstImageAttempts();
    scenario.allowFirstImage();
    await page.getByRole("button", { name: "첫 번째 이미지.png 다시 시도" }).click();
    await expect(page.getByRole("img", { name: "첫 번째 이미지.png" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    expect(scenario.firstImageAttempts()).toBeGreaterThan(attemptsBeforeRetry);
  });

  test("커뮤니티 공지 상세도 presign 성공 뒤 이미지 응답 실패를 파일별로 재시도한다", async ({ page }) => {
    const scenario = await installStudentApi(page, { imageNotice: true, imageDeliveryFailure: true });
    await page.goto(`${BASE}/student/community?tab=notice`, { waitUntil: "domcontentloaded", timeout: 120_000 });

    const noticeRow = page.getByText("이미지 공지", { exact: true });
    await expect(noticeRow).toBeVisible({ timeout: 30_000 });
    await noticeRow.click();
    await expect(page.getByRole("alert", { name: "첫 번째 이미지.png 미리보기 오류" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    const attemptsBeforeRetry = scenario.firstImageAttempts();
    scenario.allowFirstImage();
    await page.getByRole("button", { name: "첫 번째 이미지.png 다시 시도" }).click();
    await expect(page.getByRole("img", { name: "첫 번째 이미지.png" })).toBeVisible();
    await expect(page.getByRole("img", { name: "두 번째 이미지.png" })).toBeVisible();
    expect(scenario.firstImageAttempts()).toBeGreaterThan(attemptsBeforeRetry);
  });

  test("알림 집계 재시도 중에는 0건으로 단정하지 않고 성공 뒤에만 빈 상태를 확정한다", async ({ page }) => {
    const scenario = await installStudentApi(page, { notificationClinic: "retry-success" });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect.poll(() => scenario.notificationClinicAttempts(), { timeout: 10_000 }).toBe(2);
    await expect(page.getByRole("link", { name: "알림 수 확인 중" })).toBeVisible();
    await expect(page.getByText("할 일을 확인하고 있어요", { exact: true })).toBeVisible();
    scenario.allowNotificationClinicRetry();
    await expect(page.getByRole("link", { name: "알림", exact: true })).toBeVisible();
    await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true }).first()).toBeVisible();
  });

  for (const width of [390, 1366]) {
    for (const { parentDashboard, agedNotificationCache, label } of [
      { parentDashboard: false, agedNotificationCache: false, label: "학생" },
      { parentDashboard: true, agedNotificationCache: false, label: "학부모" },
      { parentDashboard: true, agedNotificationCache: true, label: "학부모 31초 뒤" },
    ]) {
      test(`홈 일부 조회는 실패한 요청만 다시 시도한다 (${width}px ${label})`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await installStudentApi(page, { parentDashboard, examId: agedNotificationCache ? 77 : undefined });
        const paths = [
          "/api/v1/student/dashboard/", "/api/v1/student/sessions/me/", "/api/v1/student/grades/",
          "/api/v1/student/exams/", "/api/v1/clinic/participants/",
        ];
        const healthyReads = new Map<string, number>();
        page.on("request", (request) => {
          const url = new URL(request.url());
          if (request.method() !== "GET") return;
          const path = url.pathname === "/api/v1/community/posts/" && url.searchParams.get("post_type") === "qna"
            ? "qna" : url.pathname;
          if (path === "qna" || paths.includes(path)) {
            healthyReads.set(path, (healthyReads.get(path) ?? 0) + 1);
          }
        });

        let allowCounsel = false;
        let releaseCounsel!: () => void;
        const counselReady = new Promise<void>((resolve) => { releaseCounsel = resolve; });
        const counselSelections: (string | undefined)[] = [];
        await page.route((url) => url.pathname === "/api/v1/community/posts/" && url.searchParams.get("post_type") === "counsel", async (route) => {
          if (route.request().method() !== "GET") return route.fallback();
          counselSelections.push(route.request().headers()["x-student-id"]);
          if (!allowCounsel) return route.fulfill({ status: 503, json: { detail: "상담 조회 실패" } });
          await counselReady;
          const now = new Date().toISOString();
          return route.fulfill({ json: { count: 1, results: [{
            id: 982, title: "새 상담 답변", post_type: "counsel", content: "답변을 확인해 주세요.",
            created_by: 11, created_at: now, updated_at: now, replies_count: 1, mappings: [], attachments: [],
          }] } });
        });

        try {
          await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
          const failure = page.getByRole("alert").filter({ hasText: "일부 정보를 확인하지 못했어요" });
          await expect(failure).toBeVisible();
          const learning = parentDashboard ? page.getByRole("region", { name: "학습 현황" }) : page.getByRole("link", { name: /QR 출석/ });
          await expect(learning).toBeVisible();
          expect(Object.fromEntries(healthyReads)).toEqual(Object.fromEntries([...paths, "qna"].map((path) => [path, 1])));
          const failedReads = counselSelections.length;
          expect(failedReads).toBeGreaterThan(0);
          const documentStart = await page.evaluate(() => performance.timeOrigin);
          const healthyLearningContent = agedNotificationCache ? await learning.innerText() : null;
          if (agedNotificationCache) {
            // Age dependency cache entries past 30s without advancing timers or reloading the document.
            await page.evaluate(() => {
              const now = Date.now.bind(Date);
              Date.now = () => now() + 31_000;
            });
          }
          allowCounsel = true;
          if (parentDashboard && !agedNotificationCache) await page.evaluate(() => window.dispatchEvent(new Event("offline")));
          await failure.getByRole("button", { name: "다시 시도", exact: true }).click();
          if (parentDashboard && !agedNotificationCache) {
            const waiting = page.getByRole("status").filter({ hasText: "연결되면 일부 정보를 다시 확인해요." });
            await expect(waiting.getByRole("button", { name: "연결 대기 중" })).toBeDisabled();
            await expect(learning).toBeVisible();
            expect(counselSelections).toHaveLength(failedReads);
            await page.evaluate(() => window.dispatchEvent(new Event("online")));
          }
          await expect.poll(() => counselSelections.length).toBe(failedReads + 1);
          expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
          const retrying = page.getByRole("status").filter({ hasText: "일부 정보를 다시 확인하고 있어요" });
          const retryButton = retrying.getByRole("button", { name: "다시 확인 중" });
          await expect(retryButton).toBeDisabled();
          expect(await retryButton.locator(".ds-button__label").evaluate((label) => label.scrollWidth - label.clientWidth)).toBeLessThanOrEqual(1);
          await expect(learning).toBeVisible();
          if (healthyLearningContent !== null) expect(await learning.innerText()).toBe(healthyLearningContent);
          if (parentDashboard) {
            const summary = page.getByRole("region", { name: "우리 아이 요약" });
            await expect(summary.getByText("오늘 일정", { exact: true }).locator("..")).toContainText("0개");
            await expect(summary.getByText("보충 필요", { exact: true }).locator("..")).toContainText("0건");
          }
          await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true })).toHaveCount(0);
          await page.screenshot({ path: testInfo.outputPath("home-retrying.png"), animations: "disabled" });

          releaseCounsel();
          await expect(failure).toHaveCount(0);
          await expect(retrying).toHaveCount(0);
          await expect(page.getByRole("link", { name: agedNotificationCache ? "알림, 2개" : "알림, 1개", exact: true })).toBeVisible();
          if (healthyLearningContent !== null) {
            expect(await learning.innerText()).toBe(healthyLearningContent);
            expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
          }
          expect(Object.fromEntries(healthyReads)).toEqual(Object.fromEntries([...paths, "qna"].map((path) => [path, 1])));
          if (parentDashboard) expect(counselSelections).toEqual(Array<string>(failedReads + 1).fill("11"));
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
          await page.screenshot({ path: testInfo.outputPath("home-recovered.png"), animations: "disabled" });
        } finally {
          releaseCounsel();
        }
      });
    }

    test(`시험 조회가 끝나기 전에는 오늘 할 일을 0건으로 단정하지 않는다 (${width}px)`, async ({ page }) => {
      await installStudentApi(page);
      await page.setViewportSize({ width, height: 900 });
      let releaseExams!: () => void;
      const examsReady = new Promise<void>((resolve) => { releaseExams = resolve; });
      let seenExams = 0;
      await page.route((url) => url.pathname === "/api/v1/student/exams/", async (route) => {
        seenExams += 1;
        await examsReady;
        await route.fallback();
      });

      try {
        await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        await expect.poll(() => seenExams).toBeGreaterThan(0);
        await expect(page.getByRole("link", { name: "알림", exact: true })).toBeVisible();
        await expect(page.getByText("할 일을 확인하고 있어요", { exact: true })).toBeVisible();
        await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true })).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

        releaseExams();
        await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true }).first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      } finally {
        releaseExams();
      }
    });
  }

  test("알림 하위 조회 실패는 탭과 대시보드에서 오류로 남고 0건 문구를 숨긴다", async ({ page }) => {
    await installStudentApi(page, { notificationClinic: "failure" });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect(page.getByRole("link", { name: "알림 수 확인 중" })).toBeVisible();
    await expect(page.getByRole("link", { name: "알림 수 확인 실패" }), { timeout: 12_000 }).toBeVisible();
    await expect(page.getByText("일부 할 일을 확인하지 못했어요", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true })).toHaveCount(0);
    await expect(page.getByText("정리됨", { exact: true })).toHaveCount(0);
  });

  test("학생 프로필 조회 실패도 답변 알림 0건으로 축소하지 않는다", async ({ page }) => {
    await installStudentApi(page, { failProfile: true });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await expect(page.getByRole("link", { name: "알림 수 확인 실패" }), { timeout: 15_000 }).toBeVisible();
    await expect(page.getByText("일부 할 일을 확인하지 못했어요", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("오늘은 급한 일이 없어요", { exact: true })).toHaveCount(0);
  });

  test("홈은 이 학생의 재생 가능한 영상만 이어보기로 열고 완료·접근 변경을 반영한다", async ({ page }) => {
    await installStudentApi(page);
    let completed = false;
    let blocked = false;
    const playbackMethods: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/501/playback/")) playbackMethods.push(request.method());
    });
    await page.route("**/student/video/sessions/24/videos/**", route => route.fulfill({ json: { items: [{
      id: 501, title: "이어볼 강의", session_id: 24, enrollment_id: 301, duration: 420,
      last_position: 82, completed, status: "READY", access_mode: blocked ? "BLOCKED" : "FREE_REVIEW",
    }] } }));
    await page.goto(`${BASE}/student/dashboard`);
    const resume = page.getByRole("region", { name: "이어서 보기" });
    await page.evaluate(() => {
      const raw = JSON.stringify({ videoId: 501, sessionId: 24, enrollmentId: 301, position: 82, savedAt: Date.now() });
      localStorage.setItem("student-recent-lesson-video:hakwonplus:user:99", raw);
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
    await expect(resume).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem("student-recent-lesson-video:hakwonplus:user:11",
      localStorage.getItem("student-recent-lesson-video:hakwonplus:user:99")!));
    await page.reload();
    await expect(resume).toContainText("1:22");
    expect(playbackMethods).toEqual([]);
    await resume.getByRole("link", { name: "이어서 재생" }).click();
    await expect(page).toHaveURL(/video\/play\?video=501&session=24&enrollment=301$/);
    await expect.poll(() => playbackMethods).toContain("GET");
    expect(playbackMethods.filter(method => method === "POST")).toHaveLength(1);
    for (const state of ["completed", "blocked"]) {
      completed = state === "completed";
      blocked = state === "blocked";
      const loaded = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/sessions/24/videos/"));
      await page.goto(`${BASE}/student/dashboard`);
      await loaded;
      await expect(page.getByRole("heading", { name: "오늘", exact: true })).toBeVisible();
      await expect(resume).toHaveCount(0);
    }
  });

  test("강의 탭에서 공지를 발견하고 선택한 강의 범위로 바로 연다", async ({ page }, testInfo) => {
    test.setTimeout(5 * 60_000);
    await installStudentApi(page, { lectureNotices: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded", timeout: 120_000 });

    const noticeEntry = page.getByTestId("lecture-notice-entry");
    await expect(noticeEntry).toContainText("강의 공지");
    await expect(noticeEntry).toContainText("고등 수학 · 수학 I 개강 안내");
    await expect(noticeEntry).toContainText("1건");
    await expect(noticeEntry).toHaveAttribute("href", "/student/notices?tab=lecture");
    await testInfo.attach("lecture-notice-home-desktop", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(noticeEntry).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await testInfo.attach("lecture-notice-home-mobile", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    await page.setViewportSize({ width: 1366, height: 900 });

    await page.locator('a[href="/student/video/courses/71"]').click();
    const courseNoticeLink = page.getByRole("link", { name: /이 강의 공지/ });
    await expect(courseNoticeLink).toHaveAttribute("href", "/student/notices?tab=lecture&lecture=71");
    await courseNoticeLink.click();

    await expect(page).toHaveURL(/\/student\/notices\?tab=lecture&lecture=71$/);
    await expect(page.getByText("고등 수학 공지만 보고 있어요", { exact: true })).toBeVisible();
    await expect(page.getByText("수학 I 개강 안내", { exact: true })).toBeVisible();
    await expect(page.getByText("수학 II 휴강 안내", { exact: true })).toHaveCount(0);
    await expect(page.getByText("1차시 준비물 안내", { exact: true })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.getByRole("link", { name: "전체 강의" }).click();
    await expect(page).toHaveURL(/\/student\/notices\?tab=lecture$/);
    await expect(page.getByText("수학 I 개강 안내", { exact: true })).toBeVisible();
    await expect(page.getByText("수학 II 휴강 안내", { exact: true })).toBeVisible();
    await expect(page.getByText("1차시 준비물 안내", { exact: true })).toHaveCount(0);
    await assertNoRenderedHtmlLeak(page);

    await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded", timeout: 120_000 });
    await expect(page.getByTestId("lecture-notice-entry")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.locator('a[href="/student/video/courses/71"]').click();
    await expect(page.getByRole("link", { name: /이 강의 공지/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("학생·학부모 주요 목록은 레거시 HTML 제목과 범위명을 노출하지 않는다", async ({ page }) => {
    test.setTimeout(4 * 60_000);
    // Keep the fixture's August 10 clinic open while testing title rendering.
    await page.clock.setFixedTime(new Date("2026-08-10T12:00:00+09:00"));
    await installStudentApi(page, { legacyHtml: true });
    const routes = [
      ["/student/dashboard", "이번 주 안내"],
      ["/student/sessions/24", "정규 수업"],
      ["/student/attendance", "수학 강의"],
      ["/student/exams", "진단 평가"],
      ["/student/grades", "중간고사"],
      ["/student/submit/assignment", "과제 제목"],
      ["/student/clinic", "보강 클리닉"],
      ["/student/qna", "질문 제목"],
      ["/student/notifications", "중간고사"],
      ["/student/profile", "학생 이름"],
    ] as const;

    for (const [path, expectedText] of routes) {
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await assertNoRenderedHtmlLeak(page);
      await expect(page.locator("body"), path).toContainText(expectedText);
    }

    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await assertNoRenderedHtmlLeak(page);
  });

  test("주요 학생 화면은 API 장애에도 빈 화면 대신 다시 시도 동작을 제공한다", async ({ page }) => {
    test.setTimeout(5 * 60_000);
    await installStudentApi(page, { failDataRequests: true });
    const routes = [
      ["/student/dashboard", "정보를 불러오지 못했어요."],
      ["/student/sessions", "일정을 불러오지 못했습니다."],
      ["/student/attendance", "출결 정보를 불러오지 못했습니다"],
      ["/student/exams", "시험을 불러오지 못했습니다"],
      ["/student/grades", "성적을 불러올 수 없습니다."],
      ["/student/notices", "공지를 불러오지 못했습니다."],
      ["/student/community?tab=notice", "공지사항을 불러오지 못했습니다"],
      ["/student/notifications", "알림을 불러오지 못했습니다"],
      ["/student/clinic", "클리닉 정보를 불러오지 못했습니다"],
      ["/student/fees", "청구서를 불러오지 못했습니다"],
      ["/student/profile", "프로필을 불러오지 못했습니다."],
      ["/student/video/sessions/24", "재생 목록을 불러오지 못했어요"],
    ] as const;

    for (const [path, errorText] of routes) {
      await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page.locator("body"), path).toContainText(errorText);
      await expect(page.getByRole("button", { name: "다시 시도" }), path).toBeVisible();
      await assertNoRenderedHtmlLeak(page);
    }
  });
});
