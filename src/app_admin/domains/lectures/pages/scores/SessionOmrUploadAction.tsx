import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ChevronDown, Upload } from "lucide-react";

import AdminOmrBatchUploadBox from "@admin/domains/submissions/components/AdminOmrBatchUploadBox";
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
  onRefresh: () => void;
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
  onRefresh,
  onPrepareOpen,
  disabled = false,
  preparing = false,
}: Props) {
  const [selectedExam, setSelectedExam] = useState<SessionOmrUploadTarget | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showPicker, setShowPicker] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const retryTarget = useMemo(() => {
    const examId = Number(searchParams.get("omrRetryExamId"));
    const exam = exams.find((candidate) => candidate.exam_id === examId);
    return exam ? { examId: exam.exam_id, title: exam.title } : null;
  }, [exams, searchParams]);
  const retryBatchId = retryTarget ? searchParams.get("omrRetryBatchId") : null;

  const clearOmrQuery = (keys: string[]) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      keys.forEach((key) => next.delete(key));
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    if (!disabled) return;
    setShowPicker(false);
    setSelectedExam(null);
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
      setSelectedExam({ examId: exams[0].exam_id, title: exams[0].title });
      return;
    }
    setShowPicker((value) => !value);
  };

  return (
    <>
      <div ref={pickerRef} className="scores-omr-action">
        <Button
          type="button"
          intent="primary"
          size="md"
          className="scores-omr-primary"
          disabled={disabled || preparing || isPreparing}
          aria-busy={preparing || isPreparing}
          onClick={() => void openUpload()}
          title={preparing
            ? "성적 입력 준비가 끝나면 OMR을 등록할 수 있습니다."
            : disabled ? "입력 중인 점수를 먼저 저장하거나 복구 여부를 확인해 주세요." : exams.length === 1 ? `${exams[0].title}에 등록` : `${exams.length}개 시험 중 선택`}
          leftIcon={<Upload size={ICON_FOR_BUTTON.md} />}
          rightIcon={exams.length > 1 ? <ChevronDown size={ICON_FOR_BUTTON.md} /> : undefined}
          aria-haspopup={exams.length > 1 ? "listbox" : undefined}
          aria-expanded={exams.length > 1 ? showPicker : undefined}
        >
          {exams.length === 1 ? "OMR 스캔 등록" : "OMR 스캔 등록 · 시험 선택"}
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
                aria-selected={selectedExam?.examId === exam.exam_id}
                onClick={() => {
                  setSelectedExam({ examId: exam.exam_id, title: exam.title });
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

      <SessionOmrUploadModal
        target={selectedExam ?? retryTarget}
        resumeBatchId={selectedExam ? null : retryBatchId}
        onClose={() => {
          setSelectedExam(null);
          if (retryTarget) clearOmrQuery(["omrRetryBatchId", "omrRetryExamId"]);
        }}
        onRefresh={onRefresh}
      />
    </>
  );
}
