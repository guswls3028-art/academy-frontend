import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const TEST_NOW = new Date("2026-08-29T12:00:00+09:00");

test.use({ serviceWorkers: "block" });

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

function currentWeekDate(dayIndex: number): string {
  const date = new Date(TEST_NOW);
  date.setHours(12, 0, 0, 0);
  const mondayOffset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - mondayOffset + dayIndex);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function currentDate(): string {
  const date = new Date(TEST_NOW);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateInMonth(monthOffset: number, day: number): string {
  const date = new Date(TEST_NOW);
  date.setHours(12, 0, 0, 0);
  date.setMonth(date.getMonth() + monthOffset, day);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const saturday = currentWeekDate(5);
const today = currentDate();
const saturdayLabel = `${Number(saturday.slice(5, 7))}월 ${Number(saturday.slice(8, 10))}일`;
const sessions = [
  {
    id: 703,
    title: "토요일 7시 클리닉",
    date: saturday,
    start_time: "19:00:00",
    duration_minutes: 90,
    location: "3층 자습실",
    max_participants: 8,
    participant_count: 0,
    booked_count: 0,
    allow_multi_slot_booking: false,
  },
  {
    id: 701,
    title: "토요일 1시 클리닉",
    date: saturday,
    start_time: "13:00:00",
    duration_minutes: 90,
    location: "1층 세미나실",
    max_participants: 10,
    participant_count: 0,
    booked_count: 0,
    allow_multi_slot_booking: false,
  },
  {
    id: 702,
    title: "토요일 5시 클리닉",
    date: saturday,
    start_time: "17:00:00",
    duration_minutes: 90,
    location: "2층 보강실",
    max_participants: 12,
    participant_count: 0,
    booked_count: 0,
    target_lecture_ids: [31, 32],
    allow_multi_slot_booking: true,
  },
];

async function seed(page: Page) {
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "관리자 클리닉 route-mock 검증은 로컬 dev 서버 전용",
  );
  await page.clock.setFixedTime(TEST_NOW);
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
}

type PasscardSettingsState = {
  payloads: Array<Record<string, unknown>>;
};

type ScheduleState = {
  createPayloads: Array<Record<string, unknown>>;
  updatePayloads: Array<{ id: number; payload: Record<string, unknown> }>;
  sessions?: Array<(typeof sessions)[number]>;
  sessionReadQueries?: string[];
  filterSessionRowsByQuery?: boolean;
  createFailureCountByTitle?: Record<string, number>;
  createResponseLostByTitle?: Record<string, number>;
  failSessionRead?: boolean;
  sessionReadGate?: Promise<void>;
  settingsReadGate?: Promise<void>;
  multiSlotBookingDefault?: boolean;
  createGate?: Promise<void>;
  updateGate?: Promise<void>;
};

type OperationsState = {
  participants: Array<Record<string, unknown>>;
  participantPages?: Array<Array<Record<string, unknown>>>;
  participantRequestQueries?: string[];
  participantNextByPage?: Record<number, string | null>;
  omitParticipantNext?: boolean;
  onsiteParticipantsGate?: Promise<void>;
  returnUnsafeOnsiteRows?: boolean;
  targets: Array<Record<string, unknown>>;
  failTargets?: boolean;
  targetGate?: Promise<void>;
  targetRequests?: number;
  participantRequests?: number;
  resolutionPayloads?: Array<Record<string, unknown>>;
  persistHomeworkTargetReadbacks?: number;
  participantsGate?: Promise<void>;
  statusPayloads?: Array<Record<string, unknown>>;
  staffMemoPayloads?: Array<Record<string, unknown>>;
  checkoutPayloads?: Array<Record<string, unknown>>;
  reminderPayloads?: Array<Record<string, unknown>>;
  bookingPayloads?: Array<Record<string, unknown>>;
  planPayloads?: Array<{ id: number; planned_clinic_link_ids: number[]; homework_assignment_id?: number }>;
  rejectNextPlan?: boolean;
  waiverPayloads?: Array<Record<string, unknown>>;
  completionPayloads?: number[];
  statusNotifications?: Record<number, Record<string, unknown> | null>;
  statusFailures?: number[];
  checkoutNotification?: Record<string, unknown> | null;
  completeNotification?: Record<string, unknown> | null;
  reminderResponses?: Array<{ body: Record<string, unknown>; status?: number }>;
  notificationLogs?: Array<Record<string, unknown>>;
  notificationLogRequests?: string[];
  notificationRetryPayloads?: Array<Record<string, unknown>>;
  participantBulkPayloads?: Array<Record<string, unknown>>;
  participantBulkFailure?: { detail: string; status: number } | null;
  availabilityBySession?: Record<number, {
    booking_mode: "fixed_slot" | "time_range";
    interval_minutes: 30 | 60;
    max_stay_minutes: number;
    window: { start_time: string; end_time: string; start_date?: string; end_date?: string };
    slots: Array<{ start_time: string; end_time: string; start_date?: string; end_date?: string; remaining_capacity: number }>;
  }>;
};

async function installApi(
  page: Page,
  passcardState?: PasscardSettingsState,
  operationsState?: OperationsState,
  scheduleState?: ScheduleState,
) {
  const sessionRows = (scheduleState?.sessions ?? sessions).map((session) => ({ ...session }));
  if (scheduleState) scheduleState.sessions = sessionRows;
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        display_name: "학원플러스",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 12,
        username: "admin",
        name: "관리자",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
    }
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/clinic/sessions/notification-teachers/") return json([{ id: 71, name: "예약 담당" }]);
    if (path === "/clinic/settings/" && method === "GET") {
      await scheduleState?.settingsReadGate;
      return json({
        colors: ["#ef4444", "#3b82f6", "#22c55e"],
        saved_colors: ["#ef4444", "#3b82f6", "#22c55e"],
        use_daily_random: false,
        auto_approve_booking: true,
        multi_slot_booking_default: scheduleState?.multiSlotBookingDefault ?? false,
        booking_mode: "fixed_slot",
        booking_interval_minutes: 60,
        booking_max_stay_minutes: 240,
      });
    }
    if (path === "/clinic/settings/" && method === "PATCH") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      passcardState?.payloads.push(payload);
      return json({
        ...payload,
        saved_colors: payload.colors,
        auto_approve_booking: true,
      });
    }
    if (path === "/clinic/sessions/" && method === "GET") {
      await scheduleState?.sessionReadGate;
      if (scheduleState?.failSessionRead) return json({ detail: "temporary failure" }, 503);
      scheduleState?.sessionReadQueries?.push(`${path}${url.search}`);
      if (scheduleState?.filterSessionRowsByQuery) {
        const dateFrom = url.searchParams.get("date_from");
        const dateTo = url.searchParams.get("date_to");
        return json(sessionRows.filter((session) =>
          (!dateFrom || session.date >= dateFrom) && (!dateTo || session.date <= dateTo)
        ));
      }
      return json(sessionRows);
    }
    if (path === "/clinic/sessions/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      scheduleState?.createPayloads.push(payload);
      await scheduleState?.createGate;
      const failures = scheduleState?.createFailureCountByTitle;
      const title = String(payload.title ?? "");
      if (failures?.[title]) {
        failures[title] -= 1;
        return json({ detail: "같은 시간의 일정과 충돌합니다." }, 409);
      }
      const created = {
        id: Math.max(798, ...sessionRows.map((session) => session.id)) + 1,
        title: String(payload.title ?? "클리닉"),
        date: String(payload.date),
        start_time: String(payload.start_time),
        duration_minutes: Number(payload.duration_minutes),
        location: String(payload.location),
        max_participants: Number(payload.max_participants),
        participant_count: 0,
        booked_count: 0,
        ...payload,
      } as (typeof sessionRows)[number];
      const existingSession = sessionRows.find((session) => session.id === created.id);
      if (existingSession) Object.assign(existingSession, created);
      else sessionRows.push(created);
      if (scheduleState?.createResponseLostByTitle?.[title]) {
        scheduleState.createResponseLostByTitle[title] -= 1;
        return json({ detail: "저장 응답을 확인하지 못했습니다." }, 503);
      }
      return json(created, 201);
    }
    const updateSessionMatch = path.match(/^\/clinic\/sessions\/(\d+)\/$/);
    if (updateSessionMatch && method === "PATCH") {
      const sessionId = Number(updateSessionMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      scheduleState?.updatePayloads.push({ id: sessionId, payload });
      await scheduleState?.updateGate;
      const session = sessionRows.find((candidate) => candidate.id === sessionId);
      if (session) Object.assign(session, payload);
      return json({ id: sessionId, ...payload });
    }
    if (path === "/clinic/sessions/tree/" && method === "GET") {
      scheduleState?.sessionReadQueries?.push(`${path}${url.search}`);
      const dateFrom = url.searchParams.get("date_from");
      const dateTo = url.searchParams.get("date_to");
      const year = Number(url.searchParams.get("year"));
      const month = Number(url.searchParams.get("month"));
      const rows = scheduleState?.filterSessionRowsByQuery
        ? sessionRows.filter((session) => dateFrom || dateTo
          ? (!dateFrom || session.date >= dateFrom) && (!dateTo || session.date <= dateTo)
          : Number(session.date.slice(0, 4)) === year && Number(session.date.slice(5, 7)) === month)
        : sessionRows;
      return json(rows.map(({ ...row }) => {
        delete (row as Record<string, unknown>).end_date;
        delete (row as Record<string, unknown>).end_time;
        return row;
      }));
    }
    const availabilityMatch = path.match(/^\/clinic\/sessions\/(\d+)\/availability\/$/);
    if (availabilityMatch && method === "GET") {
      const sessionId = Number(availabilityMatch[1]);
      const availability = operationsState?.availabilityBySession?.[sessionId];
      return availability ? json(availability) : json({ detail: "not found" }, 404);
    }
    if (path === "/clinic/participants/bulk-create/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.participantBulkPayloads?.push(payload);
      if (operationsState?.participantBulkFailure) {
        return json(
          { detail: operationsState.participantBulkFailure.detail },
          operationsState.participantBulkFailure.status,
        );
      }
      const sessionId = Number((payload.session_ids as number[] | undefined)?.[0]);
      const targetIds = (
        (payload.enrollment_ids as number[] | undefined)
        ?? (payload.student_ids as number[] | undefined)
        ?? []
      );
      const targetSession = sessionRows.find((session) => session.id === sessionId);
      const created = targetIds.map((targetId, index) => {
        const target = operationsState?.targets.find((row) => (
          row.enrollment_id === targetId || row.student_id === targetId
        ));
        const row = {
          id: 9900 + index,
          session: sessionId,
          student: target?.student_id ?? targetId,
          student_name: target?.student_name ?? `학생 ${targetId}`,
          enrollment_id: target?.enrollment_id ?? null,
          session_date: targetSession?.date ?? saturday,
          session_start_time: targetSession?.start_time ?? "17:00:00",
          session_location: targetSession?.location ?? "2층 보강실",
          session_title: targetSession?.title ?? "토요일 5시 클리닉",
          status: "booked",
          source: "manual",
          clinic_reason: target?.clinic_reason ?? null,
          booking_start_time: payload.booking_start_time ?? null,
          booking_end_time: payload.booking_end_time ?? null,
          booking_start_date: operationsState?.availabilityBySession?.[sessionId]?.slots.find((slot) => slot.start_time === payload.booking_start_time)?.start_date,
          booking_end_date: operationsState?.availabilityBySession?.[sessionId]?.slots.find((slot) => slot.end_time === payload.booking_end_time)?.end_date,
        };
        operationsState?.participants.push(row);
        return row;
      });
      if (targetSession) {
        targetSession.participant_count += created.length;
        targetSession.booked_count += created.length;
      }
      return json({ count: created.length, participants: created }, 201);
    }
    if (path === "/clinic/participants/" && method === "GET") {
      if (operationsState) {
        operationsState.participantRequests = (operationsState.participantRequests ?? 0) + 1;
      }
      await operationsState?.participantsGate;
      const url = new URL(request.url());
      if (url.searchParams.has("onsite_date")) {
        await operationsState?.onsiteParticipantsGate;
      }
      operationsState?.participantRequestQueries?.push(url.search);
      const pageNumber = Math.max(1, Number(url.searchParams.get("page") || "1"));
      const rawPageRows = operationsState?.participantPages?.[pageNumber - 1];
      if (rawPageRows) {
        const pageRows = url.searchParams.has("onsite_date") && !operationsState?.returnUnsafeOnsiteRows
          ? rawPageRows.filter((row) =>
              row.session_date === url.searchParams.get("onsite_date") &&
              row.status === "attended" &&
              typeof row.checked_in_at === "string" &&
              row.checked_in_at.length > 0 &&
              row.checked_out_at == null
            )
          : rawPageRows;
        const nextPage = operationsState?.participantPages?.[pageNumber];
        const hasNextOverride = Object.prototype.hasOwnProperty.call(
          operationsState?.participantNextByPage ?? {},
          pageNumber,
        );
        const next = hasNextOverride
          ? operationsState?.participantNextByPage?.[pageNumber] ?? null
          : nextPage
            ? `${url.origin}/api/v1/clinic/participants/?onsite_date=${url.searchParams.get("onsite_date")}&page=${pageNumber + 1}`
            : null;
        const response = {
          count: operationsState?.participantPages?.flat().filter((row) =>
            !url.searchParams.has("onsite_date") || operationsState?.returnUnsafeOnsiteRows || (
              row.session_date === url.searchParams.get("onsite_date") &&
              row.status === "attended" &&
              typeof row.checked_in_at === "string" &&
              row.checked_in_at.length > 0 &&
              row.checked_out_at == null
            )
          ).length ?? pageRows.length,
          next,
          previous: pageNumber > 1 ? "previous" : null,
          results: pageRows,
        };
        if (operationsState?.omitParticipantNext) {
          return json({ count: response.count, previous: response.previous, results: response.results });
        }
        return json(response);
      }
      const visibleParticipants = url.searchParams.has("onsite_date") && !operationsState?.returnUnsafeOnsiteRows
        ? (operationsState?.participants ?? []).filter((row) =>
            row.session_date === url.searchParams.get("onsite_date") &&
            row.status === "attended" &&
            typeof row.checked_in_at === "string" &&
            row.checked_in_at.length > 0 &&
            row.checked_out_at == null
          )
        : operationsState?.participants ?? [];
      const response = {
        count: visibleParticipants.length,
        next: null,
        previous: null,
        results: visibleParticipants.map((row) => ({
          session_duration_minutes: sessionRows.find((session) => session.id === row.session)?.duration_minutes,
          ...row,
        })),
      };
      if (operationsState?.omitParticipantNext) {
        return json({ count: response.count, previous: response.previous, results: response.results });
      }
      return json(response);
    }
    if (path === "/results/admin/clinic-targets/") {
      if (operationsState) {
        operationsState.targetRequests = (operationsState.targetRequests ?? 0) + 1;
        await operationsState.targetGate;
        if (operationsState.failTargets) return json({ detail: "temporary" }, 503);
      }
      return json((operationsState?.targets ?? []).filter((target) => !target.resolved_at));
    }
    if (path === "/results/admin/clinic-targets/waive-missing/" && method === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.waiverPayloads?.push(payload);
      if (operationsState) {
        operationsState.targets = operationsState.targets.map((target) => (
          target.session_id === payload.session_id &&
          target.enrollment_id === payload.enrollment_id &&
          target.exam_id === payload.exam_id
            ? { ...target, resolved_at: "2026-08-24T10:00:00+09:00", resolution_type: "WAIVED" }
            : target
        ));
      }
      return json({ clinic_link_id: 9904, resolution_type: "WAIVED" }, 201);
    }
    if (path === "/results/admin/sessions/703/score-correction/" && method === "PATCH") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.resolutionPayloads?.push(payload);
      if (operationsState) {
        if ((operationsState.persistHomeworkTargetReadbacks ?? 0) > 0) {
          operationsState.persistHomeworkTargetReadbacks = (operationsState.persistHomeworkTargetReadbacks ?? 0) - 1;
        } else {
          operationsState.targets = operationsState.targets.map((target) => (
            target.clinic_link_id === 9003
              ? {
                  ...target,
                  resolved_at: "2026-08-23T16:45:00+09:00",
                  resolution_type: "MANUAL_OVERRIDE",
                }
              : target
          ));
        }
      }
      return json({
        correction_status: "COMPLETED",
        correction_completed_at: "2026-08-23T16:45:00+09:00",
        correction_note: "현장 제출 확인",
        correction_updated_at: "2026-08-23T16:45:00+09:00",
        teacher_resolved: true,
      });
    }
    const statusMatch = path.match(/^\/clinic\/participants\/(\d+)\/set_status\/$/);
    if (statusMatch && method === "PATCH") {
      const id = Number(statusMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.statusPayloads?.push({ id, ...payload });
      if (operationsState?.statusFailures?.includes(id)) {
        return json({ detail: "temporary status failure" }, 503);
      }
      const participant = operationsState?.participants.find((row) => row.id === id);
      if (!participant) return json({ detail: "not found" }, 404);
      participant.status = payload.status;
      participant.is_late = Boolean(payload.is_late);
      participant.checked_in_at = payload.status === "attended"
        ? `${saturday}T13:30:00+09:00`
        : null;
      participant.checked_out_at = null;
      const notification = operationsState?.statusNotifications?.[id] ?? {
        requested: 1,
        failed: 0,
        send_to: payload.send_to ?? "parent",
      };
      return json({ ...participant, notification });
    }
    const staffMemoMatch = path.match(/^\/clinic\/participants\/(\d+)\/staff-memo\/$/);
    if (staffMemoMatch && method === "PATCH") {
      const id = Number(staffMemoMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.staffMemoPayloads?.push({ id, ...payload });
      const participant = operationsState?.participants.find((row) => row.id === id);
      if (!participant) return json({ detail: "not found" }, 404);
      participant.staff_memo = payload.staff_memo;
      return json({ ...participant });
    }
    const checkoutMatch = path.match(/^\/clinic\/participants\/(\d+)\/checkout\/$/);
    if (checkoutMatch && method === "POST") {
      const id = Number(checkoutMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.checkoutPayloads?.push({ id, ...payload });
      const participant = operationsState?.participants.find((row) => row.id === id);
      if (!participant) return json({ detail: "not found" }, 404);
      const hasArrival = participant.status === "attended" && Boolean(participant.checked_in_at);
      const confirmedWithoutArrival = participant.status === "booked"
        && payload.confirm_without_arrival === true
        && payload.expected_session_id === participant.session
        && payload.expected_student_id === participant.student;
      if (!hasArrival && !confirmedWithoutArrival) {
        return json({ detail: "등원 기록 없이 하원하려면 현재 학생과 일정을 다시 확인해야 합니다." }, 409);
      }
      participant.checked_out_at = `${saturday}T15:00:00+09:00`;
      participant.checkout_mode = hasArrival ? "arrival_recorded" : "arrival_not_recorded";
      return json({
        ...participant,
        notification: operationsState?.checkoutNotification ?? {
          requested: 1,
          failed: 0,
          send_to: payload.send_to ?? "parent",
        },
      });
    }
    const remindMatch = path.match(/^\/clinic\/participants\/(\d+)\/remind\/$/);
    if (remindMatch && method === "POST") {
      const id = Number(remindMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.reminderPayloads?.push({ id, ...payload });
      const configured = operationsState?.reminderResponses?.shift();
      if (configured) return json(configured.body, configured.status ?? 200);
      return json({ ok: true, status: "ok", sent: 2, scheduled: 4, skipped: 0 });
    }
    const completeMatch = path.match(/^\/clinic\/participants\/(\d+)\/complete\/$/);
    if (completeMatch && method === "POST") {
      const id = Number(completeMatch[1]);
      operationsState?.completionPayloads?.push(id);
      const participant = operationsState?.participants.find((row) => row.id === id);
      if (!participant) return json({ detail: "not found" }, 404);
      participant.completed_at = `${saturday}T15:10:00+09:00`;
      return json({
        ...participant,
        notification: operationsState?.completeNotification ?? {
          requested: 1,
          failed: 0,
          send_to: "parent",
        },
      });
    }
    const bookingMatch = path.match(/^\/clinic\/participants\/(\d+)\/change-booking\/$/);
    if (bookingMatch && method === "POST") {
      const id = Number(bookingMatch[1]);
      const payload = request.postDataJSON() as Record<string, unknown>;
      operationsState?.bookingPayloads?.push({ id, ...payload });
      const participant = operationsState?.participants.find((row) => row.id === id);
      const targetSession = sessionRows.find((row) => row.id === payload.new_session_id);
      if (!participant || !targetSession) return json({ detail: "not found" }, 404);
      participant.status = "cancelled";
      const replacement = {
        ...participant,
        id: 9901,
        session: targetSession.id,
        session_date: targetSession.date,
        session_title: targetSession.title,
        session_start_time: targetSession.start_time,
        session_location: targetSession.location,
        status: "booked",
      };
      return json({
        ...replacement,
        notification: { requested: 1, failed: 0, send_to: payload.send_to ?? "parent" },
      });
    }
    const planMatch = path.match(/^\/clinic\/participants\/(\d+)\/planned-clinic-links\/$/);
    if (planMatch && method === "PUT") {
      const id = Number(planMatch[1]);
      const payload = request.postDataJSON() as { planned_clinic_link_ids: number[]; homework_assignment_id?: number };
      operationsState?.planPayloads?.push({ id, ...payload });
      if (operationsState?.rejectNextPlan) {
        operationsState.rejectNextPlan = false;
        return json({ detail: "해결되었거나 범위를 벗어난 항목입니다." }, 400);
      }
      const participant = operationsState?.participants.find((row) => row.id === id);
      if (!participant) return json({ detail: "not found" }, 404);
      const plannedIds = [...payload.planned_clinic_link_ids];
      if (payload.homework_assignment_id != null) {
        const target = operationsState?.targets.find((row) => row.homework_assignment_id === payload.homework_assignment_id);
        if (!target) return json({ detail: "unknown assignment" }, 400);
        target.clinic_link_id = 9003;
        plannedIds.push(9003);
      }
      participant.planned_clinic_link_ids = plannedIds.sort((a, b) => a - b);
      return json({ ...participant });
    }
    const notificationRetryMatch = path.match(/^\/clinic\/participants\/(\d+)\/retry-notification\/$/);
    if (notificationRetryMatch && method === "POST") {
      const participantId = Number(notificationRetryMatch[1]);
      const payload = request.postDataJSON() as { log_id: number };
      operationsState?.notificationRetryPayloads?.push({ participant_id: participantId, ...payload });
      const log = operationsState?.notificationLogs?.find((item) => item.id === payload.log_id);
      if (log) {
        log.status = "processing";
        log.success = false;
        log.failure_reason = null;
      }
      return json({ ok: true, status: "queued", log_id: payload.log_id, origin_id: `clinic_participant:${participantId}:retry:${payload.log_id}` });
    }
    if (path === "/messaging/log/" && method === "GET") {
      operationsState?.notificationLogRequests?.push(url.search);
      return json({
        count: operationsState?.notificationLogs?.length ?? 0,
        results: operationsState?.notificationLogs ?? [],
      });
    }
    if (path === "/messaging/auto-send/") {
      return json([]);
    }
    if (path === "/lectures/lectures/") {
      return url.searchParams.get("is_active") === "false"
        ? json([{ id: 32, title: "고2 화학 심화", is_active: false }])
        : json([{ id: 31, title: "고2 물리 심화", is_active: true }]);
    }
    if (path === "/lectures/sections/") {
      return json([]);
    }
    if (path.startsWith("/community/") || path.startsWith("/student/notifications/")) {
      return json({ count: 0, results: [] });
    }
    return json({ count: 0, results: [] });
  });
}

test("같은 날짜에 여러 클리닉 시간대를 시간순으로 보고 계속 추가한다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const openCalendar = page.getByRole("button", { name: "달력으로 이동" });
  await expect(openCalendar).toBeVisible({ timeout: 45_000 });
  await openCalendar.click();
  const calendarDialog = page.getByRole("dialog", { name: "날짜 이동", exact: true });
  await expect(calendarDialog).toBeVisible();
  await expect(calendarDialog).not.toHaveClass(/ant-zoom-(?:appear|enter)/);
  const saturdayCell = calendarDialog.getByRole("gridcell", { name: new RegExp(`${saturdayLabel} 토요일, 클리닉 3개`) });
  await expect(saturdayCell).toContainText("3개", { timeout: 20_000 });
  await saturdayCell.click();
  await expect(calendarDialog).toBeHidden();
  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${saturdayLabel}`) });
  await expect(selectedDay.getByRole("article")).toHaveCount(3);
  await expect(selectedDay.getByRole("article")).toContainText([
    "13:00–14:30",
    "17:00–18:30",
    "19:00–20:30",
  ]);
  const middleSession = selectedDay.getByRole("article").filter({ hasText: "토요일 5시 클리닉" });
  const settingsButton = middleSession.getByRole("button", { name: "토요일 5시 클리닉 일정 수정" });
  const capacity = middleSession.getByText("0/12", { exact: true });
  const studentManage = middleSession.getByRole("button", { name: "학생 관리", exact: true });
  await expect(middleSession.getByRole("button", { name: "미예약 안내", exact: true })).toBeVisible();
  await expect(middleSession.getByRole("button")).toHaveCount(4);
  const [settingsBox, capacityBox, studentManageBox] = await Promise.all([
    settingsButton.boundingBox(),
    capacity.boundingBox(),
    studentManage.boundingBox(),
  ]);
  expect(Math.abs((settingsBox?.y ?? 0) - (capacityBox?.y ?? 0))).toBeLessThanOrEqual(8);
  expect(settingsBox?.y ?? 0).toBeLessThan(studentManageBox?.y ?? 0);

  const addTimeButton = selectedDay.getByRole("button", { name: "시간대 추가", exact: true });
  await expect(addTimeButton).toBeVisible();
  await expect(addTimeButton).toContainText("시간대 추가");
  await page.screenshot({ path: "test-results/admin-clinic-multisession-1366.png", fullPage: false });

  await addTimeButton.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "클리닉 만들기" });
  await expect(dialog.getByRole("heading", { name: "클리닉 만들기" })).toBeVisible();
  await expect(dialog).toContainText("현재 3개 시간대가 있습니다.");
  await dialog.getByRole("button", { name: /시간지정 클리닉/ }).click();
  await expect(dialog.getByRole("checkbox", { name: /같은 날 여러 시간대 예약/ })).not.toBeChecked();
});

test("자유지정 선택과 대상자 모달 상태는 늦게 도착한 다중예약 기본값에도 보존된다", async ({ page }) => {
  let releaseSettings!: () => void;
  const settingsReadGate = new Promise<void>((resolve) => { releaseSettings = resolve; });
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    settingsReadGate,
    multiSlotBookingDefault: true,
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.goto(`${BASE}/workspace/clinic/schedule?create=1&date=${saturday}`, {
    waitUntil: "domcontentloaded",
  });

  const dialog = page.getByRole("dialog", { name: "클리닉 만들기" });
  await expect(dialog).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: /자유지정 클리닉/ }).click();

  const targetButton = dialog.getByRole("button", { name: "대상자 추가" });
  await expect(targetButton).toHaveAttribute("aria-expanded", "false");
  await targetButton.click();
  const targetDialog = page.getByRole("dialog", { name: "대상자 선택" });
  await expect(targetButton).toHaveAttribute("aria-expanded", "true");
  await targetDialog.getByRole("button", { name: "취소" }).click();
  await expect(targetDialog).toBeHidden();
  await expect(targetButton).toHaveAttribute("aria-expanded", "false");

  const settingsResponse = page.waitForResponse((response) => (
    new URL(response.url()).pathname.endsWith("/api/v1/clinic/settings/")
    && response.request().method() === "GET"
  ));
  releaseSettings();
  await settingsResponse;

  await dialog.getByPlaceholder("장소 / 룸").fill("지연 설정 자습실");
  const timePopover = page.getByRole("dialog", { name: "시간 선택" });
  await dialog.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("15:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("22:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();

  await dialog.getByRole("button", { name: /^클리닉 만들기/ }).click();
  await page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" })
    .getByRole("button", { name: "확인하고 만들기" })
    .click();

  await expect.poll(() => state.createPayloads[0]).toMatchObject({
    booking_mode: "time_range",
    allow_multi_slot_booking: false,
  });
});

test("시간 범위 생성은 익일 종료를 허용하고 같은 시각만 차단한다", async ({ page }) => {
  const state: ScheduleState = { createPayloads: [], updatePayloads: [] };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?create=1&date=${saturday}`, { timeout: 45_000 });

  const dialog = page.getByRole("dialog", { name: "클리닉 만들기" });
  await dialog.getByRole("button", { name: /자유지정 클리닉/ }).click();
  await dialog.getByPlaceholder("장소 / 룸").fill("심야 자습실");
  const timePopover = page.getByRole("dialog", { name: "시간 선택" });
  await dialog.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("23:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("01:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();

  const createButton = dialog.getByRole("button", { name: /클리닉 만들기/ });
  await expect(createButton).toBeEnabled();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("23:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await expect(dialog.getByText("시작과 종료는 달라야 합니다. 24시간 미만의 운영 시간을 선택해 주세요.")).toBeVisible();
  await expect(createButton).toBeDisabled();
  expect(state.createPayloads).toHaveLength(0);

  await dialog.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("18:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("00:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await expect(createButton).toBeEnabled();
  await dialog.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("23:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("01:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("combobox", { name: "예약 간격" }).click();
  await page.locator(".ant-select-dropdown:visible").getByText("30분", { exact: true }).click();
  await dialog.getByRole("spinbutton", { name: "최대 체류 시간" }).fill("120");
  await createButton.click();
  await expect(page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" })).toContainText("23:00–익일 01:00");
  await page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" })
    .getByRole("button", { name: "확인하고 만들기" })
    .click();
  await expect.poll(() => state.createPayloads).toHaveLength(1);
  expect(state.createPayloads[0]).toMatchObject({
    start_time: "23:00:00",
    duration_minutes: 120,
    booking_interval_minutes: 30,
    booking_max_stay_minutes: 120,
    booking_mode: "time_range",
  });
});

test("자유지정 클리닉 생성과 동시에 배정할 학생의 실제 이용 시간을 저장하고 다시 읽는다", async ({ page }) => {
  const operationsState: OperationsState = {
    participants: [],
    targets: [{
      enrollment_id: 1501,
      student_id: 601,
      student_name: "자유배정 학생",
      session_title: "수학 미통과",
      clinic_reason: "exam",
      reason: "score",
      clinic_link_id: 9501,
      session_id: 3501,
      source_type: "exam",
      source_id: 4501,
      created_at: "2026-08-29T10:00:00+09:00",
    }],
    participantBulkPayloads: [],
  };
  const scheduleState: ScheduleState = { createPayloads: [], updatePayloads: [] };

  await seed(page);
  await installApi(page, undefined, operationsState, scheduleState);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/schedule?create=1&date=${saturday}`,
    { timeout: 45_000 },
  );

  const dialog = page.getByRole("dialog", { name: "클리닉 만들기" });
  await dialog.getByRole("button", { name: /자유지정 클리닉/ }).click();
  await dialog.getByPlaceholder("예: 수학 보충").fill("자유 배정 클리닉");
  await dialog.getByPlaceholder("장소 / 룸").fill("자유 학습실");
  const timePopover = page.getByRole("dialog", { name: "시간 선택" });
  await dialog.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("15:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();
  await dialog.getByRole("button", { name: "종료 시간 선택", exact: true }).click();
  await timePopover.getByLabel("분 단위 직접 입력").fill("22:00");
  await timePopover.getByRole("button", { name: "적용", exact: true }).click();

  await dialog.getByRole("button", { name: "대상자 추가" }).click();
  const targetDialog = page.getByRole("dialog", { name: "대상자 선택" });
  await targetDialog.getByRole("checkbox", { name: "자유배정 학생 선택" }).check();
  await targetDialog.getByRole("button", { name: "선택 확정 (1명)" }).click();

  const actualTime = dialog.getByRole("region", { name: "실제 예약 시간" });
  await expect(actualTime).toBeVisible();
  const createButton = dialog.getByRole("button", { name: "1명 배정하고 클리닉 만들기" });
  await expect(createButton).toBeDisabled();
  await actualTime.getByRole("button", { name: "16:00 시작, 잔여 10자리" }).click();
  await actualTime.getByRole("button", { name: "19:00 종료, 총 3시간" }).click();
  await expect(actualTime).toContainText("1명에게 같은 16:00–19:00 구간을 적용합니다.");
  await expect(createButton).toBeEnabled();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await actualTime.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await actualTime.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-clinic-create-range-assignment-390.png", fullPage: false });
  await createButton.click();

  const confirmation = page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" });
  await expect(confirmation).toContainText("자유배정 학생 · 1명 · 16:00–19:00");
  await confirmation.getByRole("button", { name: "확인하고 만들기" }).click();

  await expect.poll(() => scheduleState.createPayloads[0]).toMatchObject({
    title: "자유 배정 클리닉",
    start_time: "15:00:00",
    duration_minutes: 420,
    booking_mode: "time_range",
  });
  await expect.poll(() => operationsState.participantBulkPayloads?.[0]).toEqual({
    session_ids: [799],
    enrollment_ids: [1501],
    booking_start_time: "16:00",
    booking_end_time: "19:00",
  });

  await page.goto(`${BASE}/workspace/clinic/operations?scope=day&date=${saturday}&session=799`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByText("자유배정 학생", { exact: true })).toBeVisible();
  await expect(page.getByText("예약 16:00–19:00", { exact: true })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("예약 16:00–19:00", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("예약 16:00–19:00", { exact: true })).toBeVisible();
});

test("주간 보드는 0·1·3·8명과 정원 초과를 자르지 않고 한 학생 관리 동선으로 표시한다", async ({ page }) => {
  const counts = [0, 1, 3, 8, 9];
  const sessionRows = counts.map((count, index) => ({
    ...sessions[0],
    id: 730 + index,
    title: `회귀 ${count}명 클리닉`,
    date: currentWeekDate(index),
    start_time: `${String(13 + index).padStart(2, "0")}:00:00`,
    max_participants: index === 4 ? 8 : Math.max(8, count),
    participant_count: count,
    booked_count: count,
  }));
  const participantRows = sessionRows.flatMap((session, sessionIndex) =>
    Array.from({ length: counts[sessionIndex] }, (_, studentIndex) => ({
      id: session.id * 100 + studentIndex,
      session: session.id,
      student: session.id * 10 + studentIndex,
      student_name: `회귀${sessionIndex}-${studentIndex + 1}`,
      session_date: session.date,
      session_title: session.title,
      session_start_time: session.start_time,
      session_location: session.location,
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
    })),
  );

  await seed(page);
  await installApi(page, undefined, { participants: participantRows, targets: [] }, {
    createPayloads: [],
    updatePayloads: [],
    sessions: sessionRows,
  });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const board = page.getByRole("grid", { name: /클리닉 예약 일정/ });
  for (const [index, count] of counts.entries()) {
    const card = board.getByRole("article").filter({ hasText: `회귀 ${count}명 클리닉` });
    await expect(card).toContainText(`${count}/${index === 4 ? 8 : Math.max(8, count)}`);
    await expect(card.getByRole("button", { name: "학생 관리", exact: true })).toHaveCount(1);
    await expect(card.getByText(/^\+\d+$/)).toHaveCount(0);
    if (count === 0) await expect(card).toContainText("예약 학생이 없습니다.");
    for (let studentIndex = 0; studentIndex < count; studentIndex += 1) {
      await expect(card.getByText(`회귀${index}-${studentIndex + 1}`, { exact: true })).toBeVisible();
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(board.getByRole("article")).toHaveCount(5);
});

test("시간 범위 수업은 누적 예약이 동시 정원보다 많아도 열린 구간을 마감하지 않는다", async ({ page }) => {
  const range = {
    ...sessions[0], id: 799, title: "시간 범위 정원 검증", booking_mode: "time_range",
    booking_interval_minutes: 30, booking_max_stay_minutes: 120,
    participant_count: 3, booked_count: 3, max_participants: 2, is_full: false,
  };
  const participants = Array.from({ length: 3 }, (_, index) => ({
    id: 7900 + index, session: range.id, student: 790 + index,
    student_name: `시간 범위 학생 ${index + 1}`, session_date: range.date,
    session_title: range.title, session_start_time: range.start_time,
    session_location: range.location, status: "booked",
  }));
  await seed(page);
  await installApi(page, undefined, { participants, targets: [] }, {
    createPayloads: [], updatePayloads: [], sessions: [range],
  });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=${saturday}`, { timeout: 45_000 });
  const card = page.getByRole("article").filter({ hasText: range.title });
  await expect(card).toContainText("예약 3명");
  await expect(card).toContainText("동시 정원 2명");
  await expect(card).not.toContainText("3/2");
  await expect(card.locator('[aria-label^="정원 "]')).toHaveCount(0);
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  await expect(page.getByRole("grid", { name: /클리닉 월간 달력/ })
    .locator(`[data-calendar-date="${saturday}"]`)).toHaveAttribute("aria-label", /예약 가능/);
  await page.getByRole("dialog", { name: "날짜 이동" }).press("Escape");
  await card.getByRole("button", { name: "학생 관리", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace\/clinic\/operations/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("월간 달력에서 원하는 날짜를 고르면 그날 일정만 명확히 표시한다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  await expect(page.getByRole("grid", { name: /클리닉 월간 달력/ })).toHaveCount(0);
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const calendar = page.getByRole("grid", { name: /클리닉 월간 달력/ });
  await expect(calendar).toBeVisible();
  await expect(page.getByRole("navigation", { name: "주간 날짜 선택" })).toHaveCount(0);
  const saturdayButton = calendar.getByRole("gridcell", {
    name: new RegExp(`${saturdayLabel} 토요일, 클리닉 3개`),
  });
  await expect(saturdayButton).toContainText("3개");
  await saturdayButton.click();
  await expect(page.getByRole("dialog", { name: "날짜 이동" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`date=${saturday}`));
  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${saturdayLabel}`) });
  await expect(selectedDay.getByRole("article")).toHaveCount(3);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-forwardfix-1366.png", fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const mobileSaturdayButton = page.getByRole("grid", { name: /클리닉 월간 달력/ }).getByRole("gridcell", {
    name: new RegExp(`${saturdayLabel} 토요일, 클리닉 3개`),
  });
  await expect.poll(async () => Math.min(...await page.getByRole("grid", { name: /클리닉 월간 달력/ })
    .getByRole("gridcell")
    .evaluateAll((elements) => elements.map((element) => {
      const bounds = element.getBoundingClientRect();
      return Math.min(bounds.width, bounds.height);
    })))).toBeGreaterThanOrEqual(44);
  await mobileSaturdayButton.click();
  await expect(page).toHaveURL(new RegExp(`date=${saturday}`));
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator("[data-clinic-board-viewport]").evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-forwardfix-390.png", fullPage: false });

  await page.setViewportSize({ width: 312, height: 675 });
  const zoomedCalendarTargets = page.getByRole("grid", { name: /클리닉 월간 달력/ })
    .getByRole("gridcell");
  await expect(zoomedCalendarTargets).toHaveCount(42);
  // Measure the settled modal, rather than a frame of its opening zoom motion.
  await expect.poll(() => page.getByRole("dialog", { name: "날짜 이동" }).evaluate((dialog) =>
    dialog.getAnimations({ subtree: true }).filter((animation) =>
      animation.playState !== "finished" && animation.playState !== "idle"
      && Number.isFinite(animation.effect?.getComputedTiming().endTime),
    ).length), { timeout: 5_000 }).toBe(0);
  await expect.poll(async () => {
    const sizes = await zoomedCalendarTargets.evaluateAll((elements) => elements.map((element) => {
      const bounds = element.getBoundingClientRect();
      return Math.min(bounds.width, bounds.height) * 1.25;
    }));
    return sizes.length === 42 ? Math.min(...sizes) : 0;
  }, { timeout: 5_000 }).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("dialog", { name: "날짜 이동" }).press("Escape");
  for (const buttonName of ["달력으로 이동", "지난 일정 불러오기", "클리닉 만들기"]) {
    const action = page.getByRole("button", { name: buttonName, exact: true });
    await expect(action).toBeVisible();
    expect(await action.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
});

test("월말을 건넌 이전 주 일정을 개별·전체 선택하고 같은 설정으로 복사한다", async ({ page }, testInfo) => {
  const crossingMonthSessions = [
    {
      id: 801,
      title: "9월 첫 수요일 클리닉",
      date: "2026-09-02",
      start_time: "16:30:00",
      duration_minutes: 120,
      location: "4층 심화실",
      max_participants: 14,
      participant_count: 1,
      booked_count: 0,
      target_grade: 2,
      target_school_type: "HIGH",
      target_lecture_ids: [31, 32],
      section: 5,
      allow_time_preference: true,
      allow_multi_slot_booking: true,
      booking_mode: "fixed_slot",
      booking_interval_minutes: 30,
      booking_max_stay_minutes: 120,
    },
    {
      id: 802,
      title: "9월 첫 일요일 클리닉",
      date: "2026-09-06",
      start_time: "18:00:00",
      duration_minutes: 90,
      location: "2층 보강실",
      max_participants: 10,
      participant_count: 0,
      booked_count: 0,
      target_grade: null,
      target_school_type: null,
      target_lecture_ids: [],
      section: null,
      allow_time_preference: false,
      allow_multi_slot_booking: false,
      booking_mode: "fixed_slot",
      booking_interval_minutes: 60,
      booking_max_stay_minutes: 240,
    },
  ];
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: crossingMonthSessions as ScheduleState["sessions"],
    sessionReadQueries: [],
    filterSessionRowsByQuery: true,
  };

  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/schedule?date=2026-09-07`,
    { timeout: 45_000 },
  );

  const importButton = page.getByRole("button", { name: "지난 일정 불러오기", exact: true });
  await expect(importButton).toBeVisible({ timeout: 30_000 });
  await importButton.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "지난 일정 불러오기" });
  await expect(dialog).toContainText("가져올 주: 2026.8.31 ~ 2026.9.6 (월~일)");
  await expect(dialog.getByText("이전 주에 클리닉이 없습니다.", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("9/2 (수)", { exact: true })).toBeVisible();
  await expect(dialog.getByText("9/6 (일)", { exact: true })).toBeVisible();

  const sourceRows = dialog.locator(".clinic-import__session-item");
  await expect(sourceRows).toHaveCount(2);
  await sourceRows.first().click();
  await expect(dialog.getByRole("button", { name: "1건 불러오기", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "2건 불러오기", exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("previous-week-import-1366.png") });

  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveClass(/ant-zoom-appear/);
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "2건 불러오기", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const row of await sourceRows.all()) {
    const box = await row.boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(390);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: testInfo.outputPath("previous-week-import-390.png") });
  await dialog.getByRole("button", { name: "2건 불러오기", exact: true }).click();

  await expect.poll(() => state.createPayloads.length).toBe(2);
  expect(state.createPayloads).toEqual([
    {
      title: "9월 첫 수요일 클리닉",
      date: "2026-09-09",
      start_time: "16:30:00",
      duration_minutes: 120,
      location: "4층 심화실",
      max_participants: 14,
      target_grade: 2,
      target_school_type: "HIGH",
      target_lecture_ids: [31, 32],
      section: 5,
      allow_time_preference: true,
      allow_multi_slot_booking: true,
      booking_mode: "fixed_slot",
      booking_interval_minutes: 30,
      booking_max_stay_minutes: 120,
    },
    {
      title: "9월 첫 일요일 클리닉",
      date: "2026-09-13",
      start_time: "18:00:00",
      duration_minutes: 90,
      location: "2층 보강실",
      max_participants: 10,
      target_grade: null,
      target_school_type: null,
      target_lecture_ids: [],
      section: null,
      allow_time_preference: false,
      allow_multi_slot_booking: false,
      booking_mode: "fixed_slot",
      booking_interval_minutes: 60,
      booking_max_stay_minutes: 240,
    },
  ]);
  expect(state.sessionReadQueries).toContain(
    "/clinic/sessions/tree/?date_from=2026-08-31&date_to=2026-09-06",
  );
  expect(state.sessionReadQueries).toContain(
    "/clinic/sessions/tree/?date_from=2026-09-07&date_to=2026-09-13",
  );
  expect(state.createPayloads.every((payload) =>
    !("participant_count" in payload) && !("booked_count" in payload)
  )).toBe(true);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("article").filter({ hasText: "9월 첫 수요일 클리닉" })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "9월 첫 일요일 클리닉" })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("article").filter({ hasText: "9월 첫 수요일 클리닉" })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "9월 첫 일요일 클리닉" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("이번 주가 월을 건널 때 이미 있는 일정은 다시 만들지 않는다", async ({ page }) => {
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: [
      { ...sessions[0], id: 801, date: "2026-08-26", start_time: "16:30:00", location: "4층 심화실", title: "이미 복사한 일정" },
      { ...sessions[1], id: 802, date: "2026-08-30", start_time: "18:00:00", location: "2층 보강실", title: "새로 복사할 일정" },
      { ...sessions[0], id: 803, date: "2026-09-02", start_time: "16:30:00", location: "4층 심화실", title: "이번 주 기존 일정" },
    ],
    filterSessionRowsByQuery: true,
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-08-31`, { timeout: 45_000 });

  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "지난 일정 불러오기" });
  await expect(dialog.locator(".clinic-import__session-item")).toHaveCount(2);
  await expect(dialog.locator(".clinic-import__session-item--duplicate")).toContainText("이미 복사한 일정");
  await expect(dialog.getByText("이미 있음", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "전체 선택 (1건)", exact: true }).click();
  await dialog.getByRole("button", { name: "1건 불러오기", exact: true }).click();

  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads.map((payload) => payload.title)).toEqual(["새로 복사할 일정"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("article").filter({ hasText: "이번 주 기존 일정" })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "새로 복사할 일정" })).toBeVisible();
});

test("지난 일정 불러오기 일부 실패는 성공 항목을 보존하고 실패 항목만 다시 시도한다", async ({ page }) => {
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: [
      { ...sessions[0], id: 801, date: "2026-09-02", title: "복사 성공 일정" },
      { ...sessions[1], id: 802, date: "2026-09-03", title: "재시도 일정" },
    ],
    filterSessionRowsByQuery: true,
    createFailureCountByTitle: { "재시도 일정": 1 },
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-09-07`, { timeout: 45_000 });

  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "지난 일정 불러오기" });
  await expect(dialog.locator(".clinic-import__session-item")).toHaveCount(2);
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  await dialog.getByRole("button", { name: "2건 불러오기", exact: true }).click();

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "1건 불러오기", exact: true })).toBeEnabled();
  await expect(dialog.locator(".clinic-import__session-item--selected")).toContainText("재시도 일정");
  await expect(page.getByText("같은 시간의 일정과 충돌합니다.", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "1건 불러오기", exact: true }).click();

  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads.map((payload) => payload.title)).toEqual([
    "복사 성공 일정", "재시도 일정", "재시도 일정",
  ]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("article").filter({ hasText: "복사 성공 일정" })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "재시도 일정" })).toBeVisible();
});

