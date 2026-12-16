import { useEffect, useId, useRef, useState } from "react";
import { Bell, ChevronDown } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import api, {
  capturePlaybackEventScope as captureRequestScope,
  createAuthSessionBoundConfig,
  isApiErrorStatus,
  isPlaybackEventScopeCurrent as isScopeCurrent,
} from "@/shared/api/axios";
import styles from "./StudentPushToggle.module.css";

const SCOPE = "/student/";
const SCRIPT = "/student-sw.js";
const API = "/student/push/";
const messages = {
  off: "이 기기에서 꺼져 있어요.",
  on: "이 기기에서 켜져 있어요.",
  replace: "켜면 이 브라우저의 이전 학습 알림 연결을 교체해요.",
  dismissed: "알림을 켜려면 권한 요청에서 허용을 선택해 주세요.",
  blocked: "알림이 차단됐어요. 브라우저나 기기 설정에서 알림을 허용한 뒤 다시 확인해 주세요.",
  install: "iPhone·iPad에서는 공유 메뉴의 ‘홈 화면에 추가’를 선택한 뒤 홈 화면에서 앱을 열어 주세요.",
  unsupported: "이 브라우저에서는 알림을 지원하지 않아요. 학습 도우미에서 직접 확인할 수 있어요.",
  failed: "알림 상태를 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.",
  unsaved: "알림 설정을 변경하지 못했어요. 이 기기의 상태를 다시 확인해 주세요.",
};

type Device = { state: "on" | "replace"; endpoint: string }
  | { state: Exclude<keyof typeof messages, "on" | "replace"> };
type Scope = ReturnType<typeof captureRequestScope>;

function config(scope: Scope, signal: AbortSignal) {
  if (!scope.generation || !scope.tenantCode || signal.aborted || !isScopeCurrent(scope)) {
    throw new Error("Student session changed");
  }
  return createAuthSessionBoundConfig(scope.generation, signal, scope.tenantCode);
}

function requireStudentWorker(registration: ServiceWorkerRegistration) {
  const worker = registration.active ?? registration.installing ?? registration.waiting;
  if (registration.scope !== new URL(SCOPE, location.origin).href
    || worker?.scriptURL !== new URL(SCRIPT, location.origin).href) {
    throw new Error("Unexpected student worker");
  }
  return worker;
}

async function readDevice(scope: Scope, signal: AbortSignal): Promise<Device> {
  if (!window.isSecureContext || !window.Notification || !window.PushManager || !navigator.serviceWorker) {
    return { state: (navigator as Navigator & { standalone?: boolean }).standalone === false ? "install" : "unsupported" };
  }
  if (Notification.permission === "denied") return { state: "blocked" };
  // A broader registration (such as /) must never be queried or modified.
  const registration = await navigator.serviceWorker.getRegistration(SCOPE);
  if (!registration || registration.scope !== new URL(SCOPE, location.origin).href) return { state: "off" };
  requireStudentWorker(registration);
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return { state: "off" };
  const { endpoint } = subscription;
  try {
    const { data } = await api.post<{ subscribed: boolean }>(API + "status/", { endpoint }, config(scope, signal));
    if (typeof data.subscribed !== "boolean") throw new Error("Missing subscription status");
    return { state: data.subscribed && Notification.permission === "granted" ? "on" : "replace", endpoint };
  } catch (error) {
    if (isApiErrorStatus(error, 409)) return { state: "replace", endpoint };
    throw error;
  }
}

async function registerWorker() {
  const registration = await navigator.serviceWorker.register(SCRIPT, { scope: SCOPE, updateViaCache: "none" });
  const worker = requireStudentWorker(registration);
  // serviceWorker.ready can resolve to another app's registration after SPA navigation.
  if (worker.state !== "activated") await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 15_000);
    function finish(ok: boolean) {
      clearTimeout(timeout);
      worker.removeEventListener("statechange", check);
      if (ok) resolve();
      else reject(new Error("Student worker activation failed"));
    }
    function check() {
      if (worker.state === "activated" || worker.state === "redundant") finish(worker.state === "activated");
    }
    worker.addEventListener("statechange", check);
    check();
  });
  return registration.pushManager;
}

function key(subscription: PushSubscription, name: PushEncryptionKeyName) {
  const bytes = subscription.getKey(name);
  if (!bytes) throw new Error("Missing browser push key");
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function changeDevice(device: Device, scope: Scope, signal: AbortSignal): Promise<Device> {
  const request = () => config(scope, signal);
  request();
  if (device.state === "on") {
    const { endpoint } = device;
    const registration = await navigator.serviceWorker.getRegistration(SCOPE);
    if (!registration) return readDevice(scope, signal);
    requireStudentWorker(registration);
    const current = await registration.pushManager.getSubscription();
    if (current?.endpoint !== endpoint) return readDevice(scope, signal);
    const { data } = await api.post<{ subscribed: boolean }>(API + "unsubscribe/", { endpoint }, request());
    if (data.subscribed !== false || !await current.unsubscribe()) throw new Error("Could not disconnect");
    return { state: "off" };
  }

  // Start permission synchronously inside the student's click, before network or worker waits.
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") return { state: permission === "denied" ? "blocked" : "dismissed" };
  const { data } = await api.get<{ public_key: string }>(API + "vapid-key/", request());
  if (!data.public_key) throw new Error("Missing application key");
  const raw = atob(data.public_key.replace(/-/g, "+").replace(/_/g, "/"));
  const applicationServerKey = Uint8Array.from(raw, char => char.charCodeAt(0));
  const manager = await registerWorker();
  const existing = await manager.getSubscription();
  if (existing) {
    if (device.state !== "replace" || existing.endpoint !== device.endpoint) return readDevice(scope, signal);
    // Only replace a previously disclosed stale local endpoint. Never bind it to another account.
    request();
    if (!await existing.unsubscribe()) throw new Error("Could not replace push subscription");
  }
  request();
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const { endpoint } = subscription;
  if (device.state === "replace" && endpoint === device.endpoint) throw new Error("Push endpoint did not rotate");
  const saved = await api.post<{ subscribed: boolean }>(API + "subscribe/", {
    endpoint, p256dh_key: key(subscription, "p256dh"), auth_key: key(subscription, "auth"),
  }, request());
  if (saved.data.subscribed !== true) throw new Error("Missing subscription confirmation");
  return { state: "on", endpoint };
}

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
