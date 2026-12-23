import type { useReplyPhotoDraft } from "@/shared/hooks/useReplyPhotoDraft";
import RichHtmlContent from "./RichHtmlContent";
import { ReplyPhotos } from "./ReplyPhotos";

export function ReplyReviewPanel({
  draft,
  onReviewed,
}: {
  draft: ReturnType<typeof useReplyPhotoDraft>;
  onReviewed: () => void;
}) {
  const { review } = draft;
  if (!review) return null;
  const retry = () => draft.refresh(review.message);
  return (
    <section className="reply-review" aria-label="최신 답변 확인">
      <div role="alert">{review.message}</div>
      <p>작성한 내용과 사진을 보관 중입니다.</p>
      {review.phase === "loading" ? (
        <p role="status">최신 답변을 불러오는 중…</p>
      ) : review.phase === "failed" ? (
        <>
          <p>최신 답변을 불러오지 못했습니다.</p>
          <button type="button" onClick={() => void retry()}>최신 답변 다시 불러오기</button>
        </>
      ) : (
        <>
          {!review.rows.length && <p>현재 등록된 답변이 없습니다.</p>}
          {review.rows.slice().reverse().map((reply) => (
            <article key={reply.id}>
              <strong>{reply.created_by_display || "선생님"}</strong>
              {reply.content && <RichHtmlContent html={reply.content} />}
              <ReplyPhotos attachments={reply.attachments} onRetry={retry} />
            </article>
          ))}
          <button type="button" onClick={() => { draft.acknowledge(); onReviewed(); }}>
            확인 후 계속 작성
          </button>
        </>
      )}
    </section>
  );
}
