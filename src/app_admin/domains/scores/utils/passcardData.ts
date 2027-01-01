import { fetchSession } from "@/shared/api/contracts/sessions";
import { fetchSessionScores, type SessionScoreRow } from "@/shared/api/contracts/sessionScores";
import { fetchSessionEnrollments } from "@/shared/api/contracts/sessionEnrollments";
import { fetchLectureEnrollmentPages } from "@/shared/api/contracts/enrollments";
import { fetchClinicSessionPages } from "@/shared/clinic/fetchClinicSessionPages";
import { clinicCutoffForStart, clinicSessionCutoff, type CutoffSession } from "@/shared/clinic/bookingCutoff";
import { matchSeatSlots } from "@/shared/clinic/bookingRules";
import { fetchClinicParticipants, type ClinicParticipant } from "@admin/domains/clinic/api/clinicParticipants.api";
import { fetchClinicAvailability } from "@admin/domains/clinic/api/clinicSessions.api";
import { getSessionScoresTableVerdict, isHomeworkReviewComplete } from "./sessionScoreRowVerdict";
import type { PasscardDocument, PasscardRow, PasscardSlot } from "./passcardPrint";

type Schedule = CutoffSession & {
  id: number;
  location: string;
  target_grade: number | null;
  target_school_type: string | null;
  target_lecture_ids: number[];
  is_full: boolean;
};
type Student = { id: number; grade?: number | null; school_type?: string | null };
type Enrollment = { id: number; student: Student };
type Candidate = { student: Student; row: PasscardRow; highlighted?: boolean };

function koreaDate(now: number) {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
}

function statusFor(score?: SessionScoreRow): PasscardRow["status"] {
  if (!score || score.attendance_status === "ABSENT" || score.exam_not_submitted_count
    || (!score.exams.length && !score.homeworks.length)) return "review";
  const incomplete = score.exams.some(({ block }) => block.score == null || block.lock_reason === "GRADING"
    || block.meta?.status === "NOT_SUBMITTED" || block.meta?.status === "OMR_REVIEW_REQUIRED"
    || block.meta?.manual_review_required || block.is_provisional || block.grading_status || block.grading_pending_reason)
    || score.homeworks.some(({ block }) => !isHomeworkReviewComplete(block)
      && (block.lock_reason === "GRADING" || block.is_provisional || block.meta?.manual_review_required
        || (block.score == null && block.submission_state !== "needs_submission")));
  if (incomplete) return "review";
  const verdict = getSessionScoresTableVerdict(score);
  if (verdict === "clinic_target") return "required";
  return verdict === "pass" && !score.clinic_required ? "passed" : "review";
}

function instant(date: string, time: string) {
  const ms = Date.parse(date + "T" + time.slice(0, 5) + ":00+09:00");
  if (!Number.isFinite(ms)) throw new Error("클리닉 일시를 확인할 수 없습니다.");
  return ms;
}

function bookingSlot(p: ClinicParticipant, now: number): PasscardSlot | undefined {
  if (p.completed_at || !["pending", "booked", "attended"].includes(p.status)) return;
  const date = p.booking_start_date || p.session_date;
  const start = (p.booking_start_time || p.session_start_time).slice(0, 5);
  const end = (p.booking_end_time || p.session_end_time)?.slice(0, 5);
  const closing = end ? instant(p.booking_end_date || date, end)
    + (!p.booking_end_date && end <= start ? 86_400_000 : 0) : instant(date, "00:00") + 86_400_000;
  if (p.status !== "attended" && closing <= now) return;
  return { date, start, end, room: p.session_location || undefined };
}

function applyBookings(targets: Candidate[], participants: ClinicParticipant[], now: number, sessionDate: string) {
  const byStudent = new Map(targets.map((entry) => [entry.student.id, entry]));
  for (const p of participants) {
    const target = byStudent.get(p.student);
    if (!target) continue;
    const slot = bookingSlot(p, now);
    if (!slot || slot.date < sessionDate) continue;
    const { row, highlighted } = target;
    const pending = p.status === "pending";
    // A booking before another outstanding assessment may not protect the student's departure.
    if (!pending && highlighted) continue;
    if (pending && row.status === "confirmed") continue;
    if (!pending && row.status === "pending") row.slots = [];
    row.status = pending ? "pending" : "confirmed";
    row.slots.push(slot);
  }
}

function eligible(s: Schedule, student: Student) {
  return (!s.target_grade || s.target_grade === student.grade)
    && (!s.target_school_type || s.target_school_type === student.school_type);
}

async function optionsFor(s: Schedule, lecture: number, now: number) {
  if (s.booking_mode === "time_range") {
    const availability = await fetchClinicAvailability(s.id);
    const scoped = matchSeatSlots(availability, s.lecture_limits?.length ? lecture : undefined);
    if (!scoped || !Array.isArray(scoped.slots)) throw new Error("예약 구간을 확인할 수 없습니다.");
    if (scoped.booking_window_state !== "open") return [];
    return scoped.slots.flatMap((slot) => {
      const date = slot.start_date || s.date;
      if (slot.remaining_capacity <= 0 || instant(date, slot.start_time) <= now
        || clinicCutoffForStart(s, now, slot.start_time, date)?.blocked) return [];
      return [{ date, start: slot.start_time.slice(0, 5), end: slot.end_time.slice(0, 5), room: s.location || undefined }];
    });
  }
  if (instant(s.date, s.start_time) <= now) return [];
  return [{ date: s.date, start: s.start_time.slice(0, 5), end: s.end_time?.slice(0, 5), room: s.location || undefined }];
}

