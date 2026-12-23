export type CaptionCue = {
  start: number;
  end: number;
  text: string;
  chapter: string;
  question: number | null;
};

export function lessonClock(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  const pair = (value: number) => String(value).padStart(2, "0");
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pair).join(":");
}

export function currentCaption(cues: CaptionCue[], milliseconds: number) {
  let left = 0;
  let right = cues.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (cues[middle].end <= milliseconds) left = middle + 1;
    else right = middle;
  }
  const cue = cues[left];
  return cue && cue.start <= milliseconds ? cue : undefined;
}
