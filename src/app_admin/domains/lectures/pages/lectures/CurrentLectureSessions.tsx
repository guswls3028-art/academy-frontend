import { Link } from "react-router";
import { Badge, Button } from "@/shared/ui/ds";
import type { useLectureDay } from "./useLectureDay";

export default function CurrentLectureSessions({ day, loading, jsw }: {
  day: ReturnType<typeof useLectureDay>;
  loading: boolean;
  jsw: boolean;
}) {
  const { query, current, upcoming, now, unscheduled } = day;
  const unconfirmed = unscheduled > 0 ? ` · 시간 미확정 ${unscheduled}건` : "";
  return (
    <section aria-label="현재 수업" className="lecture-day">
      {query.isError ? (
        <div className="lecture-day-note">
          <span role="alert">오늘 수업 일정을 불러오지 못했습니다.</span>
          <Button size="sm" intent="secondary" onClick={() => void query.refetch()}>오늘 일정 다시 불러오기</Button>
        </div>
      ) : query.isPending || loading ? (
        <p role="status" className="lecture-day-note">오늘 수업 일정을 불러오는 중…</p>
      ) : current.length ? (
        <ul>
          {current.map(slot => {
            const pct = Math.floor((now - slot.start) * 100 / (slot.end - slot.start));
            const minutes = Math.ceil((slot.end - now) / 60_000);
            return (
              <li key={slot.href}>
                <Link to={slot.href} aria-label={`${slot.title} ${slot.detail} ${jsw ? "수업 바로가기" : "출결 열기"} · ${slot.time} · 종료까지 ${minutes}분`}>
                  {jsw ? <span className="lecture-day__live-label" aria-hidden="true">LIVE</span>
                    : <Badge tone="primary" size="sm">수업 중</Badge>}
                  <div className="lecture-day__name">
                    <strong>{slot.title}</strong>
                    <span>{slot.time}{slot.detail && ` · ${slot.detail}`}</span>
                  </div>
                  <div className="lecture-day__meter">
                    <span>{jsw && "수업 중 · "}종료까지 {minutes}분</span>
                    <progress aria-label={`${slot.title} ${slot.detail} 진행률`} max={100} value={pct} />
                    {jsw && <span className="lecture-day__range">
                      <span aria-hidden="true">{slot.time.slice(0, 5)}</span>
                      수업 바로가기 →
                      <span aria-hidden="true">{slot.time.slice(-5)}</span>
                    </span>}
                  </div>
                  {!jsw && <span className="lecture-day__action">출결 열기 →</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : upcoming ? (
        <div className="lecture-day-note">
          <span>다음 수업</span><strong>{upcoming.title}</strong>
          <span>{upcoming.detail}{unconfirmed}</span>
          <time dateTime={new Date(upcoming.start).toISOString()}>오늘 {upcoming.time.slice(0, 5)} 시작</time>
        </div>
      ) : (
        <p className="lecture-day-note">지금 수업 중인 강의가 없습니다.{unconfirmed}</p>
      )}
    </section>
  );
}
