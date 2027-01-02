// PATH: src/app_teacher/domains/comms/pages/CommunicationPage.tsx
// 소통 — 5탭 (공지/Q&A/등록요청/게시판/자료) + 작성 + 검색
import { useState, useCallback, useEffect } from "react";
import { CounselScheduleEntry } from "@/shared/ui/counsel/CounselScheduleEntry";
import { useSearchParams } from "react-router";
import type { AssignmentFilter } from "@/shared/api/contracts/community";
import { QnaTrash } from "@/shared/ui/content/QnaTrash";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import useAuth from "@/auth/hooks/useAuth";
import { resolveTenantCodeString } from "@/shared/tenant";
import { EmptyState, ICON } from "@/shared/ui/ds";
import { isSelfRegistrationDisabledError } from "@/shared/api/contracts/students";
import { useTeacherPendingCounts } from "@teacher/shared/hooks/useTeacherPendingCounts";
import { Search, Plus, X } from "@teacher/shared/ui/Icons";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { fetchPosts, fetchRegistrationRequests } from "../api";
import { teacherCommsQueryKeys } from "../queryKeys";
import PostListItem from "../components/PostListItem";
import PostDetail from "../components/PostDetail";
import RegistrationRequestList from "../components/RegistrationRequestList";
import CreatePostSheet from "../components/CreatePostSheet";
import styles from "./CommunicationPage.module.css";

type Tab = "notices" | "qna" | "counsel" | "requests" | "board" | "materials";

const POST_TYPE_MAP: Record<Tab, string> = {
  notices: "notice",
  qna: "qna",
  counsel: "counsel",
  requests: "",
  board: "board",
  materials: "materials",
};

const TAB_LABELS: Record<Tab, string> = {
  notices: "공지사항",
  qna: "QnA",
  counsel: "상담 신청",
  requests: "가입신청",
  board: "게시판",
  materials: "자료실",
};

// Tabs that support post creation by staff
const WRITABLE_TABS: Tab[] = ["notices", "board", "materials"];
const VALID_TABS: Tab[] = ["notices", "qna", "counsel", "requests", "board", "materials"];

function resolveTab(value: string | null): Tab {
  return VALID_TABS.includes(value as Tab) ? (value as Tab) : "notices";
}

