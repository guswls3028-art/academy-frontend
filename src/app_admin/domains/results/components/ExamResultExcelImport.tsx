import { useJeongseongwonProgram } from "@/shared/program";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RotateCcw,
  Upload,
} from "lucide-react";

import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import { Badge, Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import ExcelUploadZone from "@/shared/ui/excel/ExcelUploadZone";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import { adminExamsQueryKeys } from "@admin/domains/exams/queryKeys";
import {
  applyExamResultImport,
  downloadExamResultTemplate,
  previewExamResultImport,
  type ExamResultImportPreview,
} from "../api/examResultExcel";
import { adminResultsQueryKeys } from "../queryKeys";
import { AssessmentDisclosure } from "./AssessmentDisclosure";
import styles from "./ExamResultExcelImport.module.css";

const ThirtySheet = lazy(() => import("./ThirtySheet"));

type Props = {
  examId: number;
  examTitle: string;
  beforeApply?: () => Promise<() => void>;
};

export default function ExamResultExcelImport(props: Props) {
  return <ExamResultExcelImportContent key={props.examId} {...props} />;
}

function ExamResultExcelImportContent({ examId, examTitle, beforeApply }: Props) {
  const jsw = useJeongseongwonProgram();
  const [scan, setScan] = useState<"idle" | "open" | "collapsed">("idle");
  const [revision,setRevision] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const importKey = adminResultsQueryKeys.examResultImport(examId);
  const importPending = useIsMutating({ mutationKey: importKey }) > 0;
  const requestLock = useRef(false);
  const releaseEditing = useRef<(() => void) | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ExamResultImportPreview | null>(null);
  const [errorPage, setErrorPage] = useState(0);

  const downloadMutation = useMutation({
    mutationFn: () => downloadExamResultTemplate(examId, examTitle),
    onSuccess: () => feedback.success("시험 결과 엑셀 양식을 내려받았습니다."),
    onError: (error) => feedback.error(extractApiError(error, "엑셀 양식을 내려받지 못했습니다.")),
  });

  const previewMutation = useMutation({
    mutationFn: (file: File) => previewExamResultImport(examId, file),
    onSuccess: (result) => { if (mounted.current) setPreview(result); },
    onError: (error) => {
      if (!mounted.current) return;
      setPreview(null);
      feedback.error(extractApiError(error, "엑셀 내용을 확인하지 못했습니다."));
    },
    onSettled: () => { requestLock.current = false; },
  });

  const applyMutation = useMutation({
    mutationKey: importKey,
    mutationFn: async () => {
      if (!selectedFile) throw new Error("엑셀 파일을 다시 선택해 주세요.");
      releaseEditing.current = await beforeApply?.();
      if (!mounted.current) throw new Error("시험 화면이 바뀌어 엑셀 반영을 취소했습니다.");
      if (revision) {
        const {currentSheetKey}=await import("@admin/domains/exams/public/currentSheetKey");
        if ((await currentSheetKey(examId)).revision !== revision) {
          throw new Error("정답이 변경됐습니다. 파일을 지우고 다시 대조하세요.");
        }
      }
      return applyExamResultImport(examId, selectedFile);
    },
    onSuccess: async (result) => {
      if (mounted.current) {
        setPreview(result);
        feedback.success(`${result.matched_count}명의 문항별 채점 결과를 반영했습니다.`);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.adminExamResultsRoot(examId) }),
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.adminExamSummary(examId) }),
        queryClient.invalidateQueries({ queryKey: adminResultsQueryKeys.examQuestionStats(examId) }),
        queryClient.invalidateQueries({ queryKey: adminResultsQueryKeys.adminExamDetail(examId) }),
        queryClient.invalidateQueries({ queryKey: adminResultsQueryKeys.manualGradeSheet(examId) }),
        queryClient.invalidateQueries({ queryKey: adminResultsQueryKeys.sessionScores }),
      ]);
    },
    onError: (error) => {
      if (mounted.current) feedback.error(extractApiError(error, "채점 결과를 반영하지 못했습니다."));
    },
    onSettled: () => {
      releaseEditing.current?.();
      releaseEditing.current = undefined;
      requestLock.current = false;
    },
  });

  const clear = () => {
    if (requestLock.current) return;
    if (preview?.applied && revision) setScan("idle");
    setSelectedFile(null);
    setRevision(null);
    setPreview(null);
    setErrorPage(0);
    previewMutation.reset();
    applyMutation.reset();
  };

  const handleFile = (file: File, key: string | null = null) => {
    if (requestLock.current || queryClient.isMutating({ mutationKey: importKey })) return;
    requestLock.current = true;
    setRevision(key);
    setSelectedFile(file);
    setPreview(null);
    setErrorPage(0);
    applyMutation.reset();
    previewMutation.mutate(file);
  };

  const hasErrors = Boolean(preview && preview.errors.length > 0);
  const isApplied = Boolean(preview?.applied);

  const title = jsw ? "30문항 OMR · 엑셀 채점" : "엑셀로 채점 결과 넣기";
  const summary = importPending ? "결과 반영 중…"
    : previewMutation.isPending ? "파일 확인 중…"
    : previewMutation.isError || applyMutation.isError || hasErrors ? "파일 확인 필요"
    : isApplied ? "반영 완료"
    : preview ? "반영 대기"
    : "양식 받기 · 파일 올리기";

  return (
    <AssessmentDisclosure title={title} summary={summary} contentClassName={styles.card}>
      {jsw && <>
        <Button size="sm" aria-expanded={scan === "open"} onClick={() => setScan(scan === "open" ? "collapsed" : "open")}>정성원 모의고사 OMR 읽기</Button>
        {scan !== "idle" && <div hidden={scan === "collapsed"}>
          <Suspense fallback={<p role="status">판독기 준비 중…</p>}>
            <ThirtySheet examId={examId} disabled={!!selectedFile || previewMutation.isPending || importPending} onPrepare={handleFile} />
            {selectedFile && <p>새 답안을 대조하려면 아래에서 현재 파일을 지워 주세요.</p>}
          </Suspense>
        </div>}
      </>}
      <div className={styles.header}>
        <Button
          className={styles.templateButton}
          type="button"
          intent="secondary"
          size="sm"
          leftIcon={<Download size={ICON_FOR_BUTTON.sm} />}
          loading={downloadMutation.isPending}
          onClick={() => downloadMutation.mutate()}
        >
          전용 양식 받기
        </Button>
      </div>

      <div className={styles.guide}>
        <span><strong>정답</strong> 빈칸 또는 O</span>
        <span><strong>오답</strong> X</span>
        <span><strong>오답노트 포함</strong> 오답노트·노트·복습 또는 기존 숫자 0</span>
        <span><strong>전 문항 공란</strong> 응시 여부에서 응시 또는 결시 선택</span>
        <span>기존 엑셀도 이름·연락처·문항 번호 열이 있으면 확인할 수 있어요.</span>
      </div>

      <ExcelUploadZone
        onFileSelect={handleFile}
        selectedFile={selectedFile}
        onClearFile={clear}
        disabled={previewMutation.isPending || importPending}
        hintText=".xlsx · 이름(또는 수강등록ID) + 1, 2, 3… 문항 열"
      />

      {previewMutation.isPending && (
        <div className={styles.stateLine} role="status">
          <Upload size={ICON.sm} aria-hidden />
          학생과 문항을 맞춰보는 중…
        </div>
      )}
      {(previewMutation.isError || applyMutation.isError) && (
        <div className={styles.stateLine} role="alert">
          <span>{extractApiError(previewMutation.error ?? applyMutation.error, "파일을 유지했습니다. 다시 시도해 주세요.")}</span>
          {previewMutation.isError && selectedFile && (
            <Button intent="secondary" size="sm" onClick={() => handleFile(selectedFile,revision)}>파일 확인 재시도</Button>
          )}
        </div>
      )}

      {preview && (
        <div className={styles.preview}>
          <div className={styles.previewHeader}>
            <div className={styles.previewStatus}>
              {hasErrors ? (
                <AlertTriangle size={ICON.md} aria-hidden />
              ) : (
                <CheckCircle2 size={ICON.md} aria-hidden />
              )}
              <div>
                <strong>
                  {hasErrors
                    ? "수정이 필요한 항목이 있습니다"
                      : isApplied
                        ? "채점 결과를 반영했습니다"
                      : `${preview.matched_count}명 · ${preview.question_count}문항${preview.not_submitted_count > 0 ? ` · 결시 ${preview.not_submitted_count}명` : ""}을 확인했습니다`}
                </strong>
                {!hasErrors && preview.overwrite_count > 0 && !isApplied && (
                  <span>기존 결과가 있는 {preview.overwrite_count}명은 새 내용으로 갱신됩니다.</span>
                )}
                {preview.worksheet_names.length > 0 && (
                  <span>읽은 시트: {preview.worksheet_names.join(", ")}</span>
                )}
              </div>
            </div>
            {!hasErrors && !isApplied && (
              <Button
                type="button"
                intent="primary"
                size="sm"
                leftIcon={<Upload size={ICON_FOR_BUTTON.sm} />}
                loading={applyMutation.isPending}
                disabled={preview.matched_count === 0 || importPending}
                onClick={() => {
                  if (requestLock.current || queryClient.isMutating({ mutationKey: importKey })) return;
                  requestLock.current = true;
                  applyMutation.mutate();
                }}
              >
                {preview.matched_count}명 결과 반영
              </Button>
            )}
            {isApplied && (
              <Button
                type="button"
                intent="secondary"
                size="sm"
                leftIcon={<RotateCcw size={ICON_FOR_BUTTON.sm} />}
                onClick={clear}
              >
                다른 파일 선택
              </Button>
            )}
          </div>

          {preview.errors.length > 0 && (
            <ul className={styles.errorList}>
              {preview.errors.slice(errorPage * 50, (errorPage + 1) * 50).map((issue, index) => (
                <li key={`${issue.sheet ?? "file"}-${issue.row ?? "file"}-${issue.field}-${index}`}>
                  {issue.sheet ? `${issue.sheet} · ` : ""}
                  {issue.row ? `${issue.row}행 · ` : ""}{issue.message}
                </li>
              ))}
              {preview.errors.length > 50 && (
                <li className="flex flex-wrap items-center gap-2">
                  <Button intent="ghost" size="sm" disabled={errorPage === 0} onClick={() => setErrorPage(errorPage - 1)}>이전 오류</Button>
                  <span>{errorPage + 1} / {Math.ceil(preview.errors.length / 50)}쪽 · 전체 {preview.errors.length}개</span>
                  <Button intent="ghost" size="sm" disabled={(errorPage + 1) * 50 >= preview.errors.length} onClick={() => setErrorPage(errorPage + 1)}>다음 오류</Button>
                </li>
              )}
            </ul>
          )}

          {!hasErrors && preview.rows.length > 0 && (
            <ResultPreviewTable key={isApplied ? "applied" : "preview"} preview={preview} />
          )}
        </div>
      )}
    </AssessmentDisclosure>
  );
}

