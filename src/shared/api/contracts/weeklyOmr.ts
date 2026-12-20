export type WeeklyOmrResult = {
  mode: "manual" | "photo";
  choices: string;
  photo_id: number | null;
  correct: number | null;
  attempt: number;
  late: boolean;
  achieved: boolean | null;
  submitted_at: string;
  revision: string;
};

export type WeeklyOmrDay = {
  homework_id: number;
  title: string;
  week: number;
  day: number;
  first_number: number;
  count: number;
  threshold: number;
  online: boolean;
  due_date: string | null;
  past_due: boolean;
  revision: string;
};

export type MyWeeklyOmrDay = WeeklyOmrDay & {
  enrollment_id: number;
  session_id: number;
  class_assigned: number;
  class_submitted: number;
  class_late: number;
  teacher_locked: boolean;
  lecture: string;
  response: WeeklyOmrResult | null;
};

export type WeeklyOmrStaffState = {
  day: (WeeklyOmrDay & { answer_key: string; question_types?: string[] }) | null;
  rows: { enrollment_id: number; student_name: string; response: WeeklyOmrResult | null }[];
  distribution: number[][];
};

export type Breakdown = { question_type: string; attempted: number; correct: number; class_wrong_pct?: number | null };
export type WeeklyOmrReport = {
  student_name: string;
  school: string;
  grade: number | null;
  date: string | null;
  rounds: {number: number; complete: boolean}[];
  sources: Breakdown[];
  cumulative_sources: Breakdown[];
  cumulative_types: Breakdown[];
  comment: string;
  comment_version: number;
  session_id: number;
  lecture_id: number;
  lecture: string;
  enrollment_id: number;
  week: number;
  days: { achieved: boolean | null; homework_id: number; day: number; title: string; count: number; correct: number | null;
    personal_pct: number | null; class_average_pct: number | null; class_graded: number }[];
  wrong: { homework_id: number; day: number; number: number; question_type: string }[];
  types: Breakdown[];
  weak_types: string[];
};
