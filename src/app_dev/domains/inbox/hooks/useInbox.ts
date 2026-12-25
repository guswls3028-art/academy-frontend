import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { devQueryKeys } from "@dev/shared/queryKeys";
import {
  createInboxReply,
  getInboxItems,
  updateInboxItem,
  type InboxFilters,
  type InboxItem,
  type InboxStatus,
} from "@dev/domains/inbox/api/inbox.api";

export function useInboxItems(filters: InboxFilters) {
  return useQuery({
    queryKey: devQueryKeys.inboxItems(filters),
    queryFn: () => getInboxItems(filters),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useCreateInboxReply() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      postId,
      content,
      idempotencyKey,
    }: {
      postId: number;
      content: string;
      idempotencyKey: string;
    }) => createInboxReply(postId, content, idempotencyKey),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: devQueryKeys.inbox }),
      queryClient.invalidateQueries({ queryKey: devQueryKeys.dashboardSummary }),
    ]),
  });
}

export function useUpdateInboxItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      item,
      status,
      adminMemo,
    }: {
      item: Pick<InboxItem, "source" | "id" | "status" | "admin_memo">;
      status: InboxStatus;
      adminMemo: string;
    }) => updateInboxItem(item, { status, admin_memo: adminMemo }),
    onError: async (error) => {
      if ((error as { response?: { status?: number } }).response?.status === 409) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: devQueryKeys.inbox }),
          queryClient.invalidateQueries({ queryKey: devQueryKeys.dashboardSummary }),
        ]);
      }
    },
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: devQueryKeys.inbox }),
      queryClient.invalidateQueries({ queryKey: devQueryKeys.dashboardSummary }),
    ]),
  });
}
