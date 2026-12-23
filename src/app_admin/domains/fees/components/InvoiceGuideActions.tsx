import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import { Button } from "@/shared/ui/ds";
import AdminModal from "@/shared/ui/modal/AdminModal";
import { ModalHeader, ModalBody, ModalFooter } from "@/shared/ui/modal";
import { MODAL_WIDTH } from "@/shared/ui/modal/constants";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import { formatKRW } from "@/shared/product/fees/feesFormat";
import {
  fetchAccount, registerReminders, updateAccount, updateGuide,
  type DepositAccount, type ManagedInvoice, type ReminderBatch,
} from "../api/invoiceGuides.api";
import styles from "./InvoiceGuideActions.module.css";

function DepositSettings({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState<DepositAccount>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    void fetchAccount().then(
      (data) => { if (current) setDraft(data); },
      () => { if (current) setError("현재 설정을 불러오지 못했습니다."); },
    );
    return () => { current = false; };
  }, [retry]);

  const save = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await updateAccount(draft);
      feedback.success(saved.number ? "미납 청구서에 입금 계좌를 공개했습니다." : "입금 계좌 공개를 해제했습니다.");
      onClose();
    } catch (e) {
      setError(extractApiError(e, "계좌를 저장하지 못했습니다. 입력값을 확인하고 다시 시도해 주세요."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <AdminModal open onClose={() => { if (!saving) onClose(); }} type="action" width={MODAL_WIDTH.md}>
      <ModalHeader title="입금 계좌" description="이 학원의 모든 미납 청구서에 표시합니다." type="action" />
      <ModalBody>
        <div className={`modal-scroll-body ${styles.stack}`}>
          {!draft && !error && <div role="status">계좌 설정을 불러오고 있습니다.</div>}
          {draft && <>
            {([
              ["bank", "은행명", 30], ["number", "계좌번호", 35], ["holder", "예금주", 60],
            ] as const).map(([field, label, max]) => (
              <label className={styles.field} key={field}>
                {label}
                <input className="ds-input" disabled={saving} value={draft[field]} maxLength={max}
                  placeholder={field === "number" ? "숫자 6~25자리, 붙임표 사용 가능" : label}
                  onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />
              </label>
            ))}
            <p className={styles.hint}>저장하면 학생과 선택한 자녀의 보호자가 확인할 수 있습니다. 계좌를 직접 확인해 주세요. 실제 송금이나 입금 확인은 자동으로 처리되지 않습니다.</p>
            <Button size="sm" intent="ghost" disabled={saving} onClick={() => {
              setDraft({ ...draft, bank: "", holder: "", number: "" });
            }}>공개 해제하려면 비우고 저장</Button>
          </>}
          {error && <div role="alert" className={styles.error}>{error}
            <Button intent="secondary" size="sm" onClick={() => {
              setDraft(undefined); setError(""); setRetry((n) => n + 1);
            }}>저장된 설정 다시 불러오기</Button>
          </div>}
        </div>
      </ModalBody>
      <ModalFooter right={<>
        <Button intent="secondary" disabled={saving} onClick={onClose}>취소</Button>
        <Button intent="primary" disabled={!draft || saving} onClick={save}>
          {saving ? "저장 중…" : "계좌 설정 저장"}
        </Button>
      </>} />
    </AdminModal>
  );
}

type ActionsProps = {
  invoices: ManagedInvoice[];
  onRefresh: () => Promise<unknown>;
};

function ReminderPicker({ invoices, onRefresh, onClose }: ActionsProps & { onClose: () => void }) {
  // Selection stays tied to the reviewed balances, including after a background refresh.
  const [candidates] = useState(() => invoices.filter((row) => row.can_remind && row.version));
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [batch, setBatch] = useState<ReminderBatch>();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState("");
  const [stale, setStale] = useState(false);
  const chosen = candidates.filter((row) => selected.has(row.id));
  const send = async () => {
    if (!chosen.length || sending || stale || chosen.length > 500) return;
    const request = batch ?? {
      request_id: createRandomUuid(),
      items: chosen.map(({ id, version }) => ({ id, expected_version: version! })),
    };
    setBatch(request);
    setSending(true);
    setFailed("");
    try {
      const result = await registerReminders(request);
      feedback.success(`${result.count}건의 앱 내 안내를 ${result.replayed ? "이미 등록했습니다." : "등록했습니다."}`);
      onClose();
      void onRefresh();
    } catch (e) {
      const changed = isAxiosError(e) && [404, 409].includes(e.response?.status ?? 0);
      setStale(changed);
      setFailed(changed
        ? "청구 내역이 변경되어 안내를 등록하지 않았습니다. 목록을 갱신하고 다시 선택해 주세요."
        : extractApiError(e, "등록 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요."));
    } finally {
      setSending(false);
    }
  };
  return (
    <AdminModal open onClose={() => { if (!sending) onClose(); }} type="action" width={MODAL_WIDTH.wide}>
      <ModalHeader title="미납 재안내" description="현재 목록의 미납 청구서 중 안내할 대상을 선택하세요." type="action" />
      <ModalBody>
        <div className={`modal-scroll-body ${styles.stack}`}>
          <p className={styles.hint}>학생과 보호자가 앱의 수납/결제에서 확인합니다. 외부 메시지는 발송되지 않습니다. 금액은 교재비를 포함한 청구서 전체 미납액입니다.</p>
          {!candidates.length ? <p>현재 조건에 해당하는 미납 청구서가 없습니다.</p> : <>
            <div className={styles.line}>
              {candidates.length <= 500 && <label>
                <input type="checkbox" checked={chosen.length === candidates.length} disabled={Boolean(batch)}
                  onChange={(e) => setSelected(new Set(e.target.checked ? candidates.map((row) => row.id) : []))} />
                미납 전체 선택
              </label>}
              <strong aria-live="polite">{chosen.length}건 선택 · {formatKRW(chosen.reduce((sum, row) => sum + row.outstanding_amount, 0))}</strong>
            </div>
            {candidates.length > 500 && <p>한 번에 500건까지 선택하거나 강의·학생으로 목록을 좁혀 주세요.</p>}
            <div className={styles.choices}>
              {candidates.map((row) => (
                <label key={row.id} className={styles.choice}>
                  <input type="checkbox" checked={selected.has(row.id)} disabled={Boolean(batch)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(row.id);
                      else next.delete(row.id);
                      setSelected(next);
                    }} />
                  <span>{row.student_name}<small>{row.invoice_number}{row.has_textbooks ? " · 교재 포함" : ""}</small></span>
                  <span>{formatKRW(row.outstanding_amount)}<small>안내 {row.reminder_count ?? 0}회</small></span>
                </label>
              ))}
            </div>
          </>}
          {failed && <p role="alert" className={styles.error}>{failed}</p>}
        </div>
      </ModalBody>
      <ModalFooter right={<>
        <Button intent="secondary" disabled={sending} onClick={onClose}>닫기</Button>
        {stale ? (
          <Button intent="primary" onClick={() => { onClose(); void onRefresh(); }}>목록 갱신</Button>
        ) : (
          <Button intent="primary" disabled={!chosen.length || chosen.length > 500 || sending} onClick={send}>
            {sending ? "등록 중…" : batch ? "같은 요청 다시 확인" : `선택 ${chosen.length}건 앱에 안내`}
          </Button>
        )}
      </>} />
    </AdminModal>
  );
}

