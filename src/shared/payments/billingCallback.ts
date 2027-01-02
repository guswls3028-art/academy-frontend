// Capture once before routing and telemetry start. Never persist Toss credentials.
export const billingCallbackPath = "/workspace/billing/card/callback";
export const billingReturnPaths = {
  desktop: "/workspace/settings/billing",
  mobile: "/workspace/mobile/billing",
  settings: "/workspace/mobile/settings",
};
export type BillingReturn = keyof typeof billingReturnPaths;

let pending: URLSearchParams | undefined;

export function captureBillingCallback() {
  if (location.pathname !== billingCallbackPath || !location.search) return;
  pending = new URLSearchParams(location.search);
  history.replaceState(history.state, "", location.pathname);
}

export function takeBillingCallback() {
  const params = pending;
  pending = undefined;
  return params;
}

export function withBillingReturn(rawUrl: string, target: BillingReturn, status: "success" | "fail") {
  const url = new URL(rawUrl);
  if (url.origin !== location.origin || url.pathname !== billingCallbackPath ||
      !url.searchParams.get("state") || url.searchParams.get("status") !== status) {
    throw new Error("카드 인증 복귀 주소를 확인할 수 없습니다.");
  }
  url.searchParams.set("return", target);
  return url.toString();
}
