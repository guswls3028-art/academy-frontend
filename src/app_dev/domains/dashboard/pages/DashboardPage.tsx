import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { paymentNoticeRoot } from "@/shared/api/contracts/paymentNotices";
import PaymentNotices from "@/shared/product/PaymentNotices";
import { useDashboardSummary } from "../hooks/useDashboard";
import type { DashboardSummary } from "../api/dashboard.api";
import { Operations, RecentActivity, RefreshButton } from "./Operations";
import s from "./DashboardPage.module.css";

export default function DashboardPage() {
  const query = useDashboardSummary();
  const client = useQueryClient();
  const data = query.isSuccess ? query.data : undefined;
  const ready = data?.tenants && data?.users && data.billing && data.audit?.recent;
  return (
    <main className={s.dashboard}>
      <header className={s.heading}>
        <h1>운영 대시보드</h1>
        <RefreshButton busy={query.isFetching} refresh={() => {
          void query.refetch();
          void client.invalidateQueries({ queryKey: paymentNoticeRoot });
        }} />
      </header>
      <PaymentNotices platform />
      <div className={s.columns}>
        <div>
          <Operations query={query} />
          {ready && <RecentActivity summary={data} />}
        </div>
        {ready && (
          <div>
            <section className={s.metrics}>
              <h2>구독과 이용 현황</h2>
              <dl>
                <div><dt>월 반복 매출 <small>부가세 별도</small></dt><dd>{(data.billing.mrr_supply_amount ?? data.billing.mrr).toLocaleString("ko-KR")}원</dd></div>
                <div><dt>30일 결제액</dt><dd>{data.billing.paid_30d.toLocaleString("ko-KR")}원</dd></div>
                <div><dt>활성 테넌트</dt><dd>{data.tenants.active} / {data.tenants.total}곳</dd></div>
                <div><dt>활성 사용자</dt><dd>{data.users.total.toLocaleString("ko-KR")}명</dd></div>
                <div><dt>신규 사용자 7일</dt><dd>{data.users.signups_7d.toLocaleString("ko-KR")}명</dd></div>
              </dl>
              <Link to="/dev/product-analytics">기능별 이용 내역 보기 →</Link>
            </section>
            <Signups summary={data} />
            <nav className={s.shortcuts} aria-label="빠른 실행">
              <Link to="/dev/tenants">학원 관리</Link>
              <Link to="/dev/inbox?view=landing-design">홈페이지 디자인</Link>
              <Link to="/dev/automation?view=cron">예약 작업</Link>
            </nav>
          </div>
        )}
      </div>
    </main>
  );
}

function Signups({ summary }: { summary: DashboardSummary }) {
  const series = new Map(summary.tenants.signup_series_30d.map(row => [row.date, row.count]));
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const end = Date.parse(today);
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(end - (29 - i) * 86_400_000).toISOString().slice(0, 10);
    return { date, count: series.get(date) ?? 0 };
  });
  const total = days.reduce((sum, row) => sum + row.count, 0);
  const max = Math.max(1, ...days.map(row => row.count));
  return (
    <section className={s.trend}>
      <header className={s.sectionHead}><h2>신규 테넌트 30일</h2><strong>{total}곳</strong></header>
      <p>최근 7일 가입 {summary.tenants.new_7d}곳</p>
      <svg className={s.bars} role="img" aria-label={`최근 30일 신규 테넌트 ${total}곳`}
        viewBox="0 0 360 100" preserveAspectRatio="none">
        {days.map((row, index) => {
          const height = Math.max(4, 100 * row.count / max);
          return <rect key={row.date} x={index * 12} y={100 - height} width={9} height={height}
            rx={2} data-empty={!row.count}><title>{row.date} · {row.count}곳</title></rect>;
        })}
      </svg>
      <div className={s.foot}><span>{days[0].date.slice(5)}</span><span>{today.slice(5)}</span></div>
      {total > 0 && <details><summary>가입한 날짜별로 보기</summary>
        {days.filter(row => row.count > 0).map(row => <p key={row.date}>{row.date} · {row.count}곳</p>)}
      </details>}
    </section>
  );
}
