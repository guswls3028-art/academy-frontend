import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  Building2,
  ExternalLink,
  Inbox,
  LayoutDashboard,
  Paperclip,
  Phone,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { Badge, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { useInboxDrafts } from "../hooks/useInboxDrafts";
import { useDashboardSummary } from "@dev/domains/dashboard/hooks/useDashboard";
import { CheckReport, Operations, RecentActivity, RefreshButton, UpdatedAt } from "@dev/domains/dashboard/pages/Operations";
import { designReference, isDesignRequest } from "@/shared/api/contracts/landingDesign";
import { numericDateText, numericDateTimeText } from "@/shared/utils/displayText";
import {
  getInboxAttachmentUrl,
  type InboxItem,
  type InboxSource,
  type InboxStatus,
  type InboxType,
} from "@dev/domains/inbox/api/inbox.api";
import {
  useCreateInboxReply,
  useInboxItems,
  useUpdateInboxItem,
} from "@dev/domains/inbox/hooks/useInbox";
import { DevPushControl } from "@dev/domains/inbox/components/DevPushControl";
import { useDevToast } from "@dev/shared/components/useDevToast";
import styles from "./InboxPage.module.css";

const PAGE_SIZE = 30;
const MEMO_LIMIT = 2000;
type TypeFilter = InboxType | "all";
type StatusFilter = InboxStatus | "all";

export default function InboxPage() {
  const { toast } = useDevToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const designView = searchParams.get("view") === "landing-design";
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [statusChoice, setStatusChoice] = useState<StatusFilter | null>(null);
  const [searchDraft, setSearchDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const activeType: TypeFilter = designView ? "feedback" : typeFilter;
  const statusFilter = statusChoice ?? (designView ? "all" : "open");
  const [page, setPage] = useState(1);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const dashboard = useDashboardSummary();
  const [oldest, setOldest] = useState(false);
  const { drafts, edit, discard } = useInboxDrafts();
  const queueRef = useRef<HTMLElement>(null);
  const detailPaneRef = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchDraft.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  const filters = useMemo(
    () => ({
      type: activeType,
      ordering: oldest ? "oldest" as const : undefined,
      status: statusFilter,
      topic: designView ? "landing-design" as const : undefined,
      q: searchQuery,
      page,
      pageSize: PAGE_SIZE,
    }),
    [page, designView, searchQuery, statusFilter, activeType, oldest],
  );
  const inboxQuery = useInboxItems(filters);
  const replyMutation = useCreateInboxReply();
  const updateItemMutation = useUpdateInboxItem();

  const items = useMemo(() => inboxQuery.data?.results ?? [], [inboxQuery.data]);
  const summary = inboxQuery.isSuccess ? inboxQuery.data.summary : undefined;
  const selected = useMemo(
    () => inboxQuery.isSuccess ? items.find((item) => itemKey(item) === selectedKey) ?? null : null,
    [items, selectedKey, inboxQuery.isSuccess],
  );
  const pageCount = Math.max(1, Math.ceil((inboxQuery.data?.count ?? 0) / PAGE_SIZE));

  useEffect(() => {
    if (selectedKey && inboxQuery.data && !items.some((item) => itemKey(item) === selectedKey)) {
      setSelectedKey(null);
    }
  }, [inboxQuery.data, items, selectedKey]);

  const draft = selectedKey ? drafts[selectedKey] : undefined;
  const adminMemo = draft?.text ?? selected?.admin_memo ?? "";
  const memoChanged = !!draft?.original && (
    draft.original.admin_memo !== (selected?.admin_memo ?? "") || draft.original.status !== selected?.status
  );

  function closeDetail() {
    setSelectedKey(null);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus();
      else queueRef.current?.focus();
    });
  }

  useEffect(() => {
    if (selectedKey && window.matchMedia("(max-width: 900px)").matches) {
      detailPaneRef.current?.focus({ preventScroll: true });
      detailPaneRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [selectedKey]);

  useEffect(() => {
    if (inboxQuery.data && page > pageCount) setPage(pageCount);
  }, [inboxQuery.data, page, pageCount]);

  function showDesignRequests(enabled: boolean) {
    const next = new URLSearchParams(searchParams);
    if (enabled) next.set("view", "landing-design");
    else next.delete("view");
    setSearchParams(next, { replace: true });
    setTypeFilter("all");
    setStatusChoice(null);
    setSearchDraft("");
    setSearchQuery("");
    setPage(1);
    setSelectedKey(null);
  }

  function chooseType(next: TypeFilter) {
    if (designView) showDesignRequests(false);
    setTypeFilter(next);
    setPage(1);
    setSelectedKey(null);
  }

  async function handleReply() {
    if (
      !selected
      || selected.source !== "support"
      || !draft?.text.trim()
      || replyMutation.isPending
    ) return;
    try {
      await replyMutation.mutateAsync({
        postId: selected.id,
        content: draft.text.trim(),
        idempotencyKey: draft.requestKey,
      });
      discard(itemKey(selected), draft);
      toast("답변을 등록했습니다.");
    } catch {
      toast("답변을 등록하지 못했습니다.", "error");
    }
  }

  async function handleOperationalUpdate(nextStatus: InboxStatus) {
    if (!selected || selected.source === "support" || memoChanged || Array.from(adminMemo).length > MEMO_LIMIT || updateItemMutation.isPending) return;
    try {
      await updateItemMutation.mutateAsync({
        item: selected,
        status: nextStatus,
        adminMemo,
      });
      discard(itemKey(selected), draft);
      if (nextStatus === selected.status) toast("메모를 저장했습니다.");
      else toast(nextStatus === "resolved" ? "처리 완료로 변경했습니다." : "미처리로 되돌렸습니다.");
    } catch (error) {
      const conflict = (error as { response?: { status?: number } }).response?.status === 409;
      toast(conflict ? "다른 곳에서 변경했습니다. 전체 상태에서 최신 문의와 초안을 확인하세요." : "처리 상태를 저장하지 못했습니다.", "error");
    }
  }

  const stats = dashboard.isSuccess ? dashboard.data : undefined;
  const busy = inboxQuery.isFetching || dashboard.isFetching;

  return (
    <main className={styles.desk} data-detail={!!selected}>
      <header className={styles.pageIntro}>
        <div>
          <h1>문의 운영함</h1>
          <span data-testid="inbox-summary-open" className={styles.count}>
            {summary ? `미처리 ${summary.open}건` : inboxQuery.isLoading ? "확인 중" : "확인 실패"}
          </span>
          {summary && <span className={styles.timestamp}><UpdatedAt timestamp={inboxQuery.dataUpdatedAt} /></span>}
        </div>
        <div className={styles.pageActions}>
          <DevPushControl />
          <RefreshButton busy={busy} refresh={() => { void inboxQuery.refetch(); void dashboard.refetch(); }} />
        </div>
      </header>

      {stats?.latest_check && <div className={styles.mobileReport}><CheckReport check={stats.latest_check} /></div>}
      <Link className={styles.mobileBrief} to="/dev/dashboard">
        {stats?.audit && stats.billing ? (
          <>
            <span>실패 24시간 <b>{stats.audit.failed_24h}</b></span>
            <span>연체·결제 실패 <b>{stats.billing.overdue_invoices}</b></span>
            <span>만료 예정 <b>{stats.billing.expiring_7d}</b></span>
          </>
        ) : dashboard.isLoading ? "운영 현황 확인 중" : "운영 현황 확인 실패 · 다시 확인"}
        <span aria-hidden>→</span>
      </Link>

      <div className={styles.workspace}>
          <section ref={queueRef} tabIndex={-1} className={styles.queuePane} aria-label="문의 목록">
            <div className={styles.queueToolbar}>
              <div className={styles.searchBox}>
                <Search size={ICON.sm} />
                <input
                  value={searchDraft}
                  onChange={(event) => setSearchDraft(event.target.value)}
                  aria-label="문의 검색"
                  placeholder={designView ? "디자인 요청에서 학원, 내용 검색" : "학원, 이름, 제목, 전화번호 검색"}
                />
                {searchDraft && (
                  <button type="button" onClick={() => setSearchDraft("")} aria-label="검색어 지우기">
                    <X size={ICON.xs} />
                  </button>
                )}
              </div>
              <select
                className={styles.statusSelect}
                value={statusFilter}
                onChange={(event) => {
                  setStatusChoice(event.target.value as StatusFilter);
                  setPage(1);
                  setSelectedKey(null);
                }}
                aria-label="처리 상태"
              >
                <option value="open">미처리</option>
                <option value="resolved">처리 완료</option>
                <option value="all">전체 상태</option>
              </select>
            </div>

            <div className={styles.typeFilters} role="group" aria-label="문의 유형">
              {([
                ["all", "전체"], ["bug", "버그"], ["contact", "도입"], ["feedback", "개선"],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={styles.typeFilter}
                  data-active={!designView && activeType === value ? "true" : undefined}
                  aria-pressed={!designView && activeType === value}
                  onClick={() => chooseType(value)}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                className={styles.designSearch}
                aria-pressed={designView}
                onClick={() => showDesignRequests(!designView)}
                title={designView ? "홈페이지 디자인 검색 해제" : "개선 의견에서 홈페이지 디자인 요청 검색"}
              >
                <LayoutDashboard size={ICON_FOR_BUTTON.sm} aria-hidden />
                홈페이지 디자인
                {designView && <X size={ICON.xs} aria-hidden />}
              </button>
            </div>

            <div className={styles.queueCount}>
              <span>{summary ? `검색 결과 ${inboxQuery.data?.count}건` : "—"}</span>
              <select value={oldest ? "oldest" : "latest"} aria-label="문의 정렬"
                onChange={event => { setOldest(event.target.value === "oldest"); setPage(1); setSelectedKey(null); }}>
                <option value="latest">최신순</option>
                <option value="oldest">오래된 순</option>
              </select>
            </div>

            <div className={styles.itemList}>
              {inboxQuery.isLoading ? (
                <QueueSkeleton />
              ) : inboxQuery.isError ? (
                <StateMessage
                  icon={TriangleAlert}
                  title="문의함을 불러오지 못했습니다"
                  description="권한 또는 서버 연결을 확인한 뒤 다시 시도해 주세요."
                  actionLabel="다시 시도"
                  onAction={() => inboxQuery.refetch()}
                />
              ) : items.length === 0 ? (
                <StateMessage
                  icon={Inbox}
                  title={statusFilter === "open" && !searchQuery && !designView && activeType === "all" ? "처리할 문의가 없습니다" : "조건에 맞는 문의가 없습니다"}
                  description={searchQuery || designView || activeType !== "all" ? "검색어 또는 필터를 바꿔 보세요." : "새 문의가 들어오면 이곳에 표시됩니다."}
                />
              ) : (
                items.map((item) => (
                  <button
                    key={itemKey(item)}
                    type="button"
                    className={styles.itemButton}
                    data-selected={selectedKey === itemKey(item) ? "true" : undefined}
                    aria-pressed={selectedKey === itemKey(item)}
                    data-testid={`inbox-item-${item.source}-${item.id}`}
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      setSelectedKey(itemKey(item));
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                      event.preventDefault();
                      const next = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                      if (next instanceof HTMLButtonElement) next.focus();
                    }}
                  >
                    <div className={styles.itemTop}>
                      <TypeBadge item={item} />
                      {drafts[itemKey(item)] && <span className={styles.writing}>작성 중</span>}
                      {item.status === "open" && Date.now() - Date.parse(item.created_at) >= 86_400_000 &&
                        <span className={styles.waiting}>하루 이상 대기</span>}
                      <span className={styles.itemTime}>{relativeTimeText(item.created_at)}</span>
                    </div>
                    <strong className={styles.itemTitle}>{item.subject}</strong>
                    <p className={styles.itemPreview}>{plainText(item.content) || "상세 내용 없음"}</p>
                    <div className={styles.itemMeta}>
                      <span><Building2 size={ICON.xs} />{item.tenant_name || item.tenant_code || "공개 사용자"}</span>
                      <span>{item.author_display_name || "사용자"}</span>
                      {statusFilter === "all" && <StatusBadge status={item.status} />}
                    </div>
                  </button>
                ))
              )}
            </div>

            {pageCount > 1 && (
              <div className={styles.pagination}>
                <button type="button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>이전</button>
                <span>{page} / {pageCount}</span>
                <button type="button" disabled={page === pageCount} onClick={() => setPage((value) => value + 1)}>다음</button>
              </div>
            )}
          </section>

          <section ref={detailPaneRef} tabIndex={-1} className={styles.detailPane} aria-label={selected ? "문의 상세" : "운영 브리핑"}>
            {selected ? (
              <InboxDetail
                key={itemKey(selected)}
                item={selected}
                adminMemo={adminMemo}
                replyText={draft?.text ?? ""}
                memoChanged={memoChanged}
                onDiscardMemo={() => discard(itemKey(selected), draft)}
                isSaving={updateItemMutation.isPending}
                isReplying={replyMutation.isPending}
                onAdminMemoChange={text => edit(itemKey(selected), text, selected)}
                onAcceptLatest={() => edit(itemKey(selected), adminMemo, selected, true)}
                onReplyTextChange={text => edit(itemKey(selected), text)}
                onReply={handleReply}
                onOperationalUpdate={handleOperationalUpdate}
                onClose={closeDetail}
                onAttachment={async (attachmentId) => {
                  const popup = window.open("", "_blank");
                  try {
                    const { url } = await getInboxAttachmentUrl(selected.id, attachmentId);
                    if (popup) {
                      popup.opener = null;
                      popup.location.href = url;
                    } else {
                      window.location.assign(url);
                    }
                  } catch {
                    popup?.close();
                    toast("첨부파일을 열지 못했습니다.", "error");
                  }
                }}
              />
            ) : (
              <div className={styles.brief}>
                <Operations query={dashboard} compact />
                {stats?.audit?.recent && <RecentActivity summary={stats} />}
              </div>
            )}
          </section>
      </div>
    </main>
  );
}

function InboxDetail({
  item,
  adminMemo,
  replyText,
  memoChanged,
  onDiscardMemo,
  onAcceptLatest,
  isSaving,
  isReplying,
  onAdminMemoChange,
  onReplyTextChange,
  onReply,
  onOperationalUpdate,
  onClose,
  onAttachment,
}: {
  item: InboxItem;
  adminMemo: string;
  replyText: string;
  memoChanged: boolean;
  onDiscardMemo: () => void;
  onAcceptLatest: () => void;
  isSaving: boolean;
  isReplying: boolean;
  onAdminMemoChange: (value: string) => void;
  onReplyTextChange: (value: string) => void;
  onReply: () => void;
  onOperationalUpdate: (status: InboxStatus) => void;
  onClose: () => void;
  onAttachment: (attachmentId: number) => void;
}) {
  const memoLength = Array.from(adminMemo).length;
  const tooLong = memoLength > MEMO_LIMIT;
  const reference = isDesignRequest(item) ? designReference(item.content) : undefined;
  return (
    <div className={styles.detailShell} data-testid="inbox-detail">
      <header className={styles.detailHeader}>
        <div className={styles.detailBadges}>
          <TypeBadge item={item} />
          <StatusBadge status={item.status} />
          <SourceBadge source={item.source} />
          <button type="button" className={styles.closeButton} onClick={onClose} aria-label="상세 닫기">
            <X size={ICON.sm} />
          </button>
        </div>
        <h2>{item.subject}</h2>
        <p>
          {item.author_display_name || "사용자"} · {numericDateTimeText(item.created_at)}
        </p>
      </header>

      <div className={styles.detailScroll}>
        <dl className={styles.contextGrid}>
          <div><dt>학원</dt><dd>{item.tenant_name || "공개 사용자"}{item.tenant_code ? ` · ${item.tenant_code}` : ""}</dd></div>
          <div><dt>유입 경로</dt><dd>{item.source_label}</dd></div>
          {item.contact_phone && (
            <div>
              <dt>연락처</dt>
              <dd><a href={`tel:${item.contact_phone}`}><Phone size={ICON.xs} />{item.contact_phone}</a></dd>
            </div>
          )}
          {item.context.route && <div><dt>화면 경로</dt><dd>{item.context.route}</dd></div>}
          {item.context.screen_size && <div><dt>화면 크기</dt><dd>{item.context.screen_size}</dd></div>}
          {item.category_label && <div><dt>관심 항목</dt><dd>{item.category_label}</dd></div>}
        </dl>

        <section className={styles.detailSection}>
          <h3>문의 내용</h3>
          <div className={styles.messageBody}>{plainText(item.content) || "작성된 상세 내용이 없습니다."}</div>
          {reference && (
            <a className={styles.referenceLink} href={reference} target="_blank" rel="noopener noreferrer">
              참고 사이트 열기 <ExternalLink size={ICON_FOR_BUTTON.sm} aria-hidden />
            </a>
          )}
        </section>

        {item.attachments.length > 0 && (
          <section className={styles.detailSection}>
            <h3>첨부파일 {item.attachments.length}개</h3>
            <div className={styles.attachmentList}>
              {item.attachments.map((attachment) => (
                <button type="button" key={attachment.id} onClick={() => onAttachment(attachment.id)}>
                  <Paperclip size={ICON.sm} />
                  <span>{attachment.original_name}</span>
                  <small>{formatBytes(attachment.size_bytes)}</small>
                </button>
              ))}
            </div>
          </section>
        )}

        {item.source === "support" && (
          <section className={styles.detailSection}>
            <h3>대화 {item.replies.length}건</h3>
            {item.replies.length === 0 ? (
              <p className={styles.sectionEmpty}>아직 등록된 답변이 없습니다.</p>
            ) : (
              <div className={styles.replyList}>
                {item.replies.map((reply) => (
                  <article className={styles.replyCard} key={reply.id} data-platform={reply.is_platform_reply ? "true" : undefined}>
                    <div>
                      <strong>{reply.created_by_display || (reply.is_platform_reply ? "개발팀" : "문의자")}</strong>
                      {reply.is_platform_reply && <Badge tone="primary" size="xs">개발팀 답변</Badge>}
                      <time>{numericDateTimeText(reply.created_at)}</time>
                    </div>
                    <p>{plainText(reply.content)}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {item.source === "support" ? (
        <footer className={styles.composer}>
          <textarea
            aria-label="문의자에게 보낼 답변"
            disabled={isReplying}
            value={replyText}
            onChange={(event) => onReplyTextChange(event.target.value)}
            placeholder="문의자에게 보낼 답변을 입력하세요."
            rows={3}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                onReply();
              }
            }}
          />
          <div>
            <span>문의자에게 공개 · Ctrl/⌘ + Enter</span>
            <button type="button" disabled={!replyText.trim() || isReplying} onClick={onReply}>
              {isReplying ? "전송 중…" : "답변 등록"}
            </button>
          </div>
        </footer>
      ) : (
        <footer className={styles.operationPanel}>
          <label>
            <span>내부 처리 메모 · {memoLength.toLocaleString("ko-KR")} / 2,000자</span>
            <textarea
              disabled={isSaving}
              aria-invalid={tooLong}
              value={adminMemo}
              onChange={(event) => onAdminMemoChange(event.target.value)}
              placeholder="연락 결과나 후속 조치를 기록하세요. 외부에는 공개되지 않습니다."
              rows={2}
            />
          </label>
          {tooLong && <aside role="alert">메모는 2,000자까지 저장할 수 있습니다. {memoLength - MEMO_LIMIT}자를 줄여 주세요.</aside>}
          {memoChanged && (
            <aside role="alert">
              <strong>다른 곳에서 처리 상태나 메모를 변경했습니다.</strong>
              <p>최신 메모 · {item.admin_memo || "비어 있음"}</p>
              <button type="button" className={styles.secondaryAction} onClick={onAcceptLatest}>내 초안으로 계속 편집</button>
              <button type="button" className={styles.secondaryAction} onClick={onDiscardMemo}>초안 버리고 최신 메모 사용</button>
            </aside>
          )}
          <div>
            <button
              type="button"
              className={styles.secondaryAction}
              disabled={isSaving || memoChanged || tooLong}
              onClick={() => onOperationalUpdate(item.status)}
            >
              메모 저장
            </button>
            <button
              type="button"
              className={item.status === "open" ? styles.resolveAction : styles.reopenAction}
              disabled={isSaving || memoChanged || tooLong}
              onClick={() => onOperationalUpdate(item.status === "open" ? "resolved" : "open")}
            >
              {item.status === "open" ? "처리 완료" : "미처리로 전환"}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}

function TypeBadge({ item }: { item: InboxItem }) {
  if (isDesignRequest(item)) {
    return <Badge tone="primary" size="xs" shape="square">홈페이지 디자인</Badge>;
  }
  const meta = {
    bug: { label: "버그", tone: "danger" as const },
    feedback: { label: "개선", tone: "primary" as const },
    contact: { label: "도입 문의", tone: "teal" as const },
  }[item.inquiry_type];
  return <Badge tone={meta.tone} size="xs" shape="square">{meta.label}</Badge>;
}

function SourceBadge({ source }: { source: InboxSource }) {
  const label = source === "lead" ? "웹 문의" : source === "incident" ? "빠른 신고" : "지원 티켓";
  return <Badge tone="neutral" size="xs" shape="square">{label}</Badge>;
}

function StatusBadge({ status }: { status: InboxStatus }) {
  return (
    <Badge tone={status === "open" ? "warning" : "success"} size="xs" shape="square">
      {status === "open" ? "미처리" : "완료"}
    </Badge>
  );
}

function StateMessage({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: typeof Inbox;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className={styles.stateMessage}>
      <Icon size={ICON.lg} />
      <strong>{title}</strong>
      <p>{description}</p>
      {actionLabel && onAction && <button type="button" onClick={onAction}>{actionLabel}</button>}
    </div>
  );
}

function QueueSkeleton() {
  return (
    <div className={styles.skeletonList} aria-label="문의 목록 로딩 중">
      {[0, 1, 2, 3].map((value) => <div key={value}><span /><strong /><p /></div>)}
    </div>
  );
}

function itemKey(item: Pick<InboxItem, "source" | "id">) {
  return `${item.source}:${item.id}`;
}

function plainText(value: string) {
  if (!value) return "";
  const documentValue = new DOMParser().parseFromString(value, "text/html");
  documentValue.body.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  documentValue.body.querySelectorAll("p, div, li").forEach((node) => node.append("\n"));
  return (documentValue.body.textContent || "").trim();
}

function relativeTimeText(iso: string) {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}일 전`;
  return numericDateText(iso);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
