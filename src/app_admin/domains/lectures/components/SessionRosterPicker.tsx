import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchLectureEnrollments, fetchSessionEnrollments } from "../api/enrollments";
import type { Session } from "../api/sessions";
import { adminLectureQueryKeys } from "../queryKeys";
import { currentSchoolName } from "@/shared/api/contracts/students";
import { fetchRosterSectionMembers } from "@/shared/api/contracts/lectureSections";
import { isSupplementSession, sortSessionsByDisplayOrder } from "@/shared/product/sessions/sessionOrdering";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import { Button } from "@/shared/ui/ds";

export type RosterCandidate = {
  id: number;
  name: string;
  school?: string | null;
  grade?: number | null;
  fromRoster?: true;
  scopedSection?: number;
};

type Props = {
  lectureId: number;
  target: Session;
  lectureTitle?: string;
  sessions: Session[];
  registered: Set<number>;
  selected: Set<number>;
  withdrawn: Set<number>;
  add: (items: RosterCandidate[], automatic?: boolean) => void;
  remove: (id: number) => void;
};

function sourceLabel(session: Session, lectureTitle?: string) {
  return [session.section_label || lectureTitle, formatSessionBlockLabel(session)].filter(Boolean).join(" ");
}

export default function SessionRosterPicker({ lectureId, target, lectureTitle, sessions, registered, withdrawn, selected, add, remove }: Props) {
  const [search, setSearch] = useState("");
  const section = target.section;
  const sectionLabel = target.section_label || (section ? "이 반" : "이 강의");
  const history = useMemo(() => {
    const sameGroup = sortSessionsByDisplayOrder(sessions.filter((item) =>
      item.lecture === lectureId && (item.section ?? null) === (section ?? null)
      && isSupplementSession(item) === isSupplementSession(target),
    ));
    const index = sameGroup.findIndex((item) => item.id === target.id);
    return sameGroup.slice(0, Math.max(0, index)).reverse();
  }, [sessions, lectureId, target, section]);
  const previous = history[0];

  const lecture = useQuery({
    queryKey: adminLectureQueryKeys.lectureEnrollments(lectureId),
    queryFn: () => fetchLectureEnrollments(lectureId),
    refetchOnMount: "always",
  });
  const assignments = useQuery({
    queryKey: adminLectureQueryKeys.sessionRosterSection(lectureId, section, target.section_type),
    queryFn: () => fetchRosterSectionMembers(lectureId, section!, target.section_type === "CLINIC"),
    enabled: section != null,
    refetchOnMount: "always",
  });
  const source = useQuery({
    queryKey: adminLectureQueryKeys.sessionEnrollments(previous?.id),
    queryFn: ({ signal }) => fetchSessionEnrollments(previous.id, signal),
    enabled: Boolean(previous),
    refetchOnMount: "always",
  });
  const older = useQuery({
    queryKey: adminLectureQueryKeys.olderSessionRoster(lectureId, target.id, history.slice(1).map((s) => s.id)),
    queryFn: async ({ signal }) => {
      for (const session of history.slice(1)) {
        signal.throwIfAborted();
        const rows = await fetchSessionEnrollments(session.id, signal);
        if (rows.length) return { session, rows };
      }
      return null;
    },
    enabled: Boolean(previous && source.isSuccess && !source.isFetching && source.data.length === 0 && history.length > 1),
    refetchOnMount: "always",
  });

  const activeMembers = useMemo(() => {
    const assigned = new Set(assignments.data?.map((item) => item.enrollment));
    const members = new Map<number, RosterCandidate>();
    for (const enrollment of lecture.data ?? []) {
      const student = enrollment.student;
      if (enrollment.status !== "ACTIVE" || !student?.id || (section != null && (!enrollment.id || !assigned.has(enrollment.id)))) continue;
      members.set(student.id, {
        id: student.id, name: student.name || "이름 미입력", school: currentSchoolName(student),
        grade: student.grade, fromRoster: true, scopedSection: section ?? undefined,
      });
    }
    return members;
  }, [lecture.data, assignments.data, section]);
  const immediateEmpty = Boolean(previous && source.data?.length === 0);
  const fallback = older.isSuccess && !older.isFetching ? older.data : null;
  const roster = immediateEmpty ? fallback?.rows : source.data;
  const summary = useMemo(() => {
    const eligible: RosterCandidate[] = [];
    let already = 0;
    let inactive = 0;
    let moved = 0;
    let seceded = 0;
    for (const row of roster ?? []) {
      if (row.student_id == null) continue;
      if (registered.has(row.student_id)) { already++; continue; }
      if (withdrawn.has(row.student_id)) { seceded++; continue; }
      if (row.enrollment_status !== "ACTIVE") { inactive++; continue; }
      const member = activeMembers.get(row.student_id);
      if (member) eligible.push(member);
      else if (section != null) moved++;
      else inactive++;
    }
    return { eligible, already, inactive, moved, seceded };
  }, [roster, activeMembers, registered, section, withdrawn]);

  const loading = lecture.isPending || lecture.isFetching || (section != null && (assignments.isPending || assignments.isFetching))
    || Boolean(previous && (source.isPending || source.isFetching));
  const error = lecture.isError || assignments.isError || source.isError;
  useEffect(() => {
    if (!loading && !error && previous && !immediateEmpty && summary.eligible.length) add(summary.eligible, true);
  }, [loading, error, previous, immediateEmpty, summary, add]);

  if (error) return <div role="alert" className="space-y-2">
    <p>반 수강생 명단을 불러오지 못했습니다.</p>
    <Button intent="secondary" onClick={() => {
      if (lecture.isError) void lecture.refetch();
      if (source.isError) void source.refetch();
      if (assignments.isError) void assignments.refetch();
    }}>다시 시도</Button>
  </div>;
  if (loading) return <p role="status">반 수강생을 불러오는 중…</p>;

  const candidates = [...activeMembers.values()].filter((item) => !registered.has(item.id))
    .sort((left, right) => left.name.localeCompare(right.name, "ko") || left.id - right.id);
  const batchCandidates = candidates.filter((item) => !withdrawn.has(item.id));
  const shown = candidates.filter((item) => [item.name, item.school, item.grade && `${item.grade}학년`]
    .some((value) => typeof value === "string" && value.includes(search.trim())));
  const origin = immediateEmpty ? fallback?.session : previous;
  return <section className="session-roster-picker" aria-label={`${sectionLabel} 수강생`}>
    <div className="session-roster-source" aria-live="polite">
      {previous && <strong>{immediateEmpty ? `${sourceLabel(previous, lectureTitle)}에 등록된 학생이 없습니다.` : `${sourceLabel(previous, lectureTitle)}에서 불러온 명단`}</strong>}
      {origin && <p>{immediateEmpty ? `${sourceLabel(origin, lectureTitle)}에서 ` : ""}추가 가능 {summary.eligible.length}명 · 이번 차시에 이미 등록 {summary.already}명
        {summary.inactive > 0 && ` · 비활성·대기 수강생 ${summary.inactive}명 제외`}
        {summary.seceded > 0 && ` · 이번 차시 퇴원 ${summary.seceded}명 제외`}
        {summary.moved > 0 && ` · 현재 반 미배정 ${summary.moved}명 제외`}</p>}
      {immediateEmpty && older.isFetching && <p>이전 차시 명단을 확인하는 중…</p>}
      {immediateEmpty && older.isError && <p role="alert">이전 차시를 조회하지 못했습니다. <Button intent="secondary" size="sm" onClick={() => void older.refetch()}>다시 시도</Button></p>}
      {origin && summary.eligible.some((item) => !selected.has(item.id)) &&
        <Button intent="secondary" size="sm" onClick={() => add(summary.eligible)}>{sourceLabel(origin, lectureTitle)} {summary.eligible.length}명 불러오기</Button>}
      {!previous && <strong>{sectionLabel} 수강생 중 이번 차시에 참여할 학생을 선택하세요.</strong>}
      {(!previous || (!summary.eligible.length && !older.isFetching)) && batchCandidates.length > 0 && <Button intent="secondary" size="sm" onClick={() => add(batchCandidates)}>{section ? "반 수강생 가져오기" : "강의 수강생 가져오기"}</Button>}
    </div>
    <label className="session-roster-search">
      <strong>{sectionLabel} 등록 가능 {candidates.length}명 · 선택 {selected.size}명</strong>
      <input type="search" aria-label="반 수강생 검색" placeholder="이름 · 학교 · 학년 검색" value={search} onChange={(event) => setSearch(event.target.value)} />
    </label>
    <ul className="session-roster-candidates" aria-label="등록 가능한 수강생">
      {shown.map((student) => <li key={student.id}>
        <label><input type="checkbox" aria-label={`${student.name} 선택`} checked={selected.has(student.id)}
          onChange={(event) => event.target.checked ? add([student]) : remove(student.id)} />
          <span>{student.name}</span>{withdrawn.has(student.id) && <small>이번 차시 퇴원 · 선택 시 재등록</small>}<small>{[student.school, student.grade && `${student.grade}학년`].filter(Boolean).join(" · ")}</small>
        </label>
      </li>)}
    </ul>
    {!shown.length && <p>{search.trim() ? "검색 결과가 없습니다." : "이 명단에서 추가할 수강생이 없습니다."}</p>}
  </section>;
}
