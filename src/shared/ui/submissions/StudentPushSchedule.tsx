import { useEffect, useRef, useState } from "react";
import api, { isApiErrorStatus } from "@/shared/api/axios";
import { Button } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import AdminModal from "@/shared/ui/modal/AdminModal";
import ModalBody from "@/shared/ui/modal/ModalBody";
import ModalFooter from "@/shared/ui/modal/ModalFooter";
import ModalHeader from "@/shared/ui/modal/ModalHeader";
import { extractApiError } from "@/shared/utils/extractApiError";
import { batchSession } from "./saveHomeworkBatch";
import useAuth from "@/auth/hooks/useAuth";
import type { SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import { periodKey, schoolReportPeriodLabel } from "@/shared/product/schoolReports/period";
import styles from "./StudentPushSchedule.module.css";

const labels = {
  none: "예약 없음", scheduled: "예약 중", running: "발송 처리 중",
  cancelled: "예약 취소됨", finished: "발송 처리 완료", failed: "발송 실패",
};
type Schedule = {
  id: number | null;
  state: keyof typeof labels;
  send_at: string | null;
  accepted: number;
  failed: number;
};
type Action = "open" | "refresh" | "save" | "cancel";

function checked(row: Schedule) {
  if (!row || !Object.prototype.hasOwnProperty.call(labels, row.state)
    || (row.state === "none" ? row.id !== null : !Number.isSafeInteger(row.id) || Number(row.id) < 1)
    || (row.state === "scheduled" && !row.send_at)
    || (row.send_at !== null && !Number.isFinite(Date.parse(row.send_at)))
    || ![row.accepted, row.failed].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error("예약 정보를 확인할 수 없습니다.");
  }
  return row;
}

// datetime-local is a wall-clock value. Both directions explicitly use Korea time.
function koreaTime(value: string | null) {
  return value ? new Date(Date.parse(value) + 9 * 3_600_000).toISOString().slice(0, 16) : "";
}

function reservedTime(row: Schedule | null) {
  return row?.state === "scheduled" ? koreaTime(row.send_at) : "";
}

type Target =
  | { kind: "homework"; id: number }
  | { kind: "exam" | "survey"; id: number; title: string }
  | { kind: "school-report"; period: SchoolReportPeriod };

const audience = {
  homework: "발송 시점에 이 과제를 제출하지 않은 학생에게 한 번만 보냅니다.",
  exam: "이 시험을 공유하는 모든 차시의 응시 대상 중 발송 시점에 아직 응시하지 않은 학생에게 한 번만 보냅니다.",
  survey: "설문을 받은 학생 중 발송 시점에 아직 응답하지 않았고 응답할 수 있는 학생에게 한 번만 보냅니다.",
  "school-report": "이 회차의 성적표 제출 요청을 받은 학원 전체 학생 중 발송 시점에도 미제출인 학생에게 한 번만 보냅니다. 현재 필터와 선택한 학생은 적용되지 않습니다.",
};

export default function StudentPushSchedule({ target, disabled }: { target: Target; disabled?: boolean }) {
  const { user } = useAuth();
  if (!user || !["owner", "admin", "teacher", "staff"].includes(user.tenantRole ?? "")) return null;
  if (target.kind !== "school-report" && (!Number.isSafeInteger(target.id) || target.id <= 0)) return null;
  // The term alone determines report recipients. Never forward roster filters or selected IDs.
  const path = "/teacher-app/push/" + (target.kind === "school-report"
    ? "school-report/?" + periodKey(target.period)
    : target.kind + "/" + target.id + "/");
  const title = target.kind === "school-report"
    ? target.period.academic_year + "학년도 " + schoolReportPeriodLabel(target.period) + " 성적표"
    : target.kind === "homework" ? "" : target.title;
  return <ScheduleEditor key={user.id + path} path={path} title={title}
    description={audience[target.kind]} disabled={disabled} />;
}

function ScheduleEditor({ path, title, description, disabled }: {
  path: string; title: string; description: string; disabled?: boolean;
}) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [current, setCurrent] = useState<Schedule | null>(null);
  const [draft, setDraft] = useState("");
  const [issue, setIssue] = useState<{ message: string; refresh?: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const session = useRef<ReturnType<typeof batchSession> | null>(null);
  const pending = useRef<AbortController | null>(null);
  const scheduled = current?.state === "scheduled";
  const saving = busy === "save" || busy === "cancel";
  useEffect(() => () => pending.current?.abort(), []);

  async function request(action: Action) {
    const write = action === "save" || action === "cancel";
    if (pending.current || (write && (!current || current.state === "running" || issue?.refresh))) return;
    if (action === "open") {
      setOpen(true);
      setCurrent(null);
      setDraft("");
      session.current = null;
    }
    setIssue(null);
    setNotice("");
    const when = Date.parse(draft + ":00+09:00");
    if (action === "save") {
      if (!Number.isFinite(when) || when <= Date.now()) {
        setIssue({ message: "한국 시간으로 현재보다 늦은 날짜와 시각을 선택해 주세요." });
        return;
      }
      if (draft === reservedTime(current)) {
        setIssue({ message: "예약된 시각과 다른 시각을 선택해 주세요." });
        return;
      }
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    let saved: Schedule | undefined;
    try {
      session.current ??= batchSession();
      const config = { ...session.current, signal: controller.signal };
      if (action === "cancel" && !await confirm({
        title: "학생 앱 알림 예약을 취소할까요?",
        message: reservedTime(current).replace("T", " ") + " (한국 시간) 알림을 취소합니다.",
        confirmText: "취소 확정", cancelText: "예약 유지", danger: true,
      })) return;
      if (write && current) {
        const result = await api.put<Schedule>(path, {
          send_at: action === "cancel" ? null : new Date(when).toISOString(),
          expected_id: current.id, expected_state: current.state,
        }, config);
        saved = checked(result.data);
      }
      const latest = checked((await api.get<Schedule>(path, config)).data);
      if (controller.signal.aborted) return;
      setCurrent(latest);
      if (saved && (saved.id !== latest.id || saved.state !== latest.state
        || (action === "save" && (latest.state !== "scheduled" || Date.parse(latest.send_at ?? "") !== when))
        || (action === "cancel" && latest.state !== "cancelled" && latest.state !== "none"))) {
        setIssue({ message: "예약 상태가 다시 바뀌었습니다. 최신 예약과 입력한 시각을 확인해 주세요." });
        return;
      }
      if (action !== "refresh" || draft === reservedTime(current)) setDraft(reservedTime(latest));
      if (saved) setNotice(action === "save" ? "예약을 저장했습니다." : "예약을 취소했습니다.");
    } catch (error) {
      if (controller.signal.aborted) return;
      const conflict = write && isApiErrorStatus(error, 409);
      const refresh = !write || !isApiErrorStatus(error, 400);
      const message = saved
        ? "처리 후 예약 상태를 불러오지 못했습니다."
        : conflict ? "예약 상태가 바뀌었습니다. " + extractApiError(error, "") + " 입력한 시각은 유지했습니다."
          : extractApiError(error, write ? "예약 변경을 확인하지 못했습니다." : "예약을 불러오지 못했습니다.");
      setIssue({ message, refresh });
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(null);
      }
    }
  }

  function close() {
    if (saving) return;
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
  }

  return <>
    <Button intent="secondary" size="sm" aria-haspopup="dialog" disabled={disabled}
      className={styles.trigger} onClick={() => void request("open")}>
      학생 앱 알림 예약
    </Button>
    {open && <AdminModal open onClose={close} closeDisabled={saving} noMinimize trapFocus>
      <ModalHeader title="학생 앱 알림 예약" />
      <ModalBody>
        <div className={styles.body}>
          <div>
            {title && <strong>{title}</strong>}
            <p>{description}</p>
            <p className={styles.channel}>학생이 알림을 켠 기기만 대상이며 학부모 알림톡은 발송되지 않습니다.</p>
          </div>
          <div className={styles.status}>
            <div role="status">
              {busy ? (saving ? "예약 처리 중…" : "예약 확인 중…") : current && <>
                <strong>{issue?.refresh && "이전 조회 · "}{labels[current.state]}</strong>
                {current.send_at && <span> · {koreaTime(current.send_at).replace("T", " ")} (한국 시간)</span>}
                {current.state === "running" && <p>처리가 끝나면 최신 상태를 확인해 주세요.</p>}
                {(current.state === "finished" || current.state === "failed") && <p>
                  푸시 서비스 접수 {current.accepted}대 · 실패 {current.failed}대<br />
                  접수 건수는 실제 수신이나 열람을 의미하지 않습니다.
                </p>}
                {notice && <p>{notice}</p>}
              </>}
            </div>
            <Button size="sm" disabled={!!busy} onClick={() => void request("refresh")}>최신 상태 확인</Button>
          </div>
          {current && current.state !== "running" && <label className={styles.field}>
            발송 일시 (한국 시간)
            <input type="datetime-local" data-modal-local-enter required step={60}
              value={draft} disabled={!!busy} onChange={event => {
                setDraft(event.target.value);
                setNotice("");
                if (!issue?.refresh) setIssue(null);
              }} />
          </label>}
          {issue && <p role="alert" className={styles.issue}>{issue.message}{issue.refresh && " 최신 상태를 확인한 뒤 다시 시도해 주세요."}</p>}
        </div>
      </ModalBody>
      <ModalFooter
        left={scheduled && <Button intent="ghost" disabled={!!busy || issue?.refresh} onClick={() => void request("cancel")}>예약 취소</Button>}
        right={<>
          <Button disabled={saving} onClick={close}>닫기</Button>
          {current && current.state !== "running" && <Button intent="primary" disabled={!!busy || issue?.refresh}
            onClick={() => void request("save")}>{scheduled ? "예약 변경" : "예약 저장"}</Button>}
        </>}
      />
    </AdminModal>}
  </>;
}
