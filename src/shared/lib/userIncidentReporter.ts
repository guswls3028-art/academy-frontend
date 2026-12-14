import api, { type ApiRequestConfig } from "@/shared/api/axios";
import { sanitizeObservabilityPath } from "@/shared/lib/sentryContext";

const AUTO_REPORT_DEDUP_MS = 15 * 60_000;
const AUTO_REPORT_CONFIRM_MS = 5 * 60_000;

type UserIncidentPayload = {
  source: "manual" | "frontend_exception";
  message: string;
  route: string;
  errorName?: string;
  sentryEventId?: string;
};

/** Some browsers omit ErrorEvent.error. Never persist the message or source URL. */
export function windowErrorName(event: ErrorEvent): string {
  const name = event.error?.name;
  if (typeof name === "string" && name) return name;
  const message = (event.message || "").trim();
  if (message === "ResizeObserver loop limit exceeded" ||
      message === "ResizeObserver loop completed with undelivered notifications.") {
    return "ResizeObserverLoop";
  }
  if (/^Script error\.?$/i.test(message)) return "OpaqueScriptError";
  // Recover only standard exception names. Messages may include private page data.
  const match = /^(?:Uncaught )?(TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError):/.exec(message);
  return match?.[1] ?? "WindowError";
}

function autoReportKey(route: string, errorName: string): string {
  const raw = `${route}|${errorName}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  }
  return `user-incident:${Math.abs(hash)}`;
}

type AutoReportState = {
  firstSeenAt: number;
  lastSentAt: number;
};

function reserveAutoReport(
  route: string,
  errorName: string,
  confirmedPersistent: boolean,
): string | null {
  const key = autoReportKey(route, errorName);
  try {
    const now = Date.now();
    const stored = JSON.parse(sessionStorage.getItem(key) || "null") as AutoReportState | null;
    const firstSeenAt = Number(stored?.firstSeenAt || 0);
    const lastSentAt = Number(stored?.lastSentAt || 0);
    if (Number.isFinite(lastSentAt) && now - lastSentAt < AUTO_REPORT_DEDUP_MS) {
      return null;
    }
    if (
      !confirmedPersistent
      && (!Number.isFinite(firstSeenAt) || now - firstSeenAt > AUTO_REPORT_CONFIRM_MS)
    ) {
      sessionStorage.setItem(key, JSON.stringify({ firstSeenAt: now, lastSentAt: 0 }));
      return null;
    }
    sessionStorage.setItem(key, JSON.stringify({ firstSeenAt: now, lastSentAt: now }));
  } catch {
    // 저장소를 쓸 수 없으면 명시적으로 지속 오류로 확인된 경로만 제출한다.
    return confirmedPersistent ? key : null;
  }
  return key;
}

export async function submitUserIncident(
  payload: UserIncidentPayload,
  preservePage = payload.source === "manual",
): Promise<void> {
  const config: ApiRequestConfig = {
    timeout: 10_000,
    preservePageOnAuthFailure: preservePage,
  };
  const { data, status } = await api.post<{ incident_id: number }>(
    "/core/problem-reports/",
    {
      source: payload.source,
      message: payload.message.slice(0, 1000),
      route: sanitizeObservabilityPath(payload.route),
      error_name: (payload.errorName || "").slice(0, 100),
      sentry_event_id: (payload.sentryEventId || "").slice(0, 64),
      screen_size: typeof window === "undefined" ? "" : `${window.innerWidth}x${window.innerHeight}`.slice(0, 16),
    },
    config,
  );
  if (status !== 201 || !Number.isSafeInteger(data?.incident_id) || data.incident_id < 1) {
    throw new Error("Invalid incident receipt");
  }
}

export function reportClientException(
  errorName: string,
  options: {
    route?: string;
    sentryEventId?: string;
    confirmedPersistent?: boolean;
    preservePageOnAuthFailure?: boolean;
  } = {},
): void {
  const route = sanitizeObservabilityPath(
    options.route || (typeof window !== "undefined" ? window.location.href : "/unknown"),
  );
  const safeErrorName = String(errorName || "Error").slice(0, 100);
  const reservationKey = reserveAutoReport(
    route,
    safeErrorName,
    options.confirmedPersistent === true,
  );
  if (!reservationKey) return;

  void submitUserIncident({
    source: "frontend_exception",
    message: "사용자 화면에서 처리되지 않은 오류가 발생했습니다.",
    route,
    errorName: safeErrorName,
    sentryEventId: options.sentryEventId,
  }, options.preservePageOnAuthFailure).catch(() => {
    try {
      sessionStorage.setItem(
        reservationKey,
        JSON.stringify({ firstSeenAt: Date.now(), lastSentAt: 0 }),
      );
    } catch {
      // ignore
    }
    // 오류 보고 실패가 원래 사용자 오류를 덮거나 재귀 보고를 만들면 안 된다.
  });
}
