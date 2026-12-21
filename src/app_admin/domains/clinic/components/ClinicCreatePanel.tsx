import { useEffect, useMemo, useRef, useState } from "react";
import { Input, App, Popover, Select } from "antd";
import dayjs from "dayjs";
import { Save, FolderOpen, Trash2, ChevronDown, ChevronUp } from "lucide-react";
import { DatePicker } from "@/shared/ui/date";
import { Button } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { fetchClinicSessionTree, updateClinicSession } from "../api/clinicSessions.api";
import ClinicNotificationTeacherField from "@/shared/ui/clinic/ClinicNotificationTeacherField";
import { fetchClinicSettings } from "../api/clinicSettings.api";
import {
  buildClinicCreateConfirmationMessage,
  buildClinicCreateConfirmationReview,
  buildClinicEditConfirmationMessage,
  buildClinicEditConfirmationReview,
  formatClinicScheduleSnapshot,
  type ClinicSessionUpdateNotice,
} from "./clinicScheduleConfirmation";
export type { ClinicSessionUpdateNotice } from "./clinicScheduleConfirmation";
import {
  getSavedLocations,
  removeSavedLocation,
  saveLocationToStorage,
} from "./clinicSavedLocations";
import { fetchLectures, type Lecture } from "@/shared/api/contracts/sessions";
import { fetchAllSections, type Section } from "@/shared/api/contracts/lectureSections";
import ClinicTargetSelectModal, { type ClinicTargetSelectResult } from "./ClinicTargetSelectModal";

