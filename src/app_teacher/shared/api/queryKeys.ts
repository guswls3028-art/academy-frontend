// PATH: src/app_teacher/shared/api/queryKeys.ts
import { subscriptionQueryKeys } from "@/shared/api/queryKeys/subscription";
import { accountQueryKeys } from "@/shared/api/queryKeys/account";

export const teacherSharedQueryKeys = {
  tenantInfo: accountQueryKeys.tenantInfo,
  subscription: subscriptionQueryKeys.info,
  billingCards: subscriptionQueryKeys.cards,
};
