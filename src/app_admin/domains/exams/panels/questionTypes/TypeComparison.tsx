import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { adminExamsQueryKeys } from "../../queryKeys";
import { definitionName, typeReport, type Tally } from "../../api/questionTypes";
import styles from "./QuestionTypes.module.css";

type Props = {
  examId: number; lecture: number;
  students: { enrollment_id: number; student_name: string }[];
};

function Performance({ value }: { value: Tally | null }) {
  if (value?.rate == null || !value.graded) return <span>채점 전</span>;
  return <div className={styles.metric}>
    <strong>{value.rate}%</strong><progress max="100" value={value.rate} aria-label="정답률" />
    <small>{value.correct} / {value.graded} 정답</small>
  </div>;
}

export function TypeComparison({ examId, lecture, students }: Props) {
  const [student, setStudent] = useState<number | null>(null);
  const current = students.some((s) => s.enrollment_id === student) ? student : null;
  const query = useQuery({
    queryKey: adminExamsQueryKeys.questionTypes(examId, lecture, current),
    queryFn: () => typeReport(examId, lecture, current), gcTime: 0, retry: false,
  });
  const data = query.data;
  const sorted = [...(data?.items ?? [])].sort((a, b) =>
    ((current ? a.student : a.group)?.rate ?? Infinity) - ((current ? b.student : b.group)?.rate ?? Infinity));
  return <>
    <div className={styles.line}>
      <label className={styles.grow}>비교할 학생
        <select className="ds-input" value={current ?? ""} onChange={(event) => setStudent(Number(event.target.value) || null)}>
          <option value="">강의 전체만 보기</option>
          {students.map((s) => <option key={s.enrollment_id} value={s.enrollment_id}>
            {s.student_name} · 수강 {s.enrollment_id}
          </option>)}
        </select>
      </label>
      <Button type="button" intent="secondary" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        다시 불러오기
      </Button>
    </div>
    {query.isError ? <p role="alert">{extractApiError(query.error, "학생과 강의의 수강 상태를 확인하고 다시 불러오세요.")}</p>
      : !data || query.isFetching ? <p role="status">정답률을 계산하고 있습니다.</p>
      : <>
        <p>확정된 1차 답안 중 정오가 있는 문항만 집계합니다. 정답률이 낮은 순서로 표시합니다. · 미분류 {data.unclassified_count}문항</p>
        {sorted.length ? <table className={styles.table}>
          <thead><tr><th>유형 · 문항</th>{current && <th>학생</th>}<th>강의 전체</th></tr></thead>
          <tbody>{sorted.map((item) => <tr key={item.type_id}>
            <th scope="row">{definitionName(item)}<small>{item.question_numbers.join(", ")}번</small></th>
            {current && <td><Performance value={item.student} /></td>}
            <td><Performance value={item.group} /></td>
          </tr>)}</tbody>
        </table> : <p>문항 분류에서 유형을 연결하면 학생과 강의의 정답률을 비교할 수 있습니다.</p>}
      </>}
  </>;
}
