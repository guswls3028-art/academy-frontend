import type { Program } from "@/shared/program";
import { currentApiTenantCode } from "./index";
import { isJeongseongwon } from "./jeongseongwon";

/** Feature availability only. Neither tenant presentation nor user permissions come from this flag. */
export function hasLearningFeatures(program: Program | null) {
  if (!program?.is_active || !program.tenantCode) return false;
  // Preserve the original installation during a staggered release or rollback.
  if (program.learning_features_enabled === undefined) return isJeongseongwon(program);
  return program.learning_features_enabled === true && currentApiTenantCode() === program.tenantCode;
}
