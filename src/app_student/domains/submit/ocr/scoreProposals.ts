export type ProposedSubject = {
  subject: string;
  score: string;
  maxScore: string;
  gradeRank: string;
  subjectRank: string;
};
export type ScoreProposal = { subjects: ProposedSubject[]; schoolRank: string };

type Word = { x: number; width: number; text: string };
type Column = "gradeRank" | "subjectRank" | "score" | "maxScore" | "subject" | "ignore";
const headers: Record<string, Column> = {
  과목: "subject", 과목명: "subject", 영역: "subject", 교과목: "subject", subject: "subject",
  원점수: "score", 점수: "score", score: "score", 만점: "maxScore",
  석차등급: "gradeRank", 등급: "gradeRank", grade: "gradeRank",
  석차: "subjectRank", 과목석차: "subjectRank", 과목등수: "subjectRank", rank: "subjectRank",
  평균: "ignore", 과목평균: "ignore", 표준점수: "ignore", 표준편차: "ignore",
  성취도: "ignore", 백분위: "ignore", 수강자수: "ignore", 단위수: "ignore",
};
const subjects = [
  "공통수학", "기본수학", "확률과통계", "미적분", "대수", "기하", "수학", "공통국어", "독서와문법",
  "문학", "독서", "화법과작문", "언어와매체", "국어", "공통영어", "영어", "한국사", "통합과학",
  "통합사회", "과학탐구실험", "과학", "사회", "물리학", "물리", "화학", "생명과학", "지구과학",
  "경제", "세계사", "한국지리", "세계지리", "윤리와사상", "생활과윤리", "사회문화", "정치와법",
  "정보", "음악", "미술", "체육", "한문", "기술가정", "일본어", "중국어", "도덕", "역사",
  "korean", "math", "english", "science",
];
const subjectName = new RegExp("^(" + subjects.join("|") + ")(II|I|[12](?=[:：]|[^0-9.]|$))?", "i");
const aliases: Record<string, string> = { math: "수학", english: "영어", korean: "국어", science: "과학" };

function rank(text: string) {
  const match = text.match(/^([1-9]\d{0,5})(?:등|위|\(\d+\))?(?:\/([1-9]\d{0,5}))?$/);
  return match && Number(match[1]) <= 100000 && (!match[2] || Number(match[1]) <= Number(match[2])) ? match[1] : "";
}

