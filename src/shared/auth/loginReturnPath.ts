import type { TenantRole } from "@/auth/context/AuthContext";

/** Only a canonical, same-origin app path can be replayed after login. */
export function loginReturnPath(path: string | null, role: TenantRole | null | undefined): string | null {
  if (!path || !role) return null;
  const pathname = path.split(/[?#]/, 1)[0];
  const section = /^\/(student|workspace|admin|teacher|dev|landing|promo)(?:\/|$)/i.exec(pathname)?.[1].toLowerCase();
  if (!section || /\\|%2f|%5c/i.test(pathname)) return null;
  try {
    const parsed = new URL(path, "https://academy.invalid");
    if (parsed.pathname !== pathname || parsed.origin !== "https://academy.invalid") return null;
  } catch {
    return null;
  }

  const studentApp = role === "student" || role === "parent";
  if (section === "student") return studentApp ? path : null;
  if (section === "landing" || section === "promo") return path;
  if (section === "dev") return role === "owner" ? path : null;
  return studentApp ? null : path;
}