test("지난 일정 불러오기는 시험 공백과 연도 경계를 넘어 선택한 주의 요일을 유지한다", async ({ page }, testInfo) => {
  const state: ScheduleState = {
    createPayloads: [], updatePayloads: [], filterSessionRowsByQuery: true,
    sessions: [
      { ...sessions[0], id: 811, date: "2026-12-09", title: "중간고사 이후 수요일" },
      { ...sessions[1], id: 812, date: "2026-12-13", title: "기말고사 이후 일요일" },
    ],
    sessionReadQueries: [],
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2027-01-04`, { timeout: 45_000 });
  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
  await expect(dialog.getByText("선택한 주에는 클리닉이 없습니다.", { exact: true })).toBeVisible();
  await expect(dialog).toContainText("2027.1.4 ~ 2027.1.10");
  await dialog.getByRole("button", { name: "4주 전", exact: true }).click();
  await expect(dialog.locator(".clinic-import__session-item")).toHaveCount(2);
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  await dialog.getByRole("button", { name: "2주 전", exact: true }).click();
  await expect(dialog.getByText("선택한 주에는 클리닉이 없습니다.", { exact: true })).toBeVisible();
  const dateInput = dialog.getByLabel("가져올 주의 날짜", { exact: true });
  await dateInput.fill("2027-01-04");
  await expect(dateInput).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByRole("button", { name: "선택하세요", exact: true })).toBeDisabled();
  await dateInput.fill("2026-12-13");
  await expect(dialog).toContainText("가져올 주: 2026.12.7 ~ 2026.12.13 (월~일)");
  await expect(dialog.getByRole("button", { name: "선택하세요", exact: true })).toBeDisabled();
  await expect(dialog).toContainText("→ 1/6(수)");
  await expect(dialog).toContainText("→ 1/10(일)");
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  const submit = dialog.getByRole("button", { name: "2건 불러오기", exact: true });
  await expect(submit).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("arbitrary-week-import-390.png") });
  await submit.click();
  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads.map((payload) => payload.date)).toEqual(["2027-01-06", "2027-01-10"]);
  expect(state.sessionReadQueries).toContain("/clinic/sessions/tree/?date_from=2026-12-07&date_to=2026-12-13");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("article").filter({ hasText: "중간고사 이후 수요일" })).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "기말고사 이후 일요일" })).toBeVisible();
});

test("지난 일정 불러오기는 학년별 중복을 구분하고 저장 직전 추가된 일정도 보존한다", async ({ page }) => {
  const source = [1, 2, 3].map((grade) => ({
    ...sessions[0], id: 820 + grade, date: "2026-09-02", target_grade: grade, title: `${grade}학년 수업`,
  }));
  const existing = { ...source[1], id: 831, date: "2026-09-09" };
  const state: ScheduleState = {
    createPayloads: [], updatePayloads: [], filterSessionRowsByQuery: true,
    sessions: [...source, existing],
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-09-07`, { timeout: 45_000 });
  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
  await expect(dialog.locator(".clinic-import__session-item--duplicate")).toContainText("2학년 수업");
  await expect(dialog.locator(".clinic-import__session-item--duplicate")).toBeDisabled();
  await dialog.getByRole("button", { name: "전체 선택 (2건)", exact: true }).click();
  await page.route("**/api/v1/clinic/sessions/tree/?*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("date_from") === "2026-09-07") {
      return route.fulfill({ json: [existing, { ...source[2], id: 832, date: "2026-09-09" }] });
    }
    return route.fallback();
  });
  await dialog.getByRole("button", { name: "2건 불러오기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads).toHaveLength(1);
  expect(state.createPayloads[0]).toMatchObject({ title: "1학년 수업", target_grade: 1, date: "2026-09-09" });
});