export function InvoiceGuideActions(props: ActionsProps) {
  const [panel, setPanel] = useState<"account" | "reminder" | null>(null);
  const close = () => setPanel(null);
  return <>
    <Button intent="secondary" onClick={() => setPanel("account")}>입금 계좌</Button>
    <Button intent="secondary" onClick={() => setPanel("reminder")}>미납 재안내</Button>
    {panel === "account" && <DepositSettings onClose={close} />}
    {panel === "reminder" && <ReminderPicker {...props} onClose={close} />}
  </>;
}

export function InvoiceGuideEditor({ invoice, onRefresh }: {
  invoice: ManagedInvoice;
  onRefresh: () => void;
}) {
  const [books, setBooks] = useState(() => (invoice.items ?? []).filter((item) => item.is_textbook));
  const [receipts, setReceipts] = useState(invoice.payments ?? []);
  const [memo, setMemo] = useState(invoice.memo ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!invoice.version || saving) return;
    setSaving(true);
    setError("");
    try {
      await updateGuide(invoice.id, {
        expected_version: invoice.version, memo,
        items: books.map(({ id, textbook_note }) => ({ id, textbook_note: textbook_note ?? "" })),
        payments: receipts.map(({ id, public_receipt }) => ({ id, public_receipt: public_receipt ?? "" })),
      });
      feedback.success("공개 안내와 내부 메모를 저장했습니다.");
      onRefresh();
    } catch (e) {
      setError(extractApiError(e, "저장하지 못했습니다. 입력한 안내와 증빙을 확인해 주세요."));
    } finally {
      setSaving(false);
    }
  };
  if (!invoice.version) return null;
  return (
    <div className={styles.stack}>
      {invoice.status !== "CANCELLED" && (
        <details className={styles.fold}>
          <summary>교재 안내 · 납부 증빙 · 내부 메모</summary>
          <div className={styles.stack}>
            {(books.length > 0 || receipts.length > 0) && <p className={styles.hint}>교재 안내와 증빙 번호는 학생과 보호자에게 공개됩니다. 입금자명과 개인정보는 내부 메모에만 기록하세요.</p>}
            {books.map((item, index) => (
              <label key={item.id} className={styles.field}>
                {item.description} · 교재 안내
                <textarea className="ds-input" rows={2} maxLength={300} value={item.textbook_note ?? ""} disabled={saving}
                  placeholder="예) 첫 수업 전 안내 데스크에서 수령"
                  onChange={(e) => setBooks(books.map((row, i) => i === index ? { ...row, textbook_note: e.target.value } : row))} />
              </label>
            ))}
            {receipts.map((payment, index) => (
              <label key={payment.id} className={styles.field}>
                {new Date(payment.paid_at).toLocaleString("ko-KR")} · {formatKRW(payment.amount)} · 공개 증빙 번호
                <input className="ds-input" maxLength={100} value={payment.public_receipt ?? ""} disabled={saving}
                  placeholder="예) 영수증 번호"
                  onChange={(e) => setReceipts(receipts.map((row, i) => i === index ? { ...row, public_receipt: e.target.value } : row))} />
              </label>
            ))}
            <label className={styles.field}>
              내부 메모 · 수납 관리자만
              <textarea className="ds-input" rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} disabled={saving} />
            </label>
            {invoice.active_reminder_at && <p className={styles.hint}>수정하면 현재 앱 안내가 내려갑니다. 저장 후 필요한 경우 다시 안내해 주세요.</p>}
            {error && <div role="alert" className={styles.error}>{error}
              <Button size="sm" intent="secondary" onClick={onRefresh}>저장된 내역 다시 불러오기</Button>
            </div>}
            <Button intent="secondary" disabled={saving} onClick={save}>{saving ? "저장 중…" : "안내와 메모 저장"}</Button>
          </div>
        </details>
      )}
      <details className={styles.fold}>
        <summary>미납 앱 안내 이력 · {invoice.reminder_count ?? 0}회</summary>
        {invoice.reminder_history?.length ? [...invoice.reminder_history].reverse().map((event, index) => (
          <div key={event.at} className={styles.line}>
            <span>
              {new Date(event.at).toLocaleString("ko-KR")}{index === 0 && invoice.active_reminder_at ? " · 표시 중" : ""}
              <small className={styles.requester}>
                {event.requested_by_id == null
                  ? "요청자 미기록"
                  : `요청자 ${event.requested_by_name || "이름 미등록"} · 사용자 번호 ${event.requested_by_id}`}
              </small>
            </span>
            <strong>{formatKRW(event.amount)}</strong>
          </div>
        )) : <p>아직 등록한 안내가 없습니다.</p>}
      </details>
    </div>
  );
}
