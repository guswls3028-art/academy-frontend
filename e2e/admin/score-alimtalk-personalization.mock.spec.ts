import { expect, test, type Page } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { installWorkspaceReadApiStubs } from "../helpers/workspaceReadApiStubs";
import {
  installLocalAuthApiStubs,
  installTenantOneInitScript,
} from "../helpers/localAuthApiStubs";
import { realMessagingSkipReason } from "../helpers/safety";

type SendPayload = {
  session_id?: number;
  student_ids?: number[];
  send_to?: string;
  template_id?: number;
  block_category?: string;
  client_request_id?: string;
  video_makeup_homework?: boolean;
  video_makeup_homework_fingerprint?: string;
  raw_body?: string;
  alimtalk_extra_vars?: Record<string, string>;
  alimtalk_extra_vars_per_student?: Record<string, Record<string, string>>;
};

type PreflightMode = "success" | "stale";

const LONG_VIDEO_HOMEWORK_TITLE = "긴과제명확인".repeat(15);
const LIMGLISH_TEST_STUDENTS = [
  "테스트학생(현장 과제 미제출)",
  "테스트학생(영상 과제 미제출)",
  "테스트학생(영상 과제 채점 완료)",
];

function createLocalJwt(tenantCode = "hakwonplus") {
  const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    exp: now + 3600,
    tenant_code: tenantCode,
    user_id: 12,
  })}.sig`;
}

async function installScoreAlimtalkRoutes(
  page: Page,
  mode: PreflightMode,
  preflightPayloads: SendPayload[],
  sendPayloads: SendPayload[],
  templates: Record<string, unknown>[] = [],
  completionHomework = false,
  attendanceStatuses: (string | null)[] = ["PRESENT", "LATE"],
  tenantCode = "hakwonplus",
  getUpdatedVideoHomework?: () => string | undefined,
) {
  const tenantName = "실제 발송학원";
  const limglish = tenantCode === "limglish";
  const studentName = (index: number) => (limglish ? LIMGLISH_TEST_STUDENTS[index] : undefined) ?? `개인화학생${index + 1}`;
  const scoreRoster = attendanceStatuses.map((_, index) => ({
    examScore: limglish && attendanceStatuses[index] === "ONLINE" ? null : [70, 80][index] ?? null,
    homeworkScore: limglish && index < 2 ? null : limglish && index === 2
      ? (completionHomework ? 1 : 87)
      : (completionHomework ? [1, 0] : [100, 20])[index] ?? null,
  }));
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method === "GET" && path === "/api/v1/results/admin/sessions/9002/work-roster/") {
      return route.fulfill({ json: { lecture_id: 9001, session_id: 9002, schedule_id: null, unset: [], grading: [] } });
    }
    if (method === "GET" && path === "/api/v1/billing/overdue-notices/") {
      return route.fulfill({ json: { count: 0, next: null, results: [] } });
    }
    if (path.endsWith("/api/v1/lectures/sessions/9002/schedules/") && method === "GET") {
      await route.fulfill({ json: [] });
      return;
    }

    if (path === "/api/v1/core/subscription/") {
      await route.fulfill({ json: { tenant_name: tenantName, is_subscription_active: true } });
      return;
    }

    if (/\/api\/v1\/results\/admin\/sessions\/9002\/scores\/$/.test(path) && method === "GET") {
      await route.fulfill({
        json: {
          meta: {
            session_title: "개인화 검증 차시",
            lecture_title: "개인화 검증반",
            lecture_id: 9001,
            total_config: { version: 0, exam_ids: [9101], homework_ids: [9151] },
            exams: [{
              exam_id: 9101,
              title: "주간 확인",
              pass_score: 60,
              max_score: 100,
              objective_max_score: 100,
              subjective_max_score: 0,
              display_order: 1,
            }],
            homeworks: [{
              homework_id: 9151,
              title: "단원 복습",
              unit: "점",
              grading_mode: completionHomework ? "COMPLETION" : "SCORE",
              max_score: completionHomework ? 1 : 100,
              display_order: 2,
            }],
          },
          rows: scoreRoster.map(({ examScore, homeworkScore }, index) => ({
            attendance_status: attendanceStatuses[index],
            assessment_todo_eligible: attendanceStatuses[index] !== "ABSENT",
            enrollment_id: 9201 + index,
            student_id: 9301 + index,
            student_name: studentName(index),
            lecture_title: "개인화 검증반",
            lecture_color: "#2563eb",
            lecture_chip_label: "개",
            exams: [{
              exam_id: 9101,
              title: "주간 확인",
              pass_score: 60,
              attempt_count: 1,
              attempts: index === 0 ? [{ attempt_index: 3, is_initial_grade: true, source: "grade",
                score: examScore, passed: examScore == null ? null : examScore >= 60 }] : [],
              clinic_link_id: null,
              block: {
                score: examScore,
                max_score: 100,
                passed: examScore == null ? null : examScore >= 60,
                achievement: examScore == null ? null : examScore >= 60 ? "PASS" : "FAIL",
                clinic_required: examScore != null && examScore < 60,
                grading_status: !limglish && attendanceStatuses[index] === "ONLINE" ? "subjective_pending" : undefined,
                is_locked: false,
                objective_score: examScore,
                subjective_score: 0,
                correction_status: examScore != null && examScore >= 100 ? "NOT_REQUIRED" : "PENDING",
                meta: limglish && attendanceStatuses[index] === "ONLINE" ? { status: "NOT_SUBMITTED" } : {},
              },
            }],
            homeworks: [{
              homework_id: 9151,
              title: "단원 복습",
              block: {
                score: homeworkScore,
                max_score: completionHomework ? 1 : 100,
                passed: homeworkScore == null ? null : homeworkScore >= (completionHomework ? 1 : 60),
                clinic_required: homeworkScore != null && homeworkScore < (completionHomework ? 1 : 60),
                is_locked: false,
                meta: limglish && index < 2 ? { status: "NOT_SUBMITTED" } : {},
              },
            }],
            exam_total: { score: examScore, max_score: 100, selected_count: 1, scored_count: Number(examScore != null), complete: examScore != null },
            homework_total: { score: homeworkScore, max_score: 100, selected_count: 1, scored_count: Number(homeworkScore != null), complete: homeworkScore != null },
            clinic_required: (examScore != null && examScore < 60) || (homeworkScore != null && homeworkScore < 60),
            progress_completed: false,
            updated_at: "2026-08-31T22:00:00+09:00",
          })),
        },
      });
      return;
    }

    if (path.endsWith("/score-draft/") && method === "GET") {
      await route.fulfill({ json: { changes: [] } });
      return;
    }

    if (path.endsWith("/api/v1/enrollments/session-enrollments/") && method === "GET") {
      await route.fulfill({
        json: {
          count: attendanceStatuses.length,
          results: attendanceStatuses.map((status, index) => ({
            id: 9501 + index,
            session: 9002,
            enrollment: 9201 + index,
            student_id: 9301 + index,
            student_name: studentName(index),
          })),
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/attendance/") && method === "GET") {
      await route.fulfill({
        json: {
          count: attendanceStatuses.length,
          results: attendanceStatuses.map((status, index) => ({
            id: 9401 + index,
            enrollment_id: 9201 + index,
            status: status ?? "UNSET",
          })),
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/lectures/9001/") && method === "GET") {
      await route.fulfill({ json: { id: 9001, title: "개인화 검증반", color: "#2563eb", chip_label: "개" } });
      return;
    }

    if (path.endsWith("/api/v1/lectures/sessions/9002/") && method === "GET") {
      await route.fulfill({
        json: { id: 9002, lecture: 9001, order: 1, title: "개인화 검증 차시", date: "2026-08-31" },
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/sessions/") && method === "GET") {
      await route.fulfill({
        json: [{ id: 9002, lecture: 9001, order: 1, title: "개인화 검증 차시", date: "2026-08-31" }],
      });
      return;
    }

    if (path.endsWith("/api/v1/lectures/attendance/arrival-overview/") && method === "GET") {
      await route.fulfill({
        json: {
          generated_at: "2026-08-31T22:00:00+09:00",
          today: "2026-08-31",
          tomorrow: "2026-09-01",
          range_end: "2026-09-07",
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

    if (path.endsWith("/api/v1/messaging/templates/") && method === "GET") {
      await route.fulfill({ json: templates });
      return;
    }
    if (/\/messaging\/templates\/\d+\/$/.test(path) && method === "DELETE") {
      const id = Number(path.split("/").at(-2));
      const index = templates.findIndex(template => template.id === id);
      if (index >= 0) templates.splice(index, 1);
      await route.fulfill({ status: 204 });
      return;
    }
    if (path.endsWith("/api/v1/messaging/templates/") && method === "POST") {
      const created = {
        id: 992, is_system: false, is_user_default: false,
        ...(request.postDataJSON() as Record<string, unknown>),
      };
      templates.push(created);
      await route.fulfill({ status: 201, json: created });
      return;
    }
    if (path.endsWith("/api/v1/messaging/templates/992/set-default/") && method === "POST") {
      templates.forEach((template) => { template.is_user_default = template.id === 992; });
      await route.fulfill({ json: templates.find((template) => template.id === 992) });
      return;
    }

    if (path.endsWith("/api/v1/messaging/send/preflight/") && method === "POST") {
      const payload = request.postDataJSON() as SendPayload;
      preflightPayloads.push(payload);
      if (mode === "stale") {
        await route.fulfill({
          status: 409,
          json: { detail: "성적 데이터가 변경되었습니다. 최신 성적을 다시 불러온 뒤 미리보세요." },
        });
        return;
      }
      const perStudent = payload.alimtalk_extra_vars_per_student ?? {};
      const selected = payload.student_ids ?? [];
      const recipients = payload.video_makeup_homework ? selected.filter((id) => id === 9304) : selected;
      const updatedHomework = payload.video_makeup_homework ? getUpdatedVideoHomework?.() : undefined;
      const homeworkTitles = updatedHomework ? [updatedHomework] : ["단원 복습", LONG_VIDEO_HOMEWORK_TITLE];
      const missingPhone = Boolean(payload.video_makeup_homework && payload.send_to === "student" && recipients.length);
      const blockers = recipients.length === 0
        ? [{ code: "no_recipient", title: "수신자 없음", detail: "안내할 과제가 없습니다." }]
        : missingPhone
          ? [{ code: "no_valid_phone", title: "전화번호 없음", detail: "발송 가능한 전화번호가 없습니다." }]
          : [];
      await route.fulfill({
        json: {
          ok: blockers.length === 0,
          can_send: blockers.length === 0,
          mode: "now",
          send_to: payload.send_to ?? "parent",
          recipient: {
            selected: recipients.length,
            resolved: recipients.length,
            valid_phone: missingPhone ? 0 : recipients.length,
            skipped_no_phone: missingPhone ? recipients.length : 0,
            duplicate_phone: 0,
            unique_phone: missingPhone ? 0 : recipients.length,
            invalid_or_deleted: 0,
            limit: 500,
          },
          template: {
            ok: true,
            source: "unified",
            name: payload.video_makeup_homework ? "출석 안내" : "성적 안내",
            solapi_template_id: payload.video_makeup_homework ? "E2E_ATTENDANCE" : "E2E_GRADES",
            solapi_status: "APPROVED",
            detail: "",
            uses_unified_template: true,
            template_type: payload.video_makeup_homework ? "attendance" : "score",
          },
          // Preflight resolves Tenant.name inside each grade body before returning its preview.
          preview_recipients: recipients.map(studentId => ({
            student_id: studentId,
            student_name: studentName(studentId - 9301),
            phone: missingPhone ? "" : "010****00" + (studentId - 9300),
            excluded: missingPhone,
            exclude_reason: missingPhone ? "전화번호 없음" : "",
            full_message_body: (payload.video_makeup_homework
              ? `${tenantName}입니다.\n\n개인화학생${studentId - 9300}학생님.\n\n출석 안내 드립니다.\n강의\n수학\n\n차시\n1차시\n\n날짜\n2026-11-15\n\n시간\n14:00\n\n[출석 안내]\n이번 차시는 영상으로 보강합니다.\n과제: ${homeworkTitles.join("\n")}\nhttps://qa.example.invalid`
              : perStudent[String(studentId)]?._body_subst ?? "")
              .replaceAll("#{학원이름}", tenantName)
              .replaceAll("#{학원명}", tenantName),
          })),
          limits: { hourly_limit: 500, sent_last_hour: 0, remaining_this_hour: 500 },
          blockers,
          warnings: [],
          ...(payload.video_makeup_homework ? {
            video_makeup_homework_preview: {
              fingerprint: recipients.length ? (updatedHomework ? "changed-" : "assignment-preview-") + payload.send_to : null,
              recipients: recipients.map((student_id) => ({ student_id, homework_titles: homeworkTitles })),
              excluded: selected.filter((id) => !recipients.includes(id)).map((student_id) => ({ student_id, reason: "no_homework" })),
            },
          } : {}),
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/messaging/send/") && method === "POST") {
      sendPayloads.push(request.postDataJSON() as SendPayload);
      await route.fulfill({
        json: { detail: "queued", enqueued: 2, scheduled: 0, enqueue_failed: 0, skipped_no_phone: 0 },
      });
      return;
    }

    await route.fallback();
  });
}

