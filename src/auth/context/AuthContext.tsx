// PATH: src/app_admin/domains/auth/context/AuthContext.tsx
import { ensureAppAssetAccess } from "@/auth/assetSession";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import api, { clearTokens, getAccessToken, isSessionEnding, saveReturnPath } from "@/shared/api/axios";
import { clearHomeworkDraftGeneration } from "@/shared/storage/homeworkDraftStorage";
import { feedback } from "@/shared/ui/feedback/feedback";
import { resetParentStudentIdInMemory } from "@/shared/api/parentStudentSelection";
import { setSentryUser, clearSentryUser } from "@/shared/lib/sentryContext";
import { asyncStatusStore } from "@/shared/ui/asyncStatus/asyncStatusStore";
import { clearQuerySession } from "@/shared/auth/querySessionCleanup";
import {
  getSessionItem,
  removeSessionItem,
} from "@/shared/utils/safeSessionStorage";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import { isStudentSupportWindow } from "@/shared/auth/supportPreviewSession";
import { isPublicVideoLocation } from "@/shared/auth/publicVideoLocation";
import {
  AUTH_ACTIVE_GENERATION_KEY,
  AUTH_TOKEN_STORAGE_ERROR_EVENT,
  AUTH_TOKEN_STORAGE_ERROR_MESSAGE,
  authGenerationFromEnvelopeStorageKey,
  authGenerationFromStorageValue,
  readActiveAuthGenerationSafely,
  readAuthTokenEnvelopeSafely,
} from "@/shared/auth/tokenSession";

export type TenantRole =
  | "owner"
  | "admin"
  | "teacher"
  | "staff"
  | "student"
  | "parent";

export interface User {
  id: number;
  username: string;

  name: string | null;
  phone: string | null;

  is_staff: boolean;
  is_superuser: boolean;

  tenantRole: TenantRole | null;
  /** 학부모일 때 연결된 자녀 목록 (삭제되지 않은 학생만) */
  linkedStudents?: { id: number; name: string }[] | null;
  /** 초기 비밀번호 변경 강제 여부 */
  must_change_password?: boolean;
  /** 생애 첫 계정 안내를 아직 확인하지 않았는지 여부 */
  first_login_guide_required?: boolean;
  /** 서버가 현재 테넌트의 연체 안내 대상과 날짜를 결정한다. */
  subscription_notice?: SubscriptionNotice | null;
}

export interface SubscriptionNotice {
  subscription_expires_at: string;
  service_access_expires_at: string;
  days_overdue: number;
  days_remaining: number;
}

function plainOptional(value: string | null | undefined): string | null | undefined {
  return value == null ? value : richHtmlToPlainText(value);
}

function normalizeUserDisplay(user: User | null): User | null {
  if (!user) return null;
  return {
    ...user,
    name: plainOptional(user.name) ?? null,
    linkedStudents: Array.isArray(user.linkedStudents)
      ? user.linkedStudents.map((student) => ({
          ...student,
          name: richHtmlToPlainText(student.name),
        }))
      : user.linkedStudents,
  };
}

type AuthState = {
  user: User | null;
  isLoading: boolean;
  authUnavailable: boolean;
  refreshMe: () => Promise<User | null>;
  markFirstLoginGuideCompleted: () => void;
  clearAuth: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

function getResponseStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("response" in error)) {
    return undefined;
  }
  const response = (error as { response?: { status?: unknown } }).response;
  return typeof response?.status === "number" ? response.status : undefined;
}

