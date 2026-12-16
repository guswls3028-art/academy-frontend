/**
 * useWorkspacePwa — 공통 업무 앱 Service Worker 등록과 iOS 설치 메타데이터
 *
 * - 기존 service worker 범위는 /workspace/mobile로 유지
 * - 새 SW 발견 시 자동 업데이트 (skipWaiting이 SW에서 처리)
 * - PC·모바일 공통 업무와 기존 간편 업무에 같은 아이콘과 이름 적용
 */
import { useEffect } from "react";
import {
  getTenantPwaBrand,
  resolveTenantPwaBrand,
} from "@/shared/pwa/tenantPwaMeta";
import { WORKSPACE_PATHS } from "@/core/router/workspaceRoutes";

const DEFAULT_TEACHER_APP_TITLE = "학원플러스 모바일 업무";
const DEFAULT_TEACHER_APP_ICON = "/teacher-icons/icon-192.svg";
const TEACHER_THEME_COLOR = "#3b82f6";
const DATA_TEACHER = "data-teacher";
const DATA_TEACHER_CREATED = "data-teacher-created";
const DATA_PREVIOUS_HREF = "data-teacher-previous-href";
const DATA_PREVIOUS_CONTENT = "data-teacher-previous-content";

type TeacherInstallMeta = {
  title: string;
  iconHref: string;
};

export function useWorkspacePwa() {
  useEffect(() => {
    const installMeta = getTeacherInstallMeta();

    // theme-color 메타 태그 주입
    injectThemeColor();

    // apple-mobile-web-app 메타 태그 주입 (iOS PWA 지원)
    injectAppleMeta(installMeta);
    let active = true;
    void resolveTenantPwaBrand().then((brand) => {
      if (!active) return;
      injectAppleMeta({
        title: `${brand.title} 모바일 업무`,
        iconHref: brand.iconHref,
      });
    });

    // Keep the scoped registration for existing teacher push subscriptions.
    void registerMobileWorker();

    return () => {
      active = false;
      removeThemeColor();
      removeAppleMeta();
    };
  }, []);
}

function getTeacherInstallMeta(): TeacherInstallMeta {
  const tenant = getTenantPwaBrand();

  return {
    title: `${tenant.title} 모바일 업무`,
    iconHref: tenant.iconHref,
  };
}

function injectThemeColor() {
  upsertManagedMeta("theme-color", TEACHER_THEME_COLOR);
}

function removeThemeColor() {
  restoreManagedMeta("theme-color");
}

function removeAppleMeta() {
  restoreManagedMeta("apple-mobile-web-app-capable");
  restoreManagedMeta("apple-mobile-web-app-status-bar-style");
  restoreManagedMeta("apple-mobile-web-app-title");
  restoreManagedLink('link[rel="apple-touch-icon"][data-teacher]');
}

function injectAppleMeta(installMeta: TeacherInstallMeta) {
  // apple-mobile-web-app-capable
  upsertManagedMeta("apple-mobile-web-app-capable", "yes");
  // apple-mobile-web-app-status-bar-style
  upsertManagedMeta("apple-mobile-web-app-status-bar-style", "default");
  // apple-mobile-web-app-title
  upsertManagedMeta(
    "apple-mobile-web-app-title",
    installMeta.title || DEFAULT_TEACHER_APP_TITLE
  );
  // apple-touch-icon
  upsertManagedLink("apple-touch-icon", installMeta.iconHref || DEFAULT_TEACHER_APP_ICON);
}

function upsertManagedMeta(name: string, content: string) {
  let meta = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = name;
    meta.setAttribute(DATA_TEACHER_CREATED, "true");
    document.head.appendChild(meta);
  } else if (!meta.hasAttribute(DATA_PREVIOUS_CONTENT)) {
    meta.setAttribute(DATA_PREVIOUS_CONTENT, meta.getAttribute("content") || "");
  }

  meta.content = content;
  meta.setAttribute(DATA_TEACHER, "true");
}

function restoreManagedMeta(name: string) {
  const meta = document.querySelector(`meta[name="${name}"][data-teacher]`) as HTMLMetaElement | null;
  if (!meta) return;
  if (meta.getAttribute(DATA_TEACHER_CREATED) === "true") {
    meta.remove();
    return;
  }

  const previousContent = meta.getAttribute(DATA_PREVIOUS_CONTENT);
  if (previousContent != null) {
    meta.content = previousContent;
  }
  meta.removeAttribute(DATA_TEACHER);
  meta.removeAttribute(DATA_TEACHER_CREATED);
  meta.removeAttribute(DATA_PREVIOUS_CONTENT);
}

function upsertManagedLink(rel: string, href: string) {
  let link = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    link.setAttribute(DATA_TEACHER_CREATED, "true");
    document.head.appendChild(link);
  } else if (!link.hasAttribute(DATA_PREVIOUS_HREF)) {
    link.setAttribute(DATA_PREVIOUS_HREF, link.getAttribute("href") || "");
  }

  link.href = href;
  link.setAttribute(DATA_TEACHER, "true");
}

function restoreManagedLink(selector: string) {
  const link = document.querySelector(selector) as HTMLLinkElement | null;
  if (!link) return;
  if (link.getAttribute(DATA_TEACHER_CREATED) === "true") {
    link.remove();
    return;
  }

  const previousHref = link.getAttribute(DATA_PREVIOUS_HREF);
  if (previousHref != null) {
    if (previousHref) link.setAttribute("href", previousHref);
    else link.removeAttribute("href");
  }
  link.removeAttribute(DATA_TEACHER);
  link.removeAttribute(DATA_TEACHER_CREATED);
  link.removeAttribute(DATA_PREVIOUS_HREF);
}

async function registerMobileWorker() {
  try {
    const serviceWorker = navigator.serviceWorker;
    if (!serviceWorker?.register) return;
    await serviceWorker.register("/teacher-sw.js", {
      scope: WORKSPACE_PATHS.mobile,
      updateViaCache: "none",
    });
  } catch {
    // A blocked worker must not suppress role branding or browser installation.
  }
}