async function openPersonalizedScores(
  page: Page,
  mode: PreflightMode,
  preflightPayloads: SendPayload[],
  sendPayloads: SendPayload[],
  templates: Record<string, unknown>[] = [],
  academyName?: string,
  completionHomework = false,
  attendanceStatuses: (string | null)[] = ["PRESENT", "LATE"],
  tenantCode = "hakwonplus",
  getUpdatedVideoHomework?: () => string | undefined,
) {
  const baseUrl = getBaseUrl("admin");
  const mockOnlyReason = realMessagingSkipReason(baseUrl, "", "0");
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(baseUrl),
    mockOnlyReason ?? "성적 알림톡 개인화 route-mock 검증은 로컬 dev 서버 전용",
  );
  await installLocalAuthApiStubs(page);
  await installWorkspaceReadApiStubs(page);
  if (tenantCode === "hakwonplus") await installTenantOneInitScript(page);
  await page.addInitScript(({ token, tenantCode }) => {
    if (tenantCode !== "hakwonplus") {
      localStorage.setItem("tenant_code", tenantCode);
      sessionStorage.setItem("tenantCode", tenantCode);
    }
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
  }, { token: createLocalJwt(tenantCode), tenantCode });
  await installScoreAlimtalkRoutes(page, mode, preflightPayloads, sendPayloads, templates, completionHomework, attendanceStatuses, tenantCode, getUpdatedVideoHomework);
  if (academyName || tenantCode !== "hakwonplus") {
    await page.route("**/api/v1/core/program/", (route) => route.fulfill({ json: {
      tenantCode,
      display_name: academyName ?? "릴리스 검증 학원",
      isPlatformAdmin: true,
      is_active: true,
      feature_flags: {},
      ui_config: { login_title: academyName },
    } }));
  }
  await page.goto(`${baseUrl}/workspace/lectures/9001/sessions/9002/scores`, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await expect(page).toHaveURL(/\/workspace\/lectures\/9001\/sessions\/9002\/scores/);
}

