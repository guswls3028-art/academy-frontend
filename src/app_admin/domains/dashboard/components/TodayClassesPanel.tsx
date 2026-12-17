import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Button, ICON } from "@/shared/ui/ds";
import { fetchTodayClasses } from "../todayClasses";
import { adminDashboardQueryKeys } from "../queryKeys";
import styles from "./TodayClassesPanel.module.css";

const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" });
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export default function TodayClassesPanel() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const day = dateFormat.format(now);
  const time = timeFormat.format(now);
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: adminDashboardQueryKeys.todayClasses(day),
    queryFn: ({ signal }) => fetchTodayClasses(day, signal),
    refetchInterval: 60_000, refetchOnMount: "always", refetchOnWindowFocus: "always", retry: false,
  });

  return (
    <section className={styles.panel} aria-labelledby="today-classes">
      <header>
        <h2 id="today-classes">오늘 수업</h2>
        <span>{day.slice(5).replace("-", "월 ")}일</span>
        <Link to="/workspace/lectures">강의 목록<ChevronRight size={ICON.sm} aria-hidden /></Link>
      </header>
      {isPending ? <p role="status">수업을 불러오는 중…</p>
        : isError ? <div className={styles.error} role="alert">오늘 수업을 불러오지 못했습니다.
          <Button size="sm" onClick={() => void refetch()} loading={isFetching}>다시 불러오기</Button>
        </div>
        : !data.length ? <p>오늘 예정된 수업이 없습니다.</p>
        : <ul>{data.map(({ id, lecture, title, location, progress, times }) => (
          <li key={id}>
            <div className={styles.lesson}>
              <strong>{lecture}</strong>
              <span>{[title, location].filter(Boolean).join(" · ")}</span>
            </div>
            <div className={styles.progress}>
              {times.length > 1 && <small>오늘 합계</small>}
              {!progress ? "출결 확인 필요" : !progress.total ? "배정 학생 없음" : <>
                <span>{progress.missing ? `미입력 ${progress.missing}명` : "입력 완료"}</span>
                <progress value={progress.filled} max={progress.total} aria-label={`${lecture} ${title} 출결 입력`} />
                <small>{progress.filled}/{progress.total}명</small>
              </>}
            </div>
            <div className={styles.times}>
              {times.map(({ href, start, end, label }) => {
                const live = start && end && start <= time && time < end;
                const range = start ? [start, end].filter(Boolean).join("–") : "시간 미정";
                return <Link key={href} to={href} aria-label={`${lecture} ${title} ${label || ""} ${range} 출결`}>
                  <span>{live && <b>진행 중</b>}{range}{label && ` · ${label}`}</span>
                  <strong>출결<ChevronRight size={ICON.sm} aria-hidden /></strong>
                </Link>;
              })}
            </div>
          </li>
        ))}</ul>}
    </section>
  );
}
