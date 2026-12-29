import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  fetchSchoolReport, schoolReportKeys, type SchoolReportPeriod, type SchoolReportRoster,
} from "@/shared/api/contracts/schoolReports";
import { DomainTable } from "@/shared/ui/domain";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { ScoreStatus } from "./SchoolReportScoreList";
import ReportOriginal from "./ReportOriginal";
import styles from "./Roster.module.css";

type Student = SchoolReportRoster["results"][number];
const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
});

function Scores({ student, period }: { student: Student; period: SchoolReportPeriod }) {
  const report = useQuery({
    queryKey: schoolReportKeys.detail(student.student_id, period),
    queryFn: ({ signal }) => fetchSchoolReport(student.student_id, period, signal),
    refetchInterval: query => query.state.data?.evidence_files?.some(file => file.photo_ocr_status === "pending") ? 15_000 : false,
  });
  if (report.isPending) return <span role="status">점수를 불러오는 중…</span>;
  if (report.isError) return (
    <div role="alert" className={styles.feedback}>
      점수를 불러오지 못했습니다.
      <Button size="sm" intent="secondary" onClick={() => void report.refetch()}>다시 시도</Button>
    </div>
  );
  if (!report.data.scores.length && !report.data.evidence_files?.length) return <span>이 시험에 제출한 점수가 없습니다.</span>;
  const pending = new Map(report.data.newer_scores?.map(score => [score.verified_score_id, score]));
  return (
    <>
    {report.data.scores.length > 0 && <ul className={styles.scores} aria-label={student.name + " 과목별 점수"}>
      {report.data.scores.map(score => {
        const next = pending.get(score.id);
        return (
          <li key={score.id}>
            <strong>{score.subject}</strong>
            <span><b>{score.score}</b> / {score.max_score}점</span>
            {score.grade_rank != null && <span>{score.grade_rank}등급</span>}
            {score.subject_rank != null && <span>과목 {score.subject_rank}등</span>}
            {score.school_rank != null && <span>전교 {score.school_rank}등</span>}
            <ScoreStatus score={score} />
            {next && <span className={styles.newScore}>
              {next.direct_entry ? "새 입력" : "새 제출"} {next.score} / {next.max_score}점
              {next.grade_rank != null && ` · ${next.grade_rank}등급`}
              {next.subject_rank != null && ` · 과목 ${next.subject_rank}등`}
              {next.school_rank != null && ` · 전교 ${next.school_rank}등`}
            </span>}
          </li>
        );
      })}
    </ul>}
    {report.data.evidence_files?.map(file => <ReportOriginal key={file.id} file={file} />)}
    </>
  );
}

type Props = {
  rows: Student[];
  requestedToday: Set<number>;
  period: SchoolReportPeriod;
  selectable: Set<number>;
  selected: Set<number>;
  showSelection: boolean;
  frozen: boolean;
  locked: boolean;
  onSelection: (next: number[]) => void;
  onOpen: (student: Student) => void;
};

