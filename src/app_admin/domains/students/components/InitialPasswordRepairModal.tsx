import { useEffect, useId, useRef, useState } from "react";
import { getApiErrorStatus, isApiError } from "@/shared/api/axios";
import { Badge, Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import {
  repairInitialPasswords, type ClientStudent, type InitialPasswordRepairResult,
} from "../api/students.api";

const roles = ["student", "parent"] as const;
type Role = (typeof roles)[number];
const labels = { student: "학생", parent: "학부모" };
type Inputs = Partial<Record<Role, { password: string; repeat: string }>>;

export default function InitialPasswordRepairModal({ students, onClose }: {
  students: ClientStudent[];
  onClose: (applied: boolean) => void;
}) {
  const id = useId();
  const [inputs, setInputs] = useState<Inputs>({});
  const [result, setResult] = useState<InitialPasswordRepairResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLParagraphElement>(null);
  const applied = result?.applied ?? false;
  const names = new Map(students.map((student) => [student.id, student.displayName || student.name]));

  useEffect(() => {
    heading.current?.focus();
  }, [result]);

  function edit(role: Role, value: Inputs[Role]) {
    setInputs({ ...inputs, [role]: value });
    setError("");
  }

  async function submit() {
    if (busy || applied) return;
    if (!inputs.student && !inputs.parent) {
      setError("정정할 계정을 선택해 주세요.");
      return;
    }
    for (const role of roles) {
      const input = inputs[role];
      if (!input) continue;
      const length = Array.from(input.password).length;
      if (length < 4 || length > 128 || !input.password.trim()) {
        setError(`${labels[role]} 비밀번호를 4~128자로 입력해 주세요.`);
        document.getElementById(`${id}-${role}-password`)?.focus();
        return;
      }
      if (input.password !== input.repeat) {
        setError(`${labels[role]} 비밀번호가 일치하지 않습니다. 다시 입력해 주세요.`);
        document.getElementById(`${id}-${role}-repeat`)?.focus();
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const response = await repairInitialPasswords({
        student_ids: students.map((student) => student.id),
        ...(inputs.student && { student_password: inputs.student.password }),
        ...(inputs.parent && { parent_password: inputs.parent.password }),
        ...(result && { preview_token: result.preview_token }),
      });
      setResult(response);
      if (response.applied) setInputs({});
    } catch (cause) {
      setResult(null);
      const status = getApiErrorStatus(cause);
      if (status === 409) setError("확인 시간이 지났거나 계정 상태가 바뀌었습니다. 대상을 다시 확인해 주세요.");
      else if (status === 503 && isApiError(cause) && typeof (cause.response?.data as { detail?: unknown } | undefined)?.detail === "string") {
        setError(extractApiError(cause, "정정 결과를 확인하지 못했습니다. 대상을 다시 확인해 주세요."));
      } else if (status === 400 || status === 403) setError(extractApiError(cause, "입력과 정정 권한을 확인해 주세요."));
      else setError(result
        ? "정정 결과를 확인하지 못했습니다. 대상을 다시 확인하면 이미 정정된 계정은 유지됩니다."
        : "정정 대상을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  const close = () => onClose(applied);
  const targets = roles.filter((role) => result?.rows.some((row) => row.eligible && row.target === role));
  return (
    <AdminModal open onClose={close} noMinimize closeDisabled={busy} size="form"
      onEnterConfirm={() => { if (!result) void submit(); }}>
      <ModalHeader title="초기 비밀번호 정정" description={`선택한 학생 ${students.length}명`} />
      <ModalBody>
        {!result ? <div className="space-y-3 text-sm">
          <p>이 기능이 생긴 뒤 직원이 등록한 새 계정은 24시간 안에 한 번만 정정할 수 있습니다. 이미 로그인했거나 비밀번호를 바꾼 계정, 기존·공유 학부모 계정은 유지합니다.</p>
          <p className="font-semibold">잘못 입력한 계정만 선택하세요.</p>
          {roles.map((role) => {
            const input = inputs[role];
            return <div key={role} className="min-w-0 rounded-lg border border-[var(--color-border)] px-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2">
                <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={!!input} disabled={busy}
                  onChange={(event) => edit(role, event.target.checked ? { password: "", repeat: "" } : undefined)} />
                {labels[role]} 계정
              </label>
              {input && <div className="grid gap-2 pb-3 sm:grid-cols-2">
                {(["password", "repeat"] as const).map((field) => (
                  <label key={field} className="min-w-0 space-y-1">
                    <span className="block">{labels[role]} {field === "password" ? "새 비밀번호" : "비밀번호 확인"}</span>
                    <input id={`${id}-${role}-${field}`} type="password" autoComplete="new-password" disabled={busy}
                      className="ds-input w-full min-w-0" value={input[field]}
                      placeholder={field === "password" ? "4~128자" : "같은 비밀번호를 다시 입력"}
                      onChange={(event) => edit(role, { ...input, [field]: event.target.value })} />
                  </label>
                ))}
              </div>}
            </div>;
          })}
          <p className="text-xs text-[var(--color-text-secondary)]">다음 단계에서 계정별 정정 여부와 알림톡 예약 건수를 확인합니다. 학원 기본값은 바뀌지 않습니다.</p>
          {error && <p role="alert" className="text-[var(--color-danger)]">{error}</p>}
        </div> : <div key={String(applied)} className="space-y-3 text-sm">
          <p ref={heading} tabIndex={-1} role="status" className="font-semibold">
            {applied ? "정정 완료" : result.eligible ? "정정 예정" : "정정할 계정이 없습니다."}
            {result.eligible > 0 && ` ${result.eligible}개`} · 유지 {result.skipped}개
          </p>
          <p>
            알림톡 {applied ? "예약" : "예약 예정"} {result.notices}건 · {applied ? "예약된" : "예약 예정으로 표시한"} 계정에만 알림톡을 보냅니다.
            첫 안내가 대기 중이면 정정한 비밀번호를 반영합니다.
          </p>
          {!applied && result.eligible > 0 && <p className="text-xs">대상과 사유를 확인하고 5분 안에 정정하세요.</p>}
          <ul className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {result.rows.map((row) => (
              <li key={`${row.student_id}-${row.target}`} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2">
                <span className="break-all font-medium">{names.get(row.student_id)} · {labels[row.target]}</span>
                <Badge tone={row.eligible ? (applied ? "success" : "primary") : "neutral"}>
                  {row.eligible ? (applied ? "정정 완료" : "정정 예정") : "유지"}
                </Badge>
                {(row.reason || row.notice) && <span className="col-span-2 text-xs text-[var(--color-text-secondary)]">
                  {[row.reason, row.notice && (applied ? "알림톡 예약" : "알림톡 예약 예정")].filter(Boolean).join(" · ")}
                </span>}
              </li>
            ))}
          </ul>
        </div>}
      </ModalBody>
      <ModalFooter right={<>
        {!applied && result && <Button intent="secondary" disabled={busy} onClick={() => setResult(null)}>입력 수정</Button>}
        {(!result || applied || !result.eligible) && <Button intent="secondary" onClick={close} disabled={busy}>{result ? "닫기" : "취소"}</Button>}
        {!applied && (!result || result.eligible > 0) && (
          <Button key={result ? "apply" : "preview"} intent="primary" disabled={busy} loading={busy} onClick={() => void submit()}>
            {busy ? (result ? "정정 중…" : "확인 중…") : result
              ? `${targets.map((role) => labels[role]).join("·")} ${result.eligible}개 정정`
              : "정정 대상 확인"}
          </Button>
        )}
      </>} />
    </AdminModal>
  );
}
