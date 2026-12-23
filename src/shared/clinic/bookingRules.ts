export type LectureLimit = { lecture_id: number; max_participants: number };
export type LectureSeat = LectureLimit & {
  enrollment_id: number | null;
  lecture_title: string;
  remaining_capacity: number;
};

export type BookingRuleInput = {
  booking_opens_at?: string | null;
  booking_closes_at?: string | null;
  lecture_limits?: LectureLimit[];
};

export type BookingRules = BookingRuleInput & {
  updated_at?: string;
  booking_window_state?: "before" | "open" | "closed";
  lecture_availability?: LectureSeat[];
};

export function kstInput(iso?: string | null) {
  if (!iso) return "";
  const instant = Date.parse(iso);
  return Number.isFinite(instant) ? new Date(instant + 9 * 3_600_000).toISOString().slice(0, 16) : "";
}

export function bookingInstant(input: string, previous?: string | null) {
  if (!input) return null;
  return previous && kstInput(previous) === input ? previous : input + ":00+09:00";
}

export function bookingWindow(rules: BookingRules, now: number) {
  if (rules.booking_closes_at && now >= Date.parse(rules.booking_closes_at)) return "closed";
  if (rules.booking_opens_at && now < Date.parse(rules.booking_opens_at)) return "before";
  return rules.booking_opens_at || rules.booking_closes_at ? "open" : rules.booking_window_state ?? "open";
}

export function windowLabel(rules: BookingRules) {
  const when = (value: string) => kstInput(value).slice(5).replace("T", " ");
  return [
    rules.booking_opens_at && when(rules.booking_opens_at) + " 접수 시작",
    rules.booking_closes_at && when(rules.booking_closes_at) + " 접수 마감",
  ].filter(Boolean).join(" · ");
}

export function hasLectureLimits(rules?: BookingRules | null) {
  return Boolean(rules?.lecture_limits?.length || rules?.lecture_availability?.length);
}

export function selectedSeat(rules: BookingRules, enrollment?: number): LectureSeat | undefined {
  const seats = rules.lecture_availability ?? [];
  // A second enrollment always requires a deliberate choice, even if one course is full.
  const seat = seats.length === 1 && !enrollment ? seats[0] : seats.find((row) => row.enrollment_id === enrollment);
  return seat?.enrollment_id && seat.remaining_capacity > 0 ? seat : undefined;
}

export function matchSeatSlots<T extends { slots: { remaining_capacity: number; lecture_remaining?: Record<string, number> }[] }>(
  availability: T | undefined,
  lectureId: number | undefined,
): T | undefined {
  if (lectureId == null || !availability) return availability;
  return {
    ...availability,
    slots: availability.slots.map((slot) => ({
      ...slot,
      remaining_capacity: Math.min(slot.remaining_capacity, slot.lecture_remaining?.[String(lectureId)] ?? 0),
    })),
  };
}
