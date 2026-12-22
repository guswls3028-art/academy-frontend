import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { parseUnits, type UnitDrafts, type UnitExam } from "../utils/reportUnits";
import "./ReportUnitEditor.css";

type Props = {
  exams: UnitExam[];
  initial: UnitDrafts;
  canSave: boolean;
  onClose: () => void;
  onApply: (drafts: UnitDrafts, remember: boolean) => void;
};

export function ReportUnitEditor({ exams, initial, canSave, onClose, onApply }: Props) {
  const [drafts, setDrafts] = useState(initial);
  const [remember, setRemember] = useState(canSave);
  const [examId, setExamId] = useState(exams[0].exam_id);
  const exam = exams.find(item => item.exam_id === examId) ?? exams[0];
  const value = drafts[exam.exam_id] ?? "";
  const parsed = parseUnits(exam, value);
  const missing = exam.questions?.filter(q => !parsed.units[q.question_id]).map(q => q.number) ?? [];
  const save = () => {
    const invalid = exams.find(item => drafts[item.exam_id]?.trim() && parseUnits(item, drafts[item.exam_id]).error);
    if (invalid) {
      setExamId(invalid.exam_id);
      return;
    }
    onApply(Object.fromEntries(Object.entries(drafts).filter(([, text]) => text.trim())), remember);
  };
  return (
    <AdminModal open noMinimize width="min(740px, calc(100vw - 20px))" onClose={onClose} className="report-unit-modal">
      <ModalHeader title="문항별 단원 설정" subtitle="같은 시험을 본 모든 학생의 개인 성적표에 적용됩니다." />
      <ModalBody>
        <div className="report-unit-editor">
          {exams.length > 1 ? (
            <select aria-label="단원을 설정할 시험" value={exam.exam_id} onChange={event => setExamId(Number(event.target.value))}>
              {exams.map(item => <option key={item.exam_id} value={item.exam_id}>{item.title}</option>)}
            </select>
          ) : <strong>{exam.title}</strong>}
          <div className="report-unit-editor__panes">
            <div>
              <label htmlFor="report-unit-lines">문항 번호와 단원명</label>
              <p id="report-unit-hint">한 줄에 한 단원씩 입력하거나 엑셀의 두 열을 붙여넣으세요.</p>
              <textarea id="report-unit-lines" rows={7} value={value} spellCheck={false} aria-invalid={!!parsed.error}
                aria-describedby="report-unit-hint report-unit-status"
                placeholder={"1-4 다항식의 연산\n5-8, 10 인수분해\n9, 11-15 복소수"}
                onChange={event => setDrafts({ ...drafts, [exam.exam_id]: event.target.value })} />
              <Button type="button" size="sm" intent="secondary" disabled={!value}
                onClick={() => setDrafts({ ...drafts, [exam.exam_id]: "" })}>이 시험 입력 비우기</Button>
            </div>
            <div className="report-unit-editor__check">
              <strong>단원 배정 확인</strong>
              <div id="report-unit-status" aria-live="polite">
                {parsed.error ? <p role="alert">{parsed.error}</p> : (
                  <>
                    <p>{parsed.groups.size}개 단원 · {parsed.assigned} / {parsed.total}문항 배정</p>
                    {[...parsed.groups].map(([name, numbers]) => (
                      <div key={name}><b>{name}</b><span>{numbers.join(", ")}번</span></div>
                    ))}
                    {!!missing.length && <p>미배정 {missing.join(", ")}번 · 단원 집계에서만 제외됩니다.</p>}
                  </>
                )}
              </div>
            </div>
          </div>
          {canSave ? <label className="report-unit-editor__remember">
            <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
            이 브라우저에서 내 계정에 단원 설정 저장
          </label> : <p>이번 성적표에만 적용됩니다.</p>}
        </div>
      </ModalBody>
      <ModalFooter right={<>
        <Button intent="secondary" onClick={onClose}>취소</Button>
        <Button intent="primary" onClick={save} disabled={!!parsed.error}>{remember ? "저장하고 적용" : "이번에만 적용"}</Button>
      </>} />
    </AdminModal>
  );
}
