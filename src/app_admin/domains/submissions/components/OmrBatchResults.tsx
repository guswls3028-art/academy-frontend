import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  fetchOmrUploadBatchApi, retryOmrUploadBatchApi,
  type OmrUploadBatchItemSummary, type OmrUploadBatchSummary,
} from "@/shared/api/contracts/submissions";
import { asyncStatusStore } from "@/shared/ui/asyncStatus/asyncStatusStore";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalHeader } from "@/shared/ui/modal";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { useAdminExam } from "@admin/domains/exams/hooks/useAdminExam";
import OmrMissingScores from "./OmrMissingScores";
import styles from "./OmrBatchResults.module.css";

const Review = lazy(() => import("@admin/domains/results/public/OmrReviewWorkspace"));
const GradeSheet = lazy(() => import("@admin/domains/results/components/ManualExamGradingGrid"));
const AnswerKey = lazy(() => import("@admin/domains/exams/components/AnswerKeyRegisterModal"));

function OmrAnswerKey({ examId, onClose }: { examId: number; onClose: () => void }) {
  const { data: exam, isError, refetch } = useAdminExam(examId);
  if (isError) return (
    <p role="alert">시험 정보를 불러오지 못했습니다.
      <Button type="button" onClick={() => void refetch()}>다시 시도</Button>
      <Button type="button" intent="ghost" onClick={onClose}>취소</Button>
    </p>
  );
  if (!exam) return <p role="status">시험 정보를 불러오는 중…</p>;
  return <AnswerKey open examId={examId} structureOwnerId={exam.structure_owner_id ?? exam.id}
    canEditQuestions={exam.can_edit_structure} onClose={onClose} />;
}

export function OmrGradeSheetDialog({ examId, enrollmentId, onClose }: {
  examId: number; enrollmentId: number; onClose: () => void;
}) {
  const dirty = useRef(false);
  const confirm = useConfirm();
  const close = async () => {
    if (dirty.current && !await confirm({
      title: "저장하지 않은 점수가 있습니다", message: "입력을 버리고 닫을까요?", confirmText: "입력 버리기",
    })) return;
    onClose();
  };
  return (
    <AdminModal open noMinimize size="wide" onClose={close}>
      <ModalHeader title="서술형 점수 입력" />
      <ModalBody>
        <Suspense fallback={<p role="status">채점표를 여는 중…</p>}>
          <GradeSheet examId={examId} focusEnrollmentId={enrollmentId} showUnavailableState
            onDirtyChange={value => { dirty.current = value; }} />
        </Suspense>
      </ModalBody>
    </AdminModal>
  );
}

export function hasBatchResults(batch: OmrUploadBatchSummary) {
  return batch.items?.some(item => "result" in item) ?? false;
}

function rowState(item: OmrUploadBatchItemSummary): keyof typeof labels {
  if (item.status === "needs_identification") return "identify";
  if (item.status === "superseded") return "archived";
  if (item.status === "duplicate" && !item.result) return "duplicate";
  if (item.status === "failed") return item.submission_id ? "retry" : "file";
  if (item.status === "pending_admission") return "file";
  if (item.review_reason || item.result?.grading_status === "manual_review_required") return "review";
  if (item.result?.grading_status === "subjective_pending") return "essay";
  if (item.result?.grading_status === "completed" && item.result.total_score != null) return "final";
  if (item.status === "completed" && !item.result) return "review";
  return "processing";
}

const labels = {
  identify: "학생 확인", archived: "이전 답안", retry: "다시 처리", file: "파일 다시 선택", duplicate: "이미 접수",
  review: "답안 확인", essay: "점수 입력", final: "확정", processing: "채점 중",
};
const score = (value?: number | null) => value == null ? "—" : String(value);

