// PATH: src/app_student/domains/fees/pages/StudentFeesPage.tsx
// 학생 수납/결제 조회 페이지 — 조회 전용 (Phase 1)

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useProgram } from "@/shared/program";
import { isJeongseongwonLayoutPreview } from "@/shared/tenant/jeongseongwonLayoutPreview";
import studentApi from "@student/shared/api/student.api";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import EmptyState from "@student/layout/EmptyState";
import { formatKRW } from "@/shared/product/fees/feesFormat";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import styles from "./StudentFeesPage.module.css";

type InvoiceStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE" | "CANCELLED";

interface InvoiceItem {
  id: number;
  description: string;
  amount: number;
}

interface Invoice {
  id: number;
  invoice_number: string;
  billing_year: number;
  billing_month: number;
  total_amount: number;
  paid_amount: number;
  outstanding_amount: number;
  status: InvoiceStatus;
  status_display: string;
  due_date: string;
  paid_at: string | null;
  items?: InvoiceItem[];
}

interface Payment {
  id: number;
  invoice_number: string;
  amount: number;
  payment_method_display: string;
  receipt_note: string;
  paid_at: string;
}

export default function StudentFeesPage() {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selectedStudentId = getParentStudentId();
  const { program } = useProgram();
  const reviewPayments = isJeongseongwonLayoutPreview(window.location.hostname, program?.tenantCode);

  const { data: invoices, isLoading, isError, refetch } = useQuery({
    queryKey: studentQueryKeys.feesInvoices(selectedStudentId),
    queryFn: async () => {
      const res = await studentApi.get<Invoice[]>("/student/fees/invoices/");
      return res.data;
    },
    staleTime: 10_000,
  });

  const { data: detail, isLoading: detailLoading, isError: detailError, refetch: refetchDetail } = useQuery({
    queryKey: studentQueryKeys.feesInvoice(selectedStudentId, selectedId),
    queryFn: async () => {
      const res = await studentApi.get<Invoice>(`/student/fees/invoices/${selectedId}/`);
      return res.data;
    },
    enabled: selectedId != null,
    staleTime: 10_000,
  });

  const { data: payments, isLoading: paymentsLoading, isError: paymentsError, refetch: refetchPayments } = useQuery({
    queryKey: studentQueryKeys.feesPayments(selectedStudentId),
    queryFn: async () => {
      const res = await studentApi.get<Payment[]>("/student/fees/payments/");
      return res.data;
    },
    staleTime: 10_000,
  });

  // Current month invoice
  const now = new Date();
  const current = invoices?.find(
    (inv) => inv.billing_year === now.getFullYear() && inv.billing_month === now.getMonth() + 1,
  );

  if (isLoading) {
    return (
      <StudentPageShell title="수납/결제" description="청구서 및 납부 내역" descriptionMode="help">
        <div className={styles.loadingStack}>
          <div className={`stu-skel ${styles.loadingCard}`} />
          <div className={`stu-skel ${styles.loadingTitle}`} />
          <div className={`stu-skel ${styles.loadingRow}`} />
          <div className={`stu-skel ${styles.loadingRow}`} />
        </div>
      </StudentPageShell>
    );
  }

  if (isError) {
    return (
      <StudentPageShell title="수납/결제" description="청구서 및 납부 내역" descriptionMode="help">
        <EmptyState
          title="청구서를 불러오지 못했습니다"
          description="네트워크 연결을 확인하고 다시 시도해 주세요."
          onRetry={() => refetch()}
        />
      </StudentPageShell>
    );
  }

  return (
    <StudentPageShell title="수납/결제" description="청구서 및 납부 내역" descriptionMode="help">
      <div className={styles.pageStack}>
        {/* Current Month Card */}
        {current && (
          <div className={styles.currentCard}>
            <div className={styles.currentPeriod}>
              {current.billing_year}년 {current.billing_month}월
            </div>
            <div className={styles.currentMain}>
              <div>
                <div className={styles.currentTotal}>{formatKRW(current.total_amount)}</div>
                {current.outstanding_amount > 0 && (
                  <div className={styles.outstandingAmount}>
                    미납: {formatKRW(current.outstanding_amount)}
                  </div>
                )}
              </div>
              <StatusBadge status={current.status} label={current.status_display} />
            </div>
            <div className={styles.dueDate}>
              납부기한: {current.due_date}
            </div>
          </div>
        )}

        {/* Invoice List */}
        <section>
          <div className={styles.sectionTitle}>청구서 내역</div>
          {!invoices?.length ? (
            <EmptyState
              title="청구서가 없습니다"
              description="등록된 청구서가 없어요."
              compact
            />
          ) : (
            <div className={styles.listStack}>
              {invoices.map((inv) => (
                <div
                  key={inv.id}
                  className={`stu-panel ${styles.invoiceCard}`}
                  data-selected={selectedId === inv.id}
                >
                  <button
                    type="button"
                    className={styles.invoiceButton}
                    onClick={() => setSelectedId(selectedId === inv.id ? null : inv.id)}
                    aria-expanded={selectedId === inv.id}
                    aria-controls={`fee-invoice-detail-${inv.id}`}
                  >
                    <div className={styles.invoiceHeader}>
                      <span className={styles.invoicePeriod}>
                        {inv.billing_year}.{String(inv.billing_month).padStart(2, "0")}
                      </span>
                      <StatusBadge status={inv.status} label={inv.status_display} />
                    </div>
                    <div className={styles.invoiceTotal}>
                      {formatKRW(inv.total_amount)}
                    </div>
                  </button>

                  {/* Expanded detail */}
                  {selectedId === inv.id && (
                    <div id={`fee-invoice-detail-${inv.id}`} className={styles.invoiceDetail}>
                      {detailLoading ? (
                        <div role="status" className={styles.loadingMessage}>청구서 상세를 불러오는 중입니다</div>
                      ) : detailError ? (
                        <EmptyState
                          title="청구서 상세를 불러오지 못했습니다"
                          description="다시 시도하면 상세 내역을 확인할 수 있어요."
                          onRetry={() => refetchDetail()}
                          compact
                        />
                      ) : detail?.items?.map((item) => (
                        <div
                          key={item.id}
                          className={styles.invoiceItem}
                        >
                          <span className={styles.invoiceItemDesc}>{richHtmlToPlainText(item.description)}</span>
                          <span className={styles.invoiceItemAmount}>{formatKRW(item.amount)}</span>
                        </div>
                      ))}
                      {reviewPayments && detail?.id === inv.id && detail.outstanding_amount > 0 && (
                        <ReviewPayment
                          key={`${detail.id}-${detail.paid_amount}`}
                          invoice={detail}
                          refresh={() => Promise.all([refetch(), refetchDetail(), refetchPayments()])}
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Payment History */}
        <section>
          <div className={styles.sectionTitle}>납부 내역</div>
          {paymentsLoading ? (
            <div role="status" className={styles.loadingMessage}>납부 내역을 불러오는 중입니다</div>
          ) : paymentsError ? (
            <EmptyState
              title="납부 내역을 불러오지 못했습니다"
              description="네트워크 연결을 확인하고 다시 시도해 주세요."
              onRetry={() => refetchPayments()}
              compact
            />
          ) : !payments?.length ? (
            <EmptyState title="납부 내역이 없습니다" description="납부가 기록되면 여기에 표시돼요." compact />
          ) : (
            <div className={styles.listStack}>
              {payments.map((pay) => (
                <div
                  key={pay.id}
                  className={`stu-panel ${styles.paymentRow}`}
                >
                  <div>
                    <div className={styles.paymentAmount}>
                      {formatKRW(pay.amount)}
                    </div>
                    <div className={styles.paymentMeta}>
                      {reviewPayments && pay.receipt_note === "테스트 결제 · 실제 청구 없음" ? pay.receipt_note : pay.payment_method_display} · {new Date(pay.paid_at).toLocaleDateString("ko-KR")}
                    </div>
                  </div>
                  <span className={styles.paymentDone}>완료</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </StudentPageShell>
  );
}

function ReviewPayment({ invoice, refresh }: { invoice: Invoice; refresh: () => Promise<unknown> }) {
  const [attempt] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function pay() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await studentApi.post(`/student/fees/invoices/${invoice.id}/test-payment/`, {
        amount: invoice.outstanding_amount, expected_paid_amount: invoice.paid_amount, attempt,
      });
      await refresh();
    } catch {
      setError("결제 결과를 확인할 수 없습니다. 최신 내역을 확인한 뒤 다시 시도해 주세요.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.reviewPayment}>
      <p>연습용 결제입니다. 실제 금액은 청구되지 않습니다.</p>
      <button type="button" className="stu-btn stu-btn--primary" disabled={busy} onClick={pay}>
        {busy ? "처리 중…" : `${formatKRW(invoice.outstanding_amount)} 테스트 결제`}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function StatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={styles.statusBadge}
      data-status={normalizeStatus(status)}
    >
      {label}
    </span>
  );
}

function normalizeStatus(status: string) {
  if (status === "PENDING" || status === "PARTIAL" || status === "PAID" || status === "OVERDUE") {
    return status.toLowerCase();
  }
  return "cancelled";
}
