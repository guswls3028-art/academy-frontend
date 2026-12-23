/* eslint-disable no-restricted-syntax */
// PATH: src/app_teacher/domains/clinic/components/AddParticipantSheet.tsx
// 클리닉 세션 참가자 추가 — 학생 검색 + 다중 선택 + 일괄 등록
// PC ClinicCreatePanel + ClinicTargetSelectModal 의 모바일 단순화 버전 (student 모드만).
import { useEffect, useMemo, useRef, useState } from "react";
import { useStaffClinicSeats } from "@/shared/ui/clinic/useStaffClinicSeats";
import { ICON } from "@/shared/ui/ds";
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ClientStudent } from "@/shared/api/contracts/students";
import { fetchStudents } from "@teacher/domains/students/api";
import {
  createClinicParticipantsBulk,
  fetchClinicAvailability,
  type TeacherClinicSession,
} from "../api";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import { Search, Check } from "@teacher/shared/ui/Icons";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import { extractApiError } from "@/shared/utils/extractApiError";
import { teacherClinicQueryKeys } from "../queryKeys";
import { ClinicActualTimePicker } from "@/shared/ui/clinic/ClinicActualTimePicker";
import styles from "./AddParticipantSheet.module.css";
interface Props {
  open: boolean;
  onClose: () => void;
  sessionId: number;
  availableSessions: TeacherClinicSession[];
  alreadyParticipantStudentIds: number[];
}

function hhmm(value?: string | null): string {
  return value?.slice(0, 5) || "시간 미정";
}

function toMinutes(value?: string | null): number {
  const [hour, minute] = hhmm(value).split(":").map(Number);
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : 0;
}

function sessionEndMinutes(session: TeacherClinicSession): number {
  if (session.end_time) return toMinutes(session.end_time);
  return toMinutes(session.start_time) + (session.duration_minutes ?? 0);
}

function isFull(session: TeacherClinicSession): boolean {
  return session.is_full === true || (
    session.max_participants != null
    && (session.booked_count ?? session.participant_count ?? 0) >= session.max_participants
  );
}

