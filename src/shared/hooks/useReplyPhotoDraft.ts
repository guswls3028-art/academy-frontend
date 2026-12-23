import { useRef, useState } from "react";
import { createClientRequestKey, isHttpStatus, type Answer, type ReplyPhotoBatch, type ReplyReview } from "@/shared/api/contracts/community";
import { extractApiError } from "@/shared/utils/extractApiError";
import { feedback } from "@/shared/ui/feedback/feedback";
import { selectCommunityFiles } from "@/shared/utils/selectCommunityFiles";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

type ReviewRow = Pick<Answer, "id" | "content" | "attachments" | "created_by_display">;

export interface ReplySource {
  replies?: ReviewRow[];
  refresh: () => Promise<{ data?: ReviewRow[]; isError: boolean }>;
}

type ReviewState = {
  message: string;
  phase: "loading" | "failed" | "ready";
  rows: ReviewRow[];
};

type ReplyArgs = [content: string, photos?: ReplyPhotoBatch, review?: ReplyReview];

function version(rows: ReviewRow[]) {
  return `${rows.length}:${rows.reduce((max, row) => Math.max(max, row.id), 0)}`;
}

export function useReplyPhotoDraft(source?: ReplySource) {
  const [files, setFiles] = useState<File[]>([]);
  const [locked, setLocked] = useState(false);
  const baseline = useRef<string | null>(null);
  const attempt = useRef<ReplyArgs | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [followup, setFollowup] = useState(false);

  // Background refreshes must not silently accept a reply the writer has not seen.
  const begin = () => {
    if (source?.replies) baseline.current ??= version(source.replies);
  };

  const add = (incoming: File[]) => {
    if (attempt.current) return;
    begin();
    const supported = incoming.filter((file) => IMAGE_TYPES.has(file.type));
    if (supported.length !== incoming.length) feedback.warning("JPG, PNG, GIF 또는 WebP 사진을 첨부해 주세요.");
    setFiles(selectCommunityFiles(files, supported));
  };

  const remove = (index: number) => {
    if (!attempt.current) setFiles((current) => current.filter((_, i) => i !== index));
  };

  const prepare = (content: string): ReplyArgs => {
    if (!source) return [content];
    if (attempt.current) return attempt.current;
    begin();
    if (review || !baseline.current) throw new Error("최신 답변을 먼저 확인해 주세요.");
    const requestKey = createClientRequestKey();
    attempt.current = [
      content,
      files.length ? { files, requestKey } : undefined,
      { idempotency_key: requestKey, expected_reply_version: baseline.current },
    ];
    setLocked(true);
    return attempt.current;
  };

  const unlock = () => {
    attempt.current = null;
    setLocked(false);
  };

  const refresh = async (message: string) => {
    if (!source) return;
    setReview({ phase: "loading", rows: [], message });
    try {
      const result = await source.refresh();
      if (!result.isError && result.data) {
        setReview({ phase: "ready", rows: result.data, message });
        return;
      }
    } catch {
      // Never acknowledge cached data after a failed refresh.
    }
    setReview({ phase: "failed", rows: [], message });
  };

  const acknowledge = () => {
    if (review?.phase !== "ready") return;
    baseline.current = version(review.rows);
    setFollowup(review.rows.length > 0);
    setReview(null);
  };

  const handleError = (error: unknown) => {
    if (source && isHttpStatus(error, 409)) {
      unlock();
      void refresh(extractApiError(error, "작성 중 답변 목록이 변경되었습니다."));
    } else if (isHttpStatus(error, 400) || isHttpStatus(error, 413)) {
      unlock();
    }
  };

  const reset = () => {
    unlock();
    baseline.current = null;
    setReview(null);
    setFollowup(false);
    setFiles([]);
  };

  return { files, locked, add, remove, begin, prepare, handleError, reset, review, refresh, acknowledge, followup };
}