test("지난 일정 불러오기 저장 중 이탈·중복 제출을 막고 동시 요청을 제한한다", async ({ page }) => {
  let releaseCreate!: () => void;
  const state: ScheduleState = {
    createPayloads: [], updatePayloads: [], filterSessionRowsByQuery: true,
    createGate: new Promise<void>((resolve) => { releaseCreate = resolve; }),
    sessions: Array.from({ length: 5 }, (_, i) => ({
      ...sessions[0], id: 840 + i, date: `2026-09-0${i + 1}`, title: `공백 전 수업 ${i + 1}`,
    })),
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-09-07`, { timeout: 45_000 });
  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
  await dialog.getByRole("button", { name: "전체 선택 (5건)", exact: true }).click();
  await dialog.getByRole("button", { name: "5건 불러오기", exact: true }).click({ clickCount: 2 });
  try {
    await expect.poll(() => state.createPayloads.length).toBe(3);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
    await expect(dialog.getByLabel("가져올 주의 날짜", { exact: true })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "2주 전", exact: true })).toBeDisabled();
    expect(state.createPayloads).toHaveLength(3);
  } finally { releaseCreate(); }
  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads).toHaveLength(5);
  expect(new Set(state.createPayloads.map((payload) => payload.title)).size).toBe(5);
});

test("지난 일정 불러오기 대상 주 조회 실패는 생성하지 않고 선택을 보존해 복구한다", async ({ page }) => {
  const state: ScheduleState = {
    createPayloads: [], updatePayloads: [], filterSessionRowsByQuery: true,
    sessions: [{ ...sessions[0], id: 851, date: "2026-09-02", title: "조회 복구 수업" }],
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-09-07`, { timeout: 45_000 });
  await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
  await dialog.getByRole("button", { name: "전체 선택 (1건)", exact: true }).click();
  let failTarget = true;
  await page.route("**/api/v1/clinic/sessions/tree/?*", (route) => {
    if (failTarget && new URL(route.request().url()).searchParams.get("date_from") === "2026-09-07") {
      return route.fulfill({ status: 503, json: { detail: "일정을 확인할 수 없습니다." } });
    }
    return route.fallback();
  });
  await dialog.getByRole("button", { name: "1건 불러오기", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "다시 시도", exact: true })).toBeEnabled({ timeout: 30_000 });
  expect(state.createPayloads).toHaveLength(0);
  failTarget = false;
  await dialog.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "1건 불러오기", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "1건 불러오기", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.createPayloads).toHaveLength(1);
});

for (const width of [1366, 390]) {
  test(`${width}px 지난 일정 불러오기는 한 번 선택하고 저장 응답 유실을 재조회해 중복 없이 완료한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state: ScheduleState = {
      createPayloads: [], updatePayloads: [], filterSessionRowsByQuery: true,
      sessions: [{ ...sessions[0], id: 861, date: "2026-09-02", title: "응답 유실 수업" }],
      createResponseLostByTitle: { "응답 유실 수업": 1 },
    };
    await seed(page);
    await installApi(page, undefined, undefined, state);
    await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=2026-09-07`, { timeout: 45_000 });
    await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "지난 일정 불러오기" });
    await dialog.getByRole("button", { name: "전체 선택 (1건)", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "전체 선택 (1건)", exact: true })).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "1건 불러오기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.createPayloads).toHaveLength(1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("article").filter({ hasText: "응답 유실 수업" })).toHaveCount(1);
    await page.getByRole("button", { name: "지난 일정 불러오기", exact: true }).click();
    await expect(dialog.locator(".clinic-import__session-item")).toBeDisabled();
    await expect(dialog).toContainText("모든 일정이 적용할 주에 이미 있습니다.");
    await expect(dialog.getByRole("button", { name: "선택하세요", exact: true })).toBeDisabled();
  });
}

test("월간 달력은 42일 경계를 유지하고 방향키와 Space로 날짜를 선택한다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const calendar = page.getByRole("grid", { name: /클리닉 월간 달력/ });
  const cells = calendar.getByRole("gridcell");
  await expect(cells).toHaveCount(42);
  await expect(cells.first()).toHaveAccessibleName(/7월 26일 일요일/);
  await expect(cells.last()).toHaveAccessibleName(/9월 5일 토요일/);
  await expect(page.getByText("MONTHLY RESERVATION CALENDAR", { exact: true })).toHaveCount(0);

  const selectedCell = calendar.getByRole("gridcell", {
    name: new RegExp(`${saturdayLabel} 토요일`),
  });
  const previousWeekCell = calendar.getByRole("gridcell", { name: /8월 22일 토요일/ });
  const nextCell = calendar.getByRole("gridcell", { name: /8월 30일 일요일/ });
  await selectedCell.focus();
  await selectedCell.press("ArrowUp");
  await expect(previousWeekCell).toBeFocused();
  await previousWeekCell.press("ArrowDown");
  await expect(selectedCell).toBeFocused();
  await selectedCell.press("ArrowRight");
  await expect(nextCell).toBeFocused();
  await nextCell.press("Space");
  await expect(page.getByRole("dialog", { name: "날짜 이동" })).toHaveCount(0);
  await expect(page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: /^8월 30일/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-keyboard-1366.png", fullPage: false });
  await expect(page).toHaveURL(new RegExp(`/workspace/clinic/schedule\\?date=${dateInMonth(0, 30)}$`));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  await expect(nextCell).toHaveAttribute("aria-selected", "true");

  await page.getByRole("dialog", { name: "날짜 이동" }).press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  await calendar.scrollIntoViewIfNeeded();
  await expect(calendar).toBeVisible();
  await expect(nextCell).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-keyboard-390.png", fullPage: false });
});

test("달력 팝업에서 월 이동 후 날짜를 고르면 생성 날짜가 바뀐다", async ({ page }) => {
  const nextMonthStart = dateInMonth(1, 1);
  const nextMonthValue = new Date(`${nextMonthStart}T12:00:00`);
  const nextMonthLabel = `${nextMonthValue.getMonth() + 1}월 ${nextMonthValue.getDate()}일`;

  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const overview = page.getByRole("region", { name: "월간 날짜 탐색" });
  await overview.getByRole("button", { name: "다음 달" }).click();

  const nextMonthFirstDay = overview.getByRole("gridcell", {
    name: new RegExp(`${nextMonthLabel} .*요일`),
  });
  await expect(nextMonthFirstDay).toHaveAttribute("aria-selected", "false");
  await expect(page).not.toHaveURL(/date=/);
  await nextMonthFirstDay.click();
  await expect(page.getByRole("dialog", { name: "날짜 이동" })).toHaveCount(0);
  await expect(page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${nextMonthLabel}`) })).toBeVisible();

  await page.getByRole("button", { name: "클리닉 만들기", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "클리닉 만들기" });
  await expect(dialog).toContainText(nextMonthLabel);
});

test("달력 팝업에서 다음 달 날짜를 고르면 선택한 날짜 일정으로 이어진다", async ({ page }) => {
  const nextMonthDate = dateInMonth(1, 15);
  const nextMonthDateValue = new Date(`${nextMonthDate}T12:00:00`);
  const nextMonthLabel = `${nextMonthDateValue.getMonth() + 1}월 ${nextMonthDateValue.getDate()}일`;
  const weekday = ["일", "월", "화", "수", "목", "금", "토"][nextMonthDateValue.getDay()];
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: [
      ...sessions,
      {
        ...sessions[0],
        id: 704,
        title: "다음 달 선택 클리닉",
        date: nextMonthDate,
        start_time: "15:00:00",
      },
    ],
  };
  const clinicMutations: string[] = [];
  page.on("request", (request) => {
    if (!request.url().includes("/api/v1/clinic/")) return;
    if (["GET", "OPTIONS"].includes(request.method())) return;
    clinicMutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });

  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const overview = page.getByRole("region", { name: "월간 날짜 탐색" });
  const calendar = overview.getByRole("grid", { name: /클리닉 월간 달력/ });
  await expect(calendar).toBeVisible({ timeout: 30_000 });
  await expect(overview.getByRole("button", { name: /월간 보기/ })).toHaveCount(0);
  await expect(calendar.getByRole("columnheader")).toHaveText(["일", "월", "화", "수", "목", "금", "토"]);
  await expect(calendar.getByRole("gridcell")).toHaveCount(42);
  await overview.getByRole("button", { name: "다음 달" }).click();
  const monthDate = calendar.getByRole("gridcell", {
    name: new RegExp(`${nextMonthLabel} ${weekday}요일, 클리닉 1개`),
  });
  await monthDate.focus();
  await monthDate.press("Enter");
  await expect(page.getByRole("dialog", { name: "날짜 이동" })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`date=${nextMonthDate}`));
  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${nextMonthLabel}`) });
  await expect(selectedDay.getByRole("article")).toContainText("다음 달 선택 클리닉");
  await expect(selectedDay.getByRole("button", { name: "학생 관리", exact: true })).toBeVisible();
  expect(clinicMutations).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator("[data-clinic-board-viewport]").evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  await page.getByRole("button", { name: "달력으로 이동" }).click();
  await expect(calendar.getByRole("gridcell")).toHaveCount(42);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await calendar.getByRole("gridcell").first()
    .evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0s");
  expect(clinicMutations).toEqual([]);
});

