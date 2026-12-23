export const defaultPrint = {
  symbols: "digits", ink: "brand", identifier: "auto", note: "", start: "1", essayPositions: "",
};
export type PrintDraft = typeof defaultPrint;

export function resolvePrint(draft: PrintDraft, mc: number, essays: number, exam: boolean) {
  const start = exam ? 1 : Number(draft.start);
  const answerCount = mc + essays;
  if (!exam && (!/^\d{1,3}$/.test(draft.start) || start < 1 || start + answerCount > 1000)) {
    return { error: "인쇄 번호가 1~999 사이가 되도록 시작 번호를 바꿔 주세요." };
  }
  if (/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9 .,!?'()[\]/+~:·-]/.test(draft.note)) {
    return { error: "안내 문구에는 한글, 영문, 숫자와 기본 문장부호를 사용해 주세요." };
  }
  const symbols = mc > 0 ? draft.symbols : "digits";
  const { ink, identifier, note } = draft;
  const custom = symbols !== "digits" || ink !== "brand" || identifier !== "auto" || !!note || start !== 1;
  const options = custom ? { print_options: { symbols, ink, identifier, note, start } } : {};
  if (exam || !mc || !essays || !draft.essayPositions.trim()) return { params: options };
  const parts = draft.essayPositions.split(",").map((part) => part.trim());
  const positions = new Set(parts.map(Number));
  if (parts.length !== essays || positions.size !== essays ||
    parts.some((part) => !/^\d+$/.test(part) || Number(part) < 1 || Number(part) > answerCount)) {
    return { error: `1~${answerCount} 사이에서 서술형 위치 ${essays}개를 중복 없이 적어 주세요.` };
  }
  const numbers = Array.from({ length: answerCount }, (_, i) => i + 1);
  return {
    params: {
      ...options, choice_question_numbers: numbers.filter((n) => !positions.has(n)),
      essay_question_numbers: numbers.filter((n) => positions.has(n)),
    },
  };
}