export default function CommunicationPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const viewerScope = [resolveTenantCodeString(), user?.id, user?.tenantRole];
  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = resolveTab(searchParams.get("tab"));
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  const selectedIdParam = searchParams.get("id");
  const selectedPostId = selectedIdParam && /^[1-9]\d*$/.test(selectedIdParam)
    ? Number(selectedIdParam)
    : null;
  const [createOpen, setCreateOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [questionPage, setQuestionPage] = useState(1);
  const [assignment, setAssignment] = useState<AssignmentFilter>("all");

  const { counts, failures, isLoading: pendingIsLoading, isError: pendingIsError } = useTeacherPendingCounts();

  const postType = POST_TYPE_MAP[tab];
  const isPostTab = tab !== "requests";
  const canWrite = WRITABLE_TABS.includes(tab);

  useEffect(() => {
    setTab(tabFromUrl);
    setAssignment("all");
    setQuestionPage(1);
    setSearchInput("");
    setSearchQuery("");
    setSearchOpen(false);
  }, [tabFromUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchInput.trim() !== searchQuery) setQuestionPage(1);
      setSearchQuery(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchQuery]);

  const postsQ = useQuery({
    queryKey: teacherCommsQueryKeys.withViewerScope(
      teacherCommsQueryKeys.postsList(tab, searchQuery, tab === "qna" ? assignment : "all", tab === "qna" ? questionPage : 1), viewerScope,
    ),
    queryFn: () => fetchPosts(postType, 50, searchQuery || undefined, tab === "qna" ? assignment : "all", questionPage),
    enabled: isPostTab,
    refetchInterval: tab === "qna" || tab === "counsel" ? 15_000 : false,
  });
  const posts = postsQ.data?.rows;
  const postsLoading = postsQ.isLoading;
  const visiblePosts = (posts ?? []).filter((p) => {
    if (tab !== "counsel") return true;
    return p.category_label !== "teacher_internal_memo" && p.author_role !== "staff";
  });
  const selectedPost = selectedPostId == null
    ? null
    : visiblePosts.find((post) => post.id === selectedPostId) ?? null;

  useEffect(() => {
    if (!isPostTab || selectedPostId == null || postsQ.isLoading || postsQ.isError) return;
    if (visiblePosts.some((post) => post.id === selectedPostId)) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("id");
      return next;
    }, { replace: true });
  }, [isPostTab, postsQ.isError, postsQ.isLoading, selectedPostId, setSearchParams, visiblePosts]);

  const requestsQ = useQuery({
    queryKey: teacherCommsQueryKeys.withViewerScope(teacherCommsQueryKeys.registrationRequests, viewerScope),
    queryFn: () => fetchRegistrationRequests("pending"),
    enabled: tab === "requests" && Boolean(user),
  });
  const reqData = requestsQ.data;
  const reqLoading = requestsQ.isLoading;
  const selfRegistrationDisabled =
    requestsQ.isError && isSelfRegistrationDisabledError(requestsQ.error);

  const pendingBadge = (
    source: "qna" | "counsel" | "registration_requests",
    value: number | undefined,
  ): number | "!" | "…" | undefined => {
    if (pendingIsLoading) return "…";
    if (pendingIsError || failures.includes(source)) return "!";
    return value && value > 0 ? value : undefined;
  };
  const tabs: { key: Tab; label: string; badge?: number | "!" | "…" }[] = [
    { key: "notices", label: "공지사항" },
    { key: "qna", label: "Q&A", badge: pendingBadge("qna", counts?.qnaPending) },
    { key: "counsel", label: "상담", badge: pendingBadge("counsel", counts?.counselPending) },
    { key: "requests", label: "가입신청", badge: pendingBadge("registration_requests", counts?.registrationRequestsPending) },
    { key: "board", label: "게시판" },
    { key: "materials", label: "자료" },
  ];

  const handleTabChange = useCallback((t: Tab) => {
    setTab(t);
    const nextParams = new URLSearchParams(searchParams);
    if (t === "notices") {
      nextParams.delete("tab");
    } else {
      nextParams.set("tab", t);
    }
    nextParams.delete("id");
    setSearchParams(nextParams, { replace: false });
    setSearchInput("");
    setSearchQuery("");
    setSearchOpen(false);
  }, [searchParams, setSearchParams]);

  const pendingQnaCount = counts?.qnaPending ?? 0;

  if (selectedPost) {
    return (
      <PostDetail
        key={selectedPost.id}
        post={selectedPost}
        onBack={() => setSearchParams((previous) => {
          const next = new URLSearchParams(previous);
          next.delete("id");
          return next;
        }, { replace: false })}
      />
    );
  }

  return (
    <div className={styles.page}>
      {/* Search bar (toggled) */}
      {searchOpen && isPostTab && (
        <div className={styles.searchBar}>
          <Search size={ICON.sm} className={styles.searchIcon} />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="제목, 내용, 작성자 검색"
            autoFocus
            className={styles.searchInput}
          />
          <button
            onClick={() => { setSearchOpen(false); setSearchInput(""); setSearchQuery(""); }}
            className={styles.iconButton}
            type="button"
            aria-label="검색창 닫기"
            title="검색창 닫기"
          >
            <X size={ICON.sm} />
          </button>
        </div>
      )}

      {/* 5탭 + action buttons */}
      <div className={styles.tabBar}>
        <div className={styles.tabScroller}>
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => handleTabChange(t.key)}
              className={`${styles.tabButton} ${tab === t.key ? styles.tabButtonActive : ""}`}
              type="button"
            >
              {t.label}
              {t.badge != null && t.badge !== 0 && (
                <span
                  className={styles.badge}
                  aria-label={`${t.label} ${t.badge === "!" ? "일부 확인 필요" : t.badge === "…" ? "집계 중" : `${t.badge}건`}`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Action buttons: search + create */}
        <div className={styles.actions}>
          {isPostTab && (
            <button
              onClick={() => setSearchOpen(!searchOpen)}
              className={`${styles.iconButtonLarge} ${searchOpen ? styles.iconButtonActive : ""}`}
              type="button"
              aria-label={searchOpen ? "검색 접기" : "검색 열기"}
              title={searchOpen ? "검색 접기" : "검색 열기"}
            >
              <Search size={ICON.md} />
            </button>
          )}
          {canWrite && (
            <button
              onClick={() => setCreateOpen(true)}
              className={`${styles.iconButtonLarge} ${styles.createButton}`}
              type="button"
              aria-label={`${TAB_LABELS[tab]} 작성`}
              title={`${TAB_LABELS[tab]} 작성`}
            >
              <Plus size={ICON.md} />
            </button>
          )}
        </div>
      </div>

      {tab === "qna" && <div className={styles.routing}>
        <select aria-label="질문 담당 범위" className="ds-input" value={assignment}
          onChange={(event) => { setQuestionPage(1); setAssignment(event.target.value as AssignmentFilter); }}>
          <option value="all">모든 담당자</option>
          <option value="mine">내 담당 질문</option>
          <option value="unassigned">담당자 없는 질문</option>
        </select>
        <QnaTrash refresh={(postId) => {
          void qc.invalidateQueries({ queryKey: teacherCommsQueryKeys.posts });
          void qc.invalidateQueries({ queryKey: teacherCommsQueryKeys.postReplies(postId) });
        }} />
        {postsQ.isSuccess && postsQ.data.mine != null && postsQ.data.vacant != null &&
          <small>답변 대기 · 내 담당 {postsQ.data.mine}건 · 미지정 {postsQ.data.vacant}건</small>}
      </div>}
      {tab === "qna" && (questionPage > 1 || postsQ.data?.hasNext) && <div className={styles.routing}>
        <button className="ds-btn" type="button" disabled={questionPage <= 1 || postsQ.isFetching}
          onClick={() => setQuestionPage((n) => Math.max(1, n - 1))}>이전</button>
        <span>{questionPage}쪽</span>
        <button className="ds-btn" type="button" disabled={!postsQ.data?.hasNext || postsQ.isFetching}
          onClick={() => setQuestionPage((n) => n + 1)}>다음</button>
      </div>}
      {pendingQnaCount > 0 && tab !== "qna" && (
        <button
          type="button"
          className={styles.pendingBanner}
          onClick={() => handleTabChange("qna")}
        >
          <span className={styles.pendingBannerText}>답변 대기 질문 {pendingQnaCount}건</span>
          <span className={styles.pendingBannerAction}>Q&A 보기</span>
        </button>
      )}

      {tab === "counsel" && <CounselScheduleEntry staff />}
      {/* Content */}
      <div className={styles.content}>
        {tab === "requests" ? (
          reqLoading ? (
            <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
          ) : selfRegistrationDisabled ? (
            <EmptyState
              scope="panel"
              tone="empty"
              title="학생 자가 가입을 사용하지 않습니다"
              description="정책 변경 전에 접수된 요청은 기록으로 보존되며, 현재 화면에서는 승인하거나 거절할 수 없습니다. 학생은 직접 등록해 주세요."
            />
          ) : requestsQ.isError ? (
            <EmptyState scope="panel" tone="error" title="등록요청을 불러오지 못했습니다" actions={<EmptyActionButton onClick={() => void requestsQ.refetch()}>다시 시도</EmptyActionButton>} />
          ) : reqData && reqData.results.length > 0 ? (
            <RegistrationRequestList key={JSON.stringify(viewerScope)} requests={reqData.results} />
          ) : (
            <EmptyState
              scope="panel"
              tone="empty"
              title="대기 중인 등록요청이 없습니다"
              description="신규 가입 신청이 들어오면 승인 또는 반려할 항목으로 표시됩니다."
            />
          )
        ) : postsLoading ? (
          <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
        ) : postsQ.isError ? (
          <EmptyState scope="panel" tone="error" title="게시글을 불러오지 못했습니다" description="빈 게시판으로 표시하지 않고 조회를 중단했습니다." actions={<EmptyActionButton onClick={() => void postsQ.refetch()}>다시 시도</EmptyActionButton>} />
        ) : visiblePosts.length > 0 ? (
          <div className={styles.postList}>
            {visiblePosts.map((p) => (
              <PostListItem
                key={p.id}
                post={p}
                showReplyBadge={tab === "qna" || tab === "counsel"}
                attention={tab === "qna" && (p.replies_count ?? 0) === 0}
                onClick={() => setSearchParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set("id", String(p.id));
                  return next;
                }, { replace: false })}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            scope="panel"
            tone="empty"
            title={searchInput.trim() ? `"${searchInput.trim()}" 검색 결과가 없습니다` : emptyTitle(tab)}
            description={searchInput.trim() ? "검색어를 줄이거나 다른 탭에서 찾아보세요." : emptyDescription(tab)}
            actions={
              searchInput.trim() ? (
                <EmptyActionButton variant="secondary" onClick={() => setSearchInput("")}>
                  검색 초기화
                </EmptyActionButton>
              ) : canWrite ? (
                <EmptyActionButton onClick={() => setCreateOpen(true)}>
                  {TAB_LABELS[tab]} 작성
                </EmptyActionButton>
              ) : undefined
            }
          />
        )}
      </div>

      {/* Create post sheet */}
      {canWrite && (
        <CreatePostSheet
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          postType={postType}
          postTypeLabel={TAB_LABELS[tab]}
        />
      )}
    </div>
  );
}

function emptyTitle(tab: Tab): string {
  const map: Record<Tab, string> = {
    notices: "공지사항이 없습니다",
    qna: "Q&A가 없습니다",
    counsel: "상담 신청이 없습니다",
    requests: "가입 신청이 없습니다",
    board: "게시글이 없습니다",
    materials: "자료가 없습니다",
  };
  return map[tab];
}

function emptyDescription(tab: Tab): string {
  const map: Record<Tab, string> = {
    notices: "공지 작성 후 학생앱과 학부모 화면에서 같은 내용을 확인할 수 있습니다.",
    qna: "학생 질문이 들어오면 답변 대기 항목으로 올라옵니다.",
    counsel: "상담 신청이 들어오면 학생별 상담 기록으로 이어집니다.",
    requests: "학생 가입 신청이 들어오면 승인 또는 반려할 수 있습니다.",
    board: "게시글을 작성하면 커뮤니티의 첫 화면이 채워집니다.",
    materials: "수업 자료를 올리면 학생이 필요한 파일을 바로 확인합니다.",
  };
  return map[tab];
}
