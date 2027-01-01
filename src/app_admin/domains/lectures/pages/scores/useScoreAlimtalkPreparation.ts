import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSendMessageModal } from "@admin/domains/messages/context/SendMessageModalContext";
import { fetchSessionScores, type SessionScoresResponse } from "@/shared/api/contracts/sessionScores";
import { collectHighestScores } from "@/shared/scoring/scoreReport";
import { feedback } from "@/shared/ui/feedback/feedback";
import { adminLectureQueryKeys } from "../../queryKeys";
import { scoreRecipients, useScoreSelection } from "./useScoreSelection";

type PrepareOptions = {
  scoreAlimtalkDisabled: boolean;
  saveScoresNow: () => Promise<boolean>;
  refetch: () => Promise<{ isError: boolean; data?: SessionScoresResponse }>;
};

/** Prepare a preview only. The existing modal owns confirmation and delivery. */
export function useScoreAlimtalkPreparation(
  numericSessionId: number, numericLectureId: number, schedule: string | undefined, includeVideoInScoreAlimtalk: boolean,
) {
  const qc = useQueryClient();
  const { openSendMessageModal } = useSendMessageModal();
  const [isPreparingScoreAlimtalk, setIsPreparingScoreAlimtalk] = useState(false);
  const [scoreAlimtalkError, setScoreAlimtalkError] = useState<string | null>(null);
  const scoreAlimtalkRequestRef = useRef<symbol | null>(null);
  useEffect(() => () => { scoreAlimtalkRequestRef.current = null; }, [numericSessionId, schedule]);
  const cancel = useCallback(() => {
    scoreAlimtalkRequestRef.current = null;
    setIsPreparingScoreAlimtalk(false);
    setScoreAlimtalkError(null);
  }, []);
  const selection = useScoreSelection(numericSessionId, schedule, cancel);

  async function prepareScoreAlimtalk({ scoreAlimtalkDisabled, saveScoresNow, refetch }: PrepareOptions) {
    if (scoreAlimtalkDisabled || scoreAlimtalkRequestRef.current !== null) return;
    const request = Symbol();
    scoreAlimtalkRequestRef.current = request;
    setIsPreparingScoreAlimtalk(true);
    setScoreAlimtalkError(null);
    const isCurrentRequest = () => scoreAlimtalkRequestRef.current === request;
    const selectedIds = selection.selectedIdSet;
    const { selectAttendees, selectVideoStudents } = scoreRecipients(selectedIds, includeVideoInScoreAlimtalk);
    const refreshError = "최신 출결과 성적을 확인하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.";

    try {
      const [preparation, initial] = await Promise.all([
        import("./sessionScoreAlimtalk").catch(() => null),
        refetch(),
      ]);
      if (!isCurrentRequest()) return;
      if (preparation == null) {
        setScoreAlimtalkError("수업결과 알림톡 화면을 불러오지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.");
        return;
      }
      if (initial.isError || !initial.data) {
        setScoreAlimtalkError(refreshError);
        return;
      }
      const initialIssue = preparation.getScoreAlimtalkIssue(selectAttendees(initial.data), false, includeVideoInScoreAlimtalk);
      if (initialIssue && selectVideoStudents(initial.data).length === 0) {
        setScoreAlimtalkError(initialIssue.message);
        return;
      }
      if (!await saveScoresNow() || !isCurrentRequest()) return;

      const latest = await refetch();
      if (!isCurrentRequest()) return;
      if (latest.isError || !latest.data) {
        setScoreAlimtalkError(refreshError);
        return;
      }
      const selectedRows = selectAttendees(latest.data);
      const videoRows = selectVideoStudents(latest.data);
      const issue = preparation.getScoreAlimtalkIssue(selectedRows, true, includeVideoInScoreAlimtalk);
      if (issue && videoRows.length === 0) {
        setScoreAlimtalkError(issue.message);
        return;
      }
      const ids = selectedRows.map((row) => row.student_id);
      const activeStudentIds = [...new Set(ids.filter((id): id is number => id != null && Number.isFinite(id)))];
      const videoIds = videoRows.map((row) => row.student_id);
      const videoHomeworkStudentIds = [...new Set(videoIds.filter((id): id is number => id != null && Number.isFinite(id)))];
      if ([...ids, ...videoIds].some((id) => id == null || !Number.isFinite(id))) {
        setScoreAlimtalkError("발송 대상 학생 정보를 확인하지 못했습니다. 성적표를 다시 불러와 주세요.");
        return;
      }
      const excludedCount = selectedIds.size - selectedRows.length - videoRows.length;
      if (issue) {
        const unenteredIds = new Set(issue.unenteredEnrollmentIds);
        const canExcludeUnentered = unenteredIds.size > 0 && selectedRows.some((row) => !unenteredIds.has(row.enrollment_id));
        openSendMessageModal({
          sessionId: numericSessionId,
          recipientLabel: `과제 안내 — 영상 ${videoHomeworkStudentIds.length}명${excludedCount ? ` · ${excludedCount}명 제외` : ""}`,
          blockCategory: "assignment",
          videoHomeworkStudentIds,
          scoreUnavailableReason: selectedRows.length > 0 ? {
            message: issue.message,
            onExcludeUnentered: canExcludeUnentered
              ? () => selection.changeScoreSelection((ids) => ids.filter((id) => !unenteredIds.has(id)))
              : undefined,
          } : undefined,
        });
        return;
      }
      const meta = latest.data.meta ?? null;
      // SSOT (2026-05-13): backend 응답 meta가 진짜 진리. 캐시 fallback은 호환.
      const lecture = qc.getQueryData<{ title?: string; name?: string }>(
        adminLectureQueryKeys.lecture(numericLectureId),
      );
      const session = qc.getQueryData<{ title?: string }>(
        adminLectureQueryKeys.sessionDetail(numericSessionId),
      );
      const lectureName = meta?.lecture_title ?? lecture?.title ?? lecture?.name ?? "";
      const sessionTitle = meta?.session_title ?? session?.title ?? "";
      const cohortData = schedule == null ? latest.data : await fetchSessionScores(numericSessionId).catch(() => {
        if (isCurrentRequest()) feedback.warning("차시 전체 최고점을 불러오지 못했습니다. 다시 열어 확인해 주세요.");
        return null;
      });
      if (!isCurrentRequest()) return;
      const { firstScoreVars, recomputePerStudentVars } = preparation.prepareScoreAlimtalkVariables(selectedRows, meta, {
        lectureName,
        sessionTitle,
        highestScores: collectHighestScores(cohortData),
        showVideoHomeworkLabel: includeVideoInScoreAlimtalk,
      });

      openSendMessageModal({
        sessionId: numericSessionId,
        studentIds: activeStudentIds,
        videoHomeworkStudentIds,
        recipientLabel: `수업결과 발송 — ${includeVideoInScoreAlimtalk ? "출석·지각·영상" : "출석·지각"} ${activeStudentIds.length}명${excludedCount ? ` · ${excludedCount}명 제외` : ""}`,
        blockCategory: "grades",
        alimtalkExtraVars: { 강의명: lectureName, 차시명: sessionTitle, ...firstScoreVars },
        recomputePerStudentVars,
      });
    } finally {
      if (isCurrentRequest()) {
        scoreAlimtalkRequestRef.current = null;
        setIsPreparingScoreAlimtalk(false);
      }
    }
  }

  return { ...selection, isPreparingScoreAlimtalk, scoreAlimtalkError, prepareScoreAlimtalk };
}
