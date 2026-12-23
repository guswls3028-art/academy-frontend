/**
 * PATH: src/features/results/types/results.types.ts
 *
 * ✅ Results Domain Types (Backend Contract Aligned)
 *
 * 설계 계약(중요):
 * - 단일 진실: 학생 식별은 enrollment_id
 * - Admin Exam Results List 응답은 "대표 Attempt 기준 final_score"가 단일 진실
 *
 * 백엔드 스펙(고정):
 * - GET /results/admin/exams/{exam_id}/results/
 *   [
 *     {
 *       enrollment_id,
 *       student_name,
 *       final_score,
 *       passed,
 *       clinic_required,
 *       submission_status
 *     }
 *   ]
 *
 * ⚠️ 레거시 호환:
 * - 기존 프론트/백엔드 일부 환경에서 pagination({results:[]}) 또는
 *   submission_id/submitted_at 등이 추가로 올 수 있어 optional로 허용.
 */

// ---------- 1) Student exam result ----------
export type ResultItem = {
  question_id: number;
  answer: string;
  is_correct: boolean;
  score: number;
  max_score: number;
  source: string;
};

export type ResultAttemptBBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ResultAttemptOmrMeta = {
  bbox?: ResultAttemptBBox | null;
  confidence?: number | null;
  image_url?: string | null;
  imageUrl?: string | null;
  page_image_url?: string | null;
  original_width?: number | null;
  originalWidth?: number | null;
};

export type ResultAttemptGradingMeta = {
  invalid_reason?: string | null;
  total_score?: number | null;
  total_max_score?: number | null;
};

export type ResultAttemptMeta = {
  omr?: ResultAttemptOmrMeta | null;
  grading?: ResultAttemptGradingMeta | null;
  image_url?: string | null;
  imageUrl?: string | null;
  original_width?: number | null;
  originalWidth?: number | null;
  [key: string]: unknown;
};

export type StudentExamResult = {
  target_type: "exam" | "homework";
  target_id: number;
  enrollment_id: number;

  attempt_id?: number | null;

  total_score: number;
  max_score: number;
  submitted_at: string | null;

  items: ResultItem[];

  allow_retake?: boolean;
  max_attempts?: number;
  can_retake?: boolean;

  clinic_required?: boolean;
};

// ---------- 2) Admin exam results list ----------
import type { Achievement } from "@/shared/scoring/achievement";

export type ClinicRetakeInfo = {
  score?: number | null;
  pass_score?: number | null;
  attempt_id?: number | null;
  resolution_type?: string | null;
  resolved_at?: string | null;
};

export type AdminExamResultStatus =
  | "NOT_SUBMITTED"
  | "PROCESSING"
  | "PARTIAL"
  | "DONE"
  | "FAILED";

