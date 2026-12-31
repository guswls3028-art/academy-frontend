import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { handbooks, handbookSections, teacherShortcuts, type HandbookPage } from "./handbookData";
import teacherPdf from "./documents/teacher-pc.pdf?url";
import studentPdf from "./documents/student-app.pdf?url";
import GuideVideo from "./GuideVideo";
import FeatureGuideReader from "./FeatureGuideReader";
import styles from "./WorkspaceHandbook.module.css";

const chapterPdfs = import.meta.glob<string>("./documents/chapters/*.pdf", { eager: true, query: "?url", import: "default" });

function HandbookIllustration({ page }: { page: HandbookPage }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if ("example" in page) return <div className={styles.example}>
    <strong>{page.example.title}</strong>
    <dl>{page.example.rows.map(([term, value]) => <div key={term + value}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
  </div>;
  return <figure className={styles.figure}>
    {failed ? <div role="status">화면 예시를 불러오지 못했습니다. 아래 순서로 계속 읽을 수 있습니다.{" "}
      <button type="button" onClick={() => { setAttempt(attempt + 1); setFailed(false); }}>그림 다시 보기</button>
    </div> : <a href={page.fullImage ?? page.image} target="_blank" rel="noreferrer" aria-label={`${page.title} 그림 크게 보기 (새 창)`}>
      <img src={attempt ? `${page.image}?retry=${attempt}` : page.image} alt={page.alt} onError={() => setFailed(true)} />
      <span aria-hidden="true">그림 크게 보기 ↗</span>
    </a>}
    <figcaption>{page.alt}</figcaption>
  </figure>;
}

function selection(params: URLSearchParams) {
  const key: keyof typeof handbooks = params.get("handbook") === "student" ? "student" : "teacher";
  const number = Number(params.get("sheet"));
  const chapters = handbooks[key].chapters;
  const chapter = chapters.find(item => item.id === params.get("chapter")) ?? chapters[0];
  const total = chapter.pages.length;
  const index = Number.isSafeInteger(number) ? Math.max(0, Math.min(number - 1, total - 1)) : 0;
  return { key, chapter, index };
}

type MenuItem = { to: string; label: string };

export default function WorkspaceHandbook({ mobileTeacher = false, menuItems, firstLesson }: {
  mobileTeacher?: boolean;
  menuItems?: MenuItem[];
  firstLesson?: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const { key, chapter, index } = selection(params);
  const book = handbooks[key];
  const chapterIndex = book.chapters.indexOf(chapter);
  const page = chapter.pages[index];
  const sections = handbookSections(chapter);
  const activeSection = sections.find(group => index >= group.start && index < group.start + group.pages.length);
  const previous = chapter.pages[index - 1]?.title ?? book.chapters[chapterIndex - 1]?.title;
  const next = chapter.pages[index + 1]?.title ?? book.chapters[chapterIndex + 1]?.title;
  const resultLabel = page.resultImage?.linkLabel ?? "등록 완료 화면 보기";
  const chapterPdf = chapterPdfs[`./documents/chapters/${chapter.id}.pdf`];
  const menu = key === "teacher" && menuItems?.find(({ to }) =>
    page.menuPath === to || page.menuPath?.startsWith(`${to}/`));
  const headingId = useId();
  const sheetHeading = useRef<HTMLHeadingElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const pager = useRef<HTMLElement>(null);
  const focusAfterTurn = useRef(false);
  const [featureOpen, setFeatureOpen] = useState(false);
  const legacyLink = params.has("guideBook") || params.has("guidePage");
  const legacyOpen = legacyLink || featureOpen;

  function openSearch() {
    const search = document.getElementById(mobileTeacher ? "guide-search-teacher" : "guide-search-admin");
    search?.focus({ preventScroll: true });
    search?.scrollIntoView({ block: "center" });
  }

  useLayoutEffect(() => {
    const nav = contents.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && active && active.offsetHeight && nav.scrollHeight > nav.clientHeight) {
      const offset = active.getBoundingClientRect().top - nav.getBoundingClientRect().top;
      if (offset < 36 || offset + active.offsetHeight > nav.clientHeight - 12) {
        nav.scrollTop += offset - nav.clientHeight / 2;
      }
    }
    if (!focusAfterTurn.current) return;
    focusAfterTurn.current = false;
    const heading = sheetHeading.current;
    heading?.focus({ preventScroll: true });
    if (heading && pager.current) {
      const rect = heading.getBoundingClientRect();
      if (rect.top < pager.current.getBoundingClientRect().bottom || rect.bottom > window.innerHeight - 80) {
        heading.scrollIntoView({ block: "start" });
      }
    }
  }, [key, chapter.id, index]);

  function turn(nextKey: keyof typeof handbooks, nextIndex: number, chapterId = handbooks[nextKey].chapters[0].id) {
    const next = new URLSearchParams(window.location.search);
    const current = selection(next);
    if (nextKey === current.key && nextIndex === current.index && chapterId === current.chapter.id) {
      sheetHeading.current?.focus();
      return;
    }
    next.set("handbook", nextKey);
    if (chapterId === handbooks[nextKey].chapters[0].id) next.delete("chapter");
    else next.set("chapter", chapterId);
    next.set("sheet", String(nextIndex + 1));
    focusAfterTurn.current = true;
    setParams(next, { preventScrollReset: true });
  }

  function step(offset: number) {
    const current = selection(new URLSearchParams(window.location.search));
    const sheet = current.index + offset;
    if (sheet >= 0 && sheet < current.chapter.pages.length) {
      turn(current.key, sheet, current.chapter.id);
      return;
    }
    const chapters = handbooks[current.key].chapters;
    const adjacent = chapters[chapters.indexOf(current.chapter) + offset];
    if (adjacent) turn(current.key, offset > 0 ? 0 : adjacent.pages.length - 1, adjacent.id);
  }

  return <>
    <section className={styles.reader} data-book={key} aria-labelledby={headingId}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={headingId}>그림으로 보는 사용 가이드</h2>
          <button type="button" className={styles.searchJump} onClick={openSearch}>업무 검색</button>
        </div>
        <div className={styles.toolbar}>
          <div className={styles.switcher} role="group" aria-label="읽을 가이드">
            {(["teacher", "student"] as const).map((id) => <button type="button" key={id} aria-pressed={key === id}
              onClick={() => turn(id, 0)}>{handbooks[id].title}</button>)}
          </div>
          <a className={styles.download} href={key === "teacher" ? teacherPdf : studentPdf}
            download={`학원플러스_${key === "teacher" ? "선생님용" : "학생앱"}_가이드.pdf`}
            aria-label={`${book.title} PDF 다운로드`}><span>{book.title}&nbsp;</span>PDF 다운로드</a>
        </div>
      </header>
      {key === "teacher" && <div className={styles.recommended}>
        <nav className={styles.shortcuts} aria-label="추천 읽기 순서">
          {teacherShortcuts.map(item => <button type="button" key={item.chapterId}
            onClick={() => turn("teacher", item.index, item.chapterId)}>{item.label} <span aria-hidden="true">→</span></button>)}
        </nav>
        {chapter.id === "first" && index < 5 && firstLesson}
      </div>}
      <div className={styles.paper}>
        <nav className={styles.contents} aria-label={`${book.title} 목차`}>
          {key === "teacher" ? <label className={styles.chapterPicker}>
            <span>업무별 목차</span>
            <select value={chapter.id} onChange={event => turn(key, 0, event.target.value)}>
              {book.chapters.map((item, i) => <option key={item.id} value={item.id}>{i + 1}장 {item.title}</option>)}
            </select>
          </label> : <strong>목차</strong>}
          <div ref={contents} className={styles.pageList}>
            {sections.map(group => <div className={styles.contentsGroup} key={group.start}>
              {group.title && <p className={styles.groupTitle}>{group.title}</p>}
              <ol start={group.start + 1}>{group.pages.map((entry, i) => <li key={entry.title}>
                <button type="button" aria-current={group.start + i === index ? "page" : undefined}
                  onClick={() => turn(key, group.start + i, chapter.id)}><span>{String(group.start + i + 1).padStart(2, "0")}</span>{entry.title}</button>
              </li>)}</ol>
            </div>)}
          </div>
          <label className={styles.mobileContents}>
            <span>{key === "teacher" ? "이 단원의 업무" : "목차"}</span>
            <select value={index} onChange={event => turn(key, Number(event.target.value), chapter.id)}>
              {sections.map(group => {
                const options = group.pages.map((entry, i) => <option value={group.start + i} key={entry.title}>{group.start + i + 1}. {entry.title}</option>);
                return group.title ? <optgroup key={group.start} label={group.title}>{options}</optgroup> : options;
              })}
            </select>
          </label>
        </nav>
        <div className={styles.sheet}>
          <nav ref={pager} className={styles.pager} aria-label="가이드 쪽 이동">
            <button type="button" disabled={!previous} title={previous} onClick={() => step(-1)}>
              {index === 0 && previous ? "← 이전 단원" : "← 이전 쪽"}
              {previous && <small aria-hidden="true">{previous}</small>}
            </button>
            <span aria-live="polite" aria-atomic="true">
              {activeSection?.title && <b>{activeSection.title}</b>} {index + 1} / {chapter.pages.length}쪽
            </span>
            <button type="button" disabled={!next} title={next} onClick={() => step(1)}>
              {index === chapter.pages.length - 1 && next ? "다음 단원 →" : "다음 쪽 →"}
              {next && <small aria-hidden="true">{next}</small>}
            </button>
            <div aria-hidden="true" className={styles.progress}>
              {sections.flatMap(group => group.pages.map((entry, i) => (
                <i key={entry.title} data-start={i === 0} data-filled={group.start + i <= index} />
              )))}
            </div>
          </nav>
          <div className={styles.spread} key={chapter.id + index}>
            <h3 ref={sheetHeading} tabIndex={-1}>{page.title}</h3>
            <div className={styles.entry}>
              <p className={styles.route}>{page.start}</p>
              {menu && <a className={styles.menuLink} href={page.menuPath} target="_blank" rel="noreferrer">
                {menu.label} 메뉴 열기 <span>(새 탭)</span>
              </a>}
            </div>
            {mobileTeacher && chapter.id === "first" && index === 0 &&
              <p className={styles.orientation}>PC 화면은 모바일 메뉴의 ‘전체 업무’에서 여세요.</p>}
            <div className={styles.lesson}>
              <HandbookIllustration page={page} />
              <div>
                <ol className={styles.steps}>{page.steps.map((text) => <li key={text}>{text}</li>)}</ol>
                {(page.done || page.resultImage) && <p className={styles.done}><strong>완료 확인</strong> {page.done}
                  {page.resultImage && <a className={styles.resultLink} href={page.resultImage.fullImage} target="_blank"
                    rel="noreferrer" aria-label={resultLabel + " (새 탭)"}>
                    {page.resultImage.linkLabel && <img src={page.resultImage.image} alt={page.resultImage.alt} />}
                    {resultLabel} ↗</a>}
                </p>}
                {page.recovery && <details className={styles.help}><summary>막혔을 때</summary><p>{page.recovery}</p></details>}
              </div>
            </div>
            {page.related && <nav className={styles.related} aria-label="함께 볼 업무">
              {page.related.map(title => <button type="button" key={title}
                onClick={() => turn(key, chapter.pages.findIndex(entry => entry.title === title), chapter.id)}>
                {title} <span aria-hidden="true">→</span>
              </button>)}
            </nav>}
            {page.video && <GuideVideo source={page.video} title={page.title} label={page.videoLabel} />}
            {key === "teacher" && chapterPdf && <a className={styles.chapterDownload} href={chapterPdf}
              download={`학원플러스_${chapter.title}_가이드.pdf`}>{chapter.title} 편 PDF 다운로드</a>}
          </div>
        </div>
      </div>
    </section>
    <details className={styles.more} open={legacyLink || undefined} onToggle={(event) => setFeatureOpen(event.currentTarget.open)}>
      <summary>알림톡·영상·엑셀·정오표 상세 설명서</summary>
      {legacyOpen && <FeatureGuideReader />}
    </details>
  </>;
}
