import type { StudentSchoolType } from "@/shared/api/contracts/students";

export function schoolLevelFromName(value: string): StudentSchoolType | undefined {
  const school = value.trim();
  if (/(초등학교|초)$/.test(school)) return "ELEMENTARY";
  if (/(중학교|중)$/.test(school)) return "MIDDLE";
  if (/(고등학교|고)$/.test(school)) return "HIGH";
  return undefined;
}

export function gradeError(grade: string, level: StudentSchoolType) {
  const max = level === "ELEMENTARY" ? 6 : 3;
  if (!grade.trim() || (/^[1-6]$/.test(grade.trim()) && Number(grade) <= max)) return null;
  return `학년은 1~${max} 사이의 숫자로 입력해 주세요.`;
}
