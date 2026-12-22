import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpDown, ChartNoAxesColumn, Sheet } from "lucide-react";
import { fetchSessionScores, type AssessmentTotal, type SessionScoresResponse } from "@/shared/api/contracts/sessionScores";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { getSessionRowExamReviewSummary, matchesSessionScoreStudentSearch } from "@/shared/scoring/sessionScoreRows";
import { compareKoreanText, compareNullableNumbers } from "@/shared/utils/dataOrdering";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import Breadcrumb from "@/shared/ui/navigation/PathBreadcrumb";
import SessionExplorerTree from "@/shared/ui/domain/SessionExplorerTree";
import { useSessionExplorer } from "@/shared/ui/domain/useSessionExplorer";
import { TreeSearch } from "@/shared/ui/domain";
import { Badge, Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { adminResultsQueryKeys } from "../queryKeys";
import panel from "@/shared/ui/domain/PanelWithTreeLayout.module.css";
import styles from "./ResultsExplorer.module.css";

const reviews = {
  incomplete: { label: "미완료", tone: "warning" },
  pending: { label: "채점 대기", tone: "neutral" },
  complete: { label: "완료", tone: "success" },
  clear: { label: "오답 없음", tone: "neutral" },
  none: { label: "시험 없음", tone: "muted" },
} as const;
const columns = { name: "학생", exam_total: "시험 합계", homework_total: "과제 합계" };
type Column = keyof typeof columns;
type Filter = "all" | "incomplete" | "pending";

function Total({ total }: { total?: AssessmentTotal }) {
  if (!total) return <span title="합산 정보 없음">—</span>;
  if (!total.selected_count) return <small>대상 없음</small>;
  return (
    <>
      <strong>{total.score ?? "—"}</strong> / {total.max_score}
      {!total.complete && <small>집계 중 {total.scored_count}/{total.selected_count}</small>}
    </>
  );
}

function ScorePreview({ sessionId }: { sessionId: number }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ key: Column; direction: "asc" | "desc" }>({ key: "name", direction: "asc" });
  const scores = useQuery({
    queryKey: scoresQueryKeys.sessionScores(sessionId),
    queryFn: () => fetchSessionScores(sessionId),
    select: checkedScores,
    retry: false,
    refetchOnMount: "always",
  });
  const rows = useMemo(() => (scores.data?.rows ?? []).map((row) => ({
    row, review: getSessionRowExamReviewSummary(row),
  })), [scores.data]);
  const visible = rows.filter(({ row, review }) =>
    matchesSessionScoreStudentSearch(row.student_name, query) && (filter === "all" || review.kind === filter)
  ).sort(({ row: left }, { row: right }) => {
    const byName = compareKoreanText(left.student_name, right.student_name);
    const { key, direction } = sort;
    const primary = key === "name"
      ? byName * (direction === "asc" ? 1 : -1)
      : compareNullableNumbers(left[key]?.score, right[key]?.score, direction);
    return primary || byName || left.enrollment_id - right.enrollment_id;
  });

  if (scores.isLoading) return <p role="status">성적을 불러오는 중…</p>;
  if (scores.isError || !scores.data) {
    return (
      <div role="alert" className={panel.placeholder}>
        <p className={panel.placeholderTitle}>이 차시의 성적을 불러오지 못했습니다</p>
        <Button intent="secondary" size="sm" onClick={() => void scores.refetch()} disabled={scores.isFetching}>
          {scores.isFetching ? "불러오는 중…" : "다시 시도"}
        </Button>
      </div>
    );
  }

  const { exams, homeworks } = scores.data.meta;
  const filters = [
    ["all", "전체", rows.length],
    ["incomplete", "오답 미완료", rows.filter(({ review }) => review.kind === "incomplete").length],
    ["pending", "채점 대기", rows.filter(({ review }) => review.kind === "pending").length],
  ] as const;

  function column(key: Column) {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
    return (
      <th scope="col" aria-sort={!active ? "none" : sort.direction === "asc" ? "ascending" : "descending"}>
        <button type="button" onClick={() => setSort({
          key, direction: active ? (sort.direction === "asc" ? "desc" : "asc") : key === "name" ? "asc" : "desc",
        })}>
          {columns[key]} <Icon size={ICON.xs} aria-hidden />
        </button>
      </th>
    );
  }
  return (
    <section className={styles.preview} aria-label="차시 성적">
      <div className={styles.heading}>
        <h2>학생별 성적</h2>
        <span>학생 {rows.length}명 · 시험 {exams.length}개 · 과제 {homeworks.length}개</span>
      </div>
      {!rows.length || (!exams.length && !homeworks.length) ? (
        <div className={panel.placeholder}>
          <p className={panel.placeholderTitle}>{!rows.length ? "이 차시에 등록된 학생이 없습니다" : "등록된 시험과 과제가 없습니다"}</p>
          <p className={panel.placeholderDesc}>
            {!rows.length ? "강의에서 차시별 수강생을 확인하세요." : "성적표에서 시험이나 과제를 추가하면 이곳에서 합계를 확인할 수 있습니다."}
          </p>
        </div>
      ) : (
        <>
          <div className={styles.tools}>
            <div className={styles.filters} role="group" aria-label="시험 오답 확인 상태">
              {filters.map(([key, title, count]) => (
                <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {title} <b>{count}</b>
                </button>
              ))}
            </div>
            <TreeSearch value={query} onChange={setQuery} placeholder="학생 이름 또는 초성 검색" />
          </div>
          {visible.length ? (
            <table className={styles.table} aria-label="학생별 성적">
              <thead>
                <tr>{column("name")}{column("exam_total")}{column("homework_total")}<th scope="col">시험 오답</th></tr>
              </thead>
              <tbody>
                {visible.map(({ row, review }) => (
                  <tr key={row.enrollment_id}>
                    <th scope="row">
                      <StudentNameWithLectureChip name={row.student_name} avatarSize={24}
                        profilePhotoUrl={row.profile_photo_url} clinicHighlight={row.name_highlight_clinic_target}
                        examNotSubmittedCount={row.exam_not_submitted_count}
                        lectures={row.lecture_title ? [{
                          lectureName: row.lecture_title, color: row.lecture_color, chipLabel: row.lecture_chip_label,
                        }] : null} />
                    </th>
                    <td><Total total={row.exam_total} /></td>
                    <td><Total total={row.homework_total} /></td>
                    <td>
                      <Badge tone={reviews[review.kind].tone} size="sm">{reviews[review.kind].label}</Badge>
                      {review.kind === "incomplete" && <small>{review.incompleteTitles.join(", ")}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className={panel.placeholder} role="status">
              <p className={panel.placeholderTitle}>조건에 맞는 학생이 없습니다</p>
              <Button intent="secondary" size="sm" onClick={() => { setQuery(""); setFilter("all"); }}>검색·필터 초기화</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function checkedScores(data: SessionScoresResponse) {
  if (!Array.isArray(data?.meta?.exams) || !Array.isArray(data?.meta?.homeworks)
    || !Array.isArray(data.rows) || !data.rows.every((row) =>
      typeof row?.student_name === "string" && Array.isArray(row.exams) && row.exams.every((exam) => exam?.block))) {
    throw new Error("성적 응답을 확인할 수 없습니다.");
  }
  return data;
}

export default function ResultsTreeView() {
  const navigate = useNavigate();
  const tree = useSessionExplorer("성적", adminResultsQueryKeys.lectures, adminResultsQueryKeys.lectureSessionsAll);
  const selected = tree.selection;
  return (
    <div className={`${panel.root} ${panel.explorer}`}>
      <div className={panel.toolbar}>
        <Breadcrumb path={tree.path} onSelect={tree.select} />
        {selected ? (
          <Button intent="primary" size="sm" leftIcon={<Sheet size={ICON_FOR_BUTTON.sm} />}
            onClick={() => navigate(`/workspace/lectures/${selected.lecture.id}/sessions/${selected.session.id}/scores`)}>
            성적표 열기
          </Button>
        ) : (
          <Button intent="secondary" size="sm" onClick={() => navigate("/workspace/lectures")}>강의 목록</Button>
        )}
      </div>
      <div className={panel.body}>
        <aside data-guide="results-filter" className={panel.tree}>
          <div className={panel.treeScroll}>
            {!tree.loading && !tree.failed && (
              <SessionExplorerTree lectures={tree.groups} selected={selected?.session.id.toString() ?? null}
                onSelect={tree.select} sessionIcon={ChartNoAxesColumn} />
            )}
          </div>
        </aside>
        <div className={panel.gridWrap} key={selected?.session.id}>
          {tree.loading ? <p role="status">강의와 차시를 불러오는 중…</p> : tree.failed ? (
            <div role="alert" className={panel.placeholder}>
              <p className={panel.placeholderTitle}>강의·차시 목록을 불러오지 못했습니다</p>
              <Button intent="secondary" size="sm" onClick={tree.retry}>다시 시도</Button>
            </div>
          ) : selected ? <ScorePreview sessionId={selected.session.id} /> : (
            <div className={panel.placeholder}>
              <p className={panel.placeholderTitle}>
                {tree.requested ? "선택한 차시를 찾을 수 없습니다" : "등록된 차시가 없습니다"}
              </p>
              <p className={panel.placeholderDesc}>다른 차시를 선택하거나 강의 목록에서 차시를 확인하세요.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
