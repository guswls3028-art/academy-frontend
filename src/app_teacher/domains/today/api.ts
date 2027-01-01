// PATH: src/app_teacher/domains/today/api.ts
// 오늘 수업 데이터 — 기존 sessions/attendance API 래핑
import api from "@/shared/api/axios";
import type { TodayAttendance } from "@/shared/api/contracts/todayAttendance";

export interface TodaySession extends TodayAttendance {
  section?: number | null;
  section_label?: string | null;
  date: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
}

/** Resolve each actual class date before choosing a Today shortcut. */
export function todaySessionEntries(sessions: TodaySession[], date: string) {
  return sessions.flatMap(session => {
    const route = `/workspace/mobile/classes/${session.lecture}/sessions/${session.id}`;
    const title = session.lecture_title || session.title;
    if (!session.schedule_dates?.length) {
      return [{ startTime: session.start_time ?? null, endTime: session.end_time ?? null, label: title, route }];
    }
    return session.schedule_dates.filter(schedule => schedule.date === date).map(schedule => ({
      startTime: schedule.start_time ?? null,
      endTime: schedule.end_time ?? null,
      label: `${title} · ${schedule.label}`,
      route: `${route}?schedule=${schedule.id}`,
    }));
  });
}

/**
 * 오늘 세션 목록 — GET /api/v1/lectures/sessions/?date=YYYY-MM-DD&include_progress=1
 *
 * include_progress=1: 서버의 수업일별 실제 출결 명단 집계 포함.
 */
export async function fetchTodaySessions(date: string): Promise<TodaySession[]> {
  const res = await api.get("/lectures/sessions/", {
    params: { date, page_size: 50, include_progress: 1 },
  });
  const raw = res.data;
  const sessions: TodaySession[] | undefined = Array.isArray(raw) ? raw
    : Array.isArray(raw?.results) && !raw.next && (raw.count == null || raw.count === raw.results.length) ? raw.results : undefined;
  const valid = (s: TodaySession) => {
    if (!s || !Number.isSafeInteger(s.id) || s.id <= 0 || !Number.isSafeInteger(s.lecture) || s.lecture <= 0) return false;
    const slots = s.schedule_dates ?? [];
    if (!Array.isArray(slots) || !slots.every(slot => slot && Number.isSafeInteger(slot.id) && slot.id > 0
      && typeof slot.date === "string" && typeof slot.label === "string")) return false;
    return !("attendance_unset" in s) || (slots.length ? slots.some(slot => slot.date === date) : s.date === date);
  };
  if (!sessions?.every(valid) || new Set(sessions.map(s => s.id)).size !== sessions.length) {
    throw new Error("오늘 수업 전체를 확인하지 못했습니다.");
  }
  return sessions;
}
