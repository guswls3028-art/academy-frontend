import type { SessionScoreMeta } from "@/shared/api/contracts/sessionScores";

export type UnitExam = SessionScoreMeta["exams"][number];
export type ReportUnits = Record<number, Record<number, string>>;
export type UnitDrafts = Record<number, string>;

export function examUnitSignature(exam: UnitExam) {
  // Changes to numbering, identity or scoring must not silently reassign a saved unit.
  return JSON.stringify((exam.questions ?? []).map(q => [q.number, q.question_id, q.max_score, q.kind]).sort((a, b) => Number(a[0]) - Number(b[0])));
}

export function parseUnits(exam: UnitExam, text: string) {
  const numbers = new Map(exam.questions?.map(q => [q.number, q.question_id]));
  const units: Record<number, string> = {};
  const groups = new Map<string, number[]>();
  const result = (error = "") => ({ error, units, groups, assigned: Object.keys(units).length, total: numbers.size });
  if (numbers.size !== exam.questions?.length || new Set(numbers.values()).size !== numbers.size) {
    return result("문항 번호가 중복됩니다. 시험의 문항 구성을 확인해 주세요.");
  }
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const fail = (message: string) => result(`${index + 1}행 · ${message}`);
    const normalized = line.trim().replace(/[–—~～]/g, "-").replace(/(\d)\s*([,-])\s*(?=\d)/g, "$1$2");
    const match = /^([\d,-]+)(?:번)?(?:\s*[:：]\s*|\s+)(.+)$/.exec(normalized);
    if (!match) return fail("문항 번호 뒤에 단원명을 입력해 주세요. 예) 1-4 인수분해");
    const name = match[2].trim().replace(/\s+/g, " ");
    if (name.length > 20) return fail("단원명은 20자 이내로 줄여 주세요.");
    const group = groups.get(name) ?? [];
    for (const part of match[1].split(",")) {
      if (!/^\d+(?:-\d+)?$/.test(part)) return fail("번호는 쉼표로, 범위는 붙임표로 구분해 주세요.");
      const [from, to = from] = part.split("-").map(Number);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || from > to || to - from >= numbers.size) {
        return fail("문항 번호 범위를 확인해 주세요.");
      }
      for (let n = from; n <= to; n++) {
        const id = numbers.get(n);
        if (!id) return fail(`시험에 ${n}번 문항이 없습니다.`);
        if (units[id]) return fail(`${n}번이 중복됩니다. 한 단원에만 배정해 주세요.`);
        units[id] = name;
        group.push(n);
      }
    }
    groups.set(name, group);
  }
  return result();
}
