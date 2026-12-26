import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ChevronRight } from "lucide-react";
import { useLocation } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import {
  statementQuery, statementStatuses, type StatementStatus, type StatementFilters, type StatementSummary,
} from "@/shared/api/contracts/billingStatement";
import { useProgram } from "@/shared/program";
import { Button, ICON } from "@/shared/ui/ds";
import { dottedDateText, wonText } from "@/shared/utils/displayText";
import InvoiceDocument, { InvoiceState } from "./InvoiceDocument";
import styles from "./BillingStatement.module.css";

const empty = { q: "", from: "", to: "" };

function Summary({ totals }: { totals: StatementSummary }) {
  return <dl className={styles.summary} aria-label="검색 결과 전체 합계">
    <div data-late={totals.overdue_count > 0}>
      <dt>기한 경과 · {totals.overdue_count}건</dt><dd>{wonText(totals.overdue_amount)}</dd>
    </div>
    <div><dt>확인 대기 · {totals.review_count}건</dt><dd>{wonText(totals.review_amount)}</dd></div>
    <div><dt>수납액 · 환불 전</dt><dd>{wonText(totals.paid_amount)}</dd></div>
    <div><dt>환불액</dt><dd>{wonText(totals.refunded_amount)}</dd></div>
  </dl>;
}

export default function BillingStatement({ onTransfer }: { onTransfer: () => void }) {
  const { user } = useAuth();
  const { program, tenantMismatch } = useProgram();
  const location = useLocation();
  if (!program?.tenantCode || tenantMismatch || user?.tenantRole !== "owner") return null;
  return <Ledger key={`${program.tenantCode}:${user.id}:${location.key}`}
    tenant={program.tenantCode} userId={user.id} onTransfer={onTransfer}
    initial={new URLSearchParams(location.search).get("view") === "overdue" ? "overdue" : "all"} />;
}

function Ledger({ tenant, userId, initial, onTransfer }: {
  tenant: string; userId: number; initial: StatementStatus; onTransfer: () => void;
}) {
  const [draft, setDraft] = useState(empty);
  const [filters, setFilters] = useState<StatementFilters>({ ...empty, status: initial });
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery(statementQuery(tenant, userId, filters, page));
  const selected = query.data?.results.find(row => row.id === selectedId);
  const invalid = draft.from && draft.to && draft.from > draft.to;
  const edited = draft.q !== filters.q || draft.from !== filters.from || draft.to !== filters.to;

  function apply(next: StatementFilters) {
    setPage(1);
    setFilters(next);
    setSelectedId(null);
  }
  function search(event: FormEvent) {
    event.preventDefault();
    if (invalid) return;
    if (!edited && page === 1) void query.refetch();
    else apply({ ...draft, status: filters.status });
  }
  function move(nextPage: number) {
    setPage(nextPage);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }

  return <section className={styles.ledger} aria-label="청구·수납 내역">
    <div className={styles.heading}>
      <h3 ref={heading} tabIndex={-1}>청구·수납 내역</h3>
      <Button size="sm" onClick={onTransfer} rightIcon={<ArrowDown size={ICON.sm} aria-hidden />}>
        계좌이체 및 증빙
      </Button>
    </div>
    <form onSubmit={search}>
      <label>청구 상태
        <select value={filters.status} onChange={event => apply({ ...filters, status: event.target.value as StatementStatus })}>
          {Object.entries(statementStatuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <label>청구번호
        <input type="search" maxLength={30} placeholder="번호 일부 입력" value={draft.q}
          onChange={event => setDraft({ ...draft, q: event.target.value })} />
      </label>
      <label>시작일 이후
        <input type="date" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} />
      </label>
      <label>시작일 이전
        <input type="date" value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} />
      </label>
      <div className={styles.actions}>
        <Button type="submit" intent="primary" disabled={!!invalid}>조회</Button>
        <Button onClick={() => { setDraft(empty); apply({ ...empty, status: "all" }); }}>초기화</Button>
      </div>
    </form>
    {invalid ? <p role="alert">조회 종료일을 시작일과 같거나 이후로 선택해 주세요.</p>
      : <p>{edited ? "조회 버튼을 눌러 입력한 조건을 적용하세요." : "청구 기간의 시작일을 기준으로 양쪽 날짜를 포함합니다."}</p>}
    {query.isPending ? <div role="status" className={styles.message}>청구 내역을 불러오는 중…</div>
      : query.isError ? <div className={styles.message} role="alert">청구·수납 내역을 불러오지 못했습니다.
        <Button onClick={() => void query.refetch()} loading={query.isFetching}>다시 조회</Button>
        {page > 1 && <Button onClick={() => move(1)}>첫 페이지로</Button>}
      </div>
      : <>
        <div className={styles.caption} role="status">
          <strong>검색 결과 {query.data.count}건</strong> 전체 합계 · 수납과 환불은 거래 기록 기준
        </div>
        <Summary totals={query.data.summary} />
        {query.data.count === 0 ? <div className={styles.message}>해당하는 청구서가 없습니다.</div>
          : <ul aria-label="청구서 목록" className={styles.rows}>
            {query.data.results.map(row => <li key={row.id}>
              <button type="button" aria-label={`청구서 ${row.invoice_number} 상세 보기`} aria-haspopup="dialog"
                onClick={() => setSelectedId(row.id)}>
                <span className={styles.period}>
                  <strong>{dottedDateText(row.period_start)} ~ {dottedDateText(row.period_end)}</strong>
                  <span>{row.invoice_number}</span>
                </span>
                <span className={styles.due}>납부 기한 {dottedDateText(row.due_date)}</span>
                <span className={styles.state}><InvoiceState row={row} /></span>
                <span className={styles.amount}><b>{wonText(row.total_amount)}</b>
                  {row.refunded_amount > 0 && <span>환불 {wonText(row.refunded_amount)}</span>}
                </span>
                <ChevronRight size={ICON.md} aria-hidden />
              </button>
            </li>)}
          </ul>}
        {(page > 1 || query.data.next) && <div className={styles.pages}>
          <Button disabled={page === 1} onClick={() => move(page - 1)}>이전</Button>
          <span>{page}쪽</span>
          <Button disabled={!query.data.next} onClick={() => move(page + 1)}>다음</Button>
        </div>}
        {selected && <InvoiceDocument row={selected} close={() => setSelectedId(null)} />}
      </>}
  </section>;
}
