import type { CaptionCue } from "@/shared/api/contracts/lessonCaptions";

export type Editor = {
  version: string;
  duration: number;
  media_changed: boolean;
  review_limited: boolean;
  state: "idle" | "queued" | "running" | "ready" | "failed";
  failure: string;
  draft: CaptionCue[];
  proposal: CaptionCue[];
  published: boolean;
  published_matches: boolean;
};

export type Action = "save" | "generate" | "publish" | "withdraw";
export type InputCue = Record<keyof CaptionCue, string>;

export function editable(cue: CaptionCue): InputCue {
  return {
    start: String(cue.start / 1000), end: String(cue.end / 1000),
    text: cue.text, chapter: cue.chapter, question: cue.question ? String(cue.question) : "",
  };
}

export function blank(after: InputCue | undefined, duration: number) {
  const start = Number(after?.end) || 0;
  return editable({ start: start * 1000, end: Math.min(start + 5, duration) * 1000, text: "", chapter: "", question: null });
}

const time = (value: string) => /^\d{1,7}(?:\.\d{1,3})?$/.test(value) ? Math.round(Number(value) * 1000) : NaN;

export function prepare(rows: InputCue[], duration: number) {
  const cues: CaptionCue[] = [];
  let previous = 0;
  for (const row of rows) {
    const start = time(row.start);
    const end = time(row.end);
    const question = row.question.trim();
    if (!(previous <= start && start < end && end <= duration * 1000)) {
      return { error: "시작과 끝을 초 단위로 입력해 주세요. 바로 앞 자막과 겹치거나 영상 길이를 넘길 수 없습니다.", index: cues.length };
    }
    if (!row.text.trim() || row.text.length > 500 || row.chapter.length > 80 || (question && !/^[1-9]\d{0,2}$/.test(question))) {
      return { error: "자막은 1~500자, 목차는 80자까지, 문제 번호는 1~999로 입력해 주세요.", index: cues.length };
    }
    cues.push({ start, end, text: row.text.trim(), chapter: row.chapter.trim(), question: question ? Number(question) : null });
    previous = end;
  }
  return { cues };
}
