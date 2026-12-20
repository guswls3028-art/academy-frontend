import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useQuery } from "@tanstack/react-query";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import type { MyWeeklyOmrDay } from "@/shared/api/contracts/weeklyOmr";
import studentApi from "@student/shared/api/student.api";

export function useMyWeeklyOmrDays(userId: number | undefined, enabled: boolean, parent: boolean) {
  return useQuery({
    queryKey: assessmentKeys.mine(userId, parent ? getParentStudentId() : null),
    queryFn: async () => (await studentApi.get<MyWeeklyOmrDay[]>("/homeworks/weekly-omr/mine/")).data,
    enabled: enabled && userId != null,
    refetchOnMount: "always",
  });
}