function shouldClearAuthForStatus(status: number | undefined): boolean {
  return status === 401 || status === 403 || status === 404;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authUnavailable, setAuthUnavailable] = useState(false);
  const queryClient = useQueryClient();

  const clearAuth = useCallback(() => {
    // The axios interceptor has already cleared tokens and stored the return
    // path when it owns session expiry. Re-clearing here would erase both the
    // expiry notice and the post-login return path before /login renders.
    if (!isSessionEnding) clearTokens();
    asyncStatusStore.clearAll();
    clearSentryUser();
    resetParentStudentIdInMemory();
    clearQuerySession(queryClient);
    queryClient.clear();
    setUser(null);
    setAuthUnavailable(false);

    // 세션 만료 시 로그인 페이지로 이동 — axios interceptor가 이미 리다이렉트 중이면 스킵
    if (isSessionEnding) return;
    if (getSessionItem("session_expired") === "1") {
      removeSessionItem("session_expired");
      feedback.warn("세션이 만료되었습니다. 다시 로그인해 주세요.");
      saveReturnPath();
      window.location.href = "/login";
    }
  }, [queryClient]);

  const refreshMe = useCallback(async () => {
    const access = getAccessToken();
    if (!access) {
      setUser(null);
      setAuthUnavailable(false);
      return null;
    }

    try {
      const res = await api.get<User>("/core/me/");
      const u = normalizeUserDisplay(res.data ?? null);
      if (u?.tenantRole) await ensureAppAssetAccess(u.tenantRole);
      setUser(u);
      setAuthUnavailable(false);
      if (u) setSentryUser(u);
      return u;
    } catch (err: unknown) {
      if (shouldClearAuthForStatus(getResponseStatus(err))) {
        clearAuth();
      } else {
        setAuthUnavailable(true);
      }
      // 네트워크 오류(일시적 끊김 등)는 인증 상태를 유지 — axios 인터셉터의 refresh 메커니즘에 위임
      throw err;
    }
  }, [clearAuth]);

  useEffect(() => {
    if (!user?.tenantRole || import.meta.env.DEV) return;
    const renew = () => {
      if (document.visibilityState === "visible") void ensureAppAssetAccess().catch(() => setAuthUnavailable(true));
    };
    const timer = window.setInterval(renew, 30_000);
    window.addEventListener("pageshow", renew);
    document.addEventListener("visibilitychange", renew);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pageshow", renew);
      document.removeEventListener("visibilitychange", renew);
    };
  }, [user?.id, user?.tenantRole]);

  const markFirstLoginGuideCompleted = useCallback(() => {
    setUser((current) => (
      current
        ? { ...current, first_login_guide_required: false }
        : current
    ));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const access = getAccessToken();
        if (!access) {
          setUser(null);
          setAuthUnavailable(false);
          return;
        }

        const res = await api.get<User>("/core/me/");
        const u = normalizeUserDisplay(res.data ?? null);
        if (u?.tenantRole) await ensureAppAssetAccess(u.tenantRole);
        setUser(u);
        setAuthUnavailable(false);
        if (u) setSentryUser(u);
      } catch (err: unknown) {
        if (shouldClearAuthForStatus(getResponseStatus(err))) {
          clearAuth();
        } else {
          setAuthUnavailable(true);
        }
        // 네트워크 오류(일시적 끊김)는 인증 상태 유지 — 로그아웃하지 않음
      } finally {
        setIsLoading(false);
      }
    })();
  }, [clearAuth]);

  // 다른 탭/창의 logout, expiry 또는 account switch는 이전 계정의
  // query/current-user를 즉시 폐기한다. same-account refresh rotation은
  // 유효한 active envelope를 유지하므로 캐시를 불필요하게 지우지 않는다.
  useEffect(() => {
    if (isStudentSupportWindow()) return;
    const clearCrossTabSession = () => {
      clearQuerySession(queryClient);
      queryClient.clear();
      resetParentStudentIdInMemory();
      clearSentryUser();
      setUser(null);
      setAuthUnavailable(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_ACTIVE_GENERATION_KEY) {
        const previousGeneration = authGenerationFromStorageValue(e.oldValue);
        const nextGeneration = authGenerationFromStorageValue(e.newValue);
        if (previousGeneration !== nextGeneration) {
          if (previousGeneration) void clearHomeworkDraftGeneration(previousGeneration).catch(() => undefined);
          clearCrossTabSession();
        }
        return;
      }

      const eventGeneration = authGenerationFromEnvelopeStorageKey(e.key);
      if (!eventGeneration || eventGeneration !== readActiveAuthGenerationSafely()) return;
      const activeEnvelope = readAuthTokenEnvelopeSafely();
      if (activeEnvelope?.generation === eventGeneration) return;
      void clearHomeworkDraftGeneration(eventGeneration).catch(() => undefined);
      clearCrossTabSession();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [queryClient]);

  useEffect(() => {
    const onStorageError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      feedback.error(detail?.message || AUTH_TOKEN_STORAGE_ERROR_MESSAGE);
      setAuthUnavailable(true);
    };
    window.addEventListener(AUTH_TOKEN_STORAGE_ERROR_EVENT, onStorageError);
    return () => window.removeEventListener(AUTH_TOKEN_STORAGE_ERROR_EVENT, onStorageError);
  }, []);

  // 탭 포커스 시 인증 재검사 — 만료된 탭/다른 기기에서 열어둔 화면은 로그인으로 보냄
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const access = getAccessToken();
      if (!access) {
        // 이전에 로그인 상태였으면 세션 만료 → 로그인으로
        if (user) {
          clearAuth();
          if (isPublicVideoLocation()) return;
          feedback.warn("세션이 만료되었습니다. 다시 로그인해 주세요.");
          saveReturnPath();
          window.location.href = "/login";
        }
        return;
      }
      api.get<User>("/core/me/").then(
        async (res) => {
          const newUser = normalizeUserDisplay(res.data ?? null);
          if (newUser?.tenantRole) await ensureAppAssetAccess(newUser.tenantRole);
          setUser(newUser);
          setAuthUnavailable(false);
          if (newUser) setSentryUser(newUser);
        },
        (err: unknown) => {
          if (shouldClearAuthForStatus(getResponseStatus(err))) {
            clearAuth();
          } else {
            setAuthUnavailable(true);
          }
          // 네트워크 오류는 인증 상태 유지
        }
      ).catch(() => setAuthUnavailable(true));
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [user, clearAuth]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      isLoading,
      authUnavailable,
      refreshMe,
      markFirstLoginGuideCompleted,
      clearAuth,
    }),
    [
      user,
      isLoading,
      authUnavailable,
      refreshMe,
      markFirstLoginGuideCompleted,
      clearAuth,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// 기존 public import 경로를 유지한다. 대규모 학생 화면 style 부채와 분리해 처리하기 위한 예외.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuthContext() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuthContext must be used within AuthProvider");
  }
  return ctx;
}
