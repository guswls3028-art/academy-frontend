import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { GradeBoundary } from "@/shared/api/contracts/choiceAnalysis";
import ChoiceAnalysis from "@/shared/ui/assessment/ChoiceAnalysis";
import { useConfirm } from "@/shared/ui/confirm";
import { feedback } from "@/shared/ui/feedback/feedback";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import { getChoiceAnalysis, updateChoiceAnalysis } from "../api/choiceAnalysis";
import { adminExamsQueryKeys } from "../queryKeys";

type Props = { examId: number; lectureId: number; title: string };
type Band = { score: string; label: string };

function checkBands(bands: Band[], max: number) {
  const names = new Set<string>();
  for (const [i, band] of bands.entries()) {
    const score = Number(band.score);
    if (!/^\d+(?:\.\d{1,2})?$/.test(band.score) || score > max || (i && score >= Number(bands[i - 1].score))) {
      return `만점 ${max}점 이내에서 높은 점수부터 입력하세요. 소수 둘째 자리까지 가능합니다.`;
    }
    const label = band.label.trim();
    if (!/^(?:[가-힣A-Za-z0-9 +−-]{1,12}|[★☆⭐]{1,10})$/.test(label) || names.has(label)) {
      return "등급명은 서로 다른 한글·영문·숫자·공백·+/− 12자 이내 또는 별 기호 10개 이내로 입력하세요.";
    }
    names.add(label);
  }
  return "";
}

