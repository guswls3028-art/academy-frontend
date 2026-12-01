type ReminderParticipant = {
  session?: number | null;
  status?: string | null;
  checked_in_at?: string | null;
  checked_out_at?: string | null;
  completed_at?: string | null;
  manual_reminder_until?: string | null;
  booking_end_date?: string | null;
  booking_end_time?: string | null;
  session_date?: string | null;
  session_start_time?: string | null;
  session_duration_minutes?: number | null;
};

export function clinicReminderDeadline(row: ReminderParticipant): number {
  if (!row.session || row.status !== "booked" || row.checked_in_at || row.checked_out_at || row.completed_at) return 0;
  if (row.manual_reminder_until !== undefined) {
    return row.manual_reminder_until ? Date.parse(row.manual_reminder_until) : 0;
  }
  // Earlier responses carry the booking and session boundaries as Seoul local times.
  const sessionEnd = row.session_date && row.session_start_time && row.session_duration_minutes
    ? Date.parse(`${row.session_date}T${row.session_start_time}+09:00`) + row.session_duration_minutes * 60_000
    : undefined;
  if (row.booking_end_date && row.booking_end_time) {
    const bookingEnd = Date.parse(`${row.booking_end_date}T${row.booking_end_time}+09:00`);
    return sessionEnd === undefined ? bookingEnd : Math.min(bookingEnd, sessionEnd);
  }
  return sessionEnd ?? 0;
}