test("월간 달력은 조회 중·실패·빈 날짜에 0개를 반복 표시하지 않는다", async ({ page }) => {
  let releaseSessionRead = () => {};
  const sessionReadGate = new Promise<void>((resolve) => { releaseSessionRead = resolve; });
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: [],
    sessionReadGate,
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/workspace/clinic/schedule`, {
    // The session GET is held below on purpose, so wait for the shell and CTA
    // rather than network idle before checking the calendar's loading state.
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  const openCalendar = page.getByRole("button", { name: "달력으로 이동" });
  await expect(openCalendar).toBeVisible({ timeout: 30_000 });
  await openCalendar.click({ timeout: 30_000 });
  const overview = page.getByRole("region", { name: "월간 날짜 탐색" });
  await expect(overview.getByRole("grid", { name: /클리닉 월간 달력/ })).toBeVisible({ timeout: 30_000 });
  await expect(overview.getByText("월간 일정을 불러오는 중입니다.")).toBeVisible({ timeout: 20_000 });
  await expect(overview.getByText("0개", { exact: true })).toHaveCount(0);

  releaseSessionRead();
  await expect(overview.getByText("이번 달에 열린 시간대가 없습니다.")).toBeVisible();
  await expect(overview.getByText("0개", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  state.failSessionRead = true;
  await page.getByRole("button", { name: "일정 새로고침" }).click();
  await expect(overview.getByText("월간 일정을 확인하지 못했습니다.")).toBeVisible();
  await expect(overview.getByText("0개", { exact: true })).toHaveCount(0);

  state.failSessionRead = false;
  await overview.getByRole("button", { name: "월간 일정 다시 불러오기" }).click();
  await expect(overview.getByText("이번 달에 열린 시간대가 없습니다.")).toBeVisible();
});

test("월간 날짜 탐색은 일정 조회 실패를 0개로 확정 표시하지 않는다", async ({ page }) => {
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    failSessionRead: true,
  };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  await page.getByRole("button", { name: "달력으로 이동" }).click();
  const calendar = page.getByRole("grid", { name: /클리닉 월간 달력/ });
  await expect(calendar.getByRole("gridcell", { name: /일정 확인 실패/ })).toHaveCount(42, {
    timeout: 20_000,
  });
  await expect(calendar.getByText("확인 실패", { exact: true })).toHaveCount(42);
  await expect(calendar.getByText("0개", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("결석 후 새 일정 만들기는 선택 날짜의 생성 창을 바로 연다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/schedule?create=1&date=${saturday}`,
    { timeout: 45_000 },
  );

  const dialog = page.getByRole("dialog").filter({ hasText: "클리닉 만들기" });
  await expect(dialog.getByRole("heading", { name: "클리닉 만들기" })).toBeVisible();
  await expect(dialog).toContainText(`${Number(saturday.slice(5, 7))}월 ${Number(saturday.slice(8, 10))}일`);
  await expect(page).toHaveURL(new RegExp(`/workspace/clinic/schedule\\?date=${saturday}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("클리닉 생성은 일정 요약을 최종 확인한 뒤에만 저장한다", async ({ page }) => {
  let releaseCreate = () => {};
  const createGate = new Promise<void>((resolve) => { releaseCreate = resolve; });
  const state: ScheduleState = { createPayloads: [], updatePayloads: [], createGate };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${saturdayLabel}`) });
  const sourceSession = selectedDay.getByRole("article").filter({ hasText: "토요일 5시 클리닉" });
  await sourceSession.getByRole("button", { name: "토요일 5시 클리닉 설정 복사" }).click();

  const createDialog = page.getByRole("dialog", { name: "클리닉 설정 복사" });
  const parentModalHost = page.locator(".ant-modal").filter({ hasText: "클리닉 설정 복사" });
  const parentModalContent = parentModalHost.locator(".admin-modal__inner");
  const createButton = createDialog.getByRole("button", { name: /클리닉 만들기/ });
  await expect(createDialog).toBeVisible({ timeout: 60_000 });
  await expect(createDialog.getByRole("checkbox", { name: /같은 날 여러 시간대 예약/ })).toBeChecked();
  await createDialog.getByLabel("학생 희망 시간 받기").check();
  await expect(parentModalHost).not.toHaveClass(/ant-zoom-appear/);
  await expect(createButton).toBeEnabled();
  const headerBox = await createDialog.locator(".modal-header").boundingBox();
  expect(headerBox).not.toBeNull();
  await page.mouse.move(headerBox!.x + headerBox!.width / 2, headerBox!.y + headerBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(headerBox!.x + headerBox!.width / 2 + 120, headerBox!.y + headerBox!.height / 2 + 60);
  await page.mouse.up();
  await createButton.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });

  const confirmation = page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" });
  await expect(confirmation).toContainText(`${saturdayLabel} (토요일)`);
  await expect(confirmation.getByText("토요일 5시 클리닉", { exact: true })).toBeVisible();
  await expect(confirmation).toContainText("17:00–18:30");
  await expect(confirmation).toContainText("2층 보강실");
  await expect(confirmation.getByText("12명", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("고2 물리 심화, 고2 화학 심화", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("학생 요청 받음", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("여러 시간대 허용", { exact: true })).toBeVisible();
  await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeVisible();
  const backdropBox = await page.locator("[data-confirm-dialog]").boundingBox();
  expect(backdropBox).not.toBeNull();
  expect(backdropBox!.x).toBeLessThanOrEqual(1);
  expect(backdropBox!.y).toBeLessThanOrEqual(1);
  expect(backdropBox!.width).toBeGreaterThanOrEqual(1365);
  expect(backdropBox!.height).toBeGreaterThanOrEqual(849);
  await expect(page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" })).toHaveCount(1);
  await expect(parentModalHost).toHaveAttribute("inert", "");
  await expect(parentModalHost).toHaveAttribute("aria-hidden", "true");
  await expect(parentModalContent).toHaveAttribute("inert", "");
  await expect(parentModalContent).toHaveAttribute("aria-hidden", "true");
  expect(state.createPayloads).toHaveLength(0);

  const outsideHit = await page.evaluate(() => {
    const element = document.elementFromPoint(2, 2) as HTMLElement | null;
    return {
      className: element?.className ?? null,
      insideConfirmation: Boolean(element?.closest("[data-confirm-dialog]")),
    };
  });
  expect(outsideHit).toMatchObject({ insideConfirmation: true });
  await page.mouse.click(2, 2);
  await expect(confirmation).toBeVisible();
  expect(state.createPayloads).toHaveLength(0);
  await confirmation.getByRole("button", { name: "다시 확인" }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(parentModalHost).not.toHaveAttribute("inert", "");
  await expect(parentModalHost).not.toHaveAttribute("aria-hidden", "true");
  await expect(parentModalContent).not.toHaveAttribute("inert", "");
  await expect(parentModalContent).not.toHaveAttribute("aria-hidden", "true");
  await expect(createDialog).toBeVisible({ timeout: 60_000 });
  expect(state.createPayloads).toHaveLength(0);

  await createButton.click();
  await page.getByRole("alertdialog", { name: "클리닉 일정 최종 확인" })
    .getByRole("button", { name: "확인하고 만들기" })
    .click();

  await expect.poll(() => state.createPayloads).toHaveLength(1);
  await expect(createButton).toBeDisabled();
  await expect(createDialog.getByRole("button", { name: "대화상자 종료" })).toHaveCount(0);
  expect(state.createPayloads[0]).toMatchObject({
    date: saturday,
    start_time: "17:00:00",
    duration_minutes: 90,
    location: "2층 보강실",
    max_participants: 12,
    allow_time_preference: true,
    allow_multi_slot_booking: true,
  });
  releaseCreate();
  await expect(createDialog).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("빈 클리닉도 일정 카드에서 수정하고 최종 확인한 뒤에만 저장한다", async ({ page }) => {
  let releaseUpdate = () => {};
  const updateGate = new Promise<void>((resolve) => { releaseUpdate = resolve; });
  const state: ScheduleState = { createPayloads: [], updatePayloads: [], updateGate };
  await seed(page);
  await installApi(page, undefined, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${saturdayLabel}`) });
  await selectedDay.getByRole("button", { name: "토요일 5시 클리닉 일정 수정" }).click();

  const editDialog = page.getByRole("dialog", { name: "클리닉 일정 수정" });
  await expect(editDialog.getByRole("heading", { name: "클리닉 일정 수정" })).toBeVisible();
  await editDialog.getByLabel("예약 알림을 받을 담당 선생님").selectOption("71");
  const multiSlotToggle = editDialog.getByRole("checkbox", { name: /같은 날 여러 시간대 예약/ });
  await expect(multiSlotToggle).toBeChecked();
  await multiSlotToggle.uncheck();
  await editDialog.getByRole("button", { name: "−1시간" }).click();
  const editButton = editDialog.getByRole("button", { name: "클리닉 수정", exact: true });
  await editButton.click();

  const confirmation = page.getByRole("alertdialog", { name: "클리닉 일정 수정 확인" });
  await expect(confirmation).toContainText(`${saturday} · 17:00–18:30 · 2층 보강실`);
  await expect(confirmation).toContainText(`${saturday} · 17:00–17:30 · 2층 보강실`);
  await expect(confirmation.getByText("여러 시간대 → 한 타임", { exact: true })).toBeVisible();
  expect(state.updatePayloads).toHaveLength(0);

  await confirmation.getByRole("button", { name: "다시 확인" }).click();
  await expect(confirmation).toHaveCount(0);
  expect(state.updatePayloads).toHaveLength(0);

  await editDialog.getByRole("button", { name: "클리닉 수정", exact: true }).click();
  await page.getByRole("alertdialog", { name: "클리닉 일정 수정 확인" })
    .getByRole("button", { name: "확인하고 수정" })
    .click();

  await expect.poll(() => state.updatePayloads).toHaveLength(1);
  await expect(editButton).toBeDisabled();
  await expect(editDialog.getByRole("button", { name: "대화상자 종료" })).toHaveCount(0);
  expect(state.updatePayloads[0]).toMatchObject({
    id: 702,
    payload: {
      notification_teacher_id: 71,
      date: saturday,
      start_time: "17:00:00",
      duration_minutes: 30,
      location: "2층 보강실",
      max_participants: 12,
      allow_multi_slot_booking: false,
    },
  });
  releaseUpdate();
  await expect(editDialog).toHaveCount(0);
  await expect(selectedDay.getByRole("article").filter({ hasText: "토요일 5시 클리닉" }))
    .toContainText("17:00–17:30");
  await page.reload();
  await selectedDay.getByRole("button", { name: "토요일 5시 클리닉 일정 수정" }).click();
  await expect(editDialog.getByLabel("예약 알림을 받을 담당 선생님")).toHaveValue("71");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("운영 화면은 빈 세션 선택을 유지해 첫 학생을 desktop과 390px에서 추가한다", async ({ page }) => {
  await seed(page);
  await installApi(page, undefined, { participants: [], targets: [] });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=702`,
    { timeout: 45_000 },
  );

  await expect(page).toHaveURL(new RegExp(`session=702`));
  const desktopAddButton = page.getByRole("button", { name: "학생 추가", exact: true });
  await expect(desktopAddButton).toBeVisible();
  await expect(page.getByRole("button", { name: "학생 추가하기", exact: true })).toBeVisible();
  await desktopAddButton.click();
  const desktopDialog = page.getByRole("dialog", { name: "대상자 선택" });
  await expect(desktopDialog).toBeVisible();
  await desktopDialog.getByRole("button", { name: "대화상자 종료" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`session=702`));
  const mobileAddButton = page.getByRole("button", { name: "학생 추가", exact: true });
  await expect(mobileAddButton).toBeVisible();
  await mobileAddButton.click();
  await expect(page.getByRole("dialog", { name: "대상자 선택" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("달력에서 날짜를 고른 뒤 일정별 학생 관리로 추가·해제하고 새로고침 상태를 확인한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [],
    targets: [{
      enrollment_id: 1202,
      student_id: 502,
      student_name: "달력진입 학생",
      session_title: "과학 2차시",
      clinic_reason: "homework",
      reason: "missing",
      clinic_link_id: 8802,
      session_id: 3102,
      source_type: "homework",
      source_id: 4102,
      created_at: "2026-08-29T10:00:00+09:00",
    }],
    participantBulkPayloads: [],
    statusPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?scope=day&date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const calendar = page.locator(".clinic-operations-shell__sidebar")
    .getByRole("grid", { name: /클리닉 월간 달력/ });
  const selectedDate = calendar.getByRole("gridcell", { name: /8월 29일 토요일/ });
  await selectedDate.click();
  await expect(page).toHaveURL(new RegExp(`scope=day&date=${saturday}$`));

  const assignmentRegion = page.getByRole("region", { name: "배정 학생 관리" });
  await expect(assignmentRegion).toContainText("3개 일정 · 배정 0명");
  const manageButton = assignmentRegion.getByRole("button", {
    name: "17:00 토요일 5시 클리닉 학생 관리, 0명 배정",
  });
  await expect(manageButton).toBeVisible();
  expect((await manageButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await assignmentRegion.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-student-manage-1366.png", fullPage: false });
  await manageButton.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`date=${saturday}&session=702$`));

  await page.getByRole("button", { name: "학생 추가하기", exact: true }).click();
  const targetDialog = page.getByRole("dialog", { name: "대상자 선택" });
  await targetDialog.getByRole("checkbox", { name: "달력진입 학생 선택" }).check();
  await targetDialog.getByRole("button", { name: "선택 확정 (1명)" }).click();
  await expect.poll(() => state.participantBulkPayloads?.[0]).toEqual({
    session_ids: [702],
    enrollment_ids: [1202],
  });
  await expect(page.locator(".clinic-ops__card").filter({ hasText: "달력진입 학생" })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".clinic-ops__card").filter({ hasText: "달력진입 학생" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/workspace/clinic/operations?scope=day&date=${saturday}`, {
    waitUntil: "domcontentloaded",
  });
  const mobileAssignmentRegion = page.getByRole("region", { name: "배정 학생 관리" });
  await expect(mobileAssignmentRegion).toContainText("3개 일정 · 배정 1명");
  const mobileManageButton = mobileAssignmentRegion.getByRole("button", {
    name: "17:00 토요일 5시 클리닉 학생 관리, 1명 배정",
  });
  await expect(mobileManageButton).toBeVisible();
  expect((await mobileManageButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await mobileAssignmentRegion.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-calendar-student-manage-390.png", fullPage: false });
  await mobileManageButton.press("Enter");
  await page.getByRole("button", { name: "달력진입 학생 학생 작업대 열기" }).click();
  const workbench = page.getByRole("dialog", { name: "달력진입 학생 클리닉 워크벤치" });
  await workbench.getByRole("button", { name: "명단에서 빼기", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "클리닉 명단에서 빼기" });
  await confirmation.getByRole("button", { name: "명단에서 빼기", exact: true }).click();
  await expect.poll(() => state.statusPayloads?.[0]).toEqual({
    id: 9900,
    status: "cancelled",
    send_to: "parent",
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".clinic-ops__card").filter({ hasText: "달력진입 학생" })).toHaveCount(0);
  const timeRail = page.getByRole("group", { name: "시간대 필터" });
  await expect(timeRail.getByRole("button", { name: "17:00 0명", exact: true })).toBeVisible();
  await expect(page.locator(".clinic-ops__header-meta-item--count")).toHaveText(/학생\s*0명/);
  await timeRail.getByRole("button", { name: "전체 시간 0명", exact: true }).click();
  await expect(page.getByText("선택한 범위에 등록된 학생이 없습니다.")).toBeVisible();
  await page.getByRole("button", { name: /취소·거절 이력\s*1/ }).click();
  await expect(page.locator(".clinic-ops__card").filter({ hasText: "달력진입 학생" })).toContainText("취소된 일정");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("시간 범위 클리닉은 관리자 다중 추가에 한 실제 구간을 적용하고 새로고침 뒤 명단에 유지한다", async ({ page }) => {
  const rangeSession = {
    ...sessions.find((session) => session.id === 702)!,
    title: "토요일 자유 운영 클리닉",
    start_time: "09:00:00",
    duration_minutes: 480,
    max_participants: 2,
    booking_mode: "time_range" as const,
    booking_interval_minutes: 30 as const,
    booking_max_stay_minutes: 180,
  };
  const state: OperationsState = {
    participants: [],
    targets: [
      {
        enrollment_id: 1301,
        student_id: 601,
        student_name: "공통구간 학생A",
        clinic_reason: "exam",
        reason: "score",
        clinic_link_id: 8901,
        session_id: 3201,
        source_type: "exam",
        source_id: 4201,
        created_at: "2026-08-29T10:00:00+09:00",
      },
      {
        enrollment_id: 1302,
        student_id: 602,
        student_name: "공통구간 학생B",
        clinic_reason: "homework",
        reason: "missing",
        clinic_link_id: 8902,
        session_id: 3202,
        source_type: "homework",
        source_id: 4202,
        created_at: "2026-08-29T10:00:00+09:00",
      },
    ],
    participantBulkPayloads: [],
    availabilityBySession: {
      702: {
        booking_mode: "time_range",
        interval_minutes: 30,
        max_stay_minutes: 180,
        window: { start_time: "09:00", end_time: "17:00" },
        slots: [
          { start_time: "09:00", end_time: "09:30", remaining_capacity: 2 },
          { start_time: "09:30", end_time: "10:00", remaining_capacity: 2 },
          { start_time: "10:00", end_time: "10:30", remaining_capacity: 2 },
          { start_time: "10:30", end_time: "11:00", remaining_capacity: 2 },
          { start_time: "11:00", end_time: "11:30", remaining_capacity: 2 },
          { start_time: "11:30", end_time: "12:00", remaining_capacity: 1 },
        ],
      },
    },
  };

  await seed(page);
  await installApi(page, undefined, state, {
    createPayloads: [],
    updatePayloads: [],
    sessions: sessions.map((session) => session.id === 702 ? rangeSession : session),
  });
  const mobilePage = await page.context().newPage();
  const mobileState: OperationsState = {
    ...state,
    participants: [],
    targets: state.targets?.map((target) => ({ ...target })) ?? [],
    participantBulkPayloads: [],
  };
  await seed(mobilePage);
  await installApi(mobilePage, undefined, mobileState, {
    createPayloads: [],
    updatePayloads: [],
    sessions: sessions.map((session) => session.id === 702 ? rangeSession : session),
  });
  await mobilePage.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(
    mobilePage,
    `${BASE}/workspace/clinic/operations?scope=day&date=${saturday}&session=702`,
    { timeout: 45_000 },
  );
  await mobilePage.getByRole("button", { name: "학생 추가하기", exact: true }).click();
  const mobileTargets = mobilePage.getByRole("dialog", { name: "대상자 선택" });
  await mobileTargets.getByRole("checkbox", { name: "공통구간 학생A 선택" }).check();
  await mobileTargets.getByRole("checkbox", { name: "공통구간 학생B 선택" }).check();
  await mobileTargets.getByRole("button", { name: "선택 확정 (2명)" }).click();
  const mobileTimeDialog = mobilePage.getByRole("dialog", { name: "실제 예약 시간 선택" });
  await expect(mobileTimeDialog).toBeVisible();
  expect(await mobileTimeDialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await mobileTimeDialog.getByRole("region", { name: "실제 예약 시간" })
    .evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(mobileTimeDialog.getByRole("button", { name: "10:00 시작, 잔여 2자리" })).toBeVisible();
  await mobilePage.close();
  await page.setViewportSize({ width: 1366, height: 900 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?scope=day&date=${saturday}&session=702`,
    { timeout: 45_000 },
  );

  const addButton = page.getByRole("button", { name: "학생 추가하기", exact: true });
  await expect(addButton).toBeVisible({ timeout: 30_000 });
  await addButton.click();
  const targetDialog = page.getByRole("dialog", { name: "대상자 선택" });
  await targetDialog.getByRole("checkbox", { name: "공통구간 학생A 선택" }).check();
  await targetDialog.getByRole("checkbox", { name: "공통구간 학생B 선택" }).check();
  await targetDialog.getByRole("button", { name: "선택 확정 (2명)" }).click();

  const timeDialog = page.getByRole("dialog", { name: "실제 예약 시간 선택" });
  await expect(timeDialog.getByText("09:00–17:00", { exact: true })).toBeVisible();
  const startTimeButton = timeDialog.getByRole("button", { name: "10:00 시작, 잔여 2자리" });
  await startTimeButton.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await startTimeButton.evaluate((element) => ({
    outlineStyle: getComputedStyle(element).outlineStyle,
    outlineWidth: getComputedStyle(element).outlineWidth,
  }))).toEqual({ outlineStyle: "solid", outlineWidth: "3px" });
  await startTimeButton.click();
  await expect(timeDialog.getByRole("button", { name: "12:00 종료, 2명 선택에는 구간 잔여가 부족" })).toBeDisabled();
  await expect(timeDialog).toContainText("2명 선택에는 부족");
  await timeDialog.getByRole("button", { name: "11:30 종료, 총 1시간 30분" }).click();
  await expect(timeDialog).toContainText("2명에게 같은 10:00–11:30 구간을 적용합니다.");
  await timeDialog.getByRole("button", { name: "이 시간으로 2명 추가" }).click();

  await expect.poll(() => state.participantBulkPayloads?.[0]).toEqual({
    session_ids: [702],
    enrollment_ids: [1301, 1302],
    booking_start_time: "10:00",
    booking_end_time: "11:30",
  });
  await expect(page.getByText("예약 10:00–11:30")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("예약 10:00–11:30")).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("예약 10:00–11:30")).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("학생 추가 충돌은 구체적 사유를 보여주고 선택을 보존해 바로 재시도한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [],
    targets: [{
      enrollment_id: 1201,
      student_id: 501,
      student_name: "기존예약 학생",
      session_title: "수학 1차시",
      clinic_reason: "exam",
      reason: "score",
      clinic_link_id: 8801,
      session_id: 3101,
      source_type: "exam",
      source_id: 4101,
      created_at: "2026-08-29T10:00:00+09:00",
    }],
    participantBulkPayloads: [],
    participantBulkFailure: {
      status: 409,
      detail: "이미 해당 세션에 예약된 학생입니다.",
    },
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=702`,
    { timeout: 45_000 },
  );

  const addStudentButton = page.getByRole("button", { name: "학생 추가하기", exact: true });
  await expect(addStudentButton).toBeVisible({ timeout: 30_000 });
  await addStudentButton.click();
  const dialog = page.getByRole("dialog", { name: "대상자 선택" });
  await dialog.getByRole("checkbox", { name: "기존예약 학생 선택" }).check();
  await dialog.getByRole("button", { name: "선택 확정 (1명)" }).click();

  await expect(page.getByText(/학생을 추가하지 못했습니다.*이미 해당 세션에 예약된 학생입니다/)).toBeVisible();
  await expect(page.getByText(/0명 추가.*1명 실패/)).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "기존예약 학생 선택" })).toBeChecked();
  expect(state.participantBulkPayloads).toEqual([{
    session_ids: [702],
    enrollment_ids: [1201],
  }]);
  expect(state.participants).toHaveLength(0);

  state.participantBulkFailure = {
    status: 409,
    detail: "같은 날 한 시간대만 예약할 수 있습니다.",
  };
  await dialog.getByRole("button", { name: "선택 확정 (1명)" }).click();
  await expect(page.getByText(/학생을 추가하지 못했습니다.*같은 날 한 시간대만 예약할 수 있습니다/)).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "기존예약 학생 선택" })).toBeChecked();
  expect(state.participantBulkPayloads).toHaveLength(2);
  expect(state.participants).toHaveLength(0);

  state.participantBulkFailure = null;
  await dialog.getByRole("button", { name: "선택 확정 (1명)" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("1명이 추가되었습니다.", { exact: true })).toBeVisible();
  await expect(page.getByText("기존예약 학생", { exact: true })).toBeVisible();
  expect(state.participantBulkPayloads).toHaveLength(3);
  expect(state.participants).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("기존예약 학생", { exact: true })).toBeVisible();
  expect(state.participants).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 1366, height: 900 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("기존예약 학생", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("운영 일정 선택기는 날짜를 고른 뒤 모든 수업을 보여주고 수업 선택 때만 닫힌다", async ({ page }) => {
  const nextDate = dateInMonth(0, 30);
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: [
      ...sessions,
      {
        ...sessions[0],
        id: 704,
        title: "일요일 4시 클리닉",
        date: nextDate,
        start_time: "16:00:00",
        location: "4층 교실",
        participant_count: 8,
        booked_count: 8,
      },
      {
        ...sessions[0],
        id: 705,
        title: "일요일 8시 클리닉",
        date: nextDate,
        start_time: "20:00:00",
        location: "5층 교실",
        participant_count: 8,
        booked_count: 8,
      },
    ],
  };
  await seed(page);
  await installApi(page, undefined, { participants: [], targets: [] }, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?scope=day&date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const trigger = page.getByRole("button", { name: /일정.*8월 29일/ });
  await expect(trigger).toBeHidden();
  const selector = page.locator(".clinic-operations-shell__sidebar");
  await expect(selector).toBeVisible();
  const calendar = selector.getByRole("grid", { name: /클리닉 월간 달력/ });
  const cells = calendar.getByRole("gridcell");
  await expect(cells).toHaveCount(42);
  await expect(cells.first()).toHaveAccessibleName(/7월 26일 일요일/);
  await expect(cells.last()).toHaveAccessibleName(/9월 5일 토요일/);

  const selectedCell = calendar.getByRole("gridcell", { name: /8월 29일 토요일/ });
  const nextCell = calendar.getByRole("gridcell", { name: /8월 30일 일요일/ });
  await expect(selectedCell).toHaveAccessibleName(/3개, 예약 가능/);
  await expect(selectedCell).toHaveAttribute("aria-current", "date");
  await expect(selectedCell).toHaveAttribute("aria-selected", "true");
  await expect(nextCell).toHaveAccessibleName(/2개, 마감/);
  await expect(nextCell).toHaveAttribute("aria-selected", "false");
  await selectedCell.focus();
  await selectedCell.press("ArrowRight");
  await expect(nextCell).toBeFocused();
  await nextCell.press("Space");
  await expect(nextCell).toHaveAttribute("aria-selected", "true");
  await expect(nextCell).toHaveAttribute("tabindex", "0");
  await expect(selector).toBeVisible();
  const sessionButtons = selector.locator(".clinic-console__sidebar-session");
  await expect(sessionButtons).toHaveCount(2);
  await expect(sessionButtons).toContainText(["16:00", "20:00"]);
  await expect(page).toHaveURL(new RegExp(`scope=day&date=${nextDate}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-selector-calendar-1366.png", fullPage: false });

  await sessionButtons.filter({ hasText: "20:00" }).click();
  await expect(selector).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`date=${nextDate}&session=705$`));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(selector.locator(".clinic-console__sidebar-session").filter({ hasText: "20:00" }))
    .toHaveClass(/clinic-console__sidebar-session--active/);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileTrigger = page.getByRole("button", { name: /일정.*8월 30일.*20:00/ });
  await mobileTrigger.click();
  const mobileSelector = page.getByRole("dialog", { name: "날짜·수업 선택" });
  const mobileCalendar = mobileSelector.getByRole("grid", { name: /클리닉 월간 달력/ });
  await expect(mobileCalendar).toBeVisible();
  await expect(mobileCalendar.getByRole("gridcell")).toHaveCount(42);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await mobileSelector.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-selector-calendar-390.png", fullPage: false });
});

test("예약자가 있는 일정 수정은 운영 화면의 수정 알림으로 인계한다", async ({ page }) => {
  const state: ScheduleState = {
    createPayloads: [],
    updatePayloads: [],
    sessions: sessions.map((session) => session.id === 702
      ? { ...session, participant_count: 1, booked_count: 1 }
      : { ...session }),
  };
  const operationsState: OperationsState = {
    participants: [{
      id: 802,
      session: 702,
      student: 502,
      student_name: "예약 학생",
      enrollment_id: 1002,
      session_date: saturday,
      session_title: "토요일 5시 클리닉",
      session_start_time: "17:00:00",
      session_end_time: "18:30:00",
      session_location: "2층 보강실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      completed_at: null,
      is_late: false,
    }],
    targets: [],
  };
  await seed(page);
  await installApi(page, undefined, operationsState, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const selectedDay = page.getByRole("grid", { name: /클리닉 예약 일정/ })
    .getByRole("gridcell", { name: new RegExp(`^${saturdayLabel}`) });
  await expect(selectedDay).toBeVisible();
  const sessionEditButton = page.getByRole("button", { name: "토요일 5시 클리닉 일정 수정" });
  await expect(sessionEditButton).toBeVisible({ timeout: 45_000 });
  await sessionEditButton.click();
  const editDialog = page.getByRole("dialog", { name: "클리닉 일정 수정" });
  await editDialog.getByRole("button", { name: "−1시간" }).click();
  await expect(editDialog.getByRole("button", { name: "종료 시간 선택" }))
    .toContainText("오후 5:30");
  await editDialog.getByRole("button", { name: "클리닉 수정", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "클리닉 일정 수정 확인" });
  await expect(confirmation).toContainText(`${saturday} · 17:00–17:30 · 2층 보강실`);
  await confirmation.getByRole("button", { name: "확인하고 수정" }).click();

  await expect.poll(() => state.updatePayloads).toHaveLength(1);
  expect(state.updatePayloads[0]?.payload.duration_minutes).toBe(30);
  await expect(page).toHaveURL(new RegExp(`/workspace/clinic/operations\\?date=${saturday}&session=702$`));
  const changeAlert = page.locator(".clinic-ops__change-alert");
  await expect(changeAlert).toContainText(`${saturday} 17:00-18:30 2층 보강실`);
  await expect(changeAlert).toContainText(`${saturday} 17:00-17:30 2층 보강실`);
  const noticePreviewButton = page.getByRole("button", { name: "미리보기 열기" });
  await expect(noticePreviewButton).toBeVisible();
  await noticePreviewButton.click();
  await expect(page.getByRole("dialog", { name: "클리닉 변경 알림" })).toBeVisible();
  expect(state.updatePayloads).toHaveLength(1);
});

test("예약 학생은 운영 명단에서 바로 일정을 변경하거나 취소 이력을 남기고 뺀다", async ({ page }) => {
  const participant = (id: number, student: number, studentName: string) => ({
    id,
    session: 701,
    student,
    student_name: studentName,
    enrollment_id: 1100 + id,
    session_date: saturday,
    session_title: "토요일 1시 클리닉",
    session_start_time: "13:00:00",
    session_end_time: "14:30:00",
    session_location: "1층 세미나실",
    status: "booked",
    checked_in_at: null,
    checked_out_at: null,
    completed_at: null,
    is_late: false,
  });
  const state: OperationsState = {
    participants: [
      participant(910, 610, "일정변경 학생"),
      participant(911, 611, "명단제거 학생"),
      participant(912, 612, "모바일확인 학생"),
    ],
    targets: [],
    bookingPayloads: [],
    statusPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const changeCard = page.locator(".clinic-ops__card").filter({ hasText: "일정변경 학생" });
  const changeButton = changeCard.getByRole("button", { name: "일정 변경", exact: true });
  await expect(changeButton).toBeVisible({ timeout: 60_000 });
  await changeButton.click();
  const changeDialog = page.getByRole("dialog", { name: "클리닉 일정 변경" });
  await expect(changeDialog).toContainText("기존 예약 기록은 보존됩니다.");
  await changeDialog.getByLabel("이동할 일정").selectOption("702");
  await changeDialog.getByRole("button", { name: "일정 변경", exact: true }).click();
  await expect.poll(() => state.bookingPayloads?.[0]).toEqual({
    id: 910,
    new_session_id: 702,
    memo: "교직원 예약 일정 변경",
    send_to: "parent",
  });
  await expect(changeCard).toHaveCount(0);

  const cancelCard = page.locator(".clinic-ops__card").filter({ hasText: "명단제거 학생" });
  await cancelCard.getByRole("button", { name: "명단에서 빼기", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "클리닉 명단에서 빼기" });
  await expect(confirmation).toContainText("명단제거 학생");
  await expect(confirmation).toContainText("8/29 13:00");
  await expect(confirmation).toContainText("1층 세미나실");
  await expect(confirmation).toContainText("보호자 취소 알림톡 요청");
  await expect(confirmation).toContainText("기존 예약과 취소 이력은 보존됩니다.");
  await confirmation.getByRole("button", { name: "명단에서 빼기", exact: true }).click();
  await expect.poll(() => state.statusPayloads?.[0]).toEqual({
    id: 911,
    status: "cancelled",
    send_to: "parent",
  });
  await expect(cancelCard).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileCard = page.locator(".clinic-ops__card").filter({ hasText: "모바일확인 학생" });
  await mobileCard.getByRole("button", { name: "모바일확인 학생 학생 작업대 열기" }).click();
  const workbench = page.getByRole("dialog", { name: "모바일확인 학생 클리닉 워크벤치" });
  await expect(workbench.getByRole("button", { name: "일정 변경", exact: true })).toBeVisible();
  await expect(workbench.getByRole("button", { name: "명단에서 빼기", exact: true })).toBeVisible();
  const mobileStatusActions = workbench.locator(".clinic-ops__drawer-status-actions");
  const mobileStatusButtons = mobileStatusActions.locator(".clinic-ops__drawer-status-btn");
  await expect(mobileStatusButtons).toHaveCount(6);
  const mobileStatusBounds = await mobileStatusButtons.evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      const containerBox = button.parentElement?.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        width: box.width,
        height: box.height,
        containerLeft: containerBox?.left ?? 0,
        containerRight: containerBox?.right ?? 0,
      };
    }),
  );
  expect(mobileStatusBounds.every((box) => box.width >= 140 && box.height >= 44 && box.height <= 60)).toBe(true);
  expect(mobileStatusBounds.every((box) =>
    box.left >= box.containerLeft - 1 && box.right <= box.containerRight + 1
  )).toBe(true);
  await expect(mobileStatusButtons.first()).toHaveCSS("word-break", "keep-all");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("권한 있는 교직원은 등원 기록을 만들지 않고 정확한 학생·일정을 재확인해 하원한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [{
      id: 913,
      session: 701,
      student: 613,
      student_name: "미등원하원 학생",
      enrollment_id: 1713,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_end_time: "14:30:00",
      session_location: "1층 세미나실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      checkout_mode: "",
      completed_at: null,
      is_late: false,
    }],
    targets: [],
    checkoutPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const card = page.locator(".clinic-ops__card").filter({ hasText: "미등원하원 학생" });
  await card.getByRole("button", { name: "하원", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "하원 처리" });
  await expect(dialog).toContainText("등원 기록은 만들지 않고 하원 시각만 남긴 뒤");
  await dialog.getByLabel("학부모").check();
  await dialog.getByRole("button", { name: "하원 확정", exact: true }).click();

  await expect.poll(() => state.checkoutPayloads).toEqual([{
    id: 913,
    confirm_without_arrival: true,
    expected_session_id: 701,
    expected_student_id: 613,
    send_to: "parent",
  }]);
  await expect(card).toContainText("하원 완료");
  await expect(card).not.toContainText("등원 완료");
  await expect(page.getByText(/알림톡 요청 완료 \(1건\)/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("운영 작업대는 권한 있는 연락처와 실제 알림톡 상태를 폴링하고 실패 건만 재시도한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [{
      id: 914,
      session: 701,
      student: 614,
      student_name: "알림확인 학생",
      enrollment_id: 1714,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      recipient_contacts: [
        { role: "student", name: "알림확인 학생", phone: "010-1111-2222" },
        { role: "parent", name: "보호자 이름", phone: "010-3333-4444" },
      ],
    }],
    targets: [],
    notificationLogs: [
      { id: 401, sent_at: "2026-08-29T13:10:00+09:00", success: false, status: "failed", template_summary: "등원 알림", failure_reason: "공급자 접수 실패" },
      { id: 402, sent_at: "2026-08-29T13:05:00+09:00", success: true, status: "sent", template_summary: "예약 확정" },
    ],
    notificationLogRequests: [],
    notificationRetryPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`, { timeout: 45_000 });

  await page.getByRole("group", { name: "알림확인 학생 클리닉 운영 행" }).click();
  const workbench = page.getByRole("dialog", { name: "알림확인 학생 클리닉 워크벤치" });
  await expect(workbench.getByRole("link", { name: /학생 · 알림확인 학생.*010-1111-2222/ })).toHaveAttribute("href", "tel:010-1111-2222");
  await expect(workbench.getByRole("link", { name: /학부모 · 보호자 이름.*010-3333-4444/ })).toHaveAttribute("href", "tel:010-3333-4444");
  await expect(workbench).toContainText("발송 실패");
  await expect(workbench).toContainText("발송 완료");
  await expect(workbench.getByRole("button", { name: "알림톡 재시도" })).toHaveCount(1);
  await expect.poll(() => state.notificationLogRequests?.[0]).toContain("origin_id_prefix=clinic_participant:914:");

  await workbench.getByRole("button", { name: "알림톡 재시도" }).click();
  await expect.poll(() => state.notificationRetryPayloads).toEqual([{ participant_id: 914, log_id: 401 }]);
  await expect(workbench).toContainText("발송 처리 중");
  await expect(workbench.getByRole("button", { name: "알림톡 재시도" })).toHaveCount(0);
  await expect.poll(() => state.notificationLogRequests?.length ?? 0, { timeout: 6_000 }).toBeGreaterThan(1);
});

test("승인 대기 목록은 학생 희망 시간과 요청사항을 함께 보여준다", async ({ page }) => {
  const state: OperationsState = {
    participants: [{
      id: 780,
      session: 702,
      student: 480,
      student_name: "희망시간 학생",
      session_date: saturday,
      session_title: "토요일 5시 클리닉",
      session_start_time: "17:00:00",
      session_location: "2층 보강실",
      status: "pending",
      preferred_start_time: "19:00:00",
      preferred_end_time: "21:00:00",
      student_request_memo: "7시에 국어 학원이 있어요.",
    }],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/bookings?focus=pending`, { timeout: 45_000 });

  const pending = page.getByRole("region", { name: "예약 승인 대기" });
  await expect(pending).toContainText("희망시간 학생");
  await expect(pending).toContainText("희망 19:00–21:00");
  await expect(pending).toContainText("7시에 국어 학원이 있어요.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("현장 콘솔은 16·17·18시 등원 학생을 한 화면에서 시간대 이동 없이 처리한다", async ({ page }) => {
  const onsiteSessions = [
    { ...sessions[0], id: 704, date: today, start_time: "16:00:00", location: "1층 세미나실" },
    { ...sessions[0], id: 705, date: today, start_time: "17:00:00", location: "2층 보강실" },
    { ...sessions[0], id: 706, date: today, start_time: "18:00:00", location: "3층 자습실" },
  ];
  const onsiteParticipants: Array<Record<string, unknown>> = [
    {
      id: 821, session: 704, student: 521, student_name: "네시 현장학생",
      enrollment_id: 1021, session_date: today, session_title: "4시 클리닉",
      session_start_time: "16:00:00", session_end_time: "17:30:00",
      session_location: "1층 세미나실", status: "attended",
      checked_in_at: `${today}T16:03:00+09:00`, checked_out_at: null,
      completed_at: `${today}T16:40:00+09:00`, is_late: false,
    },
    {
      id: 822, session: 705, student: 522, student_name: "다섯시 현장학생",
      enrollment_id: 1022, session_date: today, session_title: "5시 클리닉",
      session_start_time: "17:00:00", session_end_time: "18:30:00",
      session_location: "2층 보강실", status: "attended",
      checked_in_at: `${today}T17:02:00+09:00`, checked_out_at: null,
      completed_at: null, is_late: true,
    },
    {
      id: 823, session: 706, student: 523, student_name: "여섯시 현장학생",
      enrollment_id: 1023, session_date: today, session_title: "6시 클리닉",
      session_start_time: "18:00:00", session_end_time: "19:30:00",
      session_location: "3층 자습실", status: "attended",
      checked_in_at: `${today}T18:01:00+09:00`, checked_out_at: null,
      completed_at: null, is_late: false,
    },
    {
      id: 824, session: 706, student: 522, student_name: "다섯시 현장학생",
      enrollment_id: 1022, session_date: today, session_title: "6시 클리닉",
      session_start_time: "18:00:00", session_end_time: "19:30:00",
      session_location: "3층 집중석", status: "attended",
      checked_in_at: `${today}T18:04:00+09:00`, checked_out_at: null,
      completed_at: null, is_late: false,
    },
  ];
  const state: OperationsState = {
    participants: onsiteParticipants,
    participantPages: [onsiteParticipants.slice(0, 2), onsiteParticipants.slice(2)],
    participantRequestQueries: [],
    targets: [
      {
        enrollment_id: 1022, student_id: 522, student_name: "다섯시 현장학생",
        source_title: "부교재 화학평형", session_title: "화학특강 5차시", reason: "score", clinic_reason: "exam",
        exam_score: 42, cutline_score: 60, clinic_link_id: 9022,
        source_type: "exam", max_score: 100, created_at: `${today}T08:00:00Z`,
      },
      {
        enrollment_id: 1022, student_id: 522, student_name: "다섯시 현장학생",
        source_title: "부교재 가역반응", session_title: "화학특강 4차시", reason: "score", clinic_reason: "homework",
        homework_score: 40, homework_cutline: 80, clinic_link_id: 9023,
        source_type: "homework", max_score: 100, created_at: `${today}T07:00:00Z`,
      },
    ],
    checkoutPayloads: [],
    planPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state, {
    createPayloads: [],
    updatePayloads: [],
    sessions: onsiteSessions,
  });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=onsite`, { timeout: 45_000 });

  const scopeRail = page.getByRole("group", { name: "클리닉 운영 범위" });
  await expect(scopeRail.getByRole("button", { name: "현장 3명", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(scopeRail.getByRole("button", { name: "오늘 전체", exact: true })).toBeVisible();
  await expect.poll(() => state.participantRequestQueries?.some((query) => query.includes("page=2"))).toBe(true);

  const queue = page.locator(".clinic-ops__queue");
  await expect(queue.locator(".clinic-ops__card")).toHaveCount(3);
  await expect(queue.locator(".clinic-ops__card-name")).toHaveText([
    /네시 현장학생/,
    /다섯시 현장학생/,
    /여섯시 현장학생/,
  ]);
  await expect(queue.getByText("다섯시 현장학생", { exact: true })).toHaveCount(1);
  await expect(queue).toContainText("16:00 · 1층 세미나실");
  await expect(queue).toContainText("17:00 · 2층 보강실");
  await expect(queue).toContainText("18:00 · 3층 자습실");
  await expect(queue).toContainText("18:00 · 3층 집중석");
  await expect(page.getByRole("button", { name: "학생 추가", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /전체 출석 체크/ })).toHaveCount(0);
  const scheduleTrigger = page.getByRole("button", { name: "일정 오늘 현장", exact: true });
  await expect(scheduleTrigger).toBeHidden();
  const desktopSidebar = page.locator(".clinic-operations-shell__sidebar");
  await expect(desktopSidebar).toBeVisible();
  await expect(desktopSidebar).toContainText("클리닉 수업");
  await page.screenshot({ path: "test-results/admin-clinic-schedule-sidebar-1366.png", fullPage: false });
  await page.screenshot({ path: "test-results/admin-clinic-onsite-multisession-1366.png", fullPage: false });

  const timeRail = page.getByRole("group", { name: "시간대 필터" });
  await timeRail.getByRole("button", { name: "17:00 1명", exact: true }).click();
  await expect(queue.locator(".clinic-ops__card")).toHaveCount(1);
  await expect(queue).toContainText("다섯시 현장학생");
  await timeRail.getByRole("button", { name: "전체 시간 3명", exact: true }).click();
  await expect(queue.locator(".clinic-ops__card")).toHaveCount(3);
  const duplicateStudentRow = queue.getByRole("group", { name: "다섯시 현장학생 클리닉 운영 행" });
  await expect(duplicateStudentRow.getByRole("button", { name: "하원", exact: true })).toHaveCount(0);

  const originalUrl = page.url();
  const taskButton = queue.getByRole("button", { name: /다섯시 현장학생.*부교재 화학평형/ });
  await taskButton.click();
  const exactContextWorkbench = page.getByRole("dialog", { name: "다섯시 현장학생 클리닉 워크벤치" });
  await expect(exactContextWorkbench).toContainText("처리할 시간대를 먼저 선택하세요");
  const lockedPlanToggle = exactContextWorkbench.getByRole("button", { name: "시간대 선택 필요" });
  await expect(lockedPlanToggle).toBeDisabled();
  await expect(lockedPlanToggle).toHaveAttribute("aria-pressed", "false");
  await expect(exactContextWorkbench.getByText("오늘 할 일로 선택됨", { exact: true })).toHaveCount(0);
  expect(state.planPayloads).toEqual([]);
  await exactContextWorkbench.getByRole("button", { name: /18:00.*3층 집중석/ }).click();
  await expect(exactContextWorkbench).toContainText("18:00 · 3층 집중석");
  const planToggle = exactContextWorkbench.locator(".clinic-workbench__plan-toggle");
  await exactContextWorkbench.getByRole("button", { name: "오늘 할 일에 추가" }).click();
  await expect.poll(() => state.planPayloads).toEqual([
    { id: 824, planned_clinic_link_ids: [9022] },
  ]);
  expect(state.planPayloads?.some((payload) => payload.id === 822)).toBe(false);
  await expect(planToggle).toBeFocused();
  await expect(exactContextWorkbench.locator(".clinic-workbench__active-panel")).toContainText("부교재 화학평형");
  await exactContextWorkbench.getByRole("button", { name: "하원 처리", exact: true }).click();
  await page.getByRole("dialog", { name: "하원 처리" }).getByLabel("학부모").check();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.checkoutPayloads?.[0]).toEqual({ id: 824, send_to: "parent" });
  await expect(queue.getByText("다섯시 현장학생", { exact: true })).toHaveCount(1);

  await taskButton.click();
  const workbench = page.getByRole("dialog", { name: "다섯시 현장학생 클리닉 워크벤치" });
  await expect(workbench).toContainText("17:00 · 2층 보강실");
  expect(page.url()).toBe(originalUrl);
  await page.keyboard.press("Escape");
  await expect(taskButton).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const mobileScopeRail = page.getByRole("group", { name: "클리닉 운영 범위" });
  const mobileTimeRail = page.getByRole("group", { name: "시간대 필터" });
  await expect(mobileScopeRail.getByRole("button", { name: "현장 3명", exact: true })).toBeVisible();
  await expect(mobileTimeRail.getByRole("button", { name: "16:00 1명", exact: true })).toBeVisible();
  await expect(queue.locator(".clinic-ops__card")).toHaveCount(3);
  expect(
    await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-onsite-multisession-390.png", fullPage: false });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await scheduleTrigger.click();
  const scheduleOverlay = page.getByRole("dialog", { name: "날짜·수업 선택" });
  await expect(scheduleOverlay).toBeVisible();
  expect(await scheduleOverlay.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  expect(await scheduleOverlay.evaluate((element) => element.getBoundingClientRect().width)).toBe(390);
  await page.screenshot({ path: "test-results/admin-clinic-schedule-overlay-390.png", fullPage: false });
  await page.keyboard.press("Escape");
  await expect(scheduleTrigger).toBeFocused();
  await queue.getByRole("button", { name: /다섯시 현장학생.*화학특강 5차시/ }).click();
  await expect(workbench).toBeVisible();
  expect(await workbench.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1366, height: 850 });
  const fourOClockCard = queue.locator(".clinic-ops__card").filter({ hasText: "네시 현장학생" });
  await fourOClockCard.getByRole("button", { name: "하원", exact: true }).click();
  await page.getByRole("dialog", { name: "하원 처리" }).getByLabel("학부모").check();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.checkoutPayloads?.[1]).toEqual({ id: 821, send_to: "parent" });
  await expect(fourOClockCard).toHaveCount(0);
  await expect(page.getByRole("group", { name: "클리닉 운영 범위" }).getByRole("button", { name: "현장 2명", exact: true })).toBeVisible();
});

test("오늘 전체 복수 일정은 유일한 처리 대상을 노출하고 모호한 경우만 시간대 선택을 요구한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [
      {
        id: 825, session: 704, student: 524, student_name: "유일 일정 학생",
        enrollment_id: 1024, session_date: today, session_start_time: "16:00:00",
        session_location: "1층", status: "cancelled", checked_in_at: null, checked_out_at: null,
      },
      {
        id: 826, session: 707, student: 524, student_name: "유일 일정 학생",
        enrollment_id: 1024, session_date: today, session_start_time: "20:00:00",
        session_location: "2층", status: "booked", checked_in_at: null, checked_out_at: null,
      },
      {
        id: 827, session: 704, student: 525, student_name: "취소 일정 학생",
        enrollment_id: 1025, session_date: today, session_start_time: "16:00:00",
        session_location: "1층", status: "cancelled", checked_in_at: null, checked_out_at: null,
      },
      {
        id: 830, session: 706, student: 527, student_name: "거절 일정 학생",
        enrollment_id: 1027, session_date: today, session_start_time: "18:00:00",
        session_location: "3층", status: "rejected", checked_in_at: null, checked_out_at: null,
      },
      {
        id: 828, session: 705, student: 526, student_name: "복수 일정 학생",
        enrollment_id: 1026, session_date: today, session_start_time: "17:00:00",
        session_location: "2층", status: "booked", checked_in_at: null, checked_out_at: null,
      },
      {
        id: 829, session: 706, student: 526, student_name: "복수 일정 학생",
        enrollment_id: 1026, session_date: today, session_start_time: "18:00:00",
        session_location: "3층", status: "booked", checked_in_at: null, checked_out_at: null,
      },
    ],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state, {
    sessions: ["16:00", "17:00", "18:00", "20:00"].map((time, index) => ({
      ...sessions[0], id: 704 + index, date: today, start_time: time + ":00",
      participant_count: state.participants.filter((row) => row.session === 704 + index).length,
    })),
    createPayloads: [], updatePayloads: [],
  });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=day&date=${today}`, { timeout: 45_000 });

  const uniqueRow = page.locator(".clinic-ops__card").filter({ hasText: "유일 일정 학생" });
  await expect(uniqueRow).toBeVisible({ timeout: 45_000 });
  await expect(uniqueRow.getByRole("button", { name: "등원", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /미등원 재촉/ })).toBeVisible();
  await expect(uniqueRow).toContainText("20:00 · 2층");

  const cancelledRow = page.locator(".clinic-ops__card").filter({ hasText: "취소 일정 학생" });
  const timeRail = page.getByRole("group", { name: "시간대 필터" });
  await expect(timeRail.getByRole("button", { name: "전체 시간 2명", exact: true })).toBeVisible();
  await expect(timeRail.getByRole("button", { name: "16:00 0명", exact: true })).toBeVisible();
  await expect(timeRail.getByRole("button", { name: "18:00 1명", exact: true })).toBeVisible();
  const sessionButtons = page.getByRole("complementary", { name: "날짜와 클리닉 수업" });
  await expect(sessionButtons.getByRole("button", { name: /16:00.*0명/ })).toBeVisible();
  const sixOClock = sessionButtons.getByRole("button", { name: /18:00.*1명/ });
  await expect(sixOClock.locator("progress")).toHaveAttribute("aria-label", "처리율 0%");
  await timeRail.getByRole("button", { name: "18:00 1명", exact: true }).click();
  await expect(page).toHaveURL(/session=706/);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(timeRail.getByRole("button", { name: "18:00 1명", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".clinic-ops__card")).toHaveCount(1);
  await timeRail.getByRole("button", { name: "전체 시간 2명", exact: true }).click();
  await expect(page.locator(".clinic-ops__card")).toHaveCount(2);
  await expect(cancelledRow).toHaveCount(0);
  await page.getByRole("button", { name: /취소·거절 이력\s*3/ }).click();
  await expect(page.locator(".clinic-ops__card")).toHaveCount(3);
  await expect(page.locator(".clinic-ops__card").filter({ hasText: "거절 일정 학생" })).toContainText("거절된 일정");
  await expect(cancelledRow).toContainText("취소된 일정이라 출결 처리할 수 없습니다.");
  await expect(cancelledRow.getByRole("button", { name: "등원", exact: true })).toHaveCount(0);
  await expect(cancelledRow.getByLabel("클리닉 진행 상태")).toHaveCount(0);
  await page.locator(".clinic-ops__filters").getByRole("button", { name: /^전체\s*2$/ }).click();

  const ambiguousRow = page.locator(".clinic-ops__card").filter({ hasText: "복수 일정 학생" });
  await expect(ambiguousRow).toContainText("처리할 시간대를 선택하세요.");
  await expect(ambiguousRow.getByRole("button", { name: "등원", exact: true })).toHaveCount(0);
  await ambiguousRow.getByRole("button", { name: /18:00.*3층.*문맥/ }).click();
  const workbench = page.getByRole("dialog", { name: "복수 일정 학생 클리닉 워크벤치" });
  await expect(workbench.getByRole("button", { name: "등원", exact: true })).toBeVisible();
});

test("현장 참가자 pagination loop는 0명으로 숨기지 않고 fail-closed 한다", async ({ page }) => {
  const first = {
    id: 831, session: 704, student: 531, student_name: "루프 첫 학생",
    session_date: today, session_start_time: "16:00:00", session_location: "1층",
    status: "attended", checked_in_at: `${today}T16:01:00+09:00`, checked_out_at: null,
  };
  const second = {
    id: 832, session: 705, student: 532, student_name: "루프 둘째 학생",
    session_date: today, session_start_time: "17:00:00", session_location: "2층",
    status: "attended", checked_in_at: `${today}T17:01:00+09:00`, checked_out_at: null,
  };
  const state: OperationsState = {
    participants: [first, second],
    participantPages: [[first], [second]],
    participantNextByPage: {
      2: `${BASE}/api/v1/clinic/participants/?onsite_date=${today}&page=2`,
    },
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=onsite`, { timeout: 45_000 });

  await expect(page.getByRole("alert")).toContainText("현재 등원중인 학생을 불러오지 못했습니다.");
  await expect(page.getByRole("button", { name: "현장 0명", exact: true })).toHaveCount(0);
  await expect(page.getByText("현장 0명", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "다시 시도", exact: true })).toBeVisible();
});

test("현장 참가자 중복 ID는 일부 명단을 노출하지 않고 fail-closed 한다", async ({ page }) => {
  const duplicate = {
    id: 841, session: 704, student: 541, student_name: "중복 학생",
    session_date: today, session_start_time: "16:00:00", session_location: "1층",
    status: "attended", checked_in_at: `${today}T16:01:00+09:00`, checked_out_at: null,
  };
  const state: OperationsState = {
    participants: [duplicate],
    participantPages: [[duplicate], [duplicate]],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=onsite`, { timeout: 45_000 });

  await expect(page.getByRole("alert")).toContainText("현재 등원중인 학생을 불러오지 못했습니다.");
  await expect(page.getByText("중복 학생", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "현장 0명", exact: true })).toHaveCount(0);
});

test("오늘 전체 참가자 page의 next 누락은 일부 명단을 노출하지 않고 fail-closed 한다", async ({ page }) => {
  const state: OperationsState = {
    participants: [
      {
        id: 844, session: 704, student: 544, student_name: "다음 페이지 누락 학생",
        session_date: today, session_start_time: "16:00:00", session_location: "1층",
        status: "booked", checked_in_at: null, checked_out_at: null,
      },
    ],
    targets: [],
    omitParticipantNext: true,
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=day&date=${today}`, { timeout: 45_000 });

  await expect(page.getByRole("alert")).toContainText("클리닉 학생 목록을 불러오지 못했습니다.", {
    timeout: 60_000,
  });
  await expect(page.getByText("다음 페이지 누락 학생", { exact: true })).toHaveCount(0);
  await expect(page.getByText("학생 0명", { exact: true })).toHaveCount(0);
});

test("현장 응답의 권위 상태가 어긋나면 빈 현장으로 오인하지 않는다", async ({ page }) => {
  const state: OperationsState = {
    returnUnsafeOnsiteRows: true,
    participants: [
      {
        id: 845, session: 704, student: 545, student_name: "체크인 누락 학생",
        session_date: today, session_start_time: "16:00:00", session_location: "1층",
        status: "attended", checked_in_at: null, checked_out_at: null,
      },
    ],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?scope=onsite`, { timeout: 45_000 });

  await expect(page.getByRole("alert")).toContainText("현재 등원중인 학생을 불러오지 못했습니다.");
  await expect(page.getByText("체크인 누락 학생", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "현장 0명", exact: true })).toHaveCount(0);
});

test("현장 조회 취소 뒤 오늘 전체 응답이 지연된 현장 명단으로 덮이지 않는다", async ({ page }) => {
  let releaseOnsite!: () => void;
  const onsiteGate = new Promise<void>((resolve) => {
    releaseOnsite = resolve;
  });
  const state: OperationsState = {
    onsiteParticipantsGate: onsiteGate,
    participants: [
      {
        id: 851, session: 704, student: 551, student_name: "현재 현장 학생",
        session_date: today, session_start_time: "16:00:00", session_location: "1층",
        status: "attended", checked_in_at: `${today}T16:01:00+09:00`, checked_out_at: null,
      },
      {
        id: 852, session: 705, student: 552, student_name: "오늘 예약 학생",
        session_date: today, session_start_time: "17:00:00", session_location: "2층",
        status: "booked", checked_in_at: null, checked_out_at: null,
      },
    ],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/workspace/clinic/operations?scope=onsite`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".clinic-ops__loading")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "오늘 전체", exact: true }).click();
  await expect(page.getByText("현재 현장 학생", { exact: true })).toBeVisible();
  await expect(page.getByText("오늘 예약 학생", { exact: true })).toBeVisible();
  releaseOnsite();
  await expect(page.getByRole("button", { name: "오늘 전체 2명", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await page.locator(".clinic-ops__card").count()).toBe(2);
});

test("클리닉 운영은 최근 할 일과 등원·지각·하원·재촉·결석 후 보충을 함께 처리한다", async ({ page }) => {
  const studentId = 501;
  const state: OperationsState = {
    participants: [
      {
        id: 801, session: 701, student: studentId, student_name: "김다과목",
        enrollment_id: 1001, session_date: saturday, session_title: "토요일 1시 클리닉",
        session_start_time: "13:00:00", session_end_time: "14:30:00",
        session_location: "1층 세미나실", status: "booked", checked_in_at: null,
        checked_out_at: null, completed_at: null, is_late: false,
        preferred_start_time: "13:30:00", preferred_end_time: "14:00:00",
        student_request_memo: "14시 전에 끝내주세요.", staff_memo: "영상 시청 확인 필요",
        planned_clinic_link_ids: [9002],
        lecture_title: "화학특강", lecture_chip_label: "화특",
      },
      {
        id: 802, session: 701, student: 502, student_name: "지각 학생",
        enrollment_id: 1002, session_date: saturday, session_title: "토요일 1시 클리닉",
        session_start_time: "13:00:00", session_location: "1층 세미나실",
        status: "no_show", checked_in_at: null, checked_out_at: null, is_late: false,
      },
      {
        id: 803, session: 701, student: 503, student_name: "재촉 학생",
        enrollment_id: 1003, session_date: saturday, session_title: "토요일 1시 클리닉",
        session_start_time: "13:00:00", session_location: "1층 세미나실",
        status: "booked", checked_in_at: null, checked_out_at: null, is_late: false,
      },
      {
        id: 804, session: 701, student: 504, student_name: "결석 학생",
        enrollment_id: 1004, session_date: saturday, session_title: "토요일 1시 클리닉",
        session_start_time: "13:00:00", session_location: "1층 세미나실",
        status: "booked", checked_in_at: null, checked_out_at: null, is_late: false,
      },
    ],
    targets: [
      {
        enrollment_id: 1001,
        student_id: studentId,
        student_name: "김다과목",
        session_title: "화학특강 4차시",
        reason: "score",
        clinic_reason: "exam",
        exam_score: 35,
        cutline_score: 60,
        clinic_link_id: 9001,
        source_type: "exam",
        max_score: 100,
        source_title: "6주차 확인 시험",
        source_scope: "화학 결합",
        created_at: "2026-08-22T04:00:00Z",
      },
      {
        enrollment_id: 1002,
        student_id: studentId,
        student_name: "김다과목",
        session_title: "통과특강 2차시",
        reason: "score",
        clinic_reason: "homework",
        exam_score: null,
        cutline_score: null,
        homework_score: 2,
        homework_cutline: 4,
        clinic_link_id: 9002,
        source_type: "homework",
        max_score: 5,
        source_title: "7주차 오답 과제",
        source_scope: "산화 환원",
        created_at: "2026-08-22T04:05:00Z",
      },
      {
        enrollment_id: 1001,
        student_id: studentId,
        student_name: "김다과목",
        session_title: "화학특강 8차시",
        lecture_title: "화학특강",
        reason: "score",
        clinic_reason: "homework",
        homework_score: null,
        clinic_link_id: null,
        homework_assignment_id: 83003,
        submission_state: "awaiting_review",
        session_id: 703,
        source_type: "homework",
        source_id: 3003,
        source_title: "8주차 산화수 확인 과제",
        created_at: "2026-08-22T04:10:00Z",
      },
      {
        enrollment_id: 1002,
        student_id: 502,
        student_name: "지각 학생",
        session_title: "화학특강 8차시",
        lecture_title: "화학특강",
        reason: "missing",
        meta_status: "NOT_SUBMITTED",
        clinic_reason: "exam",
        clinic_link_id: null,
        session_id: 703,
        source_type: "exam",
        source_id: 4004,
        exam_id: 4004,
        source_title: "8주차 산화수 확인 시험",
        created_at: "2026-08-22T04:12:00Z",
      },
    ],
    statusPayloads: [],
    staffMemoPayloads: [],
    checkoutPayloads: [],
    reminderPayloads: [],
    bookingPayloads: [],
    planPayloads: [],
    resolutionPayloads: [],
    waiverPayloads: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const studentCard = page.locator(".clinic-ops__card").filter({ hasText: "김다과목" });
  await expect(studentCard).toBeVisible({ timeout: 20_000 });
  await expect(studentCard.locator(".clinic-ops__task-chip")).toHaveCount(3);
  await expect(studentCard.locator(".clinic-ops__task-kind")).toHaveText(["과제", "과제", "시험"]);
  const taskCardBoxes = await studentCard.locator(".clinic-ops__task-chip").evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect();
      return { width: box.width, height: box.height };
    }),
  );
  expect(taskCardBoxes.every((box) => box.width >= 132 && box.height >= 40)).toBe(true);
  expect((await studentCard.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(118);
  expect(await studentCard.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(studentCard.getByRole("spinbutton")).toHaveCount(0);
  await expect(studentCard).toContainText("오늘 1 / 미완료 3");
  await expect(studentCard).toContainText("6주차 확인 시험");
  await expect(studentCard).toContainText("7주차 오답 과제");
  await expect(studentCard).toContainText("8주차 산화수 확인 과제");
  await studentCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-clinic-operations-queue-1366.png", fullPage: false });
  await expect(studentCard.locator(".clinic-ops__reason-title")).toHaveText([
    "8주차 산화수 확인 과제",
    "7주차 오답 과제",
    "6주차 확인 시험",
  ]);

  const originalUrl = page.url();
  const olderTargetButton = studentCard.getByRole("button", { name: /김다과목.*6주차 확인 시험/ });
  await olderTargetButton.click();
  const workbench = page.getByRole("dialog", { name: "김다과목 클리닉 워크벤치" });
  await expect(workbench).toBeVisible();
  await expect(workbench.getByRole("heading", { name: "김다과목 작업대" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  expect(await workbench.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await expect(workbench.locator(".clinic-workbench__item-switcher")).toHaveCSS("min-height", "45px");
  await expect(workbench.getByRole("tab", { name: /6주차 확인 시험/ })).toBeVisible();
  await expect(workbench.locator(".clinic-workbench__active-panel")).toContainText("6주차 확인 시험");
  await expect(workbench.locator(".clinic-workbench__active-panel")).not.toContainText("7주차 오답 과제");
  await expect(workbench).toContainText("희망 13:30–14:00 · 14시 전에 끝내주세요.");
  const staffMemo = workbench.getByLabel("교직원 인수인계 메모");
  await expect(staffMemo).toHaveValue("영상 시청 확인 필요");
  await staffMemo.fill("영상 시청 후 오답 확인");
  await workbench.getByRole("button", { name: "인수인계 메모 저장" }).click();
  const savedToast = page.locator(".ant-message-notice").filter({
    hasText: "교직원 인수인계 메모를 저장했습니다.",
  });
  await expect(savedToast).toHaveCSS("pointer-events", "none");
  await expect.poll(() => state.staffMemoPayloads).toEqual([{
    id: 801,
    staff_memo: "영상 시청 후 오답 확인",
  }]);
  expect(state.participants[0].student_request_memo).toBe("14시 전에 끝내주세요.");
  expect(page.url()).toBe(originalUrl);
  await page.screenshot({ path: "test-results/admin-clinic-operations-workbench-1366.png", fullPage: false });

  await workbench.getByRole("button", { name: "오늘 할 일에 추가" }).click();
  await expect.poll(() => state.planPayloads?.[0]).toEqual({
    id: 801,
    planned_clinic_link_ids: [9001, 9002],
  });
  await expect(workbench).toContainText("오늘 할 일 2 / 전체 미완료 3");

  state.rejectNextPlan = true;
  await workbench.getByRole("button", { name: "오늘 할 일에서 빼기" }).click();
  await expect.poll(() => state.planPayloads?.[1]).toEqual({
    id: 801,
    planned_clinic_link_ids: [9002],
  });
  await expect(workbench).toContainText("오늘 할 일 2 / 전체 미완료 3");
  await expect(workbench.getByRole("button", { name: "오늘 할 일에서 빼기" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(workbench).toHaveCount(0);
  await expect(olderTargetButton).toBeFocused();

  const submittedHomeworkButton = studentCard.getByRole("button", { name: /김다과목.*8주차 산화수 확인 과제/ });
  await submittedHomeworkButton.click();
  await expect(workbench.locator(".clinic-workbench__active-panel")).toContainText("8주차 산화수 확인 과제");
  await expect(workbench.locator(".clinic-workbench__active-panel")).toContainText("화학특강 8차시");
  await expect(workbench.locator(".clinic-workbench__active-panel")).toContainText("제출 확인 대기");
  await workbench.getByRole("button", { name: "오늘 할 일에 추가" }).click();
  await expect.poll(() => state.planPayloads?.at(-1)).toEqual({
    id: 801, planned_clinic_link_ids: [9001, 9002], homework_assignment_id: 83003,
  });
  await expect(workbench.getByRole("button", { name: "오늘 할 일에서 빼기" })).toBeFocused();
  await workbench.getByRole("button", { name: "제출 확인·완료", exact: true }).click();
  const completionDialog = page.getByRole("dialog", { name: "과제 제출 확인·완료" });
  await completionDialog.getByPlaceholder(/문자 제출/).fill("문자로 제출 확인");
  await completionDialog.getByRole("button", { name: "제출 확인하고 완료", exact: true }).click();
  await expect.poll(() => state.resolutionPayloads?.[0]).toEqual({
    enrollment_id: 1001,
    source_type: "homework",
    source_id: 3003,
    homework_assignment_id: 83003,
    completed: true,
    note: "문자로 제출 확인",
  });
  await expect(studentCard.locator(".clinic-ops__task-chip")).toHaveCount(2);
  await expect(studentCard).not.toContainText("8주차 산화수 확인 과제");
  await page.keyboard.press("Escape");

  const missingExamCard = page.locator(".clinic-ops__card").filter({ hasText: "지각 학생" });
  await missingExamCard.getByRole("button", { name: /지각 학생.*8주차 산화수 확인 시험/ }).click();
  const examWorkbench = page.getByRole("dialog", { name: "지각 학생 클리닉 워크벤치" });
  await expect(examWorkbench.locator(".clinic-workbench__active-panel")).toContainText("8주차 산화수 확인 시험");
  await expect(examWorkbench.getByRole("button", { name: "수동 통과" })).toHaveCount(0);
  await expect(examWorkbench.getByRole("button", { name: "제출 확인·완료", exact: true })).toHaveCount(0);
  await expect(examWorkbench.getByRole("spinbutton", { name: "시험 점수" })).toHaveValue("");
  await expect(examWorkbench.getByRole("button", { name: "점수 저장", exact: true })).toBeDisabled();
  await expect(examWorkbench.getByRole("button", { name: "면제" })).toBeVisible();
  await expect(examWorkbench.getByRole("button", { name: "다음 차수 이월" })).toHaveCount(0);
  await examWorkbench.getByRole("button", { name: "면제" }).click();
  const examWaiverDialog = page.getByRole("dialog", { name: "시험 미응시 면제" });
  await examWaiverDialog.getByPlaceholder(/이전 수업 결석/).fill("결석 확인 면제");
  await examWaiverDialog.getByRole("button", { name: "사유 남기고 면제" }).click();
  await expect.poll(() => state.waiverPayloads).toEqual([{
    session_id: 703,
    enrollment_id: 1002,
    exam_id: 4004,
    memo: "결석 확인 면제",
  }]);
  await expect.poll(() => state.targetRequests ?? 0).toBeGreaterThan(1);
  await expect.poll(() => state.participantRequests ?? 0).toBeGreaterThan(1);
  await expect(examWorkbench.getByText("자율 학습 참여", { exact: true })).toBeVisible();
  await expect(examWorkbench.getByRole("button", { name: "면제" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await expect(studentCard.getByRole("button", { name: "하원", exact: true })).toBeEnabled();
  await expect(studentCard.getByRole("button", { name: "하원", exact: true })).toHaveAttribute(
    "title",
    "등원 기록을 만들지 않고 하원 시각만 남깁니다.",
  );
  const rosterNames = page.locator(".clinic-ops__queue .clinic-ops__card-name");
  await expect(rosterNames).toHaveCount(4);
  const originalOrder = await rosterNames.allTextContents();
  await studentCard.getByRole("button", { name: "등원", exact: true }).click();
  await page.getByRole("dialog", { name: "등원 처리" }).getByLabel("둘 다").check();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.statusPayloads?.[0]).toEqual({
    id: 801, status: "attended", is_late: false, send_to: "both",
  });
  await expect(studentCard.getByRole("button", { name: "하원", exact: true })).toBeEnabled();
  await expect(studentCard.locator(".clinic-ops__status-badge")).toHaveText("등원");
  await expect(rosterNames).toHaveText(originalOrder);
  await studentCard.getByRole("button", { name: "하원", exact: true }).click();
  await page.getByRole("dialog", { name: "하원 처리" }).getByLabel("학부모").check();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.checkoutPayloads?.[0]).toEqual({ id: 801, send_to: "parent" });
  await expect(studentCard).toContainText("하원 완료");
  await expect(rosterNames).toHaveText(originalOrder);

  const lateCard = page.locator(".clinic-ops__card").filter({ hasText: "지각 학생" });
  await lateCard.getByRole("button", { name: "지각 등원", exact: true }).click();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.statusPayloads?.[1]).toMatchObject({
    id: 802, status: "attended", is_late: true,
  });
  const reminderCard = page.locator(".clinic-ops__card").filter({ hasText: "재촉 학생" });
  await reminderCard.press("Enter");
  const reminderWorkbench = page.getByRole("dialog", { name: "재촉 학생 클리닉 워크벤치" });
  await reminderWorkbench.getByRole("button", { name: "개별 재촉", exact: true }).click();
  const reminderDialog = page.getByRole("dialog", { name: "등원 재촉" });
  await expect(page.locator(".ant-message")).toHaveCSS("pointer-events", "none");
  await reminderDialog.getByLabel("반복 발송").check();
  await reminderDialog.getByLabel("반복 간격(분)").fill("60");
  await reminderDialog.getByLabel("반복 종료").fill("21:00");
  await page.keyboard.press("Enter");
  await expect.poll(() => state.reminderPayloads?.[0]).toMatchObject({
    id: 803, mode: "repeat", interval_minutes: 60, repeat_until: "2026-08-29T21:00:00+09:00",
  });
  await reminderWorkbench.getByRole("button", { name: "작업대 닫기" }).click();

  const absentCard = page.locator(".clinic-ops__card").filter({ hasText: "결석 학생" });
  await absentCard.getByRole("button", { name: "결석", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "결석 확인" })).toHaveCount(0);
  await absentCard.getByRole("button", { name: "결석", exact: true }).click();
  await page.keyboard.press("Enter");
  const reschedule = page.getByRole("dialog", { name: "보충 일정 정하기" });
  await reschedule.getByLabel("이동할 일정").selectOption("702");
  await reschedule.getByRole("button", { name: "일정 이동" }).click();
  await expect.poll(() => state.bookingPayloads?.[0]).toMatchObject({
    id: 804, new_session_id: 702,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
  await expect(page.getByRole("button", { name: /^일정 / })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".clinic-operations-shell__sidebar")).toBeHidden();
  await studentCard.scrollIntoViewIfNeeded();
  await expect(studentCard.locator(".clinic-ops__task-chip")).toHaveCount(2);
  await expect(studentCard).toContainText("오늘 2 / 미완료 2");
  expect(await studentCard.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(
    await studentCard.locator(".clinic-ops__task-chip").evaluateAll((cards) =>
      cards.every((card) => card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight),
    ),
  ).toBe(true);
  await expect(studentCard).toContainText("6주차 확인 시험");
  await expect(studentCard).toContainText("7주차 오답 과제");
  const clinicTabs = page.locator(".clinic-domain-layout .domain-header__tabs-wrap .ds-tab");
  const tabBoxes = await clinicTabs.evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect().top));
  expect(Math.max(...tabBoxes) - Math.min(...tabBoxes)).toBeLessThan(2);
  expect(
    await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-operations-queue-390.png", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const mobileTargetButton = studentCard.getByRole("button", { name: /김다과목.*6주차 확인 시험/ });
  await mobileTargetButton.click();
  await expect(workbench).toBeVisible();
  await expect(workbench).toContainText("희망 13:30–14:00 · 14시 전에 끝내주세요.");
  expect(await workbench.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  const mobileItemSwitcherBox = await workbench.locator(".clinic-workbench__item-switcher").boundingBox();
  const mobileActiveSectionBox = await workbench
    .locator(".clinic-workbench__item-switcher + .clinic-ops__drawer-section")
    .boundingBox();
  expect(mobileItemSwitcherBox).not.toBeNull();
  expect(mobileActiveSectionBox).not.toBeNull();
  expect(mobileItemSwitcherBox!.y + mobileItemSwitcherBox!.height)
    .toBeLessThanOrEqual(mobileActiveSectionBox!.y);
  await page.screenshot({ path: "test-results/admin-clinic-operations-workbench-390.png", fullPage: false });
});

test("긴 미완료 목록은 학생 행을 자르지 않고 전체 작업대로 이어진다", async ({ page }) => {
  const state: OperationsState = {
    participants: [{
      id: 851,
      session: 701,
      student: 551,
      student_name: "긴목록 학생",
      enrollment_id: 1051,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      planned_clinic_link_ids: [9151],
    }],
    targets: Array.from({ length: 6 }, (_, index) => ({
      enrollment_id: 1051,
      student_id: 551,
      student_name: "긴목록 학생",
      session_title: index < 2 ? "화학특강 - 산화와 환원 (A반)" : index < 4 ? "화학특강 - 2차시" : "물리특강 - 2차시",
      session_label: index < 2 ? "1차시 · 산화와 환원 (A반)" : "2차시",
      lecture_title: index < 4 ? "화학특강" : "물리특강",
      source_title: index % 2 === 0 ? "본문" : `${index + 1}번째 매우 긴 산화 환원과 화학 평형 확인 시험`,
      reason: "score",
      clinic_reason: index % 2 === 0 ? "homework" : "exam",
      homework_score: index % 2 === 0 ? 2 : null,
      homework_cutline: index % 2 === 0 ? 4 : null,
      exam_score: index % 2 === 1 ? 35 : null,
      cutline_score: index % 2 === 1 ? 60 : null,
      clinic_link_id: 9151 + index,
      source_type: index % 2 === 0 ? "homework" : "exam",
      source_id: 5151 + index,
      session_id: 710 + Math.floor(index / 2),
      max_score: 100,
      created_at: `2026-08-22T04:0${index}:00Z`,
    })),
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`, {
    timeout: 45_000,
  });

  const card = page.locator(".clinic-ops__card").filter({ hasText: "긴목록 학생" });
  await expect(card.locator(".clinic-ops__task-chip")).toHaveCount(6);
  const groups = card.getByRole("group", { name: "긴목록 학생 미완료 항목" });
  const firstLesson = "1차시 · 산화와 환원 (A반) · 화학특강";
  const secondLesson = "2차시 · 화학특강";
  for (const lesson of [firstLesson, secondLesson, "2차시 · 물리특강"]) {
    const lessonGroup = groups.getByRole("group", { name: lesson, exact: true });
    await expect(lessonGroup.getByText(lesson, { exact: true })).toBeVisible();
    await expect(lessonGroup.getByRole("button")).toHaveCount(2);
  }
  await expect(card).not.toContainText("+2");
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-clinic-long-queue-1366.png", fullPage: false });
  expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(
    await card.locator(".clinic-ops__task-chip").evaluateAll((cards) =>
      cards.every((item) => item.scrollWidth <= item.clientWidth && item.scrollHeight <= item.clientHeight),
    ),
  ).toBe(true);

  const firstHomework = groups.getByRole("group", { name: firstLesson, exact: true })
    .getByRole("button", { name: /과제 본문/ });
  await firstHomework.click();
  const workbench = page.getByRole("dialog", { name: "긴목록 학생 클리닉 워크벤치" });
  const activeTask = workbench.locator(".clinic-workbench__active-panel");
  await expect(activeTask).toContainText(firstLesson);
  const secondHomework = workbench.getByRole("tab", { name: /^2차시 · 화학특강.*본문/ });
  await secondHomework.click();
  await expect(secondHomework).toHaveAttribute("aria-selected", "true");
  await expect(activeTask).toContainText(secondLesson);
  expect(
    await workbench.locator(".clinic-workbench__item-switcher").evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1920, height: 1080 });
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/admin-clinic-long-queue-1920.png", fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card.locator(".clinic-ops__task-chip")).toHaveCount(6);
  await expect(firstHomework).toBeVisible();
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "긴목록 학생 학생 작업대 열기" })).toBeVisible();
  await page.screenshot({ path: "test-results/admin-clinic-long-queue-390.png", fullPage: false });
  await firstHomework.click();
  await expect(workbench).toBeVisible();
  await expect(activeTask).toContainText(firstLesson);
});

