import type { TenantRole } from "@/auth/context/AuthContext";
import { isTenantAdminRole } from "@/shared/auth/tenantRoles";

export function storagePermissions(role: TenantRole | null | undefined) {
  const isAdmin = isTenantAdminRole(role);
  return { isAdmin, canUseMatchup: isAdmin || role === "teacher" || role === "staff" };
}
