import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ReceiptText } from "lucide-react";
import { Link } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { paymentNoticeQuery, type PaymentNotice } from "@/shared/api/contracts/paymentNotices";
import { useProgram } from "@/shared/program";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { dottedDateText, wonText } from "@/shared/utils/displayText";
import styles from "./PaymentNotices.module.css";

const labels = {
  UNPAID: "입금 미확인",
  SUBMITTED: "입금 확인 대기",
  REJECTED: "신고 반려",
};

function NoticeState({ state }: { state: PaymentNotice["state"] }) {
  const tone = state === "SUBMITTED" ? "info" : state === "REJECTED" ? "danger" : "warning";
  return <Badge tone={tone} size="md" className={styles.state}>
    {labels[state]}
  </Badge>;
}

export default function PaymentNotices({ platform = false }: { platform?: boolean }) {
  const { user } = useAuth();
  const { program, tenantMismatch } = useProgram();
  if (!user || !program?.tenantCode || tenantMismatch) return null;
  if (platform ? !user.is_superuser : !["owner", "admin", "staff", "teacher"].includes(user.tenantRole ?? "")) {
    return null;
  }
  return <NoticePanel key={`${program.tenantCode}-${user.id}`} tenant={program.tenantCode}
    userId={user.id} owner={user.tenantRole === "owner"} platform={platform} />;
}

function NoticePanel({ platform, tenant, userId, owner }: {
  platform: boolean; tenant: string; userId: number; owner: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const detailsId = useId();
  const query = useQuery(paymentNoticeQuery(platform, tenant, userId, page));
  if (query.isPending) return <span role="status" className={styles.loading}>이용료 입금 내역 확인 중…</span>;
  if (query.isError) return (
    <div className={styles.error} role="alert">
      이용료 입금 내역을 불러오지 못했습니다.
      <Button size="sm" loading={query.isFetching}
        onClick={() => page > 1 ? setPage(1) : void query.refetch()}>
        {page > 1 ? "첫 페이지로" : "다시 조회"}
      </Button>
    </div>
  );
  const { count, results, next } = query.data;
  if (!count) return null;
  const first = results[0];

  return (
    <section className={styles.panel} aria-label="이용료 입금 내역">
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={detailsId}
        aria-label={open ? "이용료 입금 내역 접기" : "이용료 입금 내역 펼치기"}
        onClick={() => { setOpen(!open); setPage(1); }}>
        <span className={styles.title}>
          <ReceiptText size={ICON.md} aria-hidden />
          이용료 입금 내역 {count}건
        </span>
        {!open && <span className={styles.preview}>
          {platform && <strong>{first.tenant_name}</strong>}
          <span>{dottedDateText(first.period_start)} 시작</span>
          <b>{wonText(first.total_amount)}</b>
          <NoticeState state={first.state} />
        </span>}
        <span className={styles.action}>{open ? "접기" : "상세 보기"} <ChevronDown size={ICON.sm} aria-hidden /></span>
      </button>
      <div id={detailsId} hidden={!open}>
        {open && <div className={styles.details}>
          <div className={styles.guidance}>
            <p>{platform ? "구독 기간을 연장해도 입금 확인 전까지 내역이 남습니다."
              : <><strong>이미 이체했다면 다시 입금하지 마세요.</strong> 입금 신고는 원장 계정의 결제 설정에서 확인할 수 있습니다.</>}</p>
            {platform ? <Link to="/dev/billing">결제 관리</Link>
              : owner && <Link to="/workspace/settings/billing">결제 설정</Link>}
          </div>
          <ul aria-label="청구 기간별 내역">
            {results.map((row, index) => (
              <li key={index}>
                <div>
                  {platform && <strong>{row.tenant_name}</strong>}
                  <span>{dottedDateText(row.period_start)} ~ {dottedDateText(row.period_end)}</span>
                </div>
                <span>납부 기한 {dottedDateText(row.due_date)}</span>
                <b>{wonText(row.total_amount)}</b>
                <NoticeState state={row.state} />
              </li>
            ))}
          </ul>
          {(page > 1 || next) && <div className={styles.pages}>
            <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>이전</Button>
            <span aria-live="polite">{page}쪽</span>
            <Button size="sm" disabled={!next} onClick={() => setPage(page + 1)}>다음</Button>
          </div>}
        </div>}
      </div>
    </section>
  );
}
