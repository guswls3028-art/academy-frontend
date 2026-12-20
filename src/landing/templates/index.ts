// PATH: src/app_admin/domains/landing/templates/index.ts

import type { ComponentType } from "react";
import type { TemplateProps } from "./shared";
import { resolveTenantCode } from "@/shared/tenant";
import { isStudio } from "./studio";
import type { LandingConfig, TemplateKey } from "../types";

import MinimalTutor from "./MinimalTutor";
import PremiumDark from "./PremiumDark";
import AcademicTrust from "./AcademicTrust";
import ProgramPromo from "./ProgramPromo";

export const TEMPLATE_MAP: Record<TemplateKey, ComponentType<TemplateProps>> = {
  minimal_tutor: MinimalTutor,
  premium_dark: PremiumDark,
  academic_trust: AcademicTrust,
  program_promo: ProgramPromo,
};

export function getTemplateComponent(key: TemplateKey, config?: LandingConfig): ComponentType<TemplateProps> {
  if (isStudio(config?.studio)) return MinimalTutor;
  // The original dark home contains a specific instructor's photos and business details.
  if (key === "premium_dark") {
    const tenant = resolveTenantCode();
    if (!tenant.ok || tenant.code !== "tchul") return MinimalTutor;
  }
  return TEMPLATE_MAP[key] || MinimalTutor;
}

export type { TemplateProps } from "./shared";
