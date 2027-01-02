// PATH: src/app_admin/domains/community/pages/QnaInboxPage.tsx
// QnA Inbox/Thread UI — SaaS 표준 (한 화면 좌 목록 | 우 상세·답변), 페이지 이동 없음

import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { Dropdown } from "antd";
import { QnaTrash } from "@/shared/ui/content/QnaTrash";
import { extractApiError } from "@/shared/utils/extractApiError";
import { flushSync } from "react-dom";
import { useSearchParams } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { assignmentLabel, type AssignmentFilter } from "@/shared/api/contracts/community";
import { QnaRouting } from "../components/QnaRouting";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  fetchCommunityQuestions,
  QUESTIONS_PER_PAGE,
  type QuestionFilter,
  fetchPost,
  deletePost,
  getAttachmentDownloadUrl,
  fetchPostAuthorContext,
  type PostAttachment,
  type Question,
} from "../api/community.api";
import { ExternalLink, Image as ImageIcon, Maximize2, Minimize2, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { Button, EmptyState, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import { feedback } from "@/shared/ui/feedback/feedback";
import { numberText } from "@/shared/utils/displayText";
import { resolveTenantCodeString } from "@/shared/tenant";
import { useCanDraft } from "@/shared/ui/teacherDraft/useCanDraft";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import { notificationQueryKeys } from "@/shared/api/queryKeys/notifications";
import type { OperationalNotificationCountsResult } from "@/shared/api/contracts/notifications";
import { useVisualViewport } from "@/shared/hooks/useVisualViewport";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";
import { listenMediaQuery } from "@/shared/utils/mediaQueryListener";
import QuestionPhotoReference from "@/shared/ui/media/QuestionPhotoReference";
import PhotoPreview from "@/shared/ui/media/PhotoPreview";
import { isHeicPhoto, isPhotoFile } from "@/shared/ui/media/photoType";
import PostReadView from "../components/PostReadView";
import PostThreadView from "../components/PostThreadView";
import PostHistoryTimeline from "../components/PostHistoryTimeline";
import CommunityEmptyState from "../components/CommunityEmptyState";
import QnaMatchupResults from "../components/QnaMatchupResults";
import { adminCommunityQueryKeys } from "../queryKeys";
import {
  communityAuthorContextQueryKey,
  formatFileSize,
  normalizeStudentName,
  stripHtml,
  timeAgo,
  toLectureChips,
} from "../utils/communityHelpers";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import { getCommunityStorageCleanupNotice, type Answer } from "@/shared/api/contracts/community";
import "@admin/domains/community/qna-inbox.css";

type MatchupResultItem = {
  problem_id: number; similarity: number; text: string; number: number;
  source_type: string; source_lecture_title: string;
  source_session_title: string; source_exam_title: string;
};

const QUESTION_FILTERS = [
  ["all", "전체 질문"], ["pending", "답변 필요"], ["resolved", "답변 완료"],
] as const;

function lectureInfosFromTitle(title?: string | null) {
  const lectureName = title?.trim();
  return lectureName && lectureName !== "—" ? [{ lectureName }] : undefined;
}

export default function QnaInboxPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedIdParam = searchParams.get("id");
  const selectedId = selectedIdParam && /^\d+$/.test(selectedIdParam) ? Number(selectedIdParam) : null;

  const { user } = useAuth();
  const [assignment, setAssignment] = useState<AssignmentFilter>("all");
  const [filter, setFilter] = useState<QuestionFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const query = useDebouncedValue(searchQuery.trim());
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);
  const {
    data,
    isLoading,
    isError,
    refetch: refetchQuestions,
  } = useQuery({
    queryKey: adminCommunityQueryKeys.questionPage(resolveTenantCodeString(), filter, query, page, assignment, user?.id),
    queryFn: ({ signal }) => fetchCommunityQuestions(page, filter, query, signal, assignment),
    refetchInterval: assignment === "all" ? false : 15_000,
    enabled: searchQuery.trim() === query,
  });
  const questions = data?.results ?? [];
  const totalPages = data ? Math.max(1, Math.ceil(data.count / QUESTIONS_PER_PAGE)) : 1;
  const searching = searchQuery.trim() !== query;

  useEffect(() => {
    if (data && page > totalPages) setPage(totalPages);
  }, [data, page, totalPages]);

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [page, query, filter, assignment]);

  const setSelectedId = useCallback(
    (id: number | null) => {
      setExpanded(false);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (id != null) next.set("id", String(id));
        else next.delete("id");
        return next;
      });
    },
    [setSearchParams]
  );

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable) return;
      const filtered = data?.results;
      if (!filtered?.length || searching || isError) return;
      const idx = selectedId != null ? filtered.findIndex((q) => q.id === selectedId) : -1;
      if (e.key === "j" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const nextIdx = idx < filtered.length - 1 ? idx + 1 : 0;
        setSelectedId(filtered[nextIdx].id);
      } else if (e.key === "k" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const nextIdx = idx <= 0 ? filtered.length - 1 : idx - 1;
        setSelectedId(filtered[nextIdx].id);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [data, searching, isError, selectedId, setSelectedId]);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  return (
    <div className={`qna-inbox qna-inbox--viewport${selectedId != null ? " qna-inbox--has-selection" : ""}${expanded ? " qna-inbox--expanded" : ""}`}>
      <aside className="qna-inbox__list qna-inbox__questions">
        <div className="qna-inbox__list-header">
          <div className="qna-inbox__route-controls">
            <h2 className="qna-inbox__list-title">질의응답</h2>
            <QnaRouting viewer={user?.id} />
            <QnaTrash refresh={(id) => {
              for (const queryKey of [adminCommunityQueryKeys.questions, adminCommunityQueryKeys.post(id),
                adminCommunityQueryKeys.postReplies(id), adminCommunityQueryKeys.counts("qna")]) {
                void qc.invalidateQueries({ queryKey });
              }
            }} />
          </div>
          <select aria-label="질문 담당 범위" className="ds-input" value={assignment} onChange={(event) => {
            setAssignment(event.target.value as AssignmentFilter);
            setPage(1);
            setSelectedId(null);
          }}>
            <option value="all">모든 담당자</option>
            <option value="mine">내 담당 질문</option>
            <option value="unassigned">담당자 없는 질문</option>
          </select>
          <div className="qna-inbox__filter-group">
            {QUESTION_FILTERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                className={`qna-inbox__filter-btn ${filter === key ? "qna-inbox__filter-btn--active" : ""}`}
                onClick={() => { setFilter(key); setPage(1); }}
              >
                <span>{label}</span>
                <span className="qna-inbox__filter-badge">
                  {isError || data?.counts[key] == null ? "—" : numberText(data.counts[key])}
                </span>
              </button>
            ))}
          </div>
          <div className="qna-inbox__search">
            <input
              type="search"
              className="ds-input"
              placeholder="학생 이름 · 질문 내용 · 강의"
              value={searchQuery}
              maxLength={100}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
              aria-label="검색"
            />
          </div>
        </div>
        {data && !isError && !searching && (totalPages > 1 || query) && (
          <nav className="qna-inbox__pagination" aria-label="질문 목록 페이지">
            {totalPages > 1 && <Button size="sm" intent="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>이전</Button>}
            <span aria-live="polite">
              {query ? "검색 " : ""}{numberText(data.count)}건
              {totalPages > 1 && <span> · {page} / {totalPages}쪽</span>}
            </span>
            {totalPages > 1 && <Button size="sm" intent="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>다음</Button>}
          </nav>
        )}
        <div className="qna-inbox__list-body" ref={listRef} aria-busy={isLoading || searching}>
          {isLoading || searching ? (
            <CommunityEmptyState variant="loading" postType="qna" />
          ) : isError ? (
            <EmptyState
              mode="embedded"
              scope="panel"
              tone="error"
              title="질문 목록을 불러오지 못했습니다"
              actions={
                <Button intent="secondary" size="sm" onClick={() => void refetchQuestions()}>
                  다시 시도
                </Button>
              }
            />
          ) : questions.length === 0 ? (
            <CommunityEmptyState
              variant={searchQuery.trim() || filter !== "all" ? "no-results" : "no-posts"}
              postType="qna"
              description={searchQuery.trim() || filter !== "all" ? "필터를 바꾸거나 다른 검색어를 입력해 보세요." : "학생이 질문을 등록하면 여기에 표시됩니다."}
            />
          ) : (
            questions.map((q) => (
              <QuestionCard
                key={q.id}
                question={q}
                isActive={q.id === selectedId}
                isUnread={!q.is_answered}
                onClick={() => setSelectedId(q.id)}
              />
            ))
          )}
        </div>
      </aside>

      <main className="qna-inbox__thread">
        {selectedId == null ? (
          <CommunityEmptyState variant="no-selection" postType="qna" showKeyboardHint />
        ) : (
          <ThreadView
            key={selectedId}
            postId={selectedId}
            questions={questions}
            onClose={() => setSelectedId(null)}
            onDelete={() => setSelectedId(null)}
            onSelectQuestion={setSelectedId}
            expanded={expanded}
            onToggleExpanded={() => setExpanded((value) => !value)}
          />
        )}
      </main>
    </div>
  );
}

