/** The server supplies only a format and count to answer writers, never the key. */
export type WorkbookFormat = `workbook:${"order" | "grammar" | "blank"}:${number}`;
const names = { order: "순서", grammar: "어법·주제", blank: "빈칸" } as const;
export type WorkbookSpec = { kind: keyof typeof names; count: number };

export function workbookFormat(format?: string): WorkbookSpec | null {
  const match = /^workbook:(order|grammar|blank):(\d+)$/.exec(format ?? "");
  return match ? { kind: match[1] as WorkbookSpec["kind"], count: Number(match[2]) } : null;
}

/** Use the original teacher key to retain the kind and number of fields while editing. */
export function workbookKey(key: unknown) {
  if (typeof key !== "string") return null;
  const match = /^\[(순서|어법·주제|빈칸)\]\s*/.exec(key);
  if (!match) return null;
  const kind = match[1] === names.order ? "order" : match[1] === names.grammar ? "grammar" : "blank";
  const count = kind === "order" ? 3 : key.slice(match[0].length).split("/").length;
  return { kind, count, prefix: match[0] } as const;
}

export function workbookLabel(spec: WorkbookSpec) {
  return spec.kind === "grammar" ? `어법 ${spec.count - 3}칸 · 주제 ⓐⓑⓒ` :
    spec.kind === "order" ? "순서 배열" : `빈칸 ${spec.count}개`;
}

export function workbookProblem(spec: WorkbookSpec, value: string, teacherKey = false): string {
  const text = value.trim();
  if (!text) return teacherKey ? "정답을 입력해 주세요." : "";
  if (text.length > 1000) return "답은 1,000자까지 입력해 주세요.";
  if (!teacherKey && text.includes("|")) return "칸마다 답 하나만 입력해 주세요.";
  if (/^\[(순서|어법·주제|빈칸)\]/.test(text)) return "유형 표시를 빼고 답만 입력해 주세요.";
  if (spec.kind === "order") {
    const order = text.toUpperCase().replace(/\s+/g, "");
    return /^[BCD](?:[-→]?[BCD]){2}$/.test(order) && new Set(order.match(/[BCD]/g)).size === 3
      ? "" : "B, C, D를 한 번씩 원하는 순서로 입력해 주세요.";
  }
  const parts = text.split("/").map(part => part.trim());
  if (parts.length !== spec.count) return `/로 나누어 총 ${spec.count}칸을 입력해 주세요. 현재 ${parts.length}칸입니다.`;
  const missing = parts.findIndex(part => !part || (teacherKey && part.split("|").some(option => !option.trim() || option.trim() === "-")));
  if (teacherKey && missing < 0 && parts.some(part => part.split("|").some(word =>
    !/^\p{L}+(?:[-'’ ]\p{L}+)*$/u.test(word.trim().normalize("NFC").replace(/\s+/g, " "))
  ))) return "정답 단어와 기호를 확인해 주세요. 같은 칸의 다른 정답은 |로 구분하세요.";
  return missing < 0 ? "" : `${missing + 1}번째 칸에 ${teacherKey ? "정답" : "답 또는 -"}을 입력해 주세요.`;
}

export function workbookKeyProblem(spec: WorkbookSpec & { prefix: string }, value: string) {
  if (value.trim().length > 500) return "유형을 포함해 500자 이내로 입력해 주세요.";
  if (!value.startsWith(spec.prefix)) return "원래 유형을 확인해 주세요.";
  return workbookProblem(spec, value.slice(spec.prefix.length), true);
}
