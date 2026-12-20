import type { TenantDef } from "./types";

export const PARKHONG_DOMAIN = "parkhong.hakwonplus.com";
export const PARKHONG_ASSETS = "/tenants/parkhong";
export const PARKHONG_NAME = "박홍단과학원";
export const PARKHONG_DESCRIPTION = "박홍단과학원의 수업 일정과 과제, 성적을 확인하세요.";

export const parkhong: TenantDef = {
  id: 13,
  code: "parkhong",
  name: PARKHONG_NAME,
  hostnames: [PARKHONG_DOMAIN, `www.${PARKHONG_DOMAIN}`],
  loginPath: "/login/parkhong",
  branding: {
    loginTitle: PARKHONG_NAME,
    loginSubtitle: "PARKHONG ACADEMY",
    windowTitle: PARKHONG_NAME,
    logoUrl: `${PARKHONG_ASSETS}/logo.png`,
    headerLogoUrl: `${PARKHONG_ASSETS}/icon.png`,
    faviconUrl: `${PARKHONG_ASSETS}/favicon.png`,
    workspaceAccent: "#385039",
    headerPalette: {
      surface: "#f6efdf",
      surfaceSoft: "#fffaf0",
      solidEdge: true,
      foreground: "#243828",
      accent: "#385039",
    },
    ogDescription: PARKHONG_DESCRIPTION,
    ogImageUrl: `${PARKHONG_ASSETS}/og-image.png`,
  },
  dedicatedLoginPage: false,
  hasCustomLogo: true,
};
