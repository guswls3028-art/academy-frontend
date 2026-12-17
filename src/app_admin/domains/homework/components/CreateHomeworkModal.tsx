// PATH: src/app_admin/domains/homework/components/CreateHomeworkModal.tsx
// ------------------------------------------------------------
// 과제 생성 모달 — 일괄 생성(bulk) 지원
// 신규: 행 기반 폼으로 여러 과제를 한 번에 생성
// 불러오기(템플릿): 기존 템플릿 import 유지
// 불러오기(다른 차시): 다른 강의/차시에서 과제 복사
// 대상자 자동 등록
// ------------------------------------------------------------
/* eslint-disable no-restricted-syntax */
// R-11 legacy baseline: existing inline styles stay frozen; new styles use className/DS tokens.

import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import api from "@/shared/api/axios";
import { AssessmentNumberInput } from "@/shared/ui/assessment/AssessmentNumberInput";
import { parseAssessmentNumber } from "@/shared/ui/assessment/parseAssessmentNumber";
import { AdminModal, ModalHeader, ModalBody, ModalFooter, MODAL_WIDTH } from "@/shared/ui/modal";
import { Badge, Button } from "@/shared/ui/ds";
import LectureChipLabel from "@/shared/ui/chips/LectureChipLabel";
import { SessionBlockView } from "@/shared/ui/session-block";
import { fetchHomeworkTemplatesWithUsage, type HomeworkTemplateWithUsage } from "../api/adminHomework";
import { fetchActiveSessionEnrollments } from "../api/sessionEnrollments";
import { putHomeworkAssignments } from "../api/homeworkAssignments";
import SessionItemBrowser, { type SelectedHomeworkItem } from "@/shared/ui/assessment/SessionItemBrowser";
import { feedback } from "@/shared/ui/feedback/feedback";

type Props = {
  open: boolean;
  onClose: () => void;
  sessionId: number;
  onCreated: (newId: number) => void;
};

type Stage = "choose" | "new" | "import" | "copy";

type CutlineMode = "PERCENT" | "COUNT";
type GradingMode = "SCORE" | "COMPLETION";

type BulkRow = {
  key: number;
  title: string;
  gradingMode: GradingMode;
  maxScore: string;
  cutline: string;
  dueDate: string;
};

function getDefaultDueDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

let rowKeyCounter = 0;
function makeRow(): BulkRow {
  return {
    key: ++rowKeyCounter,
    title: "",
    gradingMode: "SCORE",
    maxScore: "100",
    cutline: "80",
    dueDate: getDefaultDueDate(),
  };
}

function ImeSafeTitleInput({
  value,
  onCommit,
  index,
  autoFocus,
}: {
  value: string;
  onCommit: (value: string) => void;
  index: number;
  autoFocus: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const composingRef = useRef(false);

  useEffect(() => {
    if (!composingRef.current) setDraft(value);
  }, [value]);

  return (
    <input
      className="ds-input w-full"
      style={{ minHeight: 44, fontSize: 15, padding: "10px 12px", fontWeight: 650, letterSpacing: 0 }}
      value={draft}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(event) => {
        composingRef.current = false;
        const next = event.currentTarget.value;
        setDraft(next);
        onCommit(next);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (!composingRef.current) onCommit(next);
      }}
      onBlur={() => onCommit(draft)}
      placeholder={`예: ${index + 1}주차 전자기유도`}
      autoFocus={autoFocus}
      aria-label={`과제 ${index + 1} 제목`}
    />
  );
}

