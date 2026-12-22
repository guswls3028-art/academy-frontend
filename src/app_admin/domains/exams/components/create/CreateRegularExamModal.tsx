// PATH: src/app_admin/domains/exams/components/create/CreateRegularExamModal.tsx
// ------------------------------------------------------------
// 시험 생성 모달 — 신규: 일괄 생성 (제목/만점/커트라인 다중 행)
//                     불러오기(템플릿): 기존 템플릿 import
//                     불러오기(다른 차시): 다른 강의/차시에서 시험 복사
// 대상자 자동 등록
// ------------------------------------------------------------
/* eslint-disable no-restricted-syntax */
// R-11 legacy baseline: existing inline styles stay frozen; new styles use className/DS tokens.

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import api from "@/shared/api/axios";
import { useLearningFeatures } from "@/shared/program";
import { AssessmentNumberInput } from "@/shared/ui/assessment/AssessmentNumberInput";
import { parseAssessmentNumber } from "@/shared/ui/assessment/parseAssessmentNumber";
import { AdminModal, ModalHeader, ModalBody, ModalFooter, MODAL_WIDTH } from "@/shared/ui/modal";
import { Badge, Button } from "@/shared/ui/ds";
import LectureChipLabel from "@/shared/ui/chips/LectureChipLabel";
import { SessionBlockView } from "@/shared/ui/session-block";
import { fetchTemplatesWithUsage, type TemplateWithUsage } from "@admin/domains/exams/api/templatesWithUsage";
import { fetchActiveSessionEnrollments } from "@/shared/api/contracts/sessionEnrollments";
import { updateExamEnrollmentRows } from "@admin/domains/exams/api/examEnrollments";
import SessionItemBrowser, { type SelectedExamItem } from "@/shared/ui/assessment/SessionItemBrowser";
import { feedback } from "@/shared/ui/feedback/feedback";

type Props = {
  open: boolean;
  onClose: () => void;
  sessionId: number;
  lectureId?: number;
  onCreated: (examId: number, nextStep?: "answer-key", cutFile?: File) => void;
};

type Stage = "choose" | "guided" | "new" | "import" | "copy";
type GradingMode = "choice" | "written" | "mixed";
type ManualGradingMethod = "correctness" | "score";

type BulkRow = {
  id: number;
  title: string;
  maxScore: string;
  passScore: string;
};

let rowIdCounter = 0;
function makeRow(): BulkRow {
  return { id: ++rowIdCounter, title: "", maxScore: "100", passScore: "0" };
}

