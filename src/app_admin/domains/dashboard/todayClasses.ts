import api from "@/shared/api/axios";
import { isApiRecord } from "@/shared/api/response";
import type { Session } from "@/shared/api/contracts/sessions";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";

type DaySession = Session & {
  schedule_dates: NonNullable<Session["schedule_dates"]>;
  lecture_title: string;
  start_time?: string | null;
  end_time?: string | null;
  location?: string | null;
  attendance_filled?: number | null;
  attendance_total?: number | null;
};

const positiveId = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const nullableText = (value: unknown) => value == null || typeof value === "string";
const clock = (time: string | null | undefined) => time?.slice(0, 5);

function isDaySession(row: unknown): row is DaySession {
  return isApiRecord(row) && positiveId(row.id) && positiveId(row.lecture)
    && typeof row.lecture_title === "string"
    && [row.title, row.display_label, row.section_label, row.location, row.start_time, row.end_time].every(nullableText)
    && Array.isArray(row.schedule_dates)
    && row.schedule_dates.every((slot) => isApiRecord(slot) && positiveId(slot.id)
      && typeof slot.date === "string" && typeof slot.label === "string"
      && nullableText(slot.start_time) && nullableText(slot.end_time));
}

function progress({ attendance_filled: filled, attendance_total: total }: DaySession) {
  if (typeof filled !== "number" || typeof total !== "number"
    || !Number.isSafeInteger(filled) || !Number.isSafeInteger(total)
    || filled < 0 || filled > total) return null;
  return { filled, total, missing: total - filled };
}

export async function fetchTodayClasses(day: string, signal: AbortSignal) {
  const { data } = await api.get<unknown>("/lectures/sessions/", {
    params: { date: day, include_progress: 1 }, signal,
  });
  // The staff session endpoint is unpaginated. A partial list cannot establish a daily total.
  if (!Array.isArray(data) || !data.every(isDaySession)) throw new Error("오늘 수업을 확인하지 못했습니다.");
  return data.map((session) => {
    const path = `/workspace/lectures/${session.lecture}/sessions/${session.id}/attendance`;
    // Attendance is counted once per session and day, even if there are several groups.
    const times = session.schedule_dates.length
      ? session.schedule_dates.filter((slot) => slot.date === day).map((slot) => ({
          start: clock(slot.start_time), end: clock(slot.end_time), label: slot.label,
          href: `${path}?schedule=${slot.id}`,
        }))
      : session.date === day ? [{
          start: clock(session.start_time), end: clock(session.end_time), label: session.section_label,
          href: path,
        }] : [];
    if (!times.length) throw new Error("수업 날짜를 확인하지 못했습니다.");
    times.sort((a, b) => (a.start ?? "99").localeCompare(b.start ?? "99"));
    return {
      id: session.id, lecture: session.lecture_title, title: richHtmlToPlainText(formatSessionBlockLabel(session)),
      location: session.location, times, progress: progress(session),
    };
  }).sort((a, b) => (a.times[0].start ?? "99").localeCompare(b.times[0].start ?? "99") || a.id - b.id);
}
