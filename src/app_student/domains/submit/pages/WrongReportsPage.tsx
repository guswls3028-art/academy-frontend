import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import { useAuthContext } from "@/auth/context/AuthContext";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { resolveTenantCodeString } from "@/shared/tenant";
import { extractApiError } from "@/shared/utils/extractApiError";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import studentApi from "@student/shared/api/student.api";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import styles from "./WrongReportsPage.module.css";

type Report = {
  lecture_id: number; lecture_title: string; enrollment_id: number; type: "exam" | "homework";
  id: number; title: string; session_order: number; question_numbers: number[];
  numbers: number[] | null; version: string;
};
type Collection = { results: Report[]; can_edit: boolean };
type Draft = Pick<Report, "numbers" | "version">;
const path = "/results/wrong-notes/my-reports/";
const rowId = (r: Report) => [r.enrollment_id, r.type, r.id].join("-");
const summary = (numbers: number[] | null) =>
  numbers === null ? "미제출" : numbers.length ? `오답 ${numbers.join(", ")}번` : "전부 정답";

function ReportEditor({ row, editable, cacheKey, refresh, notifyClosed }: {
  row: Report; editable: boolean;
  cacheKey: ReturnType<typeof studentQueryKeys.wrongReports>;
  refresh: () => Promise<{ data?: Collection }>;
  notifyClosed: () => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const { version, numbers } = draft ?? row;
  const stale = version !== row.version;
  const submit = useMutation({
    mutationFn: async (answer: number[]) => (await studentApi.put<{ numbers: number[]; version: string }>(path, {
      enrollment_id: row.enrollment_id, type: row.type, id: row.id, numbers: answer, expected_version: version,
    })).data,
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: cacheKey, exact: true });
      client.setQueryData<Collection>(cacheKey, previous => previous && ({
        ...previous, results: previous.results.map(item =>
          rowId(item) === rowId(row) && item.version === version
            ? { ...item, numbers: saved.numbers, version: saved.version } : item),
      }));
      setDraft(null);
    },
    onSettled: async (_, error) => {
      const { data } = await refresh();
      if (error && data && !data.results.some(item => rowId(item) === rowId(row))) notifyClosed();
    },
  });
  const change = (next: number[] | null) => {
    submit.reset();
    setDraft({ numbers: next, version });
  };
  const toggle = (n: number) => {
    const next = numbers?.includes(n) ? numbers.filter(v => v !== n) : [...numbers ?? [], n].sort((a, b) => a - b);
    change(next.length ? next : null);
  };
  const locked = stale || submit.isPending;
  return <details className={styles.item}>
    <summary>
      <span><small>{row.lecture_title} · {row.session_order}차시 · {row.type === "exam" ? "시험" : "과제"}</small>
        <strong>{row.title}</strong></span>
      <b data-done={row.numbers !== null}>{row.numbers === null ? "미제출" : "제출 완료"}</b>
      <ChevronDown size={18} aria-hidden />
    </summary>
    <div className={styles.body}>
      <p role="status">{row.numbers === null ? "아직 제출하지 않았어요." : `제출 내역 · ${summary(row.numbers)}`}</p>
      {editable && <>
        <div role="group" aria-label="틀린 문제 번호" className={styles.grid}>
          {row.question_numbers.map(n => <button key={n} type="button" aria-label={`${n}번`}
            aria-pressed={!!numbers?.includes(n)} disabled={locked} onClick={() => toggle(n)}>
            {numbers?.includes(n) && <Check size={14} aria-hidden />}{n}
          </button>)}
        </div>
        <div className={styles.footer}>
          <button type="button" className="stu-btn stu-btn--secondary" disabled={locked}
            aria-pressed={numbers?.length === 0} onClick={() => change(numbers?.length === 0 ? null : [])}>
            {numbers?.length === 0 && <Check size={16} aria-hidden />}전부 정답
          </button>
          <span aria-live="polite">{numbers === null ? "번호를 골라 주세요" : numbers.length ? `${numbers.length}개 선택` : "오답 없음"}</span>
          <button type="button" className="stu-btn stu-btn--primary"
            disabled={locked || !numbers || numbers.join() === row.numbers?.join()}
            onClick={() => numbers && submit.mutate(numbers)}>
            {submit.isPending ? "저장 중…" : row.numbers === null ? "제출하기" : "수정 제출"}
          </button>
        </div>
        {stale ? <div role="alert" className={styles.error}>
          <p>다른 곳에서 제출 내용이나 문제가 바뀌었어요. 내 선택은 {summary(numbers)}입니다. 위 제출 내역을 확인하세요.</p>
          <button className="stu-btn stu-btn--secondary" type="button" onClick={() => { submit.reset(); setDraft(null); }}>
            최신 내용으로 다시 선택
          </button>
        </div> : submit.error && <p role="alert" className={styles.error}>
          {extractApiError(submit.error, "저장 여부를 확인할 수 없어요. 새로고침 후 제출 내역을 확인해 주세요.")}
        </p>}
      </>}
    </div>
  </details>;
}

