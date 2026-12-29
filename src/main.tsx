// PATH: src/main.tsx
// App Entry Point — Sentry 초기화 + 앱 마운트

import { isReportPhotoPage } from "@/features/reportPhoto/link";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router";
import * as Sentry from "@sentry/react";
import { StyleProvider, legacyLogicalPropertiesTransformer } from "@ant-design/cssinjs";

import AppInner from "@/AppInner";
import QueryProvider from "@/core/providers/QueryProvider";
import { AuthProvider } from "@/auth/context/AuthContext";
import { ProgramProvider } from "@/shared/program";
import { ThemeProvider } from "@/shared/contexts/ThemeContext";
// 테넌트 레지스트리를 엔트리에서 직접 사용 — Vite 메인 번들에 포함 강제
import { TENANTS } from "@/shared/tenant/tenants/index";
import { resolveTenantCodeString } from "@/shared/tenant";
// side-effect guard: Rollup이 tree-shake하지 않도록 런타임 참조
if (!TENANTS.length) throw new Error("Tenant registry empty");
import ErrorBoundary from "@/shared/ui/ErrorBoundary";
import { DevErrorBoundary, DevErrorLogger } from "@/core/DevErrorLogger";
import { hardReloadWithCacheBust, stripHardReloadParam } from "@/shared/utils/hardReload";
import { isChunkLoadError } from "@/shared/utils/chunkLoadError";
import { ConfirmProvider } from "@/shared/ui/confirm/ConfirmProvider";
import { ModalWindowProvider } from "@/shared/ui/modal/ModalWindowContext";
import ModalTaskbar from "@/shared/ui/modal/ModalTaskbar";
import { sanitizeObservabilityPath } from "@/shared/lib/sentryContext";
import { reportClientException, windowErrorName } from "@/shared/lib/userIncidentReporter";
import { bootstrapStudentSupportSession } from "@/shared/auth/supportPreviewSession";

import "./index.css";

(window as Window & { __HPLUS_APP_BOOTSTRAPPED__?: boolean }).__HPLUS_APP_BOOTSTRAPPED__ = true;

if (!isReportPhotoPage) bootstrapStudentSupportSession();
stripHardReloadParam();

/**
 * 신규 배포로 사용자 브라우저 캐시 index.html이 참조하는 구 chunk가 404일 때
 * 자동 1회 reload 하여 새 번들을 받도록. 무한 루프 방지용 sessionStorage 플래그.
 */
function installChunkReloadHandler() {
  const KEY = "__chunk_reload_done__";
  const reloadOnce = () => {
    try {
      if (sessionStorage.getItem(KEY)) return false;
    } catch {
      // sessionStorage may be unavailable; reload still resolves stale chunks.
    }
    const started = hardReloadWithCacheBust({ key: "chunk_reload_ts", cooldownMs: 10_000 });
    if (started) {
      try {
        sessionStorage.setItem(KEY, "1");
        setTimeout(() => sessionStorage.removeItem(KEY), 10_000);
      } catch {
        /* ignore */
      }
    }
    return started;
  };
  window.addEventListener("vite:preloadError", (e) => {
    if (reloadOnce()) e.preventDefault();
  });
  window.addEventListener("error", (e) => {
    const msg = String((e as ErrorEvent).message || "");
    if (isChunkLoadError((e as ErrorEvent).error || { message: msg })) {
      reloadOnce();
      return;
    }
    reportClientException(windowErrorName(e));
  });
  window.addEventListener("unhandledrejection", (e) => {
    const msg = String((e as PromiseRejectionEvent).reason?.message || "");
    if (isChunkLoadError((e as PromiseRejectionEvent).reason || { message: msg })) {
      reloadOnce();
      return;
    }
    reportClientException((e as PromiseRejectionEvent).reason?.name || "UnhandledRejection");
  });
}
if (!isReportPhotoPage) installChunkReloadHandler();

// ── Sentry 초기화 (production only) ──
const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (!isReportPhotoPage && sentryDsn && import.meta.env.PROD) {
  Sentry.init({
    dsn: sentryDsn,
    environment: import.meta.env.MODE || "production",
    release: `academy-frontend@${import.meta.env.VITE_GIT_SHA || "unknown"}`,
    integrations: [
      // Session Replay — 에러 발생 시 세션 녹화 자동 캡처
      Sentry.replayIntegration({
        // 학생·학부모 이름과 학습 데이터까지 포함되므로 화면 전체를 비식별화한다.
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
    // 성능 모니터링 — 10% 샘플링 (비용 절감)
    tracesSampleRate: 0.1,
    // Session Replay 샘플링: 일반 세션 0%, 에러 세션 100%
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,
    // 에러 필터: 네트워크 에러, 확장 프로그램 에러 제외
    beforeSend(event) {
      const msg = event.exception?.values?.[0]?.value || "";
      // 브라우저 확장 프로그램 에러 무시
      if (msg.includes("chrome-extension://") || msg.includes("moz-extension://")) return null;
      // ResizeObserver 루프 에러 무시 (무해)
      if (msg.includes("ResizeObserver loop")) return null;
      if (event.request?.url) {
        event.request.url = sanitizeObservabilityPath(event.request.url);
      }
      event.breadcrumbs = event.breadcrumbs?.map((breadcrumb) => {
        if (!breadcrumb.data) return breadcrumb;
        const data = { ...breadcrumb.data };
        for (const key of ["url", "from", "to"]) {
          if (typeof data[key] === "string") data[key] = sanitizeObservabilityPath(data[key]);
        }
        return { ...breadcrumb, data };
      });
      return event;
    },
    // 사용자 컨텍스트: tenant code 추가
    initialScope: {
      tags: { tenant: resolveTenantCodeString() },
    },
  });
}

// A recipient may already have a different account open in this browser.
// Never mount the login, session renewal, analytics or role providers here.
const ReportPhotoPage = React.lazy(() => import("@/features/reportPhoto/ReportPhotoPage"));
const RoutedAppContent = isReportPhotoPage ? (
  <React.Suspense fallback={<p role="status">성적표 제출 화면을 여는 중…</p>}>
    <ReportPhotoPage />
  </React.Suspense>
) : (
  <ThemeProvider>
    <BrowserRouter>
      <QueryProvider>
        <ProgramProvider>
          <AuthProvider>
            <ModalWindowProvider>
              <ConfirmProvider>
                <AppInner />
              </ConfirmProvider>
              <ModalTaskbar />
            </ModalWindowProvider>
          </AuthProvider>
        </ProgramProvider>
      </QueryProvider>
    </BrowserRouter>
  </ThemeProvider>
);

// Ant Design injects its styles at runtime, outside the legacy CSS build pass.
const AppContent = import.meta.env.LEGACY ? (
  <StyleProvider hashPriority="high" transformers={[legacyLogicalPropertiesTransformer]}>
    {RoutedAppContent}
  </StyleProvider>
) : RoutedAppContent;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {import.meta.env.DEV ? (
        <DevErrorBoundary>
          <DevErrorLogger>{AppContent}</DevErrorLogger>
        </DevErrorBoundary>
      ) : AppContent}
    </ErrorBoundary>
  </React.StrictMode>
);
