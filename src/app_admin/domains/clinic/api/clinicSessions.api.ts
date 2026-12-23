// PATH: src/app_admin/domains/clinic/api/clinicSessions.api.ts
import api from "@/shared/api/axios";
import { fetchClinicSessionPages } from "@/shared/clinic/fetchClinicSessionPages";
import dayjs from "dayjs";
import type { ClinicBookingAvailability } from "@/shared/ui/clinic/ClinicActualTimePicker";

import type { BookingRuleInput, BookingRules } from "@/shared/clinic/bookingRules";

function readBookingRules(row: Record<string, unknown>): BookingRules {
  return {
    updated_at: toStringValue(row.updated_at),
    booking_opens_at: toStringValue(row.booking_opens_at) || null,
    booking_closes_at: toStringValue(row.booking_closes_at) || null,
    booking_window_state: row.booking_window_state === "before" || row.booking_window_state === "closed"
      ? row.booking_window_state : "open",
    lecture_limits: Array.isArray(row.lecture_limits) ? row.lecture_limits.filter(isRecord).map((limit) => ({
      lecture_id: toNumber(limit.lecture_id), max_participants: toNumber(limit.max_participants),
    })) : [],
    lecture_availability: Array.isArray(row.lecture_availability)
      ? row.lecture_availability.filter(isRecord).map((seat) => ({
          lecture_id: toNumber(seat.lecture_id), max_participants: toNumber(seat.max_participants),
          lecture_title: toStringValue(seat.lecture_title), enrollment_id: toNullableNumber(seat.enrollment_id),
          remaining_capacity: toNumber(seat.remaining_capacity),
        })) : [],
  };
}

export type ClinicSessionTreeNode = BookingRules & {
  id: number;
  title?: string;
  date: string; // YYYY-MM-DD
  start_time: string;
  end_time?: string;
  end_date?: string; // YYYY-MM-DD
  location: string;
  /** 대상 학년 (null = 전체) */
  target_grade?: number | null;
  /** 대상 학교유형 (null = 전체) */
  target_school_type?: string | null;
  /** 대상 강의 ID 목록 (빈 배열 = 전체) */
  target_lecture_ids?: number[];
  /** 세션 길이(분) */
  duration_minutes?: number;

  participant_count: number;
  booked_count: number;
  is_full?: boolean;
  pending_count?: number;
  booked_confirmed_count?: number;
  no_show_count: number;
  /** 정원. 있으면 날짜 상태 dot(🟢🟡🔴) 계산에 사용 */
  max_participants?: number | null;
  /** section FK (section_mode=true에서 사용) */
  section?: number | null;
  /** section 라벨 (예: "A") — 정규형 클리닉에서 노출 */
  section_label?: string | null;
  /** section 타입 ("CLASS" | "CLINIC") — 필터/표시용 */
  section_type?: "CLASS" | "CLINIC" | null;
  /** 학생이 예약 신청 시 희망 시작/종료 시간을 남길 수 있는지 */
  allow_time_preference?: boolean;
  /** 같은 날짜의 다른 허용 세션을 함께 예약할 수 있는지 */
  allow_multi_slot_booking: boolean;
  notification_teacher_id?: number | null;
  booking_mode?: "fixed_slot" | "time_range";
  booking_interval_minutes?: 30 | 60;
  booking_max_stay_minutes?: number;
};

function normalizeDate(s: string): string {
  const d = dayjs(s);
  return d.isValid() ? d.format("YYYY-MM-DD") : s;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizeListPayload(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.results)) return value.results;
  return [];
}

function toNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toOptionalNumber(value: unknown): number | undefined {
  if (value == null) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toNullableNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toStringValue(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  return String(value);
}

function toNumberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) => Number(item)).filter(Number.isFinite);
}

function toSectionType(value: unknown): "CLASS" | "CLINIC" | null {
  return value === "CLASS" || value === "CLINIC" ? value : null;
}

