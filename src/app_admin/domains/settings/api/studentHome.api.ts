import api from "@/shared/api/axios";
import { isStudentHome, type StudentHome } from "@/shared/program/studentHome";

const path = "/core/program/student-home/";

export type HomeSnapshot = { settings: StudentHome; version: string };

function snapshot(data: HomeSnapshot): HomeSnapshot {
  if (!data || typeof data.version !== "string" || !data.version || !isStudentHome(data.settings)) {
    throw new Error("저장된 학생 홈 설정을 확인하지 못했습니다.");
  }
  return data;
}

export async function fetchStudentHome() {
  return snapshot((await api.get<HomeSnapshot>(path)).data);
}

export async function saveStudentHome(draft: HomeSnapshot) {
  return snapshot((await api.put<HomeSnapshot>(path, {
    expected_version: draft.version,
    settings: draft.settings,
  })).data);
}
