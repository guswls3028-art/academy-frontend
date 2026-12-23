import api from "@/shared/api/axios";
import type { HomeworkGradeScale } from "./adminHomework";

type SavedScale = { scale: HomeworkGradeScale; version: string };
type Update = { scale: HomeworkGradeScale; expected_version: string };
export type ScalePreview = {
  graded_count: number;
  changed_count: number;
  examples: Array<{ score: number; max_score: number; before: string | null; after: string | null }>;
  preview_version: string;
};

const path = (id: number) => `/homeworks/${id}/grade-scale/`;

export async function fetchGradeScale(id: number) {
  return (await api.get<SavedScale>(path(id))).data;
}
export async function previewGradeScale(id: number, update: Update) {
  return (await api.post<ScalePreview>(path(id), update)).data;
}
export async function saveGradeScale(id: number, update: Update & { preview_version: string }) {
  return (await api.put<SavedScale>(path(id), update)).data;
}
