import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVisibleNow } from "@/shared/hooks/useVisibleNow";
import useAuth from "@/auth/hooks/useAuth";
import { feedback } from "@/shared/ui/feedback/feedback";
import { invalidatePayrollOverview } from "@/shared/staff/invalidatePayrollOverview";
import { extractApiError } from "@/shared/utils/extractApiError";
import {
  endBreak,
  endWork,
  fetchCurrentlyWorkingStaff,
  fetchStaffMe,
  fetchWorkCurrent,
  startBreak,
  startWork,
  type AssignedWorkType,
  type WorkCurrentStatus,
} from "./api";
import { staffClockQueryKeys } from "./queryKeys";
import { workElapsedLabel, workElapsedSeconds, type WorkTimeline } from "./time";

export function useWorkElapsedLabel(timeline?: WorkTimeline) {
  const now = useVisibleNow(Boolean(timeline?.date && timeline.started_at && !timeline.break_started_at));
  return timeline ? workElapsedLabel(workElapsedSeconds(timeline, now)) : "0:00";
}

export function useCurrentlyWorkingStaff() {
  return useQuery({
    queryKey: staffClockQueryKeys.currentlyWorking,
    queryFn: fetchCurrentlyWorkingStaff,
    refetchInterval: 30_000,
  });
}

export function useStaffClock() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const shouldPromptForClockIn = user?.tenantRole === "staff";
  const canResolveStaffIdentity = user?.tenantRole === "owner"
    || user?.tenantRole === "admin"
    || user?.tenantRole === "teacher"
    || shouldPromptForClockIn;
  const staffMeQ = useQuery({
    queryKey: staffClockQueryKeys.me,
    queryFn: fetchStaffMe,
    enabled: canResolveStaffIdentity,
    staleTime: 30_000,
  });
  const staffId = staffMeQ.data?.staff_id;
  const assignedWorkTypes = staffMeQ.data?.assigned_work_types ?? [];
  const canUseClock = staffId != null && !staffMeQ.data?.is_owner;
  const currentQ = useQuery({
    queryKey: staffClockQueryKeys.current(staffId),
    queryFn: () => fetchWorkCurrent(staffId!),
    enabled: canUseClock,
    refetchInterval: 30_000,
  });
  const publishCurrent = async (next: WorkCurrentStatus) => {
    const queryKey = staffClockQueryKeys.current(staffId);
    // A poll started before the write must not overwrite the acknowledged state.
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<WorkCurrentStatus>(queryKey, next);
  };

  const invalidateTotals = () => {
    queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.records });
    queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.summary });
    queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.personalRecordsRoot });
    queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.personalSummaryRoot });
    queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.currentlyWorking });
    void invalidatePayrollOverview(queryClient);
  };

  const startMutation = useMutation({
    mutationFn: (workType: AssignedWorkType) => startWork(staffId!, workType.id),
    onSuccess: async (record) => {
      const nextCurrent: WorkCurrentStatus = {
        status: "WORKING",
        work_record_id: record.id,
        date: record.date,
        started_at: record.start_time,
        work_type: record.work_type,
        work_type_name: record.work_type_name,
        hourly_wage: record.resolved_hourly_wage,
        break_minutes: 0,
        break_total_seconds: 0,
      };
      await publishCurrent(nextCurrent);
      invalidateTotals();
    },
    onError: (error: unknown) => {
      feedback.error(extractApiError(error, "출근 처리에 실패했습니다."));
    },
  });

  const endMutation = useMutation({
    mutationFn: (recordId: number) => endWork(recordId),
    onSuccess: async () => {
      await publishCurrent({ status: "OFF" });
      invalidateTotals();
    },
    onError: (error: unknown) => {
      feedback.error(extractApiError(error, "퇴근 처리에 실패했습니다."));
    },
  });

  const startBreakMutation = useMutation({
    mutationFn: (recordId: number) => startBreak(recordId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.current(staffId) });
      queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.currentlyWorking });
    },
    onError: (error: unknown) => {
      feedback.error(extractApiError(error, "휴식을 시작하지 못했습니다."));
    },
  });

  const endBreakMutation = useMutation({
    mutationFn: (recordId: number) => endBreak(recordId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.current(staffId) });
      queryClient.invalidateQueries({ queryKey: staffClockQueryKeys.currentlyWorking });
    },
    onError: (error: unknown) => {
      feedback.error(extractApiError(error, "근무를 다시 시작하지 못했습니다."));
    },
  });

  const current = currentQ.data;
  const isWorking = current?.status === "WORKING" || current?.status === "BREAK";
  const isOnBreak = current?.status === "BREAK";
  const recordId = current && current.status !== "OFF" ? current.work_record_id : null;
  const isMutating = startMutation.isPending
    || endMutation.isPending
    || startBreakMutation.isPending
    || endBreakMutation.isPending;

  return {
    invalidateTotals,
    canUseClock,
    staffMeQ,
    currentQ,
    staffId,
    assignedWorkTypes,
    current,
    isWorking,
    isOnBreak,
    recordId,
    startWork: (workType: AssignedWorkType) => startMutation.mutateAsync(workType),
    endWork: () => recordId == null ? Promise.resolve(undefined) : endMutation.mutateAsync(recordId),
    startBreak: () => recordId == null ? Promise.resolve(undefined) : startBreakMutation.mutateAsync(recordId),
    endBreak: () => recordId == null ? Promise.resolve(undefined) : endBreakMutation.mutateAsync(recordId),
    isStarting: startMutation.isPending,
    isEnding: endMutation.isPending,
    isBreakStarting: startBreakMutation.isPending,
    isBreakEnding: endBreakMutation.isPending,
    isMutating,
  };
}
