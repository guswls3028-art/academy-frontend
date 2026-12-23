import { useEffect, useMemo, useState } from "react";

import type { ClinicBookingRequest, ClinicSession } from "./api/clinicBooking.api";
import { isSessionFull } from "./clinicBookingPresentation";

export function useClinicSlotSelection(
  orderedSessions: ClinicSession[], sessionGroups: { date: string }[],
  myRequests: ClinicBookingRequest[], changingBooking: ClinicBookingRequest | null, requestedSession?: number,
) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSessionIds, setSelectedSessionIds] = useState<number[]>([]);
  const [rangeStartSessionId, setRangeStartSessionId] = useState<number | null>(null);
  const sessionsById = useMemo(
    () => new Map(orderedSessions.map((session) => [session.id, session])),
    [orderedSessions],
  );
  const activeRequestsBySession = useMemo(() => {
    const requests = new Map<number, ClinicBookingRequest>();
    for (const request of myRequests) {
      if (request.session != null && (request.status === "pending" || request.status === "booked")) {
        requests.set(request.session, request);
      }
    }
    return requests;
  }, [myRequests]);
  useEffect(() => {
    if (sessionGroups.length === 0) {
      setSelectedDate(null);
      return;
    }
    if (selectedDate && sessionGroups.some((group) => group.date === selectedDate)) return;
    setSelectedDate(sessionsById.get(requestedSession ?? 0)?.date ?? sessionGroups[0].date);
  }, [requestedSession, selectedDate, sessionGroups, sessionsById]);

  useEffect(() => {
    setSelectedSessionIds((current) => {
      const available = current.filter((sessionId) => {
        const session = sessionsById.get(sessionId);
        if (!session || isSessionFull(session) || session.id === changingBooking?.session) {
          return false;
        }
        return !activeRequestsBySession.has(session.id);
      });
      const policySafe = available.length > 1 && available.some((sessionId) => (
        sessionsById.get(sessionId)?.allow_multi_slot_booking !== true
      ))
        ? available.slice(0, 1)
        : available;
      return policySafe.length === current.length && policySafe.every((id, index) => id === current[index])
        ? current
        : policySafe;
    });
  }, [activeRequestsBySession, changingBooking?.session, sessionsById]);

  useEffect(() => {
    setRangeStartSessionId((current) => (
      current != null && selectedSessionIds.includes(current)
        ? current
        : selectedSessionIds[0] ?? null
    ));
  }, [selectedSessionIds]);

  return {
    selectedDate, setSelectedDate, selectedSessionIds, setSelectedSessionIds, rangeStartSessionId,
    setRangeStartSessionId, sessionsById, activeRequestsBySession,
  };
}
