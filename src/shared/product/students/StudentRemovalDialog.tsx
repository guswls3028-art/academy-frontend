import { useRef, useState } from "react";
import { type ClientStudent, bulkDeleteStudents, bulkPermanentDeleteStudents, deleteStudent, permanentlyDeleteActiveStudents } from "@/shared/api/contracts/students";
import { isAxiosError } from "axios";
import { currentApiTenantCode } from "@/shared/tenant";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import ConfirmDialog from "@/shared/ui/confirm/ConfirmDialog";
import { useProgram } from "@/shared/program";
import styles from "./StudentRemovalDialog.module.css";

type RemovalStep = "archive" | "delete" | "confirm";
type RemovalTarget = { id: number; label: string };

function removalTarget(student: ClientStudent): RemovalTarget {
  const active = student.enrollments?.filter(row => row.status === "ACTIVE").length;
  const label = [
    student.displayName || student.name,
    student.school,
    student.psNumber && "학생번호 끝 " + student.psNumber.slice(-4),
    active != null && "수강 " + active + "개",
  ].filter(Boolean).join(" · ");
  return { id: student.id, label };
}
type Result = { archived: boolean; ids: number[]; message: string };

type Props = {
  students: ClientStudent[];
  detail?: boolean;
  archivedOnly?: boolean;
  onClose: () => void;
  onSuccess: (result: Result) => void;
  onRefresh: () => void;
};

export default function StudentRemovalDialog({ students, detail, archivedOnly = false, onClose, onSuccess, onRefresh }: Props) {
  const { program } = useProgram();
  const targets = students.map(removalTarget);
  const [selection] = useState(() => ({ targets, tenant: program?.tenantCode, archivedOnly }));
  const initialStep: RemovalStep = archivedOnly ? "confirm" : "archive";
  const [step, setStep] = useState<RemovalStep>(initialStep);
  const permanent = step !== "archive";
  const final = step === "confirm";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [acknowledged, setAcknowledged] = useState(false);
  const locked = useRef(false);
  const ids = selection.targets.map(row => row.id);
  const count = ids.length;
  const overLimit = !archivedOnly && count > 200;
  const changed = archivedOnly !== selection.archivedOnly || selection.tenant !== program?.tenantCode || targets.length !== count ||
    targets.some((row, i) => row.id !== ids[i] || row.label !== selection.targets[i].label);
  const invalid = overLimit || !selection.tenant || !program?.is_active || changed || !count || new Set(ids).size !== count || (detail && count !== 1);
  const confirmText = final ? count + "명 영구 삭제" : permanent ? "삭제 전 확인" : "보관하기";

  async function submit() {
    if (locked.current || invalid) return;
    if (currentApiTenantCode() !== selection.tenant) {
      setAttempt(value => value + 1);
      setError("학원 정보가 달라졌습니다. 창을 닫고 명단을 다시 확인해 주세요.");
      return;
    }
    if (step === "delete") {
      setError("");
      setStep("confirm");
      return;
    }
    if (final && !acknowledged) return;
    locked.current = true;
    setBusy(true);
    setError("");
    let message: string;
    try {
      if (permanent) {
        const result = archivedOnly ? await bulkPermanentDeleteStudents(ids) : await permanentlyDeleteActiveStudents(ids);
        if (result.deleted !== count) throw new Error("선택한 " + count + "명 중 " + result.deleted + "명만 처리했습니다. 명단을 다시 확인해 주세요.");
        const cleanup = result.storage_cleanup;
        message = count + "명을 영구 삭제했습니다." +
          (cleanup.pending || cleanup.failed ? " 일부 파일 정리는 재시도 대기 중입니다." : "");
      } else {
        if (detail) await deleteStudent(ids[0]);
        else {
          const result = await bulkDeleteStudents(ids);
          if (result.deleted !== count) throw new Error("보관 인원이 달라졌습니다. 명단을 다시 확인해 주세요.");
        }
        message = count + "명을 보관했습니다. 관리자 화면의 학생 관리에서 복원할 수 있습니다.";
      }
    } catch (cause) {
      locked.current = false;
      setBusy(false);
      setAcknowledged(false);
      setStep(initialStep);
      const uncertain = "처리 결과를 확인하지 못했습니다. 명단을 확인한 뒤 다시 시도해 주세요.";
      setError(isAxiosError(cause) && !cause.response ? uncertain : getApiErrorMessage(cause, uncertain));
      setAttempt(value => value + 1);
      onRefresh();
      return;
    }
    onSuccess({ archived: !permanent, ids, message });
  }

  return <ConfirmDialog
    key={String(final) + "-" + attempt}
    title={final ? "영구 삭제 최종 확인" : "학생 삭제"}
    message={count + "명 · " + (program?.display_name || "현재 학원")}
    danger={final}
    confirmText={busy ? "처리 중…" : confirmText}
    onCancel={() => { if (!locked.current) onClose(); }}
    confirmDisabled={busy || invalid || (final && !acknowledged)}
    onConfirm={() => { void submit(); }}
    content={<div className={styles.body} aria-busy={busy}>
      <ul className={styles.targets} aria-label="대상 학생" tabIndex={0}>
        {selection.targets.map(row => <li key={row.id}>{row.label}</li>)}
      </ul>
      {overLimit ? <p role="alert">한 번에 200명까지 처리할 수 있습니다. 선택 인원을 줄여 주세요.</p> :
        invalid ? <p role="alert">선택한 학생이 달라졌습니다. 창을 닫고 명단을 다시 확인해 주세요.</p> :
        final ? <>
          <p className={styles.warning}>이 학원의 학생 정보와 수강·출결·성적·제출 기록, 수강료·청구·납부 내역을 삭제합니다. 복원할 수 없고 퇴원 안내는 발송되지 않습니다.</p>
          <p>다른 학원과 다른 역할의 계정, 가입 신청과 게시글은 유지됩니다.</p>
          <label className={styles.ack}>
            <input type="checkbox" checked={acknowledged} disabled={busy}
              onChange={event => setAcknowledged(event.currentTarget.checked)} />
            <span>위 {count}명의 기록을 영구 삭제하는 데 동의합니다.</span>
          </label>
        </> : <fieldset disabled={busy} className={styles.choices}>
          <legend>학생 기록을 어떻게 처리할까요?</legend>
          <label>
            <input type="radio" name="student-removal" checked={!permanent} onChange={() => setStep("archive")} />
            <span><strong>보관 (아카이브)</strong>로그인을 정지하고 수강·학습 기록을 보존합니다. 자동 삭제되지 않으며 관리자 화면의 학생 관리에서 복원할 수 있습니다. 복원 시 종료된 강의는 비활성으로 남습니다.
              {detail && " 설정에 따라 학부모에게 퇴원 알림톡이 발송될 수 있습니다."}</span>
          </label>
          <label className={styles.destructive}>
            <input type="radio" name="student-removal" checked={permanent}
              onChange={() => setStep("delete")} />
            <span><strong>영구 삭제</strong>학습·납부 기록까지 삭제합니다. 다음 단계에서 대상을 다시 확인합니다.</span>
          </label>
        </fieldset>}
      {error && <p role="alert" className={styles.warning}>{error}</p>}
    </div>}
  />;
}
