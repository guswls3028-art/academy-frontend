import { useEffect, useMemo, type ReactNode, type RefObject } from "react";

import { minutesToHHmm } from "@/shared/ui/time/timeFormat";

import { clinicTimeLabel } from "./clinicTimeRange";

import styles from "./ClinicActualTimePicker.module.css";

import type { BookingRules } from "@/shared/clinic/bookingRules";

export type ClinicBookingAvailability = BookingRules & {
  eligible_enrollments?: { student_id: number; lecture_id: number; enrollment_id: number }[];
  interval_minutes: 30 | 60;
  max_stay_minutes: number;
  window: { start_time: string; end_time: string; start_date?: string; end_date?: string };
  slots: Array<{ start_time: string; end_time: string; start_date?: string; end_date?: string; remaining_capacity: number; lecture_remaining?: Record<string, number>; canEndHere?: boolean }>;
};

const EMPTY_SLOTS: ClinicBookingAvailability["slots"] = [];

type Props = {
  availability?: ClinicBookingAvailability;
  loading: boolean;
  error: boolean;
  bookingStart: string;
  bookingEnd: string;
  onBookingStartChange: (value: string) => void;
  onBookingEndChange: (value: string) => void;
  onRetry: () => void;
  tone: "student" | "admin" | "teacher";
  selectionCount?: number;
  startRestriction?: (slot: ClinicBookingAvailability["slots"][number]) => { blocked: boolean; pending: boolean } | null;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

type EmptySessionAvailability = {
  startTime: string;
  endTime: string;
  intervalMinutes: 30 | 60;
  maxStayMinutes: number;
  capacity: number;
};

type EmptySessionProps = Omit<Props, "availability" | "loading" | "error" | "onRetry"> & {
  session: EmptySessionAvailability;
  invalidFallback: ReactNode;
};

function timeToMinutes(value: string | undefined): number | null {
  if (!value) return null;
  const [hours, minutes] = value.slice(0, 5).split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

function buildEmptyClinicAvailability({
  startTime,
  endTime,
  intervalMinutes,
  maxStayMinutes,
  capacity,
}: {
  startTime: string;
  endTime: string;
  intervalMinutes: 30 | 60;
  maxStayMinutes: number;
  capacity: number;
}): ClinicBookingAvailability | undefined {
  const startMinutes = timeToMinutes(startTime);
  const parsedEndMinutes = timeToMinutes(endTime);
  if (startMinutes == null || parsedEndMinutes == null) return undefined;
  const endMinutes = parsedEndMinutes < startMinutes ? parsedEndMinutes + 24 * 60 : parsedEndMinutes;
  if (endMinutes <= startMinutes || (endMinutes - startMinutes) % intervalMinutes !== 0) {
    return undefined;
  }

  return {
    interval_minutes: intervalMinutes,
    max_stay_minutes: maxStayMinutes,
    window: { start_time: startTime, end_time: endTime },
    slots: Array.from(
      { length: (endMinutes - startMinutes) / intervalMinutes },
      (_, index) => {
        const slotStart = startMinutes + index * intervalMinutes;
        return {
          start_time: minutesToHHmm(slotStart),
          end_time: minutesToHHmm(slotStart + intervalMinutes),
          remaining_capacity: capacity,
        };
      },
    ),
  };
}

export function ClinicEmptySessionTimePicker({
  session,
  invalidFallback,
  ...pickerProps
}: EmptySessionProps) {
  const { capacity, endTime, intervalMinutes, maxStayMinutes, startTime } = session;
  const availability = useMemo(
    () => buildEmptyClinicAvailability({ capacity, endTime, intervalMinutes, maxStayMinutes, startTime }),
    [capacity, endTime, intervalMinutes, maxStayMinutes, startTime],
  );

  if (!availability) return invalidFallback;

  return (
    <ClinicActualTimePicker
      {...pickerProps}
      availability={availability}
      loading={false}
      error={false}
      onRetry={() => undefined}
    />
  );
}

function durationText(startTime: string, endTime: string): string {
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start == null || end == null) return "";
  const minutes = end < start ? 24 * 60 + end - start : Math.max(end - start, 0);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours > 0
    ? `${hours}시간${remainder > 0 ? ` ${remainder}분` : ""}`
    : `${minutes}분`;
}

export function ClinicActualTimePicker({
  availability,
  loading,
  error,
  bookingStart,
  bookingEnd,
  onBookingStartChange,
  onBookingEndChange,
  onRetry,
  tone,
  selectionCount,
  startRestriction,
  headingRef,
}: Props) {
  const allSlots = availability?.slots ?? EMPTY_SLOTS;
  const requiredCapacity = Math.max(selectionCount ?? 1, 1);
  const hasRequiredCapacity = (remainingCapacity: number) => remainingCapacity >= requiredCapacity;
  const bookingStartIndex = allSlots.findIndex((slot) => slot.start_time === bookingStart);
  const intervalMinutes = availability?.interval_minutes ?? 60;
  const maxSlots = Math.floor((availability?.max_stay_minutes ?? 0) / intervalMinutes);
  const canStartAt = (index: number) => {
    for (const slot of allSlots.slice(index, index + maxSlots)) {
      if (!hasRequiredCapacity(slot.remaining_capacity)) return false;
      if (slot.canEndHere !== false) return true;
    }
    return false;
  };
  const startAvailable = allSlots.map((_slot, index) => canStartAt(index));
  const endSlots = bookingStartIndex < 0 ? [] : allSlots.filter((_slot, index) => (
    index >= bookingStartIndex
    && index - bookingStartIndex < maxSlots && _slot.canEndHere !== false
  ));
  const hasSlots = (availability?.slots.length ?? 0) > 0;
  const unavailable = !loading && !error && !startAvailable.includes(true);
  const bookingEndIndex = bookingStartIndex < 0
    ? -1
    : allSlots.findIndex((slot, index) => index >= bookingStartIndex && slot.end_time === bookingEnd);
  const selectedRangeHasCapacity = bookingStartIndex >= 0 && bookingEndIndex >= bookingStartIndex
    && bookingEndIndex - bookingStartIndex < maxSlots && allSlots[bookingEndIndex].canEndHere !== false
    && allSlots.slice(bookingStartIndex, bookingEndIndex + 1)
      .every((candidate) => hasRequiredCapacity(candidate.remaining_capacity));

  const selectedStartAvailable = startAvailable[bookingStartIndex] === true
    && !startRestriction?.(allSlots[bookingStartIndex])?.blocked;
  useEffect(() => {
    if (!bookingStart) return;
    if (!selectedStartAvailable) {
      onBookingStartChange("");
      onBookingEndChange("");
      return;
    }
    if (bookingEnd && !selectedRangeHasCapacity) onBookingEndChange("");
  }, [
    bookingEnd,
    bookingStart,
    onBookingEndChange,
    onBookingStartChange,
    selectedStartAvailable,
    selectedRangeHasCapacity,
  ]);
  const selectedRailStyle = bookingStartIndex >= 0 && bookingEndIndex >= bookingStartIndex
    ? {
        left: `${(bookingStartIndex / allSlots.length) * 100}%`,
        width: `${((bookingEndIndex - bookingStartIndex + 1) / allSlots.length) * 100}%`,
      }
    : undefined;
  const timeLabel = (time: string, date?: string) => clinicTimeLabel(time, availability?.window.start_time ?? "", date, availability?.window.start_date);
  const windowText = availability
    ? `${availability.window.start_time.slice(0, 5)}–${timeLabel(availability.window.end_time, availability.window.end_date)}`
    : "확인 중";

  return (
    <section className={`${styles.picker} ${styles[tone]}`} aria-label="실제 예약 시간">
      <h3 ref={headingRef} tabIndex={-1} className={styles.heading}>실제 이용 시간 선택</h3>
      <div className={styles.operatingInfo}>
        <span>운영 시간</span>
        <strong>{windowText}</strong>
        <small>{loading
          ? "예약 가능한 시간을 확인하고 있어요"
          : `${availability?.interval_minutes ?? 60}분 간격 · 최대 ${availability?.max_stay_minutes ?? 240}분`}</small>
      </div>
      {loading ? (
        <div className={styles.state} role="status">
          <span className={styles.spinner} aria-hidden />
          예약 가능한 시간을 확인하고 있어요.
        </div>
      ) : error ? (
        <div className={styles.state} role="alert">
          <strong>시간 정보를 불러오지 못했습니다.</strong>
          <span>연결을 확인한 뒤 다시 불러와 주세요.</span>
          <button type="button" onClick={onRetry}>다시 확인</button>
        </div>
      ) : unavailable ? (
        <div className={styles.state} role="status">
          <strong>{hasSlots
            ? requiredCapacity > 1
              ? `${requiredCapacity}명을 함께 예약할 수 있는 시간이 없습니다.`
              : "예약 가능한 시간이 모두 마감되었습니다."
            : "이 날짜는 예약 가능한 시간이 없습니다."}</strong>
          <span>{hasSlots ? "선택 인원을 줄이거나 다른 날짜를 선택해 주세요." : "휴무일이거나 아직 예약 시간이 열리지 않았습니다."}</span>
        </div>
      ) : (
        <>
          <div
            className={styles.rail}
            role="img"
            aria-label={bookingStart && bookingEnd
              ? `운영 시간 ${availability?.window.start_time}부터 ${availability?.window.end_time}, 선택 ${bookingStart}부터 ${bookingEnd}`
              : `운영 시간 ${availability?.window.start_time}부터 ${availability?.window.end_time}`}
          >
            <div className={styles.railLabels} aria-hidden>
              <span>{availability?.window.start_time}</span>
              <strong>{bookingStart && bookingEnd ? `${timeLabel(bookingStart)}–${timeLabel(bookingEnd)}` : "시작·종료를 선택하세요"}</strong>
              <span>{availability && timeLabel(availability.window.end_time, availability.window.end_date)}</span>
            </div>
            <div className={styles.railTrack} aria-hidden>
              {selectedRailStyle && (
                <span className={styles.railSelection} data-testid="clinic-time-range-selection" style={selectedRailStyle} />
              )}
              {allSlots.map((slot) => (
                <i key={slot.start_time} className={hasRequiredCapacity(slot.remaining_capacity) ? "" : styles.railClosed} />
              ))}
            </div>
            <small aria-hidden>선택한 구간이 파란 막대로 이어져 표시됩니다.</small>
          </div>
          <fieldset className={styles.step}>
            <legend><span>1</span> 시작 시간</legend>
            <div className={styles.slotGrid}>
              {allSlots.map((slot, index) => {
                const hasCapacity = hasRequiredCapacity(slot.remaining_capacity);
                const ended = hasCapacity && !startAvailable[index];
                const cutoff = startRestriction?.(slot);
                let status: string | null = null;
                if (cutoff?.blocked) status = "신청 마감";
                else if (ended) status = "마감";
                else if (cutoff?.pending && hasCapacity) status = "승인 대기 신청";
                const capacityText = hasCapacity
                  ? `잔여 ${slot.remaining_capacity}자리`
                  : `${requiredCapacity}명 선택에는 잔여 ${slot.remaining_capacity}자리로 부족`;
                const startDescription = ended && !cutoff?.blocked
                  ? "선택 가능한 종료 시간 없음"
                  : status ?? capacityText;
                return (
                  <button
                    key={slot.start_time}
                    type="button"
                    className={bookingStart === slot.start_time ? styles.selected : ""}
                    aria-pressed={bookingStart === slot.start_time}
                    aria-label={`${timeLabel(slot.start_time, slot.start_date)} 시작, ${startDescription}`}
                    disabled={!startAvailable[index] || cutoff?.blocked}
                    onClick={() => {
                      onBookingStartChange(slot.start_time);
                      onBookingEndChange("");
                    }}
                  >
                    <strong>{timeLabel(slot.start_time, slot.start_date)}</strong>
                    <small>{status ?? (hasCapacity ? `잔여 ${slot.remaining_capacity}자리` : `${requiredCapacity}명 선택에는 부족`)}</small>
                  </button>
                );
              })}
            </div>
          </fieldset>
          {bookingStart && (
            <fieldset className={styles.step}>
              <legend><span>2</span> 종료 시간</legend>
              <div className={styles.slotGrid}>
                {endSlots.map((slot) => {
                  const duration = durationText(bookingStart, slot.end_time);
                  const slotIndex = allSlots.indexOf(slot);
                  const hasCapacity = allSlots.slice(bookingStartIndex, slotIndex + 1)
                    .every((candidate) => hasRequiredCapacity(candidate.remaining_capacity));
                  return (
                    <button
                      key={slot.end_time}
                      type="button"
                      className={bookingEnd === slot.end_time ? styles.selected : ""}
                      aria-pressed={bookingEnd === slot.end_time}
                      aria-label={hasCapacity
                        ? `${timeLabel(slot.end_time, slot.end_date)} 종료, 총 ${duration}`
                        : `${timeLabel(slot.end_time, slot.end_date)} 종료, ${requiredCapacity}명 선택에는 구간 잔여가 부족`}
                      disabled={!hasCapacity}
                      onClick={() => onBookingEndChange(slot.end_time)}
                    >
                      <strong>{timeLabel(slot.end_time, slot.end_date)}</strong>
                      <small>{hasCapacity ? `총 ${duration}` : `${requiredCapacity}명 선택에는 부족`}</small>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
        </>
      )}
      {selectionCount != null && bookingStart && bookingEnd && (
        <p className={styles.commonRange} role="status">
          {selectionCount}명에게 같은 {timeLabel(bookingStart)}–{timeLabel(bookingEnd)} 구간을 적용합니다.
        </p>
      )}
    </section>
  );
}