export default function AddParticipantSheet({
  open,
  onClose,
  sessionId,
  availableSessions,
  alreadyParticipantStudentIds,
}: Props) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [settledSearch, setSettledSearch] = useState("");
  const [selected, setSelected] = useState<ClientStudent[]>([]);
  const [selectedSessionIds, setSelectedSessionIds] = useState<number[]>([sessionId]);
  const [bookingStart, setBookingStart] = useState("");
  const [bookingEnd, setBookingEnd] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef(false);

  const sessions = useMemo(() => {
    const initial = availableSessions.find((session) => session.id === sessionId);
    if (initial?.booking_mode === "time_range") return [initial];
    return availableSessions
      .filter((session) => session.date === initial?.date)
      .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));
  }, [availableSessions, sessionId]);

  const selectedSessions = sessions.filter((session) => selectedSessionIds.includes(session.id));
  const firstSelected = selectedSessions[0];
  const isTimeRange = firstSelected?.booking_mode === "time_range";
  const lastSelected = selectedSessions[selectedSessions.length - 1];
  const selectedSessionsAllowMultiple = selectedSessions.every(
    (session) => session.allow_multi_slot_booking === true,
  );
  const selectedRange = firstSelected && lastSelected
    ? `${hhmm(firstSelected.start_time)}–${hhmm(lastSelected.end_time ?? lastSelected.start_time)}`
    : "시간대를 선택하세요";

  const selectThrough = (targetSession: TeacherClinicSession) => {
    const anchorIndex = sessions.findIndex((session) => session.id === sessionId);
    const targetIndex = sessions.findIndex((session) => session.id === targetSession.id);
    if (anchorIndex < 0 || targetIndex < 0) return;
    const startIndex = Math.min(anchorIndex, targetIndex);
    const endIndex = Math.max(anchorIndex, targetIndex);
    const range = sessions.slice(startIndex, endIndex + 1);
    const isContinuous = range.every((session, index) => (
      index === 0 || sessionEndMinutes(range[index - 1]) === toMinutes(session.start_time)
    ));
    if (!isContinuous) {
      teacherToast.info("이어진 시간대만 함께 선택할 수 있습니다.");
      return;
    }
    if (range.some((session) => session.allow_multi_slot_booking !== true)) {
      teacherToast.info("여러 시간대 예약을 허용한 일정끼리만 선택할 수 있습니다.");
      return;
    }
    if (range.some((session) => session.id !== sessionId && isFull(session))) {
      teacherToast.info("정원이 남아 있는 시간대만 함께 선택할 수 있습니다.");
      return;
    }
    setSelectedSessionIds(range.map((session) => session.id));
  };

  useEffect(() => {
    if (!open) return;
    setSelectedSessionIds([sessionId]);
    setSelected([]);
    setSearch("");
    setSettledSearch("");
    setBookingStart("");
    setBookingEnd("");
  }, [open, sessionId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setSettledSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [open, search]);
  const searchPending = search.trim() !== settledSearch;

  const studentsQ = useInfiniteQuery({
    queryKey: teacherClinicQueryKeys.addStudentPages(settledSearch),
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const result = await fetchStudents({ search: settledSearch || undefined, page: pageParam, page_size: 50 }, signal);
      if (result.data.length < Math.min(50, Math.max(0, result.count - (pageParam - 1) * 50))) {
        throw new Error("학생 목록의 일부를 확인하지 못했습니다. 다시 조회해 주세요.");
      }
      return result;
    },
    getNextPageParam: (last, _pages, page) => page * 50 < last.count ? page + 1 : undefined,
    enabled: open && !searchPending,
    retry: 0,
  });
  const availabilityQ = useQuery({
    queryKey: teacherClinicQueryKeys.availability(sessionId),
    queryFn: () => fetchClinicAvailability(sessionId),
    enabled: open && isTimeRange,
    retry: 0,
  });

  const students = useMemo(() => {
    const registered = new Set(alreadyParticipantStudentIds);
    const unique = new Map(studentsQ.data?.pages.flatMap((page) => page.data).map((student) => [student.id, student]));
    return [...unique.values()].filter((student) => !registered.has(student.id));
  }, [studentsQ.data, alreadyParticipantStudentIds]);
  const selectedIds = useMemo(() => new Set(selected.map((student) => student.id)), [selected]);

  const seats = useStaffClinicSeats(
    open ? selectedSessions : [], selected, fetchClinicAvailability,
    () => { setBookingStart(""); setBookingEnd(""); },
  );
  const mutation = useMutation({
    mutationFn: () => createClinicParticipantsBulk({
      session_ids: selectedSessionIds,
      ...(seats.enrollmentIds
        ? { enrollment_ids: seats.enrollmentIds }
        : { student_ids: selected.map((student) => student.id) }),
      ...(isTimeRange ? {
        booking_start_time: bookingStart,
        booking_end_time: bookingEnd,
      } : {}),
    }),
    onSuccess: () => {
      selectedSessionIds.forEach((selectedSessionId) => {
        qc.invalidateQueries({
          queryKey: teacherClinicQueryKeys.participants(selectedSessionId),
        });
      });
      qc.invalidateQueries({ queryKey: teacherClinicQueryKeys.sessions });
      teacherToast.success(
        selectedSessionIds.length > 1
          ? `${selected.length}명이 ${selectedSessionIds.length}개 시간대에 추가되었습니다.`
          : `${selected.length}명이 클리닉에 추가되었습니다.`,
      );
      setSelected([]);
      setSelectedSessionIds([sessionId]);
      setSearch("");
      onClose();
    },
    onError: (e) => {
      seats.refresh();
      if (isTimeRange) void availabilityQ.refetch();
      teacherToast.error(extractApiError(e, "학생 추가에 실패했습니다."));
    },
    onSettled: () => { submitRef.current = false; },
  });

  const resetMutation = mutation.reset;
  useEffect(() => {
    if (open) resetMutation();
  }, [open, sessionId, resetMutation]);

  const toggle = (student: ClientStudent) => {
    setSelected((prev) => (prev.some((item) => item.id === student.id) ? prev.filter((item) => item.id !== student.id) : [...prev, student]));
  };

  return (
    <BottomSheet open={open} onClose={() => { if (!mutation.isPending) onClose(); }} title="학생 추가" initialFocusRef={searchInputRef}>
      <fieldset disabled={mutation.isPending} className={`flex flex-col gap-2 ${styles.fields}`}>
        <div
          className="flex flex-col gap-2"
          style={{
            padding: "var(--tc-space-3)",
            border: "1px solid var(--tc-border)",
            borderRadius: "var(--tc-radius)",
            background: "var(--tc-surface-soft)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold" style={{ color: "var(--tc-text)" }}>
              {isTimeRange ? "운영 시간" : "추가할 시간대"}
            </span>
            {!isTimeRange && <span className="text-[11px]" style={{ color: "var(--tc-text-muted)" }}>
              허용된 일정끼리 여러 개 선택
            </span>}
          </div>
          {!isTimeRange && <div className="flex flex-wrap gap-1.5">
            {sessions.map((session) => {
              const checked = selectedSessionIds.includes(session.id);
              const fixed = session.id === sessionId;
              const full = isFull(session);
              const policyBlocked = !checked && (
                session.allow_multi_slot_booking !== true || !selectedSessionsAllowMultiple
              );
              return (
                <button
                  key={session.id}
                  type="button"
                  aria-pressed={checked}
                  disabled={fixed || full || policyBlocked}
                  onClick={() => selectThrough(session)}
                  className={`text-xs font-bold cursor-pointer disabled:cursor-not-allowed ${styles.timeButton}`}
                  style={{
                    padding: "7px 9px",
                    border: checked ? "1px solid var(--tc-primary)" : "1px solid var(--tc-border)",
                    borderRadius: "999px",
                    background: checked ? "var(--tc-primary)" : "var(--tc-surface)",
                    color: checked ? "var(--tc-primary-contrast)" : "var(--tc-text-muted)",
                    opacity: full && !checked ? 0.45 : 1,
                  }}
                >
                  {hhmm(session.start_time)}–{hhmm(session.end_time ?? session.start_time)}
                  {session.allow_multi_slot_booking === true ? " · 여러 시간대" : " · 한 타임"}
                </button>
              );
            })}
          </div>}
          <section
            role="region"
            aria-label="선택한 클리닉 시간"
            className="flex items-end justify-between gap-2"
          >
            <strong
              className="text-xl"
              style={{ color: "var(--tc-text)", fontVariantNumeric: "tabular-nums" }}
            >
              {selectedRange}
            </strong>
            {!isTimeRange && <span className="text-[11px] font-bold" style={{ color: "var(--tc-primary)" }}>
              {selectedSessionIds.length}개 시간대
            </span>}
          </section>
          {seats.fields}
          {isTimeRange && (
            <ClinicActualTimePicker
              availability={seats.available(availabilityQ.data)}
              loading={availabilityQ.isLoading}
              error={availabilityQ.isError}
              bookingStart={bookingStart}
              bookingEnd={bookingEnd}
              onBookingStartChange={setBookingStart}
              onBookingEndChange={setBookingEnd}
              onRetry={() => void availabilityQ.refetch()}
              tone="teacher"
              selectionCount={selected.length > 0 ? selected.length : undefined}
            />
          )}
        </div>

        {/* Search */}
        <div className={`flex items-center gap-2 ${styles.search}`} style={{ padding: "0 0 var(--tc-space-2)", borderBottom: "1px solid var(--tc-border-subtle)" }}>
          <Search size={ICON.sm} style={{ color: "var(--tc-text-muted)" }} />
          <input ref={searchInputRef} type="search" aria-label="학생 이름 또는 전화번호 검색" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="학생 이름/전화 검색"
            className="flex-1 text-sm"
            style={{ border: "none", background: "transparent", color: "var(--tc-text)", outline: "none" }} />
        </div>

        {selected.length > 0 && <section className={styles.selection} aria-label="선택한 학생">
          <p aria-live="polite">선택한 학생 {selected.length}명</p>
          <div>{selected.map((student) => <button key={student.id} type="button" onClick={() => toggle(student)} aria-label={`${student.name} 선택 해제`}>
            {student.name}<span aria-hidden>×</span>
          </button>)}</div>
        </section>}

        {/* Student list */}
        <div style={{ maxHeight: 320, overflowY: "auto" }}>
          {searchPending || studentsQ.isLoading ? (
            <div
              role="status"
              className="text-sm text-center py-4"
              style={{ color: "var(--tc-text-muted)" }}
            >
              {searchPending ? "학생 검색 중…" : "학생 목록을 불러오는 중..."}
            </div>
          ) : studentsQ.isError && !studentsQ.data ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-2 text-sm text-center py-4"
              style={{ color: "var(--tc-text-muted)" }}
            >
              <span>학생 목록을 불러오지 못했습니다</span>
              <button
                type="button"
                onClick={() => void studentsQ.refetch()}
                className={`text-xs font-bold cursor-pointer ${styles.retryButton}`}
                style={{
                  padding: "7px 12px",
                  border: "1px solid var(--tc-border-strong)",
                  borderRadius: "var(--tc-radius-sm)",
                  background: "var(--tc-surface)",
                  color: "var(--tc-text)",
                }}
              >
                다시 시도
              </button>
            </div>
          ) : students.length === 0 ? (
            <div className="text-sm text-center py-4" style={{ color: "var(--tc-text-muted)" }}>
              {studentsQ.hasNextPage
                ? "현재 목록의 학생은 이미 등록되어 있습니다. 학생 더 보기로 계속 확인해 주세요."
                : search ? "검색 결과 없음" : "추가 가능한 학생이 없습니다"}
            </div>
          ) : (
            students.map((s) => {
              const checked = selectedIds.has(s.id);
              return (
                <button key={s.id} type="button" aria-pressed={checked} onClick={() => toggle(s)}
                  className={`flex items-center gap-2 w-full text-left cursor-pointer ${styles.studentRow}`}
                  style={{ padding: "8px 4px", background: "none", border: "none", borderBottom: "1px solid var(--tc-border-subtle)" }}>
                  <span className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                    style={{ border: checked ? "none" : "1.5px solid var(--tc-border-strong)", background: checked ? "var(--tc-primary)" : "transparent" }}>
                    {checked && <Check size={ICON.xs} style={{ color: "#fff" }} />}
                  </span>
                  <span className="text-sm font-medium" style={{ color: "var(--tc-text)" }}>{s.name}</span>
                  <span className="text-[11px] ml-auto" style={{ color: "var(--tc-text-muted)" }}>
                    {s.grade ? `${s.grade}학년` : ""} {s.school || ""}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {!searchPending && studentsQ.isError && studentsQ.data && <div role="alert" className={styles.error}>
          학생 목록을 더 불러오지 못했습니다. 선택한 학생은 유지됩니다.
          <button type="button" disabled={studentsQ.isFetching} onClick={() => void (studentsQ.isFetchNextPageError ? studentsQ.fetchNextPage() : studentsQ.refetch())}>다시 시도</button>
        </div>}
        {!searchPending && studentsQ.hasNextPage && !studentsQ.isError && <button type="button" className={styles.moreButton} disabled={studentsQ.isFetching} onClick={() => void studentsQ.fetchNextPage()}>
          {studentsQ.isFetchingNextPage ? "불러오는 중…" : "학생 더 보기"}
        </button>}
        {mutation.isError && <div role="alert" className={styles.error}>{extractApiError(mutation.error, "학생 추가에 실패했습니다. 선택을 확인하고 다시 추가해 주세요.")}</div>}
        {selected.length === 0 && <p className={styles.hint}>추가할 학생을 선택해 주세요. 검색어를 바꿔도 선택은 유지됩니다.</p>}

        {/* Submit */}
        <button type="button" onClick={() => { if (submitRef.current) return; submitRef.current = true; mutation.mutate(); }} disabled={seats.missing || selected.length === 0 || selectedSessionIds.length === 0 || mutation.isPending || (isTimeRange && (!bookingStart || !bookingEnd || availabilityQ.isLoading || availabilityQ.isError))}
          className="w-full text-sm font-bold cursor-pointer mt-1"
          style={{ padding: "12px", borderRadius: "var(--tc-radius)", border: "none", background: selected.length > 0 ? "var(--tc-primary)" : "var(--tc-surface-soft)", color: selected.length > 0 ? "var(--tc-primary-contrast)" : "var(--tc-text-muted)" }}>
          {mutation.isPending
            ? "추가 중..."
            : selectedSessionIds.length > 1
              ? `${selected.length}명을 ${selectedSessionIds.length}개 시간대에 추가`
              : `${selected.length}명 추가`}
        </button>
      </fieldset>
    </BottomSheet>
  );
}
