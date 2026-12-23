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

export function useOperationalNotificationCounts() {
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
    refetchInterval: 30 * 1000,
    refetchOnWindowFocus: query =>
      query.state.dataUpdatedAt && academyDate(query.state.dataUpdatedAt) !== academyDate() ? "always" : false,
  });

  const counts: OperationalNotificationCounts = q.data?.counts ?? createEmptyOperationalNotificationCounts();
  const failures: OperationalNotificationSource[] = q.data?.failures ?? [];
  const items: OperationalNotificationItem[] = buildOperationalNotificationItems(counts);

  return {
    counts,
    items,
    failures,
    isLoading: q.isLoading,
    isError: q.isError,
    isFetching: q.isFetching,
    dataUpdatedAt: q.dataUpdatedAt,
    refetch: q.refetch,
  };
}
