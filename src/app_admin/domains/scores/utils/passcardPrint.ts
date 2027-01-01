import { escapeHtml } from "./reportFormat";

export type PasscardDensity = 2 | 4 | 6;

export type PasscardSlot = {
  date: string;
  start: string;
  end?: string;
  room?: string;
};

export type PasscardRow = {
  name: string;
  status: "passed" | "required" | "confirmed" | "pending" | "review";
  slots: PasscardSlot[];
};

export type PasscardDocument = {
  lecture: string;
  session: string;
  date: string;
  rows: PasscardRow[];
};

const labels = {
  passed: "합격",
  required: "클리닉 대상",
  confirmed: "예약 확정",
  pending: "승인 대기",
  review: "확인 필요",
};

// Use ink, not a CSS background, so the reverse type survives background-free printing.
function statusMark(status: PasscardRow["status"]) {
  const dark = status !== "passed" && status !== "review";
  return `<svg class="mark" viewBox="0 0 112 36" role="img" aria-label="${labels[status]}">
    <rect x="1" y="1" width="110" height="34" stroke="#111" stroke-width="2" fill="${dark ? "#111" : "white"}"/>
    <text x="56" y="24" text-anchor="middle" font-size="17" font-weight="bold" fill="${dark ? "white" : "#111"}">${labels[status]}</text>
  </svg>`;
}

function slotDay(date: string, documentDate: string) {
  const d = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) return escapeHtml(date);
  const year = documentDate.startsWith(date.slice(0, 4)) ? "" : `${d.getUTCFullYear()}/`;
  return `${year}${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]})`;
}

function schedule(slots: PasscardSlot[], documentDate: string) {
  const days = new Map<string, PasscardSlot[]>();
  for (const slot of slots) {
    const day = days.get(slot.date) ?? [];
    day.push(slot);
    days.set(slot.date, day);
  }
  return `<dl>${Array.from(days, ([date, entries]) => {
    const commonRoom = entries.every((entry) => entry.room === entries[0].room) && entries[0].room;
    const times = entries.map(({ start, end, room }) => {
      const range = end ? `${start}–${end}` : start;
      return `<span>${escapeHtml(range)}</span>${room && !commonRoom ? ` ${escapeHtml(room)}` : ""}`;
    });
    return `<div><dt>${slotDay(date, documentDate)}</dt><dd>${times.join(" · ")}${commonRoom ? ` ${escapeHtml(commonRoom)}` : ""}</dd></div>`;
  }).join("")}</dl>`;
}

function body({ status, slots }: PasscardRow, date: string) {
  if (status === "passed") {
    return `<section class="notice"><h2>합격</h2><p>클리닉을 신청할 필요가 없습니다.</p></section>`;
  }
  if (status === "review") {
    return `<section class="notice"><h2>확인 필요</h2><p>선생님께 클리닉 대상 여부를 확인해 주세요.</p></section>`;
  }
  if (status === "required") {
    return `<section>
      <h2>클리닉 가능 시간</h2>
      ${slots.length ? schedule(slots, date) : "<p>선생님과 가능한 시간을 먼저 확인해 주세요.</p>"}
      <div class="choices">${[1, 2].map((rank) =>
        `<div><b>${rank}지망</b><i></i>월<i></i>일<i></i>시<i></i>분</div>`
      ).join("")}</div>
    </section>`;
  }
  const confirmed = status === "confirmed";
  return `<section>
    <h2>${confirmed ? "확정된 클리닉 시간" : "신청한 클리닉 시간"}</h2>
    ${slots.length ? schedule(slots, date) : "<p>선생님께 예약 시간을 확인해 주세요.</p>"}
    ${confirmed ? "" : "<p>아직 예약이 확정되지 않았습니다.</p>"}
  </section>`;
}

function card(doc: PasscardDocument, row: PasscardRow, index: number) {
  const total = String(doc.rows.length).padStart(3, "0");
  const serial = String(index + 1).padStart(total.length, "0");
  return `<article class="passcard" data-status="${row.status}">
    <div class="passcard-content">
      <header>
        <div class="meta"><b>패스카드</b><span>${escapeHtml(doc.date)}</span><code>${serial}/${total}</code></div>
        <div class="identity"><h1>${escapeHtml(row.name)}</h1>${statusMark(row.status)}</div>
        <p>${[doc.lecture, doc.session].filter(Boolean).map(escapeHtml).join(" · ")}</p>
      </header>
      ${body(row, doc.date)}
      <footer>하원할 때 선생님께 제출해 주세요.</footer>
    </div>
  </article>`;
}

