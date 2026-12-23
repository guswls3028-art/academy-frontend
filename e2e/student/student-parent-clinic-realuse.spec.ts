/** Student clinic booking -> parent selected-child projection in qa-* development. */
import { expect, test } from "../fixtures/strictTest";
import type { APIRequestContext } from "@playwright/test";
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
  reloadStudentApp,
  seedBrowserAuth,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
} from "../helpers/qaStudentParentScenario";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle, waitForCondition } from "../helpers/wait";
import { verifyClinicCutoffRealuse } from "../helpers/clinicBookingCutoffRealuse";
import { verifyQrAttendanceRealuse } from "../helpers/qrAttendanceRealuse";

// The two delivery phases each allow up to 90 seconds for the isolated worker.
test.setTimeout(600_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type ClinicParticipant = {
  id: number;
  student: number;
  student_name?: string;
  status: string;
  memo?: string;
  can_self_cancel?: boolean;
  booking_start_date?: string;
  booking_end_date?: string;
  booking_start_time?: string;
  booking_end_time?: string;
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  manual_reminder_until?: string | null;
};

let family: QaFamily | null = null;
let adminAccess = "";
let sessionId: number | undefined;
let participantId: number | undefined;
let lectureId: number | undefined;
let enrollmentId: number | undefined;
let qrClassSessionId: number | undefined;
let originalAutoApproval: boolean | undefined;

const runStamp = Date.now();
const clinicDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" })
  .format(new Date(Date.now() + 24 * 60 * 60 * 1000));
const bookingDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" })
  .format(new Date(`${clinicDate}T12:00:00+09:00`).getTime() + 24 * 60 * 60 * 1000);
const sessionTitle = `QA 학부모 클리닉 ${runStamp}`;
const bookingMemo = `qa-* 학생 예약 ${runStamp}`;

function listFrom(body: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(body)) return body as Array<Record<string, unknown>>;
  if (body && typeof body === "object" && Array.isArray((body as { results?: unknown }).results)) {
    return (body as { results: Array<Record<string, unknown>> }).results;
  }
  return [];
}

async function waitForParticipant(request: APIRequestContext, studentId: number): Promise<ClinicParticipant> {
  let matched: ClinicParticipant | undefined;
  await waitForCondition(async () => {
    const body = await expectApi<unknown>(
      request,
      "GET",
      `/clinic/participants/by_session/?session_id=${sessionId}`,
      adminAccess,
    );
    matched = (listFrom(body) as unknown as ClinicParticipant[]).find((row) => (
      row.student === studentId && ["pending", "booked"].includes(row.status)
    ));
    return Boolean(matched);
  }, { timeoutMs: 45_000, intervalMs: 750, description: "student clinic booking persistence" });
  if (!matched) throw new Error("clinic participant did not persist");
  participantId = matched.id;
  return matched;
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!adminAccess) return;
  const failures: string[] = [];
  if (originalAutoApproval !== undefined) {
    try {
      await expectApi(request, "PATCH", "/clinic/settings/", adminAccess, { auto_approve_booking: originalAutoApproval });
      const restored = await expectApi<{ auto_approve_booking: boolean }>(request, "GET", "/clinic/settings/", adminAccess);
      expect(restored.auto_approve_booking).toBe(originalAutoApproval);
    } catch { failures.push("clinic auto-approval setting restore failed"); }
  }
  const remove = async (path: string) => {
    try {
      const result = await api(request, "DELETE", path, adminAccess);
      if (![204, 404].includes(result.status)) {
        failures.push(`DELETE ${path} -> ${result.status}`);
        return false;
      }
      const residue = await api(request, "GET", path, adminAccess);
      if (residue.status !== 404) {
        failures.push(`verify ${path} absent -> ${residue.status}`);
        return false;
      }
      return true;
    } catch (error) {
      failures.push(`cleanup ${path} -> ${String(error)}`);
      return false;
    }
  };
  if (sessionId) await remove(`/clinic/sessions/${sessionId}/`);
  const enrollmentRemoved = !enrollmentId || await remove(`/enrollments/${enrollmentId}/`);
  const qrSessionRemoved = !qrClassSessionId || (enrollmentRemoved && await remove(`/lectures/sessions/${qrClassSessionId}/`));
  if (lectureId && enrollmentRemoved && qrSessionRemoved) await remove(`/lectures/lectures/${lectureId}/`);
  await cleanupQaFamily(request, adminAccess, family);
  if (sessionId) {
    const residue = await api(request, "GET", `/clinic/sessions/${sessionId}/`, adminAccess);
    if (residue.status !== 404) failures.push(`verify clinic session ${sessionId} absent -> ${residue.status}`);
  }
  if (participantId) {
    const residue = await api(request, "GET", `/clinic/participants/${participantId}/`, adminAccess);
    if (residue.status !== 404) failures.push(`verify clinic participant ${participantId} absent -> ${residue.status}`);
  }
  if (failures.length) throw new Error(`student/parent clinic cleanup failed:\n${failures.join("\n")}`);
}