async function selectBothStudentsAndOpen(page: Page, insertResults = false) {
  const firstStudent = page.getByRole("checkbox", { name: "개인화학생1 선택" });
  await expect(firstStudent).toBeVisible({ timeout: 45_000 });
  await firstStudent.check();
  await page.getByRole("checkbox", { name: "개인화학생2 선택" }).check();
  await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
  await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toBeVisible();
  if (insertResults) {
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await modal.getByRole("textbox", { name: "안내문" }).fill("#{학생이름}\n");
    await modal.getByRole("button", { name: "시험·과제 결과 넣기", exact: true }).click();
  }
}

test.describe("성적 알림톡 학생별 개인화", () => {
  test.setTimeout(120_000);
  test.use({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });

  test("발송 준비 중 선택을 바꾸면 검색과 오답 필터로 다시 고른 학생만 확인하고 접수한다", async ({ page }) => {
    const previews: SendPayload[] = [];
    const sends: SendPayload[] = [];
    await openPersonalizedScores(page, "success", previews, sends, [{
      id: 991, name: "수업 결과", category: "grades", body: "#{학생이름} #{시험1명} #{시험1결과}",
      is_system: false, is_user_default: true,
    }]);
    const actions = page.getByRole("group", { name: "선택 학생 작업" });
    const send = actions.getByRole("button", { name: "수업결과 알림톡 발송" });
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await actions.getByRole("button", { name: "전체 선택 (2명)" }).click({ timeout: 45_000 });
    let reads = 0;
    let resume!: () => void;
    const held = new Promise<void>(resolve => { resume = resolve; });
    const scores = /\/api\/v1\/results\/admin\/sessions\/9002\/scores\/(?:\?.*)?$/;
    await page.route(scores, async route => {
      if (++reads === 2) await held;
      await route.fallback();
    });
    try {
      await send.click();
      await expect.poll(() => reads).toBe(2);
      await expect(actions.getByRole("button", { name: "수정", exact: true })).toBeDisabled();
      await actions.getByRole("button", { name: "선택 해제", exact: true }).click();
      await expect(send).toBeDisabled();
      await actions.getByRole("button", { name: /표시 옵션/ }).click();
      await actions.getByRole("button", { name: "테스트 오답", exact: true }).click();
      await actions.getByRole("button", { name: "미완료 2명" }).click();
      await actions.getByRole("searchbox", { name: "학생 이름 검색" }).fill("학생2");
      await actions.getByRole("button", { name: "결과 선택 (1명)" }).click();
      const previous = page.waitForResponse(scores);
      resume();
      await (await previous).finished();
    } finally {
      resume();
    }
    await expect(page.getByRole("checkbox", { name: "개인화학생2 선택" })).toBeChecked();
    await expect(send).toHaveAccessibleDescription("1명 선택됨");
    await expect(modal).toBeHidden();
    expect(previews).toHaveLength(0);
    await send.click();
    await expect(modal.getByText(/출석·지각 1명/)).toBeVisible();
    await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
    await modal.getByRole("checkbox", { name: "학부모", exact: true }).check();
    await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
    await expect(preview).toContainText("개인화학생2");
    await expect(preview).not.toContainText("개인화학생1");
    expect(sends).toHaveLength(0);
    await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
    await expect.poll(() => sends.length).toBe(1);
    expect(previews.length).toBeGreaterThan(0);
    for (const payload of [...previews, ...sends]) {
      expect(payload.student_ids).toEqual([9302]);
      expect(Object.keys(payload.alimtalk_extra_vars_per_student ?? {})).toEqual(["9302"]);
    }
  });

  test("과제 판정이 마지막 확인 뒤 바뀌면 오래된 발송을 닫고 최신 성적표에서 다시 확인한다", async ({ page }) => {
    const previews: SendPayload[] = [];
    const sends: SendPayload[] = [];
    await openPersonalizedScores(page, "success", previews, sends);
    await selectBothStudentsAndOpen(page, true);
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
    await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    const reviewed = previews.at(-1)?.alimtalk_extra_vars_per_student?.["9301"];
    expect(JSON.parse(reviewed?._homework_notice_states ?? "[]")).toEqual([[1, 9151, "other"]]);
    let refused = 0;
    await page.route("**/api/v1/messaging/send/", route => {
      refused++;
      return route.fulfill({ status: 409, json: { code: "grade_homework_review_changed", detail: "과제 상태가 변경되었습니다." } });
    });
    await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(page.getByText(/최신 성적표에서 대상과 발송 문구를 다시 확인/)).toBeVisible();
    expect(refused).toBe(1);
    expect(sends).toHaveLength(0);
    await selectBothStudentsAndOpen(page);
    await expect(modal).toBeVisible();
  });

  for (const width of [1366, 390]) {
    test(`${width}px 임근혁 영어 영상 학생의 저장된 미제출만 영상보강으로 발송한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      const scoreWrites: string[] = [];
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (["POST", "PATCH", "PUT"].includes(request.method()) && /\/api\/v1\/(results|homework|lectures)\//.test(path)) {
          scoreWrites.push(path);
        }
      });
      const completion = width === 390;
      await openPersonalizedScores(page, "success", preflights, sends, [{
        id: 991, name: "수업 결과", category: "grades",
        body: "#{학생이름}\n시험: #{시험1결과}\n과제: #{과제1결과}\n#{과제목록}",
        is_system: false, is_user_default: true,
      }], undefined, completion, ["PRESENT", "ONLINE", "ONLINE"], "limglish");

      await page.getByRole("checkbox", { name: "전체 선택", exact: true }).check();
      await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      await expect(modal.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" })).toHaveCount(0);
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
      await expect(preview).toContainText(LIMGLISH_TEST_STUDENTS[0]);
      await expect(preview).toContainText("과제: 미제출");
      await confirm.getByRole("button", { name: "전체 학생 열기" }).click();
      await confirm.getByRole("radio", { name: /테스트학생\(영상 과제 미제출\)/ }).click();
      await expect(preview).toContainText(LIMGLISH_TEST_STUDENTS[1]);
      await expect(preview).toContainText("시험: 미응시");
      await expect(preview).toContainText("과제: 영상보강");
      await expect(preview).toContainText("단원 복습: 영상보강");
      await page.screenshot({ path: testInfo.outputPath(`limglish-video-homework-${width}.png`) });
      await confirm.getByRole("radio", { name: /테스트학생\(영상 과제 채점 완료\)/ }).click();
      await expect(preview).toContainText(completion ? "과제: 통과" : "과제: 87/100");
      await expect(preview).not.toContainText("영상보강");

      expect(sends).toHaveLength(0);
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(1);
      expect(sends[0]).toMatchObject({ block_category: "grades", student_ids: [9301, 9302, 9303], send_to: "parent" });
      expect(sends[0].video_makeup_homework).toBeUndefined();
      expect(sends[0].alimtalk_extra_vars_per_student).toEqual(preflights.at(-1)?.alimtalk_extra_vars_per_student);
      expect(scoreWrites).toEqual([]);
    });

    test(`${width}px 전체 선택은 출석·지각만 미리보고 같은 학생으로 발송을 접수한다`, async ({ page }, testInfo) => {
      await page.route("**/api/v1/**", async route => {
        throw new Error("Unexpected score fixture request: " + route.request().method() + " " + new URL(route.request().url()).pathname);
      });
      await page.setViewportSize({ width, height: 900 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      const attendanceStatuses = ["PRESENT", "LATE", "UNSET", "ONLINE", null];
      await openPersonalizedScores(page, "success", preflights, sends, [{
        id: 991, name: "수업 결과", category: "grades", body: "#{학생이름} #{시험1명} #{시험1결과}",
        is_system: false, is_user_default: true,
      }], undefined, false, attendanceStatuses);
      const open = page.getByRole("button", { name: "수업결과 알림톡 발송" });
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      const absent = page.getByRole("checkbox", { name: "개인화학생3 선택" });
      await expect(absent).toBeVisible({ timeout: 45_000 });
      await absent.check();
      await open.dblclick();
      const eligibilityError = page.getByRole("alert").filter({ hasText: "선택한 학생 중 출석·지각으로 기록된 학생이 없습니다. 출결을 확인해 주세요." });
      await expect(eligibilityError).toBeVisible();
      await expect(open).toBeEnabled();
      await expect(modal).toBeHidden();
      expect(preflights).toHaveLength(0);

      await page.getByRole("button", { name: "선택 해제", exact: true }).click();
      await page.getByRole("button", { name: "전체 선택 (5명)", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "전체 선택", exact: true })).toBeChecked();
      expect(preflights).toHaveLength(0);
      expect(sends).toHaveLength(0);
      // Another staff member records the absence after this selection.
      attendanceStatuses[2] = "ABSENT";
      await open.click();
      await expect(modal.getByText("출석·지각 2명 · 2명 제외", { exact: true })).toBeVisible();
      await expect(modal.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" })).not.toBeChecked();
      await expect(eligibilityError).toBeHidden();
      await expect.poll(() => modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`score-attendance-recipients-${width}.png`) });
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.getByRole("checkbox", { name: "학부모", exact: true }).check();
      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      await expect(confirm.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("개인화학생1");
      const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
      expect((await preview.innerText()).match(/70\/100/g)).toHaveLength(1);
      await expect.poll(() => confirm.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await confirm.screenshot({ path: testInfo.outputPath(`score-attempt-preview-${width}.png`) });
      expect(sends).toHaveLength(0);
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(1);
      expect(preflights.length).toBeGreaterThan(0);
      for (const payload of [...preflights, ...sends]) {
        expect(payload.student_ids).toEqual([9301, 9302]);
        expect(Object.keys(payload.alimtalk_extra_vars_per_student ?? {})).toEqual(["9301", "9302"]);
        expect(payload.alimtalk_extra_vars_per_student?.["9301"]._body_subst.match(/70\/100/g)).toHaveLength(1);
        expect(payload.alimtalk_extra_vars_per_student?.["9302"]._body_subst).toContain("80/100");
      }
    });

    test(`${width}px 영상 과제 안내에서 미입력 학생만 선택 해제하고 준비된 성적을 발송한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      await openPersonalizedScores(page, "success", preflights, sends, [{
        id: 991, name: "수업 결과", category: "grades", body: "#{학생이름} #{시험총점}",
        is_system: false, is_user_default: true,
      }], "릴리스 검증 학원", false, ["PRESENT", "ABSENT", "PRESENT", "ONLINE"], "godmin");

      const ready = page.getByRole("checkbox", { name: "개인화학생1 선택", exact: true });
      const incomplete = page.getByRole("checkbox", { name: "개인화학생3 선택", exact: true });
      const video = page.getByRole("checkbox", { name: "개인화학생4 선택", exact: true });
      await expect(ready).toBeVisible({ timeout: 45_000 });
      for (const row of [ready, incomplete, video]) await row.check();
      await expect(page.getByText("3명 선택됨", { exact: true })).toBeVisible();

      const open = page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true });
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      await open.click();
      await expect(modal.getByText("과제 안내", { exact: true })).toBeVisible();
      await expect(modal.getByText(/^영상 1명(?: · \d+명 제외)?$/)).toBeVisible();
      await expect(modal.getByText(/개인화학생3/)).toBeVisible();
      await expect(modal.getByText(/2\s*(?:건|개)/)).toBeVisible();
      expect(sends).toHaveLength(0);
      const exclude = modal.getByRole("button", { name: "미입력 학생 선택 해제", exact: true });
      await expect(exclude).toBeInViewport({ ratio: 1 });
      await expect.poll(() => modal.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`score-missing-recovery-${width}.png`), animations: "disabled" });
      await exclude.click();
      await expect(modal).toBeHidden();
      await expect(page.getByText("2명 선택됨", { exact: true })).toBeVisible();
      await expect(ready).toBeChecked();
      await expect(incomplete).not.toBeChecked();
      await expect(video).toBeChecked();

      preflights.length = 0;
      await open.click();
      await expect(modal.getByText("출석·지각 1명", { exact: true })).toBeVisible();
      await expect(modal.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" })).not.toBeChecked();
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      await expect(confirm.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("개인화학생1");
      expect(sends).toHaveLength(0);
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(1);
      expect(preflights.length).toBeGreaterThan(0);
      for (const payload of [...preflights, ...sends]) {
        expect(payload).toMatchObject({ student_ids: [9301], block_category: "grades" });
        expect(payload.video_makeup_homework).toBeUndefined();
      }
      expect(sends[0].send_to).toBe("parent");
    });

    test(`${width}px 성적과 영상 과제 안내의 대상·문구를 같은 창에서 확인하고 한 번에 접수한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      await openPersonalizedScores(page, "success", preflights, sends, [{
        id: 991, name: "수업 결과", category: "grades", body: "#{학생이름} #{시험총점}",
        is_system: false, is_user_default: true,
      }], undefined, false, ["PRESENT", "LATE", "ABSENT", "ONLINE", "ONLINE"]);

      const open = page.getByRole("button", { name: "수업결과 알림톡 발송" });
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      const selectAll = page.getByRole("checkbox", { name: "전체 선택", exact: true });
      await expect(selectAll).toBeVisible({ timeout: 45_000 });
      await selectAll.check();
      await open.click();
      const option = modal.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" });
      await expect(option).not.toBeChecked();
      await expect(modal.getByRole("checkbox", { name: "학생", exact: true })).toBeChecked();
      await option.check();
      await expect(modal.getByText("과제 미배정 1명 제외")).toBeVisible();
      await expect(modal.getByText("학생 번호 없음 1건 제외", { exact: true })).toBeVisible();
      await expect(modal.getByRole("textbox", { name: "안내문" })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`score-video-option-${width}.png`) });

      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
      await expect(preview).toContainText("개인화학생1");
      await page.keyboard.press("Escape");
      await expect(confirm).toHaveCount(0);
      await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeFocused();
      await expect(option).toBeChecked();
      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      await expect(confirm.getByText("학부모 2명 + 학생 2명", { exact: true })).toBeVisible();
      await expect(confirm.getByRole("button", { name: "발송하기", exact: true })).toHaveCount(0);
      await confirm.getByRole("button", { name: "과제 안내 확인", exact: true }).click();
      await expect(preview).toContainText("과제: 단원 복습");
      await expect(preview.getByText("출석 안내", { exact: true })).toBeVisible();
      const assigned = confirm.getByRole("list", { name: "배정 과제" });
      await expect(assigned).toContainText(LONG_VIDEO_HOMEWORK_TITLE);
      const expand = confirm.getByRole("button", { name: "전체 문구 보기" });
      await expect(expand).toHaveAttribute("aria-expanded", "false");
      await expect(confirm.getByText("개인화학생4").first()).toBeVisible();
      await expect(confirm.getByText("학부모 1명", { exact: true })).toBeInViewport();
      await expect(confirm.getByText("과제 안내 학생 번호 없음 1건 제외", { exact: false })).toBeVisible();
      await expect(preview).not.toContainText("개인화학생1");
      await expect(confirm.getByRole("button", { name: "발송하기", exact: true })).toBeInViewport();
      await expect.poll(() => confirm.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      const chat = preview.locator(".kakao-alimtalk-preview__chat");
      await expect.poll(() => chat.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await expect.poll(() => chat.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
      await expect.poll(() => assigned.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`score-video-confirm-${width}.png`) });
      await expand.click();
      const collapse = confirm.getByRole("button", { name: "문구 접기" });
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await expect.poll(() => chat.evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
      await expect(confirm.getByRole("button", { name: "발송하기", exact: true })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath(`score-video-confirm-expanded-${width}.png`) });
      await collapse.click();
      if (width === 390) {
        let failAssignmentOnce = true;
        await page.route("**/api/v1/messaging/send/", async (route) => {
          const payload = route.request().postDataJSON() as SendPayload;
          if (!payload.video_makeup_homework || !failAssignmentOnce) return route.fallback();
          failAssignmentOnce = false;
          sends.push(payload);
          return route.fulfill({ status: 503, json: { detail: "과제 안내 접수 응답이 끊겼습니다." } });
        });
      }
      expect(sends).toHaveLength(0);
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(3);
      expect(sends[0]).toMatchObject({ block_category: "grades", student_ids: [9301, 9302], send_to: "parent" });
      expect(sends[1]).toMatchObject({ block_category: "grades", student_ids: [9301, 9302], send_to: "student" });
      expect(sends[2]).toMatchObject({
        block_category: "assignment", student_ids: [9304, 9305], send_to: "parent",
        video_makeup_homework: true, video_makeup_homework_fingerprint: "assignment-preview-parent",
      });
      expect(sends[2].client_request_id).not.toEqual(sends[0].client_request_id);
      expect(sends[2].raw_body).toBeUndefined();
      expect(sends[2].template_id).toBeUndefined();
      if (width === 390) {
        const retry = modal.getByRole("button", { name: "같은 요청으로 재시도" });
        await expect(retry).toBeEnabled();
        await retry.click();
        await expect.poll(() => sends.length).toBe(4);
        expect(sends[3]).toEqual(sends[2]);
      }
    });

    if (width === 390) test("부분 접수 뒤 과제가 바뀌고 다시 확인에 실패해도 남은 안내만 접수한다", async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      let changed = false;
      await openPersonalizedScores(page, "success", preflights, sends, [{
        id: 991, name: "수업 결과", category: "grades", body: "#{학생이름} #{시험총점}",
        is_system: false, is_user_default: true,
      }], undefined, false, ["PRESENT", "LATE", "ABSENT", "ONLINE", "ONLINE"], undefined, () => changed ? "변경된 과제" : undefined);
      let failReview = true;
      const reviewed: SendPayload[] = [];
      await page.route("**/api/v1/messaging/send/preflight/", async (route) => {
        if (!changed) return route.fallback();
        const payload = route.request().postDataJSON() as SendPayload;
        reviewed.push(payload);
        if (failReview) {
          failReview = false;
          return route.fulfill({ status: 503, json: { detail: "과제 안내 확인 서버에 연결하지 못했습니다." } });
        }
        return route.fallback();
      });
      await page.route("**/api/v1/messaging/send/", async (route) => {
        const payload = route.request().postDataJSON() as SendPayload;
        if (!payload.video_makeup_homework || changed) return route.fallback();
        changed = true;
        sends.push(payload);
        return route.fulfill({ status: 409, json: { code: "video_makeup_homework_changed", detail: "과제 배정이 변경되었습니다." } });
      });

      await page.getByRole("checkbox", { name: "전체 선택", exact: true }).check();
      await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기" }).check();
      const next = modal.getByRole("button", { name: "보낼 내용 확인", exact: true });
      await next.click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      const send = confirm.getByRole("button", { name: "발송하기", exact: true });
      await confirm.getByRole("button", { name: "과제 안내 확인", exact: true }).click();
      await send.click();
      const recovery = modal.getByRole("status", { name: "이번 발송 확인" });
      await expect(recovery).toContainText("과제 안내 확인 서버에 연결하지 못했습니다.");
      await expect(next).toBeDisabled();
      await recovery.getByRole("button", { name: "과제 안내 다시 확인" }).click();
      await next.click();
      await expect(confirm.getByRole("list", { name: "배정 과제" })).toHaveText("변경된 과제");
      expect(reviewed).toHaveLength(2);
      for (const payload of reviewed) expect(payload).toMatchObject({ video_makeup_homework: true, send_to: "parent" });
      expect(sends).toHaveLength(2);
      await send.click();
      await expect.poll(() => sends.length).toBe(3);
      expect(sends[2]).toMatchObject({ video_makeup_homework: true, video_makeup_homework_fingerprint: "changed-parent" });
      expect(sends[2].client_request_id).not.toBe(sends[1].client_request_id);
    });

    test(`${width}px 삭제한 기본 문구는 재진입·새로고침에도 돌아오지 않고 과제별 편집을 발송까지 반영한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const templates: Record<string, unknown>[] = [
        { id: 991, name: "삭제할 기본 문구", category: "grades", body: "폐기할 문장\n#{시험성적}", is_system: false, is_user_default: true },
        { id: 990, name: "시스템 승인 양식", category: "grades", body: "자동으로 넣으면 안 되는 시스템 문구", is_system: true, solapi_status: "APPROVED", solapi_template_id: "MOCK_APPROVED" },
      ];
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      await openPersonalizedScores(page, "success", preflights, sends, templates, undefined, true);
      await selectBothStudentsAndOpen(page);
      let modal = page.getByRole("dialog", { name: "알림톡 발송" });
      let editor = modal.getByRole("textbox", { name: "안내문" });
      await expect(editor.locator('[data-message-variable="과제1명"]')).toHaveText("단원 복습");
      await expect(editor.locator('[data-message-variable="과제1결과"]')).toHaveText("통과");
      await expect(editor.locator('[data-message-variable="시험성적"]')).toHaveCount(0);
      await modal.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
      const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
      await picker.getByRole("button", { name: "더보기", exact: true }).first().click();
      await picker.getByRole("button", { name: "삭제", exact: true }).first().click();
      await page.getByRole("alertdialog", { name: "문구 삭제", exact: true }).getByRole("button", { name: "삭제", exact: true }).click();
      await expect.poll(() => templates.some(template => template.id === 991)).toBe(false);
      await picker.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(editor).toHaveText("");
      await modal.getByRole("button", { name: "취소", exact: true }).click();
      await selectBothStudentsAndOpen(page);
      await expect(page.getByRole("textbox", { name: "안내문" })).toHaveText("");
      await page.reload({ waitUntil: "domcontentloaded" });
      await selectBothStudentsAndOpen(page);
      modal = page.getByRole("dialog", { name: "알림톡 발송" });
      editor = modal.getByRole("textbox", { name: "안내문" });
      await expect(editor).toHaveText("");
      await expect(modal).not.toContainText("수업 결과 기본형");
      await expect(modal).not.toContainText("자동으로 넣으면 안 되는 시스템 문구");
      await editor.click();
      await expect(editor).toBeFocused();
      await editor.fill("직접 작성한 과제 안내");
      await editor.press("Enter");
      await modal.getByRole("button", { name: "단원 복습 넣기", exact: true }).click();
      await expect(editor).toContainText("단원 복습");
      await expect(editor).toContainText("통과");
      const preview = modal.getByLabel("현재 학생의 실제 발송 문구");
      await expect(preview).toContainText("직접 작성한 과제 안내");
      await expect(preview).toContainText("단원 복습: 통과");
      await expect(preview).not.toContainText("주간 확인");
      if (width === 390) {
        const moveToPreview = modal.getByRole("button", { name: "미리보기로 이동", exact: true });
        expect(await moveToPreview.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        await moveToPreview.click();
        await expect(modal.getByRole("region", { name: "받는 사람에게 보일 내용", exact: true })).toBeFocused();
        await expect(preview).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: testInfo.outputPath("mobile-preview-navigation.png") });
        await modal.getByRole("button", { name: "본문 편집으로 이동", exact: true }).click();
        await expect(modal.getByRole("region", { name: "안내문 편집 영역", exact: true })).toBeFocused();
        await expect(modal.getByRole("button", { name: "성적 안내문 저장", exact: true })).toBeInViewport({ ratio: 1 });
        await expect(editor).toContainText("직접 작성한 과제 안내");
        await expect(editor).toContainText("단원 복습");
      }
      await expect.poll(() => modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`editable-assignment-${width}.png`) });
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.locator(".send-modal__send-btn").click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      await confirm.getByRole("button", { name: "전체 학생 열기" }).click();
      await confirm.getByRole("radio", { name: /개인화학생2/ }).click();
      await expect(confirm.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("단원 복습: 미통과");
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(1);
      expect(sends[0].raw_body).toContain("#{과제1명}: #{과제1결과}");
      expect(sends[0].alimtalk_extra_vars_per_student?.[9301]?._body_subst).toContain("단원 복습: 통과");
      expect(sends[0].alimtalk_extra_vars_per_student?.[9302]?._body_subst).toContain("단원 복습: 미통과");
      expect(sends[0].raw_body).not.toContain("폐기할 문장");
    });
  }

  test("성적 안내문 선택은 초안만 보여주고 적용 후 서버 문구를 확인한다", async ({ page }, testInfo) => {
    await openPersonalizedScores(page, "success", [], [], [{
      id: 991,
      name: "실제 성적 문구",
      category: "grades",
      body: "#{학원이름} #{학생이름3} #{강의명} #{차시명}\n점수 #{시험총점}",
      subject: "",
      is_system: false,
      is_user_default: false,
      solapi_status: "",
      solapi_template_id: "",
    }], "실제 검증학원");
    await selectBothStudentsAndOpen(page);
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await modal.getByRole("button", { name: "안내문 바꾸기" }).click();
    const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
    await picker.getByRole("button", { name: /실제 성적 문구/ }).click();
    const draft = picker.getByLabel("선택할 안내문 내용");
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 390) {
        await picker.getByRole("button", { name: /실제 성적 문구/ }).click();
        await expect(draft).toBeInViewport({ ratio: 1 });
        await expect.poll(() => picker.locator(".tpl-picker__mobile-apply .ds-button__label")
          .evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      }
      await expect(draft).toContainText("#{학생이름3}");
      await expect(draft).toContainText("#{시험총점}");
      await expect(picker.getByLabel("카카오톡 실제 발송 미리보기")).toHaveCount(0);
      await expect.poll(() => picker.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`notice-picker-${width}.png`) });
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await picker.getByRole("button", { name: "이 안내문 적용", exact: true }).click();
    const actual = modal.getByLabel("현재 학생의 실제 발송 문구");
    await expect(actual).toContainText("개인화학생1");
    await expect(actual).toContainText("실제 발송학원");
    await expect(actual).not.toContainText("실제 검증학원");
    await expect(actual).toContainText("개인화 검증반");
    await expect(actual).toContainText("점수 70");
  });

  for (const width of [1366, 390]) {
    test(`${width}px 기존 수업 안내에서 입력 안내만 지우고 학생별 성적을 발송한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const original = {
        id: 991, name: "기존 수업 안내", category: "attendance",
        body: "직접 쓴 안내\n#{시험명}: #{성적}\n(여기에 공지 입력하세요)",
        is_system: false, is_user_default: false,
      };
      const templates: Record<string, unknown>[] = [{ ...original }];
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      const originalWrites: string[] = [];
      page.on("request", request => {
        if (request.method() !== "GET" && /\/api\/v1\/messaging\/templates\/991\//.test(new URL(request.url()).pathname)) {
          originalWrites.push(request.method());
        }
      });
      await openPersonalizedScores(page, "success", preflights, sends, templates);
      await selectBothStudentsAndOpen(page);
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await modal.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
      const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
      await picker.getByRole("button", { name: /기존 수업 안내/ }).click();
      await expect(picker.getByLabel("선택할 안내문 내용")).toContainText("(여기에 공지 입력하세요)");
      await picker.getByRole("button", { name: "이 안내문 적용", exact: true }).click();
      await expect(picker).toBeHidden();

      const editor = modal.getByRole("textbox", { name: "안내문" });
      const makeDefault = modal.getByRole("button", { name: "성적 안내 기본으로 지정", exact: true });
      await expect(editor).toContainText("(여기에 공지 입력하세요)");
      if (width === 1366) {
        for (const [w, h] of [[1100, 680], [1366, 768], [1920, 1080]]) {
          await page.setViewportSize({ width: w, height: h });
          await expect.poll(() => modal.locator(".send-modal__var-palette").evaluate(node => node.clientHeight)).toBeGreaterThan(200);
          await expect.poll(() => editor.evaluate(node => {
            const frame = node.closest(".send-modal__right")!;
            return frame.getBoundingClientRect().bottom - node.getBoundingClientRect().top;
          })).toBeGreaterThan(95);
          await expect.poll(() => modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
          await page.screenshot({ path: testInfo.outputPath(`composer-${w}.png`), animations: "disabled" });
        }
        await page.setViewportSize({ width, height: 900 });
      }
      await expect(makeDefault).toHaveCount(0);
      await modal.getByRole("button", { name: "입력 안내 지우기", exact: true }).click();
      await expect(editor).toContainText("직접 쓴 안내");
      await expect(modal).not.toContainText("여기에 공지 입력하세요");
      await expect(modal).not.toContainText("현재 화면과 문구 종류가 다릅니다");
      await expect(modal).not.toContainText("입력 안내 문구가 남아 있습니다");
      await expect(modal.locator('.send-modal__quality-row[data-severity="blocker"]')).toHaveCount(0);
      await expect(makeDefault).toHaveCount(0);
      const saveCopy = modal.getByRole("button", { name: "성적 안내문 저장", exact: true });
      await expect(saveCopy).toBeEnabled();
      await expect(modal.getByLabel("현재 학생의 실제 발송 문구")).toContainText("주간 확인: 70/100");
      await expect.poll(() => modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`score-attendance-draft-${width}.png`) });

      // Exercise both a new grade copy and sending the converted draft directly.
      if (width === 1366) {
        await saveCopy.click();
        await modal.getByPlaceholder("예: 출결 알림, 성적표 안내").fill("수업 성적 사본");
        await modal.getByRole("button", { name: "저장", exact: true }).click();
        await expect(modal).toContainText("수업 성적 사본");
        expect(templates[1]).toMatchObject({ category: "grades", name: "수업 성적 사본" });
        expect(templates[1].body).toContain("직접 쓴 안내");
        expect(templates[1].body).not.toContain("여기에 공지 입력하세요");
      }
      await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
      await expect(preview).toContainText("직접 쓴 안내");
      await expect(preview).toContainText("주간 확인: 70/100");
      await confirm.getByRole("button", { name: "전체 학생 열기" }).click();
      await confirm.getByRole("radio", { name: /개인화학생2/ }).click();
      await expect(preview).toContainText("주간 확인: 80/100");
      await expect(preview).not.toContainText("주간 확인: 70/100");
      await page.screenshot({ path: testInfo.outputPath(`score-attendance-review-${width}.png`) });
      expect(sends).toHaveLength(0);
      const reviewed = preflights.at(-1);
      await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
      await expect.poll(() => sends.length).toBe(1);
      for (const payload of [reviewed, sends[0]]) {
        expect(payload).toMatchObject({ block_category: "grades", send_to: "parent", student_ids: [9301, 9302] });
        expect(payload?.template_id).not.toBe(original.id);
        for (const [id, score] of [["9301", "70"], ["9302", "80"]]) {
          const body = payload?.alimtalk_extra_vars_per_student?.[id]?._body_subst;
          expect(body).toContain("직접 쓴 안내");
          expect(body).toContain(`주간 확인: ${score}/100`);
          expect(body).not.toContain("여기에 공지 입력하세요");
        }
      }
      expect(sends[0].alimtalk_extra_vars_per_student).toEqual(reviewed?.alimtalk_extra_vars_per_student);
      expect(templates[0]).toEqual(original);
      expect(originalWrites).toEqual([]);
    });

    test("선택한 시험의 차시 최고점만 본문과 학생별 검사에 넣는다 " + width, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const preflights: SendPayload[] = [];
      const sends: SendPayload[] = [];
      await openPersonalizedScores(page, "success", preflights, sends, [], undefined, true);
      const student = page.getByRole("checkbox", { name: "개인화학생1 선택" });
      await expect(student).toBeVisible({ timeout: 45_000 });
      await student.check();
      await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      const editor = modal.getByRole("textbox", { name: "안내문" });
      await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
      await editor.fill("점수 #{시험1}\n");
      const highest = modal.getByRole("button", { name: "주간 확인 최고점 넣기", exact: true });
      await expect(highest).toBeHidden();
      await expect(editor).not.toContainText("최고점");
      await modal.locator("summary").getByText("최고점", { exact: true }).click();
      await expect(highest).toBeVisible();
      await expect(modal.getByRole("button", { name: "단원 복습 최고점 넣기", exact: true })).toHaveCount(0);
      await highest.click();
      await expect(editor).toContainText("주간 확인 최고점 80점");
      await expect.poll(() => preflights.at(-1)?.alimtalk_extra_vars_per_student?.["9301"]?._body_subst)
        .toContain("주간 확인 최고점 80점");
      expect(preflights.at(-1)?.alimtalk_extra_vars_per_student?.["9301"]?._body_subst).toContain("점수 70");
      expect(preflights.at(-1)?.alimtalk_extra_vars_per_student?.["9302"]).toBeUndefined();
      await expect(modal.getByLabel("현재 학생의 실제 발송 문구")).toContainText("주간 확인 최고점 80점");
      expect(sends).toHaveLength(0);
      await page.screenshot({ path: testInfo.outputPath("score-highest-" + width + ".png") });
    });
  }

  test("비기본 성적 문구를 선택하면 학생별 본문으로 보호자 발송 전 검사를 요청한다", async ({ page }) => {
    const preflightPayloads: SendPayload[] = [];
    await openPersonalizedScores(page, "success", preflightPayloads, [], [{
      id: 992,
      name: "검증 성적 문구",
      category: "grades",
      body: "학생 #{학생이름3} 점수 #{시험총점} 확인 완료",
      subject: "",
      is_system: false,
      is_user_default: false,
      solapi_status: "",
      solapi_template_id: "",
    }]);
    await selectBothStudentsAndOpen(page);
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
    await modal.getByRole("button", { name: "안내문 바꾸기" }).click();
    const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
    await picker.getByRole("button", { name: /검증 성적 문구/ }).click();
    await expect(picker.getByLabel("선택할 안내문 내용"))
      .toContainText("학생 #{학생이름3} 점수 #{시험총점} 확인 완료");
    await picker.getByRole("button", { name: "이 안내문 적용", exact: true }).click();
    await expect(picker).toBeHidden();
    await expect.poll(() => preflightPayloads.find((payload) => payload.template_id === 992 && payload.send_to === "parent")
      ?.alimtalk_extra_vars_per_student?.["9301"]?._body_subst).toBe("학생 개인화학생1 점수 70 확인 완료");
  });

  test("수정한 성적표 문구를 저장하면 다음 발송에도 기본으로 열린다", async ({ page }) => {
    const templates: Record<string, unknown>[] = [{
      id: 991, name: "오래된 문구", category: "grades", body: "1차 시험과 재시험 결과가 함께 기록됩니다.",
      is_system: false, is_user_default: false,
    }];
    await openPersonalizedScores(page, "success", [], [], templates);
    await selectBothStudentsAndOpen(page);
    let modal = page.getByRole("dialog", { name: "알림톡 발송" });
    const editor = modal.getByRole("textbox", { name: "안내문" });
    await expect(editor).not.toContainText("1차 시험과 재시험 결과가 함께 기록됩니다.");
    await expect(modal.locator(".send-modal__var-palette")).toBeVisible();
    await editor.fill("#{학생이름} 학생의 이번 수업 결과입니다.\n#{시험성적}");
    await modal.getByRole("button", { name: "성적 안내문 저장" }).click();
    await modal.getByPlaceholder("예: 출결 알림, 성적표 안내").fill("내 성적표");
    await modal.getByRole("checkbox", { name: "성적 안내 기본으로 지정 · 이 학원 직원 공통" }).check();
    await modal.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => templates.find((template) => template.id === 992)?.is_user_default).toBe(true);
    await expect(modal).toContainText("내 성적표");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("checkbox", { name: "개인화학생1 선택" })).toBeVisible();
    await selectBothStudentsAndOpen(page);
    modal = page.getByRole("dialog", { name: "알림톡 발송" });
    await expect(modal.getByRole("textbox", { name: "안내문" })).toContainText("이번 수업 결과입니다.");
    await expect(modal).toContainText("내 성적표");
  });

  test("서로 다른 성적을 미리보고 공유값 없이 보호자 발송을 접수한다", async ({ page }, testInfo) => {
    const preflightPayloads: SendPayload[] = [];
    const sendPayloads: SendPayload[] = [];
    await openPersonalizedScores(page, "success", preflightPayloads, sendPayloads);
    await page.reload({ waitUntil: "domcontentloaded", timeout: 90_000 });
    await expect(page.getByRole("checkbox", { name: "개인화학생1 선택" })).toBeVisible();
    await selectBothStudentsAndOpen(page, true);

    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    const editor = modal.getByRole("textbox", { name: "안내문" });
    await expect(editor).toBeVisible();
    await expect(modal.locator(".send-modal__var-palette")).toBeVisible();
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => modal.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await expect(modal.getByLabel("현재 학생의 실제 발송 문구")).toContainText("개인화학생1");
      if (width === 1366) {
        const preview = modal.locator(".send-modal__card--preview");
        const status = modal.locator(".send-modal__card--preflight");
        expect((await preview.boundingBox())!.y).toBeLessThan((await status.boundingBox())!.y);
        expect((await modal.getByLabel("현재 학생의 실제 발송 문구").boundingBox())!.width).toBeGreaterThan(260);
      }
      if (width === 390) {
        const previewTop = await modal.locator(".send-modal__card--preview").evaluate((node) => node.getBoundingClientRect().top);
        expect((await editor.boundingBox())!.y).toBeLessThan(previewTop);
        const palette = modal.locator(".send-modal__var-palette");
        await expect(palette).toBeVisible();
        expect(await palette.evaluate((node) => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
      }
      await page.screenshot({ path: testInfo.outputPath(`score-alimtalk-editor-${width}.png`) });
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(modal.getByRole("checkbox", { name: "학부모" })).toBeChecked();
    const studentRecipientCheckbox = modal.getByRole("checkbox", { name: "학생" });
    await expect(studentRecipientCheckbox).toBeChecked();
    await studentRecipientCheckbox.uncheck();
    const requestButton = modal.locator(".send-modal__send-btn");
    await expect(requestButton).toBeEnabled();
    expect(sendPayloads).toHaveLength(0);
    await requestButton.click();

    const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    const preview = confirm.getByLabel("카카오톡 실제 발송 미리보기");
    await expect(confirm).toBeVisible();
    expect(sendPayloads).toHaveLength(0);
    await confirm.getByRole("button", { name: "돌아가기", exact: true }).click();
    await expect(confirm).toBeHidden();
    expect(sendPayloads).toHaveLength(0);
    await requestButton.click();
    await expect(confirm).toBeVisible();
    expect(sendPayloads).toHaveLength(0);
    await expect(preview).toContainText("개인화학생1");
    await expect(preview).toContainText("주간 확인");
    await expect(preview).toContainText("70/100");
    await expect(preview).toContainText("단원 복습");
    await expect(preview).toContainText("100/100");
    await page.getByRole("button", { name: "전체 학생 열기" }).click();
    await page.getByRole("radio", { name: /개인화학생2/ }).click();
    await expect(preview).toContainText("개인화학생2");
    await expect(preview).toContainText("주간 확인");
    await expect(preview).toContainText("80/100");
    await expect(preview).toContainText("단원 복습");
    await expect(preview).toContainText("20/100");
    await page.screenshot({ path: testInfo.outputPath("score-alimtalk-personalized-1366.png") });

    const latestPreflight = preflightPayloads.at(-1);
    expect(latestPreflight?.send_to).toBe("parent");
    expect(latestPreflight?.alimtalk_extra_vars).toEqual({
      강의명: "개인화 검증반",
      차시명: "개인화 검증 차시",
    });
    const perStudentBodies = latestPreflight?.alimtalk_extra_vars_per_student;
    expect(perStudentBodies?.["9301"]?._body_subst).toContain("주간 확인");
    expect(perStudentBodies?.["9301"]?._body_subst).toContain("70/100");
    expect(perStudentBodies?.["9301"]?._body_subst).toContain("단원 복습");
    expect(perStudentBodies?.["9301"]?._body_subst).toContain("100/100");
    expect(perStudentBodies?.["9302"]?._body_subst).toContain("주간 확인");
    expect(perStudentBodies?.["9302"]?._body_subst).toContain("80/100");
    expect(perStudentBodies?.["9302"]?._body_subst).toContain("단원 복습");
    expect(perStudentBodies?.["9302"]?._body_subst).toContain("20/100");
    expect(perStudentBodies?.["9301"]?._body_subst).not.toBe(perStudentBodies?.["9302"]?._body_subst);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", { name: "발송하기" })).toBeVisible();
    expect(await confirm.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("score-alimtalk-personalized-390.png") });

    await confirm.getByRole("button", { name: "발송하기" }).click();
    await expect(page.getByText(/학부모 알림톡 2건 발송 접수/)).toBeVisible();
    await expect(modal).toBeHidden();
    expect(sendPayloads).toHaveLength(1);
    expect(sendPayloads[0]?.alimtalk_extra_vars).toEqual({
      강의명: "개인화 검증반",
      차시명: "개인화 검증 차시",
    });
    expect(sendPayloads[0]?.alimtalk_extra_vars_per_student).toEqual(
      latestPreflight?.alimtalk_extra_vars_per_student,
    );
  });

  test("성적이 바뀐 미리보기는 이유를 표시하고 발송을 열지 않는다", async ({ page }, testInfo) => {
    const preflightPayloads: SendPayload[] = [];
    await openPersonalizedScores(page, "stale", preflightPayloads, []);
    await selectBothStudentsAndOpen(page, true);

    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    const staleMessage = modal
      .getByText("성적 데이터가 변경되었습니다. 최신 성적을 다시 불러온 뒤 미리보세요.")
      .first();
    await expect(staleMessage).toBeVisible();
    await expect(modal.locator(".send-modal__send-btn")).toBeDisabled();
    await expect(page.getByRole("dialog", { name: "보내기 전 마지막 확인" })).toHaveCount(0);
    expect(preflightPayloads.length).toBeGreaterThan(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(staleMessage).toBeVisible();
    expect(await modal.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("score-alimtalk-stale-390.png") });
  });
  for (const width of [1366, 390]) {
    test(`@assessment-feedback ${width}px 수업 날짜 누락은 발송 차단하고 블록 제거로 복구한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const inspected: SendPayload[] = [], sent: SendPayload[] = [];
      await openPersonalizedScores(page, "success", inspected, sent);
      await page.route("**/api/v1/messaging/send/preflight/", async route => {
        const payload = route.request().postDataJSON() as SendPayload;
        if (!(payload.raw_body ?? "").includes("#{다음차시날짜}")) { await route.fallback(); return; }
        inspected.push(payload);
        expect(payload.session_id).toBe(9002);
        for (const studentVars of Object.values(payload.alimtalk_extra_vars_per_student ?? {})) {
          expect(studentVars._body_subst).toContain("#{날짜}");
          expect(studentVars._body_subst).toContain("#{다음차시날짜}");
        }
        await route.fulfill({ json: { ok: false, can_send: false, send_to: payload.send_to, mode: "now",
          recipient: { selected: 2, resolved: 2, valid_phone: 2, skipped_no_phone: 0, duplicate_phone: 0, unique_phone: 2, invalid_or_deleted: 0, limit: 200 },
          template: { ok: true, source: "unified", name: "성적 안내", solapi_template_id: "E2E_GRADES", solapi_status: "APPROVED", detail: "", uses_unified_template: true, template_type: "score" },
          limits: { hourly_limit: 500, sent_last_hour: 0, remaining_this_hour: 500 }, preview_recipients: [], warnings: [],
          blockers: [{ code: "session_context_missing", title: "수업 정보 확인 필요", detail: "다음 수업 날짜가 비어 있습니다. 차시 설정에서 날짜를 등록하거나 날짜 블록을 지워 주세요." }] } });
      });
      await selectBothStudentsAndOpen(page);
      const modal = page.getByRole("dialog", { name: "알림톡 발송" });
      const editor = modal.getByRole("textbox", { name: "안내문" });
      await editor.fill("#{학생이름} · #{시험성적} · 발송 #{날짜} · 다음 수업 #{다음차시날짜}");
      await expect(modal.getByText(/다음 수업 날짜가 비어 있습니다/).first()).toBeVisible();
      await expect(modal.locator(".send-modal__send-btn")).toBeDisabled();
      await expect(editor).toContainText("#{다음차시날짜}");
      await page.screenshot({ path: testInfo.outputPath(`message-date-blocker-${width}.png`), fullPage: true });
      await editor.fill("#{학생이름} · #{시험성적}");
      await expect(modal.getByText(/다음 수업 날짜가 비어 있습니다/)).toHaveCount(0);
      await expect(modal.locator(".send-modal__send-btn")).toBeEnabled();
      expect(sent).toEqual([]);
      expect(inspected.some(payload => payload.session_id === 9002)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`message-date-recovered-${width}.png`), fullPage: true });
    });
  }

});

