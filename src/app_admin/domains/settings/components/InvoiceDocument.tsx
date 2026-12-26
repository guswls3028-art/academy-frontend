import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import type { StatementInvoice } from "@/shared/api/contracts/billingStatement";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { dottedDateText, wonText } from "@/shared/utils/displayText";
import styles from "./BillingStatement.module.css";

const transactionLabels: Record<string, string> = {
  PENDING: "처리 중", PROCESSING: "처리 중", FAILED: "결제 실패", SUCCESS: "수납 완료",
  REFUNDED: "전액 환불", PARTIALLY_REFUNDED: "부분 환불",
};
const seoul = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function timestamp(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "기록 없음";
  return seoul.format(new Date(value));
}

export function InvoiceState({ row }: { row: StatementInvoice }) {
  if (row.refunded_amount || row.transactions.some(t => t.status.includes("REFUNDED"))) {
    const full = row.paid_amount > 0 && row.refunded_amount === row.paid_amount;
    return <Badge tone="neutral" size="md">{full ? "전액 환불" : row.refunded_amount ? "부분 환불" : "환불"}</Badge>;
  }
  if (row.status === "VOID") return <Badge tone="neutral" size="md">취소</Badge>;
  if (row.status === "PAID") return <Badge tone="success" size="md">납부 완료</Badge>;
  if (row.paid_amount || row.paid_at || row.notice_status === "CONFIRMED") {
    return <Badge tone="info" size="md">수납 기록 있음</Badge>;
  }
  if (row.transactions.some(t => t.status === "PROCESSING" || t.status === "PENDING")) {
    return <Badge tone="info" size="md">결제 처리 중</Badge>;
  }
  if (row.notice_status === "SUBMITTED") return <Badge tone="info" size="md">입금 확인 대기</Badge>;
  const issue = row.notice_status === "REJECTED" ? "신고 반려" : row.status === "FAILED" ? "결제 실패" : "";
  if (row.days_overdue > 0 || issue) return <Badge tone="danger" size="md">
    {issue || `기한 ${row.days_overdue}일 경과`}
  </Badge>;
  return <Badge tone="neutral" size="md">{row.status === "SCHEDULED" ? "청구 예정" : "납부 대기"}</Badge>;
}

function Sheet({ row }: { row: StatementInvoice }) {
  const method = row.billing_mode === "INVOICE_REQUEST" ? "계좌이체" : "자동 결제";
  return <article className={styles.sheet}>
    <header>
      <div><strong>{row.tenant_name}</strong><span>{row.invoice_number}</span></div>
      <InvoiceState row={row} />
    </header>
    <dl>
      <dt>청구 기간</dt><dd>{dottedDateText(row.period_start)} ~ {dottedDateText(row.period_end)}</dd>
      <dt>청구일</dt><dd>{timestamp(row.created_at)}</dd>
      <dt>납부 기한</dt><dd>{dottedDateText(row.due_date)}</dd>
      <dt>결제 방식</dt><dd>{method}</dd>
    </dl>
    <dl>
      <dt>공급가액</dt><dd>{wonText(row.supply_amount)}</dd>
      <dt>부가가치세</dt><dd>{wonText(row.tax_amount)}</dd>
      <dt className={styles.total}>청구액</dt><dd className={styles.total}>{wonText(row.total_amount)}</dd>
    </dl>
    {row.notice_status && <section>
      <h3>입금 신고</h3>
      <dl>
        <dt>확인 결과</dt><dd>{{ SUBMITTED: "입금 확인 대기", REJECTED: "신고 반려", CONFIRMED: "입금 확인" }[row.notice_status]}</dd>
        <dt>신고한 입금일시</dt><dd>{timestamp(row.deposited_at)}</dd>
        <dt>신고일시</dt><dd>{timestamp(row.submitted_at)}</dd>
        {row.reviewed_at && <><dt>검토일시</dt><dd>{timestamp(row.reviewed_at)}</dd></>}
      </dl>
    </section>}
    <section>
      <h3>수납 및 환불</h3>
      {row.paid_at && <p>납부 처리일시 {timestamp(row.paid_at)}</p>}
      {row.transactions.length === 0
        ? <p>연결된 결제 거래 기록이 없습니다.</p>
        : <>
          {row.transactions.map((tx, index) => <div className={styles.transaction} key={index}>
            <div><strong>{transactionLabels[tx.status] ?? "거래"}</strong> · {timestamp(tx.processed_at)}</div>
            <b>{wonText(tx.amount)}</b>
            {tx.refunded_amount > 0 && <>
              <div>환불 · {timestamp(tx.refunded_at)}</div><b>−{wonText(tx.refunded_amount)}</b>
            </>}
          </div>)}
          <dl>
            <dt>수납액 합계</dt><dd>{wonText(row.paid_amount)}</dd>
            <dt>환불액 합계</dt><dd>{wonText(row.refunded_amount)}</dd>
            <dt className={styles.total}>실수납액</dt><dd className={styles.total}>{wonText(row.paid_amount - row.refunded_amount)}</dd>
          </dl>
        </>}
    </section>
    <p>한국 시간 기준 · 학원플러스 이용료 조회용 명세입니다. 세금계산서와 현금영수증은 증빙 내역에서 확인하세요.</p>
  </article>;
}

export default function InvoiceDocument({ row, close }: { row: StatementInvoice; close: () => void }) {
  return <>
    <AdminModal open onClose={close} noMinimize trapFocus size="md">
      <ModalHeader title="청구·수납 명세서" />
      <ModalBody><Sheet row={row} /></ModalBody>
      <ModalFooter right={<>
        <Button onClick={close}>닫기</Button>
        <Button intent="primary" leftIcon={<Printer size={ICON.sm} aria-hidden />} onClick={() => window.print()}>
          인쇄 및 PDF 저장
        </Button>
      </>} />
    </AdminModal>
    {createPortal(<div className={styles.printSheet} aria-hidden>
      <h1>학원플러스 청구·수납 명세서</h1><Sheet row={row} />
    </div>, document.body)}
  </>;
}
