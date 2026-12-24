/* eslint-disable react-refresh/only-export-components */
// PATH: src/shared/program/index.tsx
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import api, { type ApiRequestConfig } from "@/shared/api/axios";
import { getTenantBranding, getTenantDefByHostname, getTenantIdFromCode, resolveTenantCode } from "@/shared/tenant";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import "@/shared/tenant/jeongseongwon.css";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import type { StudentHome } from "./studentHome";

export type Program = {
  tenantCode: string;
  isPlatformAdmin?: boolean;
  learning_features_enabled?: boolean;
  display_name: string;

  ui_config: {
    student_home?: StudentHome;
    logo_url?: string;
    primary_color?: string;
    login_title?: string;
    login_subtitle?: string;
    window_title?: string;
  };

  feature_flags: Record<string, boolean | string | number>;
  is_active: boolean;
};

/** 로컬 개발 시 백엔드 미기동으로 /core/program/ 실패해도 /login 접근 가능하도록 fallback */
const DEV_FALLBACK_PROGRAM: Program = {
  tenantCode: "9999",
  isPlatformAdmin: true,
  display_name: "학원플러스 (로컬)",
  ui_config: { login_title: "학원플러스", login_subtitle: "로컬 개발" },
  feature_flags: {},
  is_active: true,
};

function getDevFallbackProgram(): Program {
  const resolved = resolveTenantCode();
  const tenantCode = resolved.ok ? resolved.code : DEV_FALLBACK_PROGRAM.tenantCode;
  const tenantId = getTenantIdFromCode(tenantCode);
  const branding = tenantId ? getTenantBranding(tenantId) : null;

  return {
    ...DEV_FALLBACK_PROGRAM,
    tenantCode,
    isPlatformAdmin: tenantCode === "9999",
    display_name: branding?.loginTitle || DEV_FALLBACK_PROGRAM.display_name,
    ui_config: branding
      ? {
          login_title: branding.loginTitle,
          login_subtitle: branding.loginSubtitle,
          logo_url: branding.logoUrl,
          window_title: branding.windowTitle,
        }
      : DEV_FALLBACK_PROGRAM.ui_config,
  };
}

function plainOptional(value: string | undefined): string | undefined {
  return value == null ? value : richHtmlToPlainText(value);
}

function normalizeProgramDisplay(program: Program): Program {
  const logo = program.ui_config?.logo_url;
  const isBuiltInLogo = program.tenantCode === "hakwonplus" && logo &&
    /^(?:https:\/\/(?:www\.)?hakwonplus\.com)?\/tenants\/hakwonplus\/logo\.png(?:\?[^#]*)?$/.test(logo);
  return {
    ...program,
    display_name: richHtmlToPlainText(program.display_name),
    ui_config: {
      ...program.ui_config,
      logo_url: isBuiltInLogo ? getTenantBranding(1).logoUrl : logo,
      login_title: plainOptional(program.ui_config?.login_title),
      login_subtitle: plainOptional(program.ui_config?.login_subtitle),
      window_title: plainOptional(program.ui_config?.window_title),
    },
  };
}

type ProgramState = {
  program: Program | null;
  isLoading: boolean;
  error: boolean;
  tenantMismatch: boolean;
  refetch: () => Promise<void>;
};

const ProgramContext = createContext<ProgramState | null>(null);

let programBootstrapPromise: Promise<Program | null> | null = null;

function isRetryableProgramError(e: unknown): boolean {
  const err = e as { response?: { status?: number }; code?: string; message?: string };
  const status = err?.response?.status;
  if (typeof status === "number") {
    return status >= 500;
  }
  return err?.code === "ERR_NETWORK" || Boolean(err?.message?.includes("Network Error"));
}

function fetchProgramBootstrap(): Promise<Program | null> {
  if (programBootstrapPromise) return programBootstrapPromise;

  programBootstrapPromise = (async () => {
    const attemptFetch = async (attempt = 0): Promise<Program | null> => {
      try {
        const res = await api.get<Program>("/core/program/", { skipAuth: true } as ApiRequestConfig);
        return res.data ? normalizeProgramDisplay(res.data) : null;
      } catch (e: unknown) {
        if (import.meta.env.DEV) {
          const err = e as {
            code?: string;
            message?: string;
            response?: { status?: number; data?: unknown };
          };
          const status = err?.response?.status;
          const responseData = err?.response?.data;
          const localBackendUnavailable =
            err?.code === "ERR_NETWORK" ||
            err?.message?.includes("Network Error") ||
            // Vite's refused proxy connection is surfaced to Axios as an empty 500.
            (status === 500 && (responseData === "" || responseData == null));
          if (localBackendUnavailable) {
            console.warn(
              "[로컬 개발] 백엔드에 연결할 수 없습니다. Django 서버를 실행해 주세요.\n" +
                "  예: academy 폴더에서 'Academy Local Dev.bat' 실행 또는\n" +
                "  python manage.py runserver 0.0.0.0:8000"
            );
            return getDevFallbackProgram();
          }
        }
        if (attempt < 2 && isRetryableProgramError(e)) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          return attemptFetch(attempt + 1);
        }
        throw e;
      }
    };

    return attemptFetch();
  })().finally(() => {
    programBootstrapPromise = null;
  });

  return programBootstrapPromise;
}

export function ProgramProvider({ children }: { children: React.ReactNode }) {
  const [program, setProgram] = useState<Program | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tenantMismatch, setTenantMismatch] = useState(false);

  const load = useCallback(async () => {
    try {
      const p = await fetchProgramBootstrap();
      // A registered school must never consume another school's title, permissions or routes.
      // Local and preview hosts explicitly select a program for development.
      const host = getTenantDefByHostname(window.location.hostname);
      const mismatch = !!host && host.code !== "9999" && !!p && host.code !== p.tenantCode;
      setTenantMismatch(mismatch);
      setError(mismatch);
      setProgram(mismatch ? null : p);
    } catch {
      setTenantMismatch(false);
      setProgram(null);
      setError(true);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await load();
      } finally {
        setIsLoading(false);
      }
    })();
  }, [load]);

  useEffect(() => {
    if (!isJeongseongwon(program)) return;
    const root = document.documentElement;
    root.dataset.jswWorkspace = "true";
    return () => { delete root.dataset.jswWorkspace; };
  }, [program]);

  const value = useMemo<ProgramState>(
    () => ({ program, isLoading, error, tenantMismatch, refetch: load }),
    [program, isLoading, error, tenantMismatch, load],
  );

  return (
    <ProgramContext.Provider value={value}>
      {children}
    </ProgramContext.Provider>
  );
}

// Standalone shared tools have no program provider. Opt in only for the resolved tenant.
export function useJeongseongwonProgram() {
  return isJeongseongwon(useContext(ProgramContext)?.program ?? null);
}

export function useLearningFeatures() {
  return hasLearningFeatures(useContext(ProgramContext)?.program ?? null);
}

export function useProgram() {
  const ctx = useContext(ProgramContext);
  if (!ctx) {
    throw new Error("useProgram must be used within ProgramProvider");
  }
  return ctx;
}
