// PATH: src/app_admin/domains/community/components/PostThreadView.tsx
// 공통 댓글/답변 스레드 — 4페이지(Board/Materials/QnA/Counsel)에서 중복되던
// CommentThread/CommentBlock/CommentComposer 패턴을 한 곳에 통합.
//
// - author_role 기반 라벨 (선생님/학생/관리자)
// - 수정/삭제/등록 mutation
// - RichText 또는 textarea 모드 선택

import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, EmptyState } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { feedback } from "@/shared/ui/feedback/feedback";
import RichTextEditor from "@/shared/ui/editor/RichTextEditor";
import { TeacherDraftButton } from "@/shared/ui/teacherDraft/TeacherDraftButton";
import { ReplyPhotoDraft, ReplyPhotos } from "@/shared/ui/content/ReplyPhotos";
import { ReplyReviewPanel } from "@/shared/ui/content/ReplyReviewPanel";
import { useReplyPhotoDraft, type ReplySource } from "@/shared/hooks/useReplyPhotoDraft";
import { qnaReplyRemoval } from "@/shared/ui/content/qnaRemoval";
import { extractApiError } from "@/shared/utils/extractApiError";
import { getCommunityStorageCleanupNotice } from "@/shared/api/contracts/community";
import PostReadView from "./PostReadView";
import CommunityAvatar from "./CommunityAvatar";
import {
  fetchPostReplies,
  createAnswer,
  updateReply as updateReplyApi,
  deleteReply as deleteReplyApi,
  type Answer,
} from "../api/community.api";
import { adminCommunityQueryKeys } from "../queryKeys";

export type ThreadMode = "comment" | "answer";

type Role = "teacher" | "student" | "admin";

function resolveRole(authorRole?: string | null): Role {
  const role = (authorRole ?? "").toLowerCase();
  if (role === "student") return "student";
  if (role === "staff") return "teacher";
  return "admin";
}

function roleLabel(role: Role, mode: ThreadMode): string {
  if (role === "student") return "학생";
  // QnA/Counsel = 답변, Board/Materials = 댓글
  if (mode === "answer") return "선생님";
  return "댓글";
}

interface PostThreadViewProps {
  postId: number;
  qna?: boolean;
  /** comment = textarea, answer = RichTextEditor */
  mode?: ThreadMode;
  /** 답변 등록 가능 여부 (예: 삭제된 학생 글) */
  allowReply?: boolean;
  draftQuestion?: string;
  enableReplyPhotos?: boolean;
  mobileAnswer?: boolean;
  /** 등록 후 추가 invalidation */
  invalidateKeys?: readonly (readonly unknown[])[];
  /** 답변 미존재 안내 (없으면 기본값) */
  emptyText?: string;
  /** 등록 placeholder */
  placeholder?: string;
  /** 등록 직후 상위 화면의 미답변 수·선택 상태를 즉시 맞출 때 사용 */
  onReplyCreated?: () => void;
}

/**
 * 4페이지 공통 스레드 + 컴포저.
 * - 외부에서 post 본문 헤더는 직접 렌더링하고, 본 컴포넌트는 댓글/답변 + 입력만 담당
 */
export default function PostThreadView({
  postId,
  mode = "comment",
  qna = false,
  allowReply = true,
  draftQuestion,
  enableReplyPhotos = false,
  mobileAnswer = false,
  invalidateKeys = [],
  emptyText,
  placeholder,
  onReplyCreated,
}: PostThreadViewProps) {
  const repliesQ = useQuery<Answer[]>({
    queryKey: adminCommunityQueryKeys.postReplies(postId),
    queryFn: () => fetchPostReplies(postId, enableReplyPhotos),
  });
  const hasNoReplies = !repliesQ.isLoading
    && !repliesQ.isError
    && (repliesQ.data?.length ?? 0) === 0;

  return (
    <div className={`qna-inbox__thread-view${hasNoReplies ? " qna-inbox__thread-view--empty" : ""}`}>
      <ThreadList
        qna={qna}
        replies={repliesQ.data ?? []}
        isLoading={repliesQ.isLoading}
        isError={repliesQ.isError}
        refetch={repliesQ.refetch}
        postId={postId}
        mode={mode}
        emptyText={emptyText}
        invalidateKeys={invalidateKeys}
      />
      {((!enableReplyPhotos && !repliesQ.isError) || repliesQ.data !== undefined) && (
        <ThreadComposer
          key={postId}
          replySource={enableReplyPhotos ? { replies: repliesQ.data, refresh: repliesQ.refetch } : undefined}
          postId={postId}
          mode={mode}
          allowReply={allowReply}
          draftQuestion={draftQuestion}
          enableReplyPhotos={enableReplyPhotos}
          mobileAnswer={mobileAnswer}
          invalidateKeys={invalidateKeys}
          placeholder={placeholder}
          onReplyCreated={onReplyCreated}
        />
      )}
    </div>
  );
}

