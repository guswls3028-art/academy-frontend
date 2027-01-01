import api from "@/shared/api/axios";
import { isApiRecord } from "@/shared/api/response";
import type { Session } from "./sessions";

export type TodayAttendance = Pick<Session, "id" | "lecture" | "title" | "order" | "date" | "schedule_dates"> & {
  lecture_title?: string;
  attendance_total?: number | null;
  attendance_filled?: number | null;
  attendance_roster_total?: number | null;
  attendance_unset?: number | null;
  attendance_roster_difference?: number | null;
};

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const id = (n: unknown): n is number => count(n) && n > 0;

export function todayProgress(row: TodayAttendance) {
  // Only a fully absent extension is a legacy response. A partial read is not a zero.
  if ("attendance_unset" in row || "attendance_roster_total" in row || "attendance_roster_difference" in row) {
    const { attendance_roster_total: total, attendance_unset: missing, attendance_roster_difference: difference } = row;
    if (!count(total) || !count(missing) || !count(difference) || missing > total) return null;
    if (("attendance_filled" in row && row.attendance_filled !== total - missing)
      || ("attendance_total" in row && row.attendance_total !== total + difference)) return null;
    return { total, filled: total - missing, missing, difference };
  }
  const { attendance_total: total, attendance_filled: filled } = row;
  if (!count(total) || !count(filled) || filled > total) return null;
  return { total, filled, missing: total - filled, difference: null };
}

export function todaySummary(sessions: TodayAttendance[]) {
  const summary = { total: 0, filled: 0, missing: 0, canOpen: sessions.length > 0 && "attendance_unset" in sessions[0] };
  for (const session of sessions) {
    const progress = todayProgress(session);
    if (!progress || (progress.difference !== null) !== summary.canOpen) return null;
    summary.total += progress.total;
    summary.filled += progress.filled;
    summary.missing += progress.missing;
  }
  return summary;
}

type Student = { enrollment_id: number; student_name: string; schedule_id: number | null };
type UnsetStudent = Student & { attendance_id: number };
type Roster = {
  unset: UnsetStudent[];
  roster_difference: Student[];
};

export async function fetchTodayRoster(session: TodayAttendance, date: string, signal: AbortSignal): Promise<Roster> {
  const { data } = await api.get<unknown>(`/lectures/sessions/${session.id}/attendance-roster/`, { params: { date }, signal });
  const schedules = session.schedule_dates ?? [];
  const enrolled = new Set<number>();
  const valid = (student: unknown): student is Student => {
    if (!isApiRecord(student) || !id(student.enrollment_id) || enrolled.has(student.enrollment_id)
      || typeof student.student_name !== "string" || !student.student_name.trim()) return false;
    enrolled.add(student.enrollment_id);
    return schedules.length
      ? schedules.some(s => s.date === date && s.id === student.schedule_id)
      : session.date === date && student.schedule_id === null;
  };
  const attendance = new Set<number>();
  const validUnset = (row: unknown): row is UnsetStudent => {
    if (!isApiRecord(row) || !id(row.attendance_id) || attendance.has(row.attendance_id)) return false;
    attendance.add(row.attendance_id);
    return valid(row);
  };
  if (!isApiRecord(data) || data.session_id !== session.id || data.date !== date
    || !Array.isArray(data.unset) || !data.unset.every(validUnset)
    || !Array.isArray(data.roster_difference) || !data.roster_difference.every(valid)) {
    throw new Error("수업일과 출결 명단을 확인하지 못했습니다.");
  }
  return { unset: data.unset, roster_difference: data.roster_difference };
}
