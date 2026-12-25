// ====================================================================================================
// FILE: src/features/materials/sheets/components/editor/SheetsEditorBody.tsx
// ====================================================================================================
// SSOT ALIGN:
// - Materials(Sheets) 화면은 template Exam.id를 기준으로 편집한다.
// - Submissions 도메인 연동(제출 목록/수동수정/재시도)을 "Sheet 탭" 안에서 운영자가 처리할 수 있게 한다.
// - Submissions list: GET /submissions/exams/<exam_id>/
// - Manual edit: POST /submissions/submissions/<submission_id>/manual-edit/
// - Retry: POST /submissions/submissions/<submission_id>/retry/

import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import {
  getSheetApi,
  getSheetQuestionsApi,
  getSheetAnswerKeyApi,
  patchSheetQuestionScoreApi,
  upsertSheetAnswerKeyApi,
  listExamAssetsApi,
  generateOmrSheetAssetApi,
  autoGenerateQuestionsApi,
  type SheetQuestionEntity,
} from "../../sheets.api";

import { adminMaterialsQueryKeys } from "../../../queryKeys";
import SheetsSubmissionsTab from "../submissions/SheetsSubmissionsTab";

const CHOICES = ["A", "B", "C", "D", "E"] as const;
const QUESTION_COUNTS = [10, 20, 30] as const;

type TabKey = "editor" | "submissions";

