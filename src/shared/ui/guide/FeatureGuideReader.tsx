import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import books from "./content/feature-guide-books.json";
import summary from "./content/feature-guide-summary.json";
import styles from "./FeatureGuideReader.module.css";

type BookKey = "summary" | "detail";
type GuidePage = (typeof books.summary.pages)[number];
type Reveal = "heading" | "select";

const stepTitle = /^.+? (\d{2}) - (.+)$/;

const sections = [
  { start: 1, title: "설명서 안내" },
  ...summary.features.map(({ detailPage }) => ({ start: detailPage, title: books.detail.pages[detailPage - 1].title })),
  { start: 28, title: "수업 운영" },
  { start: 35, title: "수업 도구와 소통" },
  { start: 41, title: "맞춤 개발과 도입 검수" },
].map(({ start, title }, index, all) => ({
  start, title, end: (all[index + 1]?.start ?? books.detail.pages.length + 1) - 1,
}));

function pageOptions(pages: GuidePage[], start: number) {
  return pages.map((item, index) => (
    <option key={item.src} value={start + index}>{start + index}. {item.title.match(stepTitle)?.[2] ?? item.title}</option>
  ));
}

function PageImage({ page, enlarged = false }: { page: GuidePage; enlarged?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (failed) return (
    <div className={styles.failure} role="status">
      <p>설명서 이미지를 불러오지 못했습니다. 다시 불러오거나 아래 글 안내를 확인해 주세요.</p>
      <button type="button" onClick={() => { setAttempt(attempt + 1); setFailed(false); }}>이미지 다시 불러오기</button>
    </div>
  );
  const source = (url: string) => attempt ? `${url}?retry=${attempt}` : url;
  const sizes = enlarged ? undefined : "(max-width: 700px) calc(100vw - 48px), (max-width: 1240px) 90vw, 1180px";
  return <picture key={attempt}>
    <source type="image/webp" sizes={sizes} srcSet={enlarged ? source(page.largeSrc) : `${source(page.src)} 1000w, ${source(page.largeSrc)} 2200w`} />
    <img src={source(enlarged ? page.fallbackLargeSrc : page.fallbackSrc)}
      srcSet={enlarged ? undefined : `${source(page.fallbackSrc)} 1000w, ${source(page.fallbackLargeSrc)} 2200w`}
      sizes={sizes} width={page.width} height={page.height} alt={page.title} decoding="async"
      loading={enlarged ? "eager" : "lazy"} onError={() => setFailed(true)} />
  </picture>;
}

/** Public, synthetic-only documentation; does not grant access to product actions. */
export default function FeatureGuideReader({ mode = "app" }: { mode?: "app" | "public" }) {
  const [params, setParams] = useSearchParams();
  const bookKey: BookKey = params.get("guideBook") === "detail" ? "detail" : "summary";
  const book = books[bookKey];
  const requestedPage = Number(params.get("guidePage"));
  const pageNumber = Number.isInteger(requestedPage) && requestedPage >= 1
    ? Math.min(requestedPage, book.pages.length) : 1;
  const page = book.pages[pageNumber - 1];
  const section = bookKey === "detail" ? sections.find(({ start, end }) => start <= pageNumber && pageNumber <= end) : undefined;
  const step = page.title.match(stepTitle);
  const headingId = useId();
  const reading = useRef<HTMLDivElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const revealPage = useRef<Reveal | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const enlargeButton = useRef<HTMLButtonElement>(null);
  const [enlarged, setEnlarged] = useState(false);

  // A sticky control can be used far below the title. Keep keyboard focus in the native select.
  useLayoutEffect(() => {
    const reveal = revealPage.current;
    if (!reveal) return;
    revealPage.current = undefined;
    const target = reading.current;
    if (!target || !target.getClientRects().length) return;
    if (reveal === "heading") pageHeading.current?.focus({ preventScroll: true });
    if (reveal === "heading" || target.getBoundingClientRect().top < 0) {
      target.scrollIntoView({ block: "start", behavior: "instant" });
    }
  });

  function selectPage(nextBook: BookKey | null, nextPage: number | ((book: BookKey, current: number) => number), reveal?: Reveal) {
    // Keep a search/topic change that reached the URL before this render committed.
    const next = new URLSearchParams(window.location.search);
    const currentBook = next.get("guideBook") === "detail" ? "detail" : "summary";
    const selectedBook = nextBook ?? currentBook;
    const requested = Number(next.get("guidePage"));
    const currentPage = Number.isInteger(requested) && requested >= 1
      ? Math.min(requested, books[currentBook].pages.length) : 1;
    const selectedPage = typeof nextPage === "function" ? nextPage(currentBook, currentPage) : nextPage;
    next.set("guideBook", selectedBook);
    next.set("guidePage", String(Math.max(1, Math.min(selectedPage, books[selectedBook].pages.length))));
    revealPage.current = reveal;
    setParams(next, { preventScrollReset: true });
  }

  function enlarge() {
    if (typeof dialog.current?.showModal !== "function") {
      window.open(page.fallbackLargeSrc, "_blank", "noopener,noreferrer");
      return;
    }
    setEnlarged(true);
    dialog.current.showModal();
  }

  return (
    <section className={styles.reader} data-mode={mode} aria-labelledby={headingId}>
      <header className={styles.header}>
        <div className={styles.intro}>
          <h2 id={headingId}>기능 둘러보기</h2>
          <p className={styles.note}>예시 데이터로 본 실제 화면 · {books.updatedAt}</p>
        </div>
        <div className={styles.books} role="group" aria-label="설명서 선택">
          <button type="button" aria-pressed={bookKey === "summary"} onClick={() => selectPage("summary", 1)}>핵심 요약 5쪽</button>
          <button type="button" aria-pressed={bookKey === "detail"} onClick={() => selectPage("detail", 1)}>상세 설명 43쪽</button>
        </div>
        <nav className={styles.shortcuts} aria-label="핵심 기능 바로 읽기">
          {summary.features.map((feature, index) => {
            const active = section ? section.start === feature.detailPage : pageNumber === index + 2;
            return <button type="button" key={feature.id} aria-current={active ? "location" : undefined}
              onClick={() => selectPage(null, (currentBook) => currentBook === "summary" ? index + 2 : feature.detailPage)}>{feature.title}</button>;
          })}
        </nav>
      </header>

      <div className={styles.reading} ref={reading}>
        <nav className={styles.toolbar} aria-label="설명서 쪽 이동">
          <select aria-label="설명서 페이지" value={pageNumber} onChange={(event) => selectPage(null, Number(event.target.value), "select")}>
            {section ? sections.map(({ start, end, title }) => (
              <optgroup label={`${title} · ${start}~${end}쪽`} key={start}>
                {pageOptions(book.pages.slice(start - 1, end), start)}
              </optgroup>
            )) : pageOptions(book.pages, 1)}
          </select>
          <div className={styles.controls}>
            <button type="button" disabled={pageNumber === 1} onClick={() => selectPage(null, (_, current) => current - 1, "heading")}>← 이전 쪽</button>
            <span aria-live="polite" aria-atomic="true">{pageNumber} / {book.pages.length}쪽</span>
            <button type="button" disabled={pageNumber === book.pages.length} onClick={() => selectPage(null, (_, current) => current + 1, "heading")}>다음 쪽 →</button>
            <button ref={enlargeButton} type="button" onClick={enlarge}>글씨 크게 보기 ↗</button>
          </div>
        </nav>
        <div className={styles.pageTitle}>
          <p>{section?.title === page.title ? `${section.start}~${section.end}쪽` : section?.title ?? "핵심 요약"}
            {step && ` · ${Number(step[1])}단계`}</p>
          <h3 ref={pageHeading} tabIndex={-1}>{step?.[2] ?? page.title}</h3>
        </div>
        <figure className={styles.figure} key={page.src}>
          <PageImage page={page} />
          <figcaption>
            <span>{page.guide}</span>
            <span>{page.note}</span>
            {page.rows && <details className={styles.pageText}>
              <summary>이 쪽의 항목을 글로 읽기</summary>
              <dl>{page.rows.map(([label, description]) => (
                <div key={label}><dt>{label}</dt><dd>{description}</dd></div>
              ))}</dl>
            </details>}
          </figcaption>
        </figure>
      </div>
      <details className={styles.textGuide}>
        <summary>현재 기능·도입 검수·맞춤 개발 범위를 글로 읽기</summary>
        {summary.features.map((feature, index) => (
          <article key={feature.id}>
            <h3>{feature.title}</h3>
            <p>{feature.subtitle}</p><p className={styles.flow}>{feature.flow}</p>
            <div className={styles.columns}>
              {([
                ["현재 제공하는 기능", feature.available],
                ["도입 시 추가 검수", feature.verification],
                ["맞춤 개발 협의", feature.customization],
              ] as const).map(([title, items]) => <div key={title}><h4>{title}</h4><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></div>)}
            </div>
            <p><strong>{feature.condition}</strong></p>
            <p className={styles.note}>{feature.evidence}</p>
            <button type="button" onClick={() => selectPage("summary", index + 2, "heading")}>이 기능 요약 화면 보기</button>{" "}
            <button type="button" onClick={() => selectPage("detail", feature.detailPage, "heading")}>사용 순서 상세 화면 보기</button>
          </article>
        ))}
      </details>
      <div className={styles.downloads}>
        <span>파일로 전달할 때</span>
        <a href={books.summary.pdf} download="학원플러스_핵심기능_5페이지_요약.pdf">요약본 PDF 내려받기</a>
        <a href={books.detail.pdf} download="학원플러스_주요기능_상세설명서.pdf">상세 설명서 PDF 내려받기</a>
      </div>
      <dialog ref={dialog} className={styles.lightbox} aria-label="설명서 글씨 확대"
        onClose={() => { setEnlarged(false); enlargeButton.current?.focus(); }}>
        <div className={styles.lightboxHeader}><strong>{pageNumber}쪽 · {page.title}</strong><button type="button" onClick={() => dialog.current?.close()}>닫기 ✕</button></div>
        <p>화면 안에서 가로·세로로 움직여 큰 글씨를 읽으세요.</p>
        <div className={styles.zoomScroll}>{enlarged && <PageImage key={page.largeSrc} page={page} enlarged />}</div>
        <a href={page.fallbackLargeSrc} download={`학원플러스_${book.title}_${pageNumber}쪽.jpg`}>이 쪽 이미지 내려받기</a>
      </dialog>
    </section>
  );
}
