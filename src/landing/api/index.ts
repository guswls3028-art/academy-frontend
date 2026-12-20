// PATH: src/app_admin/domains/landing/api/index.ts

import api, { type ApiRequestConfig } from "@/shared/api/axios";
import { resolveTenantCode } from "@/shared/tenant";
import type {
  LandingPublicResponse,
  LandingAdminResponse,
  LandingConfig,
  TemplateKey,
  TemplateMeta,
} from "../types";

const publicLandingCache = new Map<string, LandingPublicResponse>();
const publicLandingInflight = new Map<string, Promise<LandingPublicResponse>>();

function currentTenantCacheKey(): string {
  const tenant = resolveTenantCode();
  return tenant.ok ? tenant.code : "unresolved";
}

export function clearLandingPublicCache(): void {
  publicLandingCache.delete(currentTenantCacheKey());
}

/** 공개 랜딩 데이터 조회 (인증 불필요) */
export function fetchLandingPublic({ refresh = false } = {}): Promise<LandingPublicResponse> {
  const key = currentTenantCacheKey();
  const cached = publicLandingCache.get(key);
  if (cached && !refresh) return Promise.resolve(cached);
  const inflight = publicLandingInflight.get(key);
  if (inflight) return inflight;

  const request = api.get("/core/landing/public/", { skipAuth: true } as ApiRequestConfig)
    .then(({ data }) => {
      const normalized = data?.config && data.template_key
        ? {
            ...data,
            config: {
              ...data.config,
              template_key: data.template_key,
            },
          }
        : data;
      publicLandingCache.set(key, normalized);
      return normalized as LandingPublicResponse;
    })
    .finally(() => publicLandingInflight.delete(key));

  publicLandingInflight.set(key, request);
  return request;
}

/** 랜딩 게시 여부만 빠르게 확인 */
export async function fetchLandingHasPublished(): Promise<boolean> {
  const { data } = await api.get("/core/landing/has-published/", { skipAuth: true } as ApiRequestConfig);
  return data.has_published;
}

/** Admin: 전체 랜딩 설정 조회 */
export async function fetchLandingAdmin(): Promise<LandingAdminResponse> {
  const { data } = await api.get("/core/landing/admin/");
  return data;
}

/** Admin: draft 저장 */
export async function updateLandingDraft(params: {
  expected_updated_at?: string | null;
  template_key?: TemplateKey;
  draft_config?: LandingConfig;
}): Promise<LandingAdminResponse> {
  const { data } = await api.put("/core/landing/admin/", params);
  clearLandingPublicCache();
  return data;
}

/** Admin: 게시 */
export async function publishLanding(revision?: string): Promise<{ is_published: boolean; updated_at: string }> {
  const { data } = await api.post("/core/landing/publish/", { expected_updated_at: revision });
  clearLandingPublicCache();
  return data;
}

/** Admin: 게시 중단 */
export async function unpublishLanding(revision?: string): Promise<{ is_published: boolean; updated_at: string }> {
  const { data } = await api.post("/core/landing/unpublish/", { expected_updated_at: revision });
  clearLandingPublicCache();
  return data;
}

/** Admin: 이미지 업로드 (단일 hero / logo) */
export async function uploadLandingImage(
  file: File,
  field: "hero" | "logo" | "asset"
): Promise<{ key: string; url: string; field: string }> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("field", field);
  const { data } = await api.post("/core/landing/upload-image/", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

/** Admin: 히어로 슬라이드 이미지 업로드 (slot 0~5). 자동 슬라이드 캐러셀.
 *  backend가 draft.hero_images[slot]에 R2 key 자동 반영. */
export async function uploadLandingHeroSlot(
  file: File,
  slot: number
): Promise<{ key: string; url: string; field: string }> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("field", "hero_slot");
  formData.append("slot", String(slot));
  const { data } = await api.post("/core/landing/upload-image/", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

/** 템플릿 목록 조회 */
export async function fetchLandingTemplates(): Promise<TemplateMeta[]> {
  const { data } = await api.get("/core/landing/templates/", { skipAuth: true } as ApiRequestConfig);
  return data.templates;
}