test("학생별 1·2·3·4·5개 할 일은 고정 폭 카드와 모바일 한 열로 모두 보인다", async ({ page }) => {
  const participantRows = Array.from({ length: 5 }, (_, index) => ({
    id: 960 + index,
    session: 701,
    student: 660 + index,
    student_name: `할일${index + 1}개 학생`,
    enrollment_id: 1260 + index,
    session_date: saturday,
    session_title: "토요일 1시 클리닉",
    session_start_time: "13:00:00",
    session_location: "1층 세미나실",
    status: "booked",
    checked_in_at: null,
    checked_out_at: null,
  }));
  const targetRows = participantRows.flatMap((participant, participantIndex) =>
    Array.from({ length: participantIndex + 1 }, (_, targetIndex) => ({
      enrollment_id: participant.enrollment_id,
      student_id: participant.student,
      student_name: participant.student_name,
      session_title: `물리 ${targetIndex + 1}차시`,
      source_title: `${targetIndex + 1}번 긴 파동과 역학 확인 과제`,
      reason: "score",
      clinic_reason: targetIndex % 2 === 0 ? "homework" : "exam",
      clinic_link_id: 9900 + participantIndex * 10 + targetIndex,
      source_type: targetIndex % 2 === 0 ? "homework" : "exam",
      source_id: 8800 + participantIndex * 10 + targetIndex,
      created_at: `2026-08-22T04:${String(targetIndex).padStart(2, "0")}:00Z`,
    })),
  );

  await seed(page);
  await installApi(page, undefined, { participants: participantRows, targets: targetRows });
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`, { timeout: 45_000 });

  for (let count = 1; count <= 5; count += 1) {
    const card = page.locator(".clinic-ops__card").filter({ hasText: `할일${count}개 학생` });
    const tasks = card.locator(".clinic-ops__task-chip");
    await expect(tasks).toHaveCount(count);
    const boxes = await tasks.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().width));
    expect(boxes.every((width) => width >= 180 && width <= 222)).toBe(true);
    await expect(card.getByRole("button", { name: new RegExp(`${count}번 긴 파동과 역학 확인 과제`) }))
      .toHaveAttribute("title", new RegExp(`${count}번 긴 파동과 역학 확인 과제`));
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const fiveTaskCard = page.locator(".clinic-ops__card").filter({ hasText: "할일5개 학생" });
  await expect(fiveTaskCard).toBeVisible();
  await expect(fiveTaskCard.locator(".clinic-ops__task-chip")).toHaveCount(5);
  await fiveTaskCard.scrollIntoViewIfNeeded();
  const mobileBoxes = await fiveTaskCard.locator(".clinic-ops__task-chip").evaluateAll((items) =>
    items.map((item) => ({ width: item.getBoundingClientRect().width, top: item.getBoundingClientRect().top })),
  );
  expect(new Set(mobileBoxes.map((box) => Math.round(box.width))).size).toBe(1);
  expect(new Set(mobileBoxes.map((box) => Math.round(box.top))).size).toBe(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("클리닉 상태 저장과 알림톡 요청의 부분 실패를 성공으로 숨기지 않는다", async ({ page }) => {
  const state: OperationsState = {
    participants: [{
      id: 901,
      session: 701,
      student: 601,
      student_name: "하원 알림 실패",
      enrollment_id: 1101,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "attended",
      checked_in_at: `${saturday}T13:00:00+09:00`,
      checked_out_at: null,
      completed_at: null,
    }, {
      id: 902,
      session: 701,
      student: 602,
      student_name: "완료 알림 실패",
      enrollment_id: 1102,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "attended",
      checked_in_at: `${saturday}T13:05:00+09:00`,
      checked_out_at: null,
      completed_at: null,
    }, {
      id: 903,
      session: 701,
      student: 603,
      student_name: "재촉 부분 성공",
      enrollment_id: 1103,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      completed_at: null,
    }, {
      id: 904,
      session: 701,
      student: 604,
      student_name: "상태 저장 실패",
      enrollment_id: 1104,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_location: "1층 세미나실",
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      completed_at: null,
    }],
    targets: [],
    statusPayloads: [],
    checkoutPayloads: [],
    reminderPayloads: [],
    completionPayloads: [],
    statusNotifications: {
      903: { requested: 0, failed: 1, send_to: "parent" },
    },
    statusFailures: [904],
    checkoutNotification: { requested: 0, failed: 1, send_to: "parent" },
    completeNotification: { requested: 0, failed: 1, send_to: "parent" },
    reminderResponses: [{
      status: 503,
      body: { status: "failed", sent: 0, scheduled: 0, skipped: 1, detail: "승인된 재촉 양식이 없습니다." },
    }, {
      body: { ok: true, status: "ok", sent: 1, scheduled: 0, skipped: 1 },
    }],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(
    page,
    `${BASE}/workspace/clinic/operations?date=${saturday}&session=701`,
    { timeout: 45_000 },
  );

  const checkoutCard = page.locator(".clinic-ops__card").filter({ hasText: "하원 알림 실패" });
  await checkoutCard.getByRole("button", { name: "하원", exact: true }).click();
  await page.getByRole("dialog", { name: "하원 처리" }).getByLabel("학부모").check();
  await page.keyboard.press("Enter");
  await expect.poll(() => state.checkoutPayloads).toEqual([{ id: 901, send_to: "parent" }]);
  await expect(page.getByText(/하원 처리 완료 상태는 저장됐지만 알림톡 요청 0건 완료, 1건 실패/)).toBeVisible();

  const reminderCard = page.locator(".clinic-ops__card").filter({ hasText: "재촉 부분 성공" });
  await reminderCard.press("Enter");
  const reminderWorkbench = page.getByRole("dialog", { name: "재촉 부분 성공 클리닉 워크벤치" });
  await reminderWorkbench.getByRole("button", { name: "개별 재촉", exact: true }).click();
  const reminderDialog = page.getByRole("dialog", { name: "등원 재촉" });
  await reminderDialog.getByRole("button", { name: "재촉 발송" }).click();
  await expect(page.getByText("승인된 재촉 양식이 없습니다.", { exact: true })).toBeVisible();
  await expect(reminderDialog).toBeVisible();
  await reminderDialog.getByRole("button", { name: "재촉 발송" }).click();
  await expect(reminderDialog).toHaveCount(0);
  await expect(page.getByText(/재촉 알림톡 요청 1건 완료, 1건 제외/)).toBeVisible();
  await reminderWorkbench.getByRole("button", { name: "작업대 닫기" }).click();

  await page.getByRole("button", { name: "전체 출석 체크 (2명)", exact: true }).click();
  await page.getByRole("button", { name: "알림톡 요청 (2명)", exact: true }).click();
  await expect.poll(() => state.statusPayloads?.[0]).toMatchObject({ id: 903, status: "attended" });
  await expect(page.getByText(/1명 처리 완료, 1명 상태 저장 실패 · 알림톡 요청 0건 완료, 1건 실패/)).toBeVisible();
  await expect(page.getByText(/발송 완료/)).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const completeCard = page.locator(".clinic-ops__card").filter({ hasText: "완료 알림 실패" });
  await completeCard.click();
  const workbench = page.getByRole("dialog", { name: "완료 알림 실패 클리닉 워크벤치" });
  await workbench.getByRole("button", { name: "세션 처리 완료", exact: true }).click();
  await expect.poll(() => state.completionPayloads).toEqual([902]);
  await expect(page.getByText(/세션 처리 완료 상태는 저장됐지만 알림톡 요청 0건 완료, 1건 실패/)).toBeVisible();
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("클리닉 운영은 참가자 로딩 중 0명을 확정값처럼 표시하지 않는다", async ({ page }) => {
  let releaseParticipants!: () => void;
  const participantsGate = new Promise<void>((resolve) => {
    releaseParticipants = resolve;
  });
  const state: OperationsState = {
    participantsGate,
    participants: [{
      id: 811,
      session: 701,
      student: 511,
      student_name: "로딩 확인 학생",
      enrollment_id: 1011,
      session_date: saturday,
      status: "booked",
      checked_in_at: null,
      checked_out_at: null,
      completed_at: null,
    }],
    targets: [],
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(`${BASE}/workspace/clinic/operations?date=${saturday}&session=701`, {
    waitUntil: "domcontentloaded",
  });

  await expect(page.locator(".clinic-ops__loading")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".clinic-ops__filters")).toHaveCount(0);
  await expect(page.getByText("전체 0", { exact: true })).toHaveCount(0);

  releaseParticipants();
  await expect(page.getByText("로딩 확인 학생", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("운영 화면에서 대상 조회 실패를 재시도하고 문자 제출 과제를 완료한다", async ({ page }) => {
  const studentId = 502;
  let releaseTargets: (() => void) | undefined;
  const targetGate = new Promise<void>((resolve) => {
    releaseTargets = resolve;
  });
  const state: OperationsState = {
    participants: [{
      id: 802,
      session: 701,
      student: studentId,
      student_name: "현장제출 학생",
      enrollment_id: 1003,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_end_time: "14:30:00",
      session_location: "1층 세미나실",
      status: "attended",
      lecture_title: "중1 수학",
      clinic_reason: "homework",
    }, {
      id: 803,
      session: 701,
      student: 503,
      student_name: "식별자누락 학생",
      enrollment_id: 1004,
      session_date: saturday,
      session_title: "토요일 1시 클리닉",
      session_start_time: "13:00:00",
      session_end_time: "14:30:00",
      session_location: "1층 세미나실",
      status: "attended",
      lecture_title: "중1 수학",
      clinic_reason: "homework",
    }],
    targets: [{
      enrollment_id: 1003,
      student_id: studentId,
      student_name: "현장제출 학생",
      session_title: "중1 수학 4차시",
      reason: "missing",
      clinic_reason: "homework",
      homework_score: null,
      homework_cutline: 8,
      clinic_link_id: 9003,
      session_id: 703,
      source_type: "homework",
      source_id: 803,
      source_title: "연산 숙제 12쪽",
      max_score: 10,
      created_at: "2026-08-23T15:30:00+09:00",
    }, {
      enrollment_id: 1004,
      student_id: 503,
      student_name: "식별자누락 학생",
      session_title: "중1 수학 4차시",
      reason: "missing",
      clinic_reason: "homework",
      homework_score: null,
      homework_cutline: 8,
      clinic_link_id: 9004,
      session_id: 703,
      source_type: "homework",
      source_id: 0,
      source_title: "식별자 없는 과제",
      max_score: 10,
      created_at: "2026-08-23T15:30:00+09:00",
    }],
    failTargets: true,
    targetGate,
    targetRequests: 0,
    participantRequests: 0,
    resolutionPayloads: [],
    persistHomeworkTargetReadbacks: 1,
  };

  await seed(page);
  await installApi(page, undefined, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(`${BASE}/workspace/clinic/operations?date=${saturday}&session=701`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  const studentCard = page.locator(".clinic-ops__card").filter({ hasText: "현장제출 학생" });
  await expect(page.getByRole("status").filter({ hasText: "클리닉 과제 정보를 불러오는 중입니다" })).toBeVisible();
  await expect(page.getByText("자율 학습 참여", { exact: true })).toHaveCount(0);
  await studentCard.click();
  const drawer = page.getByRole("dialog", { name: "현장제출 학생 클리닉 워크벤치" });
  await expect(drawer.getByRole("status").filter({ hasText: "클리닉 과제 정보를 불러오는 중입니다" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "클리닉 과제 정보를 불러오는 중입니다" })).toHaveCount(2);
  await expect(drawer.getByText("자율 학습 참여", { exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "클리닉 완료", exact: true })).toHaveCount(0);
  releaseTargets?.();
  await expect(page.getByRole("alert").filter({ hasText: "클리닉 과제 정보를 불러오지 못했습니다" })).toHaveCount(2);
  await expect(page.getByText("자율 학습 참여", { exact: true })).toHaveCount(0);
  const drawerAlert = drawer.getByRole("alert").filter({ hasText: "클리닉 과제 정보를 불러오지 못했습니다" });
  const workspaceAlert = page.locator(
    ".clinic-operations-shell__content > div > .clinic-ops__target-query-state--error",
  )
    .filter({ hasText: "클리닉 과제 정보를 불러오지 못했습니다" });
  await expect(drawerAlert).toBeVisible();
  await expect(workspaceAlert).toBeVisible();
  await expect(drawer.getByText("자율 학습 참여", { exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "클리닉 완료", exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(drawer).toBeVisible();
  await expect(drawerAlert).toBeVisible();
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(workspaceAlert).toBeVisible();
  await expect(studentCard.getByText("자율 학습 참여", { exact: true })).toHaveCount(0);
  await expect(studentCard.getByRole("button", { name: "클리닉 완료", exact: true })).toHaveCount(0);
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 1366, height: 850 });
  await studentCard.click();
  await expect(drawerAlert).toBeVisible();
  state.failTargets = false;
  await drawerAlert.getByRole("button", { name: "다시 시도", exact: true }).click();

  await expect(studentCard).toContainText("연산 숙제 12쪽");
  await expect(drawer).toContainText("중1 수학 4차시");
  const invalidCard = page.locator(".clinic-ops__card").filter({ hasText: "식별자누락 학생" });
  await expect(invalidCard).toContainText("식별자 없는 과제");
  await expect(invalidCard.getByRole("button", { name: "제출 확인·완료", exact: true })).toHaveCount(0);
  await drawer.getByRole("button", { name: "제출 확인·완료", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "과제 제출 확인·완료" });
  const submit = dialog.getByRole("button", { name: "제출 확인하고 완료", exact: true });
  await dialog.getByPlaceholder(/문자 제출/).fill("현");
  await expect(submit).toBeDisabled();
  await dialog.getByPlaceholder(/문자 제출/).fill("현장 제출 확인");
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page.getByText("완료 상태를 다시 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", { exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(drawer.getByRole("button", { name: "제출 확인·완료", exact: true })).toBeVisible();
  await submit.click();

  const expectedResolution = {
    enrollment_id: 1003,
    source_type: "homework",
    source_id: 803,
    completed: true,
    note: "현장 제출 확인",
  };
  await expect.poll(() => state.resolutionPayloads).toEqual([
    expectedResolution,
    expectedResolution,
  ]);
  await expect.poll(() => state.targetRequests ?? 0).toBeGreaterThan(1);
  await expect.poll(() => state.participantRequests ?? 0).toBeGreaterThan(1);
  await expect(studentCard.getByRole("button", { name: "제출 확인·완료", exact: true })).toHaveCount(0);
  await expect(studentCard).not.toContainText("과제 미통과");
  await expect(studentCard).toContainText("자율 학습 참여");
  await expect(drawer.getByRole("button", { name: "제출 확인·완료", exact: true })).toHaveCount(0);
  await expect(drawer).toContainText("자율 학습 참여");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(studentCard).not.toContainText("과제 미통과");
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("오늘 요약에서 일정과 통합 운영 화면으로 이동하고 전환 상태를 새로고침 후 유지한다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/home`, { timeout: 45_000 });

  await expect(page.getByRole("heading", { name: "오늘 한눈에" })).toBeVisible();
  await expect(page.getByRole("button", { name: /오늘 운영/ })).toBeVisible();
  await page.getByRole("button", { name: /일정 배정/ }).click();
  await expect(page.getByRole("grid", { name: /클리닉 예약 일정/ })).toBeVisible();
  await page.goto(`${BASE}/workspace/clinic/home`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /미통과 처리/ }).click();
  const switcher = page.getByRole("navigation", { name: "클리닉 운영 화면" });
  await expect(switcher.getByRole("button", { name: "미통과 처리 · 전체 기간" }))
    .toHaveAttribute("aria-current", "page");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(switcher.getByRole("button", { name: "미통과 처리 · 전체 기간" }))
    .toHaveAttribute("aria-current", "page");
  await switcher.getByRole("button", { name: "예약·출석" }).click();
  await expect(page.getByRole("heading", { name: "클리닉 진행" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("관리자가 패스카드 3색을 확인하고 학생 화면에 적용한다", async ({ page }) => {
  const state: PasscardSettingsState = { payloads: [] };
  await seed(page);
  await installApi(page, state);
  await page.setViewportSize({ width: 1366, height: 850 });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/settings`, { timeout: 45_000 });

  await expect(page.getByRole("heading", { name: "클리닉 패스카드" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "학생 화면 예시" })).toBeVisible();
  await page.getByRole("button", { name: "예약 완료" }).click();
  await expect(page.getByText("예약완료", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "승인 대기" }).click();
  await expect(page.getByText("클리닉 대상 · 승인 대기" )).toBeVisible();
  await page.getByRole("button", { name: "예약 필요" }).click();
  await expect(page.getByText("과락 요소 있음")).toBeVisible();
  await page.getByRole("button", { name: "합격", exact: true }).click();
  await expect(page.getByText("합격자", { exact: true })).toBeVisible();
  await expect(page.getByLabel("패스카드 색상 1")).toHaveValue("#ef4444");
  await page.getByLabel("패스카드 색상 1").fill("#112233");
  await page.getByRole("button", { name: "학생 화면에 적용" }).click();

  await expect.poll(() => state.payloads).toEqual([{
    colors: ["#112233", "#3b82f6", "#22c55e"],
    use_daily_random: false,
  }]);
  await page.screenshot({ path: "test-results/admin-clinic-passcard-1366.png", fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "클리닉 패스카드" })).toBeVisible();
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/admin-clinic-passcard-390.png", fullPage: true });
});

test("선생님 모바일 메뉴에서 패스카드 색상 리모컨을 연다", async ({ page }) => {
  await seed(page);
  await installApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${BASE}/workspace/mobile/clinic/remote`, { timeout: 45_000 });

  await expect(page.getByRole("heading", { name: "패스카드 색상" })).toBeVisible();
  await expect(page.getByText("합격", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "색상 1 변경" })).toBeVisible();
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: "test-results/teacher-clinic-passcard-390.png", fullPage: true });
});

