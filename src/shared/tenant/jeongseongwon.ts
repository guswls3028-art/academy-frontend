import type { Program } from "@/shared/program";
import { jeongseongwonLab } from "./tenants/jeongseongwon-lab";

export function isJeongseongwon(program: Program | null) {
  if (!program?.is_active) return false;
  return program.tenantCode === jeongseongwonLab.code &&
    jeongseongwonLab.hostnames.includes(window.location.hostname);
}
