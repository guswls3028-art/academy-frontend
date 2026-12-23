import { ChevronRight } from "lucide-react";
import { Badge, Button, ICON } from "@/shared/ui/ds";

import type { ArrivalOverview, ArrivalOverviewItem } from "@/shared/api/contracts/arrivalOverview";
import styles from "./ArrivalOperationsBoard.module.css";

type ArrivalOperationsBoardProps = {
  data?: ArrivalOverview;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onNavigate: (item: ArrivalOverviewItem) => void;
  onOpenSupplement: () => void;
  onOpenClinic: () => void;
};

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
});

function localDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function sourceLabel(source: ArrivalOverviewItem["source"]): string {
  return source === "supplement" ? "보강" : "클리닉";
}

function groupByTime(items: ArrivalOverviewItem[]) {
  const groups = new Map<string, ArrivalOverviewItem[]>();
  for (const item of items) {
    const key = item.time ?? "시간 미정";
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b, "ko", { numeric: true }));
}

function groupByDate(items: ArrivalOverviewItem[]) {
  const groups = new Map<string, ArrivalOverviewItem[]>();
  for (const item of items) {
    if (!item.date) continue;
    const group = groups.get(item.date) ?? [];
    group.push(item);
    groups.set(item.date, group);
  }
  return Array.from(groups.entries());
}

export function ArrivalOperationsBoard({
  data,
  loading,
  error,
  onRetry,
  onNavigate,
  onOpenSupplement,
  onOpenClinic,
}: ArrivalOperationsBoardProps) {
  if (loading) {
    return <section id="arrival-overview" className={styles.board} aria-label="등원 예정 불러오는 중">
      <p role="status">보강·클리닉 등원을 불러오는 중…</p>
    </section>;
  }
  if (error || !data) {
    return <section id="arrival-overview" className={styles.board} aria-label="등원 예정 오류">
      <div className={styles.actions} role="alert">
        등원 예정 현황을 불러오지 못했습니다.
        <Button size="sm" onClick={onRetry}>다시 불러오기</Button>
      </div>
    </section>;
  }

  const today = data.items.filter(item => item.date === data.today);
  const upcoming = data.items.filter(item => item.date && item.date > data.today);
  const overdue = today.filter(item => item.is_overdue).length;
  return (
    <section id="arrival-overview" className={styles.board} aria-labelledby="arrival-overview-title">
      <header>
        <h2 id="arrival-overview-title">오늘 등원 예정</h2>
        {overdue > 0 && <Badge tone="warning" size="sm">예정 시간 지남 {overdue}건</Badge>}
      </header>
      {today.length === 0 ? (
        <div className={styles.actions}>
          <p>예정된 보강·클리닉 등원이 없습니다.</p>
          <Button size="sm" intent="secondary" onClick={onOpenSupplement}>강의에서 보강 입력</Button>
          <Button size="sm" intent="secondary" onClick={onOpenClinic}>클리닉 예약 보기</Button>
        </div>
      ) : groupByTime(today).map(([time, items]) => (
        <div key={time} className={styles.slot}>
          <strong>{time}</strong>
          <div>
            {items.map(item => (
              <button key={item.key} type="button" onClick={() => onNavigate(item)}
                aria-label={`${item.student_name} ${sourceLabel(item.source)} 상세로 이동`}>
                <span className={styles.student}>
                  <Badge size="sm" tone={item.source === "supplement" ? "warning" : "info"}>{sourceLabel(item.source)}</Badge>
                  <strong>{item.student_name}</strong>
                  {item.is_overdue && <Badge tone="danger" size="sm">확인 필요</Badge>}
                  {item.is_resolved && <Badge tone="success" size="sm">처리됨</Badge>}
                </span>
                <small>{[item.lecture_title, item.location, item.memo].filter(Boolean).join(" · ")}</small>
                <ChevronRight size={ICON.sm} aria-hidden />
              </button>
            ))}
          </div>
        </div>
      ))}
      {upcoming.length > 0 && (
        <details className={styles.future}>
          <summary>오늘 이후 일정 {upcoming.length}건 <ChevronRight size={ICON.sm} aria-hidden /></summary>
          {groupByDate(upcoming).map(([date, items]) => (
            <div key={date} className={styles.slot}>
              <strong>{SHORT_DATE_FORMATTER.format(localDate(date))}</strong>
              <div>{items.map(item => (
                <button key={item.key} type="button" onClick={() => onNavigate(item)}>
                  <span className={styles.student}>{item.time ?? "시간 미정"} <strong>{item.student_name}</strong></span>
                  <small>{sourceLabel(item.source)}</small>
                  <ChevronRight size={ICON.sm} aria-hidden />
                </button>
              ))}</div>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
