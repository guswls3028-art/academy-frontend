// Tenant-owned settings and public publishing use the current membership only.
export function isTenantAdminRole(role: string | null | undefined) {
  return role === "owner" || role === "admin";
}
