import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { confirmStudentLogout } from "../helpers/studentLogout";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const fixtureNow = new Date();

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(fixtureNow);
});

function isLocalBase(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

function fakeJwt(tenantCode = "hakwonplus"): string {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(fixtureNow.getTime() / 1000) + 24 * 60 * 60,
    tenant_code: tenantCode,
    user_id: 771,
  })).toString("base64url");
  return `e30.${payload}.sig`;
}

function dateAfter(days: number): string {
  const date = new Date(fixtureNow.getTime() + 9 * 60 * 60 * 1000);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function koreanDateLabel(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  return `${year}년 ${month}월 ${day}일 ${weekdays[new Date(year, month - 1, day).getDay()]}요일`;
}

type MockState = {
  bookings: Array<Record<string, unknown>>;
  bookingPayloads: Array<Record<string, unknown>>;
  cancelledIds: number[];
  changePayloads: Array<Record<string, unknown>>;
  sessions?: Array<Record<string, unknown>>;
  availability?: Record<number, Record<string, unknown>>;
  availabilityReady?: Promise<void>;
  bookingResponse?: () => Promise<{ detail: string } | null>;
  lateSessionId?: number;
  canSubmitHomeworkFiles?: boolean;
  changeBookingConflict?: boolean;
  cancelNotificationFailed?: number;
  clinicPagination?: {
    requests: { sessions: number[]; participants: number[] };
    fail?: "sessions" | "participants";
  };
};

type IdcardMockControl = {
  delayMs?: number;
  fail?: boolean;
  result?: "SUCCESS" | "FAIL";
  responseReady?: Promise<void>;
  noEnrollment?: "forbidden" | "legacy" | "other-denial";
  studentHeaders?: Array<string | undefined>;
  childCards?: Record<string, {
    result: "SUCCESS" | "FAIL";
    bookings: MockState["bookings"];
    todayPassed: boolean;
  }>;
  verdictPatch?: { current_result?: unknown; passcard_state?: unknown; today_assessments_passed?: unknown };
};

type ProgramMockOptions = {
  tenantCode?: string;
  assessmentStatusDisplay?: "wrong_completion";
  role?: "student" | "parent";
  linkedStudents?: Array<{ id: number; name: string }>;
};

const bookingStatusLabels: Record<string, string> = {
  pending: "승인 대기",
  booked: "예약 확정",
  attended: "클리닉 진행 중",
  completed: "클리닉 진행 완료",
};

const bookedDate = dateAfter(2);
const openDate = dateAfter(5);
const sessions = [
  {
    id: 101,
    title: "대수 오답 클리닉",
    date: bookedDate,
    start_time: "15:00:00",
    end_time: "16:30:00",
    location: "2층 보강실",
    participant_count: 4,
    booked_count: 4,
    max_participants: 12,
    target_lecture_names: [{ id: 41, title: "대수 정규반", color: "#2563eb", chip_label: "대수" }],
  },
  {
    id: 102,
    title: "대수 마감 클리닉",
    date: bookedDate,
    start_time: "16:30:00",
    end_time: "17:30:00",
    location: "2층 보강실",
    participant_count: 8,
    booked_count: 8,
    max_participants: 8,
    target_lecture_names: [{ id: 41, title: "대수 정규반", color: "#2563eb", chip_label: "대수" }],
  },
  {
    id: 201,
    title: "토요일 1시 클리닉",
    date: openDate,
    start_time: "13:00:00",
    end_time: "14:30:00",
    location: "2층 보강실",
    participant_count: 3,
    booked_count: 3,
    max_participants: 10,
    allow_multi_slot_booking: true,
    target_lecture_names: [{ id: 77, title: "기하 정규반", color: "#7c3aed", chip_label: "기하" }],
  },
  {
    id: 202,
    title: "토요일 5시 클리닉",
    date: openDate,
    start_time: "17:00:00",
    end_time: "18:00:00",
    location: "1층 세미나실",
    participant_count: 6,
    booked_count: 6,
    max_participants: 10,
    allow_time_preference: true,
    allow_multi_slot_booking: true,
    target_lecture_names: [{ id: 41, title: "대수 정규반", color: "#2563eb", chip_label: "대수" }],
  },
  {
    id: 203,
    title: "토요일 6시 클리닉",
    date: openDate,
    start_time: "18:00:00",
    end_time: "19:00:00",
    location: "3층 자습실",
    participant_count: 1,
    booked_count: 1,
    max_participants: 8,
    allow_multi_slot_booking: true,
    target_lecture_names: [{ id: 78, title: "미적분 정규반", color: "#ea580c", chip_label: "미적" }],
  },
  {
    id: 204,
    title: "토요일 7시 클리닉",
    date: openDate,
    start_time: "19:00:00",
    end_time: "20:00:00",
    location: "3층 자습실",
    participant_count: 2,
    booked_count: 2,
    max_participants: 8,
    allow_multi_slot_booking: true,
    target_lecture_names: [{ id: 78, title: "미적분 정규반", color: "#ea580c", chip_label: "미적" }],
  },
  {
    id: 205,
    title: "토요일 8시 클리닉",
    date: openDate,
    start_time: "20:00:00",
    end_time: "21:00:00",
    location: "3층 자습실",
    participant_count: 0,
    booked_count: 0,
    max_participants: 8,
    allow_multi_slot_booking: false,
    target_lecture_names: [{ id: 78, title: "미적분 정규반", color: "#ea580c", chip_label: "미적" }],
  },
];

function createState(): MockState {
  return {
    bookings: [
      {
        id: 501,
        session: 101,
        session_title: "대수 오답 클리닉",
        session_date: bookedDate,
        session_start_time: "15:00:00",
        session_location: "2층 보강실",
        status: "pending",
        student_request_memo: "오답노트 지참",
        created_at: new Date().toISOString(),
      },
    ],
    bookingPayloads: [],
    cancelledIds: [],
    changePayloads: [],
  };
}

test("예약 취소 확인창의 취소 버튼은 Enter로도 예약을 유지한다", { tag: "@dialog-journey" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = createState();
  state.bookings[0] = { ...state.bookings[0], can_self_cancel: true, self_cancel_reason: "직접 취소할 수 있습니다." };
  await seed(page);
  await installApi(page, state);
  await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "내 일정 1" }).click();
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "예약 취소" });
  await dialog.getByRole("button", { name: "취소", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(state.cancelledIds).toEqual([]);
  await page.reload();
  await page.getByRole("tab", { name: "내 일정 1" }).click();
  await expect(page.getByRole("button", { name: "예약 취소", exact: true })).toBeVisible();
});

function createPaginatedState(): MockState {
  const state = createState();
  state.sessions = [
    ...Array.from({ length: 200 }, (_, index) => ({
      ...sessions[0], id: 1000 + index, date: dateAfter(50), title: `나중 일정 ${index + 1}`,
    })),
    ...[...sessions].sort((left, right) => right.date.localeCompare(left.date)),
  ];
  state.bookings = [
    ...Array.from({ length: 200 }, (_, index) => ({
      ...state.bookings[0], id: 2000 + index, status: "no_show", student_request_memo: "",
    })),
    ...state.bookings.map((booking) => ({ ...booking, created_at: "2025-01-01T00:00:00Z" })),
  ];
  state.clinicPagination = { requests: { sessions: [], participants: [] } };
  return state;
}

function validIdcardBookings(state: MockState) {
  const today = dateAfter(0);
  return state.bookings.flatMap((booking) => {
    const rawStatus = String(booking.status ?? "");
    const date = String(booking.session_date ?? "");
    const activeReservation = ["pending", "booked"].includes(rawStatus) && date >= today;
    const incompleteAttendance = rawStatus === "attended" && !booking.completed_at;
    if (!activeReservation && !incompleteAttendance) return [];
    const status = rawStatus;
    return [{
      participant_id: Number(booking.id),
      session_id: Number(booking.session),
      title: String(booking.session_title ?? ""),
      status,
      status_label: bookingStatusLabels[status],
      date,
      start_time: String(booking.session_start_time ?? ""),
      location: String(booking.session_location ?? ""),
    }];
  }).sort((left, right) => {
    const scheduleDifference = `${left.date} ${left.start_time}`.localeCompare(
      `${right.date} ${right.start_time}`,
    );
    if (scheduleDifference !== 0) return scheduleDifference;
    return left.participant_id - right.participant_id;
  });
}

async function seed(page: Page, programOptions: ProgramMockOptions = {}, once = false) {
  test.skip(!isLocalBase(BASE), "학생 클리닉 route-mock 검증은 로컬 dev 서버 전용");
  const tenantCode = programOptions.tenantCode ?? "hakwonplus";
  await page.addInitScript(({ token, tenant, seedOnce }) => {
    if (seedOnce && sessionStorage.getItem("clinic-qa-auth-seeded")) return;
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", tenant);
    sessionStorage.setItem("tenantCode", tenant);
    if (seedOnce) sessionStorage.setItem("clinic-qa-auth-seeded", "1");
  }, { token: fakeJwt(tenantCode), tenant: tenantCode, seedOnce: once });
}