function QuestionCard({
  question,
  isActive,
  isUnread,
  onClick,
}: {
  question: Question;
  isActive: boolean;
  isUnread: boolean;
  onClick: () => void;
}) {
  const statusClass = question.is_answered ? "qna-inbox__status--resolved" : "qna-inbox__status--pending";
  const statusLabel = question.is_answered ? "답변 완료" : "답변 대기";
  const studentName = question.created_by_deleted ? "삭제된 학생" : normalizeStudentName(question.student_name);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`qna-inbox__card ${isActive ? "qna-inbox__card--active" : ""} ${isUnread ? "qna-inbox__card--unread" : ""}`}
    >
      <div className="qna-inbox__card-top">
        <div className="qna-inbox__card-body">
          <div className="qna-inbox__card-title-row">
            <div className="qna-inbox__card-title">{question.title}</div>
            <span className={`qna-inbox__status ${statusClass}`}>{statusLabel}</span>
          </div>
          {question.qna_assignment && <small className="qna-inbox__assignment">{assignmentLabel(question.qna_assignment)}</small>}
          <div className="qna-inbox__card-meta">
            <StudentNameWithLectureChip
              name={studentName}
              avatarSize={20}
              chipSize={16}
              density="compact"
              maxLectureChips={1}
              lectures={question.lecture_title ? [{ lectureName: question.lecture_title }] : undefined}
            />
            <span className="qna-inbox__card-meta-dot" />
            <span>{timeAgo(question.created_at)}</span>
          </div>
          {question.category_label && (
            <div className="qna-inbox__card-meta qna-inbox__card-meta--sub">
              <span>{question.category_label}</span>
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

function ThreadView({
  postId,
  questions,
  onClose,
  onDelete,
  onSelectQuestion,
  expanded,
  onToggleExpanded,
}: {
  postId: number;
  questions: Question[];
  onClose: () => void;
  onDelete: () => void;
  onSelectQuestion: (id: number) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const composerRef = useRef<HTMLDivElement>(null);
  const answeredOptimisticallyRef = useRef<number | null>(null);
  const [mobilePane, setMobilePane] = useState<"reference" | "answer">("reference");
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [rotation, setRotation] = useState(0);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const writing = narrow && mobilePane === "answer";
  const canDraft = useCanDraft();
  useEffect(() => listenMediaQuery(window.matchMedia("(max-width: 760px)"), (event) => setNarrow(event.matches)), []);
  const {
    data: post,
    isLoading,
    isError,
    refetch: refetchPost,
  } = useQuery({
    queryKey: adminCommunityQueryKeys.post(postId),
    queryFn: () => fetchPost(postId),
    enabled: postId != null,
    // AI 매치업 결과는 비동기 워커에서 채워짐 — 결과 도착 전까지 5초 간격 polling.
    // 글 작성 후 5분 이내(MAX_POLL_AGE_MS)이고, 이미지 첨부가 있고, 아직 matchup_results가
    // 비어 있을 때만 활성화 (이미 결과 있으면 polling 정지).
    refetchInterval: (q) => {
      const data = q.state.data as { post_type?: string; meta?: { matchup_results?: unknown[] }; attachments?: { content_type: string }[]; created_at?: string } | undefined;
      if (!data) return false;
      if (data.post_type !== "qna") return false;
      const hasImage = (data.attachments ?? []).some((a) => (a.content_type || "").startsWith("image/"));
      if (!hasImage) return false;
      const results = data.meta?.matchup_results;
      if (Array.isArray(results) && results.length > 0) return false; // 이미 도착
      const createdAt = data.created_at ? new Date(data.created_at).getTime() : 0;
      const MAX_POLL_AGE_MS = 5 * 60 * 1000;
      if (Date.now() - createdAt > MAX_POLL_AGE_MS) return false; // 너무 오래된 글
      return 5000;
    },
  });

  const draftQuestion = useMemo(() => {
    if (!canDraft || post?.post_type !== "qna" || post.created_by_deleted) return undefined;
    const name = post.created_by_display?.trim();
    const question = [post.title, stripHtml(post.content)].filter(Boolean).join("\n");
    return (name ? question.split(name).join("학생") : question)
      .replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|\d{2,3}[ .-]?\d{3,4}[ .-]?\d{4}/gi, "[생략]")
      .slice(0, 4000);
  }, [canDraft, post]);
  const dialogOpen = writing && Boolean(post) && !isError;
  useVisualViewport(surfaceRef, dialogOpen);
  useDialogSurface(dialogOpen, surfaceRef, () => setMobilePane("reference"));

  const { data: studentDetail } = useQuery({
    queryKey: communityAuthorContextQueryKey(post?.created_by),
    queryFn: () => fetchPostAuthorContext(post!.created_by!),
    enabled: post?.created_by != null && !post?.created_by_deleted,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
  });

  const questionHistory = useMemo(() => {
    if (!post?.created_by) return [];
    return questions
      .filter((q) => q.id !== post.id && q.created_by === post.created_by)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 15);
  }, [post?.id, post?.created_by, questions]);

  const markQuestionAnswered = useCallback(() => {
    if ((post?.replies_count ?? 0) > 0 || answeredOptimisticallyRef.current === postId) return;
    answeredOptimisticallyRef.current = postId;

    qc.setQueriesData<OperationalNotificationCountsResult>(
      { queryKey: notificationQueryKeys.operationalCounts },
      (current) => {
        if (!current || current.counts.qnaPending <= 0) return current;
        return {
          ...current,
          counts: {
            ...current.counts,
            qnaPending: current.counts.qnaPending - 1,
            total: Math.max(0, current.counts.total - 1),
          },
        };
      },
    );
  }, [post?.replies_count, postId, qc]);

  const deletePostMut = useMutation({
    mutationFn: (version: string) => deletePost(postId, version),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.questions });
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.post(postId) });
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.counts("qna") });
      qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.adminNotificationCounts });
      const cleanupNotice = getCommunityStorageCleanupNotice(result);
      if (cleanupNotice) feedback.warning(cleanupNotice);
      else feedback.success("질문 전체를 휴지통으로 옮겼습니다. 목록의 휴지통에서 복구할 수 있습니다.");
      onDelete();
    },
    onError: (e: unknown) => {
      feedback.error(extractApiError(e, "질문을 삭제하지 못했습니다. 최신 목록을 확인해 주세요."));
      for (const queryKey of [adminCommunityQueryKeys.questions, adminCommunityQueryKeys.post(postId),
        adminCommunityQueryKeys.postReplies(postId)]) void qc.invalidateQueries({ queryKey });
    },
  });

  if (postId == null) return null;

  if (isLoading) {
    return (
      <div className="qna-inbox__empty">
        <p className="qna-inbox__empty-title">불러오는 중…</p>
      </div>
    );
  }

  if (isError) {
    return (
      <EmptyState
        mode="embedded"
        scope="panel"
        tone="error"
        title="질문을 불러오지 못했습니다"
        actions={
          <>
            <Button intent="secondary" size="sm" onClick={() => void refetchPost()}>다시 시도</Button>
            <Button intent="secondary" size="sm" onClick={onClose}>목록으로</Button>
          </>
        }
      />
    );
  }

  if (!post || post.post_type !== "qna") {
    return (
      <div className="qna-inbox__empty">
        <p className="qna-inbox__empty-title">질문을 찾을 수 없습니다.</p>
        <Button intent="secondary" size="sm" onClick={onClose}>목록으로</Button>
      </div>
    );
  }

  const studentName = post.created_by_deleted ? "삭제된 학생입니다." : normalizeStudentName(post.created_by_display);
  const mappedLectureLabel = post.mappings?.[0]?.node_detail?.lecture_title ?? "";
  const contextLectures = toLectureChips(studentDetail?.enrollments);
  const studentLectures = contextLectures?.length ? contextLectures : lectureInfosFromTitle(mappedLectureLabel);
  const imageAttachments = (post.attachments ?? []).filter((file) => isPhotoFile(file.original_name, file.content_type));
  const fileAttachments = (post.attachments ?? []).filter((file) => !isPhotoFile(file.original_name, file.content_type));
  const attachmentCount = imageAttachments.length + fileAttachments.length;
  const matchupResults = Array.isArray(post.meta?.matchup_results)
    ? post.meta.matchup_results as MatchupResultItem[]
    : [];
  const matchupPending = imageAttachments.length > 0
    && matchupResults.length === 0
    && Date.now() - new Date(post.created_at).getTime() < 5 * 60 * 1000;

  async function requestDelete() {
    // Only confirm the reply set that was actually shown, including a verified empty list.
    const replies = qc.getQueryState<Answer[]>(adminCommunityQueryKeys.postReplies(postId));
    if (!post || deletePostMut.isPending) return;
    if (replies?.status !== "success" || !replies.data || replies.fetchStatus !== "idle") {
      feedback.warning("답변 목록을 먼저 확인해 주세요. 불러오지 못했다면 답변 영역에서 다시 시도해 주세요.");
      return;
    }
    const photos = replies.data.reduce((n, reply) => n + (reply.attachments?.length ?? 0), 0);
    const version = "ids:" + replies.data.map(reply => reply.id).sort((a, b) => a - b).join(",");
    if (await confirm({
      title: "학생 질문 전체를 삭제할까요?",
      message: "질문과 모든 답변, 첨부파일이 학생 화면에서 사라집니다. 목록의 휴지통에서 함께 복구할 수 있습니다.",
      review: {
        eyebrow: "질문 전체 삭제",
        items: [
          { label: "질문", value: post.title },
          { label: "함께 삭제", value: `답변 ${replies.data.length}개 · 질문 첨부 ${attachmentCount}개` },
          { label: "답변 사진", value: `${photos}장` },
        ],
        note: "답변만 지우려면 취소한 뒤 해당 답변 아래의 ‘이 답변 삭제’를 선택하세요.",
      },
      confirmText: "질문 전체 삭제",
      danger: true,
    })) deletePostMut.mutate(version);
  }

  const focusComposer = () => {
    // Keep focus in the tap event so iOS may open the keyboard.
    if (narrow) flushSync(() => setMobilePane("answer"));
    composerRef.current?.querySelector<HTMLElement>(".ProseMirror")?.focus({ preventScroll: narrow });
  };

  return (
    <div
      ref={surfaceRef}
      className={writing ? "qna-inbox__mobile-answer" : "qna-inbox__detail"}
      role={writing ? "dialog" : undefined}
      aria-modal={writing || undefined}
      aria-label={writing ? post.title : undefined}
    >
      <header className="qna-inbox__thread-header">
        <div className="qna-inbox__thread-title-row">
          <div className="qna-inbox__thread-title-group">
            <h1 className="qna-inbox__thread-title">{post.title}</h1>
            {post.qna_assignment && <small className="qna-inbox__assignment">{assignmentLabel(post.qna_assignment)}</small>}
            <div className="qna-inbox__thread-meta">
              <StudentNameWithLectureChip
                name={studentName}
                avatarSize={20}
                chipSize={16}
                maxLectureChips={1}
                lectures={studentLectures}
              />
              {post.category_label && (
                <>
                  <span className="qna-inbox__thread-meta-dot" />
                  <span className="cms-category-label--bold">{post.category_label}</span>
                </>
              )}
              <span className="qna-inbox__thread-meta-dot" />
              <span>
                {new Date(post.created_at).toLocaleString("ko-KR", {
                  month: "long",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              {post.replies_count != null && post.replies_count > 0 ? (
                <>
                  <span className="qna-inbox__thread-meta-dot" />
                  <span className="qna-inbox__status qna-inbox__status--resolved">답변 완료</span>
                </>
              ) : (
                <>
                  <span className="qna-inbox__thread-meta-dot" />
                  <span className="qna-inbox__status qna-inbox__status--pending">답변 대기</span>
                </>
              )}
            </div>
          </div>
          <div className="qna-inbox__thread-actions">
            {expanded && (
              <Button intent="ghost" size="sm" onClick={onToggleExpanded}>
                화면 줄이기
              </Button>
            )}
            {!post.created_by_deleted && (
              <Button
                intent="primary"
                size="sm"
                onClick={focusComposer}
              >
                답변하기
              </Button>
            )}
            <Button intent="ghost" size="sm" onClick={onClose}>
              목록
            </Button>
            <Dropdown trigger={["click"]} placement="bottomRight" menu={{
              items: [{ key: "trash", label: "질문 전체 삭제", danger: true }],
              onClick: () => void requestDelete(),
            }}>
              <Button type="button" intent="ghost" size="sm" aria-haspopup="menu" disabled={deletePostMut.isPending}>
                질문 관리
              </Button>
            </Dropdown>
          </div>
        </div>
      </header>

      <div className="qna-inbox__student-panel">
        <div className="qna-inbox__student-info">
          <div className="qna-inbox__student-panel-label">학생</div>
          <div className="qna-inbox__student-name">
            <StudentNameWithLectureChip
              name={studentName}
              avatarSize={28}
              chipSize={20}
              maxLectureChips={1}
              lectures={studentLectures}
            />
          </div>
        </div>
        {questionHistory.length > 0 && (
          <div className="qna-inbox__student-history">이전 질문 {questionHistory.length}건</div>
        )}
      </div>

      <div className="qna-inbox__mobile-workbench-tabs" role="tablist" aria-label="질문 답변 작업 영역">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "reference"}
          className={mobilePane === "reference" ? "is-active" : ""}
          onClick={() => setMobilePane("reference")}
        >
          질문 자료
          {attachmentCount > 0 && <span>{attachmentCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "answer"}
          className={mobilePane === "answer" ? "is-active" : ""}
          onClick={() => setMobilePane("answer")}
        >
          답변 작성
        </button>
      </div>

      <div className="qna-inbox__workbench">
        <section
          className={`qna-inbox__reference-pane${mobilePane === "reference" ? " is-mobile-active" : ""}`}
          aria-label="학생 질문 자료"
        >
          <div className="qna-inbox__pane-heading">
            <div>
              <span className="qna-inbox__pane-eyebrow">QUESTION</span>
              <h2>질문 자료</h2>
            </div>
            <span className="qna-inbox__pane-caption">
              {attachmentCount > 0
                ? [
                    imageAttachments.length > 0 ? `이미지 ${imageAttachments.length}장` : null,
                    fileAttachments.length > 0 ? `파일 ${fileAttachments.length}개` : null,
                  ].filter(Boolean).join(" · ")
                : "텍스트 질문"}
            </span>
          </div>
          <div className="qna-inbox__reference-scroll">
            <div className="qna-inbox__question-copy">
              <PostReadView html={post.content} />
            </div>

            {imageAttachments.length > 0 ? (
              <QnaAttachmentViewer
                postId={post.id}
                attachments={imageAttachments}
                expanded={expanded}
                onToggleExpanded={narrow ? () => setMobilePane("answer") : onToggleExpanded}
                activeId={activeId}
                setActiveId={setActiveId}
                rotation={rotation}
                setRotation={setRotation}
              />
            ) : attachmentCount === 0 ? (
              <div className="qna-inbox__attachment-empty">
                첨부된 문제 사진이 없습니다. 위 질문 내용을 확인해 주세요.
              </div>
            ) : null}

            {fileAttachments.length > 0 && <QnaFileAttachmentList postId={post.id} attachments={fileAttachments} />}

            {matchupResults.length > 0 && <QnaMatchupResults results={matchupResults} />}
            {matchupPending && (
              <div className="qna-matchup-results__pending">
                <span className="qna-matchup-results__pending-dot" aria-hidden />
                AI 매치업 분석 중… (이미지 첨부 자동 탐색)
              </div>
            )}

            <PostHistoryTimeline
              label="이전 질문"
              history={questionHistory.map((question) => ({
                id: question.id,
                title: question.title,
                created_at: question.created_at,
                is_answered: !!question.is_answered,
              }))}
              onSelect={onSelectQuestion}
            />
          </div>
        </section>

        <section
          ref={composerRef}
          className={`qna-inbox__answer-pane${mobilePane === "answer" ? " is-mobile-active" : ""}`}
          aria-label="선생님 답변 작성"
        >
          <div className="qna-inbox__pane-heading qna-inbox__pane-heading--answer">
            <div>
              <span className="qna-inbox__pane-eyebrow">ANSWER</span>
              <h2>{(post.replies_count ?? 0) > 0 ? "선생님 답변" : "답변 작성"}</h2>
            </div>
            <span className={`qna-inbox__status ${(post.replies_count ?? 0) > 0 ? "qna-inbox__status--resolved" : "qna-inbox__status--pending"}`}>
              {(post.replies_count ?? 0) > 0 ? "답변 완료" : "답변 필요"}
            </span>
          </div>
          {writing && imageAttachments.length > 0 && (
            <QuestionPhotoReference
              photos={imageAttachments}
              selectedId={activeId}
              initialRotation={rotation}
              onSelect={(id) => { setActiveId(id); setRotation(0); }}
              refreshUrl={async (id) => (await getAttachmentDownloadUrl(postId, id)).url}
            />
          )}
          <PostThreadView
            postId={postId}
            mode="answer"
            qna
            draftQuestion={draftQuestion}
            enableReplyPhotos
            mobileAnswer={writing}
            allowReply={!post.created_by_deleted}
            invalidateKeys={[adminCommunityQueryKeys.questions, notificationQueryKeys.operationalCounts]}
            placeholder="학생에게 답변을 작성하세요…"
            onReplyCreated={() => {
              markQuestionAnswered();
              if (writing) composerRef.current?.querySelector<HTMLElement>(".ProseMirror")?.blur();
            }}
          />
        </section>
      </div>
    </div>
  );
}

function QnaFileAttachmentList({
  postId,
  attachments,
  onPreviewUrl,
}: {
  postId: number;
  attachments: PostAttachment[];
  onPreviewUrl?: (attachment: PostAttachment, url: string) => void;
}) {
  return (
    <section className="qna-inbox__file-section" aria-label={onPreviewUrl ? "미리보기 복구" : "첨부파일"}>
      <h3>{onPreviewUrl ? "미리보기를 열 수 없는 이미지" : "첨부파일"}</h3>
      <div className="qna-inbox__file-list">
        {attachments.map((attachment) => (
          <QnaFileAttachmentRow key={`${postId}:${attachment.id}`} postId={postId} attachment={attachment} onPreviewUrl={onPreviewUrl} />
        ))}
      </div>
    </section>
  );
}

function QnaFileAttachmentRow({ postId, attachment, onPreviewUrl }: {
  postId: number;
  attachment: PostAttachment;
  onPreviewUrl?: (attachment: PostAttachment, url: string) => void;
}) {
  const [busy, setBusy] = useState<"download" | "preview" | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const openAttachment = async (action: "download" | "preview") => {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setFailed(false);
    try {
      const { url } = await getAttachmentDownloadUrl(postId, attachment.id);
      if (!url) throw new Error("첨부파일 주소가 비어 있습니다.");
      if (!mounted.current) return;
      if (action === "preview") {
        onPreviewUrl?.(attachment, url);
      } else {
        const { downloadPresignedUrl } = await import("@/shared/utils/safeDownload");
        if (mounted.current) downloadPresignedUrl(url, attachment.original_name);
      }
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <div className="qna-inbox__file-card" aria-busy={busy != null}>
      <div className="qna-inbox__file-info">
        <strong>{attachment.original_name}</strong>
        <span>{formatFileSize(attachment.size_bytes)}</span>
        {failed && <span role="alert">파일 주소를 가져오지 못했습니다. 다시 시도해 주세요.</span>}
      </div>
      <div className="qna-inbox__file-actions">
        {onPreviewUrl && (
          <button type="button" disabled={busy != null} onClick={() => void openAttachment("preview")}>
            {busy === "preview" ? "불러오는 중…" : "다시 보기"}
          </button>
        )}
        <button type="button" disabled={busy != null} onClick={() => void openAttachment("download")}>
          {busy === "download" ? "준비 중…" : "다운로드"}
        </button>
      </div>
    </div>
  );
}

function QnaAttachmentViewer({
  postId,
  attachments,
  expanded,
  onToggleExpanded,
  activeId,
  setActiveId,
  rotation,
  setRotation,
}: {
  postId: number;
  attachments: PostAttachment[];
  expanded: boolean;
  onToggleExpanded: () => void;
  activeId: number | null;
  setActiveId: (id: number | null) => void;
  rotation: number;
  setRotation: React.Dispatch<React.SetStateAction<number>>;
}) {
  const [zoom, setZoom] = useState(1);
  const [failedIds, setFailedIds] = useState<number[]>([]);
  const [refreshedUrls, setRefreshedUrls] = useState<Record<number, string>>({});
  const available = attachments.filter((attachment) =>
    Boolean(refreshedUrls[attachment.id] || attachment.download_url) && !failedIds.includes(attachment.id));
  const unavailable = attachments.filter((attachment) => !available.includes(attachment));
  const active = available.find((attachment) => attachment.id === activeId) ?? available[0];
  const resolvedIndex = available.findIndex((attachment) => attachment.id === active?.id);
  const attachmentIds = attachments.map((attachment) => attachment.id).join(",");

  useEffect(() => {
    setActiveId(null);
    setRotation(0);
    setZoom(1);
    setFailedIds([]);
    setRefreshedUrls({});
  }, [postId, attachmentIds, setActiveId, setRotation]);

  const markFailed = (id: number) => setFailedIds((current) => current.includes(id) ? current : [...current, id]);
  const recoverPreview = (attachment: PostAttachment, url: string) => {
    setRefreshedUrls((current) => ({ ...current, [attachment.id]: url }));
    setFailedIds((current) => current.filter((id) => id !== attachment.id));
    setActiveId(attachment.id);
  };

  const selectAttachment = (id: number) => {
    setActiveId(id);
    setRotation(0);
    setZoom(1);
  };

  return (
    <>
    {active && <div className="qna-inbox__image-viewer">
      <div className="qna-inbox__viewer-toolbar" aria-label="문제 이미지 보기 도구">
        <div className="qna-inbox__viewer-file">
          <strong>{active.original_name}</strong>
          <span>{resolvedIndex + 1} / {available.length}</span>
        </div>
        <div className="qna-inbox__viewer-actions">
          <button type="button" className="qna-inbox__viewer-expand" onClick={onToggleExpanded} aria-pressed={expanded} aria-label={expanded ? "답변 화면 줄이기" : "문제 사진 크게 보며 답변하기"} title={expanded ? "화면 줄이기" : "문제 사진 크게 보며 답변하기"}>
            {expanded ? <Minimize2 size={ICON_FOR_BUTTON.sm} aria-hidden /> : <Maximize2 size={ICON_FOR_BUTTON.sm} aria-hidden />}
            <span>{expanded ? "화면 줄이기" : "크게 보며 답변"}</span>
          </button>
          <button type="button" onClick={() => setRotation((value) => value - 90)} aria-label="왼쪽으로 90도 회전" title="왼쪽 90도 회전">
            <RotateCcw size={ICON_FOR_BUTTON.sm} aria-hidden />
          </button>
          <button type="button" onClick={() => setRotation((value) => value + 90)} aria-label="오른쪽으로 90도 회전" title="오른쪽 90도 회전">
            <RotateCw size={ICON_FOR_BUTTON.sm} aria-hidden />
          </button>
          <span className="qna-inbox__viewer-divider" aria-hidden />
          <button type="button" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))} disabled={zoom <= 0.5} aria-label="이미지 축소" title="축소">
            <ZoomOut size={ICON_FOR_BUTTON.sm} aria-hidden />
          </button>
          <span className="qna-inbox__viewer-zoom" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((value) => Math.min(2.5, value + 0.25))} disabled={zoom >= 2.5} aria-label="이미지 확대" title="확대">
            <ZoomIn size={ICON_FOR_BUTTON.sm} aria-hidden />
          </button>
          <a href={refreshedUrls[active.id] || active.download_url || "#"} target="_blank" rel="noopener noreferrer" aria-label="문제 이미지 원본 열기" title="원본 열기">
            <ExternalLink size={ICON_FOR_BUTTON.sm} aria-hidden />
            <span>원본</span>
          </a>
        </div>
      </div>
      <div className="qna-inbox__image-stage">
        <PhotoPreview
          key={active.id}
          filename={active.original_name}
          mimeType={active.content_type}
          src={refreshedUrls[active.id] || active.download_url || ""}
          alt={active.original_name}
          onError={() => markFailed(active.id)}
          // Rotation and zoom are continuous viewer state, so a runtime transform is required.
          // eslint-disable-next-line no-restricted-syntax
          style={{ transform: `rotate(${rotation}deg) scale(${zoom})` }}
        />
      </div>
      {available.length > 1 && (
        <div className="qna-inbox__image-strip" aria-label="첨부 이미지 선택">
          {available.map((attachment, index) => (
            <button
              key={attachment.id}
              type="button"
              className={index === resolvedIndex ? "is-active" : ""}
              onClick={() => selectAttachment(attachment.id)}
              title={attachment.original_name}
              aria-label={`${index + 1}번째 이미지 ${attachment.original_name}`}
              aria-pressed={index === resolvedIndex}
            >
              {isHeicPhoto(attachment.original_name, attachment.content_type) ? (
                <span className="qna-inbox__heic-thumb" aria-hidden="true"><ImageIcon size={ICON_FOR_BUTTON.sm} />{index + 1}</span>
              ) : (
                <img src={refreshedUrls[attachment.id] || attachment.download_url || ""} alt="" onError={() => markFailed(attachment.id)} />
              )}
            </button>
          ))}
        </div>
      )}
    </div>}
    {unavailable.length > 0 && (
      <QnaFileAttachmentList postId={postId} attachments={unavailable} onPreviewUrl={recoverPreview} />
    )}
    </>
  );
}
