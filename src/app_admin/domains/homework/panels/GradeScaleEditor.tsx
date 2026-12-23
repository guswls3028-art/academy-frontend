import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { assessmentQueryKeys } from "@/shared/api/queryKeys/assessments";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { HomeworkGradeScale } from "../api/adminHomework";
import { fetchGradeScale, previewGradeScale, saveGradeScale, type ScalePreview } from "../api/homeworkGradeScale";
import { QUERY_KEYS } from "../queryKeys";

type Props = { homeworkId: number; sessionId: number };
type Band = { limit: string; label: string };
const letters = ["A", "B", "C", "D", "F"];
const stars = ["★★★★★", "★★★★", "★★★", "★★", "★"];
const preset = (labels: string[]) => labels.map((label, i) => ({ label, limit: String([90, 80, 70, 60, 0][i]) }));

function validate(rows: Band[]) {
  if (rows.some(({ limit }, i) => !/^\d{1,3}$/.test(limit) || Number(limit) > 100 ||
      (i > 0 && Number(limit) >= Number(rows[i - 1].limit)))) {
    return "기준은 100부터 0 사이의 정수로, 위에서 아래로 갈수록 낮게 입력하세요.";
  }
  const labels = rows.map(({ label }) => label.trim());
  if (labels.some(s => !/^(?:[가-힣A-Za-z0-9 +−-]{1,12}|[★☆⭐]{1,10})$/.test(s))) {
    return "이름은 한글·영문·숫자·공백·+/− 12자 이내 또는 별 기호 10개 이내로 입력하세요.";
  }
  if (labels.length !== new Set(labels).size) return "같은 이름을 두 번 쓸 수 없습니다.";
  return "";
}