async function fillOptions(targets: Candidate[], lecture: number, now: number, sessionDate: string, signal: AbortSignal) {
  const schedules = await fetchClinicSessionPages<Schedule>({
    date_from: koreaDate(now - 86_400_000), ordering: "date,start_time,id",
  });
  const open = schedules.filter((s) => {
    if (s.is_full || clinicSessionCutoff(s, now)?.blocked) return false;
    if (s.target_lecture_ids.length && !s.target_lecture_ids.includes(lecture)) return false;
    if (s.lecture_limits?.length && !s.lecture_availability?.some((seat) =>
      seat.lecture_id === lecture && seat.remaining_capacity > 0)) return false;
    return true;
  });
  if (open.some((s) => s.target_school_type || s.target_grade)) {
    const students = new Map((await fetchLectureEnrollmentPages<Enrollment>(lecture))
      .map(({ student }) => [student.id, student]));
    for (const entry of targets) {
      const student = students.get(entry.student.id);
      if (!student) throw new Error("수강 정보를 확인할 수 없습니다.");
      entry.student = student;
    }
  }
  // Bound requests by timetable, never by class size. Fixed sessions need no extra request.
  for (let i = 0; i < open.length; i += 4) {
    signal.throwIfAborted();
    const batch = open.slice(i, i + 4);
    const chunks = await Promise.all(batch.map((s) => optionsFor(s, lecture, now)));
    for (const [index, slots] of chunks.entries()) {
      for (const { student, row } of targets) {
        if (eligible(batch[index], student)) row.slots.push(...slots.filter((slot) => slot.date >= sessionDate));
      }
    }
  }
}

export async function fetchPasscards(sessionId: number, signal: AbortSignal): Promise<PasscardDocument> {
  // An attendance-based score list may omit enrolled students. Always read the unfiltered roster.
  const [session, roster, { rows, meta }] = await Promise.all([
    fetchSession(sessionId),
    fetchSessionEnrollments(sessionId, signal), fetchSessionScores(sessionId),
  ]);
  signal.throwIfAborted();
  if (session.id !== sessionId || !session.lecture || session.lecture !== meta.lecture_id)
    throw new Error("차시와 강의 정보를 확인해 주세요.");
  const sessionDate = session.date || "";
  const now = Date.now();
  const scores = new Map(rows.map((score) => [score.enrollment_id, score]));
  const students = new Map<number, Candidate>();
  for (const member of roster) {
    if (member.session !== sessionId || member.enrollment_status == null) throw new Error("명단을 확인해 주세요.");
    if (member.enrollment_status !== "ACTIVE") continue;
    const id = member.student_id;
    const score = scores.get(member.enrollment);
    if (!id || !member.enrollment || !member.student_name.trim() || (score?.student_id != null && score.student_id !== id))
      throw new Error("학생 정보를 확인해 주세요.");
    const prior = students.get(id);
    if (prior) {
      prior.row.status = "review";
      continue;
    }
    students.set(id, {
      student: { id }, highlighted: score?.name_highlight_clinic_target,
      row: { name: member.student_name, status: statusFor(score), slots: [] },
    });
  }
  const entries = [...students.values()].sort((a, b) => a.row.name.localeCompare(b.row.name, "ko")
    || a.student.id - b.student.id);
  const targets = entries.filter(({ row }) => row.status === "required");
  if (targets.length) {
    // Date filtering excludes standalone requests because they have no clinic session FK.
    const [scheduled, pending] = await Promise.all([
      fetchClinicParticipants({ session_date_from: koreaDate(now - 86_400_000) }, signal),
      fetchClinicParticipants({ status: "pending" }, signal),
    ]);
    applyBookings(targets, [...scheduled, ...pending.filter((p) => !p.session)], now, sessionDate);
    // A confirmed passcard may come from a standalone booking or an earlier visit still in progress.
    const missing = targets.filter((entry) => entry.highlighted === false && entry.row.status !== "confirmed");
    for (let i = 0; i < missing.length; i += 4) {
      signal.throwIfAborted();
      await Promise.all(missing.slice(i, i + 4).map(async (entry) => {
        const records = await fetchClinicParticipants({ student: entry.student.id }, signal);
        applyBookings([entry], records, now, sessionDate);
        if (entry.row.status !== "confirmed") {
          entry.row.status = "review";
          entry.row.slots = [];
        }
      }));
    }
    const waiting = targets.filter(({ row }) => row.status === "required");
    if (waiting.length) await fillOptions(waiting, meta.lecture_id, now, sessionDate, signal);
    for (const { row } of targets) {
      row.slots = [...new Map(row.slots.map((item) => [JSON.stringify(item), item])).values()]
        .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    }
  }
  return {
    lecture: meta.lecture_title || "", session: meta.session_title || "", date: sessionDate || "날짜 미정",
    rows: entries.map(({ row }) => row),
  };
}
