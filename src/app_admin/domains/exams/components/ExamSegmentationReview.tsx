import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { segmentationWarnings } from "@/shared/ui/assessment/segmentationWarnings";
import { useJeongseongwonProgram } from "@/shared/program";
import { workbookKey, workbookKeyProblem } from "@/shared/scoring/workbookAnswer";
import { WorkbookAnswerField } from "@/shared/ui/assessment/WorkbookAnswerField";
import { Badge, Button, EmptyState } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";

import {
  approveSegmentationReview,
  fetchSegmentationReview,
  type SegmentationReview,
  type SegmentationReviewItem,
} from "../api/segmentationReview";
import { adminExamsQueryKeys } from "../queryKeys";
import QuestionImages from "./QuestionImages";
import imageStyles from "./QuestionImages.module.css";
import styles from "./ExamSegmentationReview.module.css";

type ExplanationVariant = "reconstructed" | "source_attachment";
type DraftItem = SegmentationReviewItem & {
  numberInput: string;
  answerInput: string;
  explanationVariant: ExplanationVariant;
  attachmentVersion?: string;
  includeExplanationText: boolean;
};

const SOURCE_ISSUE_LABELS: Record<string, string> = {
  ambiguous_question_numbers: "중복되거나 대응이 불확실한 원번호",
  missing_question_numbers: "누락이 의심되는 문항",
  unmatched_answer_numbers: "연결되지 않은 정답",
  unmatched_teacher_explanation_numbers: "연결되지 않은 해설",
  question_image_quality: "이미지 확인 필요",
  answer_coverage_incomplete: "일부 문항의 정답을 인식하지 못했습니다.",
  explanation_coverage_incomplete: "일부 문항의 해설을 인식하지 못했습니다.",
  answer_source_processing_failed: "정답지 처리에 실패해 원본 검수가 필요합니다.",
  explanation_source_processing_failed: "해설지 처리에 실패해 원본 검수가 필요합니다.",
  answer_source_preserved_manual_review: "정답지 원본은 보존했으며 직접 입력이 필요합니다.",
  explanation_source_preserved_manual_review: "해설지 원본은 보존했으며 직접 확인이 필요합니다.",
  answer_entries_not_recognized: "정답지에서 번호별 정답을 찾지 못했습니다.",
  explanation_entries_not_recognized: "해설지에서 번호별 해설을 찾지 못했습니다.",
};

function reviewIssues(data: SegmentationReview) {
  const numbers = new Map<string, number[]>([
    ["ambiguous_question_numbers", data.ambiguous_question_numbers],
    ["missing_question_numbers", data.missing_question_numbers],
    ["unmatched_answer_numbers", data.unmatched_answer_numbers],
    ["unmatched_teacher_explanation_numbers", data.unmatched_teacher_explanation_numbers],
    ["question_image_quality", data.items.filter((item) => item.quality_flags.length).map((item) => item.number)],
  ]);
  const details = [...numbers.keys()].filter((code) => numbers.get(code)?.length);
  return [...new Set([...details, ...data.source_issues])].map((code) => ({
    code,
    label: Object.prototype.hasOwnProperty.call(SOURCE_ISSUE_LABELS, code)
      ? SOURCE_ISSUE_LABELS[code] : "원본과 대조할 항목이 있습니다.",
    numbers: numbers.get(code) ?? [],
  }));
}

function numberRanges(numbers: number[]) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    ranges.push(first === sorted[i] ? String(first) : `${first}~${sorted[i]}`);
  }
  return ranges.join(", ");
}