export default function GradeScaleEditor(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" intent="secondary" onClick={() => setOpen(true)}>평가 척도 설정</Button>
    {open && <ScaleDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function ScaleDialog({ homeworkId, sessionId, close }: Props & { close: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const saved = useQuery({
    queryKey: QUERY_KEYS.GRADE_SCALE(homeworkId),
    queryFn: () => fetchGradeScale(homeworkId),
    gcTime: 0, staleTime: Infinity, retry: false,
  });
  const [draft, setDraft] = useState<Band[] | null>();
  const [preview, setPreview] = useState<ScalePreview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const rows = draft === undefined
    ? saved.data?.scale?.map(({ min_percent, label }) => ({ label, limit: String(min_percent) })) ?? null
    : draft;
  const validation = rows ? validate(rows) : "";
  const scale: HomeworkGradeScale = rows?.map(row => ({ min_percent: Number(row.limit), label: row.label.trim() })) ?? null;
  const dirty = draft !== undefined && JSON.stringify(saved.data?.scale?.map(b => [b.min_percent, b.label]) ?? null)
    !== JSON.stringify(scale?.map(b => [b.min_percent, b.label]) ?? null);
  const change = (next: Band[] | null) => {
    setDraft(next);
    setPreview(null);
    if (!conflict) setError("");
  };
  const dismiss = async () => {
    if (!pending && (!dirty || await confirm({
      title: "평가 척도 편집을 닫을까요?", message: "저장하지 않은 기준은 사라집니다.", confirmText: "변경 취소", danger: true,
    }))) close();
  };
  const submit = async () => {
    if (validation || !dirty || !saved.data || pending || conflict || saved.isError || saved.isFetching) return;
    setPending(true);
    setError("");
    const update = { scale, expected_version: saved.data.version };
    try {
      if (!preview) {
        setPreview(await previewGradeScale(homeworkId, update));
        return;
      }
      const result = await saveGradeScale(homeworkId, { ...update, preview_version: preview.preview_version });
      qc.setQueryData(QUERY_KEYS.GRADE_SCALE(homeworkId), result);
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.ADMIN_HOMEWORK(homeworkId) }),
        qc.invalidateQueries({ queryKey: assessmentQueryKeys.sessionHomeworks(sessionId) }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.SESSION_SCORES(sessionId) }),
      ]);
      feedback.success(scale ? "평가 척도를 저장했습니다." : "환산 표시를 해제했습니다.");
      close();
    } catch (err) {
      setPreview(null);
      const stale = isAxiosError(err) && err.response?.status === 409;
      setConflict(stale);
      setError(stale ? "다른 변경이 있습니다. 최신 기준과 입력한 기준을 비교한 뒤 다시 미리 보세요." :
        extractApiError(err, "요청 결과를 확인하지 못했습니다. 입력한 기준으로 다시 미리 보세요."));
    } finally {
      setPending(false);
    }
  };
  const reload = async () => {
    const result = await saved.refetch();
    if (!result.isError) { setConflict(false); setError(""); setPreview(null); }
  };
  const ready = saved.data && !saved.isError;
  return (
    <AdminModal open type="action" width={MODAL_WIDTH.default} onClose={() => void dismiss()} closeDisabled={pending} trapFocus>
      <ModalHeader type="action" title="평가 척도 설정" description="학생과 보호자에게 원점수와 함께 표시합니다. 점수·통과 판정·클리닉 대상은 유지됩니다." />
      <ModalBody>
        <div className="space-y-4 text-sm">
          {saved.isLoading && <p role="status">현재 기준을 불러오는 중…</p>}
          {saved.isError && <p role="alert">{extractApiError(saved.error, "평가 척도를 불러오지 못했습니다.")}</p>}
          {ready && <>
            <p className="break-words text-[var(--color-text-secondary)]">
              현재 기준 · {saved.data.scale?.map(b => `${b.min_percent}% 이상 ${b.label}`).join(" / ") ?? "원점수만 표시"}
            </p>
            <fieldset className="min-w-0 space-y-3" disabled={pending || saved.isFetching}>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" intent="secondary" onClick={() => change(preset(letters))}>등급 예시</Button>
                <Button type="button" size="sm" intent="secondary" onClick={() => change(preset(stars))}>별점 예시</Button>
                {rows && <Button type="button" size="sm" intent="secondary" onClick={() => change(null)}>원점수만 표시</Button>}
              </div>
              {rows && <>
                <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_3.5rem] items-center gap-2">
                  <span>득점률 이상</span><span>표시 이름</span><span />
                  {rows.map((row, i) => {
                    const last = i === rows.length - 1;
                    const edit = (field: keyof Band, value: string) => change(rows.map((b, j) => i === j ? { ...b, [field]: value } : b));
                    return <div key={i} className="contents">
                      <label className="flex min-w-0 items-center gap-1">
                        <input aria-label={`${i + 1}구간 기준`} className="ds-input min-w-0 w-full" inputMode="numeric" maxLength={3} readOnly={last}
                          value={row.limit} onChange={e => edit("limit", e.target.value)} />%
                      </label>
                      <input aria-label={`${i + 1}구간 이름`} className="ds-input min-w-0 w-full" maxLength={12} value={row.label}
                        onChange={e => edit("label", e.target.value)} />
                      {!last && <Button type="button" aria-label={`${i + 1}구간 삭제`} size="sm" intent="secondary"
                        disabled={rows.length <= 2} onClick={() => change(rows.filter((_, j) => j !== i))}>삭제</Button>}
                    </div>;
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" intent="secondary" disabled={rows.length >= 10}
                    onClick={() => change([...rows.slice(0, -1), { limit: "", label: "" }, rows[rows.length - 1]])}>구간 추가</Button>
                  <span>2~10구간 · 마지막 기준은 0%로 고정됩니다.</span>
                </div>
              </>}
              {validation && <p role="alert">{validation}</p>}
            </fieldset>
          </>}
          {preview && <div role="status" className="space-y-1 rounded-lg bg-[var(--color-bg-surface)] p-3">
            <strong>채점 {preview.graded_count}명 중 {preview.changed_count}명 표시 변경</strong>
            {preview.examples.map((entry, i) => <p key={i} className="break-words">
              {entry.score} / {entry.max_score}점 · {entry.before ?? "표시 없음"} → {entry.after ?? "표시 없음"}
            </p>)}
          </div>}
          {error && <p role="alert">{error}</p>}
          {(conflict || saved.isError) && <Button type="button" intent="secondary" disabled={saved.isFetching}
            onClick={() => void reload()}>입력을 유지하고 최신 기준 불러오기</Button>}
        </div>
      </ModalBody>
      <ModalFooter
        left={<Button type="button" intent="secondary" disabled={pending} onClick={() => void dismiss()}>닫기</Button>}
        right={<Button type="button" intent="primary" disabled={!ready || saved.isFetching || pending || !!validation || !dirty || conflict}
          onClick={() => void submit()}>{pending ? "확인 중…" : preview ? "평가 척도 저장" : "변경 미리보기"}</Button>}
      />
    </AdminModal>
  );
}
