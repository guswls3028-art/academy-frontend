export const photoMarks = [
  { value: "-", label: "무응답" },
  { value: "*", label: "복수표시" },
] as const;

export function weeklyChoiceLabel(choice: string) {
  return photoMarks.find((mark) => mark.value === choice)?.label ?? choice;
}

// The learner must choose a single answer for every slot, including previously invalid marks.
export function manualChoices(choices: string, count: number) {
  return Array.from({ length: count }, (_, i) => /^[1-5]$/.test(choices[i]) ? choices[i] : "");
}

export function photoMarkCounts(rows: { response: { choices: string } | null }[], index: number) {
  return photoMarks.map(({ value }) =>
    rows.reduce((count, { response }) => count + Number(response?.choices[index] === value), 0),
  );
}
