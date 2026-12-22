import { escapeHtml, formatNumber, formatPercent } from "./reportFormat";

type ScoredItem = {
  unit?: string;
  question_id: number;
  number?: number | null;
  score: number;
  max_score: number;
  valid: boolean;
};

export const UNITS_PER_CHART = 6;
export const EXTRA_UNITS_PER_PAGE = UNITS_PER_CHART * 3;

export function summarizeUnits(items: ScoredItem[], accuracy: Record<number, number>) {
  const grouped = new Map<string, ScoredItem[]>();
  for (const item of items) {
    if (!item.unit || !item.valid) continue;
    const group = grouped.get(item.unit) ?? [];
    group.push(item);
    grouped.set(item.unit, group);
  }
  return [...grouped].map(([name, questions], index) => {
    const earned = questions.reduce((sum, item) => sum + item.score, 0);
    const possible = questions.reduce((sum, item) => sum + item.max_score, 0);
    const rates = questions.map(item => accuracy[item.question_id]);
    const review = questions.filter(item => item.score < item.max_score);
    return {
      name, index: index + 1, earned, possible, count: questions.length,
      pct: earned / possible * 100,
      loss: Math.round((possible - earned) * 100) / 100,
      review: review.flatMap(item => item.number == null ? [] : [item.number]),
      // This is an unweighted mean of published item accuracies, not a class score.
      classAccuracy: rates.every(Number.isFinite) ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : null,
    };
  });
}

type Unit = ReturnType<typeof summarizeUnits>[number];

function radar(groups: Unit[], primary: string) {
  // Numeric keys point to the adjacent table, so even long unit names never collide.
  const point = (i: number, radius: number) => {
    const angle = i * 2 * Math.PI / groups.length - Math.PI / 2;
    return [92 + Math.cos(angle) * radius, 87 + Math.sin(angle) * radius];
  };
  const polygon = (scale?: number) => groups.map((group, i) =>
    point(i, 61 * (scale ?? group.pct / 100)).join(",")).join(" ");
  return `<svg class="unit-radar" viewBox="0 0 184 174" role="img" aria-label="단원별 내 득점률">
    <desc>${escapeHtml(groups.map(g => `${g.name} ${formatPercent(g.pct)}`).join(", "))}</desc>
    ${[1, .75, .5, .25].map(n => `<polygon points="${polygon(n)}" fill="none" stroke="#cbd5e1"/>`).join("")}
    ${groups.map((group, i) => {
      const [x, y] = point(i, 61);
      const [tx, ty] = point(i, 76);
      return `<line x1="92" y1="87" x2="${x}" y2="${y}" stroke="#d8e2ed"/>
        <text x="${tx}" y="${ty + 4}" text-anchor="middle" fill="#334155" font-size="13" font-weight="700">${group.index}</text>`;
    }).join("")}
    <polygon points="${polygon()}" stroke="${primary}" stroke-width="2" fill="${primary}" fill-opacity=".14"/>
    ${groups.map((group, i) => {
      const [x, y] = point(i, 61 * group.pct / 100);
      return `<circle cx="${x}" cy="${y}" r="3.8" fill="${primary}" stroke="#fff" stroke-width="1.4"/>`;
    }).join("")}
  </svg>`;
}

export function renderUnitAnalysis(units: Unit[], primary: string, count: number, offset = 0) {
  const groups = units.slice(offset, offset + UNITS_PER_CHART);
  if (!groups.length) return "";
  const showRadar = groups.length >= 3;
  const hasRates = groups.some(group => group.classAccuracy != null);
  const coverage = units.reduce((sum, group) => sum + group.count, 0);
  const priority = units.filter(unit => unit.loss > 0).sort((a, b) => b.loss - a.loss || a.pct - b.pct)[0];
  const range = units.length > groups.length ? `${offset + 1}–${offset + groups.length} / ${units.length}단원 · ` : "";
  const caption = offset === 0 && priority ? `<div class="unit-priority"><strong>먼저 복습할 단원</strong>
    ${escapeHtml(priority.name)} · 감점 ${formatNumber(priority.loss)}점${priority.review.length ? ` · ${priority.review.slice(0, 6).join(", ")}번${priority.review.length > 6 ? ` 외 ${priority.review.length - 6}개` : ""}` : ""}</div>` : "";
  return `<section class="section unit-analysis">
    <div class="section-heading"><h2>단원별 성적</h2><span>${range}기록 ${count}문항 중 ${coverage}문항 분석</span></div>
    <div class="unit-layout">
      ${showRadar ? radar(groups, primary) : ""}
      <table class="unit-table">
        <thead><tr><th>단원</th><th>문항</th><th>득점 / 배점</th><th>내 득점률</th>${hasRates ? "<th>반 정답률</th>" : ""}</tr></thead>
        <tbody>${groups.map(group => `<tr${priority === group ? ' class="unit-focus"' : ""}>
          <th scope="row"><b>${group.index}</b> ${escapeHtml(group.name)}</th>
          <td>${group.count}</td><td>${formatNumber(group.earned)} / ${formatNumber(group.possible)}</td>
          <td><strong>${formatPercent(group.pct)}</strong><div class="meter"><div style="width:${group.pct}%"></div></div></td>
          ${hasRates ? `<td>${formatPercent(group.classAccuracy)}</td>` : ""}
        </tr>`).join("")}</tbody>
      </table>
    </div>
    ${caption}
    ${hasRates ? '<div class="unit-note">내 득점률은 부분점수를 포함합니다. 반 정답률은 해당 문항별 정답률의 평균입니다.</div>' : ""}
  </section>`;
}