for (const width of [1366, 390]) {
  test(`전날 진행 중인 자유지정 클리닉에 학생을 직접 추가하고 실제 날짜를 재조회한다 (${width}px)`, async ({ page }, testInfo) => {
    const operatingDate = "2026-08-31";
    const actualDate = "2026-09-01";
    const rangeSession = { ...sessions[2], date: operatingDate, start_time: "23:00:00", end_time: "01:00:00", end_date: actualDate, duration_minutes: 120, booking_mode: "time_range", booking_interval_minutes: 30, booking_max_stay_minutes: 120 };
    const state: OperationsState = {
      participants: [], participantBulkPayloads: [], participantRequestQueries: [],
      targets: [{ enrollment_id: 1301, student_id: 601, student_name: "심야 학생", clinic_reason: "exam", reason: "score", clinic_link_id: 8901, session_id: 3201, source_type: "exam", source_id: 4201 }],
      availabilityBySession: { 702: {
        booking_mode: "time_range", interval_minutes: 30, max_stay_minutes: 120,
        window: { start_time: "23:00", end_time: "01:00", start_date: operatingDate, end_date: actualDate },
        slots: [["23:00", "23:30"], ["23:30", "00:00"], ["00:00", "00:30"], ["00:30", "01:00"]].map(([start_time, end_time]) => ({ start_time, end_time, remaining_capacity: 2, start_date: start_time < "23:00" ? actualDate : operatingDate, end_date: end_time < "23:00" ? actualDate : operatingDate })),
      } },
    };
    await seed(page);
    await page.clock.setFixedTime(new Date("2026-09-01T00:30:00+09:00"));
    await installApi(page, undefined, state, { createPayloads: [], updatePayloads: [], sessions: [rangeSession] });
    let failPreviousMonth = true;
    await page.route("**/api/v1/clinic/sessions/tree/?*", (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("month") === "8" && failPreviousMonth) return route.fulfill({ status: 503, json: { detail: "일시적으로 확인할 수 없습니다." } });
      return route.fallback();
    });
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/clinic/operations`, { timeout: 45_000 });
    const discoveryError = page.getByRole("alert").filter({ hasText: "전날 진행 중인 클리닉을 확인하지 못했습니다." });
    await expect(discoveryError).toBeVisible();
    failPreviousMonth = false;
    await discoveryError.getByRole("button", { name: "다시 확인" }).click();
    await expect(discoveryError).toHaveCount(0);
    await page.getByRole("button", { name: "전날 시작·진행 중 · 2026-08-31 23:00" }).click();
    await expect(page).toHaveURL(/scope=day&date=2026-08-31&session=702/);
    await expect(page.getByTitle("클리닉 수정", { exact: true })).toHaveCount(0);
    await expect(page.getByTitle("클리닉 삭제", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "학생 추가하기", exact: true }).click();
    const targets = page.getByRole("dialog", { name: "대상자 선택" });
    await targets.getByRole("checkbox", { name: "심야 학생 선택" }).check();
    await targets.getByRole("button", { name: "선택 확정 (1명)" }).click();
    const picker = page.getByRole("dialog", { name: "실제 예약 시간 선택" });
    // The opening zoom can be stationary in its prepare frame before it moves.
    // Wait for the opened dialog before choosing a time, preserving the motion.
    await expect(picker).toBeVisible();
    await expect(picker).not.toHaveClass(/ant-zoom-(?:appear|enter)/);
    await picker.getByRole("button", { name: "2026-09-01 00:30 시작, 잔여 2자리" }).click();
    await picker.getByRole("button", { name: "2026-09-01 01:00 종료, 총 30분" }).click();
    state.participantBulkFailure = { detail: "선택한 구간의 잔여 정원이 변경되었습니다.", status: 409 };
    await picker.getByRole("button", { name: "이 시간으로 1명 추가" }).click();
    await expect(page.getByText(/학생을 추가하지 못했습니다.*선택한 구간의 잔여 정원이 변경되었습니다/).first()).toBeVisible();
    await expect(picker.getByRole("button", { name: "2026-09-01 00:30 시작, 잔여 2자리" })).toHaveAttribute("aria-pressed", "true");
    state.participantBulkFailure = null;
    await page.screenshot({ path: testInfo.outputPath(`overnight-manual-selection-${width}.png`), fullPage: true });
    await picker.getByRole("button", { name: "이 시간으로 1명 추가" }).click();
    await expect(picker).toBeHidden();
    expect(state.participantBulkPayloads?.at(-1)).toEqual({ session_ids: [702], enrollment_ids: [1301], booking_start_time: "00:30", booking_end_time: "01:00" });
    await expect(page.getByText("예약 2026-09-01 00:30–01:00")).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("예약 2026-09-01 00:30–01:00")).toBeVisible();
    expect(state.participantRequestQueries?.some((query) => query.includes("session_date_from=2026-08-31"))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`overnight-manual-booked-${width}.png`), fullPage: true });
  });
}

for (const width of [1366, 390]) {
  test(`클리닉 예약 검색은 날짜를 몰라도 지난 예약을 찾고 재시도할 수 있다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await seed(page);
    const pastDate = dateInMonth(-1, 4);
    const pastSession = { ...sessions[0], id: 704, title: "지난달 보강", date: pastDate };
    await installApi(page, undefined, undefined, {
      createPayloads: [],
      updatePayloads: [],
      sessions: [...sessions, pastSession],
      filterSessionRowsByQuery: true,
    });

    const requests: URL[] = [];
    let failSearch = true;
    const registeredAt = pastDate + "T03:00:00Z";
    await page.route(
      (url) => url.pathname.endsWith("/clinic/participants/") && url.searchParams.has("search"),
      async (route) => {
        const url = new URL(route.request().url());
        requests.push(url);
        if (failSearch) {
          await route.fulfill({ status: 503, json: { detail: "일시 오류" } });
          return;
        }
        const pageTwo = url.searchParams.get("page") === "2";
        const next = new URL(url);
        next.searchParams.set("page", "2");
        await route.fulfill({
          json: {
            count: 2,
            next: pageTwo ? null : next.href,
            results: [{
              id: pageTwo ? 3402 : 3401,
              session: pageTwo ? pastSession.id : sessions[0].id,
              student: 403,
              student_name: "테스트학생",
              session_title: pageTwo ? pastSession.title : sessions[0].title,
              session_date: pageTwo ? pastDate : saturday,
              session_start_time: "19:00:00",
              session_location: "보강실",
              status: pageTwo ? "attended" : "booked",
              created_at: registeredAt,
            }],
          },
        });
      },
    );
    await page.goto(`${BASE}/workspace/clinic/operations`, { waitUntil: "domcontentloaded" });
    const nav = page.getByRole("navigation", { name: "클리닉 운영 화면" });
    await nav.getByRole("button", { name: "예약 검색" }).click();
    await expect(page).toHaveURL(/panel=reservations/);
    expect(requests).toHaveLength(0);
    const search = page.getByRole("searchbox", { name: "학생 이름 또는 장소" });
    await search.fill("테스트학생");
    await search.press("Enter");
    await expect(page.getByText("예약을 불러오지 못했습니다.")).toBeVisible();
    await expect(search).toHaveValue("테스트학생");
    const requestsBeforeRetry = requests.length;
    failSearch = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    const results = page.getByRole("list", { name: "예약 검색 결과" });
    await expect(results.getByRole("listitem")).toHaveCount(2);
    const past = results.getByRole("listitem").filter({ hasText: "지난달 보강" });
    await expect(past).toContainText(pastDate + " 19:00");
    await expect(past).toContainText("출석");
    await expect(past.locator("time")).toHaveAttribute("datetime", registeredAt);
    expect(requests.slice(requestsBeforeRetry).map((url) => url.searchParams.get("search")))
      .toEqual(["테스트학생", "테스트학생"]);
    expect(requests.every((url) => !url.searchParams.has("session_date_from"))).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await testInfo.attach(`clinic-reservation-search-${width}`, { contentType: "image/png", body: await page.screenshot() });
    await past.getByRole("link", { name: "해당 일정 열기" }).click();
    await expect(page).toHaveURL(`${BASE}/workspace/clinic/operations?scope=day&date=${pastDate}&session=${pastSession.id}`);
    await expect(nav.getByRole("button", { name: "예약·출석" })).toHaveAttribute("aria-current", "page");
    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(search).toHaveValue("테스트학생", { timeout: 45_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(past).toContainText("지난달 보강", { timeout: 45_000 });
    expect(new URL(page.url()).searchParams.has("search")).toBe(false);
  });
}

for (const width of [1366, 390]) {
  test("미등원 재촉 대상·부분 재시도·등원 취소 보존 " + width + "px", async ({ page }, testInfo) => {
    const row = {
      session: 701, status: "booked", session_date: today, session_start_time: "13:00:00",
      session_location: "3층", session_title: "운영 테스트",
    };
    const state: OperationsState = {
      participants: [
        { ...row, id: 1701, student: 1701, student_name: "첫번째 학생" },
        { ...row, id: 1702, student: 1702, student_name: "재시도 학생" },
        { ...row, id: 1703, student: 1703, student_name: "이미 하원 학생", checked_out_at: today + "T14:00:00+09:00" },
        { ...row, id: 1704, student: 1704, student_name: "여러 시간대 학생" },
        { ...row, id: 1705, student: 1704, student_name: "여러 시간대 학생", session: 702, session_start_time: "17:00:00" },
        { ...row, id: 1706, student: 1706, student_name: "개인 이용 종료 학생", manual_reminder_until: today + "T12:00:00+09:00" },
      ],
      targets: [],
      statusPayloads: [],
      checkoutPayloads: [],
    };
    await seed(page);
    await installApi(page, undefined, state);
    const requests: { id: number; key: string; recipient: string }[] = [];
    await page.route(/\/api\/v1\/clinic\/participants\/\d+\/remind\/$/, async (route) => {
      const id = Number(new URL(route.request().url()).pathname.split("/").at(-3));
      const payload = route.request().postDataJSON() as { request_id: string; send_to: string };
      const repeated = requests.some((request) => request.id === id);
      requests.push({ id, key: payload.request_id, recipient: payload.send_to });
      if (id === 1702 && !repeated) {
        return route.fulfill({ status: 503, json: { detail: "알림 설정을 확인해 주세요." } });
      }
      if (id === 1705) return route.fulfill({ status: 409, json: { detail: "이미 등원했습니다." } });
      return route.fulfill({ json: { ok: true, status: "ok", sent: 1, skipped: 0 } });
    });

    await page.setViewportSize({ width, height: 850 });
    await gotoAndSettle(page, BASE + "/workspace/clinic/operations?scope=day&date=" + today, { timeout: 45_000 });
    const entry = page.getByRole("button", { name: "미등원 재촉 (3명)" });
    await expect(entry).toBeVisible({ timeout: 45_000 });
    await entry.click();
    const dialog = page.getByRole("dialog", { name: "미등원 재촉" });
    await expect(dialog.getByText("개인 이용 종료 학생")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "2명에게 재촉 요청" })).toBeVisible();
    await expect(dialog.getByText("이미 하원 학생")).toHaveCount(0);
    expect(requests).toHaveLength(0);
    const timeChoice = dialog.getByRole("checkbox", { name: /여러 시간대 학생.*17:00/ });
    await timeChoice.check();
    await expect(dialog.getByRole("button", { name: "3명에게 재촉 요청" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const modalBox = await dialog.boundingBox();
    expect(modalBox?.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath("clinic-reminder-" + width + ".png") });
    await dialog.getByRole("button", { name: "3명에게 재촉 요청" }).click();
    await expect(dialog.getByRole("status")).toContainText("접수 1명 · 확인 필요 1명 · 제외 1명");
    expect(requests.map((request) => request.id).sort()).toEqual([1701, 1702, 1705]);
    expect(requests.every((request) => request.recipient === "student")).toBe(true);
    await dialog.getByRole("button", { name: "미접수 대상 다시 시도" }).click();
    await expect(dialog.getByRole("status")).toContainText("접수 2명 · 확인 필요 0명 · 제외 1명");
    expect(requests[3]).toEqual(requests.find((request) => request.id === 1702));
    expect(state.statusPayloads).toEqual([]);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const card = page.locator(".clinic-ops__card").filter({ hasText: "첫번째 학생" });
    const workbench = page.getByRole("dialog", { name: "첫번째 학생 클리닉 워크벤치" });
    const actions = width === 390 ? workbench : card;
    const rosterNames = page.locator(".clinic-ops__queue .clinic-ops__card-name");
    await expect(rosterNames).toHaveCount(5);
    const originalOrder = await rosterNames.allTextContents();
    if (width === 390) await card.getByRole("button", { name: /학생 작업대 열기/ }).click();
    await actions.getByRole("button", { name: "등원", exact: true }).click();
    const arrival = page.getByRole("dialog", { name: "등원 처리" });
    const confirmArrival = arrival.getByRole("button", { name: "등원 확정" });
    state.statusFailures = [1701];
    await confirmArrival.click();
    await expect(page.getByText("temporary status failure", { exact: true })).toBeVisible();
    await expect(arrival).toContainText("첫번째 학생");
    await expect(card.locator(".clinic-ops__status-badge")).toHaveText("미등원");
    await expect(rosterNames).toHaveText(originalOrder);
    state.statusFailures = [];
    await confirmArrival.click();
    await expect(card.locator(".clinic-ops__status-badge")).toHaveText("등원");
    await expect(rosterNames).toHaveText(originalOrder);
    expect(state.statusPayloads).toEqual([
      expect.objectContaining({ id: 1701, status: "attended" }),
      expect.objectContaining({ id: 1701, status: "attended" }),
    ]);
    await actions.getByRole("button", { name: "등원 취소" }).click();
    const undo = page.getByRole("dialog", { name: "등원 취소" });
    await expect(undo).toContainText("첫번째 학생");
    await expect(undo.getByRole("button", { name: "취소", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(undo).toBeHidden();
    await expect(actions.getByRole("button", { name: "등원 취소" })).toBeFocused();
    expect(state.statusPayloads).toHaveLength(2);
    await page.keyboard.press("Enter");
    await expect(undo.getByRole("button", { name: "취소", exact: true })).toBeFocused();
    await expect(undo.getByText(/이미 접수된 알림톡은 회수할 수 없습니다/)).toBeVisible();
    await undo.getByRole("button", { name: "미등원으로 되돌리기" }).click();
    await expect(card.locator(".clinic-ops__status-badge")).toHaveText("미등원");
    expect(state.statusPayloads?.[2]).toEqual({
      id: 1701, status: "booked", expected_checked_in_at: saturday + "T13:30:00+09:00",
    });
    expect(state.checkoutPayloads).toEqual([]);
    await expect(rosterNames).toHaveText(originalOrder);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(entry).toBeVisible({ timeout: 45_000 });
    await expect(card.locator(".clinic-ops__status-badge")).toHaveText("미등원");
    await expect(rosterNames).toHaveText(originalOrder);
  });
}

test.describe("한국과 날짜가 다른 관리자 기기", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("홈 명단과 일정 달력의 오늘이 같은 한국 운영일이다", async ({ page }) => {
    const state: OperationsState = { participants: [], targets: [], participantRequestQueries: [] };
    await seed(page);
    await page.clock.setFixedTime(new Date("2026-09-01T00:30:00+09:00"));
    await installApi(page, undefined, state);
    for (const width of [1366, 390]) {
      state.participantRequestQueries = [];
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${BASE}/workspace/clinic/home`, { timeout: 45_000 });
      await expect.poll(() => state.participantRequestQueries?.some((query) => {
        const dates = new URLSearchParams(query);
        return dates.get("session_date_from") === "2026-09-01" && dates.get("session_date_to") === "2026-09-01";
      })).toBe(true);
      await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });
      await page.getByRole("button", { name: "달력으로 이동" }).click();
      const selected = page.getByRole("gridcell", { selected: true });
      await expect(selected).toHaveAttribute("data-calendar-date", "2026-09-01");
      await expect(selected).toHaveAttribute("aria-current", "date");
    }
  });
});

for (const width of [1366, 390]) {
  test("미예약 학생 홈 안내는 선택한 대상만 저장하고 다시 열어 거둔다 " + width, async ({ page }) => {
    await seed(page);
    await page.setViewportSize({ width, height: 900 });
    await installApi(page, undefined, undefined, {
      createPayloads: [], updatePayloads: [], sessions: [{ ...sessions[0], date: today }],
    });
    let requested = false;
    const writes: unknown[] = [];
    await page.route("**/api/v1/clinic/sessions/703/booking-prompt/", async route => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        writes.push(body);
        requested = body.active;
        return route.fulfill({ json: { applied: 1, skipped: 0, unchanged: 0 } });
      }
      await route.fulfill({ json: { items: [
        { id: 9, student_id: 23, name: "김연습", lecture: "대수", requested, version: requested ? "after" : "before" },
        { id: 8, student_id: 24, name: "김연습", lecture: "기하", requested: false, version: "other" },
      ] } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`);
    const open = page.getByRole("button", { name: "미예약 안내", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox", { name: /대수/ }).check();
    await dialog.getByRole("button", { name: /1명 · 1건 학생 홈에 안내/ }).click();
    await expect(dialog.getByRole("status")).toContainText("반영 1건");
    expect(writes).toEqual([{ active: true, selections: [{ id: 9, version: "before" }] }]);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await open.click();
    await dialog.getByRole("button", { name: "안내 중", exact: true }).click();
    await dialog.getByRole("checkbox", { name: /대수/ }).check();
    await dialog.getByRole("button", { name: /안내 거두기/ }).click();
    await expect(dialog.getByRole("status")).toContainText("반영 1건");
    expect(writes[1]).toEqual({ active: false, selections: [{ id: 9, version: "after" }] });
  });
}
