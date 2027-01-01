import { useRef, useState } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Button } from "@/shared/ui/ds";
import {
  recordExamSitting, type AttemptHistoryResponse, type AttemptScope, type ExamSitting, type SittingSession,
} from "../api/attemptHistory";
import "./ExamSitting.css";

function sessionLabel(session: SittingSession) {
  const type = session.session_type === "SUPPLEMENT" ? "보강" : session.session_type === "REGULAR" ? "정규" : "유형 미확인";
  const order = `${session.order}차시`;
  return [
    session.lecture_title, session.section_label, type, order, session.title !== order && session.title, session.date,
  ].filter(Boolean).join(" · ");
}

export function SittingSummary({ sitting }: { sitting?: ExamSitting }) {
  if (!sitting?.sessions?.length || (sitting.kind !== "single" && sitting.kind !== "joint")) return null;
  return (
    <div className="exam-sitting exam-sitting--saved" role="status" aria-label="실시 차시">
      <strong>{sitting.kind === "joint" ? "공동 실시" : "실시 차시"}</strong>
      {sitting.sessions.map((session) => <span key={session.id}>{sessionLabel(session)}</span>)}
    </div>
  );
}

type Props = {
  sitting: ExamSitting;
  scope: AttemptScope;
  historyKey: QueryKey;
  examId: number;
  enrollmentId: number;
  attemptId: number;
  pendingScores: boolean;
};

type Selection = { revision: string; ids: number[]; review: boolean };

export function AttemptSitting({ sitting, scope, historyKey, examId, enrollmentId, attemptId, pendingScores }: Props) {
  const qc = useQueryClient();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const { revision, choices } = sitting;

  if (sitting.kind !== "unconfirmed") return <SittingSummary sitting={sitting} />;
  if (!choices?.length || !revision) {
    return selection ? <p role="alert">현재 이 응시에 기록할 수 있는 차시가 없습니다.</p> : null;
  }

  const changed = selection && selection.revision !== revision;
  const selected = !selection || changed ? [] : choices.filter(({ id }) => selection.ids.includes(id));
  const reviewing = !!selection?.review && selected.length > 0 && selection.ids.length === selected.length;
  const warning = changed ? "차시 정보가 바뀌었습니다. 최신 목록에서 다시 선택해 주세요." : message;

  async function confirm() {
    if (!reviewing || !selection || pendingScores || busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage("");
    let conflict = false;
    try {
      await recordExamSitting(scope, examId, enrollmentId, attemptId, selection.ids, selection.revision);
    } catch (error) {
      conflict = isAxiosError(error) && error.response?.status === 409;
    }
    // An interrupted response may already have committed. Never replay a write
    // automatically or replace a different teacher's saved record with our draft.
    await qc.invalidateQueries({ queryKey: historyKey, exact: true });
    const latest = qc.getQueryData<AttemptHistoryResponse>(historyKey);
    if (latest?.attempts?.find((entry) => entry.attempt_id === attemptId)?.sitting?.kind === "unconfirmed") {
      setSelection({ ...selection, review: false });
      setMessage(conflict
        ? "확정되지 않았습니다. 점수 편집을 마치고 최신 차시를 확인한 뒤 다시 시도해 주세요."
        : "저장된 기록을 확인하지 못했습니다. 선택한 차시를 확인한 뒤 다시 시도해 주세요.");
    }
    busy.current = false;
    setSaving(false);
  }

  if (!selection) {
    return (
      <div className="exam-sitting">
        <Button size="sm" onClick={() => setSelection({ revision, ids: [], review: false })}>실시 차시 기록</Button>
      </div>
    );
  }

  return (
    <div className="exam-sitting" onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!saving) { setSelection(null); setMessage(""); }
    }}>
      {warning && <p role="alert">{warning}</p>}
      {reviewing ? (
        <div className="exam-sitting__review" role="group" aria-label="실시 차시 확인">
          <strong>{selected.length > 1 ? "공동 실시" : "실시 차시"}</strong>
          {selected.map((session) => <span key={session.id}>{sessionLabel(session)}</span>)}
          <p>한 번 확정하면 변경하거나 취소할 수 없습니다.</p>
        </div>
      ) : (
        <fieldset disabled={saving}>
          <legend>실제로 시험을 치른 차시</legend>
          <p>함께 실시한 차시는 모두 선택하세요. 확실하지 않으면 기록하지 않아도 됩니다.</p>
          {choices.map((session, index) => (
            <label key={session.id}>
              <input type="checkbox" autoFocus={index === 0} checked={selected.includes(session)} onChange={(event) => {
                const ids = selected.map(({ id }) => id);
                setSelection({
                  revision, review: false,
                  ids: event.target.checked ? [...ids, session.id] : ids.filter((id) => id !== session.id),
                });
                setMessage("");
              }} />
              <span>{sessionLabel(session)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {pendingScores && <p>입력 중인 점수를 먼저 저장하거나 취소해 주세요.</p>}
      <div className="exam-sitting__actions" key={reviewing ? "review" : "choose"}>
        <Button size="sm" autoFocus={reviewing} disabled={saving} onClick={() => {
          setSelection(reviewing ? { ...selection, review: false } : null);
          setMessage("");
        }}>{reviewing ? "다시 선택" : "기록 안 함"}</Button>
        {reviewing ? (
          <Button size="sm" intent="primary" loading={saving} disabled={pendingScores} onClick={confirm}>
            {saving ? "확인 중…" : "실시 차시 확정"}
          </Button>
        ) : (
          <Button size="sm" intent="primary" disabled={!selected.length || pendingScores}
            onClick={() => setSelection({ ...selection, review: true })}>선택 확인</Button>
        )}
      </div>
    </div>
  );
}