test.describe.serial("[real-use] 학생 예약에서 학부모 클리닉 projection", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.beforeAll(() => {
    assertQaStudentParentRuntime();
  });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("390px 예약·authoritative participant·학부모 조회·reload/relogin·desktop을 완료한다", async ({ page, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    adminAccess = admin.access;
    originalAutoApproval = (await expectApi<{ auto_approve_booking: boolean }>(request, "GET", "/clinic/settings/", admin.access)).auto_approve_booking;
    const policyContext = await page.context().browser()!.newContext({ serviceWorkers: "block" });
    const policyPage = await policyContext.newPage();
    const policyBoundary = await installQaStudentParentBoundary(policyPage, request);
    const policyBrowser = attachStrictBrowserGuards(policyPage);
    try {
      await seedBrowserAuth(policyPage, admin);
      for (const [width, enabled] of [[1366, false], [390, true]] as const) {
        await policyPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(policyPage, `${QA_BASE}/workspace/clinic/home`);
        const toggle = policyPage.getByRole("switch", { name: "예약 자동 승인", exact: true });
        await expect(toggle).toBeEnabled();
        if ((await toggle.getAttribute("aria-checked") === "true") !== enabled) {
          const saved = policyPage.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith("/clinic/settings/"));
          await toggle.click();
          expect((await saved).status()).toBe(200);
        }
        await policyPage.reload({ waitUntil: "domcontentloaded" });
        await expect(toggle).toHaveAttribute("aria-checked", String(enabled));
        expect((await expectApi<{ auto_approve_booking: boolean }>(request, "GET", "/clinic/settings/", admin.access)).auto_approve_booking).toBe(enabled);
        await assertNoHorizontalOverflow(policyPage);
        await testInfo.attach(`clinic-approval-policy-${width}`, { body: await policyPage.screenshot({ fullPage: true }), contentType: "image/png" });
      }
      // Create the very same session used below for booking and parent cancellation.
      // The disposable academy owns the slot, including the recovery cleanup path.
      const room = "QA" + runStamp;
      const byRoom = async () => listFrom(await expectApi(request, "GET",
        `/clinic/sessions/?date_from=${clinicDate}&date_to=${clinicDate}`, admin.access,
      )).filter(row => row.location === room);
      await gotoAndSettle(policyPage, `${QA_BASE}/workspace/clinic/schedule?date=${clinicDate}`);
      await policyPage.getByRole("button", { name: "문장으로 일정 관리 Beta" }).click();
      const editor = policyPage.getByRole("dialog");
      await editor.getByLabel("일정 문장").fill(`${clinicDate} 15:00 60분 ${room} 정원 10명 생성`);
      await editor.getByRole("button", { name: "일정 미리보기" }).click();
      await expect(editor.getByRole("region", { name: "일정 검토 결과" })).toContainText(room);
      const apply = editor.getByRole("button", { name: "1회차 생성 확정" });
      await expect(apply).toBeDisabled();
      expect(await byRoom()).toEqual([]);
      await editor.getByRole("checkbox").check();
      const confirming = policyPage.waitForResponse(response => response.request().method() === "POST"
        && new URL(response.url()).pathname.endsWith("/clinic/schedule-commands/confirm/"));
      await apply.click();
      const confirmed = await confirming;
      expect(confirmed.ok()).toBe(true);
      const saved = await byRoom();
      expect(saved).toHaveLength(1);
      sessionId = Number(saved[0].id);
      expect(sessionId).toBeGreaterThan(0);
      expect(await confirmed.json()).toMatchObject({ operation: "create", count: 1, replayed: false });
      await expect(editor).toHaveCount(0);
      await policyPage.reload({ waitUntil: "domcontentloaded" });
      expect(await byRoom()).toMatchObject([{ id: sessionId, max_participants: 10, duration_minutes: 60 }]);
      policyBoundary.assertClean();
      policyBrowser.assertZeroDefects();
    } finally { await policyContext.close(); }
    family = await createQaFamily(request, admin.access, "clinic", 1, { withStudentPhones: true });
    const student = family.students[0];
    const original = await expectApi<{ updated_at: string }>(request, "GET", `/clinic/sessions/${sessionId}/`, admin.access);
    await expectApi(request, "PATCH", `/clinic/sessions/${sessionId}/`, admin.access, {
      expected_updated_at: original.updated_at,
      title: sessionTitle,
      date: clinicDate,
      start_time: "23:00:00",
      duration_minutes: 120,
      booking_mode: "time_range",
      booking_interval_minutes: 30,
      booking_max_stay_minutes: 120,
      location: "QA 격리 학습실",
      max_participants: 10,
      target_grade: null,
      target_school_type: null,
      target_lecture_ids: [],
      allow_multi_slot_booking: false,
    });

    // Current booking policy requires an active course enrollment, including
    // unrestricted clinic sessions (backend/docs/domain/clinic-targets.md).
    const studentTokens = await loginApi(request, student.ps_number, student.password);
    const sessionsPath = `/clinic/sessions/?date_from=${clinicDate}&date_to=${clinicDate}`;
    const unavailable = await expectApi(request, "GET", sessionsPath, studentTokens.access);
    expect(listFrom(unavailable)).toEqual([]);
    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminAccess, {
      title: `QA 클리닉 수강 ${runStamp}`,
      name: "QA클리닉",
      subject: "수학",
      start_date: clinicDate,
      is_active: true,
    });
    lectureId = Number(lecture.id);
    const enrollments = await expectApi<Array<{ id: number }>>(
      request, "POST", "/enrollments/bulk_create/", adminAccess,
      { lecture: lectureId, students: [student.id] },
    );
    enrollmentId = Number(enrollments[0]?.id);
    expect(enrollmentId).toBeGreaterThan(0);
    const available = await expectApi(request, "GET", sessionsPath, studentTokens.access);
    expect(listFrom(available).map((session) => session.id)).toContain(sessionId);
    const detail = await expectApi<{ updated_at: string }>(request, "GET", `/clinic/sessions/${sessionId}/`, adminAccess);
    const split = { lecture_id: lectureId, max_participants: 10 };
    await expectApi(request, "PATCH", `/clinic/sessions/${sessionId}/`, adminAccess, {
      expected_updated_at: detail.updated_at, target_lecture_ids: [lectureId], lecture_limits: [split],
      booking_opens_at: new Date(Date.now() - 60_000).toISOString(),
      booking_closes_at: `${clinicDate}T23:59:00+09:00`,
    });
    const readSeat = async () => expectApi<{
      lecture_availability: Array<{ enrollment_id: number; remaining_capacity: number }>;
      slots: Array<{ start_time: string; lecture_remaining: Record<string, number> }>;
    }>(request, "GET", `/clinic/sessions/${sessionId}/availability/`, studentTokens.access);
    expect((await readSeat()).lecture_availability).toMatchObject([{ ...split, enrollment_id: enrollmentId }]);
    const remainingAt = async () => (await readSeat()).slots.find((s) =>
      s.start_time.slice(0, 5) === "00:30")?.lecture_remaining[String(lectureId)];
    expect(await remainingAt()).toBe(10);

    await page.setViewportSize({ width: 390, height: 844 });
    await loginThroughUi(page, student.ps_number, student.password);
    await gotoAndSettle(page, `${QA_BASE}/student/clinic`, { timeout: 30_000 });
    const dateRegion = page.getByRole("region", {
      name: new Intl.DateTimeFormat("ko-KR", {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "long",
        timeZone: "Asia/Seoul",
      }).format(new Date(`${clinicDate}T12:00:00+09:00`)).replace(/\.$/, ""),
    });
    await page.getByTestId(`clinic-calendar-day-${clinicDate}`).click();
    const sessionButton = dateRegion.getByRole("button", { name: sessionTitle });
    if (await sessionButton.getAttribute("aria-pressed") !== "true") await sessionButton.click();
    await page.getByRole("button", { name: "아래에서 시간 선택" }).click();
    const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
    await selection.getByRole("button", { name: new RegExp(`${bookingDate} 00:30 시작`) }).click();
    await selection.getByRole("button", { name: `${bookingDate} 01:00 종료, 총 30분` }).click();
    await selection.getByLabel("학원에 전할 내용 (선택)").fill(bookingMemo);
    await selection.getByRole("button", { name: "이 일정 예약하기" }).click();
    await expect(page.getByRole("status")).toContainText(/예약(?:이 확정| 신청이 접수)되었습니다/);

    const participant = await waitForParticipant(request, student.id);
    expect(participant.status).toBe("booked");
    expect(participant.student_name).toBe(student.name);
    expect(participant).toMatchObject({ booking_start_date: bookingDate, booking_end_date: bookingDate });
    expect(await remainingAt()).toBe(9);
    expect(participant.booking_start_time?.slice(0, 5)).toBe("00:30");
    expect(participant.booking_end_time?.slice(0, 5)).toBe("01:00");
    const reminderEnd = Date.parse(participant.manual_reminder_until ?? "");
    expect(reminderEnd).toBe(Date.parse(`${bookingDate}T01:00:00+09:00`));
    const parentTokens = await loginApi(request, family.parentPhone, family.parentPassword);
    async function expectLearnerSchedules(status: "예약됨" | "등원") {
      await Promise.all([
        { role: "student", access: studentTokens.access },
        { role: "parent", access: parentTokens.access },
      ].map(async ({ role, access }) => {
        const headers: Record<string, string> = { Authorization: `Bearer ${access}`, "X-Tenant-Code": QA_TENANT };
        if (role === "parent") headers["X-Student-Id"] = String(student.id);
        const response = await request.get(`${QA_API}/api/v1/student/sessions/me/`, {
          headers,
          timeout: 60_000,
        });
        expect(response.status(), `${role} schedule read`).toBe(200);
        const row = listFrom(await response.json()).find(({ id }) => id === -participant.id);
        expect(row, `${role} overnight clinic schedule (${status})`).toMatchObject({
          type: "clinic",
          date: bookingDate,
          start_time: "00:30:00",
          status,
        });
      }));
    }
    await expectLearnerSchedules("예약됨");
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: sessionTitle })).toContainText(bookingMemo);
    await expect(page.locator("article").filter({ hasText: sessionTitle })).toContainText(`이용 ${bookingDate} 00:30–01:00`);
    await testInfo.attach("overnight-student-booked-390", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await assertNoHorizontalOverflow(page);

    const staffContext = await page.context().browser()!.newContext({ serviceWorkers: "block", timezoneId: "America/Los_Angeles" });
    try {
      const staffPage = await staffContext.newPage();
      const staffBoundary = await installQaStudentParentBoundary(staffPage, request);
      const staffBrowser = attachStrictBrowserGuards(staffPage);
      await seedBrowserAuth(staffPage, admin);
      await staffPage.setViewportSize({ width: 390, height: 844 });
      await gotoAndSettle(staffPage, QA_BASE + "/workspace/clinic/operations?panel=reservations", { timeout: 30_000 });
      const search = staffPage.getByRole("searchbox", { name: "학생 이름 또는 장소" });
      await search.fill(student.name);
      await search.press("Enter");
      const reservation = staffPage.getByRole("list", { name: "예약 검색 결과" })
        .getByRole("listitem").filter({ hasText: sessionTitle });
      await expect(reservation).toContainText(bookingDate + " 00:30");
      await expect(reservation).toContainText("등록 시각");
      await reservation.getByRole("link", { name: "해당 일정 열기" }).click();
      const rosterCard = staffPage.locator(".clinic-ops__card").filter({ hasText: student.name });
      await rosterCard.getByRole("button", { name: /학생 작업대 열기/ }).click();
      const staffWorkbench = staffPage.getByRole("dialog", { name: student.name + " 클리닉 워크벤치" });
      if (participant.status === "pending") {
        await staffWorkbench.getByRole("button", { name: "승인", exact: true }).click();
      }
      await staffWorkbench.getByRole("button", { name: "등원", exact: true }).click();
      await staffPage.getByRole("dialog", { name: "등원 처리" })
        .getByRole("button", { name: "등원 확정" }).click();
      const undoButton = staffWorkbench.getByRole("button", { name: "등원 취소", exact: true });
      await expect(undoButton).toBeVisible();
      await expect(staffWorkbench.getByRole("button", { name: "개별 재촉" })).toHaveCount(0);
      const participantPath = "/clinic/participants/" + participant.id + "/";
      const arrived = await expectApi<ClinicParticipant>(request, "GET", participantPath, admin.access);
      expect(arrived).toMatchObject({ status: "attended", checked_in_at: expect.any(String), checked_out_at: null });
      await expectLearnerSchedules("등원");

      const stale = await api(request, "PATCH", participantPath + "set_status/", admin.access, {
        status: "booked",
        expected_checked_in_at: "2020-01-01T00:00:00+09:00",
      });
      expect(stale.status).toBe(409);

      await undoButton.click();
      const koreanArrival = new Date(Date.parse(arrived.checked_in_at!) + 9 * 60 * 60 * 1000);
      const expectedArrival = `${koreanArrival.getUTCMonth() + 1}월 ${koreanArrival.getUTCDate()}일 ${koreanArrival.toISOString().slice(11, 16)}`;
      const undoDialog = staffPage.getByRole("dialog", { name: "등원 취소" });
      await expect(undoDialog).toContainText("정정할 등원 기록: " + expectedArrival);
      const undoResponse = staffPage.waitForResponse((response) => (
        response.request().method() === "PATCH"
        && new URL(response.url()).pathname.endsWith(participantPath + "set_status/")
      ));
      await undoDialog.getByRole("button", { name: "미등원으로 되돌리기" }).click();
      const undone = await undoResponse;
      expect(undone.status()).toBe(200);
      expect(undone.request().postDataJSON()).toEqual({
        status: "booked",
        expected_checked_in_at: arrived.checked_in_at,
      });
      expect(await undone.json()).toMatchObject({
        id: participant.id,
        status: "booked",
        checked_in_at: null,
        checked_out_at: null,
        notification: null,
        booking_start_date: bookingDate,
        booking_start_time: participant.booking_start_time,
      });
      await staffPage.reload({ waitUntil: "domcontentloaded" });
      await expect(rosterCard.locator(".clinic-ops__status-badge")).toHaveText("미등원");
      await expectLearnerSchedules("예약됨");
      await assertNoHorizontalOverflow(staffPage);
      await rosterCard.getByRole("button", { name: /학생 작업대 열기/ }).click();
      await staffWorkbench.getByRole("button", { name: "개별 재촉", exact: true }).click();
      const reminderDialog = staffPage.getByRole("dialog", { name: "등원 재촉" });
      const sendButton = reminderDialog.getByRole("button", { name: "재촉 발송" });
      await expect(sendButton).toBeEnabled();
      for (const width of [390, 1366]) {
        await staffPage.setViewportSize({ width, height: 900 });
        await expect(sendButton).toBeEnabled();
        await assertNoHorizontalOverflow(staffPage);
      }
      await reminderDialog.getByRole("button", { name: "닫기" }).click();
      await expect(staffWorkbench.getByRole("button", { name: "등원", exact: true })).toBeEnabled();
      staffBoundary.assertClean();
      staffBrowser.assertZeroDefects();
    } finally {
      await staffContext.close();
    }

    await gotoAndSettle(page, `${QA_BASE}/student/sessions`, { timeout: 30_000 });
    const nextCalendarMonth = page.getByRole("button", { name: "다음 달" });
    await expect(nextCalendarMonth).toBeVisible();
    const [bookingYear, bookingMonth, bookingDay] = bookingDate.split("-");
    const bookingMonthLabel = page.getByText(`${bookingYear}년 ${Number(bookingMonth)}월`, { exact: true });
    if (!(await bookingMonthLabel.isVisible())) {
      await nextCalendarMonth.click();
    }
    await expect(bookingMonthLabel).toBeVisible();
    await page.getByRole("button", { name: String(Number(bookingDay)), exact: true })
      .and(page.locator("button:enabled")).click();
    const calendarBooking = page.getByRole("link").filter({ hasText: sessionTitle });
    await expect(calendarBooking).toBeVisible();
    await expect(calendarBooking).toContainText("00:30 · 예약됨");

    await logoutStudentApp(page);
    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await gotoAndSettle(page, `${QA_BASE}/student/clinic`, { timeout: 30_000 });
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: sessionTitle })).toContainText(bookingMemo);

    await reloadStudentApp(page);
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: sessionTitle })).toBeVisible();
    await logoutStudentApp(page);
    await loginThroughUi(page, family.parentPhone, family.parentPassword);
    await gotoAndSettle(page, `${QA_BASE}/student/clinic`, { timeout: 30_000 });
    await page.getByRole("tab", { name: /내 일정/ }).click();
    const parentBookingCard = page.locator("article").filter({ hasText: sessionTitle });
    await expect(parentBookingCard).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(parentBookingCard).toContainText(`이용 ${bookingDate} 00:30–01:00`);
    await testInfo.attach("overnight-parent-booked-1366", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    const cancelButton = parentBookingCard.getByRole("button", { name: "예약 취소" });
    await expect(cancelButton).toBeEnabled();
    const cancelResponse = page.waitForResponse((response) => (
      response.request().method() === "PATCH"
      && new URL(response.url()).pathname.endsWith(`/api/v1/clinic/participants/${participantId}/set_status/`)
    ));
    await cancelButton.click();
    await page.getByRole("alertdialog", { name: "예약 취소" })
      .getByRole("button", { name: "예약 취소" })
      .click();
    const cancelled = await cancelResponse;
    const cancellationBody = await cancelled.json() as Record<string, unknown>;
    const cancellationFailure = {
      code: cancellationBody.code,
      detail: cancellationBody.detail,
    };
    expect(
      cancelled.status(),
      `clinic cancellation failed: ${JSON.stringify(cancellationFailure)}`,
    ).toBe(200);
    expect(cancellationBody).toMatchObject({
      status: "cancelled",
      notification: {
        requested: 2,
        send_to: "both",
        targets: expect.arrayContaining([
          { target: "student", requested: true },
          { target: "parent", requested: true },
        ]),
      },
    });
    await expect(page.getByText(/예약 취소가 저장되었습니다/)).toBeVisible();
    await reloadStudentApp(page);
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: sessionTitle })).toHaveCount(0);

    expect(await remainingAt()).toBe(10);
    // Cancelled participation remains an auditable history item for staff.
    const historical = await expectApi<ClinicParticipant>(
      request, "GET", `/clinic/participants/${participantId}/`, admin.access,
    );
    expect(historical).toMatchObject({ student: student.id, status: "cancelled" });
    const teacherContext = await page.context().browser()!.newContext({ serviceWorkers: "block" });
    const teacherPage = await teacherContext.newPage();
    const teacherBoundary = await installQaStudentParentBoundary(teacherPage, request);
    const teacherBrowser = attachStrictBrowserGuards(teacherPage);
    try {
      await seedBrowserAuth(teacherPage, admin);
      for (const width of [390, 1366]) {
        await teacherPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile/students/${student.id}`, { timeout: 30_000 });
        await teacherPage.getByRole("main").getByRole("button", { name: "클리닉", exact: true }).click();
        const historyRow = teacherPage.getByText(sessionTitle, { exact: true }).locator("..").locator("..");
        await expect(historyRow).toContainText("취소");
        await expect(historyRow).toContainText(clinicDate);
        await expect(teacherPage.getByText("클리닉 이력 없음", { exact: true })).toHaveCount(0);
        await teacherPage.reload({ waitUntil: "domcontentloaded" });
        await teacherPage.getByRole("main").getByRole("button", { name: "클리닉", exact: true }).click();
        await expect(historyRow).toContainText("취소");
        await assertNoHorizontalOverflow(teacherPage);
        await testInfo.attach(`teacher-clinic-history-${width}`, {
          body: await teacherPage.screenshot({ fullPage: true }), contentType: "image/png",
        });
      }
      if (!lectureId || !enrollmentId) throw new Error("QR scenario requires its owned lecture and enrollment");
      await verifyQrAttendanceRealuse({ page, teacherPage, request, testInfo, family, adminAccess: admin.access, lectureId, enrollmentId,
        recordClassSession: id => { qrClassSessionId = id; } });
      await verifyClinicCutoffRealuse({ page, teacherPage, request, testInfo, student, studentTokens, adminAccess, date: clinicDate });
      teacherBoundary.assertClean();
      teacherBrowser.assertZeroDefects();
    } finally {
      await teacherContext.close();
    }

    await page.setViewportSize({ width: 1366, height: 900 });
    await assertNoHorizontalOverflow(page);
    boundary.assertClean();
    browser.assertZeroDefects();
  });
});
