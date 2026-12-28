import { useMemo } from "react";
import useAuth from "@/auth/hooks/useAuth";
import { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";

// Keep only an opaque reference. A new login must never restore another session's result.
export function useTeacherTaskScope(task: "solver" | "assistant" | "agent") {
  const { user } = useAuth();
  const tenant = getTenantCodeForApiRequest();
  const generation = readAuthTokenEnvelopeSafely()?.generation;
  const userId = user?.id;
  return useMemo(() => {
    if (!tenant || !generation || !userId) return null;
    const key = `teacher:${task}:${tenant}:${userId}:${generation}`;
    const current = () => getTenantCodeForApiRequest() === tenant
      && readAuthTokenEnvelopeSafely()?.generation === generation;
    return {
      key,
      config: createAuthSessionBoundConfig(generation, undefined, tenant),
      current,
      read() {
        const id = getSessionItem(key);
        return id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : "";
      },
      remember(id: string) {
        if (!current()) return false;
        removeSessionItem(key);
        setSessionItem(key, id);
        return getSessionItem(key) === id;
      },
      forget: () => removeSessionItem(key),
    };
  }, [task, tenant, userId, generation]);
}

export type TeacherTaskScope = NonNullable<ReturnType<typeof useTeacherTaskScope>>;