function ThreadList({
  qna,
  replies,
  isLoading,
  isError,
  refetch,
  postId,
  mode,
  emptyText,
  invalidateKeys,
}: {
  qna: boolean;
  replies: Answer[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
  postId: number;
  mode: ThreadMode;
  emptyText?: string;
  invalidateKeys: readonly (readonly unknown[])[];
}) {
  if (isLoading) {
    return (
      <div className="cms-detail__comment-thread">
        <p className="qna-inbox__empty-desc">{mode === "answer" ? "답변 불러오는 중…" : "댓글 불러오는 중…"}</p>
      </div>
    );
  }

  if (isError) {
    return (
      <EmptyState
        mode="embedded"
        scope="panel"
        tone="error"
        title={mode === "answer" ? "답변을 불러오지 못했습니다" : "댓글을 불러오지 못했습니다"}
        description="기존 내용을 확인한 뒤 다시 작성할 수 있도록 목록을 먼저 복구해 주세요."
        actions={
          <Button intent="secondary" size="sm" onClick={() => void refetch()}>
            다시 시도
          </Button>
        }
      />
    );
  }

  if (replies.length === 0 && emptyText) {
    return (
      <div className="qna-inbox__empty-desc qna-inbox__empty-desc--centered">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="qna-inbox__reply-list">
      {replies.map((r) => (
        <ReplyBlock key={r.id} qnaReplies={qna ? replies : undefined} postId={postId} reply={r} mode={mode} invalidateKeys={invalidateKeys} refetch={refetch} />
      ))}
    </div>
  );
}

function ReplyBlock({
  qnaReplies,
  postId,
  reply,
  mode,
  invalidateKeys,
  refetch,
}: {
  postId: number;
  qnaReplies?: Answer[];
  reply: Answer;
  refetch: () => Promise<unknown>;
  mode: ThreadMode;
  invalidateKeys: readonly (readonly unknown[])[];
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState(reply.content);
  const qna = qnaReplies !== undefined;

  // 서버 갱신 시 편집 중이 아니면 동기화
  useEffect(() => {
    if (!editing) setEditContent(reply.content);
  }, [reply.content, editing]);

  const role = resolveRole(reply.author_role);
  const authorName = reply.created_by_display ?? roleLabel(role, mode);
  const badge = roleLabel(role, mode);
  const rowClass = role === "student" ? "" : "qna-inbox__message-row--teacher";
  const avatarRole: "student" | "teacher" = role === "student" ? "student" : "teacher";

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.postReplies(postId) });
    qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.post(postId) });
    for (const key of invalidateKeys) qc.invalidateQueries({ queryKey: key });
  };

  const updateMut = useMutation({
    mutationFn: () => updateReplyApi(postId, reply.id, editContent),
    onSuccess: () => {
      invalidateAll();
      setEditing(false);
      feedback.success(mode === "answer" ? "답변이 수정되었습니다." : "댓글이 수정되었습니다.");
    },
    onError: (e: unknown) => feedback.error((e as Error)?.message ?? "수정에 실패했습니다."),
  });

  const deleteMut = useMutation({
    mutationFn: () => deleteReplyApi(postId, reply.id),
    onSuccess: (result) => {
      invalidateAll();
      const cleanupNotice = getCommunityStorageCleanupNotice(result);
      if (cleanupNotice) feedback.warning(cleanupNotice);
      else if (qna) feedback.success("답변을 휴지통으로 옮겼습니다. 질문 목록의 휴지통에서 복구할 수 있습니다.");
      else feedback.success(mode === "answer" ? "답변이 삭제되었습니다." : "댓글이 삭제되었습니다.");
    },
    onError: (e: unknown) => {
      feedback.error(extractApiError(e, "삭제에 실패했습니다."));
      if (qna) invalidateAll();
    },
  });

  return (
    <div className={`qna-inbox__message-row ${rowClass}`}>
      <CommunityAvatar name={authorName} role={avatarRole} />
      <div className="qna-inbox__message-bubble">
        <div className="qna-inbox__message-meta">
          <span className="qna-inbox__message-author">{authorName}</span>
          <span className="qna-inbox__message-badge">{badge}</span>
          <span className="qna-inbox__message-date">
            {new Date(reply.created_at).toLocaleString("ko-KR", {
              month: "long",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>
        {editing ? (
          <div className="qna-inbox__edit-form">
            <textarea value={editContent} onChange={(e) => setEditContent(e.target.value)} rows={mode === "answer" ? 4 : 3} />
            <div className="qna-inbox__edit-actions">
              <Button size="sm" intent="primary" onClick={() => updateMut.mutate()} disabled={updateMut.isPending}>
                저장
              </Button>
              <Button size="sm" intent="secondary" onClick={() => setEditing(false)}>
                취소
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="qna-inbox__message-body">
              <PostReadView html={reply.content} />
              <ReplyPhotos attachments={reply.attachments} onRetry={refetch} />
            </div>
            <div className={`qna-inbox__message-actions${qna ? " qna-inbox__message-actions--answer" : ""}`}>
              <Button size="sm" intent="ghost" onClick={() => setEditing(true)}>
                수정
              </Button>
              <Button
                size="sm"
                intent="ghost"
                onClick={async () => {
                  if (
                    await confirm(qna ? qnaReplyRemoval(reply, qnaReplies) : {
                      title: mode === "answer" ? "답변 삭제" : "댓글 삭제",
                      message: mode === "answer" ? "이 답변을 삭제할까요?" : "이 댓글을 삭제할까요?",
                      confirmText: "삭제",
                      danger: true,
                    })
                  )
                    deleteMut.mutate();
                }}
                disabled={deleteMut.isPending}
              >
                {qna ? "이 답변 삭제" : "삭제"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ThreadComposer({
  replySource,
  postId,
  mode,
  allowReply,
  draftQuestion,
  enableReplyPhotos,
  mobileAnswer,
  invalidateKeys,
  placeholder,
  onReplyCreated,
}: {
  replySource?: ReplySource;
  postId: number;
  mode: ThreadMode;
  allowReply: boolean;
  draftQuestion?: string;
  enableReplyPhotos: boolean;
  mobileAnswer: boolean;
  invalidateKeys: readonly (readonly unknown[])[];
  placeholder?: string;
  onReplyCreated?: () => void;
}) {
  const [content, setContent] = useState("");
  const [showAllTools, setShowAllTools] = useState(false);
  const photos = useReplyPhotoDraft(replySource);
  const qc = useQueryClient();

  const createMut = useMutation({
    mutationFn: () => createAnswer(postId, ...photos.prepare(content)),
    onSuccess: () => {
      onReplyCreated?.();
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.postReplies(postId) });
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.post(postId) });
      for (const key of invalidateKeys) qc.invalidateQueries({ queryKey: key });
      setContent("");
      photos.reset();
      feedback.success(mode === "answer" ? "답변이 등록되었습니다." : "댓글이 등록되었습니다.");
    },
    onError: (error) => {
      photos.handleError(error);
      if (!enableReplyPhotos) feedback.error(extractApiError(error, "등록에 실패했습니다."));
    },
  });

  if (!allowReply) {
    return (
      <div className="qna-inbox__composer">
        <p className="qna-inbox__empty-desc qna-inbox__empty-desc--composer">
          삭제된 학생의 글에는 답변을 등록할 수 없습니다.
        </p>
      </div>
    );
  }

  if (photos.review) {
    return (
      <div className="qna-inbox__composer">
        <div className="qna-inbox__composer-inner">
          <ReplyReviewPanel draft={photos} onReviewed={createMut.reset} />
        </div>
      </div>
    );
  }

  // RichTextEditor 모드에서는 빈 P 태그 처리
  const isEmptyForRichText = !content.trim() || content.trim() === "<p></p>";
  const isEmpty = mode === "answer" ? isEmptyForRichText : !content.trim();

  return (
    <div className="qna-inbox__composer">
      <div className="qna-inbox__composer-inner">
        {mode === "answer" ? (
          <div className="qna-inbox__composer-editor">
            <RichTextEditor
              value={content}
              onChange={(value) => { photos.begin(); setContent(value); }}
              placeholder={placeholder ?? "답변을 작성하세요…"}
              minHeight={80}
              compact={mobileAnswer && !showAllTools}
              readOnly={createMut.isPending || photos.locked}
              onImageAttach={enableReplyPhotos ? photos.add : undefined}
            />
          </div>
        ) : (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={createMut.isPending}
            onKeyDown={(e) => {
              if (
                (e.metaKey || e.ctrlKey) &&
                e.key === "Enter" &&
                content.trim() &&
                !createMut.isPending
              ) {
                e.preventDefault();
                createMut.mutate();
              }
            }}
            placeholder={placeholder ?? "댓글을 작성하세요…"}
            rows={3}
          />
        )}
        <ReplyPhotoDraft files={photos.files} onRemove={photos.remove} disabled={createMut.isPending || photos.locked} />
        {enableReplyPhotos && createMut.isError && (
          <p className="qna-inbox__empty-desc" role="alert">
            {extractApiError(createMut.error, "답변을 등록하지 못했습니다. 다시 시도해 주세요.")}
          </p>
        )}
        <div className={draftQuestion == null ? "qna-inbox__composer-footer" : "qna-inbox__composer-footer flex-wrap gap-2"}>
          {mobileAnswer ? (
            <Button
              intent="ghost"
              size="sm"
              aria-expanded={showAllTools}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setShowAllTools((shown) => !shown)}
              disabled={createMut.isPending || photos.locked}
            >
              {showAllTools ? "서식 접기" : "서식 더보기"}
            </Button>
          ) : mode === "answer" ? (
            <span className="qna-inbox__composer-hint">
              {enableReplyPhotos ? "사진 선택 또는 Ctrl+V로 붙여넣기" : "텍스트 · 링크 · 서식 지원"}
            </span>
          ) : (
            <span className="qna-inbox__composer-hint">
              <kbd>Ctrl</kbd>
              <kbd>Enter</kbd> 빠른 등록
            </span>
          )}
          {mode === "answer" && draftQuestion != null && (
            <TeacherDraftButton
              task="reply"
              source={`reply:${postId}`}
              initialText={draftQuestion}
              disabled={createMut.isPending || photos.locked}
              onApply={({ text }) => {
                if (createMut.isPending || photos.locked) throw new Error("등록 상태를 먼저 확인해 주세요.");
                photos.begin();
                const html = text.split(/\r?\n/).map(line => {
                  const paragraph = document.createElement("p");
                  paragraph.textContent = line;
                  return paragraph.outerHTML;
                }).join("");
                setContent(current => (current.trim() === "<p></p>" ? "" : current) + html);
              }}
            />
          )}
          <Button
            intent="primary"
            size="sm"
            onClick={() => createMut.mutate()}
            disabled={(isEmpty && photos.files.length === 0) || createMut.isPending}
          >
            {createMut.isPending ? "등록 중…" : photos.locked ? "다시 등록" : photos.followup ? "후속 답변 등록" : mode === "answer" ? "답변 등록" : "댓글 등록"}
          </Button>
        </div>
      </div>
    </div>
  );
}
