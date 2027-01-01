import { Link } from "react-router";
import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Button, ICON } from "@/shared/ui/ds";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import type { fetchTodayClasses } from "../todayClasses";
import styles from "./TodayClassesPanel.module.css";

export default function TodayClassesPanel({ classes, time, onRoster }: {
  classes: UseQueryResult<Awaited<ReturnType<typeof fetchTodayClasses>>>;
  time: string;
  onRoster: (id: number) => void;
}) {
  const { data, isPending, isError, isFetching, refetch } = classes;
  return (
    <section className={styles.panel} aria-labelledby="today-classes">
      <header>
        <h2 id="today-classes">오늘 수업</h2>
        <FeatureHelp tone="admin" topic="attendance" title="오늘 수업 출결 안내" ariaLabel="오늘 수업 출결 도움말" />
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
              {!progress ? <button type="button" onClick={() => void refetch()}>출결 확인 필요 · 재조회</button>
                : progress.difference !== null ? <button type="button" onClick={() => onRoster(id)}
                  aria-label={`${lecture} ${title} 미입력 ${progress.missing}명 보기`}>
                  미입력 {progress.missing}명<ChevronRight size={ICON.xs} aria-hidden />
                </button> : progress.total > 0 && <span>{progress.missing ? `미입력 ${progress.missing}명` : "입력 완료"}</span>}
              {progress && (!progress.total ? <small>배정 학생 없음</small> : <>
                <progress value={progress.filled} max={progress.total} aria-label={`${lecture} ${title} 출결 입력`} />
                <small>{progress.filled}/{progress.total}명</small>
              </>)}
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
