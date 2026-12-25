import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  buildOperationalNotificationItems,
  createEmptyOperationalNotificationCounts,
  fetchOperationalNotificationCounts,
  type OperationalNotificationCounts,
  type OperationalNotificationCountsResult,
  type OperationalNotificationItem,
  type OperationalNotificationSource,
} from "@/shared/api/contracts/notifications";
import { notificationQueryKeys } from "@/shared/api/queryKeys/notifications";
import {
  arrivalOverviewForDay,
  fetchArrivalOverview,
} from "@/shared/api/contracts/arrivalOverview";
import useAuth from "@/auth/hooks/useAuth";
import { academyDate } from "@/shared/utils/localDate";

// The persistent workspace header owns the timer. Menus and pages observe the same
// role-scoped result without starting another request when they open between ticks.
export function useOperationalNotificationCounts({ poll = false } = {}) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const includeConsult = user?.tenantRole === "owner" || user?.tenantRole === "admin";
  const queryKey = notificationQueryKeys.operationalCountsForRole(includeConsult);
  const q = useQuery({
    queryKey,
    queryFn: async () => {
      return fetchOperationalNotificationCounts(
        () => queryClient.fetchQuery({
          queryKey: arrivalOverviewForDay(academyDate()),
          queryFn: fetchArrivalOverview,
          staleTime: 20 * 1000,
        }),
        {
          includeConsult,
          includeRegistrationRequests:
            queryClient.getQueryData<OperationalNotificationCountsResult>(queryKey)
              ?.selfRegistrationDisabled !== true,
        },
      );
    },
    staleTime: 20 * 1000,
    refetchInterval: poll ? 30_000 : false,
    refetchOnMount: query => poll || Boolean(query.state.data?.failures.length),
    refetchOnWindowFocus: query => poll &&
      query.state.dataUpdatedAt && academyDate(query.state.dataUpdatedAt) !== academyDate() ? "always" : false,
  });

  const counts: OperationalNotificationCounts = useMemo(
    () => q.data?.counts ?? createEmptyOperationalNotificationCounts(), [q.data?.counts],
  );
  const failures: OperationalNotificationSource[] = q.data?.failures ?? [];
  const items: OperationalNotificationItem[] = useMemo(() => buildOperationalNotificationItems(counts), [counts]);

  return {
    counts,
    items,
    failures,
    isLoading: q.isLoading,
    isError: q.isError,
    // Badge-only consumers need not render when an unchanged refresh starts or finishes.
    get isFetching() { return q.isFetching; },
    get dataUpdatedAt() { return q.dataUpdatedAt; },
    refetch: q.refetch,
  };
}
