import { mkdir } from "node:fs/promises";
import path from "node:path";

const css = `
@page { size: A4 landscape; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font: 12pt/1.52 "Malgun Gothic", "Noto Sans CJK KR", sans-serif; color: #1a3041; word-break: keep-all; overflow-wrap: anywhere; }
section { width: 297mm; height: 209.8mm; padding: 11mm 14mm 9mm; display: flex; flex-direction: column; break-after: page; }
section:last-child { break-after: auto; }
header, footer { display: flex; justify-content: space-between; align-items: center; font-size: 9.5pt; color: #406477; }
header { border-bottom: 1.2pt solid #186e74; padding-bottom: 3mm; }
header b { color: #17636a; letter-spacing: .04em; }
footer { border-top: .5pt solid #bdd0d6; margin-top: auto; padding-top: 2mm; }
footer a, a { color: #175e70; text-decoration: none; }
footer nav { display: flex; gap: 6mm; }
footer a { text-decoration: underline; text-underline-offset: 2pt; }
.page-title { font-size: 23pt; line-height: 1.28; margin: 5mm 0 1mm; letter-spacing: -.025em; }
.route { color: #526977; font-size: 10.5pt; margin: 0 0 4mm; }
main { display: grid; grid-template-columns: 1.18fr 1fr; gap: 7mm; align-items: start; }
main.reference { grid-template-columns: 1.95fr 1fr; }
main.procedure { grid-template-columns: 30fr 70fr; }
figure { margin: 0; } figure img { display: block; width: 100%; max-height: 120mm; object-fit: contain; object-position: left top; }
.reference img { max-height: 134mm; }
figcaption { color: #465c6a; font-size: 10pt; line-height: 1.4; margin-top: 2mm; }
.paired figure:first-child img { max-height: 74mm; } .paired figure + figure { margin-top: 3mm; } .paired figure + figure img { max-height: 38mm; }
.reference .paired { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4mm; align-items: start; }
.reference .paired figure + figure { margin-top: 0; }
.reference .paired figure img { max-height: 113mm; }
.example { background: #f0f5f5; border-top: 2pt solid #27747b; padding: 4mm; }
.section-label { display: block; font-size: 11pt; margin: 0 0 1mm; color: #12636a; }
dl { margin: 2mm 0 0; } dl div { border-top: .4pt solid #c8d8d8; padding: 2mm 0; } dt { color: #42616c; font-weight: 700; font-size: 9.5pt; } dd { margin: 1mm 0 0; font-size: 11pt; }
ol { margin: 0; padding-left: 1.6em; } li { margin-bottom: 2mm; } li::marker { color: #12636a; font-weight: 700; }
aside { border-left: 2pt solid #257d78; background: #f0f6f5; padding: 2mm 3mm; margin-top: 3mm; }
aside p, .help p { margin: 0; font-size: 10.8pt; white-space: pre-line; }
.help { margin-top: 3mm; }
.video { display: inline-block; margin-top: 4mm; padding-bottom: .5mm; font-size: 10pt; border-bottom: .6pt solid #39818a; }
.index .page-title { margin: 6mm 0 1.5mm; font-size: 28pt; } .index .route { margin-bottom: 5mm; }
.index main { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 9mm; row-gap: 0; }
.index main a { display: flex; align-items: baseline; justify-content: space-between; gap: 2mm; border-bottom: .45pt solid #ccdadd; padding: 1.4mm 0; font-size: 10pt; }
.index main a span { color: #1c3543; } .index main a b { white-space: nowrap; font-size: 9pt; font-variant-numeric: tabular-nums; }
.index-group-label { grid-column: 1 / -1; margin-top: 3mm; color: #12636a; font-size: 10pt; font-weight: 700; }
.index-group-label:first-child { margin-top: 0; }
.cover { background: #f6faf9; } .cover .page-title { font-size: 36pt; margin-top: 11mm; } .cover main a { padding: 3mm 0; font-size: 13pt; }
.cover.with-shortcuts .page-title { margin-top: 5mm; }
.cover.with-shortcuts main a { padding: 1.9mm 0; }
.cover main a.shortcut { border-color: #8ab8b6; font-size: 11.5pt; }
.related { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1mm 5mm; margin: 3mm 0 1mm; font-size: 9.5pt; }
.related strong { color: #12636a; }
.related a { text-decoration: underline; text-underline-offset: 2pt; }
.related a span { white-space: nowrap; }
.tight main { font-size: 10.8pt; line-height: 1.42; } .tight main li { margin-bottom: 1.4mm; } .tight aside p, .tight .help p { font-size: 10pt; }
.tight.index main a { padding: .9mm 0; }
.tight.index .index-group-label { margin-top: 1.5mm; }
`;

