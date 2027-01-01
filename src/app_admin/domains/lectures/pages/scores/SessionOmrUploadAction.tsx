import { useEffect, useRef, useState } from "react";
import { ChevronDown, ClipboardCheck, ScanLine, Upload } from "lucide-react";

import { AdminOmrBatchUploadBox } from "@admin/domains/submissions/public/omrUpload";
import type { SessionScoreMeta } from "@/shared/api/contracts/sessionScores";
import { Badge, Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useConfirm } from "@/shared/ui/confirm";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { useLectureSessionParams } from "@/shared/hooks/useLectureSessionParams";

type ExamOption = SessionScoreMeta["exams"][number];

export type SessionOmrUploadTarget = {
  examId: number;
  title: string;
};

type Props = {
  exams: ExamOption[];
  onOpen: (target: SessionOmrUploadTarget) => void;
  onPrepareOpen?: () => boolean | Promise<boolean>;
  disabled?: boolean;
  preparing?: boolean;
};

type SessionOmrUploadModalProps = {
  target: SessionOmrUploadTarget | null;
  resumeBatchId?: string | null;
  onClose: () => void;
  onRefresh: () => void;
};

export function MixedGradingActions({ dirty, onUpload, onReview }: {
  dirty: boolean;
  onUpload: () => void;
  onReview: () => void;
}) {
  return (
    <section className="scores-exam-workflow" aria-label="현재 시험 채점 경로">
      <div className="scores-exam-workflow__copy">
        <span className="scores-exam-workflow__eyebrow">이 시험 작업</span>
        <strong>OMR와 직접 채점을 한 화면에서 이어서 처리하세요.</strong>
        <span>스캔 등록과 인식 보정은 OMR 결과에만, 직접 입력은 답변형 문항에만 반영됩니다.</span>
      </div>
      <div className="scores-exam-workflow__actions">
        <span className="scores-exam-workflow__current">
          <ClipboardCheck size={ICON_FOR_BUTTON.sm} aria-hidden />
          직접 문항 입력 중
        </span>
        <Button
          intent="secondary"
          size="sm"
          leftIcon={<Upload size={ICON_FOR_BUTTON.sm} />}
          disabled={dirty}
          title={
            dirty
              ? "직접 채점 내용을 확정하거나 초기화한 뒤 OMR 답안을 등록할 수 있습니다."
              : undefined
          }
          onClick={onUpload}
        >
          OMR 답안 등록
        </Button>
        <Button
          intent="secondary"
          size="sm"
          leftIcon={<ScanLine size={ICON_FOR_BUTTON.sm} />}
          disabled={dirty}
          title={
            dirty
              ? "직접 채점 내용을 확정하거나 초기화한 뒤 OMR 결과를 보정할 수 있습니다."
              : undefined
          }
          onClick={onReview}
        >
          OMR 결과 보정
        </Button>
      </div>
    </section>
  );
}

export function SessionOmrUploadModal({
  target,
  resumeBatchId,
  onClose,
  onRefresh,
}: SessionOmrUploadModalProps) {
  const { sessionId } = useLectureSessionParams();
  const confirm = useConfirm();
  const dirty = useRef(false);
  if (target == null) return null;

  const closeUpload = async () => {
    if (dirty.current && !await confirm({
      title: "점수를 아직 저장하지 않았습니다", message: "입력을 버리고 닫을까요?", confirmText: "저장하지 않고 닫기",
    })) return;
    dirty.current = false;
    onClose();
    onRefresh();
  };

  return (
    <AdminModal open onClose={closeUpload} type="action" size="wide" noMinimize className="scores-omr-upload-modal">
      <ModalHeader
        type="action"
        title="OMR 스캔 등록"
        description="스캔본 또는 휴대폰으로 찍은 답안지 사진을 올릴 수 있습니다."
        noIcon
      />
      <ModalBody>
        <div className="scores-omr-modal__body">
          <div className="scores-omr-modal__target" role="status">
            <span>등록 대상 시험</span>
            <strong>{target.title}</strong>
          </div>
          <AdminOmrBatchUploadBox
            examId={target.examId}
            examTitle={target.title}
            onDirtyChange={(value) => { dirty.current = value; }}
            sessionId={sessionId}
            resumeBatchId={resumeBatchId}
            onUploaded={onRefresh}
          />
        </div>
      </ModalBody>
      <ModalFooter
        right={
          <Button intent="secondary" size="sm" onClick={closeUpload}>
            닫기
          </Button>
        }
      />
    </AdminModal>
  );
}

export default function SessionOmrUploadAction({
  exams,
  onOpen,
  onPrepareOpen,
  disabled = false,
  preparing = false,
}: Props) {
  const [showPicker, setShowPicker] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (disabled) setShowPicker(false);
  }, [disabled]);

  useEffect(() => {
    if (!showPicker) return;
    const clickHandler = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setShowPicker(false);
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowPicker(false);
    };
    document.addEventListener("mousedown", clickHandler);
    document.addEventListener("keydown", keyHandler);
    return () => {
      document.removeEventListener("mousedown", clickHandler);
      document.removeEventListener("keydown", keyHandler);
    };
  }, [showPicker]);

  if (exams.length === 0) return null;

  const openUpload = async () => {
    if (disabled || preparing || isPreparing) return;
    if (exams.length === 0) {
      feedback.info("시험을 먼저 추가해주세요.");
      return;
    }
    setIsPreparing(true);
    try {
      if (onPrepareOpen && !await onPrepareOpen()) return;
    } finally {
      setIsPreparing(false);
    }
    if (exams.length === 1) {
      onOpen({ examId: exams[0].exam_id, title: exams[0].title });
      return;
    }
    setShowPicker((value) => !value);
  };

  return (
    <div ref={pickerRef} className="scores-omr-action">
      <Button
        type="button"
        intent="secondary"
        size="sm"
        className="scores-omr-primary"
        aria-label={exams.length === 1 ? "OMR 스캔 등록" : "OMR 스캔 등록 · 시험 선택"}
        disabled={disabled || preparing || isPreparing}
        aria-busy={preparing || isPreparing}
        onClick={() => void openUpload()}
        title={preparing
          ? "성적 입력 준비가 끝나면 OMR을 등록할 수 있습니다."
          : disabled ? "입력 중인 점수를 먼저 저장하거나 복구 여부를 확인해 주세요." : exams.length === 1 ? `${exams[0].title}에 등록` : `${exams.length}개 시험 중 선택`}
        leftIcon={<Upload size={ICON_FOR_BUTTON.sm} />}
        rightIcon={exams.length > 1 ? <ChevronDown size={ICON_FOR_BUTTON.sm} /> : undefined}
        aria-haspopup={exams.length > 1 ? "listbox" : undefined}
        aria-expanded={exams.length > 1 ? showPicker : undefined}
      >
        OMR <span className="scores-omr-scan">스캔 </span>등록
      </Button>
      {showPicker && (
        <div className="scores-omr-picker" role="listbox" aria-label="OMR 시험 선택">
          <div className="scores-omr-picker__title">등록 대상 시험 선택 · {exams.length}개</div>
          {exams.map((exam) => (
            <button
              key={exam.exam_id}
              type="button"
              className="scores-omr-picker__item"
              role="option"
              aria-selected={false}
              onClick={() => {
                onOpen({ examId: exam.exam_id, title: exam.title });
                setShowPicker(false);
              }}
            >
              <Badge variant="solid" tone="primary" oneChar ariaLabel="시험">시</Badge>
              <span>{exam.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
