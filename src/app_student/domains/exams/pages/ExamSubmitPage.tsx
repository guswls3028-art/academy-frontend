// src/app_student/domains/exams/pages/ExamSubmitPage.tsx
/**
 * 시험 답안 입력 페이지 — 문항별 1, 2, 3, 4, 5 입력 후 제출
 */
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import StudentPhotoInput from "../photo/StudentPhotoInput";
import { examEntrySession, entrySessionSearch } from "../public/examEntrySession";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/shared/ui/confirm";
import { workbookFormat, workbookProblem } from "@/shared/scoring/workbookAnswer";
import { WorkbookAnswerField } from "@/shared/ui/assessment/WorkbookAnswerField";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import EmptyState from "@student/layout/EmptyState";
import { useStudentExam } from "@student/domains/exams/hooks/useStudentExams";
import {
  fetchStudentExamQuestions,
  submitStudentExamAnswers,
} from "@student/domains/exams/api/exams.api";
import { useAuthContext } from "@/auth/context/AuthContext";
import { resolveTenantCodeString } from "@/shared/tenant";
import { useTrackedTask } from "@/shared/productAnalytics";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { essayIndexFromBoundary, examQuestionLabel } from "@/shared/scoring/examQuestionNumber";
import { studentExamQueryKeys } from "../queryKeys";
import {
  getLocalItem,
  getTenantUserLocalKey,
  removeLocalItem,
  setLocalItem,
} from "@/shared/utils/safeLocalStorage";
import styles from "./ExamSubmitPage.module.css";
import {
  clearPendingExamSubmission, ExamSubmissionStorageError, PendingExamSubmissionConflict,
  prepareExamSubmission, preserveExamAnswerDraft, readPendingExamSubmission, sameExamAnswers,
  type PendingExamSubmission,
} from "../api/pendingExamSubmission";