function tableColumns(words: Word[]) {
  const fields = words.map(word => {
    const label = word.text.replace(/[(/].*$/, "").toLowerCase();
    return { x: word.x + word.width / 2, name: headers[label] };
  }).filter(field => !!field.name);
  return fields.some(field => field.name === "score") && fields.some(field => field.name === "subject")
    ? fields : null;
}

function tableValues(words: Word[], columns: NonNullable<ReturnType<typeof tableColumns>>) {
  const cells: Partial<Record<Column, string>> = {};
  for (const word of words) {
    const middle = word.x + word.width / 2;
    const closest = columns.reduce((a, b) => Math.abs(middle - a.x) < Math.abs(middle - b.x) ? a : b);
    const prior = cells[closest.name] || "";
    // Do not join two unrelated figures into one score when a column was missed.
    const separate = /\d$/.test(prior) && /^\d/.test(word.text);
    cells[closest.name] = prior + (separate ? " " : "") + word.text;
  }
  return cells;
}

// Only take explicitly labelled school ranks. Never infer one from a grade or a class/subject rank.
export function scoreProposals(tsv: string): ScoreProposal {
  const lines = new Map<string, Word[]>();
  for (const row of tsv.split(/\r?\n/)) {
    const cells = row.split("\t");
    if (cells[0] !== "5" || cells.length < 12 || Number(cells[10]) < 0) continue;
    const text = cells[11].normalize("NFKC").replace(/\s/g, "");
    if (!text) continue;
    const key = cells.slice(1, 5).join("-");
    const line = lines.get(key) || [];
    line.push({ x: Number(cells[6]), width: Number(cells[8]), text });
    lines.set(key, line);
  }
  const results = new Map<string, ProposedSubject>();
  const duplicates = new Set<string>();
  const schoolRanks = new Set<string>();
  let columns: ReturnType<typeof tableColumns> = null;
  let scoreWithAverage = false;
  for (const words of lines.values()) {
    const text = words.map(word => word.text).join("");
    for (const school of text.matchAll(/(?:전교석차|전교등수|schoolrank|전교(?=\d+(?:등(?!급)|위)))[:：]?([1-9]\d{0,5}(?:등(?!급)|위|\(\d+\))?(?:\/\d+)?)(?![\d/]|등급|명)/gi)) {
      schoolRanks.add(rank(school[1]));
    }
    const header = tableColumns(words);
    if (header) {
      // Parallel terms are ambiguous without the user identifying the right column.
      if (header.filter(field => field.name === "score").length !== 1) return { subjects: [], schoolRank: "" };
      columns = header;
      scoreWithAverage = /(?:원점수|점수)\/(?:과목)?평균/.test(text);
      continue;
    }
    const cells = columns ? tableValues(words, columns) : {};
    const raw = cells.subject || text;
    const match = raw.match(subjectName);
    if (!match) continue;
    if (columns && raw !== match[0]) continue;
    const subject = (aliases[match[1].toLowerCase()] ?? match[1]) + (match[2] ?? "");
    const tail = text.slice(match[0].length);
    // Keep a separate numeric grade token from becoming part of the score or denominator.
    const gradeSuffix = words.map(word => word.text).join(" ").match(/\s([1-9])\s*등\s*급/);
    const labelled = gradeSuffix ? tail.replace(gradeSuffix[1] + "등급", "") : tail;
    if (!columns && !gradeSuffix && /\d\s+\d/.test(words.map(word => word.text).join(" "))) continue;
    const scoreString = columns
      ? (scoreWithAverage ? cells.score?.match(/^(\d+(?:\.\d{1,2})?)(?:\/\d+(?:\.\d+)?(?:\(\d+(?:\.\d+)?\))?)?$/)?.[1] : cells.score)
      : labelled.match(/^(?::|-)?(?:(?:원점수|점수|score):?)?(\d+(?:\.\d{1,2})?(?:\/\d+(?:\.\d{1,2})?)?)(?:점|$|등급\d|석차|과목|grade|rank)/i)?.[1];
    const points = scoreString?.match(/^(\d{1,4}(?:\.\d{1,2})?)(?:\/(\d{1,4}(?:\.\d{1,2})?))?(?:점)?$/);
    if (!points) continue;
    const score = points[1];
    // An unlabelled digit after a course can be its credit count or course number.
    if (!columns && !/(?:점|score|:)/i.test(labelled) && points[2] !== "100") continue;
    const maxScore = cells.maxScore?.replace(/점$/, "") ?? points[2] ?? "";
    if (maxScore && (!/^\d+(?:\.\d{1,2})?$/.test(maxScore) || Number(maxScore) <= 0 || Number(score) > Number(maxScore))) continue;
    if (!maxScore && Number(score) > 100) continue;
    const grade = cells.gradeRank ?? gradeSuffix?.[1] ?? tail.match(/(?:등급|grade):?([1-9])(?!\d)/i)?.[1] ?? tail.match(/점([1-9])등급/)?.[1];
    const place = cells.subjectRank ?? tail.match(/(?:과목석차|과목등수|^석차|점석차|^rank):?(\d+)/i)?.[1];
    if (results.has(subject)) duplicates.add(subject);
    results.set(subject, { subject, score, maxScore, gradeRank: grade?.match(/^([1-9])(?:등급)?$/)?.[1] ?? "", subjectRank: rank(place ?? "") });
  }
  return {
    subjects: Array.from(results.values()).filter(item => !duplicates.has(item.subject)).slice(0, 20),
    schoolRank: schoolRanks.size === 1 ? Array.from(schoolRanks)[0] : "",
  };
}
