import { getLocalItem, setLocalItem } from "@/shared/utils/safeLocalStorage";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Bell, BellRing, Check, ChevronRight, Download, ShieldCheck, X } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import { useA2HS } from "@/shared/pwa/useA2HS";
import { capturePlaybackEventScope, isPlaybackEventScopeCurrent } from "@/shared/api/axios";
import { readDevice, changeDevice, messages, type Device } from "../domains/dashboard/assistant/studentPushDevice";
import styles from "./MessageNotificationBar.module.css";

const captions = {
  on: "연결됨", off: "꺼짐", replace: "다시 연결", blocked: "차단됨", dismissed: "허용 대기",
  install: "설치 필요", unsupported: "지원 안 됨", failed: "확인 필요", unsaved: "재시도 필요",
};

export default function MessageNotificationBar({ parent, userId }: { parent: boolean; userId: number }) {
  const [scope] = useState(capturePlaybackEventScope);
  const { isInstalled, canInstall, isPrompting, promptInstall } = useA2HS();
  const [device, setDevice] = useState<Device | null>(null);
  const [saving, setSaving] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [guide, setGuide] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pending = useRef<AbortController | null>(null);
  const changing = useRef(false);
  const key = ["chat-setup-v1", scope.tenantCode, userId, parent, isInstalled].join("-");
  const [dismissed, setDismissed] = useState(() => {
    try { return getLocalItem(key) === "later"; } catch { return false; }
  });
  function defer() {
    try { setLocalItem(key, "later"); } catch { /* Still dismiss for this session. */ }
    setDismissed(true);
  }
  const refresh = useCallback(async () => {
    if (document.hidden || changing.current || !isPlaybackEventScopeCurrent(scope)) return;
    pending.current?.abort();
    setOffline(!navigator.onLine);
    if (!navigator.onLine) return;
    const controller = new AbortController();
    pending.current = controller;
    try {
      const next = await readDevice(scope, controller.signal, true);
      if (!controller.signal.aborted && isPlaybackEventScopeCurrent(scope)) setDevice(next);
    } catch {
      if (!controller.signal.aborted) setDevice({ state: "failed" });
    }
  }, [scope]);

  useEffect(() => {
    let active = true;
    let permission: PermissionStatus | undefined;
    void refresh();
    const timer = setInterval(refresh, 60000);
    const events = ["focus", "online", "offline", "pageshow"];
    events.forEach(event => window.addEventListener(event, refresh));
    document.addEventListener("visibilitychange", refresh);
    navigator.serviceWorker?.addEventListener("controllerchange", refresh);
    void navigator.permissions?.query({ name: "notifications" }).then(result => {
      if (active) {
        permission = result;
        result.addEventListener("change", refresh);
      }
    }).catch(() => undefined);
    return () => {
      active = false;
      pending.current?.abort();
      clearInterval(timer);
      events.forEach(event => window.removeEventListener(event, refresh));
      document.removeEventListener("visibilitychange", refresh);
      permission?.removeEventListener("change", refresh);
      navigator.serviceWorker?.removeEventListener("controllerchange", refresh);
    };
  }, [refresh]);

  async function toggle() {
    if (!device || changing.current) return;
    changing.current = true;
    setSaving(true);
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const next = await changeDevice(device, scope, controller.signal, true);
      if (!controller.signal.aborted && isPlaybackEventScopeCurrent(scope)) {
        setDevice(next);
        if (next.state === "on" || next.state === "off") defer();
      }
    } catch {
      if (!controller.signal.aborted) setDevice({ state: "unsaved" });
    } finally {
      changing.current = false;
      setSaving(false);
      setOffline(!navigator.onLine);
    }
  }

  const state = device?.state;
  const connected = state === "on" && !offline;
  const retry = offline || state === "failed" || state === "unsaved" || state === "blocked";
  const status = offline ? "오프라인" : saving ? "설정 중" : state ? captions[state] : "확인 중";
  const first = !dismissed && !connected && !offline && !!state;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const explanation = offline ? "인터넷 연결을 확인한 뒤 다시 시도해 주세요."
    : state === "unsupported" ? "이 브라우저는 기기 알림을 지원하지 않아요. 앱 안에서 메시지의 빨간 숫자를 확인하세요."
    : state === "replace" ? "이 브라우저의 이전 알림 연결을 해제하고 지금 로그인한 계정으로 새로 연결합니다."
    : state ? messages[state] : "이 기기의 알림 상태를 확인하고 있어요.";

  return <div className={styles.root} data-tone={retry ? "warn" : connected ? "on" : "idle"}>
    <div className={styles.row}>
      <button type="button" aria-haspopup="dialog" className={styles.open} onClick={() => {
        sheet.current?.showModal();
        void refresh();
      }}>
        <span className={styles.dot} /><strong>메시지 알림</strong>
        <span role="status">{status}</span>
        <span className={styles.cta}>{first ? isInstalled ? "알림 설정" : "앱 설치 · 알림 설정" : "설정"}
          <ChevronRight size={ICON.sm} aria-hidden /></span>
      </button>
      {first && <button type="button" className={styles.close} aria-label="설치 안내 나중에 보기" onClick={defer}><X size={ICON.sm} aria-hidden /></button>}
    </div>
    <dialog ref={sheet} className={styles.sheet} aria-labelledby={titleId} onClose={defer}>
      <div className={styles.heading}>
        <h2 id={titleId}>이 기기의 알림 설정</h2>
        <button type="button" className={styles.close} aria-label="닫기" onClick={() => sheet.current?.close()}><X size={ICON.md} aria-hidden /></button>
      </div>
      <p>{parent ? "학부모님께 직접 보낸 메시지만 알려드려요." : "선생님의 새 메시지와 과제·시험·성적표·설문 미제출 알림을 받아보세요."}</p>
      <div className={styles.step}>
        <strong>{isInstalled ? <Check size={ICON.md} aria-hidden /> : <Download size={ICON.md} aria-hidden />}홈 화면에 앱 추가</strong>
        {isInstalled ? <span>설치됨</span> : <button type="button" className={styles.secondary}
          disabled={isPrompting} onClick={() => {
            if (canInstall) void promptInstall().then(ok => setGuide(!ok));
            else setGuide(current => !current);
          }}>{canInstall ? "앱 설치" : "설치 방법"}</button>}
      </div>
      {!isInstalled && (guide || ios) && <p>{ios
        ? "Safari의 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택하세요. 홈 화면의 앱을 다시 열고 로그인한 다음 알림을 켜 주세요."
        : "Chrome 또는 Edge 메뉴에서 ‘앱 설치’나 ‘홈 화면에 추가’를 선택한 뒤 앱을 열어 주세요."}</p>}
      <div className={styles.step}>
        <strong>{connected ? <BellRing size={ICON.md} aria-hidden /> : <Bell size={ICON.md} aria-hidden />}기기 알림</strong>
        <span className={styles.state}>{status}</span>
      </div>
      {state !== "off" && !connected && <p role="status">{explanation}</p>}
      <p>홈 화면 아이콘 표시는 기기와 알림 설정에 따라 달라요.</p>
      <p className={styles.privacy}><ShieldCheck size={ICON.md} aria-hidden />
        공용 기기에서는 사용을 마치기 전에 알림을 꺼 주세요.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={() => sheet.current?.close()}>{connected ? "완료" : "나중에"}</button>
        {state && state !== "install" && state !== "unsupported" && <button type="button"
          className={connected ? styles.secondary : styles.primary} disabled={saving}
          onClick={() => void (retry ? refresh() : toggle())}>
          {saving ? "설정 중…" : retry ? "다시 확인" : connected ? "알림 끄기" : state === "replace" ? "새로 연결" : "알림 켜기"}
        </button>}
      </div>
    </dialog>
  </div>;
}
