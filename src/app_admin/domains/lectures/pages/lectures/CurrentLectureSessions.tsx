import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { Button } from "@/shared/ui/ds";

type Session = components["schemas"]["LectureSession"];
type ActiveLecture = { id: number; title: string; start_date?: string | null; end_date?: string | null };
type Slot = { lectureId: number; start: number; end: number; time: string; title: string; detail: string; href: string };

const kstDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});

async function fetchDay(date: string, signal: AbortSignal): Promise<Session[]> {
  const { data } = await api.get("/lectures/sessions/", { params: { date }, signal });
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  throw new Error("수업 일정 응답을 확인할 수 없습니다.");
}

function kstTime(date: string, time: string | null | undefined): number {
  if (!time || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/.test(time)) return NaN;
  return Date.parse(`${date}T${time}+09:00`);
}

function daySlots(sessions: Session[], lectures: ActiveLecture[], date: string) {
  const courses = new Map(lectures.map(course => [course.id, course]));
  const slots: Slot[] = [];
  let unscheduled = 0;
  for (const session of sessions) {
    const course = courses.get(session.lecture);
    if (!course || !Number.isSafeInteger(session.id) || session.id <= 0) continue;
    if ((course.start_date && date < course.start_date) || (course.end_date && date > course.end_date)) continue;
    const hasDates = Boolean(session.schedule_dates?.length);
    const entries = hasDates ? session.schedule_dates : [{
      id: null, date: session.date, label: "", start_time: session.start_time, end_time: session.end_time,
    }];
    for (const entry of entries) {
      if (entry.date !== date) continue;
      const start = kstTime(date, entry.start_time);
      const end = kstTime(date, entry.end_time);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || (hasDates && !(entry.id && entry.id > 0))) {
        unscheduled++;
        continue;
      }
      const labels = [session.section_label, session.title || session.display_label, entry.label].filter(Boolean);
      const scope = entry.id ? `?schedule=${entry.id}` : "";
      slots.push({
        lectureId: course.id, start, end, time: `${entry.start_time!.slice(0, 5)}–${entry.end_time!.slice(0, 5)}`,
        title: course.title || session.lecture_title, detail: [...new Set(labels)].join(" · "),
        href: `/workspace/lectures/${course.id}/sessions/${session.id}/attendance${scope}`,
      });
    }
  }
  slots.sort((a, b) => a.end - b.end || a.start - b.start || a.href.localeCompare(b.href));
  return { slots, unscheduled };
}

export function useLectureDay(lectures: ActiveLecture[], enabled: boolean) {
  const [now, setNow] = useState(Date.now);
  const date = kstDate.format(now);
  const query = useQuery({
    enabled,
    queryKey: assessmentKeys.sessions(date),
    queryFn: ({ signal }) => fetchDay(date, signal),
    staleTime: 60_000, refetchInterval: 300_000, retry: false,
  });
  const { slots, unscheduled } = useMemo(
    () => enabled && query.isSuccess ? daySlots(query.data, lectures, date) : { slots: [], unscheduled: 0 },
    [enabled, query.isSuccess, query.data, lectures, date],
  );
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    let next = now - (now % 60_000) + 60_000;
    for (const { start, end } of slots) {
      if (start > now) next = Math.min(next, start);
      if (end > now) next = Math.min(next, end);
    }
    const timer = window.setTimeout(tick, Math.max(1, next - Date.now()));
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, now, slots]);
  // Reuse the daily schedule for the banner and rows. Never infer a time from the course label.
  const markers = new Map<number, { live: boolean; text: string }>();
  const upcoming = slots.filter(slot => slot.start > now).sort((a, b) => a.start - b.start);
  const current = slots.filter(slot => slot.start <= now && now < slot.end);
  for (const slot of upcoming) {
    if (!markers.has(slot.lectureId)) {
      markers.set(slot.lectureId, { live: false, text: `오늘 ${slot.time.slice(0, 5)} 시작` });
    }
  }
  for (const slot of current) markers.set(slot.lectureId, { live: true, text: "수업 중" });
  return { query, current, upcoming: upcoming[0], markers, now, unscheduled };
}

export default function CurrentLectureSessions({ day, loading }: {
  day: ReturnType<typeof useLectureDay>;
  loading: boolean;
}) {
  const { query, current, upcoming, now, unscheduled } = day;
  const unconfirmed = unscheduled > 0 ? ` · 시간 미확정 ${unscheduled}건` : "";
  return (
    <section aria-label="현재 수업" className="jsw-schedule">
      {query.isError ? (
        <div className="jsw-schedule-note">
          <span role="alert">오늘 수업 일정을 불러오지 못했습니다.</span>
          <Button size="sm" intent="secondary" onClick={() => void query.refetch()}>오늘 일정 다시 불러오기</Button>
        </div>
      ) : query.isPending || loading ? (
        <p role="status" className="jsw-schedule-note">오늘 수업 일정을 불러오는 중…</p>
      ) : current.length ? (
        <ul>
          {current.map(slot => {
            const pct = Math.floor((now - slot.start) * 100 / (slot.end - slot.start));
            const minutes = Math.ceil((slot.end - now) / 60_000);
            return (
              <li key={slot.href}>
                <Link to={slot.href} aria-label={`${slot.title} ${slot.detail} 수업 바로가기 · ${slot.time} · 종료까지 ${minutes}분`}>
                  <span className="jsw-live-label" aria-hidden="true">LIVE</span>
                  <div className="jsw-session-name">
                    <strong>{slot.title}</strong>
                    <span>{slot.time}{slot.detail && ` · ${slot.detail}`}</span>
                  </div>
                  <div className="jsw-session-meter">
                    <span>수업 중 · 종료까지 {minutes}분</span>
                    <progress aria-label={`${slot.title} ${slot.detail} 진행률`} max={100} value={pct} />
                    <span>수업 바로가기 →</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : upcoming ? (
        <div className="jsw-schedule-note">
          <span>다음 수업</span><strong>{upcoming.title}</strong>
          <span>{upcoming.detail}{unconfirmed}</span>
          <time dateTime={new Date(upcoming.start).toISOString()}>오늘 {upcoming.time.slice(0, 5)} 시작</time>
        </div>
      ) : (
        <p className="jsw-schedule-note">지금 수업 중인 강의가 없습니다.{unconfirmed}</p>
      )}
    </section>
  );
}
