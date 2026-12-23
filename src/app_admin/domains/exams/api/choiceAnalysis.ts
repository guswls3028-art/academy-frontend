import api from "@/shared/api/axios";
import type { ChoiceAnalysisData, GradeBoundary } from "@/shared/api/contracts/choiceAnalysis";

type AnalysisSettings = ChoiceAnalysisData & {
  lecture_id: number;
  published: boolean;
  needs_review: boolean;
  max_score: number;
  version: string;
};

const path = (id: number) => `/results/admin/exams/${id}/choice-analysis/`;

export async function getChoiceAnalysis(examId: number, lectureId: number) {
  return (await api.get<AnalysisSettings>(path(examId), { params: { lecture_id: lectureId } })).data;
}

export async function updateChoiceAnalysis(examId: number, lectureId: number, data: {
  published: boolean; grade_boundaries?: GradeBoundary[]; expected_version: string;
}) {
  return (await api.put<AnalysisSettings>(path(examId), data, { params: { lecture_id: lectureId } })).data;
}