export default function SheetsEditorBody({ sheetId }: { sheetId: number }) {
  const id = Number(sheetId); // ✅ 실제로는 template Exam.id
  const qc = useQueryClient();

  const [tab, setTab] = useState<TabKey>("editor");

  const sheetQ = useQuery({
    queryKey: adminMaterialsQueryKeys.sheet(id),
    queryFn: () => getSheetApi(id),
    enabled: id > 0,
  });

  const qQ = useQuery({
    queryKey: adminMaterialsQueryKeys.sheetQuestions(id),
    queryFn: () => getSheetQuestionsApi(id),
    enabled: id > 0,
  });

  const akQ = useQuery({
    queryKey: adminMaterialsQueryKeys.sheetAnswerKey(id),
    queryFn: () => getSheetAnswerKeyApi(id),
    enabled: id > 0,
  });

  const assetsQ = useQuery({
    queryKey: adminMaterialsQueryKeys.sheetAssets(id),
    queryFn: () => listExamAssetsApi(id),
    enabled: id > 0,
  });

  const questions = useMemo(
    () => (qQ.data ?? []).slice().sort((a, b) => a.number - b.number),
    [qQ.data]
  );

  // ✅ AnswerKey payload: key=ExamQuestion.id (string)
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const serverAnswers = akQ.data?.answers;

  useEffect(() => {
    setAnswers({});
  }, [id]);

  // ✅ 서버에서 내려온 answer key를 최초/재조회 시 반영 (사용자 입력을 덮어쓰지 않도록 단순 merge)
  useEffect(() => {
    if (!serverAnswers || typeof serverAnswers !== "object") return;

    setAnswers((prev) => {
      const next: Record<string, string> = { ...prev };
      for (const [k, v] of Object.entries(serverAnswers)) {
        if (next[k] == null || String(next[k]).length === 0) {
          next[String(k)] = String(v);
        }
      }
      return next;
    });
  }, [serverAnswers]);

  const [selectedCount, setSelectedCount] = useState<(typeof QUESTION_COUNTS)[number] | null>(null);
  const omrQuestionCount = selectedCount ?? QUESTION_COUNTS.find(count => count === questions.length) ?? 20;
  const invalidateQuestions = () =>
    qc.invalidateQueries({ queryKey: adminMaterialsQueryKeys.sheetQuestions(id) });
  const invalidateAnswerKey = () =>
    qc.invalidateQueries({ queryKey: adminMaterialsQueryKeys.sheetAnswerKey(id) });
  const invalidateAssets = () =>
    qc.invalidateQueries({ queryKey: adminMaterialsQueryKeys.sheetAssets(id) });

  const scoreMut = useMutation({
    mutationFn: patchSheetQuestionScoreApi,
    onSuccess: invalidateQuestions,
    onError: (e) => feedback.error(extractApiError(e, "배점 저장 실패")),
  });

  const answerKeyMut = useMutation({
    mutationFn: upsertSheetAnswerKeyApi,
    onSuccess: invalidateAnswerKey,
    onError: (e) => feedback.error(extractApiError(e, "정답 저장 실패")),
  });

  const autoGenMut = useMutation({
    mutationFn: autoGenerateQuestionsApi,
    onSuccess: invalidateQuestions,
    onError: (e) => feedback.error(extractApiError(e, "문항 자동 복구 실패")),
  });

  const genOmrMut = useMutation({
    mutationFn: generateOmrSheetAssetApi,
    onSuccess: invalidateAssets,
    onError: (e) => feedback.error(extractApiError(e, "OMR 생성 실패")),
  });

  if (id <= 0) {
    return <EmptyState title="잘못된 접근" description="유효하지 않은 시험지입니다." />;
  }

  if (sheetQ.isLoading || qQ.isLoading) {
    return <div className="p-4 text-sm">불러오는 중...</div>;
  }

  if (sheetQ.isError || qQ.isError) {
    return (
      <div className="p-4">
        <EmptyState title="불러오기 실패" description="시험지 정보를 불러오지 못했습니다." />
      </div>
    );
  }

  const assets = assetsQ.data ?? [];
  const omr = assets.find((a) => a.asset_type === "omr_sheet");
  const problem = assets.find((a) => a.asset_type === "problem_pdf");

  return (
    <div className="p-3 sm:p-6 space-y-5 break-keep [overflow-wrap:anywhere]">
      {/* TOP HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-lg font-bold">{sheetQ.data?.title}</div>
          <div className="text-xs text-[var(--color-text-muted)]">과목: {sheetQ.data?.subject}</div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[var(--color-text-muted)]">OMR 문항 수</span>
            <div className="flex gap-2">
              {QUESTION_COUNTS.map((qc2) => (
                <Button
                  key={qc2}
                  type="button"
                  intent={omrQuestionCount === qc2 ? "primary" : "secondary"}
                  size="sm"
                  aria-pressed={omrQuestionCount === qc2}
                  onClick={() => setSelectedCount(qc2)}
                >
                  {qc2}
                </Button>
              ))}
            </div>
          </div>

          <Button
            intent="secondary"
            size="sm"
            type="button"
            disabled={autoGenMut.isPending}
            onClick={() =>
              autoGenMut.mutate({
                templateExamId: id,
                questionCount: omrQuestionCount,
              })
            }
          >
            {autoGenMut.isPending ? "복구 중..." : "문항 자동 복구"}
          </Button>

          <Button
            type="button" intent="primary" size="sm"
            disabled={genOmrMut.isPending}
            onClick={() =>
              genOmrMut.mutate({
                templateExamId: id,
                questionCount: omrQuestionCount,
              })
            }
          >
            {genOmrMut.isPending ? "생성 중..." : "OMR 생성"}
          </Button>
        </div>
      </div>

      {/* LOCAL TABS */}
      <div className="flex items-center gap-2 border-b pb-2">
        <Button
          type="button"
          intent={tab === "editor" ? "primary" : "secondary"}
          size="sm"
          aria-pressed={tab === "editor"}
          onClick={() => setTab("editor")}
        >
          편집
        </Button>
        <Button
          type="button"
          intent={tab === "submissions" ? "primary" : "secondary"}
          size="sm"
          aria-pressed={tab === "submissions"}
          onClick={() => setTab("submissions")}
        >
          제출
        </Button>
      </div>

      {/* TAB: SUBMISSIONS */}
      {tab === "submissions" && (
        <div className="surface p-4 rounded-xl border">
          <SheetsSubmissionsTab
            examId={id}
            sheetTitle={String(sheetQ.data?.title || "")}
            questions={questions}
          />
        </div>
      )}

      {/* TAB: EDITOR */}
      {tab === "editor" && (
        <div className="space-y-8">
          {/* QUESTIONS */}
          <div className="space-y-3">
            <div className="text-sm font-semibold">문항 / 배점 / 정답</div>

            {questions.length === 0 && (
              <div className="text-xs text-[var(--color-text-muted)]">
                문항이 없습니다. 위에서 문항 수를 선택한 뒤 ‘문항 자동 복구’를 누르세요.
              </div>
            )}

            {questions.map((q: SheetQuestionEntity) => {
              const key = String(q.id);
              return (
                <div key={q.id} className="flex flex-wrap items-center gap-2 border rounded px-3 py-2">
                  <div className="w-12 text-sm font-semibold">#{q.number}</div>

                  <SheetScoreInput
                    question={q}
                    disabled={scoreMut.isPending}
                    onCommit={(score) =>
                      scoreMut.mutate({
                        questionId: q.id,
                        score,
                      })
                    }
                  />

                  <div className="flex flex-wrap gap-1">
                    {CHOICES.map((c) => (
                      <Button
                        key={c}
                        type="button"
                        size="sm"
                        intent={answers[key] === c ? "primary" : "secondary"}
                        aria-pressed={answers[key] === c}
                        aria-label={`${q.number}번 정답 ${c}`}
                        onClick={() => setAnswers((prev) => ({ ...prev, [key]: c }))}
                      >
                        {c}
                      </Button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* ANSWER KEY */}
          <div className="flex justify-end">
            <Button
              type="button" intent="primary" size="sm"
              disabled={answerKeyMut.isPending}
              onClick={() =>
                answerKeyMut.mutate({
                  sheetId: id, // historical name: 실제로는 examId
                  existingId: akQ.data?.id,
                  answers,
                })
              }
            >
              {answerKeyMut.isPending ? "저장 중..." : "정답 저장"}
            </Button>
          </div>

          {/* ASSETS */}
          <div className="space-y-2">
            <div className="text-sm font-semibold">생성된 자산</div>

            {assetsQ.isLoading && <div className="text-xs text-[var(--color-text-muted)]">불러오는 중...</div>}

            {!assetsQ.isLoading && assets.length === 0 && (
              <div className="text-xs text-[var(--color-text-muted)]">아직 생성된 자산이 없습니다.</div>
            )}

            {omr?.download_url && (
              <div className="text-xs">
                <span className="text-gray-600">OMR:</span>{" "}
                <a className="underline" href={omr.download_url} target="_blank" rel="noreferrer">
                  다운로드
                </a>
              </div>
            )}

            {problem?.download_url && (
              <div className="text-xs">
                <span className="text-gray-600">문제 PDF:</span>{" "}
                <a className="underline" href={problem.download_url} target="_blank" rel="noreferrer">
                  다운로드
                </a>
              </div>
            )}

            {assets.map((a) => (
              <div key={a.id} className="text-xs">
                {a.asset_type} — {a.file_key}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SheetScoreInput({
  question,
  disabled,
  onCommit,
}: {
  question: SheetQuestionEntity;
  disabled: boolean;
  onCommit: (score: number) => void;
}) {
  const [value, setValue] = useState(formatScoreInput(question.score));

  useEffect(() => {
    setValue(formatScoreInput(question.score));
  }, [question.id, question.score]);

  const handleBlur = () => {
    const parsed = parseNonNegativeNumber(value);
    if (value.trim() === "" || parsed == null) {
      feedback.error("배점은 0 이상의 숫자로 입력해 주세요.");
      setValue(formatScoreInput(question.score));
      return;
    }
    if (parsed !== Number(question.score)) onCommit(parsed);
  };

  return (
    <input
      type="number"
      min={0}
      step={0.5}
      className="ds-input max-w-20"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={handleBlur}
      disabled={disabled}
      aria-label={`${question.number}번 배점`}
    />
  );
}

function formatScoreInput(score: number | string | null | undefined): string {
  if (score == null) return "";
  return String(score);
}

function parseNonNegativeNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}