export async function printTeacherHandbook(browser, chapters, output, { escape, illustration }) {
  const name = "선생님용 업무 가이드";
  const folder = path.join(output, "chapters");
  await mkdir(folder, { recursive: true });
  const prepared = await Promise.all(chapters.map(async (chapter, index) => ({
    ...chapter, chapterLabel: `${index + 1}장 ${chapter.title}`,
    pages: await Promise.all(chapter.pages.map(async item => ({
      title: item.title,
      section: item.section,
      related: (item.related ?? []).map(title => {
        const target = chapter.pages.findIndex(page => page.title === title);
        if (target < 0 || target !== chapter.pages.findLastIndex(page => page.title === title)) {
          throw new Error(`Expected one related task "${title}" in ${chapter.id} for "${item.title}"`);
        }
        return { title, target };
      }),
      body: `<p class="route">${escape(item.start)}</p>
        <main class="${"example" in item ? "procedure" : !item.done ? "reference" : "lesson"}">
        ${await illustration(item)}<div><h2>따라 하기</h2><ol>${item.steps.map(text => "<li>" + escape(text) + "</li>").join("")}</ol>
        ${item.done ? "<aside><h2>완료 확인</h2><p>" + escape(item.done) + "</p></aside>" : ""}
        ${item.recovery ? '<div class="help"><h2>막혔을 때</h2><p>' + escape(item.recovery) + "</p></div>" : ""}
        ${item.video ? `<a class="video" href="https://hakwonplus.com${escape(item.video.src)}">${escape(item.videoLabel ?? "시연 영상 열기")} · ${escape(item.video.duration)}</a>` : ""}</div></main>`,
    }))),
  })));

  async function save(selected, filename, whole) {
    const numbered = [];
    const documentTitle = whole ? `학원플러스 ${name}` : `${selected[0].chapterLabel} · 학원플러스 ${name}`;
    const heading = (level, title) => `<h${level} class="page-title">${escape(title)}</h${level}>`;
    const fullContents = '<a href="#contents">전체 목차</a>';
    const wrap = (id, className, sectionTitle, body, links = "") => {
      const number = numbered.length + 1;
      numbered.push(`<section id="${id}" class="${className}"><header><b>학원플러스</b><span>${escape(sectionTitle)}</span></header>${body}
        <footer>${links ? `<nav aria-label="PDF 목차">${links}</nav>` : `<span>${escape(documentTitle)}</span>`}<span>${number}</span></footer></section>`);
    };
    const row = (id, title, number, className = "") => `<a class="${className}" href="#${id}"><span>${escape(title)}</span><b>${number} 쪽</b></a>`;
    const groupLabel = title => `<div class="index-group-label">${escape(title)}</div>`;
    if (whole) {
      let offset = 2;
      const shortcuts = [];
      const rows = selected.map(ch => {
        const link = row(ch.id, ch.chapterLabel, offset);
        for (const [i, p] of ch.pages.entries()) {
          if (p.section?.shortcut) shortcuts.push(row(ch.id + "-" + i, p.section.shortcut, offset + 1 + i, "shortcut"));
        }
        offset += ch.pages.length + 1;
        return link;
      });
      const quickLinks = shortcuts.length ? groupLabel("업무 바로가기") + shortcuts.join("") + groupLabel("전체 단원") : "";
      wrap("contents", shortcuts.length ? "index cover with-shortcuts" : "index cover", name, `${heading(1, name + " 전체 목차")}<p class="route">처음 사용하는 날은 ‘첫 수업 준비’부터, 수업 중에는 필요한 업무를 눌러 바로 이동하세요.</p><main>${quickLinks}${rows.join("")}</main>`);
    }
    for (const ch of selected) {
      const first = numbered.length + 2;
      const rows = ch.pages.map((p, i) => (p.section ? groupLabel(p.section.title) : "") + row(ch.id + "-" + i, p.title, first + i));
      wrap(ch.id, "index", name, `${heading(whole ? 2 : 1, ch.chapterLabel)}<p class="route">업무를 선택하면 해당 쪽으로 이동합니다.</p><main>${rows.join("")}</main>`, whole ? fullContents : "");
      const chapterContents = `<a href="#${ch.id}">이 장 목차</a>`;
      for (const [i, p] of ch.pages.entries()) {
        const links = p.related.map(({ title, target }) =>
          `<a href="#${ch.id}-${target}">${escape(title)} <span>· ${first + target}쪽</span></a>`);
        const related = links.length ? `<nav class="related" aria-label="함께 볼 업무"><strong>함께 볼 업무</strong>${links.join("")}</nav>` : "";
        wrap(ch.id + "-" + i, "", ch.title, heading(whole ? 3 : 2, p.title) + p.body + related, whole ? chapterContents + fullContents : chapterContents);
      }
    }
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>${escape(documentTitle)}</title><style>${css}</style><body>${numbered.join("")}</body></html>`, { timeout: 120000 });
      await page.evaluate(async () => {
        // Chromium builds the PDF outline from headings. Keep the repeated action and example labels in the page body.
        for (const label of document.querySelectorAll("main h2")) {
          const strong = document.createElement("strong");
          strong.className = "section-label";
          strong.textContent = label.textContent;
          label.replaceWith(strong);
        }
        await Promise.all([document.fonts.ready, ...Array.from(document.images, img => img.decode())]);
      });
      const overflow = await page.evaluate(() => {
        const outside = el => (el.querySelector(".related") ?? el.querySelector("main")).getBoundingClientRect().bottom > el.querySelector("footer").getBoundingClientRect().top + 1 ||
          el.querySelector("footer").getBoundingClientRect().bottom > el.getBoundingClientRect().bottom - 10;
        return [...document.querySelectorAll("section")].filter(el => {
          if (!outside(el)) return false;
          el.classList.add("tight");
          return outside(el);
        }).map(el => el.id);
      });
      if (overflow.length) throw new Error("Handbook page overflow: " + overflow.join(", "));
      await page.pdf({ path: filename, preferCSSPageSize: true, printBackground: true, tagged: true, outline: true, timeout: 120000 });
    } finally { await page.close(); }
  }
  await save(prepared, path.join(output, "teacher-pc.pdf"), true);
  for (const chapter of prepared) await save([chapter], path.join(folder, chapter.id + ".pdf"), false);
}
