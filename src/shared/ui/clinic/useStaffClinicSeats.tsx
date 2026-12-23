import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { hasLectureLimits, selectedSeat, type BookingRules, type LectureSeat } from "@/shared/clinic/bookingRules";

import type { ClinicBookingAvailability } from "./ClinicActualTimePicker";
import { ClinicSeatPicker } from "./ClinicSeatPicker";

export type SeatEnrollment = { student_id: number; lecture_id: number; enrollment_id: number };
export type StaffSeatTarget = { id: number; name: string; options?: SeatEnrollment[] };
type Session = BookingRules & { id: number };
type Fetch = (id: number, studentIds: number[]) => Promise<ClinicBookingAvailability>;
type OptionMap = Map<number, LectureSeat[]>;

async function loadOptions(sessions: Session[], ids: number[], loadAvailability: Fetch) {
  let common: OptionMap | undefined;
  for (const session of sessions) {
    const options: OptionMap = new Map();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const result = await loadAvailability(session.id, ids.slice(offset, offset + 100));
      const seats = new Map(result.lecture_availability?.map((row) => [row.lecture_id, row]));
      for (const item of result.eligible_enrollments ?? []) {
        const seat = seats.get(item.lecture_id);
        if (!seat) continue;
        const key = item.student_id;
        const matching = common?.get(key)?.find((row) => row.enrollment_id === item.enrollment_id);
        if (common && !matching) continue;
        const remaining_capacity = Math.min(seat.remaining_capacity, matching?.remaining_capacity ?? Infinity);
        const rows = options.get(key) ?? [];
        rows.push({ ...seat, remaining_capacity, enrollment_id: item.enrollment_id });
        options.set(key, rows);
      }
    }
    common = options;
  }
  return common ?? new Map<number, LectureSeat[]>();
}

export function useSeatAssignment(
  enabled: boolean, targets: StaffSeatTarget[], options: OptionMap | undefined, scope: string,
  clearTimes?: () => void,
) {
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const counts = new Map<number, number>();
  const enrollmentIds: number[] = [];
  let overbooked = "";
  const fields = enabled && options && targets.map(({ id, name }) => {
    const key = scope + "/" + id;
    const rules = { lecture_availability: options.get(id) ?? [] };
    const seat = selectedSeat(rules, chosen[key]);
    if (seat?.enrollment_id) {
      enrollmentIds.push(seat.enrollment_id);
      const count = (counts.get(seat.lecture_id) ?? 0) + 1;
      counts.set(seat.lecture_id, count);
      if (count > seat.remaining_capacity) overbooked = seat.lecture_title + "의 남은 자리가 부족합니다.";
    }
    return (
      <ClinicSeatPicker key={key} rules={rules} label={name} value={chosen[key]} onChange={(value) => {
        setChosen((prev) => ({ ...prev, [key]: value }));
        clearTimes?.();
      }} />
    );
  });
  return {
    fields: <>{fields}{overbooked && <p role="alert">{overbooked}</p>}</>,
    missing: enabled && (!!overbooked || enrollmentIds.length !== targets.length || !targets.length),
    enrollmentIds: enabled ? enrollmentIds : undefined,
    counts, reset: () => setChosen({}),
  };
}

export function useStaffClinicSeats(
  sessions: Session[], targets: StaffSeatTarget[], loadAvailability: Fetch, clearTimes: () => void,
) {
  const limited = sessions.filter(hasLectureLimits);
  const ids = targets.map((row) => row.id);
  const scope = limited.map((row) => row.id).join(",");
  const enabled = !!limited.length;
  const queryKey = ["clinic", "availability", "staff-seats", scope, ids] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => loadOptions(limited, ids, loadAvailability),
    enabled: enabled && ids.length > 0,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const assignment = useSeatAssignment(enabled, targets, query.data, scope, clearTimes);
  const missing = assignment.missing || (enabled && (query.isFetching || query.isError));
  return {
    ...assignment, missing, refresh: () => enabled && void query.refetch(),
    fields: enabled && ids.length > 0 && (
      <div>
        {query.isError ? (
          <p role="alert">수강 목록을 불러오지 못했습니다. <button type="button" onClick={() => void query.refetch()}>다시 불러오기</button></p>
        ) : query.isFetching ? <p role="status">수강과 남은 자리를 확인하고 있습니다.</p> : <>
          {limited.length > 1 && <p>모든 회차에 공통으로 배정할 수 있는 강의입니다. 강의가 다르면 한 회차씩 추가해 주세요.</p>}
          {assignment.fields}
        </>}
      </div>
    ),
    available: (data?: ClinicBookingAvailability) => {
      if (!enabled || !data) return data;
      return {
        ...data,
        slots: data.slots.map((slot) => {
          const fits = !missing && [...assignment.counts].every(([lecture, count]) =>
            (slot.lecture_remaining?.[String(lecture)] ?? 0) >= count);
          return fits ? slot : { ...slot, remaining_capacity: 0 };
        }),
      };
    },
  };
}
