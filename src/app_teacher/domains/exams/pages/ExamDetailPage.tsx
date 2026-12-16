import StudentPushSchedule from "@/shared/ui/submissions/StudentPushSchedule";
// PATH: src/app_teacher/domains/exams/pages/ExamDetailPage.tsx
// 시험 상세 — 제출현황 + 간이 채점 (admin endpoint SSOT, enrollment_id schema)
import { useMemo, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ICON } from "@/shared/ui/ds";
import { Settings, Camera } from "@teacher/shared/ui/Icons";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { AchievementBadge } from "@teacher/shared/ui/Badge";
import { fetchSession, teacherLectureQueryKeys } from "@teacher/domains/lectures/public/sessionDetail";
import { fetchExam } from "../api";
// 사이드바 ResultsPage 와 동일 SSOT — admin endpoint(IsTeacherOrAdmin) enrollment_id schema
import { fetchExamResults } from "@teacher/domains/results/statsApi";
import {
  getExamResultMaxScore,
  getExamResultScore,
  hasExamResultScore,
} from "@teacher/domains/results/examResultContract";
import { fetchExamEnrollmentRows } from "@/shared/api/contracts/examEnrollments";
import ExamManageSheet from "../components/ExamManageSheet";
import {
  normalizeExam,
  normalizeResultRows,
  type ExamResultRow,
  type TeacherExamDetail,
} from "../normalizers";
import { teacherExamsQueryKeys } from "../queryKeys";
import styles from "./ExamDetailPage.module.css";

