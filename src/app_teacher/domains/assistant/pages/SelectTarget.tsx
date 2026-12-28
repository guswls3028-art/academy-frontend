import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ICON } from "@/shared/ui/ds";
import { formatSessionLabel, getRegularOrder } from "@/shared/product/sessions/sessionOrdering";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { ChevronRight } from "@teacher/shared/ui/Icons";
import { agentKey, lectures, sessions, type Target } from "../agentApi";
import s from "./TeacherAgentPage.module.css";

type Option = { id: number; label: string; detail?: string };
export type Audience = Target & { label: string };

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, "").replace(/회차/g, "차시");

export function Choices({ rows, onPick, label, initial = "", course = false }: {
  rows: Option[]; onPick: (item: Option, lesson?: string) => void; label: string; initial?: string; course?: boolean;
}) {
  const [reply, setReply] = useState(initial);
  const requested = course ? reply.match(/^(.+?)\s+(\d+\s*(?:차시|회차))(?:에|요)?\s*$/) : null;
  const query = normalize(requested?.[1] ?? reply);
  const matches = rows.filter(row => {
    const normalized = normalize([row.label, row.detail].join(" "));
    if (/^\d+차시$/.test(query)) return normalized.match(/\d+차시/g)?.includes(query);
    return normalized.includes(query);
  });
  return <form className={s.stack} onSubmit={event => {
    event.preventDefault();
    if (matches.length === 1) onPick(matches[0], requested?.[2]);
  }}>
    <input className={s.input} type="search" aria-label={label} placeholder={label}
      value={reply} onChange={event => setReply(event.target.value)} />
    {matches.length ? <ul className={s.choices}>
      {matches.map(row => <li key={row.id}><button type="button" className={s.choice} onClick={() => onPick(row, requested?.[2])}>
        <span>{row.label}{row.detail && <small>{row.detail}</small>}</span><ChevronRight size={ICON.sm} />
      </button></li>)}
    </ul> : <p role="status">일치하는 항목이 없습니다. 이름이나 날짜를 바꿔 보세요.</p>}
  </form>;
}

export function Retry({ children, retry }: { children: string; retry: () => void }) {
  return <div role="alert" className={s.error}>{children} <button type="button" className={s.link} onClick={retry}>다시 조회</button></div>;
}

export function SelectTarget({ scope, allowWhole, onPick, prompt }: {
  scope: TeacherTaskScope; allowWhole: boolean; onPick: (target: Audience) => void; prompt?: string;
}) {
  const [lecture, setLecture] = useState<Option>();
  const [lesson, setLesson] = useState("");
  const courses = useQuery({
    queryKey: agentKey(scope, "lectures"), queryFn: ({ signal }) => lectures(scope, signal),
    gcTime: 0, retry: false, enabled: !lecture,
  });
  const lessons = useQuery({
    queryKey: agentKey(scope, "sessions", lecture?.id ?? 0),
    queryFn: ({ signal }) => sessions(scope, lecture!.id, signal),
    gcTime: 0, retry: false, enabled: !!lecture,
  });
  if (!lecture) return <div className={s.stack}>
    <h2>{prompt ?? (allowWhole ? "어떤 강의와 차시에 공지를 올릴까요?" : "영상을 올릴 강의를 골라 주세요.")}</h2>
    {courses.isError ? <Retry retry={() => void courses.refetch()}>강의를 불러오지 못했습니다.</Retry>
      : !courses.data ? <p role="status">강의 확인 중…</p>
      : !courses.data.length ? <Link className={s.link} to="/workspace/mobile/classes">진행 중인 강의가 없습니다. 강의 목록 보기</Link>
      : <Choices key="lecture" label="강의 이름으로 찾기" course onPick={(row, filter) => {
          setLecture(row); setLesson(filter || "");
        }} rows={courses.data.map(row => ({
        id: row.id, label: row.title || row.name || "제목 없는 강의",
        detail: [row.subject, row.start_date, row.lecture_time].filter(Boolean).join(" · "),
      }))} />}
  </div>;
  const choose = (id: number | null, name: string) => onPick({
    lecture_id: lecture.id, session_id: id, label: lecture.label + " · " + name,
  });
  return <div className={s.stack}>
    <div className={s.row}><b>{lecture.label}</b><button className={s.link} onClick={() => setLecture(undefined)}>강의 변경</button></div>
    <h2>{allowWhole ? "강의 전체에 올릴까요? 특정 차시를 골라도 됩니다." : "어떤 차시인가요?"}</h2>
    {allowWhole && <p className={s.hint}>차시는 게시 위치입니다. 어느 차시에 올려도 이 강의 수강생 전체와 연결된 학부모가 볼 수 있습니다.</p>}
    {allowWhole && <button className={s.secondary} onClick={() => choose(null, "강의 전체")}>이 강의 전체</button>}
    {lessons.isError ? <Retry retry={() => void lessons.refetch()}>차시를 불러오지 못했습니다.</Retry>
      : !lessons.data ? <p role="status">차시 확인 중…</p>
      : !lessons.data.length ? <Link className={s.link} to={"/workspace/mobile/classes/" + lecture.id}>차시가 없습니다. 강의로 이동</Link>
      : <Choices key={lecture.id} initial={lesson} label="차시 이름이나 날짜로 찾기" onPick={row => choose(row.id, [row.label, row.detail].filter(Boolean).join(" · "))}
          rows={lessons.data.map(row => {
            const label = formatSessionLabel(row);
            const regularOrder = getRegularOrder(row);
            const order = regularOrder && !label.includes(regularOrder + "차시") ? regularOrder + "차시" : "";
            return { id: row.id, label, detail: [order, row.section_label, row.date].filter(Boolean).join(" · ") };
          })} />}
  </div>;
}
