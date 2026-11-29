// PATH: src/app_teacher/domains/clinic/api.ts
// 클리닉 API — 기존 admin clinic API 재사용
import api from "@/shared/api/axios";
import { fetchClinicSessionPages } from "@/shared/clinic/fetchClinicSessionPages";
import type { ClinicBookingAvailability } from "@/shared/ui/clinic/ClinicActualTimePicker";

export type TeacherClinicSession = {
  id: number;
  title?: string | null;
  date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  end_date?: string | null;
  duration_minutes?: number | null;
  location?: string | null;
  participant_count?: number | null;
  booked_count?: number | null;
  max_participants?: number | null;
  is_full?: boolean | null;
  allow_multi_slot_booking?: boolean;
  allow_time_preference?: boolean;
  booking_mode?: "fixed_slot" | "time_range";
  booking_interval_minutes?: 30 | 60;
  booking_max_stay_minutes?: number;
};

export type TeacherClinicParticipantStatus =
  | "pending"
  | "booked"
  | "attended"
  | "no_show"
  | "cancelled"
  | "rejected"
  | string;

export type TeacherClinicRecipient = "student" | "parent" | "both";

export type TeacherClinicNotificationOutcome = {
  requested: number;
  failed: number;
  send_to: TeacherClinicRecipient;
};

export type TeacherClinicParticipant = {
  manual_reminder_until?: string | null;
  session_date?: string | null;
  session_start_time?: string | null;
  session_duration_minutes?: number | null;
  notification?: TeacherClinicNotificationOutcome | null;
  id: number;
  session?: number | null;
  student?: number | null;
  student_name?: string | null;
  enrollment_name?: string | null;
  status?: TeacherClinicParticipantStatus | null;
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  is_late?: boolean | null;
  completed_at?: string | null;
  is_completed?: boolean | null;
  name_highlight_clinic_target?: boolean;
  planned_clinic_link_ids?: number[];
  profile_photo_url?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  lecture_current?: boolean;
  preferred_start_time?: string | null;
  preferred_end_time?: string | null;
  booking_start_time?: string | null;
  booking_end_time?: string | null;
  booking_start_date?: string | null;
  booking_end_date?: string | null;
  student_request_memo?: string | null;
};

/** 오늘 날짜 기준 클리닉 세션 목록 */
export async function fetchClinicSessions(params: {
  date_from: string;
  date_to: string;
}): Promise<TeacherClinicSession[]> {
  const sessions = await fetchClinicSessionPages<TeacherClinicSession>(params);
  return sessions.map((session) => ({
    ...session,
    allow_multi_slot_booking: session.allow_multi_slot_booking === true,
    allow_time_preference: session.allow_time_preference === true,
  }));
}

/** 클리닉 세션의 참가자 목록 */
export async function fetchClinicParticipants(sessionId: number): Promise<TeacherClinicParticipant[]> {
  type ParticipantPage = { count?: number; next?: string | null; results?: TeacherClinicParticipant[] };
  const getPage = (page: number) => api.get("/clinic/participants/", {
    params: { session: sessionId, page_size: 200, ordering: "id", page },
  });
  const first = (await getPage(1)).data as ParticipantPage | TeacherClinicParticipant[];
  if (Array.isArray(first)) return first;
  if (!Array.isArray(first?.results)) throw new Error("참가자 명단 응답 형식이 올바르지 않습니다.");

  const rows = [...first.results];
  let next = first.next;
  let page = 1;
  while (next) {
    if (++page > 100) throw new Error("참가자 명단이 너무 많아 모두 확인할 수 없습니다.");
    const data = (await getPage(page)).data as ParticipantPage;
    if (!Array.isArray(data?.results)) throw new Error("참가자 명단을 끝까지 불러오지 못했습니다.");
    rows.push(...data.results);
    next = data.next;
  }
  const uniqueRows = [...new Map(rows.map((row) => [row.id, row])).values()];
  if (typeof first.count === "number" && uniqueRows.length < first.count) {
    throw new Error("참가자 명단을 끝까지 불러오지 못했습니다.");
  }
  return uniqueRows;
}

/** 참가자 상태 변경 (출석/결석) */
export async function patchParticipantStatus(
  participantId: number,
  payload: {
    status: TeacherClinicParticipantStatus;
    memo?: string;
    is_late?: boolean;
    expected_checked_in_at?: string;
    send_to?: TeacherClinicRecipient;
  },
): Promise<Partial<TeacherClinicParticipant>> {
  const res = await api.patch(`/clinic/participants/${participantId}/set_status/`, payload);
  return res.data;
}

export async function remindParticipant(
  participantId: number,
  payload: {
    mode: "once" | "repeat";
    send_to: TeacherClinicRecipient;
    interval_minutes?: number;
    repeat_until?: string;
  },
): Promise<Partial<TeacherClinicParticipant>> {
  const { data } = await api.post(`/clinic/participants/${participantId}/remind/`, payload);
  return {
    ...data,
    notification: data.notification ?? {
      requested: (data.sent ?? 0) + (data.scheduled ?? 0),
      failed: data.skipped ?? 0,
      send_to: payload.send_to,
    },
  };
}

export async function checkoutParticipant(
  participantId: number,
  payload: {
    send_to: TeacherClinicRecipient;
    confirm_without_arrival?: boolean;
    expected_session_id?: number;
    expected_student_id?: number;
  },
): Promise<Partial<TeacherClinicParticipant>> {
  const res = await api.post(`/clinic/participants/${participantId}/checkout/`, payload);
  return res.data;
}

