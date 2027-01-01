import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionScoreRow, SessionScoresResponse } from "@/shared/api/contracts/sessionScores";

export function isScoreAlimtalkAttendance(row: SessionScoreRow, includeVideo: boolean): boolean {
  return row.attendance_status === "PRESENT" || row.attendance_status === "LATE"
    || (includeVideo && row.attendance_status === "ONLINE");
}

/** Apply the clicked selection to each fresh snapshot, never a previously rendered row. */
export function scoreRecipients(selectedIds: ReadonlySet<number>, includeVideo: boolean) {
  return {
    selectAttendees: (snapshot: SessionScoresResponse) => snapshot.rows.filter(
      row => selectedIds.has(row.enrollment_id) && isScoreAlimtalkAttendance(row, includeVideo),
    ),
    selectVideoStudents: (snapshot: SessionScoresResponse) => includeVideo
      ? []
      : snapshot.rows.filter(row => selectedIds.has(row.enrollment_id) && row.attendance_status === "ONLINE"),
  };
}

export function useScoreSelection(sessionId: number, schedule: string | undefined, cancel: () => void) {
  const [selectedEnrollmentIds, setSelectedEnrollmentIds] = useState<number[]>([]);
  const selectedIdSet = useMemo(() => new Set(selectedEnrollmentIds), [selectedEnrollmentIds]);
  const changeScoreSelection = useCallback((ids: number[] | ((current: number[]) => number[]), reason?: "roster") => {
    setSelectedEnrollmentIds(ids);
    // Roster pruning must not cancel validation of the clicked selection.
    if (reason !== "roster") cancel();
  }, [cancel]);
  useEffect(() => {
    changeScoreSelection([]);
  }, [changeScoreSelection, sessionId, schedule]);
  return { selectedEnrollmentIds, selectedIdSet, changeScoreSelection };
}
