import { useId } from "react";
import { Button } from "@/shared/ui/ds";
import styles from "./Roster.module.css";

export type AlimtalkReview = { ids: number[]; remaining: number[]; memo?: string; reviewedToday?: number[] };

type Props = {
  mode: "first" | "reminder" | "alimtalk";
  selectedCount: number;
  disabled: boolean;
  busy: boolean;
  unavailable: string;
  currentPageOnly: boolean;
  ids: number[];
  reviewedCount: number;
  memoAvailable: boolean;
  custom: boolean;
  setCustom: (value: boolean) => void;
  memo: string;
  setMemo: (value: string) => void;
  onApp: () => void;
  onPreview: (review: AlimtalkReview) => void;
};

const limit = 100;

function memoError(value: string) {
  if (!value.trim()) return "성적표 제출 안내를 입력해 주세요.";
  if (Array.from(value).length > 800) return "800자 이내로 줄여 주세요.";
  if (/[{}]|(?:https?:|www\.|:\/\/)|(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i.test(value)) {
    return "링크와 변수는 빼 주세요. 제출 링크는 자동으로 들어갑니다.";
  }
  return "";
}

export default function SchoolReportChannels({
  mode, selectedCount, disabled, busy, unavailable, currentPageOnly, ids, reviewedCount,
  memoAvailable, custom, setCustom, memo, setMemo, onApp, onPreview,
}: Props) {
  const helpId = useId();
  const error = !custom ? "" : memoAvailable ? memoError(memo) : "직접 작성 양식을 사용할 수 없습니다. 기본 문구를 선택하세요.";
  const count = Math.min(limit, ids.length);
  const excluded = selectedCount - ids.length;
  const preview = (
    <Button size="sm" intent={mode === "alimtalk" || custom ? "primary" : "secondary"} disabled={disabled || !count || !!error}
      onClick={() => onPreview({ ids: ids.slice(0, limit), remaining: ids.slice(limit), memo: custom ? memo.trim() : undefined })}>
      알림톡 미리보기{ids.length > limit ? " · " + count + "명" : ""}
    </Button>
  );

  return (
    <div className={styles.channels} role="group" aria-label="발송 방법">
      <section aria-label="학생 앱 알림" className={styles.channel}>
        <div>
          <strong>학생 앱 알림</strong>
          <p>{mode === "alimtalk" ? "앱으로 보내려면 첫 요청이나 재알림을 선택하세요." : unavailable ? "선택한 학생의 앱에 알림이 표시됩니다." : "앱에만 알립니다. 카카오 알림톡은 따로 보내세요."}</p>
        </div>
        {mode !== "alimtalk" && <Button size="sm" intent="primary" disabled={disabled || !selectedCount} onClick={onApp}>
          {busy ? "처리 중…" : mode === "reminder" ? "앱으로 다시 알림" : "앱으로 제출 요청"}
        </Button>}
      </section>
      <section aria-label="카카오 알림톡" className={styles.channel}>
        <div>
          <strong>카카오 알림톡</strong>
          <p>{unavailable || (selectedCount
            ? (excluded ? `선택한 ${selectedCount}명 중 ${excluded}명 제외 · ` : "") + `학생 ${ids.length}명 · 확인 후 별도 발송`
            : "알림톡 대상을 선택하고 학생에게 보낼 내용을 확인하세요.")}</p>
        </div>
        {!unavailable && <>
          {!custom && preview}
          {currentPageOnly && <p className={styles.warning}>이 페이지의 학생만 알림톡으로 보낼 수 있습니다. 다른 페이지는 따로 확인하세요.</p>}
          {ids.length > limit && <p className={styles.notice}>이번에는 앞 100명만 확인합니다. 남은 {ids.length - limit}명은 다음 미리보기에서 따로 확정하세요.</p>}
          {!!reviewedCount && <p className={styles.notice}>이 시험에서 발송을 확정한 {reviewedCount}명은 이번 선택에서 제외했습니다.</p>}
          {(memoAvailable || custom) && <div className={styles.modes} role="group" aria-label="알림톡 문구">
            <button type="button" aria-pressed={!custom} disabled={disabled} onClick={() => setCustom(false)}>기본 문구</button>
            <button type="button" aria-pressed={custom} disabled={disabled || !memoAvailable} onClick={() => setCustom(true)}>직접 작성</button>
          </div>}
        </>}
      </section>
      {!unavailable && custom && <div className={styles.memo}>
        <label htmlFor={helpId}>성적표 제출 안내 <span>{Array.from(memo).length} / 800자</span></label>
        <p id={helpId + "-help"}>학원명·학생명·시험 정보와 제출 링크가 자동으로 들어갑니다. 답장 대신 하단 링크로 제출하도록 안내하세요.</p>
        <textarea id={helpId} rows={3} value={memo} disabled={busy || !memoAvailable}
          aria-describedby={helpId + "-help " + helpId + "-error"} aria-invalid={!!memo && !!error}
          onChange={event => setMemo(event.target.value)}
          placeholder="예) 이번 주 금요일까지 아래 제출 링크에서 성적표를 제출해 주세요." />
        <p className={styles.warning} id={helpId + "-error"} aria-live="polite">{error}</p>
        {preview}
      </div>}
    </div>
  );
}