function ProblemCropPreview({
  item,
  failed,
  onFailure,
}: {
  item: DraftItem;
  failed: boolean;
  onFailure: () => void;
}) {
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const sourceUrl = item.crop_adjustable && !failed
    ? item.explanation_image_url
    : item.problem_image_url;

  if (!sourceUrl) {
    return <div className={styles.missing}>문제 이미지 없음</div>;
  }
  if (!item.crop_adjustable || failed) {
    return <img src={sourceUrl} alt={`${item.numberInput}번 문제 후보`} loading="lazy" />;
  }

  const cropHeight = dimensions
    ? Math.max(1, Math.round(dimensions.height * item.problem_crop_ratio))
    : 0;
  return (
    <div className={styles.cropPreviewWrap}>
      <img
        className={styles.measureImage}
        src={item.explanation_image_url}
        alt=""
        onError={onFailure}
        onLoad={(event) => {
          setDimensions({
            width: event.currentTarget.naturalWidth,
            height: event.currentTarget.naturalHeight,
          });
        }}
      />
      {dimensions ? (
        <svg
          className={styles.cropPreview}
          viewBox={`0 0 ${dimensions.width} ${cropHeight}`}
          role="img"
          aria-label={`${item.numberInput}번 문제 영역 미리보기`}
        >
          <image
            href={item.explanation_image_url}
            width={dimensions.width}
            height={dimensions.height}
            preserveAspectRatio="xMinYMin meet"
          />
        </svg>
      ) : (
        <div className={styles.missing}>문제 영역 미리보기 준비 중…</div>
      )}
    </div>
  );
}

export default function ExamSegmentationReview({
  examId,
  onApproved,
}: {
  examId: number;
  onApproved?: () => void;
}) {
  const review = useQuery({
    queryKey: adminExamsQueryKeys.segmentationReview(examId),
    queryFn: () => fetchSegmentationReview(examId),
  });
  if (review.isLoading) {
    return <EmptyState mode="embedded" scope="panel" tone="loading" title="문항·해설 맞춤 확인 준비 중…" />;
  }
  const retry = (
    <Button intent="secondary" size="sm" loading={review.isFetching} onClick={() => void review.refetch()}>
      검수 후보 다시 불러오기
    </Button>
  );
  const data = review.data;
  if (!data) {
    return (
      <EmptyState
        mode="embedded"
        scope="panel"
        tone="error"
        title="검수 후보를 불러오지 못했습니다."
        description={extractApiError(review.error, "잠시 후 다시 시도해 주세요.")}
        actions={retry}
      />
    );
  }

  // A new upload replaces the proposal IDs. Renewing signed URLs for the same
  // candidates must keep the teacher's edits, including on a failed refetch.
  return (
    <>
      {review.isError && (
        <div role="alert" className={styles.partialNotice}>
          최신 검수 후보를 확인하지 못했습니다. 입력한 내용은 유지됩니다.
          {retry}
        </div>
      )}
      <ReviewForm
        key={JSON.stringify([examId, data.items[0]?.id])}
        examId={examId}
        data={data}
        readError={review.isError}
        onApproved={onApproved}
      />
    </>
  );
}