function StudentRow({ row, period, requestedToday, canSelect, checked, showSelection, frozen, locked, onToggle, onOpen }: {
  row: Student; requestedToday: boolean; canSelect: boolean; checked: boolean; onToggle: () => void;
} & Pick<Props, "period" | "showSelection" | "frozen" | "locked" | "onOpen">) {
  const [expanded, setExpanded] = useState(false);
  const submitted = row.status === "submitted";
  const hasScores = row.score_count > 0;
  const hasOriginal = row.has_evidence || !!row.evidence_files?.length;
  const expandable = hasScores || hasOriginal;
  const requested = !!row.requested_at;
  const needsAccount = !submitted && !row.can_request && !(row.can_remind ?? requested);
  const time = row.submitted_at ?? row.requested_at;
  const group = [row.grade ? row.grade + "학년" : "",
    row.school_class ? row.school_class.replace(/반$/, "") + "반" : ""].filter(Boolean);
  return (
    <>
      <tr className={styles.row} data-checked={checked} data-expanded={expandable && expanded}>
        {showSelection && <td className={styles.check}>
          {canSelect && <input type="checkbox" checked={checked} aria-label={row.name + " 선택"}
            disabled={frozen} onChange={onToggle} />}
        </td>}
        <td className={styles.student}>
          <button type="button" className={styles.name} disabled={locked} onClick={() => onOpen(row)}
            aria-label={row.name + " 성적표 보기"} title="학생 상세">
            <span>{row.name}</span><ChevronRight size={ICON.xs} aria-hidden />
          </button>
        </td>
        <td className={styles.school}>{row.school || <span className={styles.unknown}>학교 미등록</span>}</td>
        <td className={styles.group}>{group.join(" · ") || <span className={styles.unknown}>—</span>}</td>
        <td className={styles.status}>
          <Badge size="md" tone={submitted ? "success" : needsAccount ? "warning" : requested ? "info" : "muted"}>
            {submitted ? hasScores ? `제출 · ${row.score_count}과목` : "원본 제출 완료" : needsAccount ? "학생 계정 필요" : requested ? "앱 요청함" : "미제출"}
          </Badge>
          {requestedToday && <span className={styles.today}>오늘 알림톡 요청</span>}
          {row.has_evidence != null && hasScores && <span className={styles.kind}>
            {row.has_evidence ? "원본" : row.require_evidence ? "원본 필요" : "점수만"}
          </span>}
          {expandable && (
            <button type="button" className={styles.expand} disabled={locked}
              aria-expanded={expanded} aria-label={row.name + (hasScores ? " 점수" : " 원본") + (expanded ? " 접기" : " 보기")}
              onClick={() => setExpanded(!expanded)}>
              {expanded ? "접기" : !hasScores ? "원본 보기" : hasOriginal ? "점수·원본" : "점수 보기"}<ChevronDown size={ICON.xs} aria-hidden />
            </button>
          )}
        </td>
        <td className={styles.time}>{time
          ? <time dateTime={time}>{row.submitted_at ? "제출" : "요청"} {date.format(new Date(time))}</time>
          : <span className={styles.unknown}>—</span>}</td>
      </tr>
      {expandable && expanded && (
        <tr className={styles.preview}>
          <td colSpan={showSelection ? 6 : 5}>
            <Scores student={row} period={period} />
          </td>
        </tr>
      )}
    </>
  );
}

export default function SchoolReportRosterTable({
  rows, period, requestedToday, selectable, selected, showSelection, frozen, locked, onSelection, onOpen,
}: Props) {
  const checkbox = useRef<HTMLInputElement>(null);
  const onPage = rows.map(row => row.student_id).filter(id => selectable.has(id));
  const checked = onPage.filter(id => selected.has(id)).length;
  const all = checked > 0 && checked === onPage.length;
  useLayoutEffect(() => {
    if (checkbox.current) checkbox.current.indeterminate = checked > 0 && !all;
  }, [checked, all, showSelection]);

  function toggle(ids: number[], remove: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (remove) next.delete(id);
      else next.add(id);
    }
    onSelection([...next]);
  }

  return (
    <DomainTable scrollLabel="학생별 제출 현황" scrollContainerProps={{ className: styles.list }}
      tableClassName={`ds-table--flat ${styles.table}`}>
      <caption className="sr-only">학생별 제출 현황</caption>
      <thead>
        <tr>
          {showSelection && <th scope="col" className={styles.check}>
            <label title="이 페이지 선택">
              <input type="checkbox" aria-label="이 페이지 선택" ref={checkbox} checked={all}
                disabled={frozen || !onPage.length} onChange={() => toggle(onPage, all)} />
              <span>이 페이지 선택</span>
            </label>
          </th>}
          <th scope="col" className={styles.student}>학생</th>
          <th scope="col">학교</th>
          <th scope="col" className={styles.group}>학년 · 반</th>
          <th scope="col" className={styles.status}>제출 상태</th>
          <th scope="col" className={styles.time}>최근 제출 / 요청</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <StudentRow key={row.student_id} row={row} period={period} requestedToday={requestedToday.has(row.student_id)}
            canSelect={selectable.has(row.student_id)} checked={selected.has(row.student_id)}
            showSelection={showSelection} frozen={frozen} locked={locked} onOpen={onOpen}
            onToggle={() => toggle([row.student_id], selected.has(row.student_id))} />
        ))}
      </tbody>
    </DomainTable>
  );
}
