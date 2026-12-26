import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { getStudentSupportAccessToken } from "@/shared/auth/supportPreviewSession";
import { overdueQuery } from "@/shared/api/contracts/paymentNotices";
import { useProgram } from "@/shared/program";
import { Button, ICON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalHeader } from "@/shared/ui/modal";
import { academyDate } from "@/shared/utils/localDate";
import { getLocalItem, setLocalItem } from "@/shared/utils/safeLocalStorage";
import { dottedDateText, wonText } from "@/shared/utils/displayText";
import styles from "./OverdueReminder.module.css";

export default function OverdueReminder() {
  const { user } = useAuth();
  const { program, tenantMismatch } = useProgram();
  if (!user || !program?.tenantCode || tenantMismatch || getStudentSupportAccessToken()
    || !["owner", "admin", "teacher", "staff"].includes(user.tenantRole ?? "")) return null;
  const scope = `billing.reminder.v1:${program.tenantCode}:${user.id}`;
  return <Reminder key={scope} scope={scope} tenant={program.tenantCode}
    userId={user.id} owner={user.tenantRole === "owner"} />;
}

function Reminder({ scope, tenant, userId, owner }: {
  scope: string; tenant: string; userId: number; owner: boolean;
}) {
  const [hidden, setHidden] = useState(() => getLocalItem(scope));
  const [page, setPage] = useState(0);
  const overview = useQuery(overdueQuery(tenant, userId, 1));
  const first = overview.data?.results[0];
  const total = overview.data?.count ?? 0;
  const signature = overview.data?.results.map(row => `${row.days_overdue}-${row.state}`).join(",");
  const stamp = `${academyDate()}:${total}:${signature}`;
  const close = () => setPage(0);
  if (overview.isPending) return null;
  if (overview.isError && !page) return (
    <div className={styles.bar} role="status" data-overdue-strip>
      이용료 기한을 확인하지 못했습니다.
      <button type="button" disabled={overview.isFetching} onClick={() => void overview.refetch()}>다시 확인</button>
    </div>
  );
  if (!first || !total || (hidden === stamp && !page)) return null;
  return (
    <>
      <aside className={styles.bar} aria-label="이용료 기한 알림" data-overdue-strip>
        <button className={styles.open} type="button" aria-haspopup="dialog" onClick={() => setPage(1)}>
          <CalendarClock size={ICON.md} aria-hidden />
          <span role="status">이용료 납부 기한 경과 <strong>{total}건</strong></span>
          <span className={styles.hint}>가장 오래된 기한 {dottedDateText(first.due_date)} · {first.days_overdue}일 경과</span>
          <span className={styles.inspect}>내역 확인 <ChevronRight size={ICON.sm} aria-hidden /></span>
        </button>
        <button className={styles.dismiss} type="button" onClick={() => {
          setLocalItem(scope, stamp);
          setHidden(stamp);
        }}>오늘 숨기기</button>
      </aside>
      {page > 0 && <AdminModal open onClose={close} noMinimize trapFocus size="md">
        <ModalHeader title="기한이 지난 이용료" description="입금 확인 대기 중인 신고는 제외했습니다." />
        <ModalBody>
          <div className={styles.body}>
            <p>이미 이체했다면 다시 입금하지 마세요. {owner
              ? "결제 설정에서 청구번호와 입금 신고 상태를 확인해 주세요."
              : "입금 신고와 증빙 확인은 원장 계정에서 할 수 있습니다."}</p>
            <OverdueRows page={page} tenant={tenant} userId={userId} change={setPage} />
            {owner && <Link className={styles.manage} onClick={close} to="/workspace/settings/billing?view=overdue">
              기한 경과 청구서 보기 <ChevronRight size={ICON.sm} aria-hidden />
            </Link>}
          </div>
        </ModalBody>
      </AdminModal>}
    </>
  );
}

function OverdueRows({ page, tenant, userId, change }: {
  page: number; tenant: string; userId: number; change: (page: number) => void;
}) {
  const query = useQuery({
    ...overdueQuery(tenant, userId, page),
    refetchOnMount: page !== 1,
    refetchInterval: page === 1 ? false : 120_000,
  });
  if (query.isPending) return <p role="status">청구 내역 확인 중…</p>;
  if (query.isError) return <div role="alert">
    이용료 내역을 확인하지 못했습니다.
    <Button loading={query.isFetching} onClick={() => page === 1 ? void query.refetch() : change(1)}>
      {page === 1 ? "다시 확인" : "첫 페이지로"}
    </Button>
  </div>;
  return <>
    <ul>{query.data.results.map((row, index) => (
      <li key={index}>
        <div><strong>{row.state === "FAILED" ? "결제 실패" : row.state === "REJECTED" ? "신고 반려" : "입금 미확인"}</strong>
          <b>{wonText(row.total_amount)}</b></div>
        <span>{dottedDateText(row.period_start)} ~ {dottedDateText(row.period_end)}</span>
        <span>납부 기한 {dottedDateText(row.due_date)} · {row.days_overdue}일 경과</span>
      </li>
    ))}</ul>
    {(page > 1 || query.data.next) && <div className={styles.pages}>
      <Button disabled={page < 2} onClick={() => change(page - 1)}>이전</Button>
      <span>{page}쪽</span>
      <Button disabled={!query.data.next} onClick={() => change(page + 1)}>다음</Button>
    </div>}
  </>;
}