export default function WrongReportsPage() {
  const { user } = useAuthContext();
  const parent = user?.tenantRole === "parent";
  const child = parent ? getParentStudentId() : null;
  const tenant = resolveTenantCodeString();
  const [params] = useSearchParams();
  const session = params.has("sessionId") ? Number(params.get("sessionId")) : null;
  const invalid = session !== null && (!Number.isSafeInteger(session) || session < 1);
  const allowed = Boolean(tenant && user?.id && (parent ? child : user.tenantRole === "student") && !invalid);
  const cacheKey = studentQueryKeys.wrongReports(tenant, user?.id, user?.tenantRole, child, session);
  const [closed, setClosed] = useState("");
  const query = useQuery({
    queryKey: cacheKey,
    queryFn: async ({ signal }) => (await studentApi.get<Collection>(path, { signal, params: session ? { session_id: session } : undefined })).data,
    enabled: allowed, refetchOnMount: "always", refetchOnWindowFocus: "always", retry: false,
  });
  const rows = allowed ? query.data?.results ?? [] : [];
  return <StudentPageShell title={parent ? "틀린 번호 확인" : "틀린 번호 제출"}
    description={parent ? "자녀가 제출한 번호를 확인할 수 있어요." : "선생님이 접수를 연 자료에서 틀린 번호를 고르세요. 성적과 응시 횟수에는 영향이 없어요."}
    onBack={() => window.history.back()}>
    <div className={styles.page}>
      {session !== null && <Link to="/student/submit/wrong-notes">전체 차시 보기</Link>}
      {!allowed ? <p role="alert">{invalid ? "차시를 확인할 수 없어요." : "학생 계정이나 선택한 자녀를 확인해 주세요."}</p> :
        <>
          <div className={styles.tools}>
            <strong>{query.isPending ? "불러오는 중…" : `제출 ${rows.filter(r => r.numbers !== null).length} / ${rows.length}건`}</strong>
            <button type="button" className="stu-btn stu-btn--secondary" disabled={query.isFetching}
              onClick={() => void query.refetch()}>새로고침</button>
          </div>
          {closed === JSON.stringify(cacheKey) && <p role="alert" className={styles.error}>
            이 자료는 접수가 끝났거나 배정이 바뀌었어요. 이번 제출은 확인되지 않았어요.
          </p>}
          {query.isError && <p role="alert" className={styles.error}>
            {extractApiError(query.error, "목록을 불러오지 못했어요. 새로고침을 눌러 주세요.")}
          </p>}
          {query.isSuccess && !rows.length && <p role="status">지금 접수 중인 시험이나 과제가 없어요.</p>}
          {rows.map(row => <ReportEditor key={JSON.stringify([...cacheKey, rowId(row)])} row={row} cacheKey={cacheKey}
            notifyClosed={() => setClosed(JSON.stringify(cacheKey))}
            editable={!parent && query.data?.can_edit === true && !query.isError} refresh={query.refetch} />)}
        </>}
      <Link to="/student/submit/assignment">과제 제출로 돌아가기</Link>
    </div>
  </StudentPageShell>;
}