function toBookingMode(value: unknown): "fixed_slot" | "time_range" {
  return value === "time_range" ? "time_range" : "fixed_slot";
}

function toBookingInterval(value: unknown): 30 | 60 {
  return value === 30 ? 30 : 60;
}

/**
 * 운영 좌측 트리 전용
 * GET /clinic/sessions/tree/?year=YYYY&month=MM[&section=ID|unassigned]
 * GET /clinic/sessions/tree/?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
 * 응답 date를 YYYY-MM-DD로 정규화해 색상/필터 정합성 보장
 */
export async function fetchClinicSessionTree(params: ({
  year: number;
  month: number; // 1~12
  date_from?: never;
  date_to?: never;
} | {
  year?: never;
  month?: never;
  date_from: string;
  date_to: string;
}) & {
  /** 반 FK ID 또는 "unassigned" (미지정만). 생략 = 전체 */
  section?: number | "unassigned" | null;
}) {
  const query: Record<string, string | number> = {};
  if (typeof params.date_from === "string" && typeof params.date_to === "string") {
    query.date_from = params.date_from;
    query.date_to = params.date_to;
  } else if (typeof params.year === "number" && typeof params.month === "number") {
    query.year = params.year;
    query.month = params.month;
  }
  const { section } = params;
  if (section === "unassigned") query.section = "unassigned";
  else if (typeof section === "number") query.section = section;
  const res = await api.get("/clinic/sessions/tree/", { params: query });

  return normalizeListPayload(res.data)
    .filter(isRecord)
    .map((row) => ({
      id: toNumber(row.id),
      ...readBookingRules(row),
      title: row.title == null ? undefined : toStringValue(row.title),
      date: normalizeDate(toStringValue(row.date)),
      start_time: toStringValue(row.start_time),
      end_time: row.end_time == null ? undefined : toStringValue(row.end_time),
      end_date: row.end_date == null ? undefined : normalizeDate(toStringValue(row.end_date)),
      location: toStringValue(row.location),
      target_grade: toNullableNumber(row.target_grade),
      target_school_type: row.target_school_type == null ? null : toStringValue(row.target_school_type),
      target_lecture_ids: toNumberArray(row.target_lecture_ids) ?? [],
      duration_minutes: toOptionalNumber(row.duration_minutes),
      participant_count: toNumber(row.participant_count),
      booked_count: toNumber(row.booked_count),
      is_full: typeof row.is_full === "boolean" ? row.is_full : undefined,
      pending_count: toNumber(row.pending_count),
      booked_confirmed_count: toNumber(row.booked_confirmed_count),
      no_show_count: toNumber(row.no_show_count),
      max_participants: toNullableNumber(row.max_participants),
      section: toNullableNumber(row.section),
      notification_teacher_id: toNullableNumber(row.notification_teacher_id),
      section_label: row.section_label == null ? null : toStringValue(row.section_label),
      section_type: toSectionType(row.section_type),
      allow_time_preference: row.allow_time_preference === true,
      allow_multi_slot_booking: row.allow_multi_slot_booking === true,
      booking_mode: toBookingMode(row.booking_mode),
      booking_interval_minutes: toBookingInterval(row.booking_interval_minutes),
      booking_max_stay_minutes: toNumber(row.booking_max_stay_minutes, 240),
    }));
}

/**
 * 클리닉 생성 시 장소 불러오기
 * GET /clinic/sessions/locations/
 */