export default function ExamChoiceAnalysis(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" intent="secondary" size="sm" onClick={() => setOpen(true)}>선지 분포와 등급컷</Button>
    {open && <AnalysisDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function AnalysisDialog({ examId, lectureId, title, close }: Props & { close: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = adminExamsQueryKeys.choiceAnalysis(examId, lectureId);
  const current = useQuery({
    queryKey: key, queryFn: () => getChoiceAnalysis(examId, lectureId),
    gcTime: 0, staleTime: Infinity, retry: false,
  });
  const [draft, setDraft] = useState<Band[]>();
  const [publish, setPublish] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const data = current.data;
  const enabled = publish ?? data?.published ?? false;
  const saved = data?.grade_boundaries ?? [];
  const rows = draft ?? saved.map(row => ({ score: String(row.min_score), label: row.label }));
  const grades: GradeBoundary[] = rows.map(row => ({ min_score: Number(row.score), label: row.label.trim() }));
  const dirty = data && ((enabled && data.needs_review) || data.published !== enabled || saved.length !== grades.length ||
    saved.some((row, i) => row.min_score !== grades[i].min_score || row.label !== grades[i].label));
  const validation = checkBands(rows, data?.max_score ?? 0);
  const busy = saving || current.isFetching;
  const dismiss = async () => {
    if (!saving && (!dirty || await confirm({
      title: "등급컷과 공개 설정을 닫을까요?", message: "저장하지 않은 변경은 사라집니다.", confirmText: "변경 취소", danger: true,
    }))) close();
  };
  const save = async (revoke = false) => {
    if (!data || data.lecture_id !== lectureId || (!revoke && (!dirty || validation)) || busy || conflict || current.isError) return;
    setSaving(true);
    setError("");
    try {
      if (revoke && !await confirm({
        title: "분석 공개를 해제할까요?",
        message: `${title}의 분석을 숨깁니다. 저장된 등급컷을 유지하며 이번 편집 내용은 저장하지 않습니다.`,
        confirmText: "공개 해제", danger: true,
      })) return;
      if (!revoke && enabled && !await confirm({
        title: "이 강의의 분석을 공개할까요?",
        message: `${title}의 학생과 보호자에게 기존 성적 공개 조건에 따라 선지 분포와 입력한 등급컷을 표시합니다. 점수와 통과 기준은 유지됩니다.`,
        confirmText: "공개 저장",
      })) return;
      const result = await updateChoiceAnalysis(examId, lectureId, {
        ...(revoke ? { published: false } : { published: enabled, grade_boundaries: grades }),
        expected_version: data.version,
      });
      qc.setQueryData(key, result);
      feedback.success("선지 분포와 등급컷 공개 설정을 저장했습니다.");
      close();
    } catch (e) {
      const stale = isAxiosError(e) && e.response?.status === 409;
      setConflict(stale);
      setError(stale ? "다른 변경이 있습니다. 최신 설정을 불러온 뒤 다시 비교하세요." : extractApiError(e, "저장하지 못했습니다."));
    } finally { setSaving(false); }
  };
  return (
    <AdminModal open type="action" width={MODAL_WIDTH.default} trapFocus closeDisabled={saving} onClose={() => void dismiss()}>
      <ModalHeader type="action" title="선지 분포와 등급컷" description={`${title} · 이 강의에 배정된 학생의 확정된 1차 객관식 답안을 집계합니다.`} />
      <ModalBody>
        <div className="space-y-4 text-sm">
          {current.isLoading && <p role="status">문항별 선택을 집계하는 중…</p>}
          {current.isError && <p role="alert">{extractApiError(current.error, "선지 분포를 불러오지 못했습니다.")}</p>}
          {data && data.lecture_id === lectureId && <>
            {data.needs_review && <p role="alert">시험 만점이 바뀌어 분석 공개가 중지됐습니다. 기준을 확인하고 다시 저장하세요.</p>}
            {data.published && <Button type="button" size="sm" intent="secondary" disabled={busy || conflict || current.isError}
              onClick={() => void save(true)}>저장된 분석 공개 해제</Button>}
            <fieldset className="min-w-0 space-y-3" disabled={busy}>
              <label className="flex min-h-11 items-center gap-2 font-semibold">
                <input type="checkbox" checked={enabled} onChange={e => setPublish(e.target.checked)} />
                학생·보호자에게 분석 공개
              </label>
              <p>성적·정답·석차·응시 인원 공개가 모두 허용된 경우에만 보입니다. 5명 미만이거나 한 사람의 응답을 추정할 수 있는 문항은 숨깁니다.</p>
              <p className="break-words text-[var(--color-text-secondary)]">
                현재 {data.published ? "공개 설정" : "비공개"} · {saved.map(row => `${row.label} ${row.min_score}점 이상`).join(" / ") || "등급컷 없음"}
              </p>
              {!rows.length ? (
                <Button type="button" size="sm" intent="secondary"
                  onClick={() => setDraft([{ score: "", label: "A" }, { score: "0", label: "B" }])}>
                  등급컷 입력
                </Button>
              ) : <>
                <p>원점수 기준 · 만점 {data.max_score}점 · 2~10단계 · 마지막은 0점으로 고정</p>
                {rows.map((row, i) => {
                  const change = (patch: Partial<Band>) => setDraft(rows.map((item, j) => j === i ? { ...item, ...patch } : item));
                  return (
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem] items-center gap-2" key={i}>
                      <input className="ds-input min-w-0 w-full" aria-label={`${i + 1}단계 등급명`} value={row.label} maxLength={12}
                        onChange={e => change({ label: e.target.value })} />
                      <input className="ds-input min-w-0 w-full" aria-label={`${i + 1}단계 최저점`} value={row.score}
                        readOnly={i === rows.length - 1} placeholder="최저점" inputMode="decimal" onChange={e => change({ score: e.target.value })} />
                      {i !== rows.length - 1 && <Button type="button" intent="secondary" size="sm" disabled={rows.length <= 2}
                        aria-label={`${i + 1}단계 삭제`} onClick={() => setDraft(rows.filter((_, j) => j !== i))}>삭제</Button>}
                    </div>
                  );
                })}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" intent="secondary" size="sm" disabled={rows.length >= 10}
                    onClick={() => setDraft([...rows.slice(0, -1), { label: "", score: "" }, rows[rows.length - 1]])}>등급 추가</Button>
                  <Button type="button" intent="secondary" size="sm" onClick={() => setDraft([])}>등급컷 없애기</Button>
                </div>
              </>}
              {validation && <p role="alert">{validation}</p>}
            </fieldset>
            {data.items.length === 0 && <p>집계할 객관식 답안이 없습니다.</p>}
            <ChoiceAnalysis data={{ items: data.items, grade_boundaries: validation ? [] : grades }} />
          </>}
          {error && <p role="alert">{error}</p>}
          {(current.isError || conflict) && <Button type="button" intent="secondary" disabled={busy} onClick={async () => {
            const next = await current.refetch();
            if (next.isSuccess) { setConflict(false); setError(""); }
          }}>입력을 유지하고 최신 설정 불러오기</Button>}
        </div>
      </ModalBody>
      <ModalFooter left={<Button type="button" intent="secondary" disabled={saving} onClick={() => void dismiss()}>닫기</Button>}
        right={<Button type="button" intent="primary" onClick={() => void save()}
          disabled={!dirty || !!validation || busy || conflict || !current.isSuccess}>{saving ? "확인 중…" : "분석 설정 저장"}</Button>} />
    </AdminModal>
  );
}