async function installApi(
  page: Page,
  state: MockState,
  idcardResult: "SUCCESS" | "FAIL" = "FAIL",
  idcardControl?: IdcardMockControl,
  programOptions: ProgramMockOptions = {},
) {
  const sessionRows = state.sessions ?? sessions;
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    const childId = request.headers()["x-student-id"];
    const childCard = childId ? idcardControl?.childCards?.[childId] : undefined;
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/landing/has-published/") return json({ has_published: false });
    if (path === "/core/program/") {
      const tenantCode = programOptions.tenantCode ?? "hakwonplus";
      return json({
        tenantCode,
        display_name: tenantCode === "ymath" ? "Ymath" : "학원플러스",
        ui_config: {},
        feature_flags: programOptions.assessmentStatusDisplay
          ? { assessment_status_display: programOptions.assessmentStatusDisplay }
          : {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 771,
        username: "student",
        name: "김학생",
        is_staff: false,
        is_superuser: false,
        tenantRole: programOptions.role ?? "student",
        linkedStudents: programOptions.role === "parent" ? programOptions.linkedStudents ?? [{ id: 72, name: "김학생" }] : [],
        must_change_password: false,
      });
    }
    if ((path === "/clinic/sessions/" || path === "/clinic/participants/") && method === "GET") {
      const kind = path === "/clinic/sessions/" ? "sessions" : "participants";
      if (kind === "participants" && idcardControl?.childCards && !childCard) {
        return json({ detail: "자녀 선택을 확인해 주세요." }, 403);
      }
      const rows = kind === "sessions" ? sessionRows : (childCard?.bookings ?? state.bookings);
      if (!state.clinicPagination) {
        return json(kind === "sessions" ? rows : { count: rows.length, results: rows });
      }
      const url = new URL(request.url());
      const pageNumber = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("page_size") ?? 200);
      state.clinicPagination.requests[kind].push(pageNumber);
      if (pageNumber === 2 && state.clinicPagination.fail === kind) {
        return json({ detail: "다음 페이지 조회 실패" }, 400);
      }
      const end = pageNumber * pageSize;
      url.searchParams.set("page", String(pageNumber + 1));
      return json({
        count: rows.length,
        results: rows.slice(end - pageSize, end),
        next: end < rows.length ? url.href : null,
        previous: null,
      });
    }
    const availabilityMatch = path.match(/^\/clinic\/sessions\/(\d+)\/availability\/$/);
    if (availabilityMatch && method === "GET") {
      const sessionId = Number(availabilityMatch[1]);
      await state.availabilityReady;
      return json(state.availability?.[sessionId] ?? { detail: "not found" }, state.availability?.[sessionId] ? 200 : 404);
    }
    if (path === "/clinic/participants/bulk-create/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.bookingPayloads.push(payload);
      const conflict = await state.bookingResponse?.();
      if (conflict) return json(conflict, 409);
      const selectedSessions = sessionRows.filter((session) => (
        (payload.session_ids as number[]).includes(session.id)
      ));
      const bookings = selectedSessions.map((session, index) => ({
        id: 503 + index,
        session: session.id,
        session_title: session.title,
        session_date: session.date,
        session_start_time: session.start_time,
        session_location: session.location,
        status: "pending",
        requested_after_cutoff: session.id === state.lateSessionId,
        student_request_memo: payload.student_request_memo,
        preferred_start_time: payload.preferred_start_time,
        preferred_end_time: payload.preferred_end_time,
        created_at: new Date().toISOString(),
      }));
      state.bookings = [...state.bookings, ...bookings];
      return json({ count: bookings.length, participants: bookings }, 201);
    }
    const cancellation = path.match(/^\/clinic\/participants\/(\d+)\/set_status\/$/);
    if (cancellation && method === "PATCH") {
      const id = Number(cancellation[1]);
      expect(request.postDataJSON()).toEqual({ status: "cancelled" });
      state.cancelledIds.push(id);
      state.bookings = state.bookings.filter((booking) => booking.id !== id);
      return json({
        status: "cancelled",
        notification: {
          requested: 2,
          failed: state.cancelNotificationFailed ?? 0,
          send_to: "both",
          targets: [
            { target: "parent", requested: true },
            { target: "student", requested: true },
          ],
        },
      });
    }
    if (path === "/clinic/idcard/" && method === "GET") {
      idcardControl?.studentHeaders?.push(childId);
      if (idcardControl?.childCards && !childCard) return json({ detail: "자녀 선택을 확인해 주세요." }, 403);
      const result = childCard?.result ?? idcardControl?.result ?? idcardResult;
      await idcardControl?.responseReady;
      if (idcardControl?.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, idcardControl.delayMs));
      }
      if (idcardControl?.fail) return json({ detail: "temporary unavailable" }, 503);
      if (idcardControl?.noEnrollment === "other-denial") return json({ detail: "permission denied" }, 403);
      if (idcardControl?.noEnrollment === "forbidden") {
        return json({ code: "clinic_no_active_enrollment", detail: "활성 수강이 없습니다." }, 403);
      }
      if (idcardControl?.noEnrollment === "legacy") {
        return json({
          student_name: "김학생", current_result: "SUCCESS", passcard_state: "PASSED",
          can_leave: true, histories: [], current_targets: [], lectures: [], valid_bookings: [],
          background_colors: ["#ef4444", "#3b82f6", "#22c55e"],
          server_date: dateAfter(0), server_datetime: `${dateAfter(0)}T09:30:00+09:00`,
        });
      }
      const validBookings = validIdcardBookings(childCard ? { ...state, bookings: childCard.bookings } : state);
      const confirmedBooking = validBookings.find((booking) => (
        ["booked", "attended"].includes(booking.status)
      ));
      const currentBooking = result === "FAIL" && confirmedBooking
        ? confirmedBooking
        : validBookings[0] ?? null;
      const passcardState = result === "SUCCESS"
        ? "PASSED"
        : confirmedBooking ? "BOOKING_CONFIRMED" : "CLINIC_REQUIRED";
      const bookingStatus = currentBooking?.status ?? (result === "FAIL" ? "required" : "none");
      return json({
        student_name: programOptions.linkedStudents?.find((child) => child.id === Number(childId))?.name ?? "김학생",
        profile_photo_url: null,
        background_colors: ["#ef4444", "#3b82f6", "#22c55e"],
        server_date: dateAfter(0),
        server_datetime: `${dateAfter(0)}T09:30:00+09:00`,
        current_result: result,
        passcard_state: passcardState,
        ...idcardControl?.verdictPatch,
        ...(childCard && { today_assessments_passed: childCard.todayPassed }),
        can_leave: passcardState !== "CLINIC_REQUIRED",
        booking_status: bookingStatus,
        booking_status_label: currentBooking?.status_label ?? (bookingStatus === "required" ? "예약 필요" : "예약 없음"),
        current_booking: currentBooking,
        valid_bookings: validBookings,
        current_targets: result === "FAIL" ? [
          {
            clinic_link_id: 81,
            enrollment_id: 31,
            lecture_id: 41,
            lecture_title: "대수 정규반",
            lecture_color: "#2563eb",
            lecture_chip_label: "대수",
            session_id: 61,
            session_order: 4,
            session_title: "4주차 함수",
            source_type: "exam",
            source_id: 814,
            source_title: "4주차 확인 시험",
            source_scope: "함수 기초",
            created_at: "2026-08-19T09:00:00+09:00",
          },
          {
            clinic_link_id: 84,
            enrollment_id: 31,
            lecture_id: 41,
            lecture_title: "대수 정규반",
            lecture_color: "#2563eb",
            lecture_chip_label: "대수",
            session_id: 64,
            session_order: 7,
            session_title: "7주차 미적분",
            source_type: "exam",
            source_id: 817,
            source_title: "7주차 확인 시험",
            source_scope: "미분법",
            created_at: "2026-08-22T09:00:00+09:00",
          },
          {
            clinic_link_id: 82,
            enrollment_id: 31,
            lecture_id: 41,
            lecture_title: "대수 정규반",
            lecture_color: "#2563eb",
            lecture_chip_label: "대수",
            session_id: 62,
            session_order: 5,
            session_title: "5주차 수열",
            source_type: "homework",
            source_id: 290,
            source_title: "5주차 오답 과제",
            source_scope: "등차수열",
            can_submit_homework_files: state.canSubmitHomeworkFiles,
            created_at: "2026-08-20T09:00:00+09:00",
          },
          {
            clinic_link_id: 83,
            enrollment_id: 31,
            lecture_id: 41,
            lecture_title: "대수 정규반",
            lecture_color: "#2563eb",
            lecture_chip_label: "대수",
            session_id: 63,
            session_order: 6,
            session_title: "6주차 극한",
            source_type: "exam",
            source_id: 816,
            source_title: "6주차 확인 시험",
            source_scope: "함수의 극한",
            created_at: "2026-08-21T09:00:00+09:00",
          },
        ] : [],
        histories: [{
          enrollment_id: 31,
          lecture_id: 41,
          lecture_title: "대수 정규반",
          lecture_color: "#2563eb",
          lecture_chip_label: "대수",
          session_id: 61,
          session_order: 7,
          session_title: "함수의 그래프",
          session_display_label: "함수 보충 수업",
          passed: result === "SUCCESS",
          clinic_required: result === "FAIL",
        }],
        lectures: [{
          id: 41,
          title: "대수 정규반",
          color: "#2563eb",
          chip_label: "대수",
        }],
      });
    }
    if (path === "/clinic/participants/501/change-booking/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      state.changePayloads.push(payload);
      if (state.changeBookingConflict) {
        state.bookings = state.bookings.map((booking) => (
          booking.id === 501 ? { ...booking, status: "booked" } : booking
        ));
        return json({ detail: "승인 대기 중인 예약만 변경할 수 있습니다." }, 409);
      }
      state.bookings = [{
        id: 502,
        session: 202,
        session_title: "토요일 5시 클리닉",
        session_date: openDate,
        session_start_time: "17:00:00",
        session_location: "1층 세미나실",
        status: "pending",
        requested_after_cutoff: payload.new_session_id === state.lateSessionId,
        student_request_memo: payload.student_request_memo,
        created_at: new Date().toISOString(),
      }];
      return json(state.bookings[0]);
    }
    if (path.startsWith("/community/") || path.startsWith("/student/notifications/")) {
      return json({ count: 0, results: [] });
    }
    return json({ count: 0, results: [] });
  });
}

