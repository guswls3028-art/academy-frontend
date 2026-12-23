import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@student/shared/api/student.api";
import { currentCaption, lessonClock, type CaptionCue } from "@/shared/api/contracts/lessonCaptions";
import { useAuthContext } from "@/auth/context/AuthContext";
import { studentVideoQueryKeys, studentVideoQueryScope } from "../../queryKeys";
import styles from "./LessonCaptions.module.css";

export function useLessonCaptions(
  videoId: number, enrollmentId: number | null, available: boolean, current: number,
  jump: (seconds: number) => void,
) {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const { user } = useAuthContext();
  const enabled = Boolean(user?.tenantRole === "student" && available && enrollmentId && enrollmentId > 0);
  const captions = useQuery({
    queryKey: studentVideoQueryKeys.captions(studentVideoQueryScope(user), videoId, enrollmentId, opening),
    queryFn: async ({ signal }) => (await api.get<{ cues: CaptionCue[] }>(
      `/media/videos/${videoId}/captions/viewer/`, { params: { enrollment_id: enrollmentId }, signal },
    )).data.cues,
    enabled: enabled && open, staleTime: 0, gcTime: 0, retry: false,
    refetchInterval: enabled && open ? 60_000 : false,
  });
  const cues = captions.isError || !enabled || !open ? undefined : captions.data;
  const active = cues && currentCaption(cues, current * 1000);
  const matches = useMemo(() => {
    if (!cues) return [];
    const term = query.trim().toLowerCase();
    const number = /^(\d{1,3})\s*번?$/.exec(term);
    return cues.filter(cue => !term ? cue.chapter || cue.question : number
      ? cue.question === Number(number[1]) : [cue.text, cue.chapter].some(value => value.toLowerCase().includes(term)));
  }, [cues, query]);
  return {
    overlay: active && <div className={styles.overlay}><span>{active.text}</span></div>,
    panel: enabled && <section className={styles.panel} aria-label="수업 자막">
      <button type="button" aria-expanded={open} onClick={() => {
        if (!open) setOpening(value => value + 1);
        setOpen(!open);
      }}>
        {open ? "자막과 목차 닫기" : "자막 · 목차와 문항 찾기"}
      </button>
      {open && (captions.isError ? <div role="alert">
        자막을 불러오지 못했습니다. 재생은 계속할 수 있습니다.
        <button type="button" onClick={() => void captions.refetch()}>다시 불러오기</button>
      </div> : !cues ? <p role="status">자막을 불러오는 중입니다.</p> : !cues.length ?
        <p role="status">지금 공개된 자막이 없습니다.</p> : <>
          <input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(40); }}
            placeholder="검색어 또는 7번" aria-label="자막 또는 문항 검색" />
          <div className={styles.list}>
            {!matches.length && <p>{query.trim() ? "일치하는 구간이 없습니다." : "등록된 목차가 없습니다. 자막을 검색해 보세요."}</p>}
            {matches.slice(0, limit).map(cue => (
              <button key={cue.start} type="button" onClick={() => jump(cue.start / 1000)}>
                <time>{lessonClock(cue.start)}</time>
                <span>{cue.chapter || (cue.question ? cue.question + "번" : "")}
                  {(query.trim() || !cue.chapter) && <small>{cue.text}</small>}</span>
              </button>
            ))}
            {matches.length > limit && <button type="button" onClick={() => setLimit(count => count + 40)}>구간 더 보기</button>}
          </div>
        </>)}
    </section>,
  };
}
