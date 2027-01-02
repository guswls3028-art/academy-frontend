// PATH: src/app_admin/domains/settings/queryKeys.ts

import { subscriptionQueryKeys } from "@/shared/api/queryKeys/subscription";
import { legalQueryKeys } from "@/shared/api/queryKeys/legal";

export const adminSettingsQueryKeys = {
  studentHome: (tenantCode: string, userId: number) => ["settings", "student-home", tenantCode, userId] as const,
  billingCards: subscriptionQueryKeys.cards,
  bankTransfer: subscriptionQueryKeys.bankTransfer,
  subscriptionInfo: subscriptionQueryKeys.info,
  legalConfig: legalQueryKeys.config,
};