function ReviewForm({ examId, data, readError, onApproved }: {
  examId: number;
  data: SegmentationReview;
  readError: boolean;
  onApproved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ row: DraftItem; kind: "problem" | "explanation" } | null>(null);
  const [edits, setEdits] = useState<Record<number, Partial<DraftItem>>>({});
  const [mixedEdit, setMixedEdit] = useState<{ previous: number; input: string } | null>(null);
  const [failedPreviews, setFailedPreviews] = useState<Record<number, string>>({});
  const previewFailed = (item: DraftItem) => item.crop_adjustable &&
    (!item.explanation_image_url || failedPreviews[item.id] === item.explanation_image_url);
  const [acknowledged, setAcknowledged] = useState<string | null>(null);
  const replacing = data.existing_question_numbers.length > 0;
  const jsw = useJeongseongwonProgram();
  const workbook = new Map(data.items.flatMap(item => {
    const spec = jsw && !replacing && workbookKey(item.answer);
    return spec ? [[item.id, spec] as const] : [];
  }));
  const eligible = new Set(data.existing_question_numbers);
  const items: DraftItem[] = data.items.map((item) => ({
    ...item,
    included: item.included && (!replacing || eligible.has(item.number)),
    numberInput: String(item.number),
    answerInput: item.answer,
    explanationVariant: "reconstructed",
    includeExplanationText: !item.explanation_text_requires_review,
    ...edits[item.id],
    // The separate image list can replace a solution without closing this review.
    // Never let a stale full-page choice overwrite the new manual crop at approval.
    ...(item.manual_explanation && edits[item.id]?.attachmentVersion !== item.image_version
      ? { explanationVariant: "reconstructed" as const } : {}),
    ...(!item.crop_adjustable ? { problem_crop_ratio: item.problem_crop_ratio } : {}),
  }));
  const issues = reviewIssues(data);
  const needsCheck = replacing || data.requires_segmentation_acknowledgement;
  // Signed URLs rotate on refetch. Only changes to the reviewed facts invalidate consent.
  const warnings = needsCheck ? JSON.stringify([
    issues, data.grading_mode, data.choice_question_count, data.existing_question_numbers,
    data.items.map((item) => [
      item.id, item.image_version, item.number, item.detected_number, item.page_index, item.included,
      item.answer, item.explanation_text, item.problem_crop_ratio, item.quality_flags,
    ]),
  ]) : null;
  const checked = needsCheck && acknowledged === warnings;
  const selected = items.filter((item) => item.included);
  const excluded = items.filter((item) => !item.included).map(item => item.number);
  const parsedNumbers = selected.map((item) => Number(item.numberInput));
  const hasInvalidNumber = parsedNumbers.some(
    (number) => !Number.isInteger(number) || number < 1 || number > 999,
  );
  const hasDuplicateNumber = new Set(parsedNumbers).size !== parsedNumbers.length;
  const hasInvalidAnswer = !replacing && selected.some((item) => item.answerInput.length > 500);
  const mixed = !replacing && data.grading_mode === "mixed";
  const usesOmr = !replacing && (data.grading_mode === "choice" || mixed);
  const incompleteMix = mixed && selected.length < 2;
  const needsNumbering = usesOmr && selected.length > 0 && (
    hasInvalidNumber || hasDuplicateNumber || parsedNumbers.some((n) => n > selected.length)
  );
  const mixedInput = mixedEdit?.previous === data.choice_question_count
    ? mixedEdit.input : String(data.choice_question_count || "");
  const choiceCount = mixed ? Number(mixedInput) : data.grading_mode === "choice" ? selected.length : 0;
  const invalidMix = mixed && (!Number.isInteger(choiceCount) || choiceCount < 1 || choiceCount >= selected.length);
  const missingAnswers = !replacing && data.answer_source_requested && !needsNumbering && !invalidMix
    ? selected.filter((item) => Number(item.numberInput) <= choiceCount && !item.answerInput.trim())
      .map((item) => item.numberInput)
    : [];
  function selectionProblem() {
    if (!selected.length) return "수록할 문항을 하나 이상 선택해 주세요.";
    if (hasInvalidNumber) return "문항 번호는 1~999 사이의 정수로 입력해 주세요.";
    if (replacing && parsedNumbers.some(n => !eligible.has(n))) return "교체 가능한 기존 문항 번호를 입력하거나 해당 후보를 제외해 주세요.";
    if (hasDuplicateNumber) return "수록할 문항 번호가 중복되었습니다.";
    if (hasInvalidAnswer) return "정답은 문항당 500자 이내로 입력해 주세요.";
    for (const item of selected) {
      const spec = workbook.get(item.id);
      if (!spec) continue;
      const issue = workbookKeyProblem(spec, item.answerInput);
      if (issue) return `${item.numberInput}번 ${issue}`;
      if (!needsNumbering && !invalidMix && Number(item.numberInput) > choiceCount) {
        return `${item.numberInput}번은 워크북 자동 채점 문항입니다. 선택형 범위에 포함해 주세요.`;
      }
    }
    if (incompleteMix) return "혼합형은 선택형과 답변형을 각각 한 문항 이상 수록해 주세요. 빠진 문항이 있으면 원본을 다시 올려 주세요.";
    if (invalidMix) return "선택형 문항 수를 확인하거나 빠진 문항을 보완해 주세요.";
    if (items.some((item, index) => item.included && previewFailed(item)
        && item.problem_crop_ratio !== data.items[index].problem_crop_ratio)) {
      return "미리보기를 다시 불러오거나 문제 영역을 처음 높이로 되돌려 주세요.";
    }
    if (needsNumbering) return workbook.size ? "워크북 수록 번호를 정리해 주세요." : "OMR 수록 번호를 정리해 주세요.";
    if (missingAnswers.length) return `선택형 ${missingAnswers.join(", ")}번 정답을 입력해 주세요.`;
    return "";
  }
  const problem = selectionProblem();
  const canApprove = !readError && (!needsCheck || checked) && !problem;
  const answerCount = selected.filter((item) => item.answerInput.trim().length > 0).length;
  const teacherExplanationCount = selected.filter(
    (item) => item.has_teacher_explanation,
  ).length;
  const usesHangulBodyEndnotes = items.some(
    (item) => item.engine === "hwp_body_endnote" || item.engine === "hwpx_body_endnote",
  );

  const approve = useMutation({
    mutationFn: () =>
      approveSegmentationReview(
        examId,
        items.map((item, index) => ({
          id: item.id,
          image_version: item.image_version || undefined,
          number: item.included ? Number(item.numberInput) : item.number,
          included: item.included,
          problem_crop_ratio: !replacing && item.included && item.crop_adjustable &&
            item.problem_crop_ratio !== data.items[index].problem_crop_ratio
            ? item.problem_crop_ratio
            : undefined,
          explanation_variant: item.explanationVariant,
          ...(!replacing ? { answer: item.answerInput.trim() } : {}),
          include_explanation_text: !replacing && Boolean(item.explanation_text && item.includeExplanationText),
        })),
        checked,
        replacing ? { review_existing_images: true } : data.grading_mode ? {
          reviewed_grading_mode: data.grading_mode,
          reviewed_choice_count: data.choice_question_count,
          ...(mixed ? { mixed_choice_count: choiceCount } : {}),
        } : undefined,
      ),
    onSuccess: async (result) => {
      feedback.success(replacing
        ? `기존 ${selected.length}개 문항의 이미지를 반영했습니다.`
        : `${result.total_questions}개 문항을 확정했습니다.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.adminExam(examId) }),
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.examQuestions(examId) }),
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.examExplanations(examId) }),
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.questionImages(examId) }),
        queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.segmentationReview(examId) }),
      ]);
      onApproved?.();
    },
    onError: (error: unknown) => {
      feedback.error(extractApiError(error, "문항을 확정하지 못했습니다."));
      void queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.segmentationReview(examId) });
    },
  });

  const update = (id: number, patch: Partial<DraftItem>) => {
    setAcknowledged(null);
    setEdits((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  };

  const renumber = () => {
    const ordered = hasInvalidNumber || hasDuplicateNumber
      ? selected
      : [...selected].sort((a, b) => Number(a.numberInput) - Number(b.numberInput));
    setAcknowledged(null);
    setEdits((current) => {
      const next = { ...current };
      ordered.forEach((item, i) => {
        next[item.id] = { ...current[item.id], numberInput: String(i + 1) };
      });
      return next;
    });
  };

  return (
    <section className={styles.review} aria-labelledby="segmentation-review-title">
      {editing && <QuestionImages examId={examId}
        initial={{
          ...editing,
          attachment: editing.kind === "explanation" && editing.row.explanationVariant === "source_attachment"
            ? editing.row.source_attachment_image_url : undefined,
          previewRatio: editing.row.problem_crop_ratio,
          preview: editing.kind === "problem" && editing.row.crop_adjustable && !previewFailed(editing.row)
            ? <ProblemCropPreview item={editing.row} failed={false} onFailure={() => setFailedPreviews(current => ({
              ...current, [editing.row.id]: editing.row.explanation_image_url,
            }))} /> : undefined,
        }}
        onSaved={(id, kind) => {
          update(id, kind === "explanation" ? { explanationVariant: "reconstructed" } : {});
          feedback.success("검수 이미지가 저장됐습니다. 문항을 확인한 뒤 확정해 주세요.");
        }}
        onClose={() => setEditing(null)}
      />}
      <header className={styles.reviewHeader}>
        <div>
          <span className={styles.eyebrow}>확정 전 마지막 확인</span>
          <h3 id="segmentation-review-title">{replacing ? "기존 문항 이미지 검수" : "문항·정답·해설 맞춤 확인"}</h3>
          {replacing ? <p>기존 문항에 새 문제·해설 이미지만 반영합니다.
            기존 문항 번호와 정답, 배점, 채점 설정은 유지됩니다. 원본 번호와 반영할 번호를 대조해 주세요.</p>
            : <p>원본의 문항 번호와 정답·해설을 대조해 주세요. 확정하기 전까지는 검수 후보로 남습니다.</p>}
        </div>
        <div className={styles.counts} aria-label="검수 현황">
          <strong>{selected.length}</strong><span>수록</span>
          {replacing ? <><strong>{excluded.length}</strong><span>제외</span></> : <><strong>{answerCount}</strong><span>정답</span></>}
          <strong>{teacherExplanationCount}</strong><span>원본 해설</span>
        </div>
      </header>

      <div className={styles.sourceLine}>
        <Badge tone="info" shape="square">{data.source_filename ? "원본 보존" : "직접 등록"}</Badge>
        {usesHangulBodyEndnotes && (
          <Badge tone="success" shape="square">한글 본문·미주 분리</Badge>
        )}
        {data.source_filename && <span>{data.source_filename}</span>}
        {!replacing && items.some(item => item.manual_images) && (
          <span>직접 수정한 이미지가 있어 원본 재인식은 잠깁니다. 빠진 문항은 확정 전에 추가하세요. 확정 후에도 이미지 교체는 가능합니다.</span>
        )}
      </div>

      {replacing && (
        <div className={styles.numberNotice}>
          <div>
            <strong>교체 가능한 기존 번호 {eligible.size ? numberRanges([...eligible]) + "번" : "없음"}</strong>
            <p>이미 직접 수정한 문항은 보호됩니다. 대상 번호 밖의 후보는 처음에 제외합니다.
              연결을 바꾸려면 후보를 수록하고 교체 가능한 번호를 한 번씩만 지정하세요.</p>
            {excluded.length > 0 && <p aria-live="polite">후보 {numberRanges(excluded)}번은 반영하지 않습니다.
              확정하면 제외한 후보는 사라지고 교체하지 않은 기존 문항은 유지됩니다.</p>}
          </div>
        </div>
      )}
      {(data.paired_source_status === "partial" || data.requires_segmentation_acknowledgement || issues.length > 0) && (
        <div className={styles.partialNotice} role="alert">
          <div>
            <strong>부분 인식 · 확정 전 보완 필요</strong>
            {replacing ? <p>원본을 대조해 일치하는 이미지만 수록하세요. 정답 인식 결과는 반영하지 않습니다.</p>
              : <p>정답은 아래에서 고칠 수 있습니다. 빠진 문항이 있으면 확정 전에 원본을 보완해 다시 올려 주세요.</p>}
            {!replacing && data.ambiguous_question_numbers.length > 0 && (
              <p>같은 번호가 여러 번 나오면 쪽별로 원본을 대조하고 비어 있는 정답을 입력해 주세요.</p>
            )}
          </div>
          <ul>
            {issues.map(({ code, label, numbers }) => (
              <li key={code}>
                {label}
                {numbers.length > 0 && <strong> {numbers.join(", ")}번</strong>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {workbook.size > 0 && <div className={styles.numberNotice}>
        <div><strong>워크북 정답 확인</strong>
          <p>유형과 정답을 원본과 대조하세요. 선택형으로 저장하고 학생 온라인 제출 또는 교사 답안 입력으로 채점합니다. 선지 OMR은 사용할 수 없습니다.</p>
        </div>
      </div>}
      {needsNumbering && !incompleteMix && (
        <div className={styles.numberNotice} role="status">
          <div>
            <strong>{workbook.size ? "워크북" : "OMR"} 수록 번호 확인</strong>
            <p>수록한 문항만 {hasInvalidNumber || hasDuplicateNumber ? "화면" : "현재 번호"} 순서로
              1번부터 이어서 매깁니다. 원본 번호와 입력한 정답은 유지됩니다.</p>
          </div>
          <Button type="button" intent="secondary" onClick={renumber} disabled={approve.isPending || readError}>
            수록 번호 정리
          </Button>
        </div>
      )}
      {mixed && !incompleteMix && (
        <div className={styles.numberNotice}>
          <div>
            <strong>혼합형 채점 범위</strong>
            <p aria-live="polite">
              {invalidMix
                ? `수록한 ${selected.length}문항 중 선택형을 1~${selected.length - 1}개로 지정해 주세요.`
                : `수록 번호 1~${choiceCount}번은 선택형, 나머지 ${selected.length - choiceCount}개는 답변형입니다.`}
              {!invalidMix && choiceCount !== data.choice_question_count &&
                ` 확정하면 시험의 선택형 문항 수가 ${data.choice_question_count}개에서 ${choiceCount}개로 바뀝니다.`}
            </p>
          </div>
          <label className={styles.mixedCount}>
            선택형 문항 수
            <input
              type="number"
              min={1}
              max={selected.length - 1}
              value={mixedInput}
              inputMode="numeric"
              disabled={approve.isPending || readError}
              aria-invalid={invalidMix}
              onChange={(event) => {
                setAcknowledged(null);
                setMixedEdit({ previous: data.choice_question_count, input: event.target.value });
              }}
            />
          </label>
        </div>
      )}
      <div className={styles.list}>
        {items.map((item, index) => (
          <article
            key={item.id}
            className={`${styles.card} ${item.included ? "" : styles.excluded}`}
          >
            <div className={styles.cardRail}>
              <label>
                <span>
                  {mixed && item.included && !invalidMix && !needsNumbering
                    ? (Number(item.numberInput) <= choiceCount ? "선택형 " : "답변형 ") : ""}
                  {replacing ? "반영할 번호" : "문항 번호"}
                </span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  inputMode="numeric"
                  value={item.numberInput}
                  disabled={!item.included || approve.isPending}
                  aria-invalid={replacing && item.included && !eligible.has(Number(item.numberInput))}
                  aria-label={`${item.position}번째 후보 문항 번호`}
                  onChange={(event) => update(item.id, { numberInput: event.target.value })}
                />
              </label>
              {replacing ? <span className={styles.sourceNumber}>후보 {item.number}번</span> : <label className={styles.answerField}>
                <span>
                  {workbook.has(item.id) ? "정답은 이미지 아래" : "정답"}
                  {item.answer_missing && <em>미인식</em>}
                </span>
                {!workbook.has(item.id) && <input
                  type="text"
                  value={item.answerInput}
                  maxLength={500}
                  disabled={!item.included || approve.isPending}
                  aria-label={`${item.numberInput}번 정답`}
                  placeholder="직접 입력"
                  onChange={(event) => update(item.id, { answerInput: event.target.value })}
                />}
                {item.answer_source_image_url && (
                  <a
                    href={item.answer_source_image_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    정답지 원본 보기
                  </a>
                )}
              </label>}
              <button
                type="button"
                aria-pressed={item.included}
                disabled={approve.isPending}
                onClick={() => update(item.id, { included: !item.included })}
              >
                {item.included ? "수록" : "제외"}
              </button>
            </div>

            <figure className={styles.proofPane}>
              <figcaption>
                문제 이미지
                <Button type="button" size="sm" intent="secondary" disabled={readError || approve.isPending}
                  onClick={() => setEditing({ row: item, kind: "problem" })}>
                  {item.problem_image_url ? "확대·수정" : "문제 등록"}
                </Button>
                <span className={styles.sourceNumber}>
                  {item.engine === "manual" ? "직접 등록" : `원본 ${item.page_index + 1}쪽`}
                  {item.detected_number != null && !item.quality_flags.includes("number_unverified")
                    ? ` · ${item.detected_number}번` : ""}
                </span>
                {item.quality_flags.length > 0 && (
                  <span className={styles.imageWarning}>
                    {segmentationWarnings(item.quality_flags).join(" · ") || "이미지 확인 필요"}
                  </span>
                )}
              </figcaption>
              {item.problem_image_url ? (
                <button className={imageStyles.inspect} type="button" disabled={approve.isPending || readError}
                  aria-label={`${item.numberInput}번 문제 확대·수정`} onClick={() => setEditing({ row: item, kind: "problem" })}>
                <ProblemCropPreview
                  item={item}
                  failed={previewFailed(item)}
                  onFailure={() => {
                    setFailedPreviews((current) => ({ ...current, [item.id]: item.explanation_image_url }));
                    setAcknowledged(null);
                  }}
                />
                </button>
              ) : <div className={styles.missing}>문제 이미지 없음</div>}
              {previewFailed(item) ? (
                <div role="alert" className={styles.cropControl}>
                  조절용 원본을 불러오지 못해 기존 문제 이미지를 표시합니다.
                  <Button type="button" intent="secondary" size="sm" disabled={approve.isPending} onClick={() => {
                    setFailedPreviews((current) => ({ ...current, [item.id]: "" }));
                    void queryClient.invalidateQueries({ queryKey: adminExamsQueryKeys.segmentationReview(examId) });
                  }}>
                    미리보기 다시 불러오기
                  </Button>
                </div>
              ) : !replacing && item.crop_adjustable && (
                <label className={styles.cropControl}>
                  <span>
                    문제 영역 높이
                    <output>{Math.round(item.problem_crop_ratio * 100)}%</output>
                  </span>
                  <input
                    type="range"
                    min={8}
                    max={98}
                    step={1}
                    value={Math.round(item.problem_crop_ratio * 100)}
                    disabled={!item.included || approve.isPending}
                    onChange={(event) => update(item.id, {
                      problem_crop_ratio: Number(event.target.value) / 100,
                    })}
                    aria-label={`${item.numberInput}번 문제 영역 높이`}
                  />
                  <small>풀이가 보이면 줄이고, 문제·보기·도표가 잘리면 늘려 주세요.</small>
                </label>
              )}
              {item.crop_adjustable && item.problem_crop_ratio !== data.items[index].problem_crop_ratio && (
                <Button type="button" intent="secondary" size="sm" disabled={approve.isPending}
                  onClick={() => update(item.id, { problem_crop_ratio: data.items[index].problem_crop_ratio })}>
                  처음 높이로 되돌리기
                </Button>
              )}
            </figure>

            <figure className={`${styles.proofPane} ${styles.explanationPane}`}>
              <figcaption>
                {item.explanationVariant === "source_attachment"
                  ? item.source_render_mode === "source_region_preserved" ? "원본 페이지" : "삽입 그림 원본"
                  : item.manual_explanation ? "직접 등록한 해설" : "번호 확정 원문 해설"}
                <Button type="button" size="sm" intent="secondary" disabled={readError || approve.isPending}
                  onClick={() => setEditing({ row: item, kind: "explanation" })}>
                  {item.explanation_image_url ? "확대·수정" : "해설 등록"}
                </Button>
                {item.explanation_page_index != null && (
                  <span className={styles.sourceNumber}>해설 원본 {item.explanation_page_index + 1}쪽</span>
                )}
                {item.has_teacher_explanation && <Badge tone="success" size="sm">보존됨</Badge>}
                {item.explanation_missing && <Badge tone="warning" size="sm">미인식</Badge>}
              </figcaption>
              {item.source_attachment_image_url && (
                <div className={styles.explanationVariant} role="group" aria-label={`${item.numberInput}번 해설 원본 선택`}>
                  <button
                    type="button"
                    data-active={item.explanationVariant === "reconstructed" ? "" : undefined}
                    disabled={!item.included || approve.isPending}
                    onClick={() => update(item.id, { explanationVariant: "reconstructed" })}
                  >
                    {item.manual_explanation ? "직접 등록" : item.source_render_mode === "source_region_preserved" ? "해설 영역" : "본문·수식"} <small>권장</small>
                  </button>
                  <button
                    type="button"
                    data-active={item.explanationVariant === "source_attachment" ? "" : undefined}
                    disabled={!item.included || approve.isPending}
                    onClick={() => update(item.id, {
                      explanationVariant: "source_attachment", attachmentVersion: item.image_version,
                    })}
                  >
                    {item.source_render_mode === "source_region_preserved" ? "원본 페이지" : "삽입 그림"} <small>직접 확인</small>
                  </button>
                </div>
              )}
              {(item.explanationVariant === "source_attachment"
                ? item.source_attachment_image_url
                : item.explanation_image_url) ? (
                <button className={imageStyles.inspect} type="button" disabled={approve.isPending || readError}
                  aria-label={`${item.numberInput}번 해설 확대·수정`} onClick={() => setEditing({ row: item, kind: "explanation" })}>
                <img
                  src={item.explanationVariant === "source_attachment"
                    ? item.source_attachment_image_url
                    : item.explanation_image_url}
                  alt={`${item.numberInput}번 ${item.explanationVariant === "source_attachment" ? "삽입 그림" : "번호 확정 원문 해설"}`}
                  loading="lazy"
                />
                </button>
              ) : (replacing || !item.explanation_text) && <div className={styles.missing}>연결된 해설 없음</div>}
              {!replacing && item.explanation_text && (item.explanation_text_requires_review || !item.explanation_image_url) && (
                <div className={styles.ocrText}>
                  <Badge tone="warning" size="sm">원본 자동 인식 · 검수 필요</Badge>
                  <p>{item.explanation_text}</p>
                  <label>
                    <input
                      type="checkbox"
                      checked={item.includeExplanationText}
                      disabled={!item.included || approve.isPending}
                      onChange={(event) => update(item.id, { includeExplanationText: event.target.checked })}
                    />
                    이 텍스트가 원본과 같을 때만 해설로 저장
                  </label>
                </div>
              )}
              {item.source_attachment_image_url && (
                <small className={styles.explanationGuidance} data-warning={item.explanationVariant === "source_attachment" ? "" : undefined}>
                  {item.manual_explanation && item.explanationVariant === "reconstructed" && item.source_render_mode === "source_region_preserved"
                    ? "직접 등록한 해설이 저장됩니다. 원본 페이지를 선택하면 그 페이지 전체가 해설로 저장됩니다."
                    : item.source_render_mode === "source_region_preserved"
                    ? "해설 영역에 빠진 풀이가 있으면 원본 페이지와 대조해 잘라 주세요."
                    : item.manual_explanation ? "저장한 해설과 원본을 대조해 주세요."
                    : item.explanationVariant === "source_attachment"
                    ? "삽입 그림에는 표지나 인접 문항이 섞일 수 있습니다. 왼쪽 문제와 같을 때만 확정하세요."
                    : "한글 미주 번호에 직접 연결된 본문과 수식을 재현했습니다."}
                </small>
              )}
            </figure>
            {workbook.has(item.id) && <div className={styles.workbookKey}>
              <WorkbookAnswerField
                spec={workbook.get(item.id)!}
                keyPrefix={workbook.get(item.id)!.prefix}
                value={item.answerInput}
                disabled={!item.included || approve.isPending}
                label={`${item.numberInput}번 정답`}
                onChange={value => update(item.id, { answerInput: value })}
              />
            </div>}
          </article>
        ))}
      </div>

      <footer className={styles.reviewFooter}>
        <div className={styles.confirmation}>
          {needsCheck && (
            <label data-checked={checked}>
              <input
                type="checkbox"
                checked={checked}
                disabled={approve.isPending || readError}
                onChange={(event) => setAcknowledged(event.target.checked ? warnings : null)}
              />
              {replacing ? "원본과 대조해 교체할 번호와 제외한 후보를 확인했습니다."
                : "원본과 대조해 경고 항목과 수록할 문항을 확인했습니다."}
            </label>
          )}
          <div role={hasInvalidNumber || hasDuplicateNumber || hasInvalidAnswer ? "alert" : undefined} aria-live="polite">
            {problem || (replacing ? `기존 ${selected.length}개 문항의 이미지를 반영합니다.`
              : `${selected.length}개 문항을 확정하면 채점과 오답노트에 바로 연결됩니다.`)}
          </div>
        </div>
        <Button
          intent="primary"
          disabled={!canApprove || approve.isPending}
          loading={approve.isPending}
          onClick={() => approve.mutate()}
        >
          {approve.isPending ? "확정 중" : replacing ? `${selected.length}개 문항 이미지 반영` : `${selected.length}개 문항 확정`}
        </Button>
      </footer>
    </section>
  );
}
