import { JEONGSEONGWON_PREVIEW_HOST, jeongseongwonLab } from "./tenants/jeongseongwon-lab";

export function isJeongseongwonLayoutPreview(hostname: string, tenantCode: string | undefined | null): boolean {
  return hostname === JEONGSEONGWON_PREVIEW_HOST && tenantCode === jeongseongwonLab.code;
}