function ResultPreviewTable({ preview }: { preview: ExamResultImportPreview }) {
  const [page, setPage] = useState(0);
  const [updatesOnly, setUpdatesOnly] = useState(false);
  const rows = updatesOnly ? preview.rows.filter(row => row.will_overwrite) : preview.rows;
  const pageSize = 20;
  const start = page * pageSize;
  const pages = Math.ceil(rows.length / pageSize);
  return <>
    {(pages > 1 || preview.overwrite_count > 0) && (
      <div className={styles.previewControls}>
        {preview.overwrite_count > 0 && (
          <label>
            <input type="checkbox" checked={updatesOnly} onChange={event => {
              setUpdatesOnly(event.target.checked);
              setPage(0);
            }} />
            기존 결과 갱신만 보기 ({preview.overwrite_count}명)
          </label>
        )}
        {pages > 1 && <nav aria-label="채점 결과 미리보기">
          <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>이전 학생</Button>
          <span role="status">{start + 1}–{Math.min(start + pageSize, rows.length)} / {rows.length}명</span>
          <Button size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>다음 학생</Button>
        </nav>}
      </div>
    )}
    {updatesOnly && !preview.applied && <p role="status" className={styles.stateLine}>
      미리보기만 좁혔습니다. 결과는 전체 {preview.matched_count}명에게 반영됩니다.
    </p>}
    <div className={styles.tableWrap}>
      <table aria-label="학생별 채점 결과" className={styles.table}>
        <thead>
          <tr>
            <th>학생</th>
            <th>정답</th>
            <th>오답 문항</th>
            <th>오답노트 지정</th>
            <th>점수</th>
            <th>반영 방식</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(start, start + pageSize).map((row) => (
            <tr key={row.enrollment_id}>
              <td>
                <StudentNameWithLectureChip
                  name={row.student_name}
                  enrollmentId={row.enrollment_id}
                  lectures={row.lectures.map((lecture) => ({
                    lectureName: lecture.lecture_name,
                    color: lecture.color,
                    chipLabel: lecture.chip_label,
                  }))}
                  density="compact"
                  maxLectureChips={1}
                  examNotSubmittedCount={row.exam_not_submitted_count}
                />
              </td>
              <td data-label="정답">{row.is_not_submitted ? "—" : `${row.correct_count}개`}</td>
              <td data-label="오답 문항">{row.is_not_submitted ? "미응시" : <QuestionNumbers numbers={row.wrong_questions} />}</td>
              <td data-label="오답노트 지정">{row.is_not_submitted ? "—" : <QuestionNumbers numbers={row.review_questions} />}</td>
              <td data-label="점수">
                <strong>
                  {row.is_not_submitted
                    ? "미응시"
                    : `${formatScore(row.total_score)} / ${formatScore(row.max_score)}`}
                </strong>
              </td>
              <td data-label="반영 방식">
                <Badge
                  tone={row.will_overwrite ? "warning" : row.is_not_submitted ? "neutral" : "success"}
                  size="sm"
                >
                  {row.is_not_submitted ? (row.will_overwrite ? "기존 결과 → 결시" : "결시 반영") : row.will_overwrite ? "기존 결과 갱신" : "새 결과"}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>;
}

function QuestionNumbers({ numbers }: { numbers: number[] }) {
  if (!numbers.length) return "없음";
  if (numbers.length <= 8) return numbers.join(", ");
  return <details className={styles.numbers}>
    <summary>{numbers.length}개 문항</summary>
    {numbers.join(", ")}
  </details>;
}

function formatScore(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