export default function CreateRegularExamModal({
  open,
  onClose,
  sessionId,
  onCreated,
}: Props) {
  const [stage, setStage] = useState<Stage>("choose");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // bulk rows (new stage)
  const [rows, setRows] = useState<BulkRow[]>(() => [makeRow()]);
  const [guidedTitle, setGuidedTitle] = useState("");
  const [guidedMaxScore, setGuidedMaxScore] = useState("100");
  const [guidedPassScore, setGuidedPassScore] = useState("0");
  const [gradingMode, setGradingMode] = useState<GradingMode>("written");
  const [manualGradingMethod, setManualGradingMethod] =
    useState<ManualGradingMethod>("correctness");
  const [choiceQuestionCount, setChoiceQuestionCount] = useState("");
  const learning = useLearningFeatures();
  const [manualCut, setManualCut] = useState(false);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const guidedSubmitLockRef = useRef(false);

  // import stage — multi-select
  const [templates, setTemplates] = useState<TemplateWithUsage[]>([]);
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
    setGuidedTitle("");
    setGuidedMaxScore("100");
    setGuidedPassScore("0");
    setGradingMode("written");
    setManualGradingMethod("correctness");
    setChoiceQuestionCount("");
    setSourceFile(null);
    setManualCut(false);
    guidedSubmitLockRef.current = false;
    setTemplates([]);
    setTemplatesLoading(false);
    setSelectedTemplateIds(new Set());
    setKeyword("");
    setEnrollmentCount(null);
    // 차시 수강생 수 preflight — 자동 등록 가능 여부를 미리 안내
    if (sessionId > 0) {
      fetchActiveSessionEnrollments(sessionId)
        .then((list) => setEnrollmentCount(list.length))
        .catch(() => setEnrollmentCount(null));
    }
  }, [open, sessionId]);

  useEffect(() => {
    if (!open || stage !== "import") return;

    let cancelled = false;
    setTemplatesLoading(true);
    setError(null);
    fetchTemplatesWithUsage()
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

  /**
   * 차시 수강생을 새로 만든 시험에 응시 대상으로 등록.
   * 결과(등록 인원/실패 사유)는 호출 측에서 묶어서 단일 toast로 표시.
   * → 시험 N개 동시 생성 시 toast가 N번 뜨지 않도록 silent 동작, 호출 측이 결과 집계.
   */
  const autoEnroll = useCallback(async (examId: number): Promise<{ enrolled: number; error?: string }> => {
    try {
      const enrollments = await fetchActiveSessionEnrollments(sessionId);
      const ids = enrollments.map((e) => e.enrollment);
      if (ids.length === 0) return { enrolled: 0 };
      await updateExamEnrollmentRows({ examId, sessionId, enrollment_ids: ids });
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
    setNewRowFocusId(row.id);
    setRows((prev) => [...prev, row]);
  };

  const removeRow = (rowId: number) =>
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== rowId)));

  const updateRow = (rowId: number, field: keyof Omit<BulkRow, "id">, value: string) => {
    if (field === "maxScore" || field === "passScore") setError(null);
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)));
  };

  const moveRow = (rowId: number, direction: "up" | "down") =>
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.id === rowId);
      if (idx < 0) return prev;
      const swap = direction === "up" ? idx - 1 : idx + 1;
      if (swap < 0 || swap >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });

  const handleGuidedSubmit = async () => {
    if (guidedSubmitLockRef.current) return;
    if (!sessionId) {
      setError("세션 정보가 없습니다.");
      return;
    }
    const title = guidedTitle.trim();
    const maxScore = parseAssessmentNumber(guidedMaxScore);
    const passScore = parseAssessmentNumber(guidedPassScore);
    const mixedChoiceCount = parseAssessmentNumber(choiceQuestionCount);
    if (!title) {
      setError("시험명을 입력하세요.");
      return;
    }
    if (!Number.isFinite(maxScore) || maxScore <= 0) {
      setError("만점은 0보다 큰 숫자로 입력하세요.");
      return;
    }
    if (!Number.isFinite(passScore) || passScore < 0 || passScore > maxScore) {
      setError("커트라인은 0점 이상, 만점 이하로 입력하세요.");
      return;
    }
    if (
      gradingMode === "mixed" &&
      (!Number.isInteger(mixedChoiceCount) || mixedChoiceCount < 1)
    ) {
      setError("혼합형 시험의 앞쪽 선택형 문항 수를 입력하세요.");
      return;
    }

    setError(null);
    if (manualCut && (!learning || !sourceFile || !/\.(pdf|jpe?g|png)$/i.test(sourceFile.name)
      || sourceFile.size === 0 || sourceFile.size > 50 * 1024 * 1024)) {
      setError("직접 자를 PDF, JPG 또는 PNG 파일을 선택하세요. 최대 50MB까지 열 수 있습니다.");
      return;
    }
    guidedSubmitLockRef.current = true;
    setSubmitting(true);
    let createdExamId = 0;
    let enrollResult: { enrolled: number; error?: string } | null = null;
    try {
      const response = await api.post("/exams/", {
        title,
        description: "",
        exam_type: "regular",
        session_id: sessionId,
        max_score: maxScore,
        pass_score: passScore,
        answer_visibility: "hidden",
        grading_mode: gradingMode,
        manual_grading_method: manualGradingMethod,
        choice_question_count:
          gradingMode === "mixed" ? mixedChoiceCount : 0,
      });
      createdExamId = Number(response.data?.id);
      if (!createdExamId) throw new Error("생성 후 ID를 받지 못했습니다.");

      enrollResult = await autoEnroll(createdExamId);
      if (manualCut && sourceFile) {
        // Only cropped images may leave the browser in manual mode.
        onCreated(createdExamId, "answer-key", sourceFile);
        if (enrollResult.error) feedback.warning("시험을 만들었습니다. 시험 상세에서 응시 대상을 확인해 주세요.");
        onClose();
        return;
      }
      if (!sourceFile) {
        onCreated(createdExamId, "answer-key");
        if (enrollResult.error) {
          feedback.warning(
            "시험을 만들었습니다. 원본은 시험 상세의 시험 자료 업로드에서 나중에 추가할 수 있습니다. 응시 대상은 시험 상세에서 확인해 주세요.",
          );
        } else {
          feedback.success(
            `시험을 만들었습니다 · 수강생 ${enrollResult.enrolled}명 등록 · 원본은 나중에 추가할 수 있습니다`,
          );
        }
        onClose();
        return;
      }
      const form = new FormData();
      form.append("file", sourceFile);
      form.append("exam_id", String(createdExamId));
      const uploadResponse = await api.post("/exams/pdf-extract/", form, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120_000,
      });

      const requiresManualQuestions = ["conversion_required", "source_saved"].includes(uploadResponse.data?.status);
      onCreated(createdExamId, requiresManualQuestions ? "answer-key" : undefined);
      if (requiresManualQuestions) {
        const enrollmentMessage = enrollResult.error
          ? " 응시 대상 자동 등록은 실패했으므로 시험 상세에서 확인해 주세요."
          : ` 수강생 ${enrollResult.enrolled}명을 응시 대상으로 등록했습니다.`;
        feedback.warning(
          `${uploadResponse.data?.message
          || "시험과 원본을 저장했습니다. 시험 상세에서 문항과 해설을 직접 등록해 검수할 수 있습니다."}${enrollmentMessage}`,
        );
      } else {
        const enrollmentMessage = enrollResult.error
          ? " · 응시 대상은 시험 상세에서 확인해 주세요."
          : ` · 수강생 ${enrollResult.enrolled}명 등록`;
        feedback.success(
          `시험을 만들고 문항 자동 분리를 시작했습니다${enrollmentMessage} · 분리 후 시험 설정에서 문항을 검수해 주세요`,
        );
      }
      onClose();
    } catch (caught: unknown) {
      const detail = (
        caught as {
          response?: { data?: { detail?: string } };
          message?: string;
        }
      )?.response?.data?.detail;
      if (createdExamId) {
        onCreated(createdExamId, "answer-key");
        const enrollmentMessage = enrollResult?.error
          ? " 응시 대상 자동 등록도 실패했으므로 시험 상세에서 직접 등록해 주세요."
          : "";
        feedback.warning(
          `시험은 만들었지만 원본 처리에 실패했습니다. 시험 설정에서 다시 올려 주세요.${enrollmentMessage}${detail ? ` (${detail})` : ""}`,
        );
        onClose();
      } else {
        setError(detail || "시험을 만들지 못했습니다.");
      }
    } finally {
      guidedSubmitLockRef.current = false;
      setSubmitting(false);
    }
  };

  // ── Bulk submit (new stage) ──
  const handleBulkSubmit = async () => {
    if (!sessionId) {
      setError("세션 정보가 없습니다.");
      return;
    }

    const validRows = rows.filter((r) => r.title.trim());
    if (validRows.length === 0) {
      setError("시험 제목을 하나 이상 입력하세요.");
      return;
    }
    const invalidScoreRow = validRows.find((row) => {
      const ms = parseAssessmentNumber(row.maxScore);
      const ps = parseAssessmentNumber(row.passScore);
      return (
        !Number.isFinite(ms)
        || ms <= 0
        || !Number.isFinite(ps)
        || ps < 0
        || ps > ms
      );
    });
    if (invalidScoreRow) {
      const ms = parseAssessmentNumber(invalidScoreRow.maxScore);
      const ps = parseAssessmentNumber(invalidScoreRow.passScore);
      if (!Number.isFinite(ms) || ms <= 0) {
        setError(`'${invalidScoreRow.title.trim()}'의 만점은 0보다 큰 숫자로 입력하세요.`);
      } else if (!Number.isFinite(ps) || ps < 0) {
        setError(`'${invalidScoreRow.title.trim()}'의 커트라인은 0점 이상 숫자로 입력하세요.`);
      } else {
        setError(`'${invalidScoreRow.title.trim()}'의 커트라인은 만점을 초과할 수 없습니다.`);
      }
      return;
    }

    setError(null);
    setSubmitting(true);

    const createdIds: number[] = [];
    const failedTitles: string[] = [];
    let enrollMaxPerExam = 0;
    let enrollErrorSample: string | null = null;

    for (const row of validRows) {
      try {
        const ms = parseAssessmentNumber(row.maxScore);
        const ps = parseAssessmentNumber(row.passScore);
        const res = await api.post("/exams/", {
          title: row.title.trim(),
          description: "",
          exam_type: "regular",
          session_id: sessionId,
          max_score: ms,
          pass_score: ps,
          answer_visibility: "hidden",
        });
        const newExamId = Number(res.data?.id);
        if (!newExamId) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newExamId);
        enrollMaxPerExam = Math.max(enrollMaxPerExam, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;

        createdIds.push(newExamId);
      } catch {
        failedTitles.push(row.title.trim());
      }
    }

    setSubmitting(false);

    // onCreated 한 번만 호출 — 마지막 생성된 시험으로 네비게이션
    if (createdIds.length > 0) {
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 응시 대상 자동 등록 실패 — 시험 상세에서 직접 등록하세요`
        : enrollMaxPerExam > 0
        ? ` · 수강생 ${enrollMaxPerExam}명 응시 대상 등록됨`
        : ` · 응시 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      if (failedTitles.length === 0) {
        feedback.success(`${createdIds.length}개 시험 생성 완료${enrollMsg}`);
      } else {
        feedback.warning(
          `${createdIds.length}개 생성 완료, ${failedTitles.length}개 실패: ${failedTitles.join(", ")}${enrollMsg}`
        );
      }
      onClose();
    } else {
      setError(`시험 생성 실패: ${failedTitles.join(", ")}`);
    }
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

    let enrollMaxPerExam = 0;
    let enrollErrorSample: string | null = null;

    for (const tpl of selected) {
      try {
        const res = await api.post("/exams/", {
          title: tpl.title,
          description: "",
          exam_type: "regular",
          session_id: sessionId,
          template_exam_id: tpl.id,
        });
        const newExamId = Number(res.data?.id);
        if (!newExamId) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newExamId);
        enrollMaxPerExam = Math.max(enrollMaxPerExam, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;
        createdIds.push(newExamId);
      } catch {
        failedTitles.push(tpl.title);
      }
    }

    setSubmitting(false);

    if (createdIds.length > 0) {
      // onCreated 한 번만 호출 — 마지막 생성된 시험으로 네비게이션
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 응시 대상 자동 등록 실패 — 시험 상세에서 직접 등록하세요`
        : enrollMaxPerExam > 0
        ? ` · 수강생 ${enrollMaxPerExam}명 응시 대상 등록됨`
        : ` · 응시 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      if (failedTitles.length === 0) {
        feedback.success(`${createdIds.length}개 시험 가져오기 완료${enrollMsg}`);
      } else {
        feedback.warning(`${createdIds.length}개 가져오기 완료, ${failedTitles.length}개 실패: ${failedTitles.join(", ")}${enrollMsg}`);
      }
      onClose();
    } else {
      setError(`시험 생성 실패: ${failedTitles.join(", ")}`);
    }
  };

  // ── Copy submit (from other session) ──
  const handleCopyExams = async (items: SelectedExamItem[]) => {
    if (!sessionId || items.length === 0) return;

    setError(null);
    setSubmitting(true);

    const createdIds: number[] = [];
    const failedTitles: string[] = [];

    let enrollMaxPerExam = 0;
    let enrollErrorSample: string | null = null;

    for (const item of items) {
      try {
        if (Number(item.pass_score) > Number(item.max_score)) {
          throw new Error("합격 점수가 만점을 초과합니다.");
        }
        // Create an independent exam while preserving the source question structure.
        const res = await api.post("/exams/", {
          title: item.title,
          description: "",
          exam_type: "regular",
          session_id: sessionId,
          source_exam_id: item.id,
          max_score: item.max_score,
          pass_score: item.pass_score,
          answer_visibility: "hidden",
        });
        const newExamId = Number(res.data?.id);
        if (!newExamId) throw new Error("생성 후 ID를 받지 못했습니다.");

        const enrollResult = await autoEnroll(newExamId);
        enrollMaxPerExam = Math.max(enrollMaxPerExam, enrollResult.enrolled);
        if (enrollResult.error && !enrollErrorSample) enrollErrorSample = enrollResult.error;
        createdIds.push(newExamId);
      } catch {
        failedTitles.push(item.title);
      }
    }

    setSubmitting(false);

    // onCreated 한 번만 호출 — 마지막 생성된 시험으로 네비게이션
    if (createdIds.length > 0) {
      onCreated(createdIds[createdIds.length - 1]);
    }

    if (createdIds.length > 0) {
      const enrollMsg = enrollErrorSample
        ? ` · 응시 대상 자동 등록 실패 — 시험 상세에서 직접 등록하세요`
        : enrollMaxPerExam > 0
        ? ` · 수강생 ${enrollMaxPerExam}명 응시 대상 등록됨`
        : ` · 응시 대상이 등록되지 않았습니다 (차시 수강생 0명)`;
      if (failedTitles.length === 0) {
        feedback.success(`${createdIds.length}개 시험 양식 복사 완료${enrollMsg}`);
      } else {
        feedback.warning(
          `${createdIds.length}개 복사 완료, ${failedTitles.length}개 실패: ${failedTitles.join(", ")}${enrollMsg}`
        );
      }
      onClose();
    } else {
      setError(`시험 복사 실패: ${failedTitles.join(", ")}`);
    }
  };

  const importDisabled = submitting || !(sessionId > 0) || selectedTemplateIds.size === 0;

  const bulkHasAnyTitle = rows.some((r) => r.title.trim());

  const filteredTemplates = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    const base = [...templates];
    base.sort((a, b) => {
      const ad = a.last_used_date ?? "";
      const bd = b.last_used_date ?? "";
      if (ad !== bd) return bd.localeCompare(ad);
      return (a.title ?? "").localeCompare(b.title ?? "");
    });
    if (!k) return base;
    return base.filter((t) => {
      const tTitle = (t.title ?? "").toLowerCase();
      const tSub = (t.subject ?? "").toLowerCase();
      return tTitle.includes(k) || tSub.includes(k);
    });
  }, [templates, keyword]);

  if (!open) return null;

  const stageLabels: Record<Stage, string> = {
    choose: "시험 만들기",
    guided: "시험 설정해서 만들기",
    new: "처음부터 만들기",
    import: "이전 시험 가져오기",
    copy: "다른 차시에서 복사",
  };

  const headerTitle =
    stage === "choose" ? (
      stageLabels.choose
    ) : (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setError(null);
            if (stage === "guided") { setSourceFile(null); setManualCut(false); }
            setStage("choose");
          }}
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
        stage === "guided" && guidedTitle.trim() && !submitting
          ? handleGuidedSubmit
          : stage === "new" && bulkHasAnyTitle && !submitting
          ? handleBulkSubmit
          : stage === "import" && !importDisabled
          ? handleImportSubmit
          : undefined
      }
    >
      <ModalHeader
        type="action"
        title={headerTitle}
        description={
          stage === "choose"
            ? "이 차시에 시험을 추가합니다. 수강생은 자동으로 등록돼요."
            : stage === "guided"
            ? "채점 방식을 먼저 정하고, 원본은 지금 또는 나중에 추가합니다."
            : stage === "new"
            ? "한 번에 여러 개도 만들 수 있어요."
            : stage === "copy"
            ? "다른 차시의 문항과 만점·커트라인을 복사합니다. 원본과 별개로 관리돼요."
            : stage === "import"
            ? "시험지 양식을 불러옵니다. 점수 기준은 이 차시에서 따로 관리합니다."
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
                <strong>이 차시에 수강생이 없어요.</strong> 시험은 만들 수 있지만 수강생 자동 등록은 되지 않습니다.
              </div>
            </div>
          )}

          {/* ── Stage: choose ── */}
          {stage === "choose" && (
            <div className="modal-form-group">
              <div className="modal-section-label mb-3">어떻게 만들까요?</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SessionBlockView
                  variant="n1"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="시험 설정해서 만들기"
                  desc="채점 방식 설정 · 원본은 선택"
                  onClick={() => {
                    setError(null);
                    setStage("guided");
                  }}
                />
                <SessionBlockView
                  variant="n1"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="빠르게 여러 개 만들기"
                  desc="제목·만점·커트라인만 입력"
                  onClick={() => {
                    setError(null);
                    setRows([makeRow()]);
                    setStage("new");
                  }}
                />
                <SessionBlockView
                  variant="supplement"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="이전 시험 가져오기"
                  desc="시험지 양식 불러오기"
                  onClick={() => {
                    setError(null);
                    setSelectedTemplateIds(new Set());
                    setKeyword("");
                    setStage("import");
                  }}
                />
                <SessionBlockView
                  variant="n1"
                  compact={false}
                  selected={false}
                  showCheck
                  className="session-block--card-sm"
                  title="다른 차시에서 복사"
                  desc="양식만 복사 · 원본과 별개로 관리"
                  onClick={() => {
                    setError(null);
                    setStage("copy");
                  }}
                />
              </div>
            </div>
          )}

          {/* ── Stage: guided (source + grading workflow) ── */}
          {stage === "guided" && (
            <div className="modal-form-group space-y-4">
              <label className="grid gap-1.5 text-sm font-semibold">
                시험명
                <input
                  className="ds-input"
                  value={guidedTitle}
                  onChange={(event) => setGuidedTitle(event.target.value)}
                  placeholder="예: 고1 Hyper 대수 Remake Test 4"
                  autoFocus
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1.5 text-sm font-semibold">
                  만점
                  <AssessmentNumberInput
                    className="ds-input"
                    value={guidedMaxScore}
                    onChange={(event) => { setError(null); setGuidedMaxScore(event.target.value); }}
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-semibold">
                  커트라인
                  <AssessmentNumberInput
                    className="ds-input"
                    value={guidedPassScore}
                    onChange={(event) => { setError(null); setGuidedPassScore(event.target.value); }}
                  />
                </label>
              </div>

              <fieldset className="grid gap-2">
                <legend className="text-sm font-semibold">채점 흐름</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {([
                    ["choice", "OMR 자동채점", "학생 답안을 인식하고 오류는 OMR 검토에서 보정"],
                    ["written", "직접 채점", "수기 채점한 정오 또는 점수를 학생별 입력"],
                    ["mixed", "OMR + 직접 채점", "선택형은 OMR, 나머지 문항은 직접 입력"],
                  ] as const).map(([value, label, description]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={gradingMode === value}
                      className={`rounded-lg border px-3 py-3 text-left transition-colors ${
                        gradingMode === value
                          ? "border-[var(--color-brand-primary)] bg-[var(--state-selected-bg)]"
                          : "border-[var(--color-border-divider)] hover:bg-[var(--color-bg-surface-soft)]"
                      }`}
                      onClick={() => setGradingMode(value)}
                    >
                      <strong className="block text-sm">{label}</strong>
                      <span className="mt-1 block text-xs text-[var(--color-text-muted)]">
                        {description}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-xs leading-relaxed text-[var(--color-text-muted)]">
                  종이에서 채점을 마친 뒤 학생별 O/X만 기록한다면{" "}
                  <strong className="text-[var(--color-text-primary)]">직접 채점</strong>을
                  선택하세요.
                </p>
              </fieldset>

              {gradingMode !== "choice" && (
                <fieldset className="grid gap-2">
                  <legend className="text-sm font-semibold">직접입력 방식</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {([
                      ["correctness", "정오 입력", "O / X / 오답노트로 빠르게 입력"],
                      ["score", "점수 입력", "문항별 부분점수 입력"],
                    ] as const).map(([value, label, description]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={manualGradingMethod === value}
                        className={`rounded-lg border px-3 py-2.5 text-left ${
                          manualGradingMethod === value
                            ? "border-[var(--color-brand-primary)] bg-[var(--state-selected-bg)]"
                            : "border-[var(--color-border-divider)]"
                        }`}
                        onClick={() => setManualGradingMethod(value)}
                      >
                        <strong className="block text-sm">{label}</strong>
                        <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
                          {description}
                        </span>
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {gradingMode === "mixed" && (
                <label className="grid gap-1.5 text-sm font-semibold">
                  OMR로 채점할 앞쪽 문항 수
                  <AssessmentNumberInput
                    className="ds-input"
                    value={choiceQuestionCount}
                    onChange={(event) => { setError(null); setChoiceQuestionCount(event.target.value); }}
                    placeholder="예: 15"
                  />
                  <span className="text-xs font-normal text-[var(--color-text-muted)]">
                    이 번호까지 OMR로 채점하고, 다음 문항부터 직접 입력합니다.
                  </span>
                </label>
              )}

              {learning && (
                <fieldset className="flex flex-wrap gap-3 text-sm" disabled={submitting}>
                  <legend className="mb-2 font-semibold">문제지 처리 방식</legend>
                  {(["auto", "cut"] as const).map(mode => (
                    <label key={mode} className="inline-flex min-h-10 cursor-pointer items-center gap-2">
                      <input type="radio" name="paper-mode" checked={manualCut === (mode === "cut")}
                        onChange={() => { setError(null); setManualCut(mode === "cut"); }} />
                      {mode === "cut" ? "직접 자르기" : "자동 분류"}
                    </label>
                  ))}
                </fieldset>
              )}
              <label className="grid gap-1.5 text-sm font-semibold">
                {manualCut ? "직접 자를 문제지" : "시험지 원본 (선택)"}
                <input
                  type="file"
                  className="ds-input"
                  disabled={submitting}
                  accept={manualCut ? "application/pdf,image/jpeg,image/png" : undefined}
                  onChange={(event) => { setError(null); setSourceFile(event.target.files?.[0] ?? null); }}
                />
                <span className="text-xs font-normal text-[var(--color-text-muted)]">
                  {manualCut ? "PDF · JPG · PNG · 50MB 이하" : "모든 안전한 원본 형식 · 실행·스크립트 제외 · 50MB 이하"}
                </span>
              </label>

              <div className="rounded-lg border border-[var(--color-border-divider)] bg-[var(--color-bg-surface-soft)] p-3 text-xs leading-relaxed text-[var(--color-text-muted)]">
                {manualCut ? <>
                  <strong>답안 저장 후 선택한 문제지가 열립니다.</strong>
                  <br />
                  원본은 이 기기에서만 열고 잘라 넣은 문항 이미지만 올립니다. 도중에 닫으면 시험 자료에서 다시 선택하세요.
                </> : <>
                <strong className="text-[var(--color-text-primary)]">원본은 나중에 추가해도 됩니다</strong>
                <br />
                지금 원본이 없어도 시험을 먼저 만들 수 있습니다. 만든 뒤 시험 상세의
                <strong className="text-[var(--color-text-primary)]"> 시험 자료 업로드</strong>에서
                추가하세요. 지금 올리면 PDF·이미지·HWP/HWPX는 자동 문항 분리를 시도하고,
                그 밖의 형식도 원본을 그대로 보관합니다.
                </>}
              </div>
            </div>
          )}

          {/* ── Stage: new (bulk rows) ── */}
          {stage === "new" && (
            <div className="modal-form-group">
              <div className="grid gap-2">
                {rows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="rounded-lg border border-[var(--color-border-divider)] bg-[var(--color-bg-surface)] p-3"
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--color-text-muted)]">
                        {idx + 1}번
                      </span>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveRow(row.id, "up")}
                          disabled={idx === 0}
                          className="h-8 w-8 rounded border border-[var(--color-border-divider)] text-[var(--color-text-muted)] hover:text-[var(--color-brand-primary)] disabled:opacity-25 disabled:cursor-not-allowed"
                          aria-label={`${idx + 1}번 행 위로`}
                          title="위로"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => moveRow(row.id, "down")}
                          disabled={idx === rows.length - 1}
                          className="h-8 w-8 rounded border border-[var(--color-border-divider)] text-[var(--color-text-muted)] hover:text-[var(--color-brand-primary)] disabled:opacity-25 disabled:cursor-not-allowed"
                          aria-label={`${idx + 1}번 행 아래로`}
                          title="아래로"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          disabled={rows.length <= 1}
                          className="h-8 w-8 rounded border border-transparent text-lg leading-none text-[var(--color-text-muted)] hover:border-[var(--color-border-divider)] hover:text-[var(--color-error)] disabled:opacity-30 disabled:cursor-not-allowed"
                          aria-label="행 삭제"
                          title="삭제"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_96px_108px]">
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        제목
                        <input
                          className="ds-input w-full"
                          style={{ minHeight: 42, fontSize: 14, padding: "10px 12px" }}
                          value={row.title}
                          onChange={(e) => updateRow(row.id, "title", e.target.value)}
                          placeholder={`시험 ${idx + 1}`}
                          autoFocus={idx === 0 || row.id === newRowFocusId}
                          aria-label={`시험 ${idx + 1} 제목`}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        만점
                        <AssessmentNumberInput
                          className="ds-input w-full"
                          value={row.maxScore}
                          onChange={(e) => updateRow(row.id, "maxScore", e.target.value)}
                          placeholder="100"
                          aria-label={`시험 ${idx + 1} 만점`}
                        />
                      </label>
                      <label className="grid gap-1 text-xs font-semibold text-[var(--color-text-muted)]">
                        커트라인
                        <AssessmentNumberInput
                          className="ds-input w-full"
                          value={row.passScore}
                          onChange={(e) => updateRow(row.id, "passScore", e.target.value)}
                          placeholder="0"
                          aria-label={`시험 ${idx + 1} 커트라인`}
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add row button */}
              <button
                type="button"
                onClick={addRow}
                className="mt-2 w-full rounded border border-dashed border-[var(--color-border-divider)] py-1.5 text-sm text-[var(--color-text-muted)] hover:text-[var(--color-brand-primary)] hover:border-[var(--color-brand-primary)] transition-colors"
              >
                + 추가
              </button>

              {/* 안내 박스 — 자동 등록 결과는 생성 후 toast로 명시 노출 (별도 처리) */}
              <div className="mt-3 rounded border border-[var(--color-border-divider)] bg-[color-mix(in_srgb,var(--color-brand-primary)_4%,var(--color-bg-surface))] p-3">
                <div className="text-xs text-[var(--color-text-muted)]">
                  수강생은 자동 등록됩니다. 커트라인 미만은 클리닉 보강 대상으로 표시돼요.
                </div>
              </div>
            </div>
          )}

          {/* ── Stage: copy (from other session) ── */}
          {stage === "copy" && (
            <div className="modal-form-group">
              {submitting ? (
                <div className="text-center py-8 text-sm text-[var(--color-text-muted)]">
                  시험을 복사 생성하는 중…
                </div>
              ) : (
                <SessionItemBrowser
                  mode="exam"
                  excludeSessionId={sessionId}
                  onSelectExams={handleCopyExams}
                />
              )}
            </div>
          )}

          {/* ── Stage: import (multi-select) ── */}
          {stage === "import" && (
            <div className="modal-form-group">
              <div className="flex items-center justify-between mb-1">
                <label className="modal-section-label">이전에 만든 시험에서 선택</label>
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
                  placeholder="제목/과목 검색"
                  aria-label="템플릿 검색"
                />
                {templatesLoading && (
                  <div className="text-sm text-[var(--text-muted)]">불러오는 중…</div>
                )}
                {!templatesLoading && filteredTemplates.length === 0 && (
                  <div className="text-sm text-[var(--text-muted)]">사용 가능한 템플릿이 없습니다.</div>
                )}
                {!templatesLoading && filteredTemplates.length > 0 && (
                  <div className="grid gap-2" style={{ maxHeight: 320, overflowY: "auto" }}>
                    {filteredTemplates.map((t) => {
                      const checked = selectedTemplateIds.has(t.id);
                      const lecturesList = [...(t.used_lectures ?? [])].sort((a, b) =>
                        String(b.last_used_date ?? "").localeCompare(String(a.last_used_date ?? ""))
                      );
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
                            checked
                              ? "border-[var(--color-brand-primary)] bg-[var(--state-selected-bg)]"
                              : "border-[var(--border-divider)] hover:bg-[var(--bg-surface-soft)]"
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
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                {t.title}
                              </div>
                              <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                                {t.subject ? `과목: ${t.subject}` : "과목: -"}
                              </div>
                            </div>
                          </div>
                          {lecturesList.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5 ml-6">
                              {lecturesList.slice(0, 4).map((lec) => (
                                <LectureChipLabel
                                  key={lec.lecture_id}
                                  lectureName={lec.lecture_title}
                                  color={lec.color}
                                  chipLabel={lec.chip_label}
                                />
                              ))}
                              {lecturesList.length > 4 && (
                                <Badge>+{lecturesList.length - 4}</Badge>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <p className="modal-hint modal-hint--block mt-2">
                선택한 시험지 양식을 이 차시에 연결합니다. 만점·커트라인·응시 대상은 차시별로 따로 관리됩니다.
              </p>
            </div>
          )}
        </div>
      </ModalBody>

      <ModalFooter
        left={
          stage === "guided" && !sourceFile && !manualCut ? (
            <span className="block text-xs text-[var(--color-text-muted)]">
              원본은 시험 상세에서 나중에 업로드할 수 있어요.
            </span>
          ) : undefined
        }
        right={
          <>
            <Button intent="secondary" size="xl" onClick={onClose} disabled={submitting}>
              취소
            </Button>
            {stage === "guided" && (
              <Button
                intent="primary"
                size="xl"
                onClick={handleGuidedSubmit}
                disabled={submitting || !guidedTitle.trim()}
              >
                {submitting
                  ? sourceFile && !manualCut ? "시험 자료 처리 중…" : "시험 만드는 중…"
                  : manualCut ? "시험 만들고 답안 등록" : sourceFile ? "시험 만들고 자료 올리기" : "시험 만들기"}
              </Button>
            )}
            {stage === "new" && (() => {
              const n = rows.filter((r) => r.title.trim()).length;
              return (
                <Button
                  intent="primary"
                  size="xl"
                  onClick={handleBulkSubmit}
                  disabled={submitting || !bulkHasAnyTitle}
                >
                  {submitting ? "만드는 중…" : n > 0 ? `${n}개 시험 만들기` : "시험 만들기"}
                </Button>
              );
            })()}
            {stage === "import" && (() => {
              const n = selectedTemplateIds.size;
              return (
                <Button
                  intent="primary"
                  size="xl"
                  onClick={handleImportSubmit}
                  disabled={importDisabled}
                >
                  {submitting ? "만드는 중…" : n > 0 ? `${n}개 시험 가져오기` : "시험 가져오기"}
                </Button>
              );
            })()}
          </>
        }
      />
    </AdminModal>
  );
}