test.describe("학생 클리닉 예약 UX", () => {
  for (const { role, width } of [{ role: "student", width: 390 }, { role: "parent", width: 1366 }] as const) {
    test(`${role}은 접수 전 회차를 확인하고 복수 수강에서 배정 강의를 선택한다`, async ({ page }) => {
      const state = createState();
      state.sessions = sessions.map((session) => {
        if (session.id === 201) return { ...session, booking_opens_at: new Date(Date.now() + 3_600_000).toISOString() };
        if (session.id !== 202) return session;
        return { ...session, max_participants: 8,
          lecture_availability: [
            { lecture_id: 41, lecture_title: "대수", enrollment_id: 311, max_participants: 5, remaining_capacity: 0 },
            { lecture_id: 77, lecture_title: "기하", enrollment_id: 312, max_participants: 3, remaining_capacity: 2 },
          ] };
      });
      await page.setViewportSize({ width, height: 900 });
      await seed(page, { role });
      await installApi(page, state, "SUCCESS", undefined, { role });
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
      const region = page.getByRole("region", { name: koreanDateLabel(openDate) });
      await expect(region.getByRole("button", { name: /토요일 1시 클리닉/ })).toBeDisabled();
      await expect(region.getByText("접수 전", { exact: true })).toBeVisible();
      await region.getByRole("button", { name: /토요일 5시 클리닉/ }).click();
      const submit = page.getByRole("button", { name: "이 일정 예약하기" });
      await expect(submit).toBeDisabled();
      const choice = region.getByRole("combobox", { name: /예약 강의/ });
      const full = choice.locator('option[value="311"]');
      await expect(full).toHaveJSProperty("disabled", true);
      await expect(full).toHaveText("대수 · 마감");
      await expect(choice.locator('option[value="312"]')).toHaveJSProperty("disabled", false);
      await choice.selectOption("312");
      expect(await page.locator("body").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await submit.click();
      await expect.poll(() => state.bookingPayloads).toEqual([{
        session_ids: [202], session_enrollments: { "202": 312 },
      }]);
      await expect(page.getByText("예약 신청이 접수되었습니다.", { exact: true }).first()).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("tab", { name: /내 일정/ }).click();
      await expect(page.locator("article").filter({ hasText: "토요일 5시 클리닉" })).toBeVisible();
    });
  }

  for (const width of [390, 1366]) {
    test(`당일 개인 종료 시각과 달력에만 남은 내 예약을 확인한다 ${width}px`, async ({ page }) => {
      const today = dateAfter(0);
      await page.clock.setFixedTime(new Date(`${today}T00:30:00+09:00`));
      const state = createState();
      const shared = { ...state.bookings[0], session_date: today, session_start_time: "00:00:00", session_end_time: "02:00:00", booking_start_time: "00:00", booking_end_date: today };
      state.sessions = [];
      state.bookings = [
        { ...shared, id: 601, session: 701, booking_end_time: "00:30", status: "booked" },
        { ...shared, id: 602, session: 702, booking_end_time: "00:15", status: "pending" },
        { ...shared, id: 603, session: 703, booking_end_time: "01:00", status: "pending" },
        { ...shared, id: 604, session: null, session_date: dateAfter(-1), booking_end_date: null, booking_end_time: null, status: "pending" },
      ];
      await page.setViewportSize({ width, height: 850 });
      await seed(page);
      await installApi(page, state);
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      const day = page.getByTestId(`clinic-calendar-day-${today}`);
      await expect(day).toHaveAttribute("data-booked-count", "1");
      await day.click();
      await expect(page.getByRole("tab", { name: /내 일정/ })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("heading", { name: /승인 대기.*1/ })).toBeVisible();
      await expect(page.getByRole("heading", { name: /예약 확정/ })).toHaveCount(0);
    });
  }

  test.use({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });

  for (const width of [390, 1366]) {
    test(`학생 메뉴와 로그아웃 확인창의 키보드 복귀 ${width}px`, { tag: "@dialog-journey" }, async ({ page }) => {
      const state = createState();
      await page.setViewportSize({ width, height: 844 });
      await seed(page, {}, true);
      await installApi(page, state);
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      const trigger = page.getByRole("button", { name: "메뉴 열기", exact: true });
      await trigger.click();
      const drawer = page.getByRole("dialog", { name: "메뉴", exact: true });
      const close = drawer.getByRole("button", { name: "닫기", exact: true });
      const logout = drawer.getByRole("button", { name: "로그아웃", exact: true });
      await expect(close).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(logout).toBeFocused();
      await logout.press("Enter");
      const confirmation = page.locator("[data-confirm-dialog]");
      await expect(confirmation).toBeVisible();
      await expect(confirmation.getByRole("button", { name: "취소", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(confirmation).toBeHidden();
      await expect(drawer).toBeVisible();
      await expect(logout).toBeFocused();
      expect(await page.locator("body").evaluate((body) => body.style.overflow)).toBe("hidden");
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(trigger).toBeFocused();
      expect(await page.locator("body").evaluate((body) => body.style.overflow)).not.toBe("hidden");
      await page.reload();
      await expect(trigger).toBeVisible();
      await expect(page).toHaveURL(/\/student\/clinic$/);
      await trigger.click();
      await logout.click();
      await confirmStudentLogout(page);
      await expect(page).toHaveURL(/\/promo$/);
      // The router updates the URL before its lazy public screen has loaded.
      // Wait for the actual logout destination before starting another document
      // navigation, which would otherwise abort its imports in WebKit.
      await expect(page.getByRole("heading", { name: /학원의 모든 기록을,\s*하나로\./ })).toBeVisible();
      // The login form renders before its home-link request completes. Reloading
      // mid-response makes WebKit report an access-control failure on navigation.
      const homeLink = page.waitForResponse(response =>
        response.request().method() === "GET"
        && new URL(response.url()).pathname === "/api/v1/core/landing/has-published/",
      );
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
      await expect(page.getByRole("form", { name: "로그인 폼" })).toBeVisible();
      expect(await (await homeLink).json()).toEqual({ has_published: false });
      await page.reload();
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
      await expect(page.getByRole("form", { name: "로그인 폼" })).toBeVisible();
    });
  }

  test("모바일 홈에서 클리닉 패스카드로 바로 진입한다", async ({ page }) => {
    const state = createState();
    const idcardControl: IdcardMockControl = { delayMs: 1_500 };
    const unexpectedMutations: string[] = [];
    page.on("request", (request) => {
      const signature = `${request.method()} ${new URL(request.url()).pathname}`;
      const isReadNavigationTelemetry = signature === "POST /api/v1/students/me/activity/";
      if (!["GET", "OPTIONS"].includes(request.method()) && !isReadNavigationTelemetry) {
        unexpectedMutations.push(signature);
      }
    });
    await seed(page);
    await installApi(page, state, "FAIL", idcardControl);
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("link", { name: /^전체 메뉴/ })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("student-home-390.png"), fullPage: true });
    // An existing full-menu bookmark remains usable after the home shortcut moves.
    await page.goto(`${BASE}/student/menu`);
    await expect(page.getByRole("heading", { name: "전체 메뉴", exact: true })).toBeInViewport();
    await page.reload();
    await page.getByRole("navigation", { name: "상위 경로" }).getByRole("link", { name: "홈", exact: true }).click();
    await page.getByText("자주 쓰는 일", { exact: true }).click();
    const passcardLink = page.getByRole("link", { name: /^클리닉 패스카드/ });
    await expect(passcardLink).toHaveAttribute("href", "/student/idcard");
    const box = await passcardLink.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.locator("body").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await passcardLink.focus();
    await expect(passcardLink).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/student\/idcard$/);
    await expect(page.getByRole("status")).toContainText("패스카드를 불러오는 중");
    await expect(page.getByTestId("clinic-passcard")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/student\/dashboard$/);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    const drawer = page.getByRole("dialog", { name: "메뉴" });
    await expect(drawer.getByRole("link", { name: "클리닉 패스카드", exact: true }))
      .toHaveAttribute("href", "/student/idcard");
    await expect(drawer.getByRole("link", { name: "프로필", exact: true }))
      .toHaveAttribute("href", "/student/profile");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "프로필 메뉴" }).click();
    await page.getByRole("button", { name: "내 정보", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/profile$/);
    expect(unexpectedMutations).toEqual([]);
  });

  test("패스카드 직접 URL은 오류를 실패 폐쇄하고 다시 시도한다", async ({ page }) => {
    const state = createState();
    const idcardControl: IdcardMockControl = { fail: true };
    await seed(page);
    await installApi(page, state, "FAIL", idcardControl);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });

    const error = page.getByRole("alert");
    await expect(error).toContainText("패스카드를 불러오지 못했습니다.");
    idcardControl.fail = false;
    await error.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByTestId("clinic-passcard")).toBeVisible();
  });

  for (const { role, width } of [{ role: "student", width: 390 }, { role: "parent", width: 1366 }] as const) {
    test(`${role}: 패스카드와 대상 요약은 잘못된 판정을 숨기고 다시 확인한다`, async ({ page }) => {
      test.setTimeout(60_000);
      const control: IdcardMockControl = { result: "SUCCESS" };
      await page.setViewportSize({ width, height: 850 });
      await seed(page, { role });
      await installApi(page, createState(), "SUCCESS", control, { role });
      await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
      const passcard = page.getByTestId("clinic-passcard");
      await expect(passcard.getByRole("heading", { name: "합격자" })).toBeVisible();
      await expect(passcard.getByText("함수 보충 수업", { exact: true })).toBeVisible();

      control.verdictPatch = { passcard_state: "UNRECOGNIZED" };
      const error = page.getByRole("alert").filter({ hasText: "패스카드를 불러오지 못했습니다." });
      await expect(error).toBeVisible();
      await expect(passcard).toHaveCount(0);
      control.verdictPatch = undefined;
      await error.getByRole("button", { name: "다시 시도" }).click();
      await expect(passcard.getByRole("heading", { name: "합격자" })).toBeVisible();

      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      const summary = page.getByRole("region", { name: "내 클리닉 대상 현황" });
      const noTargets = summary.getByRole("heading", { name: "현재 보강이 필요한 항목이 없어요" });
      await expect(noTargets).toBeVisible();
      control.verdictPatch = { current_result: undefined };
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(summary.getByRole("heading", { name: "보강 항목을 불러오지 못했어요" })).toBeVisible();
      await expect(noTargets).toHaveCount(0);
      control.verdictPatch = undefined;
      await summary.getByRole("button", { name: "다시 불러오기" }).click();
      await expect(noTargets).toBeVisible();
    });
  }

  for (const width of [390, 1366]) {
    test(`클리닉 보강 현황은 미수강과 다른 권한 오류를 구분한다 ${width}px`, async ({ page }) => {
      const control: IdcardMockControl = { noEnrollment: "forbidden", studentHeaders: [] };
      await page.setViewportSize({ width, height: 844 });
      await seed(page);
      await installApi(page, createState(), "SUCCESS", control);
      await page.goto(`${BASE}/student/clinic`);
      const summary = page.getByRole("region", { name: "내 클리닉 대상 현황" });
      await expect(summary.getByRole("heading", { name: "현재 수강 중인 강의가 없어요" })).toBeVisible();
      await expect(summary.getByRole("button", { name: "다시 불러오기" })).toHaveCount(0);
      expect(control.studentHeaders).toHaveLength(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

      control.noEnrollment = "other-denial";
      await page.reload();
      await expect(summary.getByRole("heading", { name: "보강 항목을 불러오지 못했어요" })).toBeVisible();
      control.noEnrollment = undefined;
      await summary.getByRole("button", { name: "다시 불러오기" }).click();
      await expect(summary.getByRole("heading", { name: "현재 보강이 필요한 항목이 없어요" })).toBeVisible();
    });
  }

  for (const role of ["student", "parent"] as const) {
    for (const width of [390, 1366]) {
      for (const contract of ["forbidden", "legacy"] as const) {
        test(`패스카드 수강 없음은 합격이 아니며 정상 수강 재조회로 복구한다 ${role} ${width}px ${contract}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 844 });
          const control: IdcardMockControl = { noEnrollment: contract, studentHeaders: [] };
          await seed(page);
          await installApi(page, createState(), "SUCCESS", control, { role });
          await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
          const empty = page.getByRole("status").filter({ hasText: "조회할 수강 정보가 없습니다." });
          await expect(empty).toBeVisible();
          await expect(page.getByTestId("clinic-passcard")).toHaveCount(0);
          await expect(page.getByText("LIVE", { exact: true })).toHaveCount(0);
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect(empty).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
          await page.screenshot({ path: `e2e/screenshots/clinic-no-enrollment-${role}-${width}-${contract}.png`, fullPage: true });
          control.fail = true;
          await empty.getByRole("button", { name: "다시 확인" }).click();
          await expect(page.getByRole("alert")).toContainText("패스카드를 불러오지 못했습니다.");
          control.fail = false;
          control.noEnrollment = undefined;
          await page.getByRole("button", { name: "다시 시도" }).click();
          await expect(page.getByRole("heading", { name: "합격자", exact: true })).toBeVisible();
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect(page.getByRole("heading", { name: "합격자", exact: true })).toBeVisible();
          control.result = "FAIL";
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect(page.getByRole("heading", { name: "대상자", exact: true })).toBeVisible();
          expect(control.studentHeaders!.length).toBeGreaterThan(0);
          expect(control.studentHeaders!.every((value) => role === "parent" ? value === "72" : value == null)).toBe(true);
        });
      }
    }
  }

  test("인증 없는 패스카드 직접 URL은 로그인으로 되돌린다", async ({ page }) => {
    const state = createState();
    test.skip(!isLocalBase(BASE), "학생 클리닉 route-mock 검증은 로컬 dev 서버 전용");
    await installApi(page, state);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/login(?:\?|$)/);
  });

  for (const width of [1366, 390]) {
    test(`페이지네이션: 첫 200개 밖 가까운 일정과 기존 예약을 복원하고 예약 후 reload한다 (${width}px)`, async ({ page }) => {
      const state = createPaginatedState();
      await page.setViewportSize({ width, height: 900 });
      await seed(page);
      await installApi(page, state);
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

      await expect(page.getByRole("heading", { name: "열린 일정" })).toBeVisible();
      await expect(page.getByTestId(`clinic-calendar-day-${bookedDate}`)).toBeVisible();
      expect(state.clinicPagination!.requests.sessions).toContain(2);
      expect(state.clinicPagination!.requests.participants).toContain(2);
      await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
      const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
      await openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ }).click();
      await page.getByLabel("희망 시작 시간").fill("17:30");
      await page.getByLabel("희망 종료 시간").fill("18:00");
      await page.getByLabel("학원에 전할 내용 (선택)").fill("페이지 확인 후 예약");
      await page.getByRole("button", { name: "이 일정 예약하기" }).click();
      await expect.poll(() => state.bookingPayloads.map((payload) => payload.session_ids)).toEqual([[202]]);
      await expect(page.getByRole("status")).toContainText("예약 신청이 접수되었습니다.");

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("tab", { name: "내 일정 2", exact: true }).click();
      await expect(page.locator("article").filter({ hasText: "대수 오답 클리닉" })).toContainText("오답노트 지참");
      await expect(page.locator("article").filter({ hasText: "토요일 5시 클리닉" })).toContainText("페이지 확인 후 예약");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    for (const failingList of ["sessions", "participants"] as const) {
      test(`페이지네이션: ${failingList}의 두 번째 페이지 실패는 부분 목록을 숨기고 재시도로 복구한다 (${width}px)`, async ({ page }) => {
        const state = createPaginatedState();
        state.clinicPagination!.fail = failingList;
        await page.setViewportSize({ width, height: 900 });
        await seed(page);
        await installApi(page, state);
        await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

        await expect(page.getByText("클리닉 정보를 불러오지 못했습니다", { exact: true })).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId(`clinic-calendar-day-${openDate}`)).not.toBeVisible();
        if (failingList === "sessions") {
          await page.getByRole("tab", { name: "내 일정 1", exact: true }).click();
          await expect(page.locator("article").filter({ hasText: "대수 오답 클리닉" })).toContainText("오답노트 지참");
          await page.getByRole("tab", { name: "예약하기" }).click();
        }
        const pages = state.clinicPagination!.requests[failingList];
        expect(pages).toContain(2);
        const retryStart = pages.length;
        state.clinicPagination!.fail = undefined;
        await page.getByRole("button", { name: "다시 시도", exact: true }).click();

        await expect(page.getByRole("heading", { name: "열린 일정" })).toBeVisible();
        // The heading stays mounted while sessions reload. Wait for the calendar before reading the request log.
        await expect(page.getByTestId(`clinic-calendar-day-${openDate}`)).toBeVisible();
        expect(pages.slice(retryStart, retryStart + 2)).toEqual([1, 2]);
        await page.getByRole("tab", { name: "내 일정 1", exact: true }).click();
        await expect(page.locator("article").filter({ hasText: "대수 오답 클리닉" })).toContainText("오답노트 지참");
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }

  test("실제 개설 날짜와 수업 정보를 날짜표 중심으로 보여준다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "열린 일정" })).toBeVisible();
    const bookedDateRegion = page.getByRole("region", { name: koreanDateLabel(bookedDate) });
    await expect(bookedDateRegion).toContainText("대수 오답 클리닉");
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await expect(openDateRegion).toContainText("토요일 5시 클리닉");
    await expect(openDateRegion).toContainText("17:00–18:00");
    await expect(openDateRegion).toContainText("1층 세미나실");
    await expect(openDateRegion).toContainText("내 보강과 맞음");
    await expect(openDateRegion.getByText("5개 수업", { exact: true })).toBeVisible();
    await expect(page.getByLabel("2일, 7개 시간대")).toBeVisible();
    await expect(openDateRegion.locator("button span").filter({ hasText: /^\d{2}:\d{2}–/ })).toHaveText([
      "13:00–14:30",
      "17:00–18:00",
      "18:00–19:00",
      "19:00–20:00",
      "20:00–21:00",
    ]);
    await expect(page.getByRole("button", { name: "이전 달" })).toBeVisible();

    const dateNumber = openDateRegion.locator("time strong");
    await expect(dateNumber).toHaveText(String(Number(openDate.split("-")[2])));
    const fontSize = await dateNumber.evaluate((element) => getComputedStyle(element).fontSize);
    expect(Number.parseFloat(fontSize)).toBeGreaterThanOrEqual(27);
    await page.screenshot({ path: "test-results/student-clinic-open-dates-390.png", fullPage: true });
  });

  test("월간 달력에서 날짜를 직접 골라 선택일의 전체 시간대를 탐색한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    const calendar = page.getByRole("grid", { name: "클리닉 월간 일정" });
    await expect(calendar).toBeVisible();
    await expect(calendar.getByRole("columnheader")).toHaveCount(7);
    const days = calendar.getByRole("gridcell");
    await expect(days).toHaveCount(42);
    expect(await days.first().getAttribute("data-weekday-index")).toBe("0");
    expect((await calendar.evaluate((element) => getComputedStyle(element).gridTemplateColumns))
      .split(" ")).toHaveLength(7);

    const bookedDay = page.getByTestId(`clinic-calendar-day-${bookedDate}`);
    await expect(bookedDay).toHaveAttribute("data-booked", "true");
    await expect(bookedDay).toHaveAttribute("data-full", "true");
    await expect(bookedDay).toHaveAccessibleName(/예약 있음, 마감/);
    const openDay = page.getByTestId(`clinic-calendar-day-${openDate}`);
    await expect(openDay).toHaveAttribute("data-open", "true");
    // The initial calendar follows the first booking, which can be next month.
    // Check today in its own month, then restore the booking month for selection.
    const bookingIsNextMonth = bookedDate.slice(0, 7) !== dateAfter(0).slice(0, 7);
    if (bookingIsNextMonth) await page.getByRole("button", { name: "이전 달" }).click();
    const today = page.getByTestId(`clinic-calendar-day-${dateAfter(0)}`);
    await expect(today).toHaveAttribute("aria-current", "date");
    await expect(today).toHaveAttribute("data-today", "true");
    await expect(today).toHaveClass(/today/);
    if (bookingIsNextMonth) await page.getByRole("button", { name: "다음 달" }).click();
    await bookedDay.click();
    await expect(bookedDay).toHaveAttribute("aria-pressed", "true");

    await bookedDay.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId(`clinic-calendar-day-${dateAfter(3)}`)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId(`clinic-calendar-day-${dateAfter(10)}`)).toBeFocused();
    await openDay.focus();
    await expect(openDay).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(openDay).toHaveAttribute("aria-pressed", "true");
    const selectedDay = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await expect(selectedDay.getByRole("button", { name: /토요일 1시 클리닉/ })).toBeVisible();
    await expect(selectedDay.getByRole("button", { name: /토요일 5시 클리닉/ })).toBeVisible();
    await expect(selectedDay.getByRole("button", { name: /토요일 6시 클리닉/ })).toBeVisible();
    await expect(selectedDay.getByRole("button", { name: /토요일 7시 클리닉/ })).toBeVisible();
    await expect(selectedDay.getByRole("button", { name: /토요일 8시 클리닉/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "다음 일정 더 보기" })).toHaveCount(0);

    for (const viewport of [
      { width: 390, height: 844, name: "390" },
      { width: 1366, height: 900, name: "1366" },
    ]) {
      await page.setViewportSize(viewport);
      if (viewport.width === 390) {
        const mobileCalendarTargets = await calendar.locator("button").evaluateAll(
          (elements) => elements.map((element) => {
            const bounds = element.getBoundingClientRect();
            return Math.min(bounds.width, bounds.height);
          }),
        );
        expect(Math.min(...mobileCalendarTargets)).toBeGreaterThanOrEqual(44);
      }
      expect(await page.locator("body").evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      )).toBe(true);
      await page.screenshot({
        path: `test-results/student-clinic-calendar-${viewport.name}.png`,
        fullPage: true,
      });
    }

    await page.setViewportSize({ width: 312, height: 675 });
    const zoomedCalendarTargets = await calendar.locator("button").evaluateAll(
      (elements) => elements.map((element) => {
        const bounds = element.getBoundingClientRect();
        return Math.min(bounds.width, bounds.height) * 1.25;
      }),
    );
    expect(Math.min(...zoomedCalendarTargets)).toBeGreaterThanOrEqual(44);
    expect(await page.locator("body").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
  });

  for (const width of [1366, 390]) {
    test(`${width}px 달력의 양쪽 경계를 방향키로 넘겨도 날짜 포커스와 예약 선택을 보존한다 @dialog-journey`, async ({ page }) => {
      const state = createState();
      await page.setViewportSize({ width, height: 900 });
      await seed(page);
      await installApi(page, state);
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      const calendar = page.getByRole("grid", { name: "클리닉 월간 일정" });
      const bookedDay = page.getByTestId(`clinic-calendar-day-${bookedDate}`);
      await bookedDay.click();
      const selectedSchedule = page.getByRole("region", { name: koreanDateLabel(bookedDate) });
      await expect(selectedSchedule).toBeVisible();
      for (const { edge, key, reverse, offset } of [
        { edge: "first", key: "ArrowLeft", reverse: "ArrowRight", offset: -1 },
        { edge: "last", key: "ArrowDown", reverse: "ArrowUp", offset: 7 },
      ]) {
        const buttons = calendar.getByRole("button");
        const boundary = edge === "first" ? buttons.first() : buttons.last();
        const boundaryId = await boundary.getAttribute("data-testid");
        const date = new Date(`${boundaryId!.replace("clinic-calendar-day-", "")}T12:00:00`);
        date.setDate(date.getDate() + offset);
        const targetDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        await boundary.focus();
        await page.keyboard.press(key);
        const target = page.getByTestId(`clinic-calendar-day-${targetDate}`);
        await expect(target).toBeFocused();
        await expect(target).toHaveAttribute("tabindex", "0");
        await expect(page.getByRole("region", { name: "클리닉 날짜 선택" }).locator("header strong"))
          .toHaveText(`${date.getFullYear()}년 ${date.getMonth() + 1}월`);
        await expect(selectedSchedule).toBeVisible();
        await page.keyboard.press(reverse);
        await expect(page.getByTestId(boundaryId!)).toBeFocused();
      }
      const nextMonth = page.getByRole("button", { name: "다음 달" });
      await nextMonth.focus();
      await nextMonth.press("Enter");
      await expect(nextMonth).toBeFocused();
      expect(state.bookingPayloads).toHaveLength(0);
    });
  }

  test("열린 클리닉이 없어도 달력과 월 이동을 보여주고 새로고침 후에도 유지한다", async ({ page }) => {
    const state = createState();
    state.sessions = [];
    state.bookings = [];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByRole("tab", { name: "내 일정" }).click();
    await page.getByRole("button", { name: "예약 가능한 일정 보기" }).click();
    await expect(page.getByRole("tab", { name: "예약하기" })).toHaveAttribute("aria-selected", "true");

    const calendar = page.getByRole("grid", { name: "클리닉 월간 일정" });
    await expect(calendar).toBeVisible();
    await expect(calendar.getByRole("gridcell")).toHaveCount(42);
    await expect(page.getByText("지금 예약 가능한 일정이 없습니다")).toBeVisible();
    await expect(page.getByTestId(`clinic-calendar-day-${dateAfter(0)}`)).toHaveAttribute("aria-current", "date");
    const monthBefore = await page.getByRole("region", { name: "클리닉 날짜 선택" }).locator("header strong").textContent();
    await page.getByRole("button", { name: "다음 달" }).click();
    await expect(page.getByRole("region", { name: "클리닉 날짜 선택" }).locator("header strong")).not.toHaveText(monthBefore ?? "");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(calendar).toBeVisible();
    await expect(page.getByText("지금 예약 가능한 일정이 없습니다")).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("보강 항목을 최근순으로 전부 표시한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    const targets = page.getByTestId("clinic-target-item");
    await expect(targets).toHaveCount(4);
    await expect(targets).toContainText([
      "7주차 확인 시험",
      "6주차 확인 시험",
      "5주차 오답 과제",
      "4주차 확인 시험",
    ]);
    await expect(targets.first()).toContainText("단원/범위 미분법");
    await expect(targets.first().getByRole("link", { name: "시험 확인·제출" }))
      .toHaveAttribute("href", "/student/exams/817");
    const homeworkTarget = targets.filter({ hasText: "5주차 오답 과제" });
    await expect(homeworkTarget.getByRole("link", { name: "과제 온라인 제출" }))
      .toHaveAttribute("href", "/student/submit/assignment?sessionId=62&homeworkId=290");
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  for (const { role, width } of [{ role: "student", width: 390 }, { role: "parent", width: 1366 }] as const) {
    test(`${role}: 재개한 과제의 제출 권한을 따르고 열려 있는 과제의 정확한 제출 화면으로 이동한다`, async ({ page }) => {
      const state = createState();
      const idcard: IdcardMockControl = { result: "SUCCESS" };
      await page.setViewportSize({ width, height: 850 });
      await seed(page, { role });
      await installApi(page, state, "SUCCESS", idcard, { role });
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

      const targets = page.getByTestId("clinic-target-item");
      const homework = targets.filter({ hasText: "5주차 오답 과제" });
      await expect(page.getByRole("grid", { name: "클리닉 월간 일정" })).toBeVisible();
      await expect(homework).toHaveCount(0);

      idcard.result = "FAIL";
      state.canSubmitHomeworkFiles = false;
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(homework).toContainText("과제 보강");
      await expect(homework.getByRole("link", { name: "과제 온라인 제출" })).toHaveCount(0);
      await expect(targets.first().getByRole("link", { name: "시험 확인·제출" })).toBeVisible();

      state.canSubmitHomeworkFiles = true;
      await page.reload({ waitUntil: "domcontentloaded" });
      const submit = homework.getByRole("link", { name: "과제 온라인 제출" });
      await expect(submit).toHaveAttribute("href", "/student/submit/assignment?sessionId=62&homeworkId=290");
      await submit.click();
      await expect(page).toHaveURL(/\/student\/submit\/assignment\?sessionId=62&homeworkId=290$/);
    });
  }

  test("승인 대기 예약을 다른 날짜로 원자적으로 변경한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByRole("tab", { name: "내 일정 1" }).click();
    await page.getByRole("button", { name: "일정 바꾸기" }).click();
    await expect(page.getByRole("region", { name: "변경 중인 예약" })).toContainText("대수 오답 클리닉");
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    const openSessionButton = openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ });
    await openSessionButton.click();
    await page.getByRole("button", { name: "이 일정으로 변경하기" }).click();

    await expect.poll(() => state.changePayloads).toEqual([
      { new_session_id: 202, student_request_memo: "오답노트 지참" },
    ]);
    await expect(page.getByText("일정 변경 신청이 접수되었습니다.")).toBeVisible();
  });

  test("레거시 교직원 메모를 학생 요청으로 노출하지 않는다", async ({ page }) => {
    const state = createState();
    state.bookings[0] = {
      ...state.bookings[0],
      memo: "교직원 내부 확인 메모",
      student_request_memo: "오답노트 지참",
    };
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByRole("tab", { name: "내 일정 1" }).click();
    const bookingCard = page.locator("article").filter({ hasText: "대수 오답 클리닉" });
    await expect(bookingCard).not.toContainText("교직원 내부 확인 메모");
    await expect(bookingCard).toContainText("오답노트 지참");
  });

  test("열린 일정에 예약을 신청하고 내 일정에서 취소한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ }).click();
    await page.getByLabel("희망 시작 시간").fill("17:30");
    await page.getByLabel("희망 종료 시간").fill("18:00");
    await page.getByLabel("학원에 전할 내용 (선택)").fill("개념서 지참");
    await page.getByRole("button", { name: "이 일정 예약하기" }).click();

    await expect.poll(() => state.bookingPayloads).toEqual([
      {
        session_ids: [202],
        student_request_memo: "개념서 지참",
        preferred_end_time: "18:00",
        preferred_start_time: "17:30",
      },
    ]);
    await expect(page.getByRole("status")).toContainText("예약 신청이 접수되었습니다.");

    await page.getByRole("tab", { name: "내 일정 2" }).click();
    const bookingCard = page.locator("article").filter({ hasText: "토요일 5시 클리닉" });
    await expect(bookingCard).toContainText("희망 17:30–18:00");
    await expect(bookingCard).toContainText("개념서 지참");
    await bookingCard.getByRole("button", { name: "예약 취소" }).click();
    await page.getByRole("alertdialog", { name: "예약 취소" })
      .getByRole("button", { name: "예약 취소" })
      .click();

    await expect.poll(() => state.cancelledIds).toEqual([503]);
    await expect(page.getByText("예약 취소가 저장되었습니다. 학생·학부모 안내 알림톡도 접수되었습니다.")).toBeVisible();
  });

  test("취소 알림 지연은 조교 확인으로 끝내지 않고 durable 자동 재시도 상태를 보여준다", async ({ page }) => {
    const state = createState();
    state.cancelNotificationFailed = 1;
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByRole("tab", { name: "내 일정 1" }).click();
    const bookingCard = page.locator("article").filter({ hasText: "대수 오답 클리닉" });
    await bookingCard.getByRole("button", { name: "예약 취소" }).click();
    await page.getByRole("alertdialog", { name: "예약 취소" })
      .getByRole("button", { name: "예약 취소" })
      .click();

    await expect(page.getByText("예약 취소가 저장되었습니다. 안내 알림톡은 자동 재시도 대기 중입니다.")).toBeVisible();
    await expect(page.getByText(/조교.*확인/)).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: "대수 오답 클리닉" })).toHaveCount(0);
  });

  test("확정 예약은 서버 판정에 따라 직접 취소하거나 정확한 제한 이유를 보여준다", async ({ page }) => {
    const state = createState();
    state.bookings = [
      {
        ...state.bookings[0],
        id: 601,
        status: "booked",
        can_self_cancel: true,
        self_cancel_reason: "같은 주의 다른 예약을 남기고 이 예약을 취소할 수 있습니다.",
      },
      {
        ...state.bookings[0],
        id: 602,
        session: 102,
        session_title: "필수 클리닉 마지막 예약",
        status: "booked",
        can_self_cancel: false,
        self_cancel_reason: "필수 클리닉 대상자는 같은 주에 예약을 최소 1개 유지해야 합니다.",
      },
    ];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "내 일정 2" }).click();

    const cancellable = page.locator("article").filter({ hasText: "대수 오답 클리닉" });
    await expect(cancellable).toContainText("같은 주의 다른 예약을 남기고");
    const cancelButton = cancellable.getByRole("button", { name: "예약 취소" });
    await expect(cancelButton).toBeEnabled();
    await cancelButton.click();
    await expect(page.getByRole("alertdialog", { name: "예약 취소" }))
      .toContainText("학생과 학부모님께 취소 알림톡");
    await page.getByRole("alertdialog", { name: "예약 취소" })
      .getByRole("button", { name: "예약 취소" })
      .click();
    await expect.poll(() => state.cancelledIds).toEqual([601]);

    const protectedBooking = page.locator("article").filter({ hasText: "필수 클리닉 마지막 예약" });
    await expect(protectedBooking).toContainText("같은 주에 예약을 최소 1개 유지");
    await expect(protectedBooking.getByRole("button", { name: "취소 불가" })).toBeDisabled();
    expect(await page.locator("body").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "내 일정 1" }).click();
    await expect(page.locator("article").filter({ hasText: "필수 클리닉 마지막 예약" }))
      .toContainText("같은 주에 예약을 최소 1개 유지");
    expect(await page.locator("body").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    )).toBe(true);
  });

  for (const width of [390, 1366]) {
    test(`${width}px 학생 마감 이후 승인 대기와 익일 시작 시각의 마감 기준을 구분한다`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 880 });
      const state = createState();
      const date = dateAfter(0);
      const nextDate = dateAfter(1);
      const previousDay = dateAfter(-1);
      const base = { ...sessions[0], date, booking_cutoff_mode: "previous_day", booking_cutoff_time: "21:00", booking_cutoff_at: `${previousDay}T21:00:00+09:00`, is_full: false };
      state.bookings = [];
      state.lateSessionId = 212;
      state.sessions = [
        { ...base, id: 211, title: "마감 고정 일정", allow_late_requests: false },
        { ...base, id: 212, title: "추가 신청 일정", allow_late_requests: true },
        { ...base, id: 213, title: "밤 클리닉", start_time: "23:00:00", end_time: "01:00:00", end_date: nextDate,
          booking_mode: "time_range", booking_interval_minutes: 60, allow_late_requests: false },
      ];
      state.availability = { 213: {
        booking_mode: "time_range", interval_minutes: 60, max_stay_minutes: 120,
        window: { start_date: date, start_time: "23:00", end_date: nextDate, end_time: "01:00" },
        slots: [
          { start_date: date, start_time: "23:00", end_date: nextDate, end_time: "00:00", remaining_capacity: 5 },
          { start_date: nextDate, start_time: "00:00", end_date: nextDate, end_time: "01:00", remaining_capacity: 5 },
        ],
      } };
      await page.clock.setFixedTime(new Date(`${previousDay}T21:00:00+09:00`));
      await seed(page);
      await installApi(page, state);
      await page.goto(`${BASE}/student/clinic`);
      await page.getByTestId(`clinic-calendar-day-${date}`).click();
      await expect(page.getByRole("button", { name: /마감 고정 일정/ })).toBeDisabled();
      await page.getByRole("button", { name: /밤 클리닉/ }).click();
      const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
      await expect(selection.getByRole("button", { name: "23:00 시작, 신청 마감" })).toBeDisabled();
      await selection.getByRole("button", { name: `${nextDate} 00:00 시작, 잔여 5자리` }).click();
      await selection.getByRole("button", { name: `${nextDate} 01:00 종료, 총 1시간` }).click();
      await expect(selection.getByRole("button", { name: "이 일정 예약하기" })).toBeEnabled();
      await page.getByRole("button", { name: /밤 클리닉/ }).click();
      await page.getByRole("button", { name: /추가 신청 일정/ }).click();
      await info.attach(`late-request-${width}`, { body: await selection.screenshot(), contentType: "image/png" });
      await selection.getByRole("button", { name: "승인 대기로 신청하기" }).click();
      await expect.poll(() => state.bookingPayloads).toEqual([{ session_ids: [212] }]);
      await page.reload();
      await page.getByRole("tab", { name: /내 일정/ }).click();
      await expect(page.getByRole("article").filter({ hasText: "추가 신청 일정" })).toContainText("마감 후 신청 · 승인 대기");
      await expect(page.getByRole("heading", { name: /승인 대기/ })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  test("시간 범위 예약은 서버 잔여 정원과 최대 체류 안의 연속 구간만 제출한다", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    state.sessions = [{
      ...sessions[0],
      id: 206,
      title: "자율 이용 클리닉",
      date: openDate,
      start_time: "16:00:00",
      end_time: "18:00:00",
      participant_count: 4,
      booked_count: 4,
      max_participants: 3,
      is_full: false,
      booking_mode: "time_range",
      booking_interval_minutes: 30,
      booking_max_stay_minutes: 90,
      allow_multi_slot_booking: false,
    }];
    state.availability = {
      206: {
        booking_mode: "time_range",
        interval_minutes: 30,
        max_stay_minutes: 90,
        window: { start_time: "16:00", end_time: "18:00" },
        slots: [
          { start_time: "16:00", end_time: "16:30", remaining_capacity: 2 },
          { start_time: "16:30", end_time: "17:00", remaining_capacity: 1 },
          { start_time: "17:00", end_time: "17:30", remaining_capacity: 0 },
          { start_time: "17:30", end_time: "18:00", remaining_capacity: 2 },
        ],
      },
    };
    let releaseAvailability!: () => void;
    state.availabilityReady = new Promise<void>((resolve) => { releaseAvailability = resolve; });

    await seed(page);
    await installApi(page, state);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await expect(openDateRegion).not.toContainText("잔여 0");
    await expect(openDateRegion).toContainText("운영 시간 16:00–18:00");

    const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
    await expect(selection).toBeVisible();
    await expect(selection).toContainText("예약 가능한 시간을 확인하고 있어요.");
    releaseAvailability();
    await expect(selection).toContainText("30분 간격 · 최대 90분");
    await expect(selection).toContainText("예약할 시작 시간을 골라 주세요");
    await expect(selection.getByRole("button", { name: "16:00 시작, 잔여 2자리" })).toBeVisible();
    await expect(selection.getByRole("button", { name: "16:30 시작, 잔여 1자리" })).toBeVisible();
    await expect(selection.getByRole("button", { name: "17:30 시작, 잔여 2자리" })).toBeVisible();
    const fullStart = selection.getByRole("button", {
      name: "17:00 시작, 1명 선택에는 잔여 0자리로 부족",
    });
    await expect(fullStart).toBeVisible();
    await expect(fullStart).toBeDisabled();
    await expect(fullStart).toContainText("1명 선택에는 부족");
    await selection.getByRole("button", { name: "16:00 시작, 잔여 2자리" }).click();
    await expect(selection.getByRole("button", { name: "16:30 종료, 총 30분" })).toBeVisible();
    await expect(selection.getByRole("button", { name: "17:00 종료, 총 1시간" })).toBeVisible();
    await selection.getByRole("button", { name: "17:00 종료, 총 1시간" }).click();
    await expect(selection.locator("strong").first()).toHaveText("16:00–17:00");
    await expect(selection).toContainText("총 1시간");
    await expect(selection).not.toContainText("총 2시간");
    await selection.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/student-clinic-time-range-390.png", fullPage: true });
    const mobileSubmit = selection.getByRole("button", { name: "이 일정 예약하기" });
    await mobileSubmit.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const mobileSubmitBox = await mobileSubmit.boundingBox();
    expect(mobileSubmitBox).not.toBeNull();
    expect(mobileSubmitBox!.y + mobileSubmitBox!.height).toBeLessThanOrEqual(780);
    await page.screenshot({ path: "test-results/student-clinic-time-range-confirm-390.png", fullPage: true });
    await selection.getByRole("button", { name: "16:30 시작, 잔여 1자리" }).click();
    await expect(selection).toContainText("종료 시간을 골라 주세요");
    await selection.getByRole("button", { name: "17:00 종료, 총 30분" }).click();
    await expect(selection.locator("strong").first()).toHaveText("16:30–17:00");
    await expect(selection).toContainText("총 30분");
    await selection.getByRole("button", { name: "16:00 시작, 잔여 2자리" }).click();
    await selection.getByRole("button", { name: "17:00 종료, 총 1시간" }).click();
    await page.setViewportSize({ width: 1100, height: 800 });
    await selection.scrollIntoViewIfNeeded();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-time-range-1100.png", fullPage: true });
    await selection.getByRole("button", { name: "이 일정 예약하기" }).click();

    await expect.poll(() => state.bookingPayloads).toEqual([{
      session_ids: [206],
      booking_start_time: "16:00",
      booking_end_time: "17:00",
    }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("예약 충돌 뒤 정원을 갱신하고 메모를 유지한 채 다른 시간으로 예약한다", async ({ page }) => {
    const state = createState();
    state.sessions = [{
      ...sessions[2],
      title: "시간 선택 클리닉",
      start_time: "16:00:00",
      end_time: "17:00:00",
      booking_mode: "time_range",
      allow_multi_slot_booking: false,
    }];
    const slots = [
      { start_time: "16:00", end_time: "16:30", remaining_capacity: 1 },
      { start_time: "16:30", end_time: "17:00", remaining_capacity: 1 },
    ];
    state.availability = {
      201: {
        booking_mode: "time_range",
        interval_minutes: 30,
        max_stay_minutes: 60,
        window: { start_time: "16:00", end_time: "17:00" },
        slots,
      },
    };
    state.bookingResponse = async () => {
      if (state.bookingPayloads.length !== 1) return null;
      slots[0].remaining_capacity = 0;
      return { detail: "해당 클리닉은 선택한 시간의 정원이 마감되었습니다." };
    };
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    const dateButton = page.getByTestId(`clinic-calendar-day-${openDate}`);
    await expect(dateButton).toBeEnabled({ timeout: 25_000 });
    await dateButton.click();
    const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
    await selection.getByRole("button", { name: "16:00 시작, 잔여 1자리" }).click();
    await selection.getByRole("button", { name: "16:30 종료, 총 30분" }).click();
    await selection.getByRole("textbox").fill("오답노트 지참");
    await dateButton.click();
    await expect(selection).toContainText("16:00–16:30");
    const submit = selection.getByRole("button", { name: "이 일정 예약하기" });
    await submit.click();
    await expect(selection.getByRole("alert")).toHaveText("해당 클리닉은 선택한 시간의 정원이 마감되었습니다.");
    await expect(selection.getByRole("button", { name: /16:00 시작, .*부족/ })).toBeDisabled();
    await expect(submit).toBeDisabled();
    await expect(selection.getByRole("textbox")).toHaveValue("오답노트 지참");
    await selection.getByRole("button", { name: "16:30 시작, 잔여 1자리" }).click();
    await selection.getByRole("button", { name: "17:00 종료, 총 30분" }).click();
    await submit.click();
    await expect(page.getByRole("status")).toContainText("예약 신청이 접수되었습니다.");
    expect(state.bookingPayloads.map((payload) => payload.booking_start_time)).toEqual(["16:00", "16:30"]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: "시간 선택 클리닉" })).toContainText("오답노트 지참");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("자정을 넘는 고정 일정에서 희망 시간을 예약하고 새로고침 뒤 확인한다", async ({ page }) => {
    const state = createState();
    state.sessions = [{
      ...sessions[3],
      title: "자정 클리닉",
      start_time: "23:00:00",
      end_time: "01:00:00",
    }];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    const session = page.getByRole("button", { name: /자정 클리닉/ });
    await expect(session).toBeEnabled({ timeout: 25_000 });
    await session.click();
    await page.getByLabel("희망 시작 시간").fill("23:30");
    await page.getByLabel("희망 종료 시간").fill("00:30");
    await page.getByRole("button", { name: "이 일정 예약하기" }).click();
    await expect.poll(() => state.bookingPayloads).toEqual([{
      session_ids: [202],
      preferred_start_time: "23:30",
      preferred_end_time: "00:30",
    }]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /내 일정/ }).click();
    await expect(page.locator("article").filter({ hasText: "자정 클리닉" })).toContainText("희망 23:30–익일 00:30");
  });

  test("시간 범위의 오류·마감·휴무 상태에서 막히지 않고 다음 행동을 안내한다", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    state.sessions = [{
      ...sessions[0],
      id: 207,
      title: "오후 자율 클리닉",
      date: openDate,
      start_time: "16:00:00",
      end_time: "18:00:00",
      booking_mode: "time_range",
      booking_interval_minutes: 30,
      booking_max_stay_minutes: 90,
      is_full: false,
    }];

    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
    await expect(selection).toContainText("시간 정보를 불러오지 못했습니다.");
    await expect(selection.getByRole("button", { name: "이 일정 예약하기" })).toBeDisabled();

    state.availability = {
      207: {
        booking_mode: "time_range",
        interval_minutes: 30,
        max_stay_minutes: 90,
        window: { start_time: "16:00", end_time: "18:00" },
        slots: [
          { start_time: "16:00", end_time: "16:30", remaining_capacity: 0 },
          { start_time: "16:30", end_time: "17:00", remaining_capacity: 0 },
        ],
      },
    };
    await selection.getByRole("button", { name: "다시 확인" }).click();
    await expect(selection).toContainText("예약 가능한 시간이 모두 마감되었습니다.");
    await expect(selection).toContainText("다른 날짜를 선택해 주세요.");

    state.availability[207] = {
      booking_mode: "time_range",
      interval_minutes: 30,
      max_stay_minutes: 90,
      window: { start_time: "16:00", end_time: "18:00" },
      slots: [],
    };
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    await expect(page.getByRole("region", { name: "선택한 클리닉 시간" }))
      .toContainText("이 날짜는 예약 가능한 시간이 없습니다.");
    await expect(page.getByRole("region", { name: "선택한 클리닉 시간" }))
      .toContainText("휴무일이거나 아직 예약 시간이 열리지 않았습니다.");
  });

  test("시작과 종료를 골라 사이의 연속 시간대까지 한 번에 예약한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ }).click();
    await openDateRegion.getByRole("button", { name: /토요일 7시 클리닉/ }).click();

    const selection = page.getByRole("region", { name: "선택한 클리닉 시간" });
    await expect(selection).toContainText("17:00–20:00");
    await expect(selection).toContainText("3개 시간대");
    await expect(selection).toContainText("총 3시간");
    await selection.scrollIntoViewIfNeeded();
    const mobileDateGroupBox = await openDateRegion.boundingBox();
    const mobileSessionCardBox = await openDateRegion.locator("article").first().boundingBox();
    expect(mobileDateGroupBox).not.toBeNull();
    expect(mobileSessionCardBox).not.toBeNull();
    expect(mobileSessionCardBox!.width / mobileDateGroupBox!.width).toBeGreaterThan(0.9);
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-multi-slot-390.png", fullPage: true });

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(selection).toContainText("17:00–20:00");
    await selection.scrollIntoViewIfNeeded();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-multi-slot-1100.png", fullPage: true });

    await selection.getByLabel("학원에 전할 내용 (선택)").fill("세 시간 연속 참여");
    await selection.getByRole("button", { name: "3개 시간대 예약하기" }).click();

    await expect.poll(() => state.bookingPayloads).toEqual([{
      session_ids: [202, 203, 204],
      student_request_memo: "세 시간 연속 참여",
    }]);
    await expect(page.getByRole("status")).toContainText("3개 시간대 예약 신청이 접수되었습니다.");

    await page.getByRole("tab", { name: "내 일정 4" }).click();
    await expect(page.locator("article").filter({ hasText: "토요일 5시 클리닉" })).toBeVisible();
    await expect(page.locator("article").filter({ hasText: "토요일 6시 클리닉" })).toBeVisible();
    await expect(page.locator("article").filter({ hasText: "토요일 7시 클리닉" })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "내 일정 4" }).click();
    await expect(page.locator("article").filter({ hasText: "토요일 6시 클리닉" })).toContainText("세 시간 연속 참여");
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByRole("tab", { name: "예약하기" }).click();
    await expect(page.getByTestId(`clinic-calendar-day-${openDate}`))
      .toHaveAttribute("data-booked-count", "3");
  });

  test("연속 범위의 빈 구간과 한 타임 전용 정책을 설명하고 기존 선택을 지킨다", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    const onePm = openDateRegion.getByRole("button", { name: /토요일 1시 클리닉/ });
    const fivePm = openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ });
    const eightPm = openDateRegion.getByRole("button", { name: /토요일 8시 클리닉/ });

    await onePm.click();
    await fivePm.click();
    await expect(page.getByRole("status")).toContainText("시간 사이에 빈 구간이 있어");
    await expect(onePm).toHaveAttribute("aria-pressed", "true");
    await expect(fivePm).toHaveAttribute("aria-pressed", "false");

    await onePm.click();
    await fivePm.click();
    await expect(eightPm).toBeDisabled();
    await expect(eightPm).toContainText("한 타임만 가능");
    await expect(fivePm).toBeEnabled();
    await expect(fivePm).toHaveAttribute("aria-pressed", "true");
    await expect(eightPm).toHaveAttribute("aria-pressed", "false");

    await fivePm.click();
    await expect(eightPm).toBeEnabled();
    await eightPm.click();
    await page.getByRole("region", { name: "선택한 클리닉 시간" })
      .getByRole("button", { name: "이 일정 예약하기" }).click();
    await expect.poll(() => state.bookingPayloads).toEqual([{ session_ids: [205] }]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    await expect(page.getByRole("region", { name: koreanDateLabel(openDate) })
      .getByRole("button", { name: /토요일 5시 클리닉/ })).toBeDisabled();
  });

  test("같은 날 한 타임 예약도 기존 예약을 교체할 때는 다른 시간대로 변경한다", async ({ page }) => {
    const state = createState();
    state.bookings[0] = {
      ...state.bookings[0],
      session: 205,
      session_title: "토요일 8시 클리닉",
      session_date: openDate,
      session_start_time: "20:00:00",
      session_location: "3층 자습실",
    };
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByRole("tab", { name: "내 일정 1" }).click();
    await page.getByRole("button", { name: "일정 바꾸기" }).click();
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const replacement = page.getByRole("region", { name: koreanDateLabel(openDate) })
      .getByRole("button", { name: /토요일 5시 클리닉/ });
    await expect(replacement).toBeEnabled();
    await replacement.click();
    await page.getByRole("button", { name: "이 일정으로 변경하기" }).click();

    await expect.poll(() => state.changePayloads).toEqual([
      { new_session_id: 202, student_request_memo: "오답노트 지참" },
    ]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "내 일정 1" }).click();
    await expect(page.locator("article").filter({ hasText: "토요일 5시 클리닉" })).toBeVisible();
  });

  test("변경 중 승인된 예약을 확인하고 변경 모드를 나와 새 일정을 예약한다", async ({ page }) => {
    const state = createState();
    state.changeBookingConflict = true;
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "내 일정 1" }).click();
    await page.getByRole("button", { name: "일정 바꾸기" }).click();
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const replacement = page.getByRole("button", { name: /토요일 5시 클리닉/ });
    await replacement.click();
    await page.getByRole("button", { name: "이 일정으로 변경하기" }).click();
    const banner = page.getByRole("region", { name: "변경 중인 예약" });
    await expect(banner).toContainText("변경할 수 없는 예약입니다");
    await expect(page.getByRole("button", { name: "이 일정으로 변경하기" })).toBeDisabled();
    await banner.getByRole("button", { name: "변경 취소" }).click();
    await replacement.click();
    await page.getByRole("button", { name: "이 일정 예약하기" }).click();
    await expect(page.getByRole("status")).toContainText("예약 신청이 접수되었습니다.");
    await page.getByRole("tab", { name: "내 일정 2" }).click();
    await expect(page.locator("article").filter({ hasText: "대수 오답 클리닉" })).toContainText("예약 확정");
    expect(state.changePayloads).toHaveLength(1);
    expect(state.bookingPayloads).toEqual([{ session_ids: [202] }]);
  });

  test("다른 날짜로 옮길 때는 한 타임 전용 일정도 바로 선택할 수 있다", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ }).click();

    // Selecting a day in the next month also moves the visible calendar.
    // Use its navigation when this rolling fixture crosses a month boundary.
    const crossesMonth = bookedDate.slice(0, 7) !== openDate.slice(0, 7);
    if (crossesMonth) await page.getByRole("button", { name: "이전 달" }).click();
    await page.getByTestId(`clinic-calendar-day-${bookedDate}`).click();
    const bookedDateRegion = page.getByRole("region", { name: koreanDateLabel(bookedDate) });
    const singleSlotOnOtherDate = bookedDateRegion.getByRole("button", {
      name: /대수 오답 클리닉/,
    });
    await expect(singleSlotOnOtherDate).toBeEnabled();
    await singleSlotOnOtherDate.click();
    await expect(singleSlotOnOtherDate).toHaveAttribute("aria-pressed", "true");
    if (crossesMonth) await page.getByRole("button", { name: "다음 달" }).click();
    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    await expect(page.getByRole("region", { name: koreanDateLabel(openDate) })
      .getByRole("button", { name: /토요일 5시 클리닉/ }))
      .toHaveAttribute("aria-pressed", "false");
  });

  test("미해소 대상의 승인 대기 예약을 귀가 불가 상태로 표시하고 reload 후 유지한다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/student\/idcard$/);
    await expect(page.getByTestId("clinic-passcard")).toBeVisible();
    await expect(page.getByRole("heading", { name: "대상자" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "예약완료" })).toHaveCount(0);
    const bookingStatus = page.getByRole("region", { name: "클리닉 예약 상태" });
    await expect(bookingStatus).toContainText("승인 대기");
    await expect(bookingStatus).toContainText(bookedDate);
    await expect(bookingStatus).toContainText("15:00");
    await expect(bookingStatus).toContainText("2층 보강실");
    await expect(page.getByRole("link", { name: "예약 일정 확인하기" })).toHaveAttribute("href", "/student/clinic");
    await expect(page.getByText("LIVE", { exact: false })).toBeVisible();
    const passcard = page.getByTestId("clinic-passcard");
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-390.png", fullPage: true });

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(passcard).toBeVisible();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-1100.png", fullPage: true });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "대상자" })).toBeVisible();
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("승인 대기");
  });

  for (const width of [390, 1366]) {
    test(`이전 보강 예약과 오늘 수업 통과가 겹치면 합격자와 예약 일정을 표시한다 ${width}px`, async ({ page }) => {
      const state = createState();
      state.bookings[0] = { ...state.bookings[0], status: "booked" };
      const control: IdcardMockControl = { verdictPatch: { today_assessments_passed: true } };
      await seed(page);
      await page.setViewportSize({ width, height: 844 });
      await installApi(page, state, "FAIL", control);
      await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "합격자", exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText("오늘 수업 통과", { exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("예약 확정");
      await expect(page.getByRole("link", { name: "예약 일정 확인하기" })).toBeVisible();
      control.verdictPatch = { today_assessments_passed: false };
      await expect(page.getByRole("heading", { name: "예약완료", exact: true })).toBeVisible();
      await page.getByRole("link", { name: "예약 일정 확인하기" }).click();
      await expect(page.getByTestId("clinic-target-item").filter({ hasText: "5주차 오답 과제" })).toBeVisible();
    });
  }

  for (const width of [390, 1366]) {
    test(`학부모가 자녀를 바꾸면 당일 합격과 이전 보강 대상은 선택한 자녀에게만 보인다 ${width}px`, async ({ page }) => {
      const state = createState();
      const children = [{ id: 72, name: "김하늘" }, { id: 73, name: "김바다" }];
      const options = { role: "parent" as const, linkedStudents: children };
      const first = { result: "FAIL" as const, bookings: [{ ...state.bookings[0], status: "booked" }], todayPassed: true };
      const control: IdcardMockControl = {
        studentHeaders: [],
        childCards: { "72": first, "73": { result: "SUCCESS", bookings: [], todayPassed: false } },
      };
      await page.setViewportSize({ width, height: 844 });
      await seed(page, options);
      await installApi(page, state, "FAIL", control, options);
      const selectChild = async (name: string) => {
        await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
        await page.getByRole("tab", { name, exact: true }).first().click();
        await expect(page.getByRole("tab", { name, exact: true, selected: true })).toBeVisible();
        await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
      };
      await selectChild("김하늘");
      await expect(page.getByTestId("clinic-passcard")).toContainText("김하늘");
      await expect(page.getByRole("heading", { name: "합격자", exact: true })).toBeVisible();
      await expect(page.getByText("오늘 수업 통과", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: "예약 일정 확인하기" }).click();
      const olderHomework = page.getByTestId("clinic-target-item").filter({ hasText: "5주차 오답 과제" });
      await expect(olderHomework).toBeVisible();

      await selectChild("김바다");
      await expect(page.getByTestId("clinic-passcard")).toContainText("김바다");
      await expect(page.getByRole("heading", { name: "합격자", exact: true })).toBeVisible();
      await expect(page.getByText("오늘 수업 통과", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toHaveCount(0);
      await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("grid", { name: "클리닉 월간 일정" })).toBeVisible();
      await expect(olderHomework).toHaveCount(0);

      first.todayPassed = false;
      await selectChild("김하늘");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "예약완료", exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("예약 확정");
      expect(control.studentHeaders).toContain("73");
      expect(control.studentHeaders?.at(-1)).toBe("72");
    });
  }

  test("확정 예약은 수강완료까지 예약완료이고 미해결 완료 뒤에는 대상자로 돌아온다", async ({ page }) => {
    const state = createState();
    state.bookings[0] = { ...state.bookings[0], status: "booked" };
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("예약 확정");

    state.bookings = [{
      ...state.bookings[0],
      status: "attended",
      session_date: dateAfter(-1),
      completed_at: null,
    }];
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("클리닉 진행 중");

    state.bookings = [{
      ...state.bookings[0],
      status: "attended",
      session_date: dateAfter(-1),
      completed_at: `${dateAfter(0)}T18:00:00+09:00`,
    }];
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "대상자" })).toBeVisible();
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("예약 필요");

    for (const status of ["cancelled", "rejected", "no_show"]) {
      state.bookings = [{
        ...state.bookings[0],
        status,
        session_date: dateAfter(-1),
        completed_at: status === "attended" ? `${dateAfter(-1)}T18:00:00+09:00` : null,
      }];
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "대상자" })).toBeVisible();
      await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("예약 필요");
    }
  });

  test("예약완료 패스카드의 상태 색상은 라이트와 다크 모드에서 동일하다", async ({ page }) => {
    const state = createState();
    state.bookings[0] = { ...state.bookings[0], status: "booked" };
    await seed(page);
    await page.addInitScript(() => {
      if (!localStorage.getItem("hakwonplus:student-theme-mode")) {
        localStorage.setItem("hakwonplus:student-theme-mode", "light");
      }
    });
    await installApi(page, state);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();

    const readPalette = () => page.getByTestId("clinic-passcard").evaluate((passcard) => {
      const read = (selector: string) => {
        const element = passcard.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`Missing passcard element: ${selector}`);
        const style = getComputedStyle(element);
        return {
          backgroundColor: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          borderColor: style.borderColor,
          color: style.color,
          backdropFilter: style.backdropFilter,
        };
      };
      return {
        passcard: read(".clinic-idcard__aurora"),
        header: read(".clinic-idcard__header"),
        verdict: read(".clinic-idcard__verdict"),
        booking: read(".clinic-idcard__booking"),
        history: read(".clinic-idcard__history"),
      };
    });

    const lightPalette = await readPalette();
    await page.screenshot({ path: "test-results/student-clinic-passcard-reserved-light-390.png", fullPage: true });
    await page.evaluate(() => {
      localStorage.setItem("hakwonplus:student-theme-mode", "dark");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-app="student"][data-student-dark="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();
    const darkPalette = await readPalette();

    expect(darkPalette).toEqual(lightPalette);
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-reserved-dark-390.png", fullPage: true });

    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(page.getByTestId("clinic-passcard")).toBeVisible();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-reserved-dark-1100.png", fullPage: true });
  });

  test("예약 성공 직후 패스카드가 승인 대기로 갱신되고 새로고침에도 유지된다", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    await seed(page);
    await installApi(page, state);
    await page.goto(`${BASE}/student/clinic`, { waitUntil: "domcontentloaded" });

    await page.getByTestId(`clinic-calendar-day-${openDate}`).click();
    const openDateRegion = page.getByRole("region", { name: koreanDateLabel(openDate) });
    await openDateRegion.getByRole("button", { name: /토요일 5시 클리닉/ }).click();
    await page.getByRole("button", { name: "이 일정 예약하기" }).click();
    await expect(page.getByRole("status")).toContainText("예약 신청이 접수되었습니다.");
    await expect(page.getByRole("region", { name: "클리닉 신청 결과" })).toContainText("선생님 승인 후 예약이 확정됩니다.");
    await page.getByRole("button", { name: "신청한 일정 보기" }).click();
    await expect(page.getByRole("tab", { name: /내 일정/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: /승인 대기/ })).toBeVisible();

    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "대상자" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "예약완료" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("승인 대기");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("승인 대기");
  });

  test("패스카드는 오프라인에서 이전 합격을 숨기고 재연결 후 최신 대상을 표시한다 @passcard-freshness", async ({ page }) => {
    const state = createState();
    state.bookings = [];
    const control: IdcardMockControl = { result: "SUCCESS" };
    await seed(page);
    await installApi(page, state, "SUCCESS", control);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "합격자" })).toBeVisible();

    let releaseOldResponse!: () => void;
    control.responseReady = new Promise<void>((resolve) => { releaseOldResponse = resolve; });
    await page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/clinic/idcard/"));
    // Model connectivity events without interrupting unrelated Vite module prefetch.
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    releaseOldResponse();
    const notice = page.getByRole("alert");
    await expect(notice).toContainText("현재 상태를 확인할 수 없습니다.");
    await expect(page.getByTestId("clinic-passcard")).toHaveCount(0);
    await expect(page.getByText("LIVE", { exact: true })).toHaveCount(0);
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-offline-390.png", fullPage: true });

    let releaseResponse!: () => void;
    control.result = "FAIL";
    control.responseReady = new Promise<void>((resolve) => { releaseResponse = resolve; });
    const freshRequest = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/clinic/idcard/"));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await freshRequest;
    // Connectivity alone must not revalidate the previously cached pass.
    await expect(notice).toBeVisible();
    await expect(page.getByRole("heading", { name: "합격자" })).toHaveCount(0);
    releaseResponse();
    await expect(page.getByRole("heading", { name: "대상자", exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "대상자", exact: true })).toBeVisible();
  });

  test("패스카드는 응답이 멈추면 이전 예약완료를 숨기고 재시도로 복구한다 @passcard-freshness", async ({ page }) => {
    const state = createState();
    state.bookings[0].status = "booked";
    const control: IdcardMockControl = {};
    await seed(page);
    await installApi(page, state, "FAIL", control);
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();

    let releaseResponse!: () => void;
    control.responseReady = new Promise<void>((resolve) => { releaseResponse = resolve; });
    // Keep the request unresolved while advancing the wall clock beyond freshness.
    const pending = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/clinic/idcard/"));
    await pending;
    await expect(page.getByRole("heading", { name: "예약완료" })).toBeVisible();
    await page.clock.setSystemTime(new Date(fixtureNow.getTime() + 16_000));
    const notice = page.getByRole("alert");
    await expect(notice).toContainText("현재 상태를 확인할 수 없습니다.");
    await expect(page.getByTestId("clinic-passcard")).toHaveCount(0);
    await page.setViewportSize({ width: 1100, height: 800 });
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/student-clinic-passcard-stale-1100.png", fullPage: true });

    state.bookings = [];
    control.responseReady = undefined;
    await notice.getByRole("button", { name: "다시 확인" }).click();
    releaseResponse();
    await expect(page.getByRole("heading", { name: "대상자", exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "대상자", exact: true })).toBeVisible();
  });

  test("합격 패스카드는 학원에서 지정한 3색과 합격 판정을 보여준다", async ({ page }) => {
    const state = createState();
    await seed(page);
    await installApi(page, state, "SUCCESS");
    await page.goto(`${BASE}/student/idcard`, { waitUntil: "domcontentloaded" });

    const passcard = page.getByTestId("clinic-passcard");
    await expect(page.getByRole("heading", { name: "합격자" })).toBeVisible();
    await expect(page.getByRole("region", { name: "클리닉 예약 상태" })).toContainText("승인 대기");
    await expect(page.getByRole("link", { name: "클리닉 일정 예약하기" })).toHaveCount(0);
    const backgroundImage = await passcard.evaluate((element) => getComputedStyle(element).backgroundImage);
    expect(backgroundImage).toContain("239, 68, 68");
    expect(backgroundImage).toContain("59, 130, 246");
    expect(backgroundImage).toContain("34, 197, 94");
    await page.screenshot({ path: "test-results/student-clinic-passcard-pass-390.png", fullPage: true });
  });

  test("Ymath 패스카드는 합격 대신 오답 완료 여부만 데스크톱과 모바일에 표시한다", async ({ page }) => {
    const state = createState();
    const programOptions: ProgramMockOptions = {
      tenantCode: "ymath",
      assessmentStatusDisplay: "wrong_completion",
    };
    await seed(page, programOptions);
    await installApi(page, state, "SUCCESS", undefined, programOptions);
    await page.goto(`${BASE}/student/dashboard`, { waitUntil: "domcontentloaded" });
    await page.getByText("자주 쓰는 일", { exact: true }).click();
    const appArea = page.locator("details[open]").filter({ has: page.getByText("자주 쓰는 일", { exact: true }) });
    const statusCardLink = appArea.getByRole("link", { name: /^오답 상태 카드/ });
    await expect(statusCardLink).toHaveAttribute("href", "/student/idcard");
    await expect(appArea).not.toContainText("패스카드");
    await statusCardLink.click();
    await expect(page).toHaveURL(/\/student\/idcard$/);

    const passcard = page.getByTestId("clinic-passcard");
    await expect(page.getByRole("heading", { name: "오답 완료" })).toBeVisible();
    await expect(page.getByRole("region", { name: "차시별 상태" }).getByText("오답 완료", { exact: true })).toBeVisible();
    await expect(passcard).not.toContainText(/PASS|보강\s?합격|합격자/);
    await expect.poll(() => page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    )).toBe(true);

    await page.setViewportSize({ width: 1100, height: 820 });
    await expect(passcard).toBeVisible();
    await expect.poll(() => passcard.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
});

test("홈의 안내 일정을 열어도 학생이 확인하기 전에는 예약하지 않는다", async ({ page }) => {
  const state = createState();
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { role: "student" });
  await installApi(page, state, "SUCCESS", undefined, { role: "student" });
  await page.goto(`${BASE}/student/clinic?session=202`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/안내받은 일정 · .*17:00/)).toBeVisible();
  const region = page.getByRole("region", { name: koreanDateLabel(openDate) });
  await expect(region.getByRole("button", { name: /토요일 5시 클리닉/ })).toBeVisible();
  expect(state.bookingPayloads).toHaveLength(0);
  await page.goto(`${BASE}/student/clinic?session=999999`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/안내받은 일정이 더 이상 열려 있지 않습니다/)).toBeVisible();
  expect(state.bookingPayloads).toHaveLength(0);
});