export default function OmrBatchResults({ batch, examTitle, onRefresh, onDirtyChange, onPickFiles, revalidate = false }: {
  batch: OmrUploadBatchSummary;
  examTitle: string;
  onRefresh?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onPickFiles: () => void;
  revalidate?: boolean;
}) {
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [expanded, setExpanded] = useState<{ itemId: string; enrollmentId: number; submissionId: number }>();
  const [reviewId, setReviewId] = useState<number>();
  const [keyOpen, setKeyOpen] = useState(false);
  const [enrollmentId, setEnrollmentId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = useRef(false);
  const confirm = useConfirm();
  const rows = (batch.items ?? []).map(item => ({ item, state: rowState(item) }));
  const exceptions = rows.filter(({ state }) => !["final", "processing", "archived", "duplicate"].includes(state));
  const final = rows.filter(({ state }) => state === "final").length;
  const processing = rows.filter(({ state }) => state === "processing").length;
  const current = rows.find(({ item }) => item.id === expanded?.itemId);
  const mappingChanged = expanded != null && (
    current?.item.result?.enrollment_id !== expanded.enrollmentId
    || (current.item.submission_id ?? current.item.existing_submission_id) !== expanded.submissionId
  );
  const filtered = exceptionsOnly && exceptions.length > 0 && (!expanded || current?.state === "essay");
  useEffect(() => {
    if (!mappingChanged) return;
    setExpanded(undefined);
    setError("학생 연결이나 답안지가 바뀌어 입력을 중단했습니다. 새로고침 후 확인해 주세요.");
    dirty.current = false;
    onDirtyChange?.(false);
  }, [mappingChanged, onDirtyChange]);

  const changeDirty = (value: boolean) => {
    dirty.current = value;
    onDirtyChange?.(value);
  };
  const canLeave = async () => {
    if (dirty.current && !await confirm({
      title: "저장하지 않은 점수가 있습니다", message: "입력을 버리고 이동할까요?", confirmText: "입력 버리기",
    })) return false;
    changeDirty(false);
    return true;
  };
  const refresh = async (retryOrdinal?: number) => {
    const generation = asyncStatusStore.getSessionGeneration();
    const tenant = getTenantCodeForApiRequest();
    setBusy(true);
    setError("");
    try {
      const updated = retryOrdinal == null ? await fetchOmrUploadBatchApi(batch.id)
        : await retryOmrUploadBatchApi(batch.id, [retryOrdinal]);
      if (generation !== asyncStatusStore.getSessionGeneration() || tenant !== getTenantCodeForApiRequest()) return;
      if (updated.id !== batch.id || updated.exam_id !== batch.exam_id || updated.session_id !== batch.session_id) {
        throw new Error("Batch mismatch");
      }
      asyncStatusStore.upsertOmrBatch(updated, { awaitCompletionClaim: updated.terminal && !updated.completion_notice_claimed });
      onRefresh?.();
      return true;
    } catch {
      setError(retryOrdinal == null
        ? "최신 채점 결과를 불러오지 못했습니다. 새로고침해 주세요."
        : "다시 처리하지 못했습니다. 새로고침 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  // The workbox polls active scans. Re-read finished scans on reopen, including
  // a correction made from a different screen or by another staff member.
  const refreshOnMount = useRef(revalidate && batch.terminal);
  useEffect(() => {
    if (refreshOnMount.current) void refreshRef.current();
    refreshOnMount.current = false;
  }, []);

  const saved = async () => {
    if (dirty.current && !await canLeave()) return;
    if (!await refresh()) throw new Error("최신 채점 결과를 불러오지 못했습니다.");
    changeDirty(false);
    setExpanded(undefined);
    setExceptionsOnly(false);
  };

  return (
    <section aria-label="OMR 채점 결과" className={styles.results}>
      <header className={styles.header}>
        <h3>채점 결과</h3>
        <span role="status">확정 {final}/{batch.total_count}장{processing > 0 && ` · 채점 중 ${processing}장`}</span>
        <Button type="button" intent="ghost" size="sm" disabled={busy} onClick={() => void refresh()}>새로고침</Button>
      </header>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {exceptions.length > 0 && (
        <button className={styles.filter} type="button" aria-pressed={filtered}
          onClick={() => setExceptionsOnly(!filtered)}>
          {filtered ? "전체 보기" : `확인 필요 ${exceptions.length}장만 보기`}
        </button>
      )}
      <div className={styles.columns} aria-hidden="true">
        <span>학생</span><span>객관식</span><span>서술형</span><span>총점</span><span>채점 상태</span>
      </div>
      <ol className={styles.list}>
        {(filtered ? exceptions : rows).map(({ item, state }) => {
          const result = state === "identify" || state === "archived" ? null : item.result;
          const showScores = state === "final" || state === "essay";
          const isOpen = !mappingChanged && expanded?.itemId === item.id;
          const submissionId = item.submission_id ?? item.existing_submission_id;
          const action = state === "final" && item.status === "duplicate" ? "기존 점수"
            : state === "duplicate" && submissionId ? "기존 답안 보기"
            : state === "review" && item.review_reason === "answer_key" ? "정답표 확인"
            : state === "review" && item.review_reason === "sheet" ? "문항 확인"
            : state === "essay" && isOpen ? "입력 닫기"
            : state === "essay" && result?.missing_scores?.length ? `${result.missing_scores.length}칸 입력`
            : labels[state];
          const name = result?.student_name || `${item.ordinal}번 답안지`;
          const act = async () => {
            if (!await canLeave()) return;
            setExpanded(undefined);
            if (state === "file") onPickFiles();
            else if (state === "retry") await refresh(item.ordinal);
            else if (state === "review" && ["answer_key", "sheet"].includes(item.review_reason ?? "")) setKeyOpen(true);
            else if (state === "essay" && result?.enrollment_id) {
              if (result.missing_scores?.length && result.expected_version && submissionId) {
                if (!isOpen) setExpanded({ itemId: item.id, enrollmentId: result.enrollment_id, submissionId });
              } else setEnrollmentId(result.enrollment_id);
            } else if (submissionId) setReviewId(submissionId);
          };
          return (
            <li key={item.id} aria-label={`${item.ordinal}번 답안지`} data-state={state}>
              <div className={styles.row}>
                <strong>{result?.student_name && <small>{item.ordinal}</small>}{name}</strong>
                <span><small>객관식</small>{score(showScores ? result?.objective_score : null)}</span>
                <span><small>서술형</small>{score(showScores ? result?.subjective_score : null)}
                  {state === "essay" && result?.subjective_score != null && <em>일부</em>}
                </span>
                <span className={styles.total}><small>총점</small>{state === "final"
                  ? `${result?.total_score}${result?.max_score == null ? "" : ` / ${result.max_score}`}`
                  : state === "essay" ? "미확정" : "—"}</span>
                <div className={styles.action}>
                  {state === "final" || state === "processing" || state === "archived"
                    || (!submissionId && state !== "file") ? action : (
                    <Button type="button" size="sm" intent="secondary" disabled={busy}
                      aria-label={`${name} ${action}`} onClick={() => void act()}>{action}</Button>
                  )}
                </div>
              </div>
              {item.failure_message && <p className={styles.error}>{item.failure_message}</p>}
              {isOpen && result && submissionId && (
                <OmrMissingScores examId={batch.exam_id} submissionId={submissionId}
                  result={result} onSaved={saved} onDirtyChange={changeDirty} />
              )}
            </li>
          );
        })}
      </ol>
      <Suspense fallback={<p role="status">답안지를 여는 중…</p>}>
        {keyOpen && <OmrAnswerKey examId={batch.exam_id} onClose={() => { setKeyOpen(false); void refresh(); }} />}
        {reviewId != null && <Review examId={batch.exam_id} sessionId={batch.session_id ?? undefined}
          examTitle={examTitle} initialSubmissionId={reviewId}
          open exactInitialSelection onClose={() => { setReviewId(undefined); void refresh(); }} />}
        {enrollmentId != null && <OmrGradeSheetDialog examId={batch.exam_id} enrollmentId={enrollmentId}
          onClose={() => { setEnrollmentId(undefined); void refresh(); }} />}
      </Suspense>
    </section>
  );
}
