import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import { Button } from "@/shared/ui/ds";

type Session = components["schemas"]["LectureSession"];
type ActiveLecture = { id: number; title: string; start_date?: string | null; end_date?: string | null };
type Slot = { start: number; end: number; time: string; title: string; detail: string; href: string };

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
        start, end, time: `${entry.start_time!.slice(0, 5)}–${entry.end_time!.slice(0, 5)}`,
        title: course.title || session.lecture_title, detail: [...new Set(labels)].join(" · "),
        href: `/workspace/lectures/${course.id}/sessions/${session.id}/attendance${scope}`,
      });
    }
  }
  slots.sort((a, b) => a.end - b.end || a.start - b.start || a.href.localeCompare(b.href));
  return { slots, unscheduled };
}

export default function CurrentLectureSessions({ lectures, loading }: { lectures: ActiveLecture[]; loading: boolean }) {
  const [now, setNow] = useState(Date.now);
  const date = kstDate.format(now);
  const query = useQuery({
    queryKey: assessmentKeys.sessions(date),
    queryFn: ({ signal }) => fetchDay(date, signal),
    staleTime: 60_000, refetchInterval: 300_000, retry: false,
  });
  const { slots, unscheduled } = useMemo(() => daySlots(query.data ?? [], lectures, date), [query.data, lectures, date]);
  useEffect(() => {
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
  }, [now, slots]);
  const current = slots.filter(slot => slot.start <= now && now < slot.end);
  return (
    <section aria-label="현재 수업" className="min-w-0 rounded-lg border border-[var(--color-border)] p-4">
      <h2 className="text-sm font-semibold">현재 수업</h2>
      {query.isError ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span role="alert">오늘 수업 일정을 불러오지 못했습니다.</span>
          <Button size="sm" intent="secondary" onClick={() => void query.refetch()}>오늘 일정 다시 불러오기</Button>
        </div>
      ) : query.isPending || loading ? (
        <p role="status" className="mt-2 text-sm">오늘 수업 일정을 불러오는 중…</p>
      ) : current.length ? (
        <ul className="mt-2 grid gap-3">
          {current.map(slot => {
            const pct = Math.floor((now - slot.start) * 100 / (slot.end - slot.start));
            const minutes = Math.ceil((slot.end - now) / 60_000);
            return (
              <li key={slot.href} className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-xs font-semibold text-[var(--color-primary)]">수업 중</span>
                    <strong className="min-w-0 max-w-full [overflow-wrap:anywhere]">{slot.title}</strong>
                  </div>
                  {slot.detail && <p className="text-sm [overflow-wrap:anywhere]">{slot.detail}</p>}
                  <p className="text-xs tabular-nums text-[var(--color-text-muted)]">{slot.time} · 종료까지 {minutes}분</p>
                  <progress className="mt-1 block h-1 w-full max-w-64" aria-label={`${slot.title} ${slot.detail} 진행률`} max={100} value={pct} />
                </div>
                <Link to={slot.href} aria-label={`${slot.title} ${slot.detail} 수업 바로가기`}
                  className="inline-flex min-h-11 items-center justify-self-start text-sm font-semibold text-[var(--color-primary)] underline">
                  수업 바로가기
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-[var(--color-text-muted)]">지금 진행 중인 수업이 없습니다.{unscheduled > 0 && ` · 시간 미확정 ${unscheduled}건`}</p>
      )}
    </section>
  );
}
