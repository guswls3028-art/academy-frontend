import type { ClinicBookingAvailability } from "@/shared/ui/clinic/ClinicActualTimePicker";
// PATH: src/app_student/domains/clinic/api/clinicBooking.api.ts
// 학생 앱 클리닉 예약 API

import api from "@student/shared/api/student.api";
import { CanceledError } from "axios";
import sharedApi, { createAuthSessionBoundConfig, getAccessToken } from "@/shared/api/axios";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";

/** DRF Paginated wrapper — list endpoint 가 page_size param 으로 응답할 때. */
type Paginated<T> = { results?: T[]; count?: number; next?: string | null; previous?: string | null };

export type ClinicBookingStatus = "pending" | "rejected" | "cancelled" | "booked" | "attended";

/** 학생앱이 실제로 사용하는 ClinicParticipant 응답 필드 (어드민 ClinicParticipant 보다 좁음). */
type ClinicParticipantRaw = {
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  id: number;
  session: number | null;
  session_title?: string;
  session_date: string;
  session_start_time: string;
  session_end_time?: string | null;
  session_duration_minutes?: number | null;
  session_location: string | null;
  status: ClinicBookingStatus | "approved" | "attended" | "no_show";
  student_request_memo?: string;
  requested_after_cutoff?: boolean;
  preferred_start_time?: string | null;
  preferred_end_time?: string | null;
  booking_start_time?: string | null;
  booking_end_time?: string | null;
  booking_start_date?: string | null;
  booking_end_date?: string | null;
  created_at: string;
  updated_at?: string;
  status_changed_at?: string;
  can_self_cancel?: boolean;
  self_cancel_reason?: string;
};

/**
 * 클리닉 세션 정보
 */
import type { BookingRules } from "@/shared/clinic/bookingRules";

export type ClinicSession = BookingRules & {
  id: number;
  title?: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:MM:SS or HH:MM
  end_time?: string;
  end_date?: string;
  duration_minutes?: number;
  location: string;
  /** 대상 학년 (null = 전체). 백엔드가 학생 학년에 맞는 세션만 반환 */
  target_grade?: number | null;
  participant_count: number;
  booked_count: number;
  max_participants?: number;
  /** 백엔드가 내려주면 사용, 없으면 booked_count >= max_participants로 계산 */
  is_full?: boolean;
  allow_time_preference?: boolean;
  allow_multi_slot_booking?: boolean;
  booking_mode?: "fixed_slot" | "time_range";
  booking_interval_minutes?: 30 | 60;
  booking_max_stay_minutes?: number;
  booking_cutoff_mode?: "none" | "previous_day" | "before_start";
  booking_cutoff_at?: string | null;
  booking_cutoff_time?: string;
  booking_cutoff_minutes?: number;
  allow_late_requests?: boolean;
  target_lecture_names?: Array<{
    id: number;
    title: string;
    color?: string | null;
    chip_label?: string | null;
  }>;
};

/**
 * 학생의 클리닉 예약 신청 정보
 */
export type ClinicBookingRequest = {
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  id: number;
  session: number | null; // ✅ 세션이 없을 수 있음
  session_title?: string;
  session_date: string;
  session_start_time: string;
  session_end_time?: string | null;
  session_duration_minutes?: number | null;
  session_location: string | null; // ✅ 세션이 없으면 null
  status: ClinicBookingStatus;
  student_request_memo?: string;
  requested_after_cutoff?: boolean;
  preferred_start_time?: string | null;
  preferred_end_time?: string | null;
  booking_start_time?: string | null;
  booking_end_time?: string | null;
  booking_start_date?: string | null;
  booking_end_date?: string | null;
  created_at: string;
  updated_at?: string;
  status_changed_at?: string;
  can_self_cancel: boolean;
  self_cancel_reason: string;
};

function normalizeBookingStatus(status: ClinicParticipantRaw["status"]): ClinicBookingStatus | null {
  if (status === "approved") return "booked";
  if (status === "pending" || status === "booked" || status === "rejected" || status === "cancelled" || status === "attended") {
    return status;
  }
  return null;
}

function normalizeClinicSession(session: ClinicSession): ClinicSession {
  return {
    ...session,
    allow_multi_slot_booking: session.allow_multi_slot_booking === true,
    booking_mode: session.booking_mode === "time_range" ? "time_range" : "fixed_slot",
    booking_interval_minutes: session.booking_interval_minutes === 30 ? 30 : 60,
    booking_max_stay_minutes: session.booking_max_stay_minutes ?? 240,
    title: session.title == null ? session.title : richHtmlToPlainText(session.title),
    location: richHtmlToPlainText(session.location),
    target_lecture_names: Array.isArray(session.target_lecture_names)
      ? session.target_lecture_names.map((lecture) => ({
          ...lecture,
          title: richHtmlToPlainText(lecture.title),
          chip_label: lecture.chip_label == null
            ? lecture.chip_label
            : richHtmlToPlainText(lecture.chip_label),
        }))
      : session.target_lecture_names,
  };
}

