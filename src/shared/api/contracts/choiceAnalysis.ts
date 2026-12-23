export type GradeBoundary = { min_score: number; label: string };

export type ChoiceStats = {
  question_id: number;
  question_number: number;
  respondents: number;
  marks: number[];
  blank: number;
  multiple: number;
  other: number;
};

export type ChoiceAnalysisData = {
  grade_boundaries: GradeBoundary[];
  items: ChoiceStats[];
};