export function buildPasscardHtml(doc: PasscardDocument, density: PasscardDensity = 4): string {
  const pages: string[] = [];
  for (let i = 0; i < doc.rows.length; i += density) {
    const cards = doc.rows.slice(i, i + density).map((row, j) => card(doc, row, i + j));
    pages.push(`<main class="passcard-page">${cards.join("")}</main>`);
  }
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>패스카드 · ${escapeHtml(doc.lecture)} · ${escapeHtml(doc.session)}</title>
<style>${styles}</style></head><body class="density-${density}">${pages.join("")}</body></html>`;
}

// Check at print size after the preview fonts load. Screen zoom can change wrapping.
export function hasPasscardOverflow(doc: Document): boolean {
  doc.documentElement.classList.add("measure");
  try {
    return Array.from(doc.querySelectorAll(".passcard-content")).some((box) =>
      !box.clientWidth || !box.clientHeight || box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight
    );
  } finally {
    doc.documentElement.classList.remove("measure");
  }
}

const styles = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  body, h1, h2, p, dl, dd { margin: 0; }
  body {
    color: #111;
    font: 10pt/1.42 "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "NanumGothic", sans-serif;
    font-variant-numeric: tabular-nums;
    word-break: keep-all;
    overflow-wrap: anywhere;
    --space: 3mm;
    --inset: 4mm;
  }
  .density-2 { font-size: 12pt; --inset: 6mm; }
  .density-6 { font-size: 9pt; --space: 1.6mm; --inset: 3mm; }
  .passcard-page {
    position: relative;
    width: 210mm;
    height: 296.8mm;
    padding: 8mm;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: repeat(2, minmax(0, 1fr));
    background: white;
    break-inside: avoid;
  }
  .passcard-page + .passcard-page { break-before: page; }
  .density-2 .passcard-page { grid-template-columns: minmax(0, 1fr); }
  .density-6 .passcard-page { grid-template-rows: repeat(3, minmax(0, 1fr)); }
  .passcard-page::before, .passcard-page::after {
    content: "";
    position: absolute;
    inset: 50% 8mm auto;
    border-top: .25mm dashed #777;
    pointer-events: none;
  }
  .density-6 .passcard-page::before {
    top: calc((100% + 8mm) / 3);
    bottom: calc((100% + 8mm) / 3);
    border-bottom: .25mm dashed #777;
  }
  .passcard-page::after {
    inset: 8mm auto 8mm 50%;
    border-top: 0;
    border-left: .25mm dashed #777;
  }
  .density-2 .passcard-page::after { display: none; }
  .passcard {
    min-width: 0;
    min-height: 0;
    border: .35mm solid;
    margin: 2.5mm;
    padding: var(--inset);
  }
  .passcard-content {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--space);
    overflow: auto;
  }
  header, footer { flex: none; }
  header { border-bottom: .45mm solid; padding-bottom: var(--space); }
  .meta, .identity { display: flex; gap: .8em; align-items: center; }
  .meta { font-size: .88em; }
  .meta b { letter-spacing: .1em; white-space: nowrap; }
  code { margin-left: auto; font: bold 1.06em monospace; }
  .identity { justify-content: space-between; margin: var(--space) 0; }
  h1 { font-size: 1.85em; letter-spacing: .035em; line-height: 1.15; }
  .mark { width: 8em; flex: none; }
  section {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--space);
  }
  h2 { font-size: 1.1em; }
  .notice { text-align: center; }
  .notice h2 { font-size: 2.1em; }
  .passcard[data-status="passed"] h2 { font-size: 3em; letter-spacing: .12em; }
  dl > div { display: flex; gap: .8em; }
  dl > div + div { margin-top: .2em; }
  dt { flex: none; font-weight: bold; }
  dd span { white-space: nowrap; }
  .choices { margin-top: auto; }
  .choices > div { display: flex; align-items: end; min-height: 10mm; }
  .density-6 .choices > div { min-height: 7.5mm; }
  .choices i { flex: 1; margin: 0 .2em .15em .65em; border-bottom: .25mm solid; }
  footer { text-align: center; border-top: .25mm solid; padding-top: var(--space); font-size: .95em; }

  @media screen {
    body { background: #eceef1; padding: 8px 0; container-type: inline-size; }
    .passcard-page { box-shadow: 0 1px 5px #0002; margin: 0 auto 12px; }
    html:not(.measure) .passcard-page { zoom: min(1, calc(100cqw / 210mm)); }
  }
`;