export default function ExamDetailPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const enrollmentId = Number(params.get("enrollmentId"));
  const reviewSession = Number(params.get("reviewSession"));
  const viewingSubmission = enrollmentId > 0 && reviewSession > 0;
  const scoreLecture = Number(params.get("scoreLectureId"));
  const scoreLectureId = viewingSubmission && Number.isSafeInteger(scoreLecture) && scoreLecture > 0 ? scoreLecture : undefined;
  const eid = Number(examId);
  const validExamId = Number.isInteger(eid) && eid > 0;
  const [manageOpen, setManageOpen] = useState(false);

  const examQ = useQuery({
    queryKey: teacherExamsQueryKeys.exam(eid),
    queryFn: async () => normalizeExam(await fetchExam(eid)),
    enabled: validExamId,
  });
  const exam = examQ.data;

  const resultsQ = useQuery({
    queryKey: scoreLectureId ? [...teacherExamsQueryKeys.examResults(eid), "lecture", scoreLectureId]
      : teacherExamsQueryKeys.examResults(eid),
    queryFn: async () => normalizeResultRows(await fetchExamResults(eid, scoreLectureId)),
    enabled: validExamId,
  });
  const results = resultsQ.data;

  const sessionIds = useMemo(
    () => (exam?.session_ids ?? []).filter((id): id is number => Number.isFinite(id)),
    [exam?.session_ids],
  );

  const reviewSessionQ = useQuery({
    queryKey: teacherLectureQueryKeys.sessionDetail(reviewSession),
    queryFn: () => fetchSession(reviewSession),
    enabled: viewingSubmission && sessionIds.includes(reviewSession),
  });

  // enrollment fallback — admin endpoint 는 result row 있는 학생만 반환.
  // 멀티 세션 시험은 각 차시의 "시험 선택 enrollment"만 합쳐야 과잉 노출이 없다.
  const enrollmentRowsQ = useQuery({
    queryKey: teacherExamsQueryKeys.examEnrollmentRows(eid, sessionIds),
    queryFn: async () => {
      const responses = await Promise.all(
        sessionIds.map((sessionId) => fetchExamEnrollmentRows({ examId: eid, sessionId })),
      );
      const rowsByEnrollment = new Map<number, NonNullable<typeof responses[number]["items"]>[number]>();
      for (const response of responses) {
        for (const row of response.items ?? []) {
          const existing = rowsByEnrollment.get(row.enrollment_id);
          rowsByEnrollment.set(
            row.enrollment_id,
            existing ? { ...existing, is_selected: existing.is_selected || row.is_selected } : row,
          );
        }
      }
      return Array.from(rowsByEnrollment.values());
    },
    enabled: validExamId && !viewingSubmission && sessionIds.length > 0,
  });
  const examEnrollmentRows = enrollmentRowsQ.data;

  if (examQ.isLoading || resultsQ.isLoading || enrollmentRowsQ.isLoading)
    return <EmptyState scope="panel" tone="loading" title="불러오는 중…" />;
  if (!validExamId || examQ.isError || resultsQ.isError || enrollmentRowsQ.isError || !exam) {
    return (
      <EmptyState
        scope="panel"
        tone="error"
        title={validExamId ? "시험 상세를 불러오지 못했습니다" : "잘못된 시험 주소입니다"}
        description="학생 목록 일부를 누락한 채 표시하지 않고 조회를 중단했습니다."
        actions={validExamId ? (
          <EmptyActionButton onClick={() => {
            void examQ.refetch();
            void resultsQ.refetch();
            if (sessionIds.length > 0) void enrollmentRowsQ.refetch();
          }}>다시 시도</EmptyActionButton>
        ) : undefined}
      />
    );
  }

  // result row(점수 매겨진 행) + enrollment fallback(미응시 학생) merge.
  // 우선순위: result(server) 있으면 result, 없으면 enrollment 기반 가상 행.
  const resultByEnrollment = new Map<number, ExamResultRow>();
  for (const r of results ?? []) {
    resultByEnrollment.set(r.enrollment_id, r);
  }
  const selectedEnrollments = (examEnrollmentRows ?? []).filter((e) => e.is_selected);
  const merged = selectedEnrollments.length > 0
    ? selectedEnrollments.map((e) => {
        const fromResult = resultByEnrollment.get(e.enrollment_id);
        if (fromResult) return fromResult;
        return {
          id: null,
          enrollment_id: e.enrollment_id,
          student_name: e.student_name,
          exam_score: null,
          final_score: null,
          total_score: null,
          exam_max_score: exam.max_score ?? 100,
          passed: null,
          is_pass: null,
          final_pass: null,
          achievement: null,
          rank: null,
        };
      })
    : (results ?? []);

  if (viewingSubmission) {
    const row = sessionIds.includes(reviewSession) ? resultByEnrollment.get(enrollmentId) : undefined;
    return <section className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><BackBtn onClick={() => navigate(-1)} /><h1>{exam.title}</h1></div>
      {reviewSessionQ.data?.title && <p>조회 차시 · {reviewSessionQ.data.title}</p>}
      {row ? <>
        <h2>{row.student_name} · 저장된 성적</h2>
        {row.score_lecture_title && <p>{row.score_lecture_title}</p>}
        <ResultRow result={row} exam={exam} />
        {row.score_session_id ? <EmptyActionButton onClick={() => navigate(`/workspace/mobile/scores/${row.score_session_id}?exam=${eid}&reviewEnrollment=${enrollmentId}`)}>저장된 수강 성적 입력</EmptyActionButton> : <p>저장된 수강의 성적 입력 차시를 확인할 수 없습니다.</p>}
      </> : <EmptyState scope="panel" tone="empty" title="저장된 수강의 시험 결과를 찾을 수 없습니다" />}
    </section>;
  }
  const graded = merged.filter(hasExamResultScore);
  const ungraded = merged.filter((r) => !hasExamResultScore(r));

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex items-center gap-2 py-0.5">
        <BackBtn onClick={() => navigate(-1)} />
        <h1 className={`${styles.title} text-[17px] font-bold flex-1 truncate`}>
          {exam.title}
        </h1>
        <button
          type="button"
          onClick={() => navigate(`/workspace/mobile/exams/${eid}/omr`)}
          className={`${styles.omrButton} flex items-center gap-1 text-[11px] font-semibold cursor-pointer`}
        >
          <Camera size={12} /> OMR
        </button>
        <button
          type="button"
          onClick={() => setManageOpen(true)}
          className={`${styles.iconButton} flex p-1 cursor-pointer`}
        >
          <Settings size={ICON.md} />
        </button>
      </div>

      {/* Summary */}
      <div className={`${styles.summaryPanel} grid grid-cols-3 gap-2 rounded-xl`}>
        <StatBox label="만점" value={exam.max_score ?? "-"} />
        <StatBox label="학생" value={`${merged.length}`} tone="primary" />
        <StatBox label="채점" value={`${graded.length}/${merged.length}`} tone="success" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${styles.mutedText} text-[12px]`}>
          점수 수정은 차시별 성적 입력에서 안전하게 저장됩니다.
        </span>
        {sessionIds.map((sessionId, index) => (
          <button
            key={sessionId}
            type="button"
            onClick={() => navigate(`/workspace/mobile/scores/${sessionId}?exam=${eid}`)}
            className={`${styles.scoreButton} text-[12px] font-semibold px-3 py-1 rounded cursor-pointer`}
          >
            {sessionIds.length === 1 ? "성적 입력 열기" : `${index + 1}번째 차시 성적 입력`}
          </button>
        ))}
      </div>

      {exam.id === eid && sessionIds.length > 0 && (
        <StudentPushSchedule target={{ kind: "exam", id: eid, title: exam.title }} />
      )}

      {/* Ungraded list */}
      {ungraded.length > 0 && (
        <div className={`${styles.sectionPanel} rounded-xl`}>
          <h3 className={`${styles.title} text-sm font-bold mb-3`}>
            채점 대기 ({ungraded.length})
          </h3>
          <div className="flex flex-col gap-1">
            {ungraded.map((r) => (
              <ResultRow key={r.enrollment_id} result={r} exam={exam} />
            ))}
          </div>
        </div>
      )}

      {/* Graded list */}
      {graded.length > 0 && (
        <div className={`${styles.sectionPanel} rounded-xl`}>
          <h3 className={`${styles.title} text-sm font-bold mb-3`}>
            채점 완료 ({graded.length})
          </h3>
          <div className="flex flex-col gap-1">
            {graded.map((r) => (
              <ResultRow key={r.enrollment_id} result={r} exam={exam} />
            ))}
          </div>
        </div>
      )}

      {merged.length === 0 && (
        <EmptyState
          scope="panel"
          tone="empty"
          title="이 시험에 연결된 학생이 없습니다"
          description="차시의 시험 설정에서 응시 학생을 선택하면 채점과 OMR 대상이 표시됩니다."
          actions={
            <EmptyActionButton onClick={() => setManageOpen(true)}>
              시험 설정 열기
            </EmptyActionButton>
          }
        />
      )}

      <ExamManageSheet open={manageOpen} onClose={() => setManageOpen(false)} exam={exam} onDeleted={() => navigate(-1)} />
    </div>
  );
}

function ResultRow({
  result,
  exam,
}: {
  result: ExamResultRow;
  exam: TeacherExamDetail;
}) {
  const name = result.student_name ?? "이름 없음";
  const currentScore = getExamResultScore(result);
  const maxScore = getExamResultMaxScore(result, exam.max_score ?? 100);

  return (
    <div className={`${styles.resultRow} flex justify-between items-center py-2`}>
      <span className={`${styles.title} text-sm flex-1 min-w-0 truncate`}>{name}</span>
      <div className="flex items-center gap-2 shrink-0">
        <AchievementBadge passed={result.final_pass ?? result.passed} achievement={result.achievement} />
        <span
          className={`${styles.scoreButton} ${currentScore != null ? styles.scoreButtonScored : styles.scoreButtonPending} text-sm font-semibold px-3 py-1 rounded`}
        >
          {currentScore != null ? `${currentScore}/${maxScore}` : "미입력"}
        </span>
      </div>
    </div>
  );
}

function StatBox({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string | number;
  tone?: StatTone;
}) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <span className={`${STAT_TONE_CLASS[tone]} text-xl font-bold`}>
        {value}
      </span>
      <span className={`${styles.mutedText} text-[11px]`}>{label}</span>
    </div>
  );
}

function BackBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${styles.backButton} flex p-1 cursor-pointer`}
    >
      <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <polyline points="15 18 9 12 15 6" />
      </svg>
    </button>
  );
}

type StatTone = "default" | "primary" | "success";

const STAT_TONE_CLASS: Record<StatTone, string> = {
  default: styles.statDefault,
  primary: styles.statPrimary,
  success: styles.statSuccess,
};