export type AdminExamResultRow = {
  // ✅ 단일 진실 키
  enrollment_id: number;
  student_name: string;

  /**
   * ✅ 대표 Attempt 기준 최종 점수
   * - 대표 attempt가 없으면 null/undefined일 수 있음(운영 위험 케이스)
   */
  final_score?: number | null;
  exam_score?: number | null;
  exam_max_score?: number | null;
  ranking_score?: number | null;
  first_submission_method?: "online" | "paper" | "unknown";
  result_status?: AdminExamResultStatus | null;

  /**
   * ✅ backend 계산 결과
   * `passed`는 1차 합격 기준(석차용). 성취/뱃지는 `achievement` 또는
   * `final_pass`/`remediated`를 함께 확인해야 보강합격을 놓치지 않는다.
   */
  passed?: boolean | null;
  clinic_required?: boolean;

  /**
   * ✅ 성취 SSOT (backend/apps/domains/results/utils/exam_achievement.py)
   * - remediated: 1차 불합격 + 클리닉 해소(EXAM_PASS / MANUAL_OVERRIDE)
   * - final_pass: 1차 합격 OR remediated
   * - achievement: PASS/REMEDIATED/FAIL/NOT_SUBMITTED — 뱃지 표시용
   * - clinic_retake: 재시험 점수/해소 시각
   * - is_provisional: 채점 미확정(DRAFT) — 점수 표기 시 임시점수 안내
   */
  remediated?: boolean | null;
  final_pass?: boolean | null;
  achievement?: Achievement | null;
  clinic_retake?: ClinicRetakeInfo | null;
  is_provisional?: boolean;
  grading_status?: "subjective_pending" | null;
  meta_status?: string | null;
  correction_session_id?: number | null;
  correction_status?: "PENDING" | "COMPLETED" | "NOT_REQUIRED" | null;

  /**
   * ✅ 제출/채점 파이프라인 상태
   * 예: PENDING, GRADING, DONE, FAILED 등
   */
  submission_status?: string | null;

  /**
   * ==========================
   * 레거시/확장 필드 (optional)
   * ==========================
   * - 일부 백엔드 구현에서 내려올 수 있음
   */
  submitted_at?: string | null;
  submission_id?: number | null;

  // 석차 정보
  rank?: number | null;
  percentile?: number | null;
  cohort_size?: number | null;
  cohort_avg?: number | null;

  // ✅ 학생 SSOT 표시용 (아바타 + 강의 딱지 + 클리닉 하이라이트)
  profile_photo_url?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
  lecture_id?: number;
  pass_score?: number;
  name_highlight_clinic_target?: boolean;
  exam_not_submitted_count?: number;
};

// ---------- 3) Exam summary ----------
export type AdminExamSummary = {
  participant_count: number;
  avg_score: number;
  min_score: number;
  max_score: number;

  pass_count: number;
  fail_count: number;
  pass_rate: number;

  clinic_count: number;
};

// ---------- 4) Session score summary ----------
export type SessionScoreSummary = {
  participant_count: number;
  avg_score: number;
  min_score: number;
  max_score: number;
  pass_rate: number;
  clinic_rate: number;
  attempt_stats: {
    avg_attempts: number;
    retake_ratio: number;
  };
};

// ---------- 5) Question stats ----------
export type QuestionStat = {
  question_id: number;
  question_number: number;
  attempts: number;
  correct: number;
  accuracy: number;
  avg_score: number;
  max_score: number;
};

export type TopWrongQuestion = {
  question_id: number;
  question_number: number;
  wrong_count: number;
};

// ---------- 6) Wrong notes ----------
export type WrongNoteItem = {
  exam_id: number;
  exam_title: string;
  session_order: number | null;
  session_title: string;
  attempt_id: number;
  attempt_created_at: string | null;

  question_id: number;
  question_number: number | null;
  essay_numbering?: "continuous" | "separate";
  essay_index?: number | null;
  answer_type: string;
  question_image_url: string;
  has_question_image: boolean;
  explanation_image_url: string;
  has_teacher_explanation: boolean;

  student_answer: string;
  correct_answer: string;

  is_correct: boolean;
  include_in_wrong_note: boolean;
  score: number;
  max_score: number;

  meta?: ResultAttemptMeta;
  extra?: unknown;
};

export type WrongNoteListResponse = {
  count: number;
  source_fingerprint: string;
  next: number | null;
  prev: number | null;
  results: WrongNoteItem[];
};

// ---------- 7) PDF job ----------
export type WrongNotePdfCreateResponse = {
  job_id: number;
  status: string;
  status_url?: string;
  output_format?: "pdf" | "hwpx";
  source_fingerprint?: string;
};

export type WrongNotePdfStatusResponse = {
  job_id: number;
  status: "PENDING" | "RUNNING" | "DONE" | "FAILED" | string;
  file_path: string;
  file_url: string | null;
  error_message: string;
  output_format: "pdf" | "hwpx";
  filename: string;
  created_at: string;
  updated_at: string;
};
