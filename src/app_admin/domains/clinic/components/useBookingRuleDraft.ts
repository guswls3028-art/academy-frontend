import { useState } from "react";

import { bookingInstant, kstInput, windowLabel, type BookingRules } from "@/shared/clinic/bookingRules";

export function useBookingRuleDraft(
  edit: BookingRules | undefined, source: BookingRules | undefined,
  targets: number[], names: Map<number, string>, capacity: number,
) {
  // Never transfer absolute dates from a copied session.
  const [opens, setOpens] = useState(() => kstInput(edit?.booking_opens_at));
  const [closes, setCloses] = useState(() => kstInput(edit?.booking_closes_at));
  const [split, setSplit] = useState(Boolean(source?.lecture_limits?.length));
  const [counts, setCounts] = useState<Record<number, number>>(() => Object.fromEntries(
    (source?.lecture_limits ?? []).map((limit) => [limit.lecture_id, limit.max_participants]),
  ));
  const limits = split ? targets.map((lecture_id) => ({
    lecture_id, max_participants: counts[lecture_id] ?? 0,
  })) : [];
  const total = limits.reduce((sum, limit) => sum + limit.max_participants, 0);
  const error = opens && closes && opens >= closes ? "접수 마감을 시작보다 늦게 정해 주세요."
    : split && !targets.length ? "대상 조건에서 강의를 고르거나 강의별 정원을 꺼 주세요."
    : split && limits.some((row) => !Number.isInteger(row.max_participants) || row.max_participants < 1)
      ? "선택한 강의마다 정원을 한 명 이상 입력해 주세요."
    : split && total !== capacity ? "강의별 정원의 합을 전체 정원과 맞춰 주세요." : "";
  const input = {
    ...(opens || edit?.booking_opens_at ? { booking_opens_at: bookingInstant(opens, edit?.booking_opens_at) } : {}),
    ...(closes || edit?.booking_closes_at ? { booking_closes_at: bookingInstant(closes, edit?.booking_closes_at) } : {}),
    ...(split || edit?.lecture_limits?.length ? { lecture_limits: limits } : {}),
  };
  function summary(rules?: BookingRules) {
    if (!rules) return "";
    const seats = rules.lecture_limits?.map((limit) =>
      (names.get(limit.lecture_id) || "대상 강의") + " " + limit.max_participants + "명");
    return [windowLabel(rules), ...(seats ?? [])].filter(Boolean).join(" · ");
  }
  return {
    input, error, summary: summary(input), previous: summary(edit),
    fields: { opens, setOpens, closes, setCloses, split, setSplit, names, limits, total, capacity, error, setCounts },
    reset: () => { setOpens(""); setCloses(""); setSplit(false); setCounts({}); },
  };
}
