import type { TenantDef } from "./types";

export const JEONGSEONGWON_LAB_DOMAIN = "xn--oj4bo6fugp3an0c.com";
export const JEONGSEONGWON_PREVIEW_HOST = `dev.${JEONGSEONGWON_LAB_DOMAIN}`;
export const JEONGSEONGWON_LAB_ASSETS = "/tenants/jeongseongwon-lab";
export const JEONGSEONGWON_LAB_NAME = "정성원영어";
export const JEONGSEONGWON_LAB_DESCRIPTION = "정성원영어의 수업 일정, 과제와 성적을 확인하는 학습 공간입니다.";

export const jeongseongwonLab: TenantDef = {
  id: 12,
  code: "jeongseongwon-lab",
  name: JEONGSEONGWON_LAB_NAME,
  hostnames: [JEONGSEONGWON_LAB_DOMAIN, `www.${JEONGSEONGWON_LAB_DOMAIN}`, JEONGSEONGWON_PREVIEW_HOST],
  loginPath: "/login/jeongseongwon-lab",
  branding: {
    loginTitle: JEONGSEONGWON_LAB_NAME,
    loginSubtitle: "정성원영어.com",
    logoUrl: `${JEONGSEONGWON_LAB_ASSETS}/logo.png`,
    windowTitle: JEONGSEONGWON_LAB_NAME,
    faviconUrl: `${JEONGSEONGWON_LAB_ASSETS}/favicon.png`,
    headerLogoUrl: `${JEONGSEONGWON_LAB_ASSETS}/icon.png`,
    workspaceAccent: "#1a2f4e",
    headerPalette: {
      surface: "#1a2f4e",
      surfaceSoft: "#273c5b",
      solidEdge: true,
      foreground: "#ffffff",
      accent: "#d0def0",
    },
    ogDescription: JEONGSEONGWON_LAB_DESCRIPTION,
    ogImageUrl: `${JEONGSEONGWON_LAB_ASSETS}/og-image.png`,
  },
  dedicatedLoginPage: false,
  hasCustomLogo: true,
};
