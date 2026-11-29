import dayjs, { type ConfigType } from "dayjs";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);

export function formatClinicInstant(instant: ConfigType, pattern: string): string {
  return dayjs.utc(instant).add(9, "hour").format(pattern);
}

/** Convert an instant to a Korean calendar date without using the device's UTC offset or DST. */
export function clinicDate(now = dayjs(), dayOffset = 0): string {
  return formatClinicInstant(now.utc().add(dayOffset, "day"), "YYYY-MM-DD");
}

export const INVALID_CLINIC_RANGE_MESSAGE = "시작과 종료는 달라야 합니다. 24시간 미만의 운영 시간을 선택해 주세요.";

export function isInvalidClinicRange(startTime: string, endTime: string): boolean {
  return Boolean(startTime && endTime && startTime.slice(0, 5) === endTime.slice(0, 5));
}

/** Times are anchored to the operating session, not the viewer's current date. */
export function clinicTimeLabel(time: string, operatingStart: string, date?: string | null, operatingDate?: string | null): string {
  const clock = time.slice(0, 5);
  if (date && operatingDate && date !== operatingDate) return `${date} ${clock}`;
  return clock < operatingStart.slice(0, 5) ? `익일 ${clock}` : clock;
}

export function clinicBookingRangeText(booking: {
  session_date?: string | null;
  session_start_time?: string | null;
  booking_start_time?: string | null;
  booking_end_time?: string | null;
  booking_start_date?: string | null;
  booking_end_date?: string | null;
}): string {
  const start = booking.booking_start_time ?? "";
  const end = booking.booking_end_time ?? "";
  const anchor = booking.session_start_time ?? start;
  const endLabel = booking.booking_start_date && booking.booking_start_date === booking.booking_end_date
    ? end.slice(0, 5)
    : clinicTimeLabel(end, anchor, booking.booking_end_date, booking.session_date);
  return `${clinicTimeLabel(start, anchor, booking.booking_start_date, booking.session_date)}–${endLabel}`;
}

type OperatingWindow = {
  date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  end_date?: string | null;
  duration_minutes?: number | null;
};

export function isClinicWindowOpen(session: OperatingWindow, now = dayjs()): boolean {
  if (!session.date || !session.start_time) return false;
  const start = dayjs.utc(`${session.date}T${session.start_time}+09:00`);
  if (!session.end_time) return now.isBefore(start.add(session.duration_minutes ?? 0, "minute"));
  const nextDay = session.end_time.slice(0, 5) < session.start_time.slice(0, 5);
  const endDate = session.end_date ?? (nextDay ? clinicDate(start, 1) : session.date);
  return now.isBefore(dayjs(`${endDate}T${session.end_time}+09:00`));
}

export function isOngoingPreviousClinic(session: OperatingWindow, now = dayjs()): boolean {
  return session.date === clinicDate(now, -1) && isClinicWindowOpen(session, now);
}

/** A saved reservation remains visible independently of current discovery eligibility. */
export function isClinicBookingCurrent(booking: {
  session: number | null;
  session_date: string;
  session_start_time: string;
  session_end_time?: string | null;
  session_duration_minutes?: number | null;
  booking_end_date?: string | null;
  booking_end_time?: string | null;
}, now = dayjs()): boolean {
  if (booking.session == null) return booking.session_date >= clinicDate(now);
  if (booking.booking_end_date && booking.booking_end_time) {
    return now.isBefore(dayjs(`${booking.booking_end_date}T${booking.booking_end_time}+09:00`));
  }
  return isClinicWindowOpen({ date: booking.session_date, start_time: booking.session_start_time, end_time: booking.session_end_time, duration_minutes: booking.session_duration_minutes }, now);
}