export async function fetchClinicLocations(): Promise<string[]> {
  const res = await api.get("/clinic/sessions/locations/");
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * 클리닉(세션) 삭제 — 참가자·테스트 등 CASCADE 삭제됨
 * DELETE /clinic/sessions/{id}/
 */
export async function deleteClinicSession(sessionId: number): Promise<void> {
  await api.delete(`/clinic/sessions/${sessionId}/`);
}

/**
 * 클리닉 세션 수정
 * PATCH /clinic/sessions/{id}/
 */
export async function updateClinicSession(
  sessionId: number,
  payload: BookingRuleInput & {
    expected_updated_at?: string;
    title?: string;
    date?: string;
    start_time?: string;
    duration_minutes?: number;
    location?: string;
    max_participants?: number;
    target_grade?: number | null;
    target_school_type?: string | null;
    target_lecture_ids?: number[];
    section?: number | null;
    allow_time_preference?: boolean;
    allow_multi_slot_booking?: boolean;
    notification_teacher_id?: number | null;
    booking_mode?: "fixed_slot" | "time_range";
    booking_interval_minutes?: 30 | 60;
    booking_max_stay_minutes?: number;
  }
): Promise<void> {
  await api.patch(`/clinic/sessions/${sessionId}/`, payload);
}

/**
 * 특정 날짜 범위의 세션 목록 조회 (이전 주 불러오기용)
 * GET /clinic/sessions/?date_from=...&date_to=...
 */
export async function fetchClinicSessions(params: {
  date_from?: string;
  date_to?: string;
  ordering?: string;
}): Promise<ClinicSessionDetail[]> {
  const sessions = await fetchClinicSessionPages<{ id: number } & Record<string, unknown>>(params);
  return sessions
    .map((row) => ({
      id: toNumber(row.id),
      ...readBookingRules(row),
      title: toStringValue(row.title),
      date: normalizeDate(toStringValue(row.date)),
      start_time: toStringValue(row.start_time),
      end_time: row.end_time == null ? undefined : toStringValue(row.end_time),
      end_date: row.end_date == null ? undefined : normalizeDate(toStringValue(row.end_date)),
      duration_minutes: toNumber(row.duration_minutes),
      location: toStringValue(row.location),
      max_participants: toNumber(row.max_participants),
      target_grade: toNullableNumber(row.target_grade),
      target_school_type: row.target_school_type == null ? null : toStringValue(row.target_school_type),
      target_lecture_ids: toNumberArray(row.target_lecture_ids),
      participant_count: toNumber(row.participant_count),
      booked_count: toNumber(row.booked_count),
      is_full: typeof row.is_full === "boolean" ? row.is_full : undefined,
      pending_count: toNumber(row.pending_count),
      booked_confirmed_count: toNumber(row.booked_confirmed_count),
      section: toNullableNumber(row.section),
      notification_teacher_id: toNullableNumber(row.notification_teacher_id),
      section_label: row.section_label == null ? null : toStringValue(row.section_label),
      section_type: toSectionType(row.section_type),
      allow_time_preference: row.allow_time_preference === true,
      allow_multi_slot_booking: row.allow_multi_slot_booking === true,
      booking_mode: toBookingMode(row.booking_mode),
      booking_interval_minutes: toBookingInterval(row.booking_interval_minutes),
      booking_max_stay_minutes: toNumber(row.booking_max_stay_minutes, 240),
    }));
}

export async function fetchClinicAvailability(sessionId: number, studentIds?: number[]): Promise<ClinicBookingAvailability> {
  const res = await api.get<ClinicBookingAvailability>(`/clinic/sessions/${sessionId}/availability/`, {
    params: studentIds?.length ? { student_ids: studentIds.join(",") } : undefined,
  });
  return res.data;
}

export type ClinicSessionDetail = BookingRules & {
  id: number;
  title: string;
  date: string;
  start_time: string;
  end_time?: string;
  end_date?: string;
  duration_minutes: number;
  location: string;
  max_participants: number;
  target_grade: number | null;
  target_school_type: string | null;
  target_lecture_ids?: number[];
  participant_count: number;
  booked_count: number;
  is_full?: boolean;
  pending_count?: number;
  booked_confirmed_count?: number;
  section?: number | null;
  section_label?: string | null;
  section_type?: "CLASS" | "CLINIC" | null;
  allow_time_preference?: boolean;
  allow_multi_slot_booking: boolean;
  notification_teacher_id?: number | null;
  booking_mode?: "fixed_slot" | "time_range";
  booking_interval_minutes?: 30 | 60;
  booking_max_stay_minutes?: number;
};
