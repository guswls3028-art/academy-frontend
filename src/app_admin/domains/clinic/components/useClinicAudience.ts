import { useQuery } from "@tanstack/react-query";

import { fetchLectures, type Lecture } from "@/shared/api/contracts/sessions";
import type { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { useSeatAssignment } from "@/shared/ui/clinic/useStaffClinicSeats";
import { clinicQueryKeys } from "../queryKeys";
import type { ClinicCreatePanelProps } from "./clinicCreatePanel.types";
import { representativeSummary } from "./clinicCreatePanel.utils";
import type { ClinicTargetSelectResult } from "./ClinicTargetSelectModal";
import { useBookingRuleDraft } from "./ClinicBookingRulesFields";

type Audience = {
  editSession: ClinicCreatePanelProps["editSession"];
  sourceSession: ClinicCreatePanelProps["copySession"];
  targetGrade: number | null;
  targetSchoolType: string | null;
  targetLectureIds: number[];
  showFilters: boolean;
  maxParticipants: number;
  selectedCount: number;
  selected: number[];
  selection: ClinicTargetSelectResult | null;
  mode: "targets" | "students";
  slm: ReturnType<typeof useSchoolLevelMode>;
};

export function useClinicAudience({
    editSession, sourceSession, targetGrade, targetSchoolType, targetLectureIds,
    showFilters, maxParticipants, selectedCount, selected, selection, mode, slm,
}: Audience) {
  const isEdit = !!editSession;
  const previousTargetLectureIds = editSession?.target_lecture_ids ?? [];
  const needsLectureSummary = targetLectureIds.length > 0 || previousTargetLectureIds.length > 0;

  // 필터 편집과 저장 전 공개 대상 검토에 사용할 강의 목록
  const lecturesQ = useQuery<Lecture[]>({
    queryKey: clinicQueryKeys.lecturesForFilter,
    queryFn: async () => {
      const [activeLectures, inactiveLectures] = await Promise.all([
        fetchLectures({ is_active: true }),
        fetchLectures({ is_active: false }),
      ]);
      return Array.from(
        new Map([...activeLectures, ...inactiveLectures].map((lecture) => [lecture.id, lecture])).values(),
      );
    },
    enabled: showFilters || needsLectureSummary,
    staleTime: 60_000,
  });

  const hasActiveFilter = targetGrade !== null || targetSchoolType !== null || targetLectureIds.length > 0;
  const filterSummary = [
    targetGrade !== null ? `${targetGrade}학년` : null,
    targetSchoolType ? slm.getLabel(targetSchoolType as Parameters<typeof slm.getLabel>[0]) : null,
    targetLectureIds.length > 0 ? `강의 ${targetLectureIds.length}개` : null,
  ].filter(Boolean).join(" · ");
  const lectureNameById = new Map((lecturesQ.data ?? []).map((lecture) => [lecture.id, lecture.title]));
  const audienceSummary = (
    grade: number | null | undefined,
    schoolType: string | null | undefined,
    lectureIds: readonly number[],
  ) => [
    grade != null ? `${grade}학년` : null,
    schoolType ? slm.getLabel(schoolType as Parameters<typeof slm.getLabel>[0]) : null,
    lectureIds.length > 0
      ? representativeSummary(
          lectureIds.map((lectureId) => lectureNameById.get(lectureId) ?? ""),
          lectureIds.length,
          "개 강의",
        )
      : null,
  ].filter(Boolean).join(" · ") || "전체 학생";
  const rules = useBookingRuleDraft(editSession, sourceSession, targetLectureIds, lectureNameById,
    isEdit ? maxParticipants : Math.max(maxParticipants, selectedCount));
  const seatTargets = selected.map((id) => selection?.seatTargets?.[id]);
  const draftSeats = useSeatAssignment(
    !isEdit && rules.fields.split && selectedCount > 0,
    seatTargets.filter((row) => row !== undefined),
    new Map(seatTargets.flatMap((student) => student ? [[student.id, rules.fields.limits.flatMap((limit) => {
      const option = student.options?.find((row) => row.lecture_id === limit.lecture_id);
      return option ? [{ ...limit, lecture_title: lectureNameById.get(limit.lecture_id) ?? "대상 강의",
        remaining_capacity: limit.max_participants, enrollment_id: option.enrollment_id }] : [];
    })] as const] : [])), "draft-" + mode);
  const confirmationFilterSummary = [audienceSummary(targetGrade, targetSchoolType, targetLectureIds),
    rules.summary].filter(Boolean).join(" · ");
  const previousFilterSummary = editSession
    ? [audienceSummary(editSession.target_grade, editSession.target_school_type, previousTargetLectureIds),
      rules.previous].filter(Boolean).join(" · ")
    : "전체 학생";
  const selectedStudentSummary = representativeSummary(
    selection?.selectedNames ?? [],
    selectedCount,
    "명",
  );
  return {
    needsLectureSummary, lecturesQ, hasActiveFilter, filterSummary, rules, draftSeats,
    confirmationFilterSummary, previousFilterSummary, selectedStudentSummary,
  };
}
