import { useEffect, useState } from "react";
import { Link, useMatch } from "react-router";
import ResourceLayout, { ResourceFailure } from "../components/ResourceLayout";
import { listResources, resourceLabels, type ResourceCategory, type ResourcePage } from "../api/publicResources";
import PressLink from "../components/PressLink";
import { useResourcePublisher } from "../hooks/useResourcePublisher";
import styles from "./PublicResources.module.css";

function ResourceArticles({ category }: { category?: ResourceCategory }) {
  const [data, setData] = useState<ResourcePage | null>(null);
  const [page, setPage] = useState(1); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false); const [retry, setRetry] = useState(0);
  useEffect(() => {
    let disposed = false; setLoading(true); setError(false);
    listResources(category, page).then((result) => {
      if (!disposed) setData((previous) => ({ ...result, results: page === 1 ? result.results : [...(previous?.results ?? []), ...result.results].filter((post, index, rows) => rows.findIndex((row) => row.id === post.id) === index) }));
    }).catch(() => { if (!disposed) setError(true); }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [category, page, retry]);
  return <section aria-label="게시글 목록" aria-busy={loading}>
    <div className={styles.articleCards}>{data?.results.map((post) => post.category === "press" ? (
      <article key={post.id} className={styles.pressRow}>
        <Link to={`/landing/resources/${post.id}`}>
          <h2>{post.title}</h2>
          {post.content && <p className={styles.excerpt}>{post.content.slice(0, 240)}</p>}
          <span className={styles.meta}>
            <time dateTime={post.created_at}>게시일 {new Date(post.created_at).toLocaleDateString("ko-KR")}</time>
            <span className={styles.detailsLink}>상세 보기 →</span>
          </span>
        </Link>
        <PressLink value={post.article_url} />
      </article>
    ) : <Link to={`/landing/resources/${post.id}`} key={post.id} className={styles.articleCard}>
      <p className={styles.eyebrow}>{resourceLabels[post.category]}</p>
      <h2>{post.title}</h2>
      {post.content && <p className={styles.excerpt}>{post.content.slice(0, 240)}</p>}
      <div className={styles.meta}><span>{post.author_display_name}</span><time dateTime={post.created_at}>{new Date(post.created_at).toLocaleDateString("ko-KR")}</time></div>

    </Link>)}</div>
    {loading && <p className={styles.state} role="status">글을 불러오는 중입니다…</p>}
    {error && <ResourceFailure message="글을 불러오지 못했습니다." onRetry={() => { if (page > 1) { setPage(1); setData(null); } setRetry((value) => value + 1); }} />}
    {!loading && !error && !data?.results.length && <div className={styles.empty}>{category === "press"
      ? <strong>아직 등록된 기사가 없습니다.</strong>
      : <><strong>아직 등록된 글이 없습니다</strong><p>등록된 글과 첨부 문서를 이곳에서 바로 읽을 수 있습니다.</p></>}</div>}
    {data?.next && !error && <button className={styles.more} type="button" disabled={loading} onClick={() => setPage((value) => value + 1)}>글 더 보기</button>}
  </section>;
}

export default function PublicResourcesPage() {
  const press = useMatch("/landing/press");
  const publisher = useResourcePublisher();
  const [category, setCategory] = useState<ResourceCategory>();
  if (press) return <ResourceLayout press>
    <div className={styles.intro}>
      <div><h1>언론보도</h1><p>언론에 소개된 신민 선생님의 소식과 학습 전략을 만나보세요.</p></div>
      {publisher.state === "allowed" && <Link className={styles.primary} to="/landing/press/write">기사 올리기</Link>}
    </div>
    {publisher.state === "error" && <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={publisher.retry} />}
    <ResourceArticles category="press" />
  </ResourceLayout>;
  return <ResourceLayout>
    <div className={styles.intro}><div><h1>게시판</h1><p>선생님이 올린 매치업 보고서와 분석자료를 바로 읽어보세요.</p></div>
      {publisher.state === "allowed" && <Link className={styles.primary} to="/landing/resources/write">글 올리기</Link>}
    </div>
    {publisher.state === "error" && <ResourceFailure message="게시 권한을 확인하지 못했습니다." onRetry={publisher.retry} />}
    <div className={styles.categoryFilters} aria-label="글 분류">
      {([[undefined, "전체"], ["matchup", "매치업"], ["analysis", "분석자료"]] as const).map(([value, label]) => <button type="button" key={label} aria-pressed={category === value} onClick={() => setCategory(value)}>{label}</button>)}
    </div>
    <ResourceArticles key={category || "all"} category={category} />
  </ResourceLayout>;
}
