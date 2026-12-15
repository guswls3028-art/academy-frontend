import { useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchOMREssayScoreMarks, updateOMREssayScoreMarks, type OMREssayScoreMarksState, type OMRParams } from "@admin/domains/exams/api/omr.api";
import { adminExamsQueryKeys } from "@admin/domains/exams/queryKeys";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";

export function useOmrEssayScoreMarks(
  examId: number | undefined,
  hasEssays: boolean,
  notices: Pick<typeof feedback, "success" | "error"> = feedback,
) {
  const target = examId ?? "tool";
  const [paperChoice, setPaperChoice] = useState<{ target: typeof target; enabled: boolean } | null>(null);
  const queryClient = useQueryClient();
  const queryKey = adminExamsQueryKeys.omrEssayScoreMarks(examId ?? 0);
  const settings = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: examId !== undefined && hasEssays ? () => fetchOMREssayScoreMarks(examId) : skipToken,
  });
  const save = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => updateOMREssayScoreMarks(id, enabled),
    onSuccess: async (state, { id }) => {
      const key = adminExamsQueryKeys.omrEssayScoreMarks(id);
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData(key, state);
      setPaperChoice(current => current?.target === id ? null : current);
      notices.success(state.enabled
        ? "서술형 교사 채점란을 켰습니다. 새로 인쇄한 답안지부터 적용됩니다."
        : "새로 인쇄하는 답안지에서 교사 채점란을 뺐습니다.");
    },
    onError: async (error, { id, enabled }) => {
      // 응답이 끊겨도 저장됐을 수 있다. 재시도나 임시 인쇄 전에 같은 시험을 다시 읽는다.
      const key = adminExamsQueryKeys.omrEssayScoreMarks(id);
      await queryClient.invalidateQueries({ queryKey: key, exact: true });
      const current = queryClient.getQueryState<OMREssayScoreMarksState>(key);
      if (current?.status === "success" && !current.isInvalidated && current.data?.enabled === enabled) {
        notices.success("시험에 저장된 교사 채점란 설정을 다시 확인했습니다.");
      } else {
        notices.error(extractApiError(error, "채점란 설정을 확인하지 못했습니다. 다시 시도해 주세요."));
      }
    },
  });
  const state = settings.data;
  const linked = examId !== undefined && hasEssays;
  const readError = linked && settings.isError;
  const paperOverride = paperChoice?.target === target ? paperChoice.enabled : undefined;
  const paper = paperOverride ?? (examId === undefined || Boolean(state?.enabled));
  const grid: OMRParams["essay_score_grid"] = !hasEssays || readError ? undefined
    : state?.printed ? "exam" : paper ? "paper" : undefined;
  const busy = save.isPending || (linked && settings.isFetching);
  const failedSave = save.isError && save.variables.id === examId;
  let help = "서술형 문항 옆에 선생님이 칠할 0~8 배점 버블을 인쇄합니다.";
  if (busy) {
    help = save.isPending ? "채점란 설정을 저장하는 중입니다." : "채점란 설정을 불러오는 중입니다.";
  } else if (readError) {
    help = failedSave
      ? "저장 결과를 확인하지 못했습니다. 인쇄 전에 설정을 다시 불러오세요."
      : "채점란 설정을 불러오지 못했습니다. PDF에는 시험에 저장된 설정이 적용됩니다.";
  } else if (grid === "exam") {
    help = state?.auto_apply_supported
      ? "선생님이 모든 문항의 점수를 칠하면 스캔 후 자동으로 합산·확정합니다. 읽지 못한 점수는 채점 결과에서 입력하세요."
      : "PDF에 0~8점 칸이 들어갑니다. 칠한 점수는 스캔 후 채점표에서 확인하세요.";
  } else if (grid === "paper") {
    help = [state?.reason, "수기용 0~8점 칸을 인쇄합니다. 시험과 배치가 맞으면 스캔 후 자동 확정될 수 있으니 업로드 전에 점수란을 확인하세요."].filter(Boolean).join(" ");
  } else if (linked) {
    help = "교사 채점란 없이 인쇄합니다. 스캔 후 채점 결과에서 서술형 점수를 입력하세요.";
  }
  return {
    grid, busy, help, maxScore: state?.max_score,
    requestGrid: linked && (!state || readError) ? "auto" as const : grid,
    printBlocked: busy || (failedSave && readError),
    readError,
    canPrintOnce: failedSave && save.variables.enabled && !busy && !readError && !state?.enabled && !paper,
    retry: () => { void settings.refetch(); },
    printOnce: () => setPaperChoice({ target, enabled: true }),
    select: (enabled: boolean) => {
      if (examId !== undefined && state && !enabled && !state.enabled) {
        // 임시 인쇄를 해제하면 다음 '사용'은 다시 시험 설정으로 저장한다.
        setPaperChoice(null);
      } else if (examId !== undefined && state && (state.available || !enabled)) {
        save.mutate({ id: examId, enabled });
      } else {
        setPaperChoice({ target, enabled });
      }
    },
  };
}
