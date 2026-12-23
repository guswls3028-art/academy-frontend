import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";

import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import {
  downloadOMRPdfForTarget,
  fetchOMRPreviewForTarget,
  type OMRParams,
  type OMRTarget,
} from "@admin/domains/exams/api/omr.api";

import { OmrPrintFields } from "./OmrPrintFields";
import { defaultPrint, resolvePrint } from "./printDraft";
import OmrEssayScoreMarksOption from "./OmrEssayScoreMarksOption";
import { useOmrEssayScoreMarks } from "./useOmrEssayScoreMarks";
import EssayNumberingField from "../EssayNumberingField";
import type { EssayNumbering } from "../../types";
import styles from "./OmrSheetBuilder.module.css";

const PREVIEW_ERROR_HTML = "<html><body><p>미리보기를 불러올 수 없습니다.</p></body></html>";
export const MAX_MC_COUNT = 60;
export const MAX_ESSAY_COUNT = 20;
const MAX_MC_WITH_OPTIONAL_ESSAY_AREA = 40;
const OMR_SHEET_WIDTH_PX = (297 / 25.4) * 96;

type OmrSheetBuilderLayout = "page" | "modal";
type OmrFormat = "choice" | "mixed" | "essay";

type OmrSheetBuilderProps = {
  target: OMRTarget;
  initialExamTitle: string;
  initialLectureName?: string;
  initialSessionName?: string;
  initialMcCount: number;
  initialEssayCount: number;
  examNumbering?: {
    value: EssayNumbering;
    pendingValue?: EssayNumbering;
    select: (value: EssayNumbering) => void;
    saving: boolean;
    error: string;
  };
  initialQuestionTypes?: Array<"choice" | "essay">;
  countsEditable?: boolean;
  layout?: OmrSheetBuilderLayout;
  guidedPrint?: boolean;
  onDownloaded?: () => void;
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function getInitialFormat(mcCount: number, essayCount: number): OmrFormat {
  if (mcCount > 0 && essayCount === 0) return "choice";
  if (mcCount === 0 && essayCount > 0) return "essay";
  return "mixed";
}

export default function OmrSheetBuilder({
  target,
  initialExamTitle,
  initialLectureName = "",
  initialSessionName = "",
  initialMcCount,
  initialEssayCount,
  examNumbering,
  initialQuestionTypes,
  countsEditable = false,
  layout = "page",
  guidedPrint = false,
  onDownloaded,
}: OmrSheetBuilderProps) {
  const [examTitle, setExamTitle] = useState(initialExamTitle || "");
  const [lectureName, setLectureName] = useState(initialLectureName || "");
  const [sessionName, setSessionName] = useState(initialSessionName || "");
  const [mcCount, setMcCount] = useState(clampInt(initialMcCount, 0, MAX_MC_COUNT));
  const [essayCount, setEssayCount] = useState(clampInt(initialEssayCount, 0, MAX_ESSAY_COUNT));
  const [toolNumbering, setToolNumbering] = useState<EssayNumbering>("continuous");
  const essayNumbering = examNumbering?.value ?? toolNumbering;
  const [format, setFormat] = useState<OmrFormat>(() => getInitialFormat(initialMcCount, initialEssayCount));
  const [includeOptionalEssayArea, setIncludeOptionalEssayArea] = useState(true);
  const [preview, setPreview] = useState<{
    target: OMRTarget;
    params: OMRParams;
    html: string | null;
  } | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const previewRef = useRef<HTMLElement>(null);
  const previewRequestRef = useRef(0);
  const previewTimerRef = useRef<number | undefined>(undefined);
  const lastMcCountRef = useRef(initialMcCount > 0 ? clampInt(initialMcCount, 1, MAX_MC_COUNT) : 20);
  const lastEssayCountRef = useRef(initialEssayCount > 0 ? clampInt(initialEssayCount, 1, MAX_ESSAY_COUNT) : 5);
  const targetType = target.type;
  const essayLabel = "서술형";
  const targetExamId = target.type === "exam" ? target.examId : undefined;
  const marks = useOmrEssayScoreMarks(targetExamId, essayCount > 0);
  const scoreGrid = marks.requestGrid;
  const requestTarget = useMemo<OMRTarget>(() => (
    targetType === "exam" && targetExamId
      ? { type: "exam", examId: targetExamId }
      : { type: "tool" }
  ), [targetType, targetExamId]);

  useEffect(() => { setExamTitle(initialExamTitle || ""); }, [initialExamTitle]);
  useEffect(() => { setLectureName(initialLectureName || ""); }, [initialLectureName]);
  useEffect(() => { setSessionName(initialSessionName || ""); }, [initialSessionName]);
  useEffect(() => {
    if (!countsEditable) setMcCount(clampInt(initialMcCount, 0, MAX_MC_COUNT));
  }, [countsEditable, initialMcCount]);
  useEffect(() => {
    if (!countsEditable) setEssayCount(clampInt(initialEssayCount, 0, MAX_ESSAY_COUNT));
  }, [countsEditable, initialEssayCount]);
  useEffect(() => {
    setIncludeOptionalEssayArea(true);
  }, [targetType, targetExamId]);
  useEffect(() => {
    if (mcCount > 0) lastMcCountRef.current = mcCount;
  }, [mcCount]);
  useEffect(() => {
    if (essayCount > 0) lastEssayCountRef.current = essayCount;
  }, [essayCount]);

  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;

    const updateScale = () => {
      const nextScale = Math.min(1, preview.clientWidth / OMR_SHEET_WIDTH_PX);
      preview.style.setProperty("--omr-preview-scale", String(nextScale));
    };
    updateScale();

    const observer = new ResizeObserver(updateScale);
    observer.observe(preview);
    return () => observer.disconnect();
  }, []);

  const totalCount = mcCount + essayCount;
  const [draft, setDraft] = useState(defaultPrint);
  const print = useMemo(() => resolvePrint(draft, mcCount, essayCount, targetType === "exam"),
    [draft, mcCount, essayCount, targetType]);
  const canIncludeOptionalEssayArea = (
    essayCount === 0
    && mcCount > 0
    && mcCount <= MAX_MC_WITH_OPTIONAL_ESSAY_AREA
  );
  const essayAreaChecked = essayCount > 0 || (
    canIncludeOptionalEssayArea && includeOptionalEssayArea
  );
  const displayedFormat = countsEditable ? format : getInitialFormat(mcCount, essayCount);
  const formatLabel = displayedFormat === "choice" ? "객관식만" : displayedFormat === "essay" ? `${essayLabel}만` : "혼합형";
  const areaLabel = essayCount > 0
    ? `${essayLabel} 작성칸 포함`
    : canIncludeOptionalEssayArea
      ? includeOptionalEssayArea ? "서술형 작성칸 표시" : "서술형 작성칸 숨김"
      : `${essayLabel} 작성칸 없음`;
  const params = useMemo((): OMRParams => ({
    exam_title: examTitle,
    lecture_name: lectureName,
    session_name: sessionName,
    mc_count: mcCount,
    essay_count: essayCount,
    ...(scoreGrid ? { essay_score_grid: scoreGrid } : {}),
    ...(targetType === "tool" ? { essay_numbering: essayNumbering } : {}),
    include_optional_essay_area: includeOptionalEssayArea,
    n_choices: 5,
    ...(initialQuestionTypes?.length === totalCount
      ? {
          choice_question_numbers: initialQuestionTypes
            .map((kind, index) => kind === "choice" ? index + 1 : null)
            .filter((number): number is number => number !== null),
          essay_question_numbers: initialQuestionTypes
            .map((kind, index) => kind === "essay" ? index + 1 : null)
            .filter((number): number is number => number !== null),
        }
      : {}),
    ...print.params,
  }), [print.params, examTitle, lectureName, sessionName, mcCount, essayCount, scoreGrid, essayNumbering, targetType, includeOptionalEssayArea, initialQuestionTypes, totalCount]);

  const currentPreview = preview?.target === requestTarget && preview.params === params ? preview : null;
  const previewHtml = currentPreview?.html;
  const previewLoading = currentPreview?.html === null;

  const loadPreview = useCallback(async () => {
    if (totalCount < 1 || print.error) return;

    window.clearTimeout(previewTimerRef.current);
    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    setPreview({ target: requestTarget, params, html: null });
    let html: string;
    try {
      html = await fetchOMRPreviewForTarget(requestTarget, params);
    } catch {
      html = PREVIEW_ERROR_HTML;
    }
    if (previewRequestRef.current === requestId) {
      setPreview({ target: requestTarget, params, html });
    }
  }, [params, print.error, requestTarget, totalCount]);

  useEffect(() => {
    if (totalCount > 0) {
      previewTimerRef.current = window.setTimeout(loadPreview, layout === "modal" ? 250 : 550);
    }
    return () => {
      window.clearTimeout(previewTimerRef.current);
      previewRequestRef.current += 1;
    };
  }, [layout, loadPreview, totalCount]);

  const issue = print.error || (previewHtml === PREVIEW_ERROR_HTML && draft.symbols === "ox" && mcCount > 0
    ? "미리보기를 만들 수 없습니다. 정답을 1번 또는 2번으로 저장했는지 확인하거나 숫자 표시로 변경해 주세요." : "");

  const handleDownload = async () => {
    if (totalCount < 1 || issue) return;
    setPdfLoading(true);
    try {
      await downloadOMRPdfForTarget(requestTarget, params, examTitle || "OMR");
      feedback.success("PDF 다운로드 완료");
      onDownloaded?.();
    } catch {
      feedback.error(params.packet_pages ? "서술형 문항과 답안지 구성을 확인하고 다시 시도해 주세요."
        : draft.symbols === "ox" ? "O X 정답과 문항 구성을 확인한 뒤 다시 시도해 주세요." : "PDF 다운로드 실패");
    } finally {
      setPdfLoading(false);
    }
  };

  const setClampedMcCount = (raw: string) => {
    const parsed = Number(raw);
    if (parsed > MAX_MC_COUNT) feedback.warning(`객관식은 최대 ${MAX_MC_COUNT}문항입니다.`);
    setMcCount(clampInt(parsed || 1, 1, MAX_MC_COUNT));
  };

  const setClampedEssayCount = (raw: string) => {
    const parsed = Number(raw);
    if (parsed > MAX_ESSAY_COUNT) feedback.warning(`서술형은 최대 ${MAX_ESSAY_COUNT}문항입니다.`);
    setEssayCount(clampInt(parsed || 1, 1, MAX_ESSAY_COUNT));
  };

  const changeFormat = (nextFormat: OmrFormat) => {
    setFormat(nextFormat);
    if (nextFormat === "choice") {
      setMcCount((current) => current > 0 ? current : lastMcCountRef.current);
      setEssayCount(0);
      return;
    }
    if (nextFormat === "essay") {
      setMcCount(0);
      setEssayCount((current) => current > 0 ? current : lastEssayCountRef.current);
      return;
    }
    setMcCount((current) => current > 0 ? current : lastMcCountRef.current);
    setEssayCount((current) => current > 0 ? current : lastEssayCountRef.current);
  };

  const downloadButton = (
    <Button type="button" intent="primary" size="md" className="w-full" leftIcon={<Download size={16} />} onClick={handleDownload} disabled={pdfLoading || Boolean(issue) || marks.printBlocked || examNumbering?.saving || totalCount < 1}>
      {pdfLoading ? "다운로드 중..." : "OMR PDF 다운로드"}
    </Button>
  );

  return (
    <div className={`${styles.builder} ${layout === "modal" ? styles.modal : styles.page}`}>
      <section className={styles.controls} aria-label="OMR 답안지 설정">
        <div className={styles.group}>
          <div className={styles.groupTitle}>시험 정보</div>

          <label className={styles.field}>
            <span>시험명</span>
            <input
              type="text"
              value={examTitle}
              onChange={(e) => setExamTitle(e.target.value)}
              className="ds-input"
              placeholder="제1회 단원평가"
            />
          </label>

          <label className={styles.field}>
            <span>강의명</span>
            <input
              type="text"
              value={lectureName}
              onChange={(e) => setLectureName(e.target.value)}
              className="ds-input"
              placeholder="선택 입력"
            />
          </label>

          <label className={styles.field}>
            <span>차시명</span>
            <input
              type="text"
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              className="ds-input"
              placeholder="선택 입력"
            />
          </label>
        </div>

        {guidedPrint && downloadButton}

        <div className={styles.group}>
          <div className={styles.groupTitle}>문항 설정</div>
          {countsEditable ? (
            <>
              <div className={styles.formatField}>
                <span className={styles.fieldLabel}>답안지 구성</span>
                <div className={styles.segmentGroup} role="radiogroup" aria-label="답안지 구성">
                  {([
                    ["choice", "객관식만"],
                    ["mixed", "혼합형"],
                    ["essay", `${essayLabel}만`],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={format === value}
                      className={`${styles.segmentButton} ${format === value ? styles.segmentButtonActive : ""}`}
                      onClick={() => changeFormat(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`${styles.countGrid} ${format !== "mixed" ? styles.singleCount : ""}`}>
                {format !== "essay" && (
                  <label className={styles.field}>
                    <span>객관식 문항 수</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_MC_COUNT}
                      value={mcCount}
                      onChange={(e) => setClampedMcCount(e.target.value)}
                      className="ds-input"
                    />
                  </label>
                )}
                {format !== "choice" && (
                  <label className={styles.field}>
                    <span>{essayLabel} 문항 수</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_ESSAY_COUNT}
                      value={essayCount}
                      onChange={(e) => setClampedEssayCount(e.target.value)}
                      className="ds-input"
                    />
                  </label>
                )}
              </div>
            </>
          ) : (
            <div className={styles.summary}>
              {mcCount > 0 && <span>객관식 {mcCount}문항</span>}
              {mcCount > 0 && essayCount > 0 && <span> · </span>}
              {essayCount > 0 && <span>{essayLabel} {essayCount}문항</span>}
              {totalCount === 0 && <span>문항 없음</span>}
              <span> · 총 {totalCount}문항</span>
            </div>
          )}
          {essayCount > 0 && (
            <EssayNumberingField
              value={examNumbering?.pendingValue ?? essayNumbering}
              onChange={examNumbering?.select ?? setToolNumbering}
              numbers={params.essay_question_numbers ?? Array.from({ length: essayCount }, (_, index) => mcCount + index + 1)}
              disabled={pdfLoading || examNumbering?.saving}
              help={examNumbering
                ? examNumbering.saving ? "시험에 번호를 저장하는 중입니다…" : "선택하면 이 시험의 OMR과 성적표에 함께 적용됩니다."
                : "선택한 번호로 미리보기와 PDF를 만듭니다."}
            />
          )}
          {examNumbering?.error && <p className={styles.optionHelp} role="alert">{examNumbering.error}</p>}
        </div>

        <div className={styles.group}>
          <div className={styles.groupTitle}>답안 영역</div>
          <div className={styles.optionRow}>
            <div className={styles.optionCopy}>
              <span className={styles.optionLabel}>서술형 작성 공간</span>
              <span className={styles.optionHelp}>
                {essayCount > 0
                  ? `${essayLabel} ${essayCount}문항의 작성칸이 포함됩니다.`
                  : mcCount > MAX_MC_WITH_OPTIONAL_ESSAY_AREA
                    ? `객관식 ${MAX_MC_WITH_OPTIONAL_ESSAY_AREA + 1}문항부터는 객관식 영역을 넓게 사용합니다.`
                    : mcCount > 0
                      ? includeOptionalEssayArea
                        ? "오른쪽에 메모나 풀이를 적을 수 있는 작성칸을 함께 둡니다."
                        : "객관식 답안만 남기고 오른쪽 작성칸은 넣지 않습니다."
                      : "문항 수를 입력하면 설정할 수 있습니다."}
              </span>
            </div>
            {canIncludeOptionalEssayArea ? (
              <div className={styles.areaChoices} role="radiogroup" aria-label="서술형 작성 공간">
                <button
                  type="button"
                  role="radio"
                  aria-checked={essayAreaChecked}
                  className={`${styles.areaChoice} ${essayAreaChecked ? styles.areaChoiceActive : ""}`}
                  onClick={() => setIncludeOptionalEssayArea(true)}
                >
                  표시
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!essayAreaChecked}
                  className={`${styles.areaChoice} ${!essayAreaChecked ? styles.areaChoiceActive : ""}`}
                  onClick={() => setIncludeOptionalEssayArea(false)}
                >
                  숨김
                </button>
              </div>
            ) : (
              <span className={styles.areaStatus}>{essayCount > 0 ? "포함" : "없음"}</span>
            )}
          </div>
          {essayCount > 0 && <OmrEssayScoreMarksOption marks={marks} disabled={pdfLoading} />}
        </div>

        <OmrPrintFields draft={draft} setDraft={setDraft} mc={mcCount} essays={essayCount} exam={targetType === "exam"} />
        {issue && <div className={styles.paperError} role="alert">{issue}</div>}
        <div className={styles.selectionSummary} aria-live="polite">
          <span>현재 구성</span>
          <strong>{formatLabel} · 총 {totalCount}문항</strong>
          <small>{areaLabel}</small>
          {params.packet_pages && <small>묶음 {params.packet_pages}쪽 · {params.copies}부 · 복사 금지</small>}
        </div>

        <div className={styles.actions}>
          {!guidedPrint && downloadButton}
          <Button type="button" intent="secondary" size="md" className="w-full" onClick={loadPreview} disabled={previewLoading || !!print.error || totalCount < 1}>
            <RefreshCw size={15} aria-hidden="true" />
            {previewLoading ? "생성 중..." : "미리보기 새로고침"}
          </Button>
        </div>
      </section>

      <section ref={previewRef} className={styles.preview} aria-label="OMR 답안지 미리보기">
        {issue ? <div className={styles.previewEmpty}>{issue}</div> : examNumbering?.saving ? (
          <div className={styles.previewEmpty} role="status">저장한 번호로 미리보기를 갱신합니다…</div>
        ) : previewHtml ? (
          <iframe
            srcDoc={previewHtml}
            className={styles.previewFrame}
            title="OMR 답안지 미리보기"
            sandbox="allow-same-origin"
          />
        ) : (
          <div className={styles.previewEmpty}>
            {previewLoading
              ? "미리보기 로딩 중..."
              : totalCount < 1
                ? "문항 수를 1개 이상 입력하면 미리보기가 나타납니다."
                : "미리보기를 준비 중입니다."}
          </div>
        )}
      </section>
    </div>
  );
}