test("과제 문구의 공용 성적은 명시적으로 선택한 과제 점수만 발송한다", async ({ page }, info) => {
  test.setTimeout(120_000);
  const previews: SendPayload[] = [], sends: SendPayload[] = [];
  const assignment = { id: 993, name: "과제별 안내", category: "assignment", body: "과제 점수: #{성적}", is_system: false, is_user_default: false };
  await openPersonalizedScores(page, "success", previews, sends, [assignment]);
  await selectBothStudentsAndOpen(page);
  const modal = page.getByRole("dialog", { name: "알림톡 발송" });
  await modal.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
  await modal.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
  const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
  await picker.getByRole("button", { name: /과제별 안내/ }).click();
  await picker.getByRole("button", { name: "이 안내문 적용", exact: true }).click();
  const next = modal.getByRole("button", { name: "보낼 내용 확인", exact: true });
  await expect(next).toBeDisabled();
  await expect(modal.getByRole("button", { name: "성적 안내 기본으로 지정", exact: true })).toHaveCount(0);
  expect(previews).toHaveLength(0);
  await modal.getByRole("region", { name: "안내할 성적 선택" }).getByRole("button", { name: "과제 1. 단원 복습" }).click();
  await expect(modal.getByLabel("현재 학생의 실제 발송 문구")).toContainText("과제 점수: 100/100");
  await page.screenshot({ path: info.outputPath("homework-bound.png") });
  await next.click();
  const confirm = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
  await expect(confirm.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("과제 점수: 100/100");
  await confirm.getByRole("button", { name: "발송하기", exact: true }).click();
  await expect.poll(() => sends.length).toBe(1);
  for (const payload of [...previews, ...sends]) {
    expect(payload.template_id).not.toBe(assignment.id);
    expect(payload.alimtalk_extra_vars_per_student?.[9301]?._body_subst).toContain("과제 점수: 100/100");
    expect(payload.alimtalk_extra_vars_per_student?.[9302]?._body_subst).toContain("과제 점수: 20/100");
  }
});
