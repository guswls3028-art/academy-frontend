import { ArrowRight, CalendarClock, CircleAlert, CreditCard, Inbox, RefreshCw, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { ICON } from "@/shared/ui/ds";
import type { DashboardAuditEntry, DashboardSummary } from "../api/dashboard.api";
import type { useDashboardSummary } from "../hooks/useDashboard";
import s from "./DashboardPage.module.css";

type SummaryQuery = ReturnType<typeof useDashboardSummary>;

export function UpdatedAt({ timestamp }: { timestamp: number }) {
  return <time>{new Date(timestamp).toLocaleTimeString("ko-KR", {
    timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  })} 기준</time>;
}

export function CheckReport({ check }: { check: DashboardSummary["latest_check"] }) {
  const at = check ? Date.parse(check.created_at) : NaN;
  const stale = Number.isFinite(at) && Date.now() - at > 2 * 60 * 60_000;
  const failed = check?.result === "failed";
  const flagged = check?.triggered_rule_count;
  const label = !check ? "기록 없음" : failed ? "점검 실패" : flagged == null
    ? "결과 확인 필요" : flagged === 0 ? "발견 사항 없음" : `감지된 항목 ${flagged}종`;
  return (
    <Link to="/dev/automation?view=checks" className={s.check}
      data-tone={failed ? "danger" : stale || flagged || flagged == null ? "watch" : "clear"}>
      <strong>최근 전체 점검 · {label}</strong>
      {Number.isFinite(at) && <time>{stale && "2시간 이상 경과 · "}{new Date(at).toLocaleString("ko-KR", {
        timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      })}</time>}
      {check && (failed || flagged !== 0) && <span>{check.summary}</span>}
      <ArrowRight aria-hidden size={ICON.sm} />
    </Link>
  );
}

export function Operations({ query, compact = false }: { query: SummaryQuery; compact?: boolean }) {
  const { user } = useAuth();
  const summary = query.data;
  if (query.isLoading) return <div role="status" className={s.notice}>운영 현황 확인 중…</div>;
  if (query.isError || !summary?.audit || !summary.billing || !summary.maintenance || !summary.inbox) {
    return (
      <div role="alert" className={s.notice}>
        <TriangleAlert size={ICON.sm} /> 운영 현황을 확인하지 못했습니다.
        <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>다시 시도</button>
      </div>
    );
  }

  const items = [
    { name: "실패 작업", hint: "지난 24시간", count: summary.audit.failed_24h, icon: CircleAlert, href: "/dev/automation?view=failures", urgent: true },
    { name: "연체 인보이스", hint: "결제 실패 포함", count: summary.billing.overdue_invoices, icon: CreditCard, href: "/dev/billing?view=attention", urgent: true, billing: true },
    { name: "미처리 문의", hint: "도입·신고 포함", count: summary.inbox.unanswered, icon: Inbox, href: "/dev/inbox" },
    { name: "구독 만료 예정", hint: "오늘부터 7일 이내", count: summary.billing.expiring_7d, icon: CalendarClock, href: "/dev/billing?view=expiring", billing: true },
  ].filter(item => !compact || item.href !== "/dev/inbox")
    .sort((a, b) => Number(b.count > 0) - Number(a.count > 0));
  const count = items.filter(item => item.count > 0).length;
  const maintenance = summary.maintenance;
  return (
    <section className={s.signals} data-compact={compact} aria-label="운영 현황">
      <header className={s.sectionHead}>
        <h2>{compact ? "오늘의 운영" : "우선 확인 항목"}</h2>
        {compact
          ? <Link to="/dev/dashboard">대시보드 <ArrowRight size={ICON.sm} /></Link>
          : <span>{count ? `${count}개 항목을 우선 확인하세요` : "네 항목 모두 대기 건 없음"}</span>}
      </header>
      <CheckReport check={summary.latest_check} />
      <div className={s.lines}>
        {items.map(item => {
          const restricted = item.billing && !user?.is_superuser;
          const content = (
            <>
              <item.icon size={ICON.md} aria-hidden />
              <div><strong>{item.name}</strong><small>{item.hint}{restricted && " · 상세는 슈퍼유저 전용"}</small></div>
              <b>{item.count.toLocaleString("ko-KR")}건</b>
              {!restricted && <ArrowRight size={ICON.sm} aria-hidden />}
            </>
          );
          const tone = item.count ? item.urgent ? "danger" : "watch" : "clear";
          return restricted
            ? <div className={s.line} key={item.name} data-tone={tone}>{content}</div>
            : <Link className={s.line} key={item.name} data-tone={tone} to={item.href}>{content}</Link>;
        })}
      </div>
      <div className={s.foot}>
        <span data-active={maintenance.enabled_for_all || maintenance.enabled_count > 0}>
          {maintenance.enabled_for_all ? "전체 점검 모드" : `점검 모드 ${maintenance.enabled_count} / ${maintenance.total}곳`}
        </span>
        <span>운영 현황 <UpdatedAt timestamp={query.dataUpdatedAt} /></span>
      </div>
    </section>
  );
}

function groupEvents(events: DashboardAuditEntry[]) {
  const groups = new Map<string, DashboardAuditEntry[]>();
  for (const event of events) {
    const key = JSON.stringify([event.action, event.tenant_code, event.result, event.actor]);
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.values()];
}

function eventTime(entry: DashboardAuditEntry) {
  return entry.created_at
    ? new Date(entry.created_at).toLocaleString("ko-KR", {
      timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }) : "시각 미상";
}

export function RecentActivity({ summary }: { summary: DashboardSummary }) {
  const groups = groupEvents(summary.audit.recent);
  return (
    <section className={s.history}>
      <header className={s.sectionHead}>
        <h2>최근 활동</h2>
        <Link to="/dev/automation">감사 로그 <ArrowRight size={ICON.sm} /></Link>
      </header>
      {groups.length === 0 && <p>아직 기록된 작업이 없습니다.</p>}
      {groups.map(group => {
        const first = group[0];
        return (
          <details key={first.id} className={s.event}>
            <summary>
              <span data-failed={first.result === "failed"}>{first.result === "failed" ? "실패" : "성공"}</span>
              <div>
                <strong>{first.summary || first.action}</strong>
                <small>{first.tenant_name || first.tenant_code || "플랫폼"} · {first.actor} · {eventTime(first)}</small>
              </div>
              <b>{group.length > 1 ? `${group.length}건` : "상세"}</b>
            </summary>
            <div className={s.records}>
              <code>{first.action}</code>
              {group.map(event => <p key={event.id}><time>{eventTime(event)}</time> {event.summary || event.action}</p>)}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function RefreshButton({ busy, refresh }: { busy: boolean; refresh: () => void }) {
  return (
    <button type="button" className={s.refresh} disabled={busy} onClick={refresh} aria-label="새로고침">
      <RefreshCw size={ICON.sm} aria-hidden /><span>새로고침</span>
    </button>
  );
}
