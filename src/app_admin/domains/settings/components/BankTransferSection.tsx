import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { billingStatementRoot } from "@/shared/api/contracts/billingStatement";
import { paymentNoticeRoot } from "@/shared/api/contracts/paymentNotices";
import { Check, Clock3, Copy, Landmark, ReceiptText } from "lucide-react";
import {
  activateBankTransfer,
  fetchBankTransferSummary,
  saveBusinessProfile,
  submitBankTransferNotice,
  type BankTransferNotice,
  type BusinessProfile,
  type ReceiptKind,
} from "../api/billing.api";
import { useConfirm } from "@/shared/ui/confirm/useConfirm";
import { adminSettingsQueryKeys } from "../queryKeys";
import styles from "./BankTransferSection.module.css";

const EMPTY_PROFILE: Omit<BusinessProfile, "id"> = {
  business_name: "",
  representative_name: "",
  business_registration_number: "",
  address: "",
  business_type: "",
  business_item: "",
  tax_invoice_email: "",
  manager_name: "",
  manager_phone: "",
  manager_email: "",
};

function localDateTimeValue(date = new Date()): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function formatWon(value: number): string {
  return `${value.toLocaleString("ko-KR")}원`;
}

function errorMessage(error: unknown): string {
  const candidate = error as {
    response?: { data?: { detail?: string; [key: string]: unknown } };
  };
  if (error instanceof Error && !candidate.response && error.name === "Error") return error.message;
  const detail = candidate.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  const fieldError = candidate.response?.data
    ? Object.values(candidate.response.data).find(Array.isArray)
    : null;
  if (Array.isArray(fieldError) && typeof fieldError[0] === "string") {
    return fieldError[0];
  }
  return "요청 처리에 실패했습니다. 잠시 후 다시 시도하십시오.";
}

