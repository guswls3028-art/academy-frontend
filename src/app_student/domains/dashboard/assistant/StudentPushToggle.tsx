import { useEffect, useId, useRef, useState } from "react";
import { Bell, ChevronDown } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import { changeDevice, messages, readDevice, type Device } from "./studentPushDevice";
import { capturePlaybackEventScope as captureRequestScope } from "@/shared/api/axios";
import styles from "./StudentPushToggle.module.css";

export function StudentPushToggle() {
  const id = useId();
  const [scope] = useState(captureRequestScope);
  const [expanded, setExpanded] = useState(false);
  const [device, setDevice] = useState<Device>({ state: "off" });
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function update(change: boolean) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const next = change
        ? await changeDevice(device, scope, controller.signal)
        : await readDevice(scope, controller.signal);
      setDevice(next);
    } catch {
      setDevice({ state: change ? "unsaved" : "failed" });
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  const { state } = device;
  const canChange = state === "on" || state === "off" || state === "replace" || state === "dismissed";
  return (
    <div className={styles.control}>
      <button type="button" className={styles.trigger} aria-expanded={expanded} aria-controls={id}
        onClick={() => {
          setExpanded(!expanded);
          if (!expanded) void update(false);
        }}>
        <Bell size={ICON.sm} aria-hidden />미제출 알림<ChevronDown size={ICON.sm} aria-hidden />
      </button>
      <div id={id} className={styles.panel} hidden={!expanded}>
        <div>
          <strong>과제·시험·성적표·설문 중 남은 일이 있으면 선생님이 정한 시각에 알려드려요.</strong>
          <p role="status">{busy ? "알림 설정을 확인하고 있어요…" : messages[state]}</p>
        </div>
        {state !== "unsupported" && state !== "install" && (
          <button type="button" className={styles.action} disabled={busy} onClick={() => void update(canChange)}>
            {busy ? "확인 중" : !canChange ? "다시 확인" : state === "on" ? "알림 끄기" : "알림 켜기"}
          </button>
        )}
      </div>
    </div>
  );
}
