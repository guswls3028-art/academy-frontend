const warnings = [
  ["question_overlap", "문항 겹침 의심"],
  ["figure_clipped", "그림 잘림 의심"],
  ["choices_clipped", "선택지 잘림 의심"],
  ["image_missing", "문제 이미지 누락"],
  ["number_unverified", "원본 번호 확인 필요"],
  ["continued_choices", "다음 쪽 선택지 연결 확인"],
  ["continuation_uncertain", "앞뒤 쪽 선택지 대조 필요"],
] as const;

// Matchup also carries layout hints here. Only show actionable quality flags.
export function segmentationWarnings(flags?: readonly string[]) {
  if (!Array.isArray(flags) || !flags.length) return [];
  return warnings.filter(([code]) => flags.includes(code)).map(([, label]) => label);
}
