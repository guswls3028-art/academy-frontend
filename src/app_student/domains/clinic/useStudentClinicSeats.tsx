import { useEffect, useState } from "react";

import { hasLectureLimits, matchSeatSlots, selectedSeat } from "@/shared/clinic/bookingRules";
import { ClinicSeatPicker } from "@/shared/ui/clinic/ClinicSeatPicker";

import type { ClinicAvailability, ClinicSession } from "./api/clinicBooking.api";

export function useBookingInstant(sessions: ClinicSession[], clock: number) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    let next = Infinity;
    for (const session of sessions) {
      for (const value of [session.booking_opens_at, session.booking_closes_at]) {
        const time = value && Date.parse(value);
        if (time && time > now && time < next) next = time;
      }
    }
    if (next === Infinity || next - now > 60_000) return;
    const timer = window.setTimeout(() => setTick(Date.now()), next - now + 1);
    return () => window.clearTimeout(timer);
  }, [sessions, clock, tick]);
  return Math.max(clock, tick);
}

export function useStudentClinicSeats(
  sessions: ClinicSession[], availability: ClinicAvailability | undefined, clearTimes: () => void,
) {
  const [enrollments, setEnrollments] = useState<Record<number, number>>({});
  const selected: Record<number, number> = {};
  let missing = false;
  let lectureId: number | undefined;
  const fields = sessions.map((session) => {
    const rules = sessions.length === 1 && availability?.lecture_availability ? availability : session;
    if (!hasLectureLimits(rules)) return null;
    const seat = selectedSeat(rules, enrollments[session.id]);
    if (seat?.enrollment_id) selected[session.id] = seat.enrollment_id;
    else missing = true;
    lectureId = seat?.lecture_id;
    return (
      <ClinicSeatPicker key={session.id} rules={rules} value={enrollments[session.id]}
        label={session.start_time.slice(0, 5) + (session.booking_mode === "time_range" ? " 시작 · 구간별 최대" : " 시작")}
        onChange={(id) => {
          setEnrollments((prev) => ({ ...prev, [session.id]: id }));
          clearTimes();
        }} />
    );
  });
  return {
    fields, missing, reset: () => setEnrollments({}),
    payload: Object.keys(selected).length ? selected : undefined,
    availability: matchSeatSlots(availability, missing ? -1 : lectureId),
  };
}
