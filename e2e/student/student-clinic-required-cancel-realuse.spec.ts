/**
 * Disposable development proof for the required-student cancellation contract.
 * A real failed exam creates the ClinicLink; the student then books two slots,
 * cancels one, and the staff APIs prove both durable mock notification targets.
 */
import { expect, test } from "../fixtures/strictTest";
import type { APIRequestContext, Page } from "@playwright/test";

import {
  api,
  cleanupQaFamily,
  createQaFamily,
  expectApi,
  installQaStudentParentBoundary,
  loginAdmin,
  loginApi,
  QA_BASE,
  seedBrowserAuth,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
} from "../helpers/qaStudentParentScenario";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { gotoAndSettle, waitForCondition } from "../helpers/wait";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { verifyClinicDayPass } from "../helpers/clinicDayPassRealuse";

test.setTimeout(360_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type Paged<T> = { count: number; results: T[] };
type Participant = { id: number; status: string; student: number };
type NotificationLog = {
  notification_type: string;
  origin_id: string;
  provider_message_id: string;
  recipient_summary: string;
  success: boolean;
  target_type: string;
  template_summary: string;
};

const marker = `[required-cancel-${Date.now()}]`;
const previousClassDate = kstYmd(-1);
const clinicDate = kstYmd(1);
const created = {
  adminAccess: "",
  staffId: 0,
  family: null as QaFamily | null,
  lectureId: 0,
  sourceSessionId: 0,
  enrollmentId: 0,
  examId: 0,
  todaySessionId: 0,
  todayExamId: 0,
  homeworkId: 0,
  clinicSessionIds: [] as number[],
  participantIds: [] as number[],
};

function kstYmd(offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" })
    .format(new Date(Date.now() + offsetDays * 86_400_000));
}

function rowsFrom<T>(body: T[] | Paged<T>): T[] {
  return Array.isArray(body) ? body : body.results;
}

async function assignClinicExam(
  request: APIRequestContext, adminAccess: string, sessionId: number, examId: number, enrollmentId: number,
) {
  const questions = await expectApi<Array<{ id: number; number: number }>>(
    request, "POST", `/exams/${examId}/questions/init/`, adminAccess, { total_questions: 5, default_score: 20 },
  );
  const answers = Object.fromEntries(questions.map(({ id, number }) => [id, String(number)]));
  await expectApi(request, "POST", "/exams/answer-keys/", adminAccess, { exam: examId, answers });
  await expectApi(request, "PUT", `/exams/${examId}/enrollments/?session_id=${sessionId}`,
    adminAccess, { enrollment_ids: [enrollmentId] }, [200]);
  return questions.map(({ id, number }) => ({ exam_question_id: id, answer: String(number) }));
}

async function waitForFailedResult(
  request: APIRequestContext,
  studentAccess: string,
  examId: number,
): Promise<{ total_score: number; is_pass: boolean }> {
  let result: { total_score: number; is_pass: boolean } | null = null;
  await waitForCondition(async () => {
    const response = await api<typeof result>(
      request,
      "GET",
      `/student/results/me/exams/${examId}/`,
      studentAccess,
    );
    if (response.status !== 200 || !response.body) return false;
    result = response.body;
    return result.is_pass === false;
  }, { timeoutMs: 60_000, intervalMs: 750, description: "failed result and ClinicLink source" });
  if (!result) throw new Error("failed result did not become readable");
  return result;
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!created.adminAccess) return;
  const failures: string[] = [];
  const remove = async (method: string, path: string, data?: Record<string, unknown>) => {
    const response = await api(request, method, path, created.adminAccess, data);
    if (![200, 202, 204, 404].includes(response.status)) {
      failures.push(`${method} ${path} -> ${response.status}`);
    }
  };

  // Permanently remove the disposable student first so its participant rows
  // cascade without exercising the user-facing session-cancellation notifier.
  if (created.family) {
    try {
      const deletion = await cleanupQaFamily(request, created.adminAccess, created.family);
      expect(deletion).toMatchObject({ deleted: created.family.students.length, storage_cleanup: { pending: 0, failed: 0 } });
    } catch (error) {
      failures.push(`family cleanup -> ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (created.staffId) {
    await remove("DELETE", `/staffs/${created.staffId}/`);
    const staffReadback = await api(request, "GET", `/staffs/${created.staffId}/`, created.adminAccess);
    if (staffReadback.status !== 404) failures.push(`staff cleanup readback -> ${staffReadback.status}`);
  }
  for (const id of [...created.clinicSessionIds].reverse()) await remove("DELETE", `/clinic/sessions/${id}/`);
  if (created.homeworkId) await remove("DELETE", `/homeworks/${created.homeworkId}/`);
  if (created.todayExamId) await remove("DELETE", `/exams/${created.todayExamId}/?session_id=${created.todaySessionId}`);
  if (created.todaySessionId) await remove("DELETE", `/lectures/sessions/${created.todaySessionId}/`);
  if (created.examId && created.sourceSessionId) {
    await remove("DELETE", `/exams/${created.examId}/?session_id=${created.sourceSessionId}`);
  }
  if (created.sourceSessionId) await remove("DELETE", `/lectures/sessions/${created.sourceSessionId}/`);
  if (created.lectureId) await remove("DELETE", `/lectures/lectures/${created.lectureId}/`);
  if (failures.length) throw new Error(`required cancellation cleanup failed: ${failures.join("; ")}`);
}

async function undoManualPassInUi(staffPage: Page, clinicLinkId: number, examTitle: string) {
  await gotoAndSettle(staffPage, `${QA_BASE}/workspace/clinic/bookings?resolved=1`, { timeout: 30_000 });
  await staffPage.reload({ waitUntil: "domcontentloaded" });
  await expect(staffPage.getByRole("checkbox", { name: "해결 완료 포함" })).toBeChecked();
  const ticket = staffPage.locator(".clinic-hub__item-ticket").filter({ hasText: examTitle });
  await ticket.click();
  await staffPage.getByRole("button", { name: "수동 통과 취소", exact: true }).click();
  const dialog = staffPage.getByRole("dialog", { name: "수동 통과 취소", exact: true });
  await expect(dialog).toContainText(examTitle);
  const responsePromise = staffPage.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api/v1/progress/clinic-links/${clinicLinkId}/unresolve/`);
  await dialog.getByRole("button", { name: "통과 취소하기", exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().expected_resolved_at).toEqual(expect.any(String));
  expect((await response.json()).resolved_at).toBeNull();
  await expect(dialog).toBeHidden();
  await expect(staffPage.getByRole("button", { name: "통과", exact: true })).toBeVisible();
  await staffPage.reload({ waitUntil: "domcontentloaded" });
  await expect(staffPage.getByRole("button", { name: "통과", exact: true })).toBeVisible();
  expect(await staffPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

async function verifyStudentClinicResult(page: Page, passed: boolean) {
  await gotoAndSettle(page, `${QA_BASE}/student/exams/${created.examId}/result`, { timeout: 30_000 });
  await acknowledgeInitialAccountPromptsIfVisible(page);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "시험 결과", exact: true })).toBeVisible();
    await expect(page.getByText("20 / 100점", { exact: true })).toBeVisible();
    // The qa-ymath display separates teacher correction from clinic pass.
    // Undoing clinic pass must not overwrite that teacher-owned correction state.
    const correction = page.getByRole("region", { name: "테스트 오답 확인 상태" });
    await expect(correction).toHaveAttribute("data-status", "pending");
    await expect(correction.getByText("오답 미완료", { exact: true })).toBeVisible();
    const clinic = page.getByRole("link", { name: /오답 미완료.*예약하기/ });
    if (passed) await expect(clinic).toHaveCount(0);
    else await expect(clinic).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
}

test.describe.serial("[development] 필수 클리닉 2회 예약 중 1회 취소", () => {
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("실제 실패 성적부터 학생·학부모 mock 알림 2건까지 봉인한다", async ({ page, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const admin = await loginAdmin(request);
    created.adminAccess = admin.access;
    created.family = await createQaFamily(
      request,
      admin.access,
      "clinic-required-cancel",
      2,
      { withStudentPhones: true },
    );
    const student = created.family.students[0];
    const studentTokens = await loginApi(request, student.ps_number, student.password);

    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", admin.access, {
      title: `${marker} 강의`,
      name: "QA필수취소",
      subject: "수학",
      description: "실패 성적 기반 필수 클리닉 취소 실사용",
      start_date: previousClassDate,
      lecture_time: "월 17:00 ~ 19:00",
      color: "#2563eb",
      chip_label: "필취",
      is_active: true,
    }, [201]);
    created.lectureId = Number(lecture.id);

    const sourceSession = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", admin.access, {
      lecture: created.lectureId,
      title: `${marker} 원천 차시`,
      date: previousClassDate,
      order: 1,
    }, [201]);
    created.sourceSessionId = Number(sourceSession.id);

    const enrollments = await expectApi<Array<{ id: number }>>(
      request,
      "POST",
      "/enrollments/bulk_create/",
      admin.access,
      { lecture: created.lectureId, students: [student.id] },
    );
    created.enrollmentId = Number(enrollments[0].id);
    await expectApi(request, "POST", "/enrollments/session-enrollments/bulk_create/", admin.access, {
      session: created.sourceSessionId,
      enrollments: [created.enrollmentId],
    }, [201]);

    const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", admin.access, {
      title: `${marker} 필수 대상 시험`,
      description: "필수 클리닉 대상 자동 생성 검증",
      exam_type: "regular",
      session_id: created.sourceSessionId,
      pass_score: 80,
      max_score: 100,
      answer_visibility: "hidden",
    });
    created.examId = Number(exam.id);
    const oldAnswers = await assignClinicExam(request, admin.access, created.sourceSessionId, created.examId, created.enrollmentId);
    await expectApi(request, "POST", `/student/exams/${created.examId}/submit/`, studentTokens.access,
      { answers: oldAnswers.map(item => ({ ...item, answer: "5" })) }, [201]);
    const failedResult = await waitForFailedResult(request, studentTokens.access, created.examId);
    expect(failedResult).toMatchObject({ total_score: 20, is_pass: false });

    let clinicTarget: Record<string, unknown> | null = null;
    await waitForCondition(async () => {
      const body = await expectApi<Array<Record<string, unknown>> | Paged<Record<string, unknown>>>(
        request,
        "GET",
        "/results/admin/clinic-targets/",
        admin.access,
      );
      clinicTarget = rowsFrom(body).find((row) => (
        Number(row.enrollment_id) === created.enrollmentId
        && Number(row.source_id) === created.examId
        && row.source_type === "exam"
        && Number(row.clinic_link_id) > 0
      )) ?? null;
      return clinicTarget !== null;
    }, { timeoutMs: 60_000, intervalMs: 1_000, description: "required ClinicLink target" });
    expect(clinicTarget).toMatchObject({ exam_score: 20, cutline_score: 80 });

    type AttendanceRow = { id: number; enrollment_id: number; name_highlight_clinic_target: boolean };
    const attendancePath = "/lectures/attendance/";
    const roster = await expectApi<AttendanceRow[]>(request, "POST", `${attendancePath}bulk_create/`, admin.access,
      { session: created.sourceSessionId, students: [student.id] }, [201]);
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ enrollment_id: created.enrollmentId, name_highlight_clinic_target: true });
    const attendanceDetail = `${attendancePath}${roster[0].id}/`;
    const listed = await expectApi<Paged<AttendanceRow>>(request, "GET",
      `${attendancePath}?session=${created.sourceSessionId}`, admin.access);
    expect(listed.results).toContainEqual(expect.objectContaining({
      id: roster[0].id, name_highlight_clinic_target: true,
    }));
    const edited = await expectApi(request, "PATCH", attendanceDetail, admin.access, { memo: marker }, [200]);
    expect(edited).toMatchObject({ memo: marker, name_highlight_clinic_target: true });
    expect(await expectApi(request, "GET", attendanceDetail, admin.access))
      .toMatchObject({ memo: marker, name_highlight_clinic_target: true });

    const staffUsername = `qa-clinic-assistant-${Date.now()}`;
    const staff = await expectApi<{ id: number }>(request, "POST", "/staffs/", admin.access, {
      name: "QA 클리닉 조교", role: "ASSISTANT", username: staffUsername,
      password: student.password, is_manager: false,
    }, [201]);
    created.staffId = Number(staff.id);
    const staffTokens = await loginApi(request, staffUsername, student.password);
    expect(await expectApi(request, "GET", "/core/me/", staffTokens.access)).toMatchObject({ tenantRole: "staff" });
    await seedBrowserAuth(page, studentTokens);
    await verifyStudentClinicResult(page, false);

    // Restore the same disposable failure before the existing booking/cancel
    // journey, so manual resolution also runs in the official release suite.
    const clinicLinkId = Number((clinicTarget as Record<string, unknown> | null)?.clinic_link_id);
    expect(clinicLinkId).toBeGreaterThan(0);
    const staffContext = await page.context().browser()!.newContext({
      viewport: { width: 1366, height: 900 }, serviceWorkers: "block",
    });
    try {
      const staffPage = await staffContext.newPage();
      const staffBoundary = await installQaStudentParentBoundary(staffPage, request);
      await seedBrowserAuth(staffPage, staffTokens);
      await gotoAndSettle(staffPage, `${QA_BASE}/workspace/clinic/bookings`, { timeout: 30_000 });
      await acknowledgeInitialAccountPromptsIfVisible(staffPage);
      const examTitle = `${marker} 필수 대상 시험`;
      const ticket = staffPage.locator(".clinic-hub__item-ticket").filter({ hasText: examTitle });
      await ticket.click();
      const responsePromise = staffPage.waitForResponse((response) => (
        response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/v1/progress/clinic-links/${clinicLinkId}/resolve/`
      ));
      await staffPage.getByRole("region", { name: `${student.name} · ${examTitle} 처리` })
        .getByRole("button", { name: "통과", exact: true }).click();
      const response = await responsePromise;
      expect(response.status()).toBe(200);
      expect((await response.json()).resolved_at).toBeTruthy();
      await expect(staffPage.getByText("통과 처리되었습니다.", { exact: true })).toBeVisible();
      await expect(ticket).toHaveCount(0);
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(staffPage.getByRole("heading", { name: "전체 미통과 정리", exact: true })).toBeVisible();
      await expect(ticket).toHaveCount(0);
      const afterPass = await expectApi<Array<Record<string, unknown>>>(
        request, "GET", "/results/admin/clinic-targets/", admin.access,
      );
      expect(afterPass.some((row) => Number(row.clinic_link_id) === clinicLinkId)).toBe(false);
      expect(await expectApi(request, "GET", attendanceDetail, admin.access))
        .toMatchObject({ memo: marker, name_highlight_clinic_target: false });
      const manualResult = await expectApi(request, "GET", `/student/results/me/exams/${created.examId}/`, studentTokens.access);
      expect(manualResult).toMatchObject({ total_score: 20, remediated: true, clinic_required: false });

      await verifyStudentClinicResult(page, true);
      await undoManualPassInUi(staffPage, clinicLinkId, examTitle);
      await verifyStudentClinicResult(page, false);
      const restoredTargets = await expectApi<Array<Record<string, unknown>>>(
        request, "GET", "/results/admin/clinic-targets/", admin.access,
      );
      expect(restoredTargets).toContainEqual(expect.objectContaining({ clinic_link_id: clinicLinkId, exam_score: 20 }));
      const restoredResult = await expectApi(request, "GET", `/student/results/me/exams/${created.examId}/`, studentTokens.access);
      expect(restoredResult).toMatchObject({ total_score: 20, remediated: false, clinic_required: true });
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(ticket).toBeVisible();
      staffBoundary.assertClean();
    } finally {
      await staffContext.close();
    }

    for (const [hour, suffix] of [["17:00:00", "17시"], ["18:00:00", "18시"]] as const) {
      const session = await expectApi<{ id: number }>(request, "POST", "/clinic/sessions/", admin.access, {
        title: `${marker} ${suffix}`,
        date: clinicDate,
        start_time: hour,
        duration_minutes: 60,
        location: `${marker} 실사용실`,
        max_participants: 5,
        target_grade: null,
        target_school_type: null,
        target_lecture_ids: [created.lectureId],
        allow_multi_slot_booking: true,
      }, [201]);
      created.clinicSessionIds.push(Number(session.id));
    }

    async function inspectPaperCard(state: "required" | "confirmed", width: number) {
      const context = await page.context().browser()!.newContext({
        viewport: { width, height: 900 }, serviceWorkers: "block",
      });
      try {
        const adminPage = await context.newPage();
        const guard = await installQaStudentParentBoundary(adminPage, request);
        await seedBrowserAuth(adminPage, admin);
        await gotoAndSettle(adminPage,
          `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sourceSessionId}/scores`);
        await acknowledgeInitialAccountPromptsIfVisible(adminPage);
        await revealScoreManagement(adminPage);
        await adminPage.getByRole("button", { name: "성적 도구", exact: true }).click();
        const entry = adminPage.getByRole("menuitem", { name: /패스카드/ });
        const listFirst = (await entry.innerText()).includes("클리닉 대상");
        await entry.click();
        if (listFirst) await adminPage.getByRole("button", { name: "전원 패스카드" }).click();
        const paper = adminPage.frameLocator('iframe[title="패스카드 미리보기"]');
        await expect(paper.locator(".passcard")).toHaveCount(1);
        const card = paper.locator(`.passcard[data-status="${state}"]`);
        await expect(card).toContainText(student.name);
        await expect(card).toContainText("18:00");
        await expect(card.locator(".choices")).toHaveCount(state === "required" ? 1 : 0);
        if (state === "required") await expect(card).toContainText("17:00");
        else await expect(card.locator("dd span")).toHaveCount(1);
        await expect(adminPage.getByRole("button", { name: "인쇄 / PDF 저장" })).toBeEnabled();
        await expect.poll(() => adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await testInfo.attach("paper-passcard-" + state, { body: await adminPage.screenshot(), contentType: "image/png" });
        guard.assertClean();
      } finally {
        await context.close();
      }
    }
    await inspectPaperCard("required", 1366);

    const booking = await expectApi<{ count: number; participants: Participant[] }>(
      request,
      "POST",
      "/clinic/participants/bulk-create/",
      studentTokens.access,
      {
        session_ids: created.clinicSessionIds,
        student_request_memo: "필수 대상 같은 주 2회 예약 후 1회 취소 검증",
      },
      [201],
    );
    expect(booking.count).toBe(2);
    expect(booking.participants).toHaveLength(2);
    expect(booking.participants.every((row) => ["pending", "booked"].includes(row.status))).toBe(true);
    expect(booking.participants.every((row) => row.student === student.id)).toBe(true);
    created.participantIds = booking.participants.map((row) => row.id);

    // Exercise the operations console against the same owned failure and first
    // booking, then restore it before the existing student cancellation proof.
    const consoleContext = await page.context().browser()!.newContext({
      viewport: { width: 390, height: 844 }, serviceWorkers: "block",
    });
    try {
      const consolePage = await consoleContext.newPage();
      const consoleBoundary = await installQaStudentParentBoundary(consolePage, request);
      await seedBrowserAuth(consolePage, staffTokens);
      await gotoAndSettle(consolePage,
        `${QA_BASE}/workspace/clinic/operations?scope=day&date=${clinicDate}&session=${created.clinicSessionIds[0]}`,
        { timeout: 30_000 });
      const examTitle = `${marker} 필수 대상 시험`;
      const ticket = consolePage.getByRole("button").filter({ hasText: examTitle });
      await ticket.click();
      const drawer = consolePage.getByRole("dialog", { name: `${student.name} 클리닉 워크벤치`, exact: true });
      const responsePromise = consolePage.waitForResponse((response) => (
        response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/v1/progress/clinic-links/${clinicLinkId}/resolve/`
      ));
      const passActionAt = Date.now();
      await drawer.getByRole("button", { name: "수동 통과", exact: true }).click();
      const response = await responsePromise;
      const responseMs = Date.now() - passActionAt;
      expect(response.status()).toBe(200);
      expect((await response.json()).resolved_at).toBeTruthy();
      await expect(consolePage.getByText("통과 처리되었습니다.", { exact: true })).toBeVisible();
      await expect(drawer.getByRole("tab").filter({ hasText: examTitle })).toHaveCount(0);
      const clinicInteractionTiming = { schema: "release-clinic-interaction/v1", action: "manual-pass", viewport: 390, responseMs, listVisibleMs: Date.now() - passActionAt };
      console.log(JSON.stringify({ clinicInteractionTiming }));
      await testInfo.attach("clinic-manual-pass-timing", { body: JSON.stringify(clinicInteractionTiming), contentType: "application/json" });
      await consolePage.setViewportSize({ width: 1366, height: 900 });
      const [targetsResponse] = await Promise.all([
        consolePage.waitForResponse((readback) => (
          readback.request().method() === "GET"
          && new URL(readback.url()).pathname === "/api/v1/results/admin/clinic-targets/"
        )),
        consolePage.reload({ waitUntil: "domcontentloaded" }),
      ]);
      expect(targetsResponse.status()).toBe(200);
      const savedTargets = await targetsResponse.json() as Array<Record<string, unknown>>;
      expect(savedTargets.some((row) => Number(row.clinic_link_id) === clinicLinkId)).toBe(false);
      await expect(consolePage.getByText(student.name, { exact: true }).first()).toBeVisible();
      await expect(ticket).toHaveCount(0);
      expect(await expectApi(request, "GET", `/student/results/me/exams/${created.examId}/`, studentTokens.access))
        .toMatchObject({ total_score: 20, remediated: true, clinic_required: false });
      await verifyStudentClinicResult(page, true);
      await consolePage.setViewportSize({ width: 390, height: 844 });
      await undoManualPassInUi(consolePage, clinicLinkId, examTitle);
      await verifyStudentClinicResult(page, false);
      expect(await expectApi(request, "GET", `/student/results/me/exams/${created.examId}/`, studentTokens.access))
        .toMatchObject({ total_score: 20, remediated: false, clinic_required: true });
      await gotoAndSettle(consolePage,
        `${QA_BASE}/workspace/clinic/operations?scope=day&date=${clinicDate}&session=${created.clinicSessionIds[0]}`,
        { timeout: 30_000 });
      await expect(ticket).toBeVisible();
      consoleBoundary.assertClean();
    } finally {
      await consoleContext.close();
    }

    const cancelParticipantId = created.participantIds[0];
    const cancelled = await expectApi<Participant & {
      notification: {
        requested: number;
        failed: number;
        send_to: string;
        targets: Array<{ target: string; requested: boolean }>;
      };
    }>(
      request,
      "PATCH",
      `/clinic/participants/${cancelParticipantId}/set_status/`,
      studentTokens.access,
      { status: "cancelled" },
      [200],
    );
    expect(cancelled).toMatchObject({
      status: "cancelled",
      notification: {
        requested: 2,
        failed: 0,
        send_to: "both",
        targets: expect.arrayContaining([
          { target: "student", requested: true },
          { target: "parent", requested: true },
        ]),
      },
    });

    const remaining = await expectApi<Participant[]>(
      request,
      "GET",
      `/clinic/participants/by_session/?session_id=${created.clinicSessionIds[1]}`,
      admin.access,
    );
    expect(remaining).toContainEqual(expect.objectContaining({
      id: created.participantIds[1],
      student: student.id,
      status: expect.stringMatching(/^(pending|booked)$/),
    }));

    const originPrefix = `clinic_participant:${cancelParticipantId}:clinic_cancelled`;
    let deliveryRows: NotificationLog[] = [];
    await waitForCondition(async () => {
      const logs = await expectApi<Paged<NotificationLog>>(
        request,
        "GET",
        `/messaging/log/?scope=clinic&status=success&origin_id_prefix=${encodeURIComponent(originPrefix)}&page_size=50`,
        admin.access,
      );
      deliveryRows = logs.results.filter((row) => row.notification_type === "clinic_cancelled");
      return deliveryRows.length === 2;
    }, { timeoutMs: 90_000, intervalMs: 1_000, description: "two mock cancellation deliveries" });
    expect(deliveryRows).toHaveLength(2);
    expect(deliveryRows.map((row) => row.target_type).sort()).toEqual(["parent", "student"]);
    // Redacted phone summaries can legitimately collide when both recipients share
    // the same visible prefix. Distinct durable target types prove the two deliveries.
    expect(deliveryRows.every((row) => row.recipient_summary.length > 0)).toBe(true);
    expect(new Set(deliveryRows.map((row) => row.template_summary)).size).toBe(1);
    expect(deliveryRows.every((row) => row.template_summary.length > 0)).toBe(true);
    expect(deliveryRows.every((row) => row.success)).toBe(true);
    expect(deliveryRows.every((row) => row.origin_id.startsWith(originPrefix))).toBe(true);
    expect(deliveryRows.every((row) => row.provider_message_id.startsWith("mock-"))).toBe(true);

    await test.step("이전 보강 예약과 당일 성적을 학생·선택 자녀의 패스카드에서 재확인한다", async () => {
      const participant = remaining.find(row => row.id === created.participantIds[1])!;
      if (participant.status === "pending") {
        const confirmed = await expectApi(request, "PATCH", `/clinic/participants/${participant.id}/set_status/`,
          admin.access, { status: "booked" }, [200]);
        expect(confirmed).toMatchObject({ id: participant.id, status: "booked" });
      }
      await inspectPaperCard("confirmed", 390);
      const family = created.family!;
      await expectApi(request, "POST", "/enrollments/bulk_create/", admin.access,
        { lecture: created.lectureId, students: [family.students[1].id] }, [201]);
      const { server_date: classDate } = await expectApi<{ server_date: string }>(
        request, "GET", "/clinic/idcard/", studentTokens.access,
      );
      expect(classDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", admin.access,
        { lecture: created.lectureId, title: `${marker} 오늘 수업`, date: classDate, order: 2 }, [201]);
      created.todaySessionId = session.id;
      await expectApi(request, "POST", "/enrollments/session-enrollments/bulk_create/", admin.access,
        { session: session.id, enrollments: [created.enrollmentId] }, [201]);
      const homework = await expectApi<{ id: number }>(request, "POST", "/homeworks/", admin.access, {
        session: session.id, session_id: session.id, title: `${marker} 오늘 과제`,
        grading_mode: "SCORE", max_score: 100, cutline_mode: "PERCENT", cutline_value: 80,
      }, [201]);
      created.homeworkId = homework.id;
      await expectApi(request, "PUT", `/homework/assignments/?homework_id=${homework.id}`, admin.access,
        { enrollment_ids: [created.enrollmentId] }, [200]);
      const todayExam = await expectApi<{ id: number }>(request, "POST", "/exams/", admin.access, {
        session_id: session.id, title: `${marker} 오늘 시험`, exam_type: "regular",
        pass_score: 80, max_score: 100, answer_visibility: "hidden",
      }, [201]);
      created.todayExamId = todayExam.id;
      const correctAnswers = await assignClinicExam(request, admin.access, session.id, todayExam.id, created.enrollmentId);
      await expectApi(request, "POST", `/student/exams/${todayExam.id}/submit/`, studentTokens.access,
        { answers: correctAnswers }, [201]);
      await expect.poll(async () => {
        const result = await api(request, "GET", `/student/results/me/exams/${todayExam.id}/`, studentTokens.access);
        return result.status === 200 ? result.body : null;
      }, { timeout: 60_000 }).toMatchObject({ total_score: 100, is_pass: true });
      await verifyClinicDayPass(page, request, {
        family, classDate, adminAccess: admin.access, sessionId: session.id, enrollmentId: created.enrollmentId,
        homeworkId: homework.id, clinicLinkId, participantId: participant.id,
        examTitle: `${marker} 필수 대상 시험`, clinicTitle: `${marker} 18시`,
      });
    });
    boundary.assertClean();
  });
});