export default function CreateHomeworkModal({
  open,
  onClose,
  sessionId,
  onCreated,
}: Props) {
  const [stage, setStage] = useState<Stage>("choose");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // bulk rows for "new" stage
  const [rows, setRows] = useState<BulkRow[]>(() => [makeRow()]);
  const [cutlineMode, setCutlineMode] = useState<CutlineMode>("PERCENT");

  // import stage state — multi-select
  const [templates, setTemplates] = useState<HomeworkTemplateWithUsage[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<Set<number>>(new Set());
  const [keyword, setKeyword] = useState("");

  // 차시 수강생 수 — 자동 등록 미리 알리기 위해 모달 오픈 시 1회 조회
  const [enrollmentCount, setEnrollmentCount] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setStage("choose");
    setError(null);
    setSubmitting(false);
    setRows([makeRow()]);
    setCutlineMode("PERCENT");
    setTemplates([]);
    setTemplatesLoading(false);
    setSelectedTemplateIds(new Set());
    setKeyword("");
    setEnrollmentCount(null);
    if (sessionId > 0) {
      fetchActiveSessionEnrollments(sessionId)
        .then((list) => setEnrollmentCount(list.length))
        .catch(() => setEnrollmentCount(null));
    }
  }, [open, sessionId]);

  // Load templates for import stage
  useEffect(() => {
    if (!open || stage !== "import") return;
    let cancelled = false;
    setTemplatesLoading(true);
    setError(null);
    fetchHomeworkTemplatesWithUsage()
      .then((items) => {
        if (cancelled) return;
        setTemplates(items ?? []);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const err = e as { response?: { data?: { detail?: string } }; message?: string };
        setError(err?.response?.data?.detail ?? err?.message ?? "템플릿 목록을 불러오지 못했습니다.");
      })
      .finally(() => {
        if (cancelled) return;
        setTemplatesLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, stage]);

  /** 결과를 반환하도록 변경 — 호출 측이 N개 생성 시 단일 toast로 집계 */
  const autoEnroll = useCallback(async (homeworkId: number): Promise<{ enrolled: number; error?: string }> => {
    try {
      const enrollments = await fetchActiveSessionEnrollments(sessionId);
      const ids = enrollments.map((e) => e.enrollment);
      if (ids.length === 0) return { enrolled: 0 };
      await putHomeworkAssignments({ homeworkId, enrollment_ids: ids });
      return { enrolled: ids.length };
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } }; message?: string };
      return { enrolled: 0, error: err?.response?.data?.detail ?? err?.message ?? "자동 등록 실패" };
    }
  }, [sessionId]);

  // ── Bulk row helpers ──
  const [newRowFocusId, setNewRowFocusId] = useState<number | null>(null);
  const addRow = () => {
    const row = makeRow();
    setNewRowFocusId(row.key);
    setRows((prev) => [...prev, row]);
  };

  const removeRow = (key: number) =>
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.key !== key)));

  const updateRow = <K extends keyof Omit<BulkRow, "key">>(
    key: number,
    field: K,
    value: BulkRow[K],
  ) => {
    if (field === "cutline" || field === "maxScore" || field === "gradingMode") setError(null);
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  };

  const moveRow = (key: number, direction: "up" | "down") =>
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.key === key);
      if (idx < 0) return prev;
      const swap = direction === "up" ? idx - 1 : idx + 1;
      if (swap < 0 || swap >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });

  // ── Bulk submit ──
  const handleBulkSubmit = async () => {
    if (!sessionId) {
      setError("세션 정보가 없습니다.");
      return;
    }
    const validRows = rows.filter((r) => r.title.trim());
    if (validRows.length === 0) {
      setError("과제 제목을 하나 이상 입력하세요.");
      return;
    }
    setError(null);
    setSubmitting(true);

    const createdIds: number[] = [];
    const failed: string[] = [];

    const scoreRows = validRows.filter((row) => row.gradingMode === "SCORE");
    const invalidMaxRow = scoreRows.find((row) => {
      const value = parseAssessmentNumber(row.maxScore);
      return !Number.isFinite(value) || value < 1;
    });
    if (invalidMaxRow) {
      setSubmitting(false);
      setError(`'${invalidMaxRow.title.trim()}' 과제의 만점은 1 이상이어야 합니다.`);
      return;
    }
    const invalidCutlineRow = scoreRows.find((row) => {
      const value = parseAssessmentNumber(row.cutline);
      if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return true;
      if (cutlineMode === "PERCENT") return value > 100;
      return value > parseAssessmentNumber(row.maxScore);
    });
    if (invalidCutlineRow) {
      setSubmitting(false);
      const suffix = cutlineMode === "PERCENT"
        ? "0~100 사이의 정수여야 합니다."
        : `0~${Number(invalidCutlineRow.maxScore)}점 사이의 정수여야 합니다.`;
      setError(`'${invalidCutlineRow.title.trim()}' 과제의 커트라인은 ${suffix}`);
      return;
    }

    let enrollMaxPerHw = 0;
    let enrollErrorSample: string | null = null;

    for (const row of validRows) {
      try {
        const maxScore = parseAssessmentNumber(row.maxScore);
        const cutlineValue = parseAssessmentNumber(row.cutline);
        const res = await api.post("/homeworks/", {
          session_id: sessionId,
          title: row.title.trim(),
          grading_mode: row.gradingMode,
          ...(row.gradingMode === "SCORE"
            ? {
                max_score: maxScore,
                cutline_mode: cutlineMode,
                cutline_value: cutlineValue,
                round_unit_percent: 5,
              }
            : {}),
          meta: row.dueDate ? { due_date: row.dueDate } : undefined,
        });
        const newId = Number(res.data?.id ?? res.data?.homework_id ?? res.data?.pk);
        if (!Number.isFinite(newId) || newId <= 0) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newId);
        enrollMaxPerHw = Math.max(enrollMaxPerHw, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;

        createdIds.push(newId);
      } catch {
        failed.push(row.title.trim());
      }
    }

    setSubmitting(false);

    // onCreated 한 번만 호출 — 마지막 생성된 과제로 네비게이션
    if (createdIds.length > 0) {
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 제출 대상 자동 등록 실패 — 과제 상세에서 직접 등록하세요`
        : enrollMaxPerHw > 0
        ? ` · 수강생 ${enrollMaxPerHw}명 제출 대상 등록됨`
        : ` · 제출 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      const msg = `${createdIds.length}개 과제 생성 완료` +
        ` · 과제별 커트라인 저장됨` +
        (failed.length > 0 ? ` · ${failed.length}개 실패` : "") +
        enrollMsg;
      feedback.success(msg);
    }
    if (failed.length > 0 && createdIds.length === 0) {
      setError(`모든 과제 생성에 실패했습니다: ${failed.join(", ")}`);
      return;
    }
    onClose();
  };

  // ── Import submit (multi-template) ──
  const handleImportSubmit = async () => {
    if (!sessionId) {
      setError("세션 정보가 없습니다.");
      return;
    }
    if (selectedTemplateIds.size === 0) {
      setError("불러올 템플릿을 선택하세요.");
      return;
    }
    setError(null);
    setSubmitting(true);

    const selected = templates.filter((t) => selectedTemplateIds.has(t.id));
    const createdIds: number[] = [];
    const failedTitles: string[] = [];

    let enrollMaxPerHw = 0;
    let enrollErrorSample: string | null = null;

    for (const tpl of selected) {
      try {
        const res = await api.post("/homeworks/", {
          session_id: sessionId,
          title: tpl.title,
          template_homework_id: tpl.id,
        });
        const newId = Number(res.data?.id ?? res.data?.homework_id ?? res.data?.pk);
        if (!Number.isFinite(newId) || newId <= 0) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newId);
        enrollMaxPerHw = Math.max(enrollMaxPerHw, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;
        createdIds.push(newId);
      } catch {
        failedTitles.push(tpl.title);
      }
    }

    setSubmitting(false);

    if (createdIds.length > 0) {
      // onCreated 한 번만 호출 — 마지막 생성된 과제로 네비게이션
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 제출 대상 자동 등록 실패 — 과제 상세에서 직접 등록하세요`
        : enrollMaxPerHw > 0
        ? ` · 수강생 ${enrollMaxPerHw}명 제출 대상 등록됨`
        : ` · 제출 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      if (failedTitles.length === 0) {
        feedback.success(`${createdIds.length}개 과제 가져오기 완료${enrollMsg}`);
      } else {
        feedback.warning(`${createdIds.length}개 가져오기 완료, ${failedTitles.length}개 실패: ${failedTitles.join(", ")}${enrollMsg}`);
      }
      onClose();
    } else {
      setError(`과제 생성 실패: ${failedTitles.join(", ")}`);
    }
  };

  // ── Copy submit (from other session) ──
  const handleCopyHomeworks = async (items: SelectedHomeworkItem[]) => {
    if (!sessionId || items.length === 0) return;

    setError(null);
    setSubmitting(true);

    const createdIds: number[] = [];
    const failed: string[] = [];

    let enrollMaxPerHw = 0;
    let enrollErrorSample: string | null = null;

    for (const item of items) {
      try {
        const res = await api.post("/homeworks/", {
          session_id: sessionId,
          title: item.title,
          grading_mode: item.grading_mode,
          max_score: item.max_score,
          cutline_mode: item.cutline_mode,
          cutline_value: item.cutline_value,
          round_unit_percent: 5,
        });
        const newId = Number(res.data?.id ?? res.data?.homework_id ?? res.data?.pk);
        if (!Number.isFinite(newId) || newId <= 0) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newId);
        enrollMaxPerHw = Math.max(enrollMaxPerHw, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;
        createdIds.push(newId);
      } catch {
        failed.push(item.title);
      }
    }

    setSubmitting(false);

    // onCreated 한 번만 호출 — 마지막 생성된 과제로 네비게이션
    if (createdIds.length > 0) {
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 제출 대상 자동 등록 실패 — 과제 상세에서 직접 등록하세요`
        : enrollMaxPerHw > 0
        ? ` · 수강생 ${enrollMaxPerHw}명 제출 대상 등록됨`
        : ` · 제출 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      const msg = `${createdIds.length}개 과제 양식 복사 완료` +
        (failed.length > 0 ? ` · ${failed.length}개 실패` : "") +
        enrollMsg;
      feedback.success(msg);
    }
    if (failed.length > 0 && createdIds.length === 0) {
      setError(`모든 과제 복사에 실패했습니다: ${failed.join(", ")}`);
      return;
    }
    onClose();
  };

  const bulkDisabled = submitting || rows.every((r) => !r.title.trim());
  const importDisabled = submitting || selectedTemplateIds.size === 0;
  const filteredTemplates = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    const base = [...templates].sort((a, b) =>
      (b.last_used_date ?? "").localeCompare(a.last_used_date ?? "")
    );
    if (!k) return base;
    return base.filter((t) => (t.title ?? "").toLowerCase().includes(k));
  }, [templates, keyword]);

  if (!open) return null;

  const stageLabels: Record<Stage, string> = {
    choose: "과제 만들기",
    new: "처음부터 만들기",
    import: "이전 과제 가져오기",
    copy: "다른 차시에서 복사",
  };

  const headerTitle =
    stage === "choose" ? (
      stageLabels.choose
    ) : (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => { setError(null); setStage("choose"); }}
          disabled={submitting}
          className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
          aria-label="뒤로"
        >
          ←
        </button>
        <span>{stageLabels[stage]}</span>
      </div>
    );

  return (
    <AdminModal
      open
      onClose={onClose}
      type="action"
      width={stage === "copy" ? MODAL_WIDTH.wide : stage === "choose" ? MODAL_WIDTH.form : MODAL_WIDTH.default}
      closeDisabled={submitting}
      onEnterConfirm={
        stage === "new"
          ? (!bulkDisabled ? handleBulkSubmit : undefined)
          : stage === "import"
          ? (!importDisabled ? handleImportSubmit : undefined)
          : undefined
      }
    >
      <ModalHeader
        type="action"
        title={headerTitle}
        description={
          stage === "choose"
            ? "이 차시에 과제를 추가합니다. 수강생은 자동으로 등록돼요."
            : stage === "new"
            ? "한 번에 여러 개도 만들 수 있어요."
            : stage === "copy"
            ? "다른 차시의 양식만 가져옵니다. 원본과 별개로 관리돼요."
            : stage === "import"
            ? "과제 양식을 불러옵니다. 대상자와 채점 기준은 이 차시에서 따로 관리합니다."
            : undefined
        }
      />

      <ModalBody>
        <div className="modal-scroll-body modal-scroll-body--compact">
          {error && (
            <div role="alert" className="modal-hint modal-hint--block" style={{ color: "var(--color-error)", fontWeight: 700 }}>
              {error}
            </div>
          )}

          {/* 차시 수강생 0명 경고 — 자동 등록 거짓말 방지 */}
          {stage !== "choose" && enrollmentCount === 0 && (
            <div
              className="mb-3 flex items-start gap-2 rounded-lg border px-3 py-2.5"
              style={{
                borderColor: "color-mix(in srgb, var(--color-warning) 50%, var(--color-border-divider))",
                background: "color-mix(in srgb, var(--color-warning) 8%, var(--color-bg-surface))",
              }}
            >
              <span aria-hidden="true" style={{ fontSize: 16 }}>⚠</span>
              <div className="text-xs leading-relaxed">
                <strong>이 차시에 수강생이 없어요.</strong> 과제는 만들 수 있지만 수강생 자동 등록은 되지 않습니다.
              </div>
            </div>
          )}

          {/* ── Stage: choose ── */}
          {stage === "choose" && (
            <div className="modal-form-group">
              <div className="modal-section-label mb-3">어떻게 만들까요?</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <SessionBlockView
                  variant="n1"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="처음부터 만들기"
                  desc="제목, 만점, 커트라인, 기한 입력"
                  onClick={() => { setError(null); setRows([makeRow()]); setStage("new"); }}
                />
                <SessionBlockView
                  variant="supplement"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="이전 과제 가져오기"
                  desc="과제 양식 불러오기"
                  onClick={() => { setError(null); setKeyword(""); setSelectedTemplateIds(new Set()); setStage("import"); }}
                />
                <SessionBlockView
                  variant="n1"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="다른 차시에서 복사"
                  desc="양식만 복사 · 원본과 별개로 관리"
                  onClick={() => { setError(null); setStage("copy"); }}
                />
              </div>
            </div>
          )}

          {/* ── Stage: new (bulk form) ── */}
          {stage === "new" && (
            <div className="modal-form-group">
              <div className="mb-3 grid gap-1 rounded-lg border border-[color-mix(in_srgb,var(--color-brand-primary)_22%,var(--color-border-divider))] bg-[color-mix(in_srgb,var(--color-brand-primary)_6%,var(--color-bg-surface))] px-3 py-2.5">
                <strong className="text-sm text-[var(--color-text-primary)]">1. 과제 제목부터 입력하세요</strong>
                <span className="text-xs text-[var(--color-text-muted)]">제목을 입력하면 아래 과제 만들기 버튼이 활성화됩니다.</span>
              </div>
              {/* 점수형 과제의 커트라인 모드 — 값은 과제 행별로 입력 */}
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-border-divider)] bg-[var(--color-bg-surface-soft)] px-3 py-2.5">
                <span className="text-sm font-semibold text-[var(--color-text-primary)] shrink-0">
                  점수형 과제 기준
                </span>
                <div
                  className="inline-flex rounded-md border border-[var(--color-border-divider)] overflow-hidden"
                  role="group"
                  aria-label="커트라인 기준"
                >
                  <button
                    type="button"
                    onClick={() => { setError(null); setCutlineMode("PERCENT"); }}
                    aria-pressed={cutlineMode === "PERCENT"}
                    className={`px-3 py-1 text-xs font-semibold ${
                      cutlineMode === "PERCENT"
                        ? "bg-[var(--color-brand-primary)] text-[color:var(--color-brand-primary-contrast)]"
                        : "bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface-hover)]"
                    }`}
                  >
                    % (퍼센트)
                  </button>
                  <button
                    type="button"
                    onClick={() => { setError(null); setCutlineMode("COUNT"); }}
                    aria-pressed={cutlineMode === "COUNT"}
                    className={`px-3 py-1 text-xs font-semibold border-l border-[var(--color-border-divider)] ${
                      cutlineMode === "COUNT"
                        ? "bg-[var(--color-brand-primary)] text-[color:var(--color-brand-primary-contrast)]"
                        : "bg-transparent text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface-hover)]"
                    }`}
                  >
                    점 (점수)
                  </button>
                </div>
                <span className="text-xs text-[var(--color-text-muted)]">
                  통과형 과제는 통과(O)/미통과(X)만 기록합니다. 점수 합계에는 포함하지 않습니다.
                </span>
              </div>

              <div className="grid gap-2">
                {rows.map((row, idx) => (
                  <div
                    key={row.key}
                    className="rounded-lg border border-[var(--color-border-divider)] bg-[var(--color-bg-surface)] p-3"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--color-text-muted)]">
                        {idx + 1}번
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveRow(row.key, "up")}
                          disabled={idx === 0}
                          className="h-8 w-8 rounded border border-[var(--color-border-divider)] text-[var(--color-text-muted)] hover:text-[var(--color-brand-primary)] disabled:opacity-25 disabled:cursor-not-allowed"
                          aria-label={`${idx + 1}번 행 위로`}
                          title="위로"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => moveRow(row.key, "down")}
                          disabled={idx === rows.length - 1}
                          className="h-8 w-8 rounded border border-[var(--color-border-divider)] text-[var(--color-text-muted)] hover:text-[var(--color-brand-primary)] disabled:opacity-25 disabled:cursor-not-allowed"
                          aria-label={`${idx + 1}번 행 아래로`}
                          title="아래로"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRow(row.key)}
                          disabled={rows.length <= 1}
                          className="h-8 w-8 rounded border border-transparent text-lg leading-none text-[var(--color-text-muted)] hover:border-[var(--color-border-divider)] hover:text-[var(--color-error)] disabled:opacity-30 disabled:cursor-not-allowed"
                          aria-label={`${idx + 1}번 행 삭제`}
                          title="삭제"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <label className="mb-3 grid gap-1.5 text-xs font-semibold text-[var(--color-text-primary)]">
                      <span>과제 제목 <strong className="text-[var(--color-error)]">필수</strong></span>
                      <ImeSafeTitleInput
                        value={row.title}
                        onCommit={(next) => updateRow(row.key, "title", next)}
                        index={idx}
                        autoFocus={idx === 0 || row.key === newRowFocusId}
                      />
                    </label>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--color-text-muted)]">채점 방식</span>
                      <div
                        className="inline-flex overflow-hidden rounded-md border border-[var(--color-border-divider)]"
                        role="group"
                        aria-label={`과제 ${idx + 1} 채점 방식`}
                      >
                        <button
                          type="button"
                          className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                            row.gradingMode === "SCORE"
                              ? "bg-[var(--color-brand-primary)] text-[color:var(--color-brand-primary-contrast)]"
                              : "bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface-hover)]"
                          }`}
                          aria-pressed={row.gradingMode === "SCORE"}
                          onClick={() => updateRow(row.key, "gradingMode", "SCORE")}
                        >
                          점수형
                        </button>
                        <button
                          type="button"
                          className={`border-l border-[var(--color-border-divider)] px-3 py-1.5 text-xs font-semibold transition-colors ${
                            row.gradingMode === "COMPLETION"
                              ? "bg-[var(--color-brand-primary)] text-[color:var(--color-brand-primary-contrast)]"
                              : "bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface-hover)]"
                          }`}
                          aria-pressed={row.gradingMode === "COMPLETION"}
                          onClick={() => updateRow(row.key, "gradingMode", "COMPLETION")}
                        >
                          통과형 (O/X)
                        </button>
                      </div>
                    </div>
                    {row.gradingMode === "SCORE" ? (
                      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_150px]">
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        커트라인 ({cutlineMode === "PERCENT" ? "%" : "점"})
                        <AssessmentNumberInput
                          className="ds-input w-full"
                          value={row.cutline}
                          onChange={(e) => updateRow(row.key, "cutline", e.target.value)}
                          aria-label={`과제 ${idx + 1} 커트라인`}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        만점
                        <AssessmentNumberInput
                          className="ds-input w-full"
                          value={row.maxScore}
                          onChange={(e) => updateRow(row.key, "maxScore", e.target.value)}
                          aria-label={`과제 ${idx + 1} 만점`}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        제출기한
                        <input
                          type="date"
                          className="ds-input w-full"
                          value={row.dueDate}
                          onChange={(e) => updateRow(row.key, "dueDate", e.target.value)}
                          aria-label={`과제 ${idx + 1} 제출기한`}
                        />
                      </label>
                      </div>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_150px]">
                        <div className="grid content-center gap-1 rounded-lg bg-[var(--color-bg-surface-soft)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                          <strong className="text-[var(--color-text-primary)]">통과 / 미통과</strong>
                          <span>점수나 만점 없이 두 상태로만 검사합니다.</span>
                        </div>
                        <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                          제출기한
                          <input
                            type="date"
                            className="ds-input w-full"
                            value={row.dueDate}
                            onChange={(e) => updateRow(row.key, "dueDate", e.target.value)}
                            aria-label={`과제 ${idx + 1} 제출기한`}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={addRow}
                className="mt-2 w-full rounded border border-dashed border-[var(--border-divider)] py-1.5 text-sm text-[var(--color-text-muted)] hover:border-[var(--color-brand-primary)] hover:text-[var(--color-brand-primary)] transition-colors"
              >
                + 추가
              </button>
            </div>
          )}

          {/* ── Stage: copy (from other session) ── */}
          {stage === "copy" && (
            <div className="modal-form-group">
              {submitting ? (
                <div className="text-center py-8 text-sm text-[var(--color-text-muted)]">
                  과제를 복사 생성하는 중…
                </div>
              ) : (
                <SessionItemBrowser
                  mode="homework"
                  excludeSessionId={sessionId}
                  onSelectHomeworks={handleCopyHomeworks}
                />
              )}
            </div>
          )}

          {/* ── Stage: import (multi-select) ── */}
          {stage === "import" && (
            <div className="modal-form-group">
              <div className="flex items-center justify-between mb-1">
                <label className="modal-section-label">이전에 만든 과제에서 선택</label>
                {selectedTemplateIds.size > 0 && (
                  <span className="text-xs font-semibold text-[var(--color-brand-primary)]">
                    {selectedTemplateIds.size}개 선택됨
                  </span>
                )}
              </div>
              <div className="rounded border border-[var(--border-divider)] bg-[var(--bg-surface)] p-3 space-y-2">
                <input
                  className="ds-input"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="제목 검색"
                  aria-label="템플릿 검색"
                />
                {templatesLoading && <div className="text-sm text-[var(--text-muted)]">불러오는 중…</div>}
                {!templatesLoading && filteredTemplates.length === 0 && (
                  <div className="text-sm text-[var(--text-muted)]">사용 가능한 템플릿이 없습니다.</div>
                )}
                {!templatesLoading && filteredTemplates.length > 0 && (
                  <div className="grid gap-2" style={{ maxHeight: 320, overflowY: "auto" }}>
                    {filteredTemplates.map((t) => {
                      const checked = selectedTemplateIds.has(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setSelectedTemplateIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(t.id)) next.delete(t.id);
                              else next.add(t.id);
                              return next;
                            });
                          }}
                          className={`w-full text-left rounded border px-3 py-2 transition-colors ${
                            checked ? "border-[var(--color-brand-primary)] bg-[var(--state-selected-bg)]" : "border-[var(--border-divider)] hover:bg-[var(--bg-surface-soft)]"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              readOnly
                              className="accent-[var(--color-brand-primary)] pointer-events-none"
                              tabIndex={-1}
                            />
                            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">{t.title}</div>
                          </div>
                          {(t.used_lectures?.length ?? 0) > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5 ml-6">
                              {t.used_lectures!.slice(0, 4).map((lec) => (
                                <LectureChipLabel
                                  key={lec.lecture_id}
                                  lectureName={lec.lecture_title}
                                  color={lec.color}
                                  chipLabel={lec.chip_label}
                                />
                              ))}
                              {t.used_lectures!.length > 4 && <Badge>+{t.used_lectures!.length - 4}</Badge>}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <p className="modal-hint modal-hint--block mt-2">
                선택한 과제 양식을 이 차시에 연결합니다. 대상자와 채점 기준은 차시별로 따로 관리됩니다.
              </p>
            </div>
          )}
        </div>
      </ModalBody>

      <ModalFooter
        left={
          stage === "new" ? (
            <span className="text-xs font-semibold text-[var(--color-text-muted)]" aria-live="polite">
              {rows.some((row) => row.title.trim())
                ? `제목이 입력된 과제 ${rows.filter((row) => row.title.trim()).length}개를 만들 수 있어요.`
                : "과제 제목을 입력하면 만들기가 활성화됩니다."}
            </span>
          ) : undefined
        }
        right={
          <>
            <Button intent="secondary" size="xl" onClick={onClose} disabled={submitting}>
              취소
            </Button>
            {stage === "new" && (() => {
              const n = rows.filter((r) => r.title.trim()).length;
              return (
                <Button intent="primary" size="xl" onClick={handleBulkSubmit} disabled={bulkDisabled}>
                  {submitting ? "만드는 중…" : n > 0 ? `${n}개 과제 만들기` : "과제 만들기"}
                </Button>
              );
            })()}
            {stage === "import" && (() => {
              const n = selectedTemplateIds.size;
              return (
                <Button intent="primary" size="xl" onClick={handleImportSubmit} disabled={importDisabled}>
                  {submitting ? "만드는 중…" : n > 0 ? `${n}개 과제 가져오기` : "과제 가져오기"}
                </Button>
              );
            })()}
          </>
        }
      />
    </AdminModal>
  );
}
