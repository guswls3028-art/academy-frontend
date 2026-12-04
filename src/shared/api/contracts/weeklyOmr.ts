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

export type WeeklyOmrReport = {
  lecture_id: number;
  lecture: string;
  enrollment_id: number;
  week: number;
  days: { homework_id: number; day: number; title: string; count: number; correct: number | null;
    personal_pct: number | null; class_average_pct: number | null; class_graded: number }[];
  wrong: { homework_id: number; day: number; number: number; question_type: string }[];
  types: { question_type: string; correct: number; attempted: number }[];
  weak_types: string[];
};
