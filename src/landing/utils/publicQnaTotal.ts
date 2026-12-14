import { resolveTenantCode } from "@/shared/tenant";

export function showsPublicQnaTotal(): boolean {
  const tenant = resolveTenantCode();
  return tenant.ok && tenant.code === "tchul";
}

export function formatPublicQnaTotal(value: unknown): string | null {
  if (!showsPublicQnaTotal() || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value.toLocaleString("ko-KR");
}