export default function BankTransferSection({ enrolled = false }: { enrolled?: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const profileHydrated = useRef(false);
  const rejectedNoticeHydrated = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [depositorName, setDepositorName] = useState("");
  const [depositedAt, setDepositedAt] = useState(localDateTimeValue);
  const [receiptKind, setReceiptKind] = useState<ReceiptKind>("BUSINESS_TAX");
  const [recipientId, setRecipientId] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  function chooseReceipt(kind: ReceiptKind) {
    setReceiptKind(kind);
    setRecipientId("");
    setRecipientName("");
    setRecipientEmail("");
  }
  const [profile, setProfile] =
    useState<Omit<BusinessProfile, "id">>(EMPTY_PROFILE);
  const [message, setMessage] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: adminSettingsQueryKeys.bankTransfer,
    queryFn: fetchBankTransferSummary,
    staleTime: 15_000,
    retry: 1,
  });

  useEffect(() => {
    if (!data?.business_profile || profileHydrated.current) return;
    profileHydrated.current = true;
    setProfile({
      business_name: data.business_profile.business_name,
      representative_name: data.business_profile.representative_name,
      business_registration_number:
        data.business_profile.business_registration_number,
      address: data.business_profile.address,
      business_type: data.business_profile.business_type,
      business_item: data.business_profile.business_item,
      tax_invoice_email: data.business_profile.tax_invoice_email,
      manager_name: data.business_profile.manager_name,
      manager_phone: data.business_profile.manager_phone,
      manager_email: data.business_profile.manager_email,
    });
  }, [data?.business_profile]);

  const payableInvoice = useMemo(
    () =>
      data?.invoices.find((invoice) =>
        ["PENDING", "OVERDUE"].includes(invoice.status),
      ),
    [data?.invoices],
  );
  const latestNoticeInvoice = useMemo(
    () => data?.invoices.find((invoice) => invoice.bank_transfer_notice),
    [data?.invoices],
  );
  const notice =
    data?.billing_mode === "INVOICE_REQUEST"
      ? payableInvoice
        ? payableInvoice.bank_transfer_notice
        : latestNoticeInvoice?.bank_transfer_notice
      : null;
  const guideStep =
    data?.billing_mode !== "INVOICE_REQUEST" ? 1 : notice ? 3 : 2;
  const guideComplete =
    notice?.status === "SUBMITTED" || notice?.status === "CONFIRMED";
  const guidePaused =
    data?.billing_mode === "INVOICE_REQUEST" && !payableInvoice && !notice;
  const canSubmit = Boolean(
    payableInvoice && (!notice || notice.status === "REJECTED"),
  );
  const canTransfer =
    data?.billing_mode === "INVOICE_REQUEST" &&
    Boolean(payableInvoice) &&
    !notice;

  useEffect(() => {
    if (
      notice?.status !== "REJECTED" ||
      rejectedNoticeHydrated.current === notice.id
    ) {
      return;
    }
    rejectedNoticeHydrated.current = notice.id;
    setDepositorName(notice.depositor_name);
    setDepositedAt(localDateTimeValue(new Date(notice.deposited_at)));
    chooseReceipt(notice.receipt_kind ?? (notice.tax_invoice_requested ? "BUSINESS_TAX" : "NONE"));
  }, [notice]);

  function refreshBilling() {
    void queryClient.invalidateQueries({ queryKey: billingStatementRoot });
    void queryClient.invalidateQueries({ queryKey: paymentNoticeRoot });
  }

  const activateMutation = useMutation({
    mutationFn: activateBankTransfer,
    onSuccess: (summary) => {
      queryClient.setQueryData(adminSettingsQueryKeys.bankTransfer, summary);
      refreshBilling();
      queryClient.invalidateQueries({
        queryKey: adminSettingsQueryKeys.subscriptionInfo,
      });
      setMessage({
        tone: "success",
        text: "청구서가 발행되었습니다. 이체 전 청구액을 확인하십시오.",
      });
    },
    onError: (error) => {
      setMessage({ tone: "error", text: errorMessage(error) });
    },
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!payableInvoice) throw new Error("입금할 청구서가 없습니다.");
      if (receiptKind === "BUSINESS_TAX") {
        await saveBusinessProfile(profile);
      }
      try {
        return await submitBankTransferNotice({
          invoice_id: payableInvoice.id,
          depositor_name: depositorName.trim(),
          deposited_at: new Date(depositedAt).toISOString(),
          tax_invoice_requested: receiptKind !== "NONE",
          ...((data?.popbill_enabled || receiptKind === "CASH" || receiptKind === "PERSONAL_TAX") && { receipt_kind: receiptKind }),
          ...((receiptKind === "PERSONAL_TAX" || receiptKind === "CASH") && { recipient_identifier: recipientId }),
          ...(receiptKind === "PERSONAL_TAX" && { recipient_name: recipientName, recipient_email: recipientEmail }),
        });
      } catch (error) {
        // Axios errors carry the original request body. Keep only the public validation message.
        throw new Error(errorMessage(error));
      }
    },
    onSuccess: async () => {
      chooseReceipt(receiptKind);
      refreshBilling();
      await queryClient.invalidateQueries({
        queryKey: adminSettingsQueryKeys.bankTransfer,
      });
      setMessage({
        tone: "success",
        text: "입금 확인 요청이 접수되었습니다.",
      });
    },
    onError: (error) => {
      setMessage({ tone: "error", text: errorMessage(error) });
    },
  });

  function updateProfile<K extends keyof typeof profile>(
    key: K,
    value: (typeof profile)[K],
  ) {
    setProfile((current) => ({ ...current, [key]: value }));
  }

  async function copyAccount() {
    if (!data?.bank_account.account_number) return;
    try {
      await navigator.clipboard.writeText(
        data.bank_account.account_number.replace(/-/g, ""),
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setMessage({
        tone: "error",
        text: "복사 실패. 계좌번호를 직접 선택하십시오.",
      });
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    submitMutation.mutate();
  }

  async function handleActivate() {
    const accepted = await confirm({
      title: "계좌이체로 변경",
      message:
        enrolled
          ? "카드 자동결제가 중단되고 이후 이용료는 계좌이체로 납부합니다. 변경하시겠습니까?"
          : "이용료 납부 방식을 계좌이체로 변경합니다. 자동 출금은 없습니다.",
      confirmText: "계좌이체로 변경",
      cancelText: "취소",
    });
    if (accepted) {
      setMessage(null);
      activateMutation.mutate();
    }
  }

  if (isLoading) {
    return (
      <div className={styles.loading} role="status" aria-live="polite">
        계좌이체 정보를 불러오는 중...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <section className={styles.section}>
        <h3>계좌이체 결제</h3>
        <div className={styles.errorBox} role="alert">
          <strong>계좌이체 정보를 불러오지 못했습니다.</strong>
          <span>잠시 후 다시 시도하십시오.</span>
          <button
            type="button"
            className={styles.retryButton}
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? "다시 불러오는 중..." : "다시 불러오기"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.section} aria-labelledby="bank-transfer-title">
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>BANK TRANSFER</span>
          <h3 id="bank-transfer-title">계좌이체로 이용료 납부</h3>
          {payableInvoice && data.billing_mode === "INVOICE_REQUEST" && data.bank_account.enabled ? (
            <p>
              <strong>{notice?.status === "SUBMITTED" ? "신고 접수" : "신고 대상"} {payableInvoice.invoice_number} · {formatWon(payableInvoice.total_amount)}</strong><br />
              {notice?.status === "SUBMITTED"
                ? "입금 확인 중입니다. 확인 전까지 추가 이체를 보류하십시오."
                : notice?.status === "REJECTED"
                  ? "재이체 없이 반려 사유와 입금 정보를 확인하십시오."
                  : "청구일 순으로 신고합니다. 입금 완료 건은 추가 이체가 필요 없습니다."}
            </p>
          ) : <p>이체 전 청구서와 신고 상태를 확인하십시오.</p>}
        </div>
        <span className={styles.secureBadge}>
          <Landmark size={15} aria-hidden />
          운영 계좌
        </span>
      </header>

      {!data.bank_account.enabled ? (
        <div className={styles.unavailable}>
          운영 계좌 준비 중입니다. 현재 이체는 불가합니다.
        </div>
      ) : (
        <>
          <ol className={styles.paymentGuide} aria-label="계좌이체 납부 순서">
            {[
              ["계좌이체 선택", "납부 대상 청구서 확인"],
              ["이용료 이체", "지정 계좌로 청구액 이체"],
              ["입금 신고", "입금자명 및 이체 시각 제출"],
            ].map(([title, description], index) => {
              const step = index + 1;
              const state = guideComplete
                ? "done"
                : guidePaused
                  ? step === 1
                    ? "done"
                    : "upcoming"
                : step < guideStep
                  ? "done"
                  : step === guideStep
                    ? "current"
                    : "upcoming";
              return (
                <li key={title} data-state={state}>
                  <span className={styles.guideNumber}>
                    {state === "done" ? <Check size={14} aria-hidden /> : step}
                  </span>
                  <div>
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </div>
                </li>
              );
            })}
          </ol>

          {data.billing_mode !== "INVOICE_REQUEST" && (
            <div className={styles.activation}>
              <div>
                <strong>계좌이체 납부 신청</strong>
                <p>
                  신청 후 청구액이 표시됩니다. 자동 출금은 없습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={handleActivate}
                disabled={activateMutation.isPending}
              >
                {activateMutation.isPending
                  ? "청구서 준비 중..."
                  : "계좌이체 선택하기"}
              </button>
            </div>
          )}

          {payableInvoice && data.billing_mode === "INVOICE_REQUEST" && (
            <div className={styles.invoiceBand}>
              <div>
                <span>납부 대상 금액</span>
                <strong>{formatWon(payableInvoice.total_amount)}</strong>
                <small>
                  공급가 {formatWon(payableInvoice.supply_amount)} · 부가세{" "}
                  {formatWon(payableInvoice.tax_amount)}
                </small>
              </div>
              <dl>
                <div>
                  <dt>청구 기간</dt>
                  <dd>
                    {payableInvoice.period_start} ~ {payableInvoice.period_end}
                  </dd>
                </div>
                <div>
                  <dt>청구번호</dt>
                  <dd>{payableInvoice.invoice_number}</dd>
                </div>
                <div>
                  <dt>납부 기한</dt>
                  <dd>{payableInvoice.due_date}</dd>
                </div>
              </dl>
            </div>
          )}

          {canTransfer && (
            <div className={styles.accountSlip}>
              <div className={styles.accountBank}>
                <span>입금 은행</span>
                <strong>{data.bank_account.bank_name}</strong>
              </div>
              <div className={styles.accountNumber}>
                <span>계좌번호</span>
                <strong>{data.bank_account.account_number}</strong>
              </div>
              <div className={styles.accountHolder}>
                <span>예금주</span>
                <strong>{data.bank_account.account_holder}</strong>
              </div>
              <button
                type="button"
                className={styles.copyButton}
                onClick={copyAccount}
                aria-label={
                  copied
                    ? "계좌번호가 복사되었습니다"
                    : "계좌번호 복사"
                }
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
                <span aria-live="polite">
                  {copied ? "복사됨" : "번호 복사"}
                </span>
              </button>
            </div>
          )}

          {!payableInvoice && data.billing_mode === "INVOICE_REQUEST" && (
            <div className={styles.unavailable}>
              납부 대상이 없습니다. 다음 청구서 발행 후 이체하십시오.
            </div>
          )}

          {notice && (
            <NoticeStatus
              status={notice.status}
              taxRequested={notice.tax_invoice_requested}
              taxStatus={notice.tax_invoice_status}
              notice={notice}
              rejectionReason={notice.rejection_reason}
            />
          )}

          {canSubmit && payableInvoice && (
            <form
              className={styles.form}
              onSubmit={handleSubmit}
              aria-busy={submitMutation.isPending}
            >
              <div className={styles.formHeading}>
                <div className={styles.stepNumber}>3</div>
                <div>
                  <h4>입금 정보 제출</h4>
                  <p>
                    은행 이체 내역과 동일하게 입력하십시오.
                  </p>
                </div>
              </div>

              <div className={styles.transferReminder}>
                {notice?.status === "REJECTED" ? (
                  <>
                    <strong>재이체 없이 입금 정보만 수정하십시오.</strong>
                    <span>
                      반려 사유에 따라 입금 정보를 정정하십시오. 미송금 시 운영팀 확인이 필요합니다.
                    </span>
                  </>
                ) : (
                  <>
                    <strong>
                      신고 대상 금액 {formatWon(payableInvoice.total_amount)}
                    </strong>
                    <span>
                      이체 완료 후 신고하십시오. 금액 불일치 시 운영팀 확인이 필요합니다.
                    </span>
                  </>
                )}
              </div>

              <div className={styles.fieldGrid}>
                <label>
                  <span>입금자명 (통장 표시 이름)</span>
                  <input
                    value={depositorName}
                    onChange={(event) => setDepositorName(event.target.value)}
                    maxLength={100}
                    required
                    autoComplete="name"
                    placeholder="예: 홍길동 또는 OO학원"
                  />
                  <small className={styles.fieldHint}>
                    출금 내역에 표시된 입금자명
                  </small>
                </label>
                <label>
                  <span>이체 시각</span>
                  <input
                    type="datetime-local"
                    value={depositedAt}
                    onChange={(event) => setDepositedAt(event.target.value)}
                    max={localDateTimeValue()}
                    required
                  />
                  <small className={styles.fieldHint}>
                    은행 이체 완료 시각 기준
                  </small>
                </label>
              </div>

              {data.popbill_enabled ? (
                <div className={styles.fieldGrid}>
                  <label>
                    <span>구독료 결제 증빙</span>
                    <select disabled={submitMutation.isPending} value={receiptKind} onChange={(event) => chooseReceipt(event.target.value as ReceiptKind)}>
                      <option value="BUSINESS_TAX">사업자용 전자세금계산서</option>
                      <option value="CASH">개인 소득공제용 현금영수증</option>
                      <option value="PERSONAL_TAX">개인 명의 전자세금계산서</option>
                      <option value="NONE">신청하지 않음</option>
                    </select>
                  </label>
                  {(receiptKind === "CASH" || receiptKind === "PERSONAL_TAX") && (
                    <label>
                      <span>{receiptKind === "CASH" ? "현금영수증용 휴대전화번호" : "세금계산서용 주민등록번호"}</span>
                      <input type={receiptKind === "CASH" ? "tel" : "password"} inputMode="numeric"
                        autoComplete="off" required maxLength={14} value={recipientId}
                        onChange={(event) => setRecipientId(event.target.value)}
                        pattern={receiptKind === "CASH" ? "01[016789]-?[0-9]{3,4}-?[0-9]{4}" : "[0-9]{6}-?[1-8][0-9]{6}"} />
                      <small className={styles.fieldHint}>입금 확인 후 팝빌로 발급합니다. 개인 발급번호는 발급 확인 후 삭제합니다.</small>
                    </label>
                  )}
                  {receiptKind === "PERSONAL_TAX" && (
                    <>
                      <label><span>수신자 성명</span><input required maxLength={100} value={recipientName} onChange={(event) => setRecipientName(event.target.value)} /></label>
                      <label><span>수신 이메일</span><input required type="email" value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} /></label>
                    </>
                  )}
                </div>
              ) : (
              <label className={styles.taxToggle}>
                <input
                  type="checkbox"
                  checked={receiptKind === "BUSINESS_TAX"}
                  onChange={(event) =>
                    chooseReceipt(event.target.checked ? "BUSINESS_TAX" : "NONE")
                  }
                />
                <span>
                  <ReceiptText size={18} aria-hidden />
                  <strong>전자세금계산서 신청</strong>
                  <small>
                    입금 확인 후 발행합니다. 미신청 시 선택을 해제하십시오.
                  </small>
                </span>
              </label>

              )}

              {receiptKind === "BUSINESS_TAX" && (
                <div className={styles.businessPanel}>
                  <div className={styles.formHeading}>
                    <div className={styles.formIcon}>
                      <ReceiptText size={15} aria-hidden />
                    </div>
                    <div>
                      <h4>세금계산서 발급 정보</h4>
                      <p>
                        필수 항목은 사업자등록증과 동일하게 입력하십시오.
                      </p>
                    </div>
                  </div>
                  <div className={styles.fieldGrid}>
                    <label>
                      <span>상호</span>
                      <input
                        value={profile.business_name}
                        onChange={(event) =>
                          updateProfile("business_name", event.target.value)
                        }
                        required
                        autoComplete="organization"
                        placeholder="사업자등록증의 상호"
                      />
                    </label>
                    <label>
                      <span>대표자명</span>
                      <input
                        value={profile.representative_name}
                        onChange={(event) =>
                          updateProfile(
                            "representative_name",
                            event.target.value,
                          )
                        }
                        required
                        autoComplete="name"
                        placeholder="사업자등록증의 대표자명"
                      />
                    </label>
                    <label>
                      <span>사업자등록번호</span>
                      <input
                        inputMode="numeric"
                        value={profile.business_registration_number}
                        onChange={(event) =>
                          updateProfile(
                            "business_registration_number",
                            event.target.value,
                          )
                        }
                        placeholder="000-00-00000"
                        required
                      />
                    </label>
                    <label>
                      <span>수신 이메일</span>
                      <input
                        type="email"
                        value={profile.tax_invoice_email}
                        onChange={(event) =>
                          updateProfile(
                            "tax_invoice_email",
                            event.target.value,
                          )
                        }
                        required
                        autoComplete="email"
                        placeholder="세금계산서를 받을 이메일"
                      />
                    </label>
                    <label className={styles.wideField}>
                      <span>사업장 주소 (선택)</span>
                      <input
                        value={profile.address}
                        onChange={(event) =>
                          updateProfile("address", event.target.value)
                        }
                        autoComplete="street-address"
                        placeholder="사업자등록증의 사업장 주소"
                      />
                    </label>
                    <label>
                      <span>업태 (선택)</span>
                      <input
                        value={profile.business_type}
                        onChange={(event) =>
                          updateProfile("business_type", event.target.value)
                        }
                      />
                    </label>
                    <label>
                      <span>종목 (선택)</span>
                      <input
                        value={profile.business_item}
                        onChange={(event) =>
                          updateProfile("business_item", event.target.value)
                        }
                      />
                    </label>
                    <label>
                      <span>담당자명 (선택)</span>
                      <input
                        value={profile.manager_name}
                        onChange={(event) =>
                          updateProfile("manager_name", event.target.value)
                        }
                      />
                    </label>
                    <label>
                      <span>담당자 연락처 (선택)</span>
                      <input
                        value={profile.manager_phone}
                        onChange={(event) =>
                          updateProfile("manager_phone", event.target.value)
                        }
                        autoComplete="tel"
                      />
                    </label>
                    <label>
                      <span>담당자 이메일 (선택)</span>
                      <input
                        type="email"
                        value={profile.manager_email}
                        onChange={(event) =>
                          updateProfile("manager_email", event.target.value)
                        }
                        autoComplete="email"
                      />
                    </label>
                  </div>
                </div>
              )}

              <button
                type="submit"
                className={styles.submitButton}
                disabled={submitMutation.isPending}
              >
                {submitMutation.isPending
                  ? "입금 확인 요청 중..."
                  : "입금 확인 요청하기"}
              </button>
              <p className={styles.submitHelp}>
                입금 확인 후 수납 및 증빙 발급 상태가 갱신됩니다.
              </p>
            </form>
          )}
        </>
      )}

      {data?.invoices.some((invoice) => invoice.bank_transfer_notice?.tax_invoice_requested) && (
        <details className={styles.businessPanel}>
          <summary>지난 구독료 증빙 조회</summary>
          <ul>
            {data.invoices.map((invoice) => {
              const item = invoice.bank_transfer_notice;
              if (!item?.tax_invoice_requested) return null;
              const kind = item.receipt_kind === "CASH" ? "현금영수증" : "전자세금계산서";
              const status = item.status === "REJECTED" ? "입금 신고 반려"
                : item.tax_invoice_status === "ISSUED" ? `발급 완료 · ${item.tax_invoice_issue_number}`
                : item.tax_invoice_status === "FAILED" ? "발급 확인 중" : "발급 대기";
              return <li key={invoice.id}>{invoice.period_start} · {kind} · {status}</li>;
            })}
          </ul>
        </details>
      )}

      {message && (
        <p
          className={styles.feedback}
          data-tone={message.tone}
          role={message.tone === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {message.text}
        </p>
      )}
    </section>
  );
}

function NoticeStatus({
  status,
  taxRequested,
  taxStatus,
  notice,
  rejectionReason,
}: {
  status: "SUBMITTED" | "CONFIRMED" | "REJECTED";
  taxRequested: boolean;
  notice: BankTransferNotice;
  taxStatus: BankTransferNotice["tax_invoice_status"];
  rejectionReason: string;
}) {
  const isRejected = status === "REJECTED";
  const isConfirmed = status === "CONFIRMED";
  const taxIssued = taxStatus === "ISSUED";
  const taxFailed = taxStatus === "FAILED";
  const label = notice.receipt_kind === "CASH" ? "현금영수증" : "전자세금계산서";
  return (
    <div
      className={styles.statusPanel}
      data-status={status.toLowerCase()}
      role="status"
      aria-live="polite"
    >
      <div className={styles.statusIcon}>
        {isRejected ? (
          "!"
        ) : isConfirmed ? (
          <Check size={20} />
        ) : (
          <Clock3 size={20} />
        )}
      </div>
      <div>
        <strong>
          {isRejected
            ? "입금 신고 반려"
            : isConfirmed
              ? "입금이 확인되었습니다"
              : "입금 확인 요청이 접수되었습니다"}
        </strong>
        <p>
          {isRejected
            ? `${rejectionReason || "입금 내역이 확인되지 않습니다."} 입금자명과 이체 시각을 확인하십시오.`
            : isConfirmed
              ? taxRequested
                ? taxIssued
                  ? `${label} 발급 완료 · 승인번호 ${notice.tax_invoice_issue_number}`
                  : taxFailed
                    ? `${label} 발급 결과 재확인 중`
                    : `${label} 발급 대기`
                : "수납 완료"
              : "입금 내역 확인 중입니다."}
        </p>
      </div>
    </div>
  );
}
