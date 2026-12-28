import api, {
  capturePlaybackEventScope as captureRequestScope,
  createAuthSessionBoundConfig,
  isApiErrorStatus,
  isPlaybackEventScopeCurrent as isScopeCurrent,
} from "@/shared/api/axios";
const SCOPE = "/student/";
const SCRIPT = "/student-sw.js";
const API = "/student/push/";
export const messages = {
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

export type Device = { state: "on" | "replace"; endpoint: string }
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

export async function readDevice(scope: Scope, signal: AbortSignal, chat = false): Promise<Device> {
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
    const { data } = await api.post<{ subscribed: boolean }>(API + "status/" + (chat ? "?chat=1" : ""), { endpoint }, config(scope, signal));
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

export async function changeDevice(device: Device, scope: Scope, signal: AbortSignal, chat = false): Promise<Device> {
  const request = () => config(scope, signal);
  request();
  if (device.state === "on") {
    const { endpoint } = device;
    const registration = await navigator.serviceWorker.getRegistration(SCOPE);
    if (!registration) return readDevice(scope, signal, chat);
    requireStudentWorker(registration);
    const current = await registration.pushManager.getSubscription();
    if (current?.endpoint !== endpoint) return readDevice(scope, signal, chat);
    const { data } = await api.post<{ subscribed: boolean }>(API + "unsubscribe/" + (chat ? "?chat=1" : ""), { endpoint }, request());
    if (data.subscribed !== false || !await current.unsubscribe()) throw new Error("Could not disconnect");
    return { state: "off" };
  }

  // Start permission synchronously inside the student's click, before network or worker waits.
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") return { state: permission === "denied" ? "blocked" : "dismissed" };
  const { data } = await api.get<{ public_key: string }>(API + "vapid-key/" + (chat ? "?chat=1" : ""), request());
  if (!data.public_key) throw new Error("Missing application key");
  const raw = atob(data.public_key.replace(/-/g, "+").replace(/_/g, "/"));
  const applicationServerKey = Uint8Array.from(raw, char => char.charCodeAt(0));
  const manager = await registerWorker();
  const existing = await manager.getSubscription();
  if (existing) {
    if (device.state !== "replace" || existing.endpoint !== device.endpoint) return readDevice(scope, signal, chat);
    // Only replace a previously disclosed stale local endpoint. Never bind it to another account.
    request();
    if (!await existing.unsubscribe()) throw new Error("Could not replace push subscription");
  }
  request();
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const { endpoint } = subscription;
  if (device.state === "replace" && endpoint === device.endpoint) throw new Error("Push endpoint did not rotate");
  const saved = await api.post<{ subscribed: boolean }>(API + "subscribe/" + (chat ? "?chat=1" : ""), {
    endpoint, p256dh_key: key(subscription, "p256dh"), auth_key: key(subscription, "auth"),
  }, request());
  if (saved.data.subscribed !== true) throw new Error("Missing subscription confirmation");
  return chat ? readDevice(scope, signal, true) : { state: "on", endpoint };
}
