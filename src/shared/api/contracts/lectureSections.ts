// PATH: src/shared/api/contracts/lectureSections.ts
// Lecture section API contract.

import api from "@/shared/api/axios";
import { fetchRosterPages } from "./rosterPages";

export interface Section {
  id: number;
  tenant: number;
  lecture: number;
  label: string;
  section_type: "CLASS" | "CLINIC";
  section_type_display: string;
  day_of_week: number;
  day_of_week_display: string;
  start_time: string;
  end_time: string | null;
  location: string;
  max_capacity: number | null;
  is_active: boolean;
  assignment_count: number;
  created_at: string;
  updated_at: string;
}

export interface SectionAssignment {
  id: number;
  tenant: number;
  enrollment: number;
  class_section: number;
  clinic_section: number | null;
  source: "SELF" | "AUTO" | "MANUAL";
  source_display: string;
  student_name: string;
  student_id: number;
  lecture_id: number;
  class_section_label: string;
  clinic_section_label: string | null;
  created_at: string;
  updated_at: string;
}

export async function fetchSections(lectureId: number): Promise<Section[]> {
  const res = await api.get("/lectures/sections/", { params: { lecture: lectureId } });
  const data = res.data;
  return Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
}

export async function fetchAllSections(params?: {
  section_type?: "CLASS" | "CLINIC";
}): Promise<Section[]> {
  const res = await api.get("/lectures/sections/", { params });
  const data = res.data;
  return Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
}

export async function createSection(payload: {
  lecture: number;
  label: string;
  section_type: "CLASS" | "CLINIC";
  day_of_week: number;
  start_time: string;
  end_time?: string | null;
  location?: string;
  max_capacity?: number | null;
}): Promise<Section> {
  const res = await api.post("/lectures/sections/", payload);
  return res.data;
}

export async function updateSection(
  sectionId: number,
  payload: Partial<Omit<Section, "id" | "tenant" | "created_at" | "updated_at">>,
): Promise<Section> {
  const res = await api.patch(`/lectures/sections/${sectionId}/`, payload);
  return res.data;
}

export async function deleteSection(sectionId: number): Promise<void> {
  await api.delete(`/lectures/sections/${sectionId}/`);
}

export async function fetchSectionAssignments(lectureId: number): Promise<SectionAssignment[]> {
  const res = await api.get("/lectures/section-assignments/", {
    params: { enrollment__lecture: lectureId },
  });
  const data = res.data;
  return Array.isArray(data?.results) ? data.results : Array.isArray(data) ? data : [];
}

/** Current assignments for one class or clinic, including every result page. */
export async function fetchRosterSectionMembers(lectureId: number, sectionId: number, clinic: boolean) {
  const field = clinic ? "clinic_section" : "class_section";
  const rows = await fetchRosterPages<SectionAssignment>("/lectures/section-assignments/", {
    enrollment__lecture: lectureId, [field]: sectionId,
  });
  if (rows.some((row) => row.lecture_id !== lectureId || row[field] !== sectionId || !Number.isSafeInteger(row.enrollment) || row.enrollment <= 0)) {
    throw new Error("이 반에 배정된 학생을 확인하지 못했습니다. 다시 조회해 주세요.");
  }
  return rows;
}

export async function autoAssignSections(
  lectureId: number,
  sectionType: "CLASS" | "CLINIC" = "CLASS",
): Promise<{ message: string; assigned: number }> {
  const res = await api.post("/lectures/section-assignments/auto-assign/", {
    lecture_id: lectureId,
    section_type: sectionType,
  });
  return res.data;
}

export async function bulkCreateSessions(payload: {
  lecture_id: number;
  title: string;
  dates: Record<string, string>;
}): Promise<unknown[]> {
  const res = await api.post("/lectures/sections/bulk-create-sessions/", payload);
  return res.data;
}
