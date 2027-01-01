import api from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import type { Achievement } from "@/shared/scoring/achievement";
import type { HomeworkSubmissionState } from "@/shared/scoring/homeworkStatus";

export type SessionScoresSummaryColumnMode = "verdict" | "exam_wrong";
export type SessionScoresExamReviewFilter = "all" | "incomplete" | "pending" | "resolved";
export type ScoreTotalColumnKind = "exam" | "homework";

export type ScoreBlock = {
  score: number | null;
  max_score: number | null;
  updated_at?: string | null;
  passed: boolean | null;
  clinic_required: boolean;
  /** Teacher accepted this homework submission, independently of its numeric grade. */
  teacher_accepted?: boolean;
  submission_state?: HomeworkSubmissionState | null;
  is_locked?: boolean;
  lock_reason?: string | null;
  objective_score?: number | null;
  subjective_score?: number | null;
  remediated?: boolean | null;
  final_pass?: boolean | null;
  achievement?: Achievement | null;
  is_provisional?: boolean;
  grading_status?: "subjective_pending" | null;
  /** 관리자 표시용 보류 사유. objective_pending = 서술형 저장 완료 · OMR 답안지 매칭 대기 */
  grading_pending_reason?: "subjective_pending" | "objective_pending" | "manual_review_required" | null;
  correction_status?: "PENDING" | "COMPLETED" | "NOT_REQUIRED" | null;
  correction_completed_at?: string | null;
  correction_note?: string;
  correction_updated_at?: string | null;
  teacher_resolved?: boolean;
  meta?: {
    status?: string | null;
    manual_review_required?: boolean;
    manual_review_reasons?: string[];
    submission_id?: number;
  } | null;
};

export type ScoreAttemptEntry = {
  attempt_index: number;
  /** 정정 후 처음 남은 일반 응시. 이전 서버는 이 필드를 생략한다. */
  is_initial_grade?: boolean;
  score: number | null;
  max_score?: number | null;
  pass_score?: number | null;
  passed: boolean | null;
  at?: string | null;
  source?: "grade" | "clinic";
  meta_status?: string | null;
};

type PublishedScoreExam = components["schemas"]["SessionScoresResponse"]["rows"][number]["exams"][number];

export type SessionScoreExamEntry = Pick<PublishedScoreExam, "exam_id" | "title" | "pass_score"> & {
  /** 차시 합산과 같은 확정 점수. 이전 서버 응답에는 없을 수 있다. */
  ranking_score?: PublishedScoreExam["ranking_score"];
  block: ScoreBlock;
  items?: {
    question_id: number;
    question_number?: number | null;
    question_kind?: "choice" | "essay" | null;
    score: number;
    max_score: number;
  }[];
  attempt_count?: number;
  clinic_link_id?: number | null;
  attempts?: ScoreAttemptEntry[];
};

export type SessionScoreHomeworkEntry = {
  grade_label?: string | null;
  homework_id: number;
  title: string;
  block: ScoreBlock;
  attempt_count?: number;
  clinic_link_id?: number | null;
};

export type SessionScoreRow = {
  exam_total?: AssessmentTotal;
  homework_total?: AssessmentTotal;
  enrollment_id: number;
  student_id?: number | null;
  student_name: string;
  attendance_status?: string | null;
  assessment_todo_eligible?: boolean;
  profile_photo_url?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  exams: SessionScoreExamEntry[];
  homeworks: SessionScoreHomeworkEntry[];
  updated_at: string;
  clinic_required?: boolean;
  homework_progress_refresh?: components["schemas"]["SessionScoresResponse"]["rows"][number]["homework_progress_refresh"];
  progress_completed?: boolean;
  assessment_progress_completed?: boolean;
  video_progress_rate?: number | null;
  video_completed?: boolean | null;
  progress_status?: "completed" | "in_progress";
  name_highlight_clinic_target?: boolean;
  name_highlight_followup_required?: boolean;
  exam_not_submitted_count?: number;
  correction_pending_count?: number;
};

export type SessionScoreMeta = {
  total_config?: ScoreTotalConfig;
  session_title?: string;
  lecture_title?: string;
  lecture_id?: number | null;
  exams: {
    exam_id: number;
    title: string;
    pass_score: number;
    max_score: number;
    grading_mode?: "choice" | "written" | "mixed";
    manual_grading_method?: "correctness" | "score";
    choice_count?: number;
    essay_count?: number;
    objective_max_score?: number;
    subjective_max_score?: number;
    score_shape_source?: string;
    display_order: number;
    questions?: {
      question_id: number;
      number: number;
      max_score: number;
      kind?: "choice" | "essay";
    }[];
  }[];
  homeworks: {
    homework_id: number;
    title: string;
    unit: string | null;
    grading_mode: "SCORE" | "COMPLETION";
    max_score: number;
    display_order: number;
  }[];
};

export type SessionScoresResponse = {
  meta: SessionScoreMeta;
  rows: SessionScoreRow[];
};

export type AssessmentTotal = components["schemas"]["SessionAssessmentTotal"];

export type ScoreTotalConfig = { version: number; exam_ids: number[]; homework_ids: number[]; exam_order?: number[]; homework_order?: number[] };

export async function saveScoreTotalConfig(sessionId: number, config: ScoreTotalConfig & { exam_order?: number[]; homework_order?: number[] }) {
  const { version, ...selection } = config;
  const res = await api.put<ScoreTotalConfig>(`/results/admin/sessions/${sessionId}/total-config/`, {
    ...selection, expected_version: version,
  });
  return res.data;
}

export async function fetchSessionScores(sessionId: number, schedule?: string | number) {
  const res = await api.get(`/results/admin/sessions/${sessionId}/scores/`, { params: schedule === undefined ? undefined : { schedule } });
  return res.data as SessionScoresResponse;
}

export async function patchAssessmentCorrection(
  sessionId: number,
  payload: {
    enrollment_id: number;
    source_type: "exam" | "homework";
    source_id: number;
    completed: boolean;
    homework_assignment_id?: number;
    note?: string;
    expected_updated_at?: string | null;
    expected_media_set_fingerprint?: string;
  },
) {
  const res = await api.patch(
    `/results/admin/sessions/${sessionId}/score-correction/`,
    payload,
  );
  return res.data as Pick<
    ScoreBlock,
    | "correction_status"
    | "correction_completed_at"
    | "correction_note"
    | "correction_updated_at"
    | "teacher_resolved"
  >;
}
