// 명예의 전당 게시용 A4 출력물 — 교실 앞·뒤 부착용
import { formatRankingScore, type PeriodRankingEntry } from "./periodRanking";

export type HallOfFameDocument = {
  lectureTitle: string;
  periodLabel: string;
  scopeLabel: string;
  topN: number;
  showScores: boolean;
  entries: PeriodRankingEntry[];
  printedAt: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Keep each sheet complete, even when the last qualifying rank has many ties.
export function sheetCount(count: number): number {
  return Math.max(1, Math.ceil(count / 10));
}

function laurel(mirrored: boolean): string {
  const leaves = [0, 12, 24, 36, 48, 60].map((angle) => `
    <g transform="rotate(${angle} 82 16)">
      <path d="M65 86 Q46 96 35 83 Q49 79 65 86 M63 85 Q47 79 49 64 Q61 68 63 85"/>
    </g>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 0 100 100" width="100" height="100" aria-hidden="true">
    <g fill="#99702e" transform="${mirrored ? "translate(80 0) scale(-1 1)" : "translate(0)"}">
      <path d="M84 88 A72 72 0 0 1 10 17" fill="none" stroke="#99702e" stroke-width="2"/>
      ${leaves}
    </g></svg>`;
}

function row(entry: PeriodRankingEntry, showScores: boolean, nameSize: number): string {
  const size = Math.min(nameSize, Math.max(12, (showScores ? 235 : 360) / entry.studentName.length));
  return `<li class="entry${entry.rank === 1 ? " first" : ""}">
    <span class="rank">${entry.tied ? '<small>공동</small>' : ""}<b>${entry.rank}</b>등</span>
    <span class="name" style="font-size:${size}pt">${escapeHtml(entry.studentName)}</span>
    ${showScores ? `<span class="score">${formatRankingScore(entry.score)}<small> / ${formatRankingScore(entry.maxScore)}점</small></span>` : ""}
  </li>`;
}

export function buildHallOfFameHtml(doc: HallOfFameDocument): string {
  const count = doc.entries.length;
  const pages = sheetCount(count);
  const perSheet = Math.ceil(count / pages);
  const nameSize = perSheet <= 3 ? 50 : perSheet <= 6 ? 40 : 29;
  const sheets = Array.from({ length: pages }, (_, i) => {
    const entries = doc.entries.slice(Math.ceil(count * i / pages), Math.ceil(count * (i + 1) / pages));
    return `<section class="page">
      <header>
        <div class="crest">${laurel(false)}
          <div><div class="distinction">TOP ${doc.topN}</div><h1>명예의 전당</h1></div>
          ${laurel(true)}</div>
        <div class="subtitle"><strong>${escapeHtml(doc.lectureTitle)}</strong>
          <div>${escapeHtml(doc.periodLabel)} · ${escapeHtml(doc.scopeLabel)}</div>
        </div>
      </header>
      <ol>${entries.map((entry) => row(entry, doc.showScores, nameSize)).join("")}</ol>
      ${count === 0 ? "<p>확정된 점수가 있는 학생이 없습니다.</p>" : ""}
      <footer>${escapeHtml(doc.printedAt)} 기준${pages > 1 ? `\u3000·\u3000${i + 1} / ${pages}` : ""}</footer>
    </section>`;
  }).join("");
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>명예의 전당</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #173f39; font-family: "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { background: white; width: 210mm; height: 297mm; padding: 12mm 15mm;
    display: flex; flex-direction: column; break-inside: avoid; }
  .page + .page { break-before: page; }
  @media screen { body { background: #e5e7eb; } .page + .page { margin-top: 6mm; } }
  /* Leave room for print engine rounding. Scale only the enclosing preview iframe. */
  @media print { .page { height: 296mm; } }
  header { border-top: 1mm solid; text-align: center; padding: 8mm 0 6mm; }
  .crest { display: flex; gap: 5mm; justify-content: center; align-items: center; }
  .crest svg { width: 23mm; height: 23mm; }
  .distinction { font: bold 15pt Georgia, serif; letter-spacing: .22em; color: #805821; }
  h1 { font: bold 51pt/1.3 "Nanum Myeongjo", "AppleMyungjo", "Batang", "바탕", serif;
    margin: 1mm 0 0; letter-spacing: .015em; }
  .subtitle { margin: 3mm auto 0; font-size: 13pt; line-height: 1.45; color: #394d49; }
  .subtitle strong { font-size: 1.2em; }
  .subtitle, .name { word-break: keep-all; overflow-wrap: anywhere; }
  ol { list-style: none; margin: 0; padding: 0; flex: 1; min-height: 0;
    border-block: .5mm solid #99702e; display: flex; flex-direction: column; }
  .entry { flex: 1; min-height: 0; display: flex; align-items: center; gap: 7mm; padding: 0 5mm; }
  .entry + .entry { border-top: .25mm solid #b7c2bd; }
  .rank { width: 32mm; flex: none; text-align: right; font-size: 13pt; white-space: nowrap; }
  .rank small { font-size: 11pt; }
  .rank b { display: inline-block; min-width: .75em; margin: 0 1mm;
    font: bold ${nameSize}pt/1 Georgia, serif; text-align: center; }
  .first .rank { color: #805821; }
  .name { flex: 1; min-width: 0; text-align: center; color: #172a27; line-height: 1.2; font-weight: 700; }
  .score { width: 43mm; text-align: right; white-space: nowrap; font-size: ${nameSize * .7}pt;
    font-weight: 700; font-variant-numeric: tabular-nums; }
  .score small { font-size: .57em; font-weight: 500; color: #394d49; }
  footer { padding: 4mm 0; text-align: center; font-size: 11pt; border-bottom: 1mm solid; }
</style>
</head>
<body>${sheets}</body>
</html>`;
}