function readAnswerDraft(
  draftKey: string | null,
  previousDraftKey: string | null,
): Record<number, string> {
  if (!draftKey) return {};
  const pending = readPendingExamSubmission(draftKey);
  try {
    let stored = getLocalItem(draftKey);
    if (!stored && previousDraftKey) {
      stored = getLocalItem(previousDraftKey);
      if (stored) {
        setLocalItem(draftKey, stored);
        if (getLocalItem(draftKey) === stored) removeLocalItem(previousDraftKey);
      }
    }
    const parsed: unknown = JSON.parse(stored ?? "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<number, string>
      : pending ? Object.fromEntries(pending.answers.map((answer) => [answer.exam_question_id, answer.answer])) : {};
  } catch {
    return {};
  }
}

export default function ExamSubmitPage() {
  const { examId } = useParams();
  const [entryParams] = useSearchParams();
  const entrySessionId = examEntrySession(entryParams.get("entry_session_id"));
  const safeId = Number(examId);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const runTrackedTask = useTrackedTask();
  const { user } = useAuthContext();
  const isParent = user?.tenantRole === "parent";
  const tenantCode = resolveTenantCodeString();

  const examQ = useStudentExam(Number.isFinite(safeId) ? safeId : undefined);
  const questionsQ = useQuery({
    queryKey: studentExamQueryKeys.questions(tenantCode, safeId),
    queryFn: () => fetchStudentExamQuestions(safeId),
    enabled: Number.isFinite(safeId) && examQ.isSuccess && examQ.data.online_allowed !== false,
  });
  const questions = useMemo(() => questionsQ.data ?? [], [questionsQ.data]);
  const workbook = useMemo(() => new Map(questions.flatMap(question => {
    const spec = workbookFormat(question.answer_format);
    return spec ? [[question.id, spec] as const] : [];
  })), [questions]);
  const essayIndexes = useMemo(() => {
    const indexes = new Map<number, number>();
    [...questions].sort((a, b) => a.number - b.number).forEach((question) => {
      const exam = examQ.data;
      const isEssay = question.question_kind === "essay" || (
        question.question_kind == null && essayIndexFromBoundary(
          question.number, exam?.grading_mode, exam?.choice_question_count,
        ) != null
      );
      if (isEssay) indexes.set(question.id, indexes.size + 1);
    });
    return indexes;
  }, [questions, examQ.data]);
  const questionLabel = (question: (typeof questions)[number]) => examQuestionLabel(
    question.number, examQ.data?.essay_numbering, essayIndexes.get(question.id),
  );
  const loadingQuestions = questionsQ.isLoading;

  const selectedStudentId = isParent ? getParentStudentId() : null;
  const draftKey = isParent
    ? selectedStudentId == null ? null : getTenantUserLocalKey(
        `exam-draft:${safeId}:student:${selectedStudentId ?? "unselected"}`,
        user?.id,
      )
    : getTenantUserLocalKey(`exam-draft:${safeId}`, user?.id);
  const previousDraftKey = !isParent && tenantCode && user?.id
    ? `exam_draft_${tenantCode}_${user.id}_${safeId}`
    : null;

  const [answers, setAnswers] = useState<Record<number, string>>(
    () => readAnswerDraft(draftKey, previousDraftKey),
  );
  const loadedDraftKeyRef = useRef(draftKey);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [pendingSubmission, setPendingSubmission] = useState(() => readPendingExamSubmission(draftKey));
  const submissionController = useRef<AbortController | null>(null);
  const requestScope = useRef({ active: true, key: draftKey });
  useEffect(() => {
    const scope = { active: true, key: draftKey };
    requestScope.current = scope;
    return () => { scope.active = false; submissionController.current?.abort(); };
  }, [draftKey]);
  const [invalidEntrySession, setInvalidEntrySession] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answeredCount = questions.filter((q) => (answers[q.id] ?? "").trim() !== "").length;
  const totalQuestions = questions.length;
  const progressPct = totalQuestions > 0
    ? clampPercent(Math.round((answeredCount / totalQuestions) * 100))
    : 0;
  const isComplete = totalQuestions > 0 && answeredCount === totalQuestions;
  const normalizedDraft = (draft: Record<number, string>) => Object.entries(draft)
    .filter(([, answer]) => String(answer).trim() !== "")
    .map(([id, value]) => {
      const question = questions.find((row) => row.id === Number(id));
      const answer = String(value).trim();
      return { exam_question_id: Number(id), answer: question?.answer_format === "integer_0_999"
        ? normalizeNumericShortAnswer(answer) ?? answer : answer };
    });
  const differentPendingAnswers = !!pendingSubmission
    && !sameExamAnswers(normalizedDraft(answers), pendingSubmission.answers);
  const differentPendingSession = !!pendingSubmission && entrySessionId !== pendingSubmission.entry_session_id;
  const recoveryLabel = differentPendingAnswers ? "먼저 제출한 답안 확인" : "같은 제출 다시 확인";
  const recoveryNotice = differentPendingSession
    ? "이 화면과 다른 진입 경로에서 보낸 답안이 있습니다. 다시 확인하면 처음 제출한 요청의 차시와 답안을 유지합니다."
    : differentPendingAnswers
    ? "다른 화면에서 먼저 제출한 답안이 있습니다. 아래 답안은 이 화면에 보관한 내용이며 아직 제출하지 않았습니다. 먼저 제출한 답안의 결과를 확인해 주세요."
    : "이전에 보낸 답안의 처리 결과를 확인하고 있습니다. 아래 버튼으로 같은 제출을 다시 확인해 주세요. 답안이 접수됐다면 기존 결과로 이동합니다.";

  const clearMatchingAnswerDraft = (key: string | null, attempt: PendingExamSubmission) => {
    if (!key) return;
    try {
      const stored: unknown = JSON.parse(getLocalItem(key) ?? "null");
      if (stored && typeof stored === "object" && !Array.isArray(stored)
        && sameExamAnswers(normalizedDraft(stored as Record<number, string>), attempt.answers)) removeLocalItem(key);
    } catch { /* Preserve any draft whose identity cannot be established. */ }
  };

  // Save draft to localStorage on answer change
  const updateAnswers = useCallback(
    (updater: (prev: Record<number, string>) => Record<number, string>) => {
      setAnswers((prev) => {
        const next = updater(prev);
        if (draftKey) setLocalItem(draftKey, JSON.stringify(next));
        return next;
      });
    },
    [draftKey],
  );

  // Auth/tenant may resolve after the protected route starts rendering. When the
  // identity boundary changes, never carry the prior account's in-memory answers.
  useEffect(() => {
    if (loadedDraftKeyRef.current === draftKey) return;
    loadedDraftKeyRef.current = draftKey;
    setAnswers(readAnswerDraft(draftKey, previousDraftKey));
    setPendingSubmission(readPendingExamSubmission(draftKey));
    setSubmitting(false);
    setError(null);
  }, [draftKey, previousDraftKey]);

  const performSubmit = async () => {
    const scope = requestScope.current;
    if (!Number.isFinite(safeId)) return;
    const questionById = new Map(questions.map((question) => [question.id, question]));
    const normalizedAnswers: Array<{ exam_question_id: number; answer: string }> = [];
    for (const [qIdText, rawAnswer] of Object.entries(pendingSubmission ? {} : answers)) {
      const answer = String(rawAnswer).trim();
      if (!answer) continue;
      const questionId = Number(qIdText);
      const question = questionById.get(questionId);
      if (!question) continue;
      const spec = workbook.get(questionId);
      const problem = spec && workbookProblem(spec, answer);
      if (problem) {
        setError(`${questionLabel(question)} ${problem}`);
        document.getElementById(`exam-answer-${questionId}`)?.querySelector("textarea")?.focus();
        return;
      }
      if (question.answer_format === "integer_0_999") {
        const numericAnswer = normalizeNumericShortAnswer(answer);
        if (numericAnswer === null) {
          setError(`${questionLabel(question)} 답은 0~999 사이의 정수로 입력해 주세요.`);
          return;
        }
        normalizedAnswers.push({ exam_question_id: questionId, answer: numericAnswer });
        continue;
      }
      normalizedAnswers.push({ exam_question_id: questionId, answer });
    }
    const payload = pendingSubmission ?? {
      answers: normalizedAnswers,
      ...(entrySessionId ? { entry_session_id: entrySessionId } : {}),
      expected_attempt_count: examQ.data?.attempt_count ?? 0,
    };
    if (payload.answers.length === 0) {
      setError("최소 한 문항의 답을 입력하세요.");
      return;
    }
    const unanswered = questions.length - payload.answers.length;
    const confirmMsg = unanswered > 0
      ? `${unanswered}개 문항이 미입력 상태입니다. 제출하시겠습니까?`
      : "답안을 제출하시겠습니까? 제출 후에는 수정할 수 없습니다.";
    const ok = pendingSubmission || await confirm({ title: "제출 확인", message: confirmMsg, danger: false, confirmText: "제출" });
    if (!ok || !scope.active) return;
    setError(null);
    setSubmitting(true);
    let attempt: PendingExamSubmission | null = null;
    let retryingPending = !!pendingSubmission;
    const controller = new AbortController();
    submissionController.current = controller;
    try {
      if (differentPendingAnswers) preserveExamAnswerDraft(draftKey, answers);
      const prepared = pendingSubmission ? { attempt: pendingSubmission, existing: true }
        : prepareExamSubmission(draftKey, payload);
      attempt = prepared.attempt;
      retryingPending = prepared.existing;
      setPendingSubmission(attempt);
      const submittedAttempt = attempt;
      await runTrackedTask(
        "exams.submit",
        () => submitStudentExamAnswers(safeId, submittedAttempt, { signal: controller.signal, studentId: selectedStudentId }),
      );
      if (!scope.active) return;
      const cleared = clearPendingExamSubmission(draftKey, attempt.client_request_id);
      setPendingSubmission(null);
      // A delayed response from this tab must not erase a newer attempt draft.
      if (cleared) {
        clearMatchingAnswerDraft(draftKey, attempt);
        clearMatchingAnswerDraft(previousDraftKey, attempt);
      }
      qc.invalidateQueries({ queryKey: studentExamQueryKeys.root });
      qc.invalidateQueries({ queryKey: studentExamQueryKeys.gradesRoot });
      qc.invalidateQueries({ queryKey: studentExamQueryKeys.dashboard });
      navigate(`/student/exams/${safeId}/result`, { replace: true });
    } catch (e: unknown) {
      if (!scope.active) return;
      if (e instanceof PendingExamSubmissionConflict) {
        setPendingSubmission(e.pending);
        try {
          preserveExamAnswerDraft(draftKey, answers);
          setError(e.message);
        } catch (storageError) {
          setError((storageError as Error).message);
        }
        return;
      }
      if (e instanceof ExamSubmissionStorageError) {
        setError(e.message);
        return;
      }
      const response = (e as { response?: { status?: number; data?: { detail?: string; code?: string } } } | null)?.response;
      const code = response?.data?.code;
      setInvalidEntrySession(code === "invalid_entry_session");
      // Attempt-count rejection proves this UUID was never admitted, even on
      // retry. Other ambiguous requests retain their UUID through readiness errors.
      // Release only the matching request identity; keep the user's answer draft.
      if (attempt && (!retryingPending || code === "online_attempt_changed" || code === "invalid_entry_session") && response?.status && response.status < 500
        && code !== "online_request_conflict" && code !== "online_submission_processing") {
        clearPendingExamSubmission(draftKey, attempt.client_request_id);
        setPendingSubmission(null);
      }
      if (code === "exam_in_person_only") {
        setError("이번 응시는 현장에서 진행합니다. 작성한 답안은 이 기기에 유지됩니다.");
        await qc.invalidateQueries({ queryKey: studentExamQueryKeys.root });
        return;
      }
      if (code === "online_attempt_changed") {
        await qc.invalidateQueries({ queryKey: studentExamQueryKeys.root });
        navigate(`/student/exams/${safeId}/result`, { replace: true });
        return;
      }
      setError(response?.data?.detail ?? "제출 결과를 확인하지 못했습니다. 답안은 유지했습니다. 같은 제출을 다시 확인해 주세요.");
    } finally {
      if (submissionController.current === controller) submissionController.current = null;
      if (scope.active) setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    try { await performSubmit(); } finally { submittingRef.current = false; }
  };

  if (!Number.isFinite(safeId)) {
    return (
      <StudentPageShell title="시험 입력" description="잘못된 접근입니다.">
        <EmptyState title="잘못된 주소입니다." />
      </StudentPageShell>
    );
  }

  if (examQ.isLoading) {
    return (
      <StudentPageShell title="시험 입력">
        <div className={styles.loadingStack}>
          <div className={`stu-skel ${styles.loadingTitle}`} />
          <div className={`stu-skel ${styles.loadingTrack}`} />
          <div className={`stu-skel ${styles.loadingQuestion}`} />
          <div className={`stu-skel ${styles.loadingQuestion}`} />
          <div className={`stu-skel ${styles.loadingQuestion}`} />
        </div>
      </StudentPageShell>
    );
  }

  const questionError = questionsQ.error as { response?: { data?: { code?: string } } } | null;
  const inPerson = examQ.data?.online_allowed === false || questionError?.response?.data?.code === "exam_in_person_only";
  if (pendingSubmission && (inPerson || examQ.isError || !examQ.data || questionsQ.isError || (!loadingQuestions && questions.length === 0))) {
    return <StudentPageShell title="제출 확인" description="이전에 보낸 답안의 처리 결과를 확인합니다.">
      {error && <p role="alert">{error}</p>}
      {(differentPendingAnswers || differentPendingSession) && <p role="status">{recoveryNotice}</p>}
      <p>시험 시간이 끝났거나 연결이 끊겨도 이전 제출을 확인할 수 있습니다. 새 응시를 만들지 않습니다.</p>
      <div className={styles.recoveryActions}>
        <button type="button" className="stu-btn stu-btn--primary" disabled={submitting} onClick={handleSubmit}>
          {submitting ? "제출 확인 중…" : recoveryLabel}
        </button>
        <Link to={`/student/exams/${safeId}/result`} className="stu-cta-link">결과 보기</Link>
      </div>
    </StudentPageShell>;
  }

  if (examQ.isError || !examQ.data) {
    return (
      <StudentPageShell title="시험 입력" description="시험 정보를 불러올 수 없습니다.">
        <EmptyState
          title="시험 정보를 불러오지 못했습니다."
          description="잠시 후 다시 시도해 주세요."
          onRetry={() => examQ.refetch()}
        />
      </StudentPageShell>
    );
  }

  const exam = examQ.data;

  if (inPerson) {
    return (
      <StudentPageShell title={exam.title}>
        <EmptyState
          title="이번 응시는 현장에서 진행합니다"
          description="선생님이 온라인 응시를 허용한 뒤 다시 확인해 주세요."
          onRetry={async () => {
            const updated = await examQ.refetch();
            if (updated.isSuccess && updated.data.online_allowed !== false) {
              setError("");
              await questionsQ.refetch();
            }
          }}
        />
        <div className={styles.emptyActionPad}>
          <Link to={`/student/exams/${safeId}${entrySessionSearch(entrySessionId)}`} className="stu-cta-link">시험 정보 보기</Link>
        </div>
      </StudentPageShell>
    );
  }

  // Already submitted guard: prevent direct URL access after submission
  const hasResult = exam.status === "done" || exam.has_result;
  const canRetake = exam.allow_retake && (exam.attempt_count ?? 0) < (exam.max_attempts ?? 1);
  if (hasResult && !canRetake && !pendingSubmission) {
    return (
      <StudentPageShell title={exam.title} description="이미 제출된 시험입니다.">
        <EmptyState
          title="이미 제출된 시험입니다"
          description="결과 페이지에서 확인하세요."
        />
        <div className={styles.emptyActionPad}>
          <Link to={`/student/exams/${safeId}/result`} className="stu-cta-link">
            결과 보기
          </Link>
        </div>
      </StudentPageShell>
    );
  }

  // Closed exam guard: prevent submission after close_at
  const isClosed = exam.close_at
    ? new Date(exam.close_at) < new Date()
    : false;

  if (isClosed && !pendingSubmission) {
    return (
      <StudentPageShell title={exam.title} description="시험이 마감되었습니다.">
        <EmptyState
          title="시험이 마감되었습니다"
          description="마감 시간이 지나 더 이상 답안을 제출할 수 없습니다."
        />
        <div className={styles.emptyActionPad}>
          <Link to={`/student/exams/${safeId}${entrySessionSearch(entrySessionId)}`} className="stu-cta-link">
            시험 상세로 돌아가기
          </Link>
        </div>
      </StudentPageShell>
    );
  }

  return (
    <StudentPageShell
      title={exam.title}
      description="문항별 답을 입력한 뒤 제출하세요."
      descriptionMode="help"
      actions={
        <Link
          to={`/student/exams/${safeId}${entrySessionSearch(entrySessionId)}`}
          className={`stu-cta-link ${styles.backAction}`}
        >
          뒤로
        </Link>
      }
    >
      <div className={styles.pageStack}>
        {pendingSubmission && <div className={styles.recoveryNotice} role="status">
          {recoveryNotice}
          {differentPendingAnswers && <details><summary>먼저 제출한 답안 보기</summary>
            <ul>{pendingSubmission.answers.map((row) => <li key={row.exam_question_id}>
              {questions.find((question) => question.id === row.exam_question_id)?.number ?? row.exam_question_id}번: {row.answer}
            </li>)}</ul>
          </details>}
        </div>}
        {loadingQuestions && (
          <div className={styles.loadingStack}>
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className={`stu-skel ${styles.loadingQuestion}`} />
            ))}
          </div>
        )}

        {(error || questionsQ.isError) && (
          <div
            role="alert"
            className={styles.alert}
          >
            {error ?? "문항을 불러오지 못했습니다."}
            {invalidEntrySession && <Link to="/student/sessions">차시를 다시 선택하기</Link>}
          </div>
        )}

        {!loadingQuestions && !questionsQ.isError && questions.length === 0 && !error && (
          <EmptyState title="문항이 없습니다." />
        )}

        {!loadingQuestions && questions.length > 0 && (
          <>
            {workbook.size > 0 && <p className="stu-muted">
              워크북은 OMR 사진 대신 직접 답을 입력하세요. 문항의 모든 칸과 순서가 맞아야 점수를 받습니다.
            </p>}
            {!workbook.size && !isParent && !questionsQ.isError && !pendingSubmission && !!draftKey && (
              <StudentPhotoInput
                key={`${draftKey}:${exam.attempt_count ?? 0}:${questions.map(q => q.id).join(",")}`}
                examId={safeId} questions={questions} answers={answers} disabled={submitting}
                onApply={readings => updateAnswers(previous => {
                  const next = { ...previous };
                  for (const { id, answer } of readings) {
                    if (answer && !next[id]?.trim()) next[id] = answer;
                  }
                  return next;
                })}
              />
            )}
            {/* Progress indicator */}
            <div className={styles.progressStack}>
              <div className={styles.progressHeader}>
                <span className={styles.progressLabel}>입력 진행</span>
                <span className={styles.progressValue} data-complete={isComplete}>
                  {answeredCount}/{totalQuestions}문항 ({progressPct}%)
                </span>
              </div>
              <svg
                className={styles.progressBar}
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <rect width="100" height="6" rx="3" fill="var(--stu-surface-soft)" />
                <rect
                  className={styles.progressFill}
                  width={progressPct}
                  height="6"
                  rx="3"
                  fill={isComplete ? "var(--stu-success)" : "var(--stu-primary)"}
                />
              </svg>
            </div>

            <div className="stu-section">
              <div className={`stu-section-header ${styles.sectionHeader}`}>
                문항별 답 입력 ({questions.length}문항)
              </div>
              <div className={styles.answerList}>
                {questions.map((q) => (
                  <div
                    key={q.id}
                    id={`exam-answer-${q.id}`}
                    className={styles.answerRow}
                    data-essay={workbook.has(q.id) || (q.question_kind === "essay" && q.answer_format !== "integer_0_999")}
                  >
                    <span className={styles.questionNumber}>
                      {questionLabel(q)}
                    </span>
                    <span className={`stu-muted ${styles.scoreLabel}`}>
                      배점 {q.score}
                    </span>
                    {workbook.has(q.id) ? (
                      <WorkbookAnswerField
                        spec={workbook.get(q.id)!}
                        label={`${questionLabel(q)} 답`}
                        disabled={submitting || !!pendingSubmission}
                        value={answers[q.id] ?? ""}
                        onChange={value => {
                          setError(null);
                          updateAnswers(prev => ({ ...prev, [q.id]: value }));
                        }}
                      />
                    ) : q.question_kind === "essay" && q.answer_format !== "integer_0_999" ? (
                      <textarea
                        disabled={submitting || !!pendingSubmission}
                        className={`stu-input ${styles.essayInput}`}
                        value={answers[q.id] ?? ""}
                        onChange={(e) => updateAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        placeholder="풀이와 답을 입력하세요."
                        rows={4}
                        maxLength={4000}
                        aria-label={`${questionLabel(q)} 답`}
                      />
                    ) : <input
                      disabled={submitting || !!pendingSubmission}
                      className={`stu-input ${styles.answerInput}`}
                      type="text"
                      inputMode={q.answer_format === "integer_0_999" ? "numeric" : "text"}
                      pattern={q.answer_format === "integer_0_999" ? "[0-9]*" : undefined}
                      value={answers[q.id] ?? ""}
                      onChange={(e) => {
                        const val = q.answer_format === "integer_0_999"
                          ? e.target.value.replace(/\D/g, "").slice(0, 3)
                          : e.target.value;
                        updateAnswers((prev) => ({
                          ...prev,
                          [q.id]: val,
                        }));
                      }}
                      placeholder={q.answer_format === "integer_0_999" ? "0~999" : "1~5, O/X, 단답"}
                      maxLength={q.answer_format === "integer_0_999" ? 3 : 20}
                      aria-label={`${questionLabel(q)} 답`}
                    />}
                  </div>
                ))}
              </div>
            </div>

            <div className="stu-sticky-submit">
              <button
                type="button"
                className={`stu-btn stu-btn--primary stu-btn--lg ${styles.submitButton}`}
                onClick={handleSubmit}
                disabled={submitting}
              >
                {submitting ? "제출 확인 중…" : pendingSubmission ? recoveryLabel : "제출하기"}
              </button>
            </div>
          </>
        )}
      </div>
    </StudentPageShell>
  );
}

function clampPercent(value: number) {
  return Math.min(100, Math.max(0, value));
}

function normalizeNumericShortAnswer(value: string): string | null {
  const text = value.trim();
  if (!/^[0-9]{1,3}$/.test(text)) return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 0 || number > 999) return null;
  return String(number);
}
