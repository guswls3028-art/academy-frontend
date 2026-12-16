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
import styles from "./HomeworkPushSchedule.module.css";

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

export default function HomeworkPushSchedule({ homeworkId }: { homeworkId: number }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [current, setCurrent] = useState<Schedule | null>(null);
  const [draft, setDraft] = useState("");
  const [issue, setIssue] = useState<{ message: string; refresh?: boolean } | null>(null);
  const [notice, setNotice] = useState("");
  const session = useRef<ReturnType<typeof batchSession> | null>(null);
  const pending = useRef<AbortController | null>(null);
  const path = "/teacher-app/push/homework/" + homeworkId + "/";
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
      const conflict = isApiErrorStatus(error, 409);
      const refresh = !write || !isApiErrorStatus(error, 400);
      const message = saved
        ? "처리 후 예약 상태를 불러오지 못했습니다."
        : conflict ? "예약 상태가 바뀌었습니다. 입력한 시각은 유지했습니다."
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
    <Button intent="secondary" size="sm" aria-haspopup="dialog" onClick={() => void request("open")}>
      학생 앱 알림 예약
    </Button>
    {open && <AdminModal open onClose={close} closeDisabled={saving} noMinimize trapFocus>
      <ModalHeader title="학생 앱 알림 예약" />
      <ModalBody>
        <div className={styles.body}>
          <p>발송 시점에 이 과제를 제출하지 않은 학생에게 한 번만 보냅니다. 학생이 알림을 켠 기기만 대상이며 학부모 알림톡은 발송되지 않습니다.</p>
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
