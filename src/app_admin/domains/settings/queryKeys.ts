// PATH: src/app_admin/domains/settings/queryKeys.ts

import { legalQueryKeys } from "@/shared/api/queryKeys/legal";

export const adminSettingsQueryKeys = {
  studentHome: (tenantCode: string, userId: number) => ["settings", "student-home", tenantCode, userId] as const,
  billingCards: ["billing-cards"] as const,
  bankTransfer: ["billing-bank-transfer"] as const,
  subscriptionInfo: ["subscription-info"] as const,
  legalConfig: legalQueryKeys.config,
};