import api from "@/shared/api/axios";
import { createClinicParticipantsBulk } from "../api/clinicParticipants.api";
import { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { useSectionMode } from "@/shared/hooks/useSectionMode";
import {
  isInvalidClinicRange,
  INVALID_CLINIC_RANGE_MESSAGE,
} from "@/shared/ui/clinic/clinicTimeRange";
import { clinicQueryKeys } from "../queryKeys";
import {
  apiErrorMessage,
  durationMinutes,
  filterChipClass,
  parseTimeRange,
  representativeSummary,
  toHHmmss,
  todayISO,
} from "./clinicCreatePanel.utils";
import type { ClinicCreatePanelProps, ClinicCreateSessionInput } from "./clinicCreatePanel.types";
import ClinicTimePolicyFields, {
  ClinicCreateAssignmentFields,
} from "./ClinicTimePolicyFields";
import ClinicCreateSubmitButton from "./ClinicCreateSubmitButton";
import ClinicDraftAction from "./ClinicDraftAction";
import { useClinicBookingPolicy, useClinicDraftAssignment } from "../hooks/useClinicBookingPolicy";
import { ClinicBookingModeChoice, ClinicBookingModeSummary }
  from "@/shared/ui/clinic/ClinicBookingModeChoice";

export default function ClinicCreatePanel({
  date,
  hideDatePicker = false,
  selectedTargetEnrollmentIds,
  onChangeSelectedTargetEnrollmentIds,
  onDateChange,
  onCreated,
  asModal = false,
  editSession,
  copySession,
  onUpdated,
  onPendingChange,
}: ClinicCreatePanelProps) {
  const { message } = App.useApp();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const confirmationInFlightRef = useRef(false);
  const saveInFlightRef = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const slm = useSchoolLevelMode();
  const { sectionMode, clinicMode } = useSectionMode();
  const showSectionPicker = sectionMode && clinicMode === "regular";

  // 정규형 클리닉일 때만 CLINIC type section 목록 조회
  const clinicSectionsQ = useQuery<Section[]>({
    queryKey: clinicQueryKeys.regularSections,
    queryFn: () => fetchAllSections({ section_type: "CLINIC" }),
    enabled: showSectionPicker,
    staleTime: 60_000,
  });
  const sourceSession = editSession ?? copySession;
  const clinicSettingsQ = useQuery({
    queryKey: clinicQueryKeys.settings,
    queryFn: fetchClinicSettings,
    enabled: true,
    staleTime: 60_000,
  });
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(
    sourceSession?.section ?? null
  );

  const initialDate = date ?? sourceSession?.date ?? todayISO();
  const [selectedDate, setSelectedDate] = useState(dayjs(initialDate));

  const isPastDate = (selectedDate.format("YYYY-MM-DD") < todayISO());

  useEffect(() => {
    if (date) setSelectedDate(dayjs(date));
  }, [date]);

  const [selection, setSelection] = useState<ClinicTargetSelectResult | null>(null);
  const [targetModalOpen, setTargetModalOpen] = useState(false);

  // Derive mode and selected IDs from the discriminated union
  const mode: "targets" | "students" = selection?.kind === "student" ? "students" : "targets";

  const selectedFromSelection: number[] = selection
    ? selection.kind === "enrollment"
      ? [...selection.enrollmentIds]
      : [...selection.studentIds]
    : [];

  const [internalSelected, setInternalSelected] = useState<number[]>([]);
  const selected =
    mode === "targets" && Array.isArray(selectedTargetEnrollmentIds)
      ? selectedTargetEnrollmentIds
      : selection
        ? selectedFromSelection
        : internalSelected;
  const selectedCount = new Set(selected).size;

  const setSelected = (next: number[] | ((prev: number[]) => number[])) => {
    const resolved =
      typeof next === "function" ? next(selected) : next;
    if (mode === "targets" && onChangeSelectedTargetEnrollmentIds) {
      onChangeSelectedTargetEnrollmentIds(resolved);
      return;
    }
    setInternalSelected(resolved);
    setSelection(null);
  };

  const handleTargetModalConfirm = (result: ClinicTargetSelectResult) => {
    setSelection(result);
    const nextIds =
      result.kind === "enrollment"
        ? [...result.enrollmentIds]
        : [...result.studentIds];
    setMaxParticipants((current) => Math.max(current, new Set(nextIds).size));
    if (result.kind === "enrollment" && onChangeSelectedTargetEnrollmentIds) {
      onChangeSelectedTargetEnrollmentIds([...result.enrollmentIds]);
    } else if (result.kind === "student") {
      setInternalSelected([...result.studentIds]);
    }
  };

  const isEdit = !!editSession;
  const [title, setTitle] = useState(sourceSession?.title ?? "");
  const [targetGrade, setTargetGrade] = useState<number | null>(sourceSession?.target_grade ?? null);
  const [targetSchoolType, setTargetSchoolType] = useState<string | null>(sourceSession?.target_school_type ?? null);
  const [targetLectureIds, setTargetLectureIds] = useState<number[]>(sourceSession?.target_lecture_ids ?? []);
  const [showFilters, setShowFilters] = useState(false);
  const [timeRange, setTimeRange] = useState(() => {
    if (!sourceSession) return "";
    const st = sourceSession.start_time.slice(0, 5);
    const dur = sourceSession.duration_minutes;
    const [h, m] = st.split(":").map(Number);
    const endMin = (h * 60 + m + dur) % 1440;
    const eh = Math.floor(endMin / 60).toString().padStart(2, "0");
    const em = (endMin % 60).toString().padStart(2, "0");
    return `${st} ~ ${eh}:${em}`;
  });
  const [room, setRoom] = useState(sourceSession?.location ?? "");
  const [notificationTeacherId, setNotificationTeacherId] = useState<number | null>(sourceSession?.notification_teacher_id ?? null);
  const [memo, setMemo] = useState("");
  const [maxParticipants, setMaxParticipants] = useState<number>(sourceSession?.max_participants ?? 10);
  const {
    allowTimePreference,
    setAllowTimePreference,
    allowMultiSlotBooking,
    setAllowMultiSlotBooking,
    bookingMode,
    bookingModeChosen,
    selectBookingMode,
    resetBookingModeChoice,
    setBookingMode,
    bookingIntervalMinutes,
    setBookingIntervalMinutes,
    bookingMaxStayMinutes,
    setBookingMaxStayMinutes,
    saveDefaultPolicy,
    savingDefaultPolicy,
  } = useClinicBookingPolicy({ sourceSession, settings: clinicSettingsQ.data });
  const parsedTimeRange = parseTimeRange(timeRange);
  const hasInvalidRange = bookingMode === "time_range" && isInvalidClinicRange(parsedTimeRange.start, parsedTimeRange.end);
  const draftAssignment = useClinicDraftAssignment({
    required: !isEdit && bookingMode === "time_range" && selectedCount > 0,
    windowStart: parsedTimeRange.start,
    windowEnd: parsedTimeRange.end,
    intervalMinutes: bookingIntervalMinutes,
    maxStayMinutes: bookingMaxStayMinutes,
    capacity: Math.max(maxParticipants, selectedCount, 1),
  });
  const [savedLocations, setSavedLocations] = useState<string[]>(() => getSavedLocations());
  const [loadPopoverOpen, setLoadPopoverOpen] = useState(false);
  const [addLocationInput, setAddLocationInput] = useState("");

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
  const confirmationFilterSummary = audienceSummary(targetGrade, targetSchoolType, targetLectureIds);
  const previousFilterSummary = editSession
    ? audienceSummary(editSession.target_grade, editSession.target_school_type, previousTargetLectureIds)
    : "전체 학생";
  const selectedStudentSummary = representativeSummary(
    selection?.selectedNames ?? [],
    selectedCount,
    "명",
  );

  const createSessionM = useMutation({
    mutationFn: async (payload: ClinicCreateSessionInput) => {
      const res = await api.post("/clinic/sessions/", payload);
      return res.data as { id: number };
    },
  });

  const submit = async () => {
    if (confirmationInFlightRef.current || saveInFlightRef.current) return;
    if (needsLectureSummary && lecturesQ.isLoading) {
      return message.warning("공개 대상 강의를 확인한 뒤 저장할 수 있습니다.");
    }
    const lookupFailed =
      (showSectionPicker && clinicSectionsQ.isError) ||
      ((showFilters || needsLectureSummary) && lecturesQ.isError);
    if (lookupFailed) {
      return message.warning("반 또는 강의 목록을 다시 불러온 뒤 저장해 주세요.");
    }
    const { start, end } = parseTimeRange(timeRange);
    if (!start || !end)
      return message.warning("시작/종료 시간을 선택해주세요.");
    const duration = durationMinutes(start, end);
    if (duration <= 0)
      return message.error("종료 시간은 시작 시간 이후여야 합니다.");
    if (hasInvalidRange) return message.warning(INVALID_CLINIC_RANGE_MESSAGE);
    if (bookingMode === "time_range" && duration % bookingIntervalMinutes !== 0) {
      return message.warning(`시간 범위 운영 시간은 ${bookingIntervalMinutes}분 단위로 맞춰주세요.`);
    }
    if (
      bookingMaxStayMinutes < bookingIntervalMinutes ||
      bookingMaxStayMinutes % bookingIntervalMinutes !== 0
    ) {
      return message.warning("최대 체류 시간은 예약 간격의 배수여야 합니다.");
    }
    if (!room.trim()) return message.warning("장소/룸을 입력해주세요.");

    if (isEdit && editSession) {
      const nextDate = selectedDate.format("YYYY-MM-DD");
      const nextStartTime = toHHmmss(start);
      const oldSchedule = formatClinicScheduleSnapshot(editSession);
      const newSchedule = formatClinicScheduleSnapshot({
        date: nextDate,
        start_time: nextStartTime,
        duration_minutes: duration,
        location: room.trim(),
      });
      const titleChanged = (editSession.title ?? "").trim() !== title.trim();
      const oldStart = editSession.start_time.slice(0, 5);
      const oldEnd = dayjs(`${editSession.date}T${oldStart}`)
        .add(editSession.duration_minutes, "minute")
        .format("HH:mm");
      confirmationInFlightRef.current = true;
      const editConfirmed = await confirm({
          title: "클리닉 일정 수정 확인",
          message: buildClinicEditConfirmationMessage(),
          review: buildClinicEditConfirmationReview({
            before: `${editSession.date} · ${oldStart}–${oldEnd} · ${editSession.location}`,
            after: `${nextDate} · ${start}–${end} · ${room.trim()}`,
            beforeTitle: (editSession.title ?? "").trim(),
            afterTitle: title.trim(),
            beforeMaxParticipants: editSession.max_participants,
            afterMaxParticipants: maxParticipants,
            beforeFilterSummary: previousFilterSummary,
            afterFilterSummary: confirmationFilterSummary,
            beforeAllowTimePreference: editSession.allow_time_preference ?? false,
            afterAllowTimePreference: bookingMode === "fixed_slot" && allowTimePreference,
            beforeAllowMultiSlotBooking: editSession.allow_multi_slot_booking ?? false,
            afterAllowMultiSlotBooking: allowMultiSlotBooking,
          }),
          confirmText: "확인하고 수정",
          cancelText: "다시 확인",
        })
        .finally(() => { confirmationInFlightRef.current = false; });
      if (!editConfirmed) return;
      saveInFlightRef.current = true;
      setIsSaving(true);
      onPendingChange?.(true);
      let updateNotice: ClinicSessionUpdateNotice | null = null;
      try {
        await updateClinicSession(editSession.id, {
          title: title.trim() || undefined,
          ...(notificationTeacherId !== (editSession.notification_teacher_id ?? null) ? { notification_teacher_id: notificationTeacherId } : {}),
          date: nextDate,
          start_time: nextStartTime,
          duration_minutes: duration,
          location: room.trim(),
          max_participants: maxParticipants,
          target_grade: targetGrade,
          target_school_type: targetSchoolType,
          target_lecture_ids: targetLectureIds.length > 0 ? targetLectureIds : [],
          allow_time_preference: bookingMode === "fixed_slot" && allowTimePreference,
          allow_multi_slot_booking: bookingMode === "fixed_slot" && allowMultiSlotBooking,
          booking_mode: bookingMode,
          booking_interval_minutes: bookingIntervalMinutes,
          booking_max_stay_minutes: bookingMaxStayMinutes,
          ...(showSectionPicker ? { section: selectedSectionId } : {}),
        });
        message.success("클리닉이 수정되었습니다.");
        qc.invalidateQueries({ queryKey: clinicQueryKeys.sessionsTree });
        qc.invalidateQueries({ queryKey: clinicQueryKeys.participants });
        updateNotice = {
          sessionId: editSession.id,
          date: nextDate,
          oldSchedule,
          newSchedule,
          changed: oldSchedule !== newSchedule || titleChanged,
        };
      } catch (e: unknown) {
        message.error(apiErrorMessage(e, "클리닉을 수정하지 못했습니다."));
      } finally {
        saveInFlightRef.current = false;
        setIsSaving(false);
        onPendingChange?.(false);
      }
      if (updateNotice) onUpdated?.(updateNotice);
      return;
    }

    const uniqueSelected = Array.from(new Set(selected));
    const cap = Math.max(maxParticipants, uniqueSelected.length);
    if (cap < 1) return message.warning("정원을 1명 이상으로 설정하거나 학생을 선택해주세요.");
    if (draftAssignment.required && (!draftAssignment.bookingStart || !draftAssignment.bookingEnd)) {
      return message.warning("배정할 학생의 실제 이용 시작·종료 시간을 선택해 주세요.");
    }

    const scheduledDate = selectedDate.format("YYYY-MM-DD");
    const weekday = ["일", "월", "화", "수", "목", "금", "토"][selectedDate.day()];
    confirmationInFlightRef.current = true;
    const confirmed = await confirm({
        title: "클리닉 일정 최종 확인",
        message: buildClinicCreateConfirmationMessage(),
        review: buildClinicCreateConfirmationReview({
          dateLabel: selectedDate.format("YYYY년 M월 D일"),
          weekday,
          title: title.trim(),
          start,
          end,
          location: room.trim(),
          maxParticipants: cap,
          filterSummary: confirmationFilterSummary,
          selectedCount,
          selectedStudentSummary,
          assignedBookingRange: draftAssignment.required
            ? `${draftAssignment.bookingStart}–${draftAssignment.bookingEnd}`
            : undefined,
          allowTimePreference: bookingMode === "fixed_slot" && allowTimePreference,
          allowMultiSlotBooking,
        }),
        confirmText: "확인하고 만들기",
        cancelText: "다시 확인",
      })
      .finally(() => { confirmationInFlightRef.current = false; });
    if (!confirmed) return;

    saveInFlightRef.current = true;
    setIsSaving(true);
    onPendingChange?.(true);
    try {
      const created = await createSessionM.mutateAsync({
        title: title.trim() || undefined,
        date: scheduledDate,
        notification_teacher_id: notificationTeacherId ?? undefined,
        start_time: toHHmmss(start),
        duration_minutes: duration,
        location: room.trim(),
        max_participants: cap,
        target_grade: targetGrade,
        target_school_type: targetSchoolType,
        target_lecture_ids: targetLectureIds.length > 0 ? targetLectureIds : [],
        memo: memo.trim() || undefined,
        allow_time_preference: bookingMode === "fixed_slot" && allowTimePreference,
        allow_multi_slot_booking: bookingMode === "fixed_slot" && allowMultiSlotBooking,
        booking_mode: bookingMode,
        booking_interval_minutes: bookingIntervalMinutes,
        booking_max_stay_minutes: bookingMaxStayMinutes,
        ...(showSectionPicker ? { section: selectedSectionId } : {}),
      });

      // B-01: 선택된 학생들을 참가자로 등록
      // Dispatch on selection.kind to prevent ID domain confusion
      if (uniqueSelected.length > 0 && selection) {
        try {
          await createClinicParticipantsBulk({
            session_ids: [created.id],
            ...(selection.kind === "enrollment"
              ? { enrollment_ids: uniqueSelected }
              : { student_ids: uniqueSelected }),
            ...(draftAssignment.required ? {
              booking_start_time: draftAssignment.bookingStart,
              booking_end_time: draftAssignment.bookingEnd,
            } : {}),
          });
          message.success(`클리닉이 만들어졌습니다. (${uniqueSelected.length}명 등록)`);
        } catch (participantError: unknown) {
          message.warning(
            `클리닉은 만들어졌지만 학생을 추가하지 못했습니다. ${apiErrorMessage(
              participantError,
              "운영 화면에서 학생 추가를 다시 시도해 주세요.",
            )}`
          );
        }
      } else {
        message.success("클리닉이 만들어졌습니다.");
      }
      setSelected([]);
      setMemo("");
      setNotificationTeacherId(null);
      setTimeRange("");
      qc.invalidateQueries({ queryKey: clinicQueryKeys.participants });
      qc.invalidateQueries({ queryKey: clinicQueryKeys.sessionsTree });
      qc.invalidateQueries({ queryKey: clinicQueryKeys.sessionsMonth });
      const y = selectedDate.year();
      const m = selectedDate.month() + 1;
      await qc.fetchQuery({
        queryKey: clinicQueryKeys.sessionsTreeByMonth(y, m),
        queryFn: () => fetchClinicSessionTree({ year: y, month: m }),
      });
      onCreated?.(scheduledDate);
    } catch (e: unknown) {
      message.error(apiErrorMessage(e, "클리닉을 만들지 못했습니다."));
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
      onPendingChange?.(false);
    }
  };

  /* ── location save/load popover content (shared) ── */
  const locationPopoverContent = (
    <div className="clinic-location-popover">
      {savedLocations.length === 0 ? (
        <div className="clinic-location-popover-empty">
          <p className="text-xs text-[var(--color-text-muted)] mb-2">
            저장된 장소가 없습니다.
          </p>
          <div className="flex gap-2">
            <Input
              size="small"
              placeholder="장소 입력"
              value={addLocationInput}
              onChange={(e) => setAddLocationInput(e.target.value)}
              onPressEnter={() => {
                const v = addLocationInput.trim();
                if (v) {
                  setSavedLocations(saveLocationToStorage(v));
                  setRoom(v);
                  setAddLocationInput("");
                  setLoadPopoverOpen(false);
                  message.success("추가됨");
                }
              }}
              className="flex-1 min-w-0"
            />
            <Button
              size="sm"
              intent="primary"
              onClick={() => {
                const v = addLocationInput.trim();
                if (v) {
                  setSavedLocations(saveLocationToStorage(v));
                  setRoom(v);
                  setAddLocationInput("");
                  setLoadPopoverOpen(false);
                  message.success("추가됨");
                }
              }}
            >
              추가
            </Button>
          </div>
        </div>
      ) : (
        <div className="clinic-location-popover-list">
          {savedLocations.map((loc) => (
            <div key={loc} className="clinic-location-popover-item-row">
              <button
                type="button"
                className="clinic-location-popover-item flex-1 min-w-0 text-left"
                onClick={() => {
                  setRoom(loc);
                  setLoadPopoverOpen(false);
                }}
              >
                {loc}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSavedLocations(removeSavedLocation(loc));
                  message.success("삭제됨");
                }}
                className="clinic-location-popover-delete"
                title="장소 삭제"
                aria-label={`${loc} 삭제`}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="border-t border-[var(--color-border-divider)] mt-2 pt-2">
            <p className="text-[11px] text-[var(--color-text-muted)] mb-1">장소 추가하기</p>
            <div className="flex gap-2">
              <Input
                size="small"
                placeholder="새 장소"
                value={addLocationInput}
                onChange={(e) => setAddLocationInput(e.target.value)}
                onPressEnter={() => {
                  const v = addLocationInput.trim();
                  if (v) {
                    setSavedLocations(saveLocationToStorage(v));
                    setRoom(v);
                    setAddLocationInput("");
                    setLoadPopoverOpen(false);
                    message.success("추가됨");
                  }
                }}
                className="flex-1 min-w-0"
              />
              <Button
                size="sm"
                intent="secondary"
                onClick={() => {
                  const v = addLocationInput.trim();
                  if (v) {
                    setSavedLocations(saveLocationToStorage(v));
                    setRoom(v);
                    setAddLocationInput("");
                    setLoadPopoverOpen(false);
                    message.success("추가됨");
                  }
                }}
              >
                추가
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  /* ── form fields (shared between card and modal layouts) ── */
  const clinicSectionOptions = useMemo(() => {
    const list = clinicSectionsQ.data ?? [];
    const active = list.filter((s) => s.is_active);
    return active
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((s) => ({
        value: s.id,
        label: `클리닉 ${s.label}반 (${s.day_of_week_display} ${s.start_time?.slice(0, 5) ?? ""})`,
      }));
  }, [clinicSectionsQ.data]);

  const formFields = (
    <>
      <ClinicBookingModeSummary mode={bookingMode} onChange={sourceSession ? undefined : resetBookingModeChoice} />
      {!sourceSession && !hideDatePicker && (
        <ClinicDraftAction currentDate={selectedDate.format("YYYY-MM-DD")} selectedCount={selectedCount}
          interval={bookingMode === "time_range" ? bookingIntervalMinutes : undefined} disabled={isSaving}
          onApply={next => {
            setSelectedDate(dayjs(next.date)); onDateChange?.(next.date);
            setTimeRange(next.range); setRoom(next.room);
            if (next.capacity != null) setMaxParticipants(next.capacity);
          }} />
      )}
      {/* 날짜 */}
      {!hideDatePicker && (
        <div className="clinic-create__field">
          <label className="clinic-create__label">날짜</label>
          <DatePicker
            value={selectedDate.format("YYYY-MM-DD")}
            onChange={(s) => {
              const next = dayjs(s);
              setSelectedDate(next);
              onDateChange?.(next.format("YYYY-MM-DD"));
            }}
            placeholder="날짜 선택"
            minDate={todayISO()}
            openBelow
          />
        </div>
      )}

      {/* 반 (정규형 클리닉만) */}
      {showSectionPicker && (
        <div className="clinic-create__field">
          <label className="clinic-create__label">반</label>
          <Select
            placeholder="반 선택 없음 (전체)"
            value={selectedSectionId ?? undefined}
            onChange={(v) => setSelectedSectionId(v ?? null)}
            options={clinicSectionOptions}
            loading={clinicSectionsQ.isLoading}
            allowClear
            className="clinic-create__select-full"
            size="small"
          />
          {clinicSectionsQ.isError ? (
            <div className="clinic-create__section-empty-hint">
              반 목록을 불러오지 못했습니다.{" "}
              <button type="button" onClick={() => void clinicSectionsQ.refetch()}>
                다시 시도
              </button>
            </div>
          ) : clinicSectionOptions.length === 0 && !clinicSectionsQ.isLoading && (
            <div className="clinic-create__section-empty-hint">
              클리닉반이 아직 없습니다. 강의 상세 → 반 편성에서 먼저 생성하세요.
            </div>
          )}
        </div>
      )}

      {/* 시간 */}
      <ClinicTimePolicyFields
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        bookingMode={bookingMode}
        onBookingModeChange={setBookingMode}
        bookingIntervalMinutes={bookingIntervalMinutes}
        onBookingIntervalMinutesChange={setBookingIntervalMinutes}
        bookingMaxStayMinutes={bookingMaxStayMinutes}
        onBookingMaxStayMinutesChange={setBookingMaxStayMinutes}
        canSaveDefault={!isEdit && clinicSettingsQ.data?.capabilities.booking_policy.write === true}
        savingDefault={savingDefaultPolicy}
        onSaveDefault={saveDefaultPolicy}
        allowTimePreference={allowTimePreference}
        onAllowTimePreferenceChange={setAllowTimePreference}
        allowMultiSlotBooking={allowMultiSlotBooking}
        onAllowMultiSlotBookingChange={setAllowMultiSlotBooking}
        timeRangeError={hasInvalidRange ? INVALID_CLINIC_RANGE_MESSAGE : undefined}
        showBookingModeSelector={Boolean(sourceSession)}
      />
      <ClinicNotificationTeacherField value={notificationTeacherId} onChange={setNotificationTeacherId} />
      {/* 제목 + 정원 (한 행) */}
      <div className="clinic-create__row">
        <div className="clinic-create__field clinic-create__field--grow">
          <label className="clinic-create__label">제목 (선택)</label>
          <Input
            placeholder="예: 수학 보충"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="clinic-input-filled"
            size="small"
          />
        </div>
        <div className="clinic-create__field clinic-create__field--capacity">
          <label className="clinic-create__label">정원</label>
          <div className="clinic-create__capacity-row">
            <div className="clinic-capacity-stepper">
              <button
                type="button"
                className="clinic-capacity-stepper__btn"
                onClick={() => setMaxParticipants((p) => Math.max(Math.max(1, selectedCount), p - 1))}
                disabled={maxParticipants <= Math.max(1, selectedCount)}
                aria-label="정원 1 감소"
              >−</button>
              <span className="clinic-capacity-stepper__value">
                {maxParticipants}
              </span>
              <button
                type="button"
                className="clinic-capacity-stepper__btn"
                onClick={() => setMaxParticipants((p) => Math.min(999, p + 1))}
                disabled={maxParticipants >= 999}
                aria-label="정원 1 증가"
              >+</button>
            </div>
          </div>
        </div>
      </div>

      {/* 장소 */}
      <div className="clinic-create__field">
        <label className="clinic-create__label">장소</label>
        <div className="clinic-create__location-row">
          <Input
            placeholder="장소 / 룸"
            value={room}
            onChange={(e) => setRoom(e.target.value)}
            className="clinic-input-filled clinic-create__location-input"
          />
          <div className="clinic-create__location-actions">
            <button
              type="button"
              onClick={() => {
                const v = room.trim();
                if (!v) {
                  message.warning("장소를 입력한 뒤 저장해주세요.");
                  return;
                }
                setSavedLocations(saveLocationToStorage(v));
                message.success("저장됨");
              }}
              className="clinic-create__location-btn"
              title="현재 장소를 저장"
              aria-label="장소 저장"
            >
              <Save size={14} />
              <span>저장</span>
            </button>
            <Popover
              open={loadPopoverOpen}
              onOpenChange={(open) => {
                setLoadPopoverOpen(open);
                if (open) setSavedLocations(getSavedLocations());
              }}
              trigger="click"
              placement="bottomRight"
              content={locationPopoverContent}
            >
              <button
                type="button"
                className="clinic-create__location-btn"
                title="저장된 장소 불러오기"
                aria-label="장소 불러오기"
              >
                <FolderOpen size={14} />
                <span>불러오기</span>
              </button>
            </Popover>
          </div>
        </div>
      </div>

      {/* 대상 조건 — 접이식 */}
      <div className="clinic-create__field">
        <button
          type="button"
          className="clinic-create__collapse-trigger"
          onClick={() => setShowFilters((v) => !v)}
        >
          <span className="clinic-create__label">대상 조건</span>
          {hasActiveFilter && (
            <span className="clinic-create__filter-badge">{filterSummary}</span>
          )}
          {!hasActiveFilter && (
            <span className="clinic-create__filter-default">전체 학생</span>
          )}
          <span className="clinic-create__collapse-icon">
            {showFilters ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </span>
        </button>

        {/* 필터 경고 — 접힌 상태에서만 */}
        {hasActiveFilter && !showFilters && (
          <div className="clinic-create__filter-warning">
            <span aria-hidden>&#9888;</span>
            필터가 적용되어 일부 학생만 표시됩니다.
          </div>
        )}

        {showFilters && (
          <div className="clinic-create__filter-body">
            {/* 학년 */}
            <div className="clinic-create__filter-row">
              <span className="clinic-create__filter-row-label">학년</span>
              <div className="clinic-create__filter-chips">
                {([null, ...Array.from(new Set(slm.schoolTypes.flatMap((st) => slm.gradeRange(st))))] as const).map((g) => (
                  <button
                    key={g ?? "all"}
                    type="button"
                    onClick={() => setTargetGrade(g as number | null)}
                    className={filterChipClass(targetGrade === g)}
                  >
                    {g === null ? "전체" : `${g}학년`}
                  </button>
                ))}
              </div>
            </div>

            {/* 학교 유형 */}
            <div className="clinic-create__filter-row">
              <span className="clinic-create__filter-row-label">학교</span>
              <div className="clinic-create__filter-chips">
                {([null, ...slm.schoolTypes] as const).map((s) => (
                  <button
                    key={s ?? "all"}
                    type="button"
                    onClick={() => setTargetSchoolType(s)}
                    className={filterChipClass(targetSchoolType === s)}
                  >
                    {s === null ? "전체" : slm.getLabel(s)}
                  </button>
                ))}
              </div>
            </div>

            {/* 강의 선택 */}
            <div className="clinic-create__filter-row clinic-create__filter-row--top">
              <span className="clinic-create__filter-row-label">강의</span>
              <Select
                mode="multiple"
                placeholder="전체 (강의 제한 없음)"
                value={targetLectureIds}
                onChange={(ids) => setTargetLectureIds(ids)}
                options={(lecturesQ.data ?? [])
                  .filter((lecture) => lecture.is_active !== false || targetLectureIds.includes(lecture.id))
                  .map((lecture) => ({
                    label: lecture.is_active === false ? `${lecture.title} (종료)` : lecture.title,
                    value: lecture.id,
                    disabled: lecture.is_active === false,
                  }))}
                loading={lecturesQ.isLoading}
                className="clinic-create__select-min flex-1 min-w-0"
                maxTagCount={2}
                maxTagPlaceholder={(omitted) => `+${omitted.length}개`}
                allowClear
                size="small"
              />
              {lecturesQ.isError && (
                <div className="clinic-create__section-empty-hint" role="alert">
                  <span>강의 목록을 불러오지 못했습니다.</span>{" "}
                  <button type="button" onClick={() => void lecturesQ.refetch()}>
                    다시 시도
                  </button>
                </div>
              )}
            </div>

            {/* 필터 초기화 */}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setTargetGrade(null);
                  setTargetSchoolType(null);
                  setTargetLectureIds([]);
                }}
                className="clinic-create__filter-reset"
              >
                필터 초기화
              </button>
            )}
          </div>
        )}
      </div>

      <ClinicCreateAssignmentFields
        selectionKind={mode}
        selectedCount={selectedCount}
        maxParticipants={maxParticipants}
        onOpenTargets={() => setTargetModalOpen(true)}
        targetPickerOpen={targetModalOpen}
        assignment={draftAssignment}
      />

      {/* 메모 */}
      <div className="clinic-create__field">
        <label className="clinic-create__label">메모</label>
        <Input.TextArea
          rows={2}
          placeholder="메모 (선택)"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          className="clinic-input-filled resize-none"
          autoSize={{ minRows: 2, maxRows: 4 }}
        />
      </div>
    </>
  );

  /* ── submit button (shared) ── */
  const submitButton = (
    <ClinicCreateSubmitButton
      loading={createSessionM.isPending || isSaving}
      onClick={() => void submit()}
      isPastDate={isPastDate}
      isEdit={isEdit}
      selectedCount={selectedCount}
      maxParticipants={maxParticipants}
      disabled={
        isSaving ||
        (needsLectureSummary && lecturesQ.isLoading) ||
        isPastDate ||
        hasInvalidRange ||
        (draftAssignment.required && (!draftAssignment.bookingStart || !draftAssignment.bookingEnd)) ||
        (showSectionPicker && clinicSectionsQ.isError) ||
        (showFilters && lecturesQ.isError)
      }
    />
  );

  /* ── target select modal (always rendered) ── */
  const targetSelectModal = (
    <ClinicTargetSelectModal
      open={targetModalOpen}
      onClose={() => setTargetModalOpen(false)}
      initialMode={mode}
      initialSelectedIds={selected}
      initialSelectedNames={selection?.selectedNames}
      onConfirm={handleTargetModalConfirm}
    />
  );

  /* ══════════ asModal layout — clean flat form ══════════ */
  if (asModal) {
    return (
      <div className="clinic-create clinic-create--modal">
        <div className="clinic-create__form">
          {bookingModeChosen
            ? formFields
            : <ClinicBookingModeChoice recommendedMode={clinicSettingsQ.data?.booking_mode ?? bookingMode} onSelect={selectBookingMode} />}
        </div>
        {bookingModeChosen && <div className="clinic-create__footer">{submitButton}</div>}
        {targetSelectModal}
      </div>
    );
  }

  /* ══════════ standalone card layout (original) ══════════ */
  return (
    <div className="ds-card-modal clinic-panel overflow-hidden flex flex-col">
      <div className="ds-card-modal__header flex items-center justify-between">
        <div className="ds-card-modal__accent" aria-hidden />
        <div className="ds-card-modal__header-inner">
          <h2 className="ds-card-modal__header-title">{isEdit ? "클리닉 수정" : "클리닉 만들기"}</h2>
          <p className="ds-card-modal__header-description">시간, 장소, 대상자를 설정하세요.</p>
        </div>
        <div className="ds-card-modal__header-right">
          <span className="text-xs font-semibold text-[var(--color-text-muted)]">
            선택 {selected.length}명
          </span>
        </div>
      </div>

      <div className="ds-card-modal__body clinic-create-body flex-1 min-h-0 flex flex-col">
        <div className="clinic-create__form">
          {bookingModeChosen
            ? formFields
            : <ClinicBookingModeChoice recommendedMode={clinicSettingsQ.data?.booking_mode ?? bookingMode} onSelect={selectBookingMode} />}
        </div>
        {bookingModeChosen && <div className="clinic-create__footer">{submitButton}</div>}
      </div>

      {targetSelectModal}
    </div>
  );
}
