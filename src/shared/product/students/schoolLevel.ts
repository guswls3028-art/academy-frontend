import type { ClientStudent, StudentSchoolType } from "@/shared/api/contracts/students";

export const SCHOOL_LEVEL_LABELS = { ELEMENTARY: "초등", MIDDLE: "중등", HIGH: "고등" } as const;

export function schoolNameOrLevel({ school, schoolType, grade }: Pick<ClientStudent, "school" | "schoolType" | "grade">) {
  // Legacy records with no school or grade can carry the default HIGH.
  if (school || !schoolType || (grade == null && schoolType === "HIGH")) return school;
  return SCHOOL_LEVEL_LABELS[schoolType];
}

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

export function schoolLevelError(name: string, selected: StudentSchoolType, allowed: readonly StudentSchoolType[]) {
  const inferred = schoolLevelFromName(name);
  if (!allowed.includes(selected) || (inferred && !allowed.includes(inferred))) {
    return `이 학원에서는 ${allowed.map(level => SCHOOL_LEVEL_LABELS[level]).join("·")}만 등록할 수 있습니다. 학교명과 학교급을 확인해 주세요.`;
  }
  return null;
}

/** Validate explicit school edits without reclassifying an untouched legacy record. */
export function schoolEntryError(
  { school, schoolType }: { school: string; schoolType: StudentSchoolType },
  allowed: readonly StudentSchoolType[],
  original?: Pick<ClientStudent, "school" | "schoolType">,
) {
  const issue = schoolLevelError(school, schoolType, allowed);
  if (issue) return issue;
  const inferred = schoolLevelFromName(school);
  if (!inferred || inferred === schoolType) return null;
  if (original?.school === school && original.schoolType === schoolType) return null;
  return `학교명은 ${SCHOOL_LEVEL_LABELS[inferred]}인데 학교급은 ${SCHOOL_LEVEL_LABELS[schoolType]}으로 선택했습니다.`;
}
