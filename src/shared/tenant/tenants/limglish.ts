// PATH: src/shared/tenant/tenants/limglish.ts
// 테넌트 3: limglish
import type { TenantDef } from "./types";

export const LIMGLISH_PUBLIC_SITE = {
  domain: "limglish.kr",
  origin: "https://limglish.kr",
  name: "임근혁 영어연구소",
  title: "임근혁 영어연구소 | 단대부고·언남고 영어 내신",
  description: "림글리쉬 임근혁 선생님의 단대부고·언남고 영어 시험 분석, 서술형 영작과 내신 교재, 수강 상담 및 수강생·학부모 로그인.",
};

export const limglish: TenantDef = {
  id: 3,
  code: "limglish",
  name: "limglish",
  hostnames: ["limglish.kr", "www.limglish.kr"],
  loginPath: "/login/limglish",
  branding: {
    loginTitle: "임근혁 영어",
    loginSubtitle: "limglish.kr",
    logoUrl: "/tenants/limglish/logo.png",
    logoDarkUrl: "/tenants/limglish/logo-dark.png",
    windowTitle: "임근혁 영어",
    faviconUrl: "/tenants/limglish/favicon.png",
    headerLogoUrl: "/tenants/limglish/icon.png",
    headerLogoDarkUrl: "/tenants/limglish/icon-dark.png",
    ogDescription: "임근혁 영어(limglish) – 영어 전문 학습 플랫폼",
    ogImageUrl: "/tenants/limglish/og-image.png",
  },
  dedicatedLoginPage: true,
  hasCustomLogo: true,
};
