import { useMutation } from "@tanstack/react-query";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { fieldKey, toggleCollection, type RangeSource, type StudentReport } from "./rangeWrongNotes";
import styles from "./RangeWrongNoteModal.module.css";

export default function WrongReportCollection({ lectureId, source, busy, values, refresh, apply }: {
  lectureId: number;
  source: RangeSource;
  busy: boolean;
  values: Record<string, string>;
  refresh: () => Promise<unknown>;
  apply: (reports: StudentReport[]) => void;
}) {
  const change = useMutation({
    mutationFn: () => toggleCollection(lectureId, source),
    onSettled: async () => { await refresh(); },
  });
  const eligible = source.collection_available === true;
  const recipients = new Set(source.collection_enrollment_ids);
  const reports = (source.reports ?? []).filter(row => recipients.has(row.enrollment_id));
  const untouched = reports.filter(row => row.numbers.length && !(fieldKey(row.enrollment_id, source) in values));
  const disabled = busy || change.isPending;
  if (!source.collection_version) return null;
  return <section aria-label="학생 오답 제출" className={styles.collection}>
    <div className={styles.actions}>
      <strong>{source.collection_enabled ? "오답 접수 중" : "오답 접수 닫힘"}</strong>
      <span>제출 {reports.length} / {recipients.size}명</span>
      <Button size="sm" disabled={disabled || (!source.collection_enabled && !eligible)}
        onClick={() => change.mutate()}>{source.collection_enabled ? "접수 마감" : "오답 접수 시작"}</Button>
      <Button size="sm" disabled={disabled} onClick={() => void refresh()}>제출 새로고침</Button>
      {untouched.length > 0 && <Button size="sm" disabled={disabled} onClick={() => apply(untouched)}>
        미입력 {untouched.length}명 반영
      </Button>}
    </div>
    <p className={styles.muted}>{source.collection_enabled || eligible
      ? "학생은 과제 제출에서 틀린 번호만 보냅니다. 한 번이라도 편집한 칸은 개별 반영으로 바꿀 수 있습니다."
      : "문제와 정답이 모두 준비된 1~100문항 자료에 학생을 배정한 뒤 접수를 시작하세요."}</p>
    {change.error && <p role="alert" className={styles.error}>{extractApiError(change.error, "접수 상태를 변경하지 못했습니다. 새로고침 후 확인해 주세요.")}</p>}
  </section>;
}

export function ReportAnswer({ name, report, value, applied, disabled, apply }: {
  name: string; report?: StudentReport; value?: string; applied: boolean; disabled: boolean; apply: () => void;
}) {
  const confirm = useConfirm();
  if (!report) return <span className={styles.muted}>미제출</span>;
  const label = report.numbers.length ? report.numbers.join(", ") : "전부 정답";
  return <div className={styles.answer}>
    <span>학생 제출 · {label}</span>
    {applied ? <strong className={styles.included}>반영됨</strong> :
      <Button size="sm" aria-label={`${name} 학생 제출 반영`} disabled={disabled} onClick={async () => {
        if (value !== undefined && !await confirm({
          title: `${name} 학생 제출을 반영할까요?`,
          message: `현재 입력한 ${value.trim() || "빈칸"}을 ${label}${report.numbers.length ? "으로 바꿉니다." : "으로 바꾸고 이 자료를 출력에서 제외합니다."}`,
          confirmText: "반영",
        })) return;
        apply();
      }}>반영</Button>}
  </div>;
}
