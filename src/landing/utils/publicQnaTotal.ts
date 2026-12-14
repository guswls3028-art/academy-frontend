import { resolveTenantCode } from "@/shared/tenant";

export function showsPublicQnaTotal(): boolean {
  const tenant = resolveTenantCode();
  return tenant.ok && tenant.code === "tchul";
}

export function publicStudentQuestionCount(value: unknown): number | null {
  if (!showsPublicQnaTotal() || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}
