// PATH: src/app_student/domains/fees/pages/StudentFeesPage.tsx
// 학생 본인과 보호자가 선택한 자녀의 월 청구서 및 교재 안내

import { useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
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
  is_textbook?: boolean;
  textbook_note?: string | null;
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
  payments?: Payment[];
  has_textbooks?: boolean;
  active_reminder_at?: string | null;
  created_at?: string;
  deposit_account?: { bank: string; holder: string; number: string } | null;
}

interface Payment {
  id: number;
  invoice_number: string;
  amount: number;
  payment_method_display: string;
  public_receipt?: string | null;
  paid_at: string;
}

export default function StudentFeesPage() {
  const selectedStudentId = getParentStudentId();
  return <FamilyFees key={selectedStudentId ?? "self"} selectedStudentId={selectedStudentId} />;
}

function FamilyFees({ selectedStudentId }: { selectedStudentId: number | null }) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const bookId = params.get("textbooks");
  const showBooks = (id: number) => setParams({ textbooks: String(id) });

  const { data: invoices, isLoading, isError, refetch } = useQuery({
    queryKey: studentQueryKeys.feesInvoices(selectedStudentId),
    queryFn: async ({ signal }) => {
      if (selectedStudentId !== getParentStudentId()) throw new Error("선택한 자녀가 변경되었습니다.");
      const res = await studentApi.get<Invoice[]>("/student/fees/invoices/", { signal });
      return res.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const selectedId = bookId !== null
    ? invoices?.find((row) => row.has_textbooks && String(row.id) === bookId)?.id ?? null
    : expanded;

  const { data: detail, isLoading: detailLoading, isError: detailError, refetch: refetchDetail } = useQuery({
    queryKey: studentQueryKeys.feesInvoice(selectedStudentId, selectedId),
    queryFn: async ({ signal }) => {
      if (selectedStudentId !== getParentStudentId()) throw new Error("선택한 자녀가 변경되었습니다.");
      const res = await studentApi.get<Invoice>(`/student/fees/invoices/${selectedId}/`, { signal });
      return res.data;
    },
    enabled: selectedId != null && !isError,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const { data: payments, isLoading: paymentsLoading, isError: paymentsError, refetch: refetchPayments } = useQuery({
    queryKey: studentQueryKeys.feesPayments(selectedStudentId),
    queryFn: async ({ signal }) => {
      if (selectedStudentId !== getParentStudentId()) throw new Error("선택한 자녀가 변경되었습니다.");
      const res = await studentApi.get<Payment[]>("/student/fees/payments/", { signal });
      return res.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  // A reissued older billing month may be the newest document.
  const current = invoices?.reduce<Invoice | undefined>((latest, row) => {
    if (!latest) return row;
    const difference = Date.parse(row.created_at ?? "") - Date.parse(latest.created_at ?? "");
    return (difference || row.id - latest.id) > 0 ? row : latest;
  }, undefined);

  const refresh = async () => {
    const [updated, list] = await Promise.all([refetchDetail(), refetch(), refetchPayments()]);
    const confirmed = list.data?.find((row) => row.id === selectedId);
    return updated.isSuccess && list.isSuccess && confirmed && updated.data?.id === selectedId
      && updated.data.outstanding_amount === confirmed.outstanding_amount ? updated.data : undefined;
  };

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

  if (bookId !== null) {
    return (
      <StudentPageShell title="교재비 안내" description="청구서에 포함된 교재와 납부 내역" descriptionMode="help">
        <div className={styles.pageStack}>
          <button type="button" className={styles.action} onClick={() => setParams({}, { replace: true })}>청구서 목록으로</button>
          {!selectedId ? (
            <EmptyState title="현재 확인할 교재 안내가 없습니다" description="선택한 자녀와 청구 내역을 확인해 주세요." onRetry={() => refetch()} />
          ) : detailLoading ? (
            <div role="status">교재 안내를 불러오는 중입니다.</div>
          ) : detailError || !detail || detail.id !== selectedId ? (
            <EmptyState title="교재 안내를 불러오지 못했습니다" onRetry={refresh} />
          ) : (
            <InvoiceGuide key={detail.id} invoice={detail} refresh={refresh} booksOnly />
          )}
        </div>
      </StudentPageShell>
    );
  }

  return (
    <StudentPageShell title="수납/결제" description="청구서 및 납부 내역" descriptionMode="help">
      <div className={styles.pageStack}>
        {invoices?.filter((row) => row.active_reminder_at).map((row) => (
          <div key={row.id} className={styles.reminder}>
            <strong>{row.billing_year}년 {row.billing_month}월 미납 확인 요청</strong>
            <div>{new Date(row.active_reminder_at!).toLocaleDateString("ko-KR")} · 전체 미납액 {formatKRW(row.outstanding_amount)}</div>
            <a href={`#fee-invoice-${row.id}`} onClick={() => setExpanded(row.id)}>청구서 확인</a>
          </div>
        ))}
        {current && (
          <div className={styles.currentCard}>
            <div className={styles.currentPeriod}>
              최신 청구서 · {current.billing_year}년 {current.billing_month}월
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
              납부기한 {current.due_date}
            </div>
            {current.has_textbooks && (
              <button type="button" className={styles.action} onClick={() => showBooks(current.id)}>최신 청구서 교재비 안내</button>
            )}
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
                  id={`fee-invoice-${inv.id}`}
                  className={`stu-panel ${styles.invoiceCard}`}
                  data-selected={selectedId === inv.id}
                >
                  <button
                    type="button"
                    className={styles.invoiceButton}
                    onClick={() => setExpanded(selectedId === inv.id ? null : inv.id)}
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

                  {inv.has_textbooks && (
                    <button type="button" className={styles.action} onClick={() => showBooks(inv.id)}>교재비 안내</button>
                  )}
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
                      ) : detail && detail.id === inv.id ? (
                        <InvoiceGuide key={inv.id} invoice={detail} refresh={refresh} />
                      ) : null}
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
                      {pay.payment_method_display} · {new Date(pay.paid_at).toLocaleDateString("ko-KR")}
                    </div>
                    <div className={styles.paymentMeta}>{pay.invoice_number}</div>
                    {pay.public_receipt && <div className={styles.paymentMeta}>증빙 번호 {pay.public_receipt}</div>}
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

type GuideProps = {
  invoice: Invoice;
  refresh: () => Promise<Invoice | undefined>;
  booksOnly?: boolean;
};

function InvoiceGuide({ invoice, refresh, booksOnly }: GuideProps) {
  const [feedback, setFeedback] = useState("");
  const [checking, setChecking] = useState(false);
  const parentSelection = getParentStudentId();
  const books = (invoice.items ?? []).filter((item) => item.is_textbook);
  const mixed = books.length < (invoice.items?.length ?? 0);
  const account = invoice.deposit_account;

  const verify = async (field?: "number" | "balance") => {
    if (checking) return;
    setChecking(true);
    setFeedback("");
    try {
      const latest = await refresh();
      if (parentSelection !== getParentStudentId()) return;
      if (!latest) {
        setFeedback("현재 잔액을 확인하지 못했어요. 새로고침 후 다시 시도해 주세요.");
        return;
      }
      if (!field) {
        setFeedback("최신 내역을 확인했어요.");
        return;
      }
      if (!latest.outstanding_amount || latest.outstanding_amount !== invoice.outstanding_amount
        || latest.deposit_account?.number !== account?.number || latest.deposit_account?.bank !== account?.bank
        || latest.deposit_account?.holder !== account?.holder) {
        setFeedback("납부 내역이나 계좌가 바뀌어 복사하지 않았어요. 최신 정보를 확인해 주세요.");
        return;
      }
      const value = field === "balance" ? String(latest.outstanding_amount) : latest.deposit_account?.number;
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        setFeedback(field === "balance" ? "전체 미납액을 숫자로 복사했어요." : "계좌번호를 복사했어요.");
      } catch {
        setFeedback("복사가 허용되지 않았어요. 화면에 표시된 값을 길게 누르거나 선택해 복사해 주세요.");
      }
    } finally {
      setChecking(false);
    }
  };

  if (booksOnly && !books.length) return <EmptyState title="현재 확인할 교재 안내가 없습니다" compact />;
  return (
    <section className={styles.guide}>
      <div className={styles.invoiceHeader}>
        <strong>{invoice.billing_year}년 {invoice.billing_month}월 · {invoice.invoice_number}</strong>
        <StatusBadge label={invoice.status_display} status={invoice.status} />
      </div>
      {booksOnly && mixed && (
        <p className={styles.explain}>수강료 등 다른 항목이 포함된 청구서예요. 교재별로 납부액을 나누지 않으므로 아래 미납액은 청구서 전체 기준이에요.</p>
      )}
      {(booksOnly ? books : invoice.items)?.map((item) => (
        <div key={item.id}>
          <div className={styles.invoiceItem}>
            <span className={styles.invoiceItemDesc}>{richHtmlToPlainText(item.description)}</span>
            <span className={styles.invoiceItemAmount}>{formatKRW(item.amount)}</span>
          </div>
          {item.is_textbook && item.textbook_note && <p className={styles.explain}>{item.textbook_note}</p>}
        </div>
      ))}
      {booksOnly && (
        <div className={styles.invoiceItem}>
          <strong>교재 항목 합계</strong>
          <strong>{formatKRW(books.reduce((sum, item) => sum + item.amount, 0))}</strong>
        </div>
      )}
      <div className={styles.balance}>
        <div>청구서 전체 {formatKRW(invoice.total_amount)} · 납부 {formatKRW(invoice.paid_amount)}</div>
        <strong>전체 미납액 {formatKRW(invoice.outstanding_amount)}</strong>
        <div>납부기한 {invoice.due_date}</div>
        {invoice.outstanding_amount > 0 && (
          <div>
            {account && <div className={styles.account}>
              <strong>{account.bank} {account.number}</strong>
              <span>예금주 {account.holder}</span>
              <button type="button" disabled={checking} className={styles.action} onClick={() => verify("number")}>계좌번호 복사</button>
            </div>}
            <button type="button" disabled={checking} className={styles.action} onClick={() => verify("balance")}>전체 미납액 복사</button>
          </div>
        )}
      </div>
      {invoice.payments?.map((payment) => (
        <div key={payment.id} className={styles.paymentMeta}>
          {new Date(payment.paid_at).toLocaleDateString("ko-KR")} · {payment.payment_method_display} · {formatKRW(payment.amount)} 납부
          {payment.public_receipt && <div>증빙 번호 {payment.public_receipt}</div>}
        </div>
      ))}
      <button className={styles.action} type="button" disabled={checking} onClick={() => verify()}>
        {checking ? "확인하는 중…" : "최신 내역 확인"}
      </button>
      {feedback && <div role="status" className={styles.explain}>{feedback}</div>}
    </section>
  );
}