export async function changeParticipantBooking(
  participantId: number,
  payload: {
    new_session_id: number;
    memo?: string;
    send_to: TeacherClinicRecipient;
    preferred_start_time?: string;
    preferred_end_time?: string;
    booking_start_time?: string;
    booking_end_time?: string;
  },
): Promise<Partial<TeacherClinicParticipant>> {
  const res = await api.post(`/clinic/participants/${participantId}/change-booking/`, payload);
  return res.data;
}

/** 참가자 완료 처리 */
export async function completeParticipant(
  participantId: number,
  payload: { send_to?: TeacherClinicRecipient } = {},
): Promise<Partial<TeacherClinicParticipant>> {
  const res = await api.post(`/clinic/participants/${participantId}/complete/`, payload);
  return res.data;
}

/** 참가자 완료 취소 */
export async function uncompleteParticipant(
  participantId: number,
): Promise<TeacherClinicParticipant> {
  const res = await api.post(`/clinic/participants/${participantId}/uncomplete/`);
  return res.data;
}

/* ─── Session CRUD ─── */
export async function createClinicSession(payload: {
  title?: string;
  date: string;
  start_time: string;
  duration_minutes?: number;
  location: string;
  max_participants: number;
  target_grade?: number | null;
  target_school_type?: string | null;
  section?: number | null;
  allow_multi_slot_booking: boolean;
  allow_time_preference: boolean;
  booking_mode: "fixed_slot" | "time_range";
  booking_interval_minutes: 30 | 60;
  booking_max_stay_minutes: number;
}): Promise<TeacherClinicSession> {
  const res = await api.post("/clinic/sessions/", payload);
  return res.data;
}

export async function updateClinicSession(sessionId: number, payload: Record<string, unknown>) {
  const res = await api.patch(`/clinic/sessions/${sessionId}/`, payload);
  return res.data;
}

export async function deleteClinicSession(sessionId: number) {
  await api.delete(`/clinic/sessions/${sessionId}/`);
}

/* ─── Participant CRUD ─── */
export async function createClinicParticipant(payload: {
  session: number;
  student?: number;
  enrollment_id?: number;
  memo?: string;
  clinic_reason?: string;
}): Promise<TeacherClinicParticipant> {
  const res = await api.post("/clinic/participants/", payload);
  return res.data;
}

export async function createClinicParticipantsBulk(payload: {
  session_ids: number[];
  student_ids: number[];
  booking_start_time?: string;
  booking_end_time?: string;
}): Promise<{ count: number; participants: TeacherClinicParticipant[] }> {
  const res = await api.post("/clinic/participants/bulk-create/", payload);
  return res.data;
}

export async function fetchClinicAvailability(sessionId: number): Promise<ClinicBookingAvailability> {
  const res = await api.get<ClinicBookingAvailability>(`/clinic/sessions/${sessionId}/availability/`);
  return res.data;
}

/* ─── Passcard settings ─── */
export type ClinicColorTuple = [string, string, string];

export type ClinicSettingsPayload = {
  auto_approve_booking?: boolean;
  use_daily_random?: boolean;
  colors?: ClinicColorTuple;
  booking_mode?: "fixed_slot" | "time_range";
  booking_interval_minutes?: 30 | 60;
  booking_max_stay_minutes?: number;
};

export type ClinicSettings = ClinicSettingsPayload & {
  saved_colors?: ClinicColorTuple;
  multi_slot_booking_default?: boolean;
  booking_mode: "fixed_slot" | "time_range";
  booking_interval_minutes: 30 | 60;
  booking_max_stay_minutes: number;
  capabilities?: {
    student_operations: { read: boolean; write: boolean };
    student_contacts: { read: boolean; write: boolean };
    booking_policy: { read: boolean; write: boolean };
  };
};

export async function fetchClinicSettings(): Promise<ClinicSettings> {
  const res = await api.get<ClinicSettings>("/clinic/settings/");
  return res.data;
}

export async function updateClinicSettings(payload: ClinicSettingsPayload): Promise<ClinicSettings> {
  const res = await api.patch<ClinicSettings>("/clinic/settings/", payload);
  return res.data;
}

/* ─── Targets ─── */
export async function fetchClinicTargets(params?: { section_id?: number }) {
  const res = await api.get("/clinic/targets/", { params });
  const raw = res.data;
  return Array.isArray(raw?.results) ? raw.results : Array.isArray(raw) ? raw : [];
}

/* ─── ClinicLink (학습 실패 → 클리닉 대상 연결 SSOT) ─── */
// 차시 진입 시 "이 차시에서 어느 학생이 클리닉 대상인지" 보여주는 본질 데이터.
// ClinicSession (날짜의 클리닉 스케줄) 과 다른 개념: ClinicLink 는 학생×차시 매핑.
export type ClinicLinkRow = {
  id: number;
  enrollment_id: number;
  session: number;
  session_title: string;
  lecture_title: string;
  student_name: string;
  reason: string;
  is_auto: boolean;
  approved: boolean;
  resolved_at: string | null;
  resolution_type: string | null;
  cycle_no: number;
  memo: string | null;
  meta: Record<string, unknown> | null;
};

export async function fetchSessionClinicLinks(sessionId: number, opts?: { unresolvedOnly?: boolean }) {
  const params: Record<string, string | number | boolean> = {
    session: sessionId,
    page_size: 200,
  };
  if (opts?.unresolvedOnly) params.unresolved_only = "true";
  const res = await api.get("/progress/clinic-links/", { params });
  const raw = res.data;
  const list: ClinicLinkRow[] = Array.isArray(raw?.results)
    ? raw.results
    : Array.isArray(raw)
    ? raw
    : [];
  return list;
}