function normalizeClinicBookingRequest(request: ClinicBookingRequest): ClinicBookingRequest {
  return {
    ...request,
    session_title: request.session_title == null
      ? request.session_title
      : richHtmlToPlainText(request.session_title),
    session_location: request.session_location == null
      ? request.session_location
      : richHtmlToPlainText(request.session_location),
    student_request_memo: request.student_request_memo == null
      ? request.student_request_memo
      : richHtmlToPlainText(request.student_request_memo),
  };
}

/** Keep every page in one auth/tenant/child scope and publish only a complete list. */
async function fetchClinicPages<T extends { id: number }>(
  path: "/clinic/sessions/" | "/clinic/participants/",
  params: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<T[]> {
  const studentId = getParentStudentId();
  const tenant = getTenantCodeForApiRequest();
  const generation = readAuthTokenEnvelopeSafely()?.generation ?? null;
  // Support-preview windows may use an access token without a normal auth envelope.
  const unboundAccess = generation === null ? getAccessToken() : null;
  const assertScope = () => {
    if (signal?.aborted || getParentStudentId() !== studentId
      || getTenantCodeForApiRequest() !== tenant
      || (readAuthTokenEnvelopeSafely()?.generation ?? null) !== generation
      || (generation === null && getAccessToken() !== unboundAccess)) {
      throw new CanceledError("조회 대상이 변경되었습니다. 클리닉 정보를 다시 불러와 주세요.");
    }
  };
  const endpoint = new URL(
    `${(sharedApi.defaults.baseURL ?? "/api/v1").replace(/\/$/, "")}${path}`,
    window.location.origin,
  );
  const rows: T[] = [];
  const seenIds = new Set<number>();
  let expectedCount: number | undefined;

  // DRF page-number pagination; refuse a runaway or inconsistent list, never truncate it.
  for (let page = 1; page <= 500; page += 1) {
    assertScope();
    const config = generation === null
      ? { signal }
      : createAuthSessionBoundConfig(generation, signal, tenant ?? undefined);
    const { data } = await api.get<T[] | Paginated<T>>(path, {
      ...config,
      params: { ...params, page },
      headers: { "X-Student-Id": studentId === null ? false : String(studentId) },
    });
    assertScope();

    const legacyArray = Array.isArray(data);
    if (legacyArray ? page !== 1 : !data || !Array.isArray(data.results)) {
      throw new Error("클리닉 목록 응답 형식이 올바르지 않습니다.");
    }
    const pageRows = legacyArray ? data : data.results!;
    const next = legacyArray ? null : data.next;
    const count = legacyArray ? undefined : data.count;
    if (count !== undefined) {
      if (!Number.isSafeInteger(count) || count < 0
        || (expectedCount !== undefined && count !== expectedCount)) {
        throw new Error("클리닉 목록의 전체 개수가 일치하지 않습니다.");
      }
      expectedCount = count;
    }
    for (const row of pageRows) {
      if (!row || !Number.isSafeInteger(row.id) || row.id <= 0 || seenIds.has(row.id)) {
        throw new Error("클리닉 목록에 잘못되거나 중복된 항목이 있습니다.");
      }
      seenIds.add(row.id);
      rows.push(row);
    }
    if (next === null || next === undefined) {
      // Older counted single-page envelopes omit next; their count must prove completeness.
      if ((next === undefined && (page !== 1 || count === undefined))
        || (expectedCount !== undefined && rows.length !== expectedCount)) {
        throw new Error("클리닉 목록을 모두 불러오지 못했습니다. 다시 시도해 주세요.");
      }
      return rows;
    }
    if (typeof next !== "string" || !next.trim() || pageRows.length === 0
      || (expectedCount !== undefined && rows.length >= expectedCount)) {
      throw new Error("클리닉 페이지 연결이 올바르지 않습니다.");
    }
    const nextUrl = new URL(next, endpoint);
    const pageValues = nextUrl.searchParams.getAll("page");
    if (nextUrl.origin !== endpoint.origin || nextUrl.pathname !== endpoint.pathname
      || nextUrl.username || nextUrl.password || nextUrl.hash
      || pageValues.length !== 1 || !/^[1-9]\d*$/.test(pageValues[0])
      || Number(pageValues[0]) !== page + 1) {
      throw new Error("클리닉 페이지 연결이 올바르지 않습니다.");
    }
    for (const [key, value] of nextUrl.searchParams) {
      if (key !== "page" && (!Object.prototype.hasOwnProperty.call(params, key) || String(params[key]) !== value)) {
        throw new Error("클리닉 페이지의 조회 범위가 변경되었습니다.");
      }
    }
    // Only the verified page number advances. Never send next's URL or filters to the client.
  }
  throw new Error("클리닉 목록이 너무 많아 모두 불러오지 못했습니다. 다시 시도해 주세요.");
}

/**
 * 예약 가능한 클리닉 세션 목록 조회
 * GET /clinic/sessions/?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
 * ✅ 이미 생성된 클리닉만 반환 — 학생은 이 목록에서만 예약 가능
 */
export async function fetchAvailableClinicSessions(params?: {
  date_from?: string;
  date_to?: string;
  signal?: AbortSignal;
}): Promise<ClinicSession[]> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const future = new Date(now);
  future.setDate(now.getDate() + 14);
  const futureStr = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}`;

  const dateFrom = params?.date_from || todayStr;
  const dateTo = params?.date_to || futureStr;

  const sessions = await fetchClinicPages<ClinicSession>(
    "/clinic/sessions/",
    {
      date_from: dateFrom,
      date_to: dateTo,
      page_size: 200,
    },
    params?.signal,
  );

  return sessions.map(normalizeClinicSession);
}

/**
 * 학생의 클리닉 예약 신청 목록 조회
 * GET /clinic/participants/
 * 백엔드에서 자동으로 현재 로그인한 학생의 예약만 반환
 */
export async function fetchMyClinicBookingRequests(options?: { signal?: AbortSignal }): Promise<ClinicBookingRequest[]> {
  const participants = await fetchClinicPages<ClinicParticipantRaw>(
    "/clinic/participants/",
    { page_size: 200 },
    options?.signal,
  );

  // 등원 이후에도 저장된 입·퇴실 이력을 학생 화면에서 유지한다.
  return participants
    .map((p) => ({ raw: p, status: normalizeBookingStatus(p.status) }))
    .filter((p): p is { raw: ClinicParticipantRaw; status: ClinicBookingStatus } => p.status !== null)
    .map(({ raw, status }) => normalizeClinicBookingRequest({
      id: raw.id,
      checked_in_at: raw.checked_in_at,
      checked_out_at: raw.checked_out_at,
      session: raw.session ?? null, // ✅ 세션이 없을 수 있음
      session_title: raw.session_title,
      session_date: raw.session_date,
      session_start_time: raw.session_start_time,
      session_end_time: raw.session_end_time,
      session_duration_minutes: raw.session_duration_minutes,
      session_location: raw.session_location ?? null, // ✅ 세션이 없으면 null
      status,
      requested_after_cutoff: raw.requested_after_cutoff === true,
      student_request_memo: raw.student_request_memo,
      preferred_start_time: raw.preferred_start_time,
      preferred_end_time: raw.preferred_end_time,
      booking_start_time: raw.booking_start_time,
      booking_end_time: raw.booking_end_time,
      booking_start_date: raw.booking_start_date,
      booking_end_date: raw.booking_end_date,
      created_at: raw.created_at,
      updated_at: raw.updated_at,
      status_changed_at: raw.status_changed_at,
      can_self_cancel: raw.can_self_cancel ?? status === "pending",
      self_cancel_reason: raw.self_cancel_reason ?? (
        status === "pending"
          ? "예약 신청을 직접 취소할 수 있습니다."
          : "취소 가능 여부를 확인하려면 화면을 새로고침해 주세요."
      ),
    }));
}

/**
 * 클리닉 예약 신청
 * POST /clinic/participants/bulk-create/
 *
 * ✅ 이미 생성된 같은 날짜의 클리닉(세션)만 예약 가능 — session_ids 필수
 * 백엔드에서 student, source, status, enrollment_id 자동 설정
 */
export async function createClinicBookingRequests(data: {
  session_ids: number[];
  session_enrollments?: Record<number, number>;
  student_request_memo?: string;
  preferred_start_time?: string;
  preferred_end_time?: string;
  booking_start_time?: string;
  booking_end_time?: string;
}): Promise<ClinicBookingRequest[]> {
  if (data.session_ids.length === 0) {
    throw new Error("등록 가능한 클리닉 시간을 선택해주세요.");
  }
  const res = await api.post<{
    count: number;
    participants: ClinicParticipantRaw[];
  }>("/clinic/participants/bulk-create/", {
    session_ids: data.session_ids,
    session_enrollments: data.session_enrollments,
    student_request_memo: data.student_request_memo ?? undefined,
    preferred_start_time: data.preferred_start_time ?? undefined,
    preferred_end_time: data.preferred_end_time ?? undefined,
    booking_start_time: data.booking_start_time ?? undefined,
    booking_end_time: data.booking_end_time ?? undefined,
  });

  return res.data.participants.map((participant) => {
    const status = normalizeBookingStatus(participant.status) ?? "pending";
    return normalizeClinicBookingRequest({
      id: participant.id,
      session: participant.session,
      session_title: participant.session_title,
      session_date: participant.session_date,
      session_start_time: participant.session_start_time,
      session_end_time: participant.session_end_time,
      session_duration_minutes: participant.session_duration_minutes,
      session_location: participant.session_location || null,
      status,
      requested_after_cutoff: participant.requested_after_cutoff === true,
      student_request_memo: participant.student_request_memo,
      preferred_start_time: participant.preferred_start_time,
      preferred_end_time: participant.preferred_end_time,
      booking_start_time: participant.booking_start_time,
      booking_end_time: participant.booking_end_time,
      booking_start_date: participant.booking_start_date,
      booking_end_date: participant.booking_end_date,
      created_at: participant.created_at,
      can_self_cancel: participant.can_self_cancel ?? status === "pending",
      self_cancel_reason: participant.self_cancel_reason ?? "예약 신청을 직접 취소할 수 있습니다.",
    });
  });
}

/**
 * 클리닉 예약 신청 취소
 * PATCH /clinic/participants/{id}/set_status/
 */
export type ClinicCancellationResult = {
  notification?: {
    requested: number;
    failed: number;
    send_to: "student" | "both";
    targets: Array<{ target: "student" | "parent"; requested: boolean }>;
  };
};

export async function cancelClinicBookingRequest(id: number): Promise<ClinicCancellationResult> {
  const response = await api.patch<ClinicCancellationResult>(`/clinic/participants/${id}/set_status/`, {
    status: "cancelled",
  });
  return response.data;
}

/**
 * 클리닉 예약 변경 (atomic)
 * POST /clinic/participants/{id}/change-booking/
 *
 * 새 세션 예약이 확보된 후에만 기존 예약이 취소됩니다.
 * 새 예약 실패 시 기존 예약이 보존됩니다.
 */
export async function changeClinicBooking(
  oldParticipantId: number,
  newSessionId: number,
  studentRequestMemo?: string,
  preferredStartTime?: string,
  preferredEndTime?: string,
  bookingStartTime?: string,
  bookingEndTime?: string,
  enrollmentId?: number,
): Promise<ClinicBookingRequest> {
  const res = await api.post<ClinicParticipantRaw>(
    `/clinic/participants/${oldParticipantId}/change-booking/`,
    {
      new_session_id: newSessionId,
      enrollment_id: enrollmentId,
      student_request_memo: studentRequestMemo ?? undefined,
      preferred_start_time: preferredStartTime ?? undefined,
      preferred_end_time: preferredEndTime ?? undefined,
      booking_start_time: bookingStartTime ?? undefined,
      booking_end_time: bookingEndTime ?? undefined,
    }
  );

  const status = normalizeBookingStatus(res.data.status) ?? "pending";
  return normalizeClinicBookingRequest({
    id: res.data.id,
    session: res.data.session,
    session_title: res.data.session_title,
    session_date: res.data.session_date,
    session_start_time: res.data.session_start_time,
    session_end_time: res.data.session_end_time,
    session_duration_minutes: res.data.session_duration_minutes,
    session_location: res.data.session_location || null,
    status,
    requested_after_cutoff: res.data.requested_after_cutoff === true,
    student_request_memo: res.data.student_request_memo,
    preferred_start_time: res.data.preferred_start_time,
    preferred_end_time: res.data.preferred_end_time,
    booking_start_time: res.data.booking_start_time,
    booking_end_time: res.data.booking_end_time,
    booking_start_date: res.data.booking_start_date,
    booking_end_date: res.data.booking_end_date,
    created_at: res.data.created_at,
    can_self_cancel: res.data.can_self_cancel ?? status === "pending",
    self_cancel_reason: res.data.self_cancel_reason ?? "예약 신청을 직접 취소할 수 있습니다.",
  });
}

export type ClinicAvailability = ClinicBookingAvailability & {
  booking_mode: "fixed_slot" | "time_range";
};

export async function fetchClinicAvailability(sessionId: number, signal?: AbortSignal): Promise<ClinicAvailability> {
  const res = await api.get<ClinicAvailability>(`/clinic/sessions/${sessionId}/availability/`, { signal });
  return res.data;
}
