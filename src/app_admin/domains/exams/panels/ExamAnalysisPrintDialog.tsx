import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import { downloadExamAnalysisPdf, type ExamAnalysisSheet } from "@admin/domains/results/public/examResultExcel";
import styles from "./ExamAnalysisPrintDialog.module.css";

const SHEETS = [
  { id: "summary", title: "시험 요약", detail: "점수 분포와 합격 현황" },
  { id: "questions", title: "문항 우선순위", detail: "문항별 정답률과 배점" },
  { id: "trends", title: "성적 추이", detail: "이전 시험과 비교한 성적 변화" },
  { id: "ranking", title: "학생별 등수", detail: "이름, 점수와 석차" },
  { id: "answers", title: "학생별 답안", detail: "학생이 제출한 문항별 답안" },
] as const;

type Props = { examId: number; examTitle: string; onClose: () => void };

export default function ExamAnalysisPrintDialog({ examId, examTitle, onClose }: Props) {
  const [selected, setSelected] = useState<ExamAnalysisSheet[]>(["summary", "questions", "ranking"]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const allSelected = selected.length === SHEETS.length;
  useEffect(() => () => request.current?.abort(), []);

  const choose = (next: ExamAnalysisSheet[]) => {
    setError("");
    setSelected(next);
  };
  const close = () => {
    request.current?.abort();
    onClose();
  };
  const download = async () => {
    if (!selected.length || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setPending(true);
    try {
      const sheets = SHEETS.filter(sheet => selected.includes(sheet.id)).map(sheet => sheet.id);
      await downloadExamAnalysisPdf(examId, examTitle, sheets, controller.signal);
      if (controller.signal.aborted) return;
      feedback.success("분석 리포트를 내려받았습니다. PDF를 열어 인쇄하세요.");
      onClose();
    } catch (cause) {
      if (controller.signal.aborted) return;
      request.current = null;
      setPending(false);
      setError(extractApiError(cause, "PDF를 만들지 못했습니다. 잠시 후 다시 시도하세요."));
    }
  };

  return (
    <AdminModal open onClose={close} noMinimize trapFocus>
      <ModalHeader title="분석 리포트 묶음 인쇄" description="선택한 항목을 아래 순서대로 A4 PDF 한 파일에 담습니다." />
      <ModalBody>
        <div className={styles.content}>
          <strong className={styles.exam}>{examTitle}</strong>
          <p className={styles.scope}>화면의 강의 필터와 관계없이 <strong>전체 강의</strong>를 포함합니다.</p>
          <div className={styles.toolbar}>
            <span role="status">{selected.length ? `${selected.length}개 선택` : "인쇄할 항목을 선택하세요."}</span>
            <Button
              intent="ghost" size="sm" disabled={pending}
              onClick={() => choose(allSelected ? [] : SHEETS.map(sheet => sheet.id))}
            >
              {allSelected ? "전체 해제" : "전체 선택"}
            </Button>
          </div>
          <div role="group" aria-label="인쇄할 항목" className={styles.list}>
            {SHEETS.map(({ id, title, detail }) => {
              const checked = selected.includes(id);
              return (
                <label key={id} className={styles.option} data-selected={checked}>
                  <input
                    type="checkbox"
                    aria-label={title}
                    disabled={pending}
                    checked={checked}
                    onChange={() => choose(checked ? selected.filter(value => value !== id) : [...selected, id])}
                  />
                  <strong>{title}</strong>
                  <span>{detail}</span>
                </label>
              );
            })}
          </div>
        </div>
      </ModalBody>
      <ModalFooter
        left={error && <p role="alert" className={styles.error}>{error}</p>}
        right={(
          <>
            <Button onClick={close}>{pending ? "취소" : "닫기"}</Button>
            <Button
              intent="primary"
              leftIcon={<Download size={ICON_FOR_BUTTON.md} />}
              disabled={!selected.length}
              loading={pending}
              onClick={download}
            >
              {pending ? "PDF 준비 중…" : error ? "다시 시도" : "PDF 다운로드"}
            </Button>
          </>
        )}
      />
    </AdminModal>
  );
}
