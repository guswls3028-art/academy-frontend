import { useCallback, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminOmrBatchUploadBox } from "@admin/domains/submissions/public/omrUpload";
import { fetchExam, fetchExams, normalizeExam, teacherExamsQueryKeys } from "@teacher/domains/exams/public/agent";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { agentKey } from "../agentApi";
import { Choices, Retry } from "./SelectTarget";
import s from "./TeacherAgentPage.module.css";

export default function AgentOmr({ scope, lock }: { scope: TeacherTaskScope; lock: (value: boolean) => void }) {
  const [selected, setSelected] = useState<number>();
  const [hasFiles, setHasFiles] = useState(false);
  const onWorkChange = useCallback((dirty: boolean) => { setHasFiles(dirty); lock(dirty); }, [lock]);
  const cache = useQueryClient();
  const exams = useQuery({
    queryKey: agentKey(scope, "exams"), queryFn: () => fetchExams({ exam_type: "regular" }),
    gcTime: 0, retry: false, enabled: !selected,
  });
  const exam = useQuery({
    queryKey: agentKey(scope, "exam", selected ?? 0),
    queryFn: async () => {
      const item = normalizeExam(await fetchExam(selected!));
      if (!item || item.id !== selected || !scope.current()) throw new Error("시험 정보가 변경되었습니다.");
      return item;
    },
    enabled: !!selected, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  if (!selected) return <div className={s.stack}>
    <h2>어떤 시험의 OMR을 채점할까요?</h2>
    <p>시험을 선택한 다음 스캔본이나 사진을 한 번에 올릴 수 있습니다.</p>
    {exams.isError ? <Retry retry={() => void exams.refetch()}>시험 목록을 불러오지 못했습니다.</Retry>
      : !exams.data ? <p role="status">시험 목록 확인 중…</p>
      : !exams.data.length ? <Link className={s.link} to="/workspace/mobile/classes">운영 시험이 없습니다. 강의에서 시험 추가</Link>
      : <Choices label="시험 이름이나 생성일로 찾기" rows={exams.data.map(row => ({
        id: row.id, label: row.title, detail: [row.subject, row.created_at?.slice(0, 10)].filter(Boolean).join(" · "),
      }))} onPick={row => setSelected(row.id)} />}
  </div>;
  const detail = exam.data;
  return <div className={s.stack}>
    {!hasFiles && <button className={s.link} onClick={() => setSelected(undefined)}>시험 변경</button>}
    {exam.isError ? <Retry retry={() => void exam.refetch()}>시험을 확인하지 못했습니다.</Retry>
      : !detail ? <p role="status">시험 정보 확인 중…</p>
      : <>
        <h2>{detail.title} · OMR 등록</h2>
        <p className={s.hint}>등록한 정답으로 객관식을 채점합니다. 미식별 답안과 서술형은 직접 확인해 주세요.</p>
        <AdminOmrBatchUploadBox key={selected} examId={selected} examTitle={detail.title}
          sessionId={detail.session_ids.length === 1 ? detail.session_ids[0] : undefined}
          onWorkChange={onWorkChange}
          onUploaded={() => void cache.invalidateQueries({ queryKey: teacherExamsQueryKeys.examResults(selected) })} />
        {hasFiles && <p className={s.hint}>시험을 바꾸려면 파일을 비우거나 채점 검토를 마쳐 주세요.</p>}
        <Link className={s.link} to={"/workspace/mobile/exams/" + selected + "/omr"}>시험별 채점 결과·검토 열기</Link>
      </>}
  </div>;
}
