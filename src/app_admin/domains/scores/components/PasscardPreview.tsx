import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer, RefreshCw } from "lucide-react";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { scoresQueryKeys } from "../api/queryKeys";
import { fetchPasscards } from "../utils/passcardData";
import { buildPasscardHtml, hasPasscardOverflow, type PasscardDensity, type PasscardDocument } from "../utils/passcardPrint";
import styles from "./PasscardPreview.module.css";

type Props = { sessionId: number; sessionTitle: string; lectureTitle: string };

const categories = [
  ["passed", "합격"], ["required", "예약 필요"], ["confirmed", "예약 확정"],
  ["pending", "승인 대기"], ["review", "확인 필요"],
] as const;

export default function PasscardPreview({ sessionId, sessionTitle, lectureTitle }: Props) {
  const [generation] = useState(readActiveAuthGenerationSafely);
  const [tenant] = useState(getTenantCodeForApiRequest);
  const sameUser = () => Boolean(generation && tenant && generation === readActiveAuthGenerationSafely()
    && tenant === getTenantCodeForApiRequest());
  const [density, setDensity] = useState<PasscardDensity>(4);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const [layout, setLayout] = useState<{ doc: PasscardDocument; density: number; overflow: boolean }>();
  const { data, dataUpdatedAt, isFetching, isError, refetch } = useQuery({
    queryKey: scoresQueryKeys.clinicPasscards(tenant, generation, sessionId),
    queryFn: async ({ signal }) => {
      if (!sameUser()) throw new Error("다시 로그인해 주세요.");
      const result = await fetchPasscards(sessionId, signal);
      if (!sameUser()) throw new Error("로그인 정보가 변경되었습니다.");
      return result;
    },
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const periods = useMemo(() => {
    const starts = new Set(data?.rows.flatMap((row) => row.status === "required"
      ? row.slots.map(({ date, start }) => date + " " + start) : []));
    const days = new Map<string, number>();
    for (const value of starts) {
      const date = value.slice(0, 10);
      days.set(date, (days.get(date) ?? 0) + 1);
    }
    // Even a single long operating day can exceed a small card.
    const byTime = [...days.values()].some((count) => count > 10);
    return { byTime, options: (byTime ? [...starts] : [...days.keys()]).sort() };
  }, [data]);
  const doc = useMemo(() => data && ({
    ...data, lecture: data.lecture || lectureTitle, session: data.session || sessionTitle,
    rows: data.rows.map((row) => row.status !== "required" ? row : {
      ...row, slots: row.slots.filter(({ date, start }) => {
        const value = periods.byTime ? date + " " + start : date;
        return (!from || value >= from) && (!to || value <= to);
      }),
    }),
  }), [data, from, to, sessionTitle, lectureTitle, periods.byTime]);
  const html = useMemo(() => doc ? buildPasscardHtml(doc, density) : "", [doc, density]);
  if (isFetching) return <div className={styles.state} role="status">차시 전체 명단과 예약 가능 시간을 확인하고 있습니다…</div>;
  if (isError || !doc || !sameUser()) return <div className={styles.state} role="alert">
    <strong>패스카드 정보를 불러오지 못했습니다.</strong>
    <span>명단과 예약을 모두 확인한 뒤 인쇄할 수 있습니다.</span>
    <Button onClick={() => void refetch()}>다시 시도</Button>
  </div>;
  if (!doc.rows.length) return <div className={styles.state}>
    <span>이 차시에 등록된 수강생이 없습니다.</span>
    <Button onClick={() => void refetch()}>명단 다시 확인</Button>
  </div>;

  const invalidRange = Boolean(from && to && from > to);
  const ready = layout?.doc === doc && layout.density === density;
  const overflow = ready && layout.overflow;
  const noSlots = doc.rows.filter((row) => row.status === "required" && !row.slots.length).length;
  const refresh = () => {
    setFrom("");
    setTo("");
    void refetch();
  };
  const print = () => {
    if (Date.now() - dataUpdatedAt >= 5 * 60_000) {
      refresh();
      feedback.info("예약 정보를 새로 조회합니다. 최신 명단과 시간을 확인한 뒤 다시 인쇄해 주세요.");
      return;
    }
    const el = frame.current;
    if (!el?.contentWindow || !el.contentDocument || !sameUser() || !ready
      || hasPasscardOverflow(el.contentDocument)
      || el.contentDocument.querySelectorAll(".passcard").length !== doc.rows.length) {
      feedback.error("인쇄할 카드를 확인할 수 없습니다. 새로 조회한 뒤 다시 시도해 주세요.");
      return;
    }
    try {
      el.contentWindow.focus();
      el.contentWindow.print();
    } catch {
      feedback.error("인쇄 창을 열지 못했습니다. 브라우저의 인쇄 설정을 확인한 뒤 다시 시도해 주세요.");
    }
  };
  return <div className={styles.panel}>
    <aside className={styles.controls} aria-label="패스카드 인쇄 설정">
      <div className={styles.summary} role="status">
        <strong>차시 전원 {doc.rows.length}명</strong>
        <span>A4 {Math.ceil(doc.rows.length / density)}장</span>
      </div>
      <div className={styles.counts}>
        {categories.map(([key, label]) => {
          const count = doc.rows.filter((row) => row.status === key).length;
          return count ? <span key={key}>{label} <b>{count}</b></span> : null;
        })}
      </div>
      <div className={styles.density} role="group" aria-label="한 장에 인쇄할 인원">
        {([2, 4, 6] as const).map((n) => <button type="button" key={n} aria-pressed={density === n}
          onClick={() => setDensity(n)}>{n}분할</button>)}
      </div>
      {periods.options.length > 1 && <details className={styles.range} open={overflow || invalidRange || undefined}>
        <summary>{periods.byTime ? "예약 시작 시간" : "예약 가능일"}{" "}{from || to ? "기간 설정 중" : "전체"}</summary>
        <label>시작일<select aria-label="시작일" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">처음부터</option>
          {periods.options.map((d) => <option key={d}>{d}</option>)}
        </select></label>
        <label>종료일<select aria-label="종료일" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">마지막까지</option>
          {periods.options.map((d) => <option key={d}>{d}</option>)}
        </select></label>
      </details>}
      {invalidRange ? <p role="alert">종료일을 시작일 이후로 선택해 주세요.</p>
        : overflow ? <p role="alert">카드에 내용이 다 들어가지 않습니다. 분할 수를 줄이거나 예약 가능일을 좁혀 주세요.</p>
          : noSlots > 0 && <p role="status">예약 가능 시간이 없는 {noSlots}명은 선생님과 일정을 확인하도록 안내합니다.</p>}
      <div className={styles.actions}>
        <Button intent="secondary" aria-label="명단과 예약 새로 조회" title="명단과 예약 새로 조회" onClick={refresh}><RefreshCw size={ICON_FOR_BUTTON.md} aria-hidden /></Button>
        <Button intent="primary" leftIcon={<Printer size={ICON_FOR_BUTTON.md} aria-hidden />} disabled={!ready || overflow || invalidRange} onClick={print}>
          인쇄 / PDF 저장
        </Button>
      </div>
      <p className={styles.tip}>A4 세로 · 단면 · 100%로 인쇄하세요. 점선을 따라 잘라 배부하고 귀가 전 번호순으로 회수하세요.</p>
      <p className={styles.tip}>회수한 희망 시간은 클리닉에서 직접 예약해 주세요.</p>
    </aside>
    <iframe key={JSON.stringify([from, to, density, sessionTitle, lectureTitle])} ref={frame} className={styles.frame} title="패스카드 미리보기" srcDoc={html}
      onLoad={async (event) => {
        const page = event.currentTarget.contentDocument;
        if (!page || !page.querySelector(".passcard")) return;
        await page.fonts.ready;
        if (page !== frame.current?.contentDocument) return;
        setLayout({ doc, density, overflow: hasPasscardOverflow(page) });
      }} />
  </div>;
}
