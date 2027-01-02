import type { AxiosRequestConfig } from "axios";
import type { components } from "@/shared/api/generated/schema";
import { richHtmlToPlainText, richHtmlToPreviewText } from "@/shared/utils/richHtml";

export const COMMUNITY_PREFIX = "/community";

export interface CommunityHttpClient {
  get<T = unknown>(url: string, config?: AxiosRequestConfig): Promise<{ data: T }>;
  post<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<{ data: T }>;
  patch<T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig): Promise<{ data: T }>;
  delete<T = unknown>(url: string, config?: AxiosRequestConfig): Promise<{ data: T }>;
}

export type CommunityScope = "all" | "lecture" | "session";

export interface CommunityScopeParams {
  scope: CommunityScope;
  lectureId?: number | null;
  sessionId?: number | null;
}

export interface ScopeNodeMinimal {
  id: number;
  level: "COURSE" | "SESSION";
  lecture: number;
  session: number | null;
  lecture_title: string;
  session_title: string | null;
}

export interface PostMappingItem {
  id: number;
  post: number;
  node: number;
  node_detail: ScopeNodeMinimal;
  created_at: string;
}

export interface PostAttachment {
  id: number;
  original_name: string;
  size_bytes: number;
  content_type: string;
  created_at: string;
  /** R2 presigned URL (1h TTL). 이미지/문서 inline 표시용. */
  download_url?: string | null;
  resource_open?: boolean;
  can_preview?: boolean;
}

export type PostType = "notice" | "board" | "materials" | "qna" | "counsel";
export type PostStatus = "draft" | "published" | "archived";

export type AssignmentFilter = "all" | "mine" | "unassigned";
export type QuestionAssignment = {
  lecture_id: number | null; lecture_title: string; teacher_id: number | null; teacher_name: string;
  state: "assigned" | "unassigned" | "inactive" | "no_lecture";
  is_mine: boolean;
};

export function assignmentLabel(assignment: QuestionAssignment) {
  const state = assignment.state === "assigned" ? (assignment.is_mine ? "내 담당" : assignment.teacher_name + " 담당")
    : assignment.state === "inactive" ? "담당자 재지정 필요"
    : assignment.state === "no_lecture" ? "강의 미지정" : "담당자 없음";
  return [assignment.lecture_title, state].filter(Boolean).join(" · ");
}

export function matchesAssignment(assignment: QuestionAssignment | null | undefined, filter: AssignmentFilter) {
  if (filter === "all") return true;
  if (!assignment) return false;
  return filter === "mine" ? assignment.state === "assigned" && assignment.is_mine
    : ["inactive", "no_lecture", "unassigned"].includes(assignment.state);
}

export interface PostEntity {
  qna_lecture_id?: number | null;
  qna_assignment?: QuestionAssignment | null;
  id: number;
  tenant?: number;
  post_type: PostType;
  title: string;
  content: string;
  created_by: number | null;
  created_by_display?: string | null;
  created_by_deleted?: boolean;
  author_role?: "staff" | "student" | "parent";
  created_at: string;
  updated_at?: string;
  replies_count?: number;
  like_count?: number;
  is_liked?: boolean;
  mappings: PostMappingItem[];
  attachments?: PostAttachment[];
  category_label?: string | null;
  is_urgent?: boolean;
  is_pinned?: boolean;
  status?: PostStatus;
  published_at?: string | null;
  meta?: Record<string, unknown>;
}

export type PostUpdatePayload = Pick<
  PostEntity,
  "title" | "content" | "is_urgent" | "is_pinned" | "status" | "published_at"
>;

export type ResolvedPostScope =
  | { kind: "global"; nodeIds: number[] }
  | { kind: "scoped"; nodeIds: number[] }
  | { kind: "invalid"; nodeIds: number[] };

export interface CommunityPostCreatePayload {
  qna_lecture_id?: number;
  post_type?: PostType;
  title: string;
  content: string;
  created_by?: number | null;
  node_ids: number[];
  category_label?: string | null;
  is_urgent?: boolean;
  is_pinned?: boolean;
  status?: PostStatus;
  published_at?: string | null;
}

export type CommunityDeleteCounts = {
  posts: number;
  attachments: number;
  r2_objects: number;
};

export type CommunityStorageCleanupCounts = {
  pending: number;
  failed: number;
  cleaned: number;
};

export type CommunityDeleteResult =
  | { status: "deleted" }
  | {
      status: "deleted_with_storage_cleanup_pending";
      detail: string;
      deleted: CommunityDeleteCounts;
      storage_cleanup: CommunityStorageCleanupCounts;
    };

export interface Question {
  id: number;
  enrollment?: number;
  title: string;
  content: string;
  created_at: string;
  is_answered?: boolean;
  student_name?: string;
  lecture_id?: number;
  lecture_title?: string;
  qna_assignment?: QuestionAssignment | null;
  created_by?: number | null;
  created_by_deleted?: boolean;
  category_label?: string | null;
}

export interface Answer {
  id: number;
  parent_reply?: number | null;
  question: number;
  content: string;
  created_at: string;
  created_by_display?: string | null;
  author_role?: string;
  attachments?: PostAttachment[];
}

export interface ReplyReview {
  idempotency_key: string;
  expected_reply_version: string;
}

export interface ReplyPhotoBatch {
  files: File[];
  requestKey: string;
}

export type BulkStatusValue = PostStatus;

export interface BulkStatusResult {
  updated: number;
  status: BulkStatusValue;
}

export interface PostAuthorContext {
  id: number;
  name: string;
  displayName: string;
  school: string | null;
  schoolClass: string | null;
  grade: number | null;
  studentPhone: string | null;
  parentPhone: string | null;
  enrollments: Array<{
    id: number;
    lectureId: number | null;
    lectureName: string | null;
    lectureColor: string | null;
    lectureChipLabel: string | null;
  }>;
}

export interface PostCountsResponse {
  total: number;
  global_count: number;
  by_node_id: Record<number, number>;
  by_lecture_id: Record<number, number>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object";
}

function listFromResponse<T>(data: unknown): T[] {
  if (isObject(data) && Array.isArray(data.results)) return data.results as T[];
  return Array.isArray(data) ? (data as T[]) : [];
}

function plainOptional(value: string | null | undefined): string | null | undefined {
  return value == null ? value : richHtmlToPlainText(value);
}

export function normalizeCommunityPostDisplay(post: PostEntity): PostEntity {
  return {
    ...post,
    title: richHtmlToPlainText(post.title),
    created_by_display: plainOptional(post.created_by_display),
    category_label: plainOptional(post.category_label),
    mappings: Array.isArray(post.mappings)
      ? post.mappings.map((mapping) => ({
          ...mapping,
          node_detail: {
            ...mapping.node_detail,
            lecture_title: richHtmlToPlainText(mapping.node_detail.lecture_title),
            session_title: plainOptional(mapping.node_detail.session_title) ?? null,
          },
        }))
      : [],
    attachments: Array.isArray(post.attachments)
      ? post.attachments.map((attachment) => ({
          ...attachment,
          original_name: richHtmlToPlainText(attachment.original_name),
        }))
      : post.attachments,
  };
}

export function communityRowsFromResponse(data: unknown): PostEntity[] {
  return listFromResponse<PostEntity>(data).map(normalizeCommunityPostDisplay);
}

export function dedupeCommunityPostsById<T extends { id: number }>(rows: T[]): T[] {
  const seen = new Set<number>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

export function sortCommunityPostsPinnedFirst<T extends Pick<PostEntity, "is_pinned" | "created_at">>(
  posts: T[],
): T[] {
  return [...posts].sort((a, b) => {
    if ((a.is_pinned ?? false) !== (b.is_pinned ?? false)) return a.is_pinned ? -1 : 1;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export function isCommunityPostAnswered(post: Pick<PostEntity, "replies_count">): boolean {
  return (post.replies_count ?? 0) > 0;
}

export function isHttpStatus(error: unknown, status: number): boolean {
  if (!isObject(error) || !isObject(error.response)) return false;
  return error.response.status === status;
}

export function resolveNodeIdFromScope(
  nodes: ScopeNodeMinimal[],
  params: CommunityScopeParams,
): number | null {
  if (params.scope === "all") return null;
  if (params.scope === "lecture" && params.lectureId != null) {
    const node = nodes.find((x) => x.lecture === params.lectureId && x.session == null);
    return node?.id ?? null;
  }
  if (params.scope === "session" && params.lectureId != null && params.sessionId != null) {
    const node = nodes.find(
      (x) => x.lecture === params.lectureId && Number(x.session) === params.sessionId,
    );
    return node?.id ?? null;
  }
  return null;
}

export function resolvePostNodeIdsForCreate(
  nodes: ScopeNodeMinimal[],
  params: CommunityScopeParams,
): ResolvedPostScope {
  if (params.scope === "all") return { kind: "global", nodeIds: [] };
  if (params.scope === "session" && params.lectureId != null && params.sessionId != null) {
    const node = nodes.find(
      (x) => x.lecture === params.lectureId && Number(x.session) === params.sessionId,
    );
    return node ? { kind: "scoped", nodeIds: [node.id] } : { kind: "invalid", nodeIds: [] };
  }
  if (params.scope === "lecture" && params.lectureId != null) {
    const nodeIds = nodes
      .filter((x) => x.lecture === params.lectureId && x.level === "COURSE")
      .map((x) => x.id);
    return nodeIds.length > 0 ? { kind: "scoped", nodeIds } : { kind: "invalid", nodeIds: [] };
  }
  return { kind: "invalid", nodeIds: [] };
}

export function postEntityToQuestion(post: PostEntity): Omit<Question, "is_answered"> {
  const firstNode = post.mappings?.[0]?.node_detail;
  return {
    id: post.id,
    title: post.title,
    content: post.content,
    created_at: post.created_at,
    student_name: post.created_by_display ?? undefined,
    created_by: post.created_by ?? undefined,
    created_by_deleted: post.created_by_deleted,
    ...(post.qna_assignment ? { qna_assignment: post.qna_assignment } : {}),
    lecture_id: firstNode?.lecture,
    lecture_title: firstNode?.lecture_title,
    category_label: post.category_label,
  };
}

function paramsWithPage(params?: { page?: number; pageSize?: number }): Record<string, number> {
  const out: Record<string, number> = {};
  if (params?.page != null) out.page = params.page;
  if (params?.pageSize != null) out.page_size = params.pageSize;
  return out;
}

export async function fetchCommunityScopeNodes(
  client: CommunityHttpClient,
): Promise<ScopeNodeMinimal[]> {
  const res = await client.get(`${COMMUNITY_PREFIX}/scope-nodes/`, { params: { page_size: 500 } });
  return listFromResponse<ScopeNodeMinimal>(res.data).map((node) => ({
    ...node,
    lecture_title: richHtmlToPlainText(node.lecture_title),
    session_title: plainOptional(node.session_title) ?? null,
  }));
}

export async function fetchCommunityPosts(
  client: CommunityHttpClient,
  params: { nodeId?: number | null; pageSize?: number; postType?: PostType },
): Promise<PostEntity[]> {
  const res = await client.get<PostEntity[] | { results?: PostEntity[] }>(
    `${COMMUNITY_PREFIX}/posts/`,
    {
      params: {
        node_id: params.nodeId ?? undefined,
        page_size: params.pageSize,
        post_type: params.postType,
      },
    },
  );
  return communityRowsFromResponse(res.data);
}

export async function fetchCommunityPost(
  client: CommunityHttpClient,
  id: number,
): Promise<PostEntity | null> {
  try {
    const res = await client.get<PostEntity>(`${COMMUNITY_PREFIX}/posts/${id}/`);
    return normalizeCommunityPostDisplay(res.data);
  } catch (error: unknown) {
    if (isHttpStatus(error, 404)) return null;
    throw error;
  }
}

export async function fetchCommunityEndpointPosts(
  client: CommunityHttpClient,
  endpoint: "notices" | "board" | "materials",
  params?: { page?: number; pageSize?: number },
): Promise<PostEntity[]> {
  const res = await client.get<PostEntity[] | { results?: PostEntity[] }>(
    `${COMMUNITY_PREFIX}/posts/${endpoint}/`,
    { params: paramsWithPage(params) },
  );
  return dedupeCommunityPostsById(communityRowsFromResponse(res.data));
}

export function fetchCommunityNoticePosts(
  client: CommunityHttpClient,
  params?: { page?: number; pageSize?: number },
): Promise<PostEntity[]> {
  return fetchCommunityEndpointPosts(client, "notices", params);
}

export function fetchCommunityBoardPosts(
  client: CommunityHttpClient,
  params?: { page?: number; pageSize?: number },
): Promise<PostEntity[]> {
  return fetchCommunityEndpointPosts(client, "board", params);
}

export function fetchCommunityMaterialsPosts(
  client: CommunityHttpClient,
  params?: { page?: number; pageSize?: number },
): Promise<PostEntity[]> {
  return fetchCommunityEndpointPosts(client, "materials", params);
}

export async function fetchCommunityAdminPosts(
  client: CommunityHttpClient,
  params: {
    postType?: PostType | null;
    lectureId?: number | null;
    q?: string | null;
    page?: number;
    pageSize?: number;
  },
): Promise<{ results: PostEntity[]; count: number }> {
  const res = await client.get<{ results?: PostEntity[]; count?: number }>(
    `${COMMUNITY_PREFIX}/admin/posts/`,
    {
      params: {
        post_type: params.postType ?? undefined,
        lecture_id: params.lectureId ?? undefined,
        q: params.q ?? undefined,
        page: params.page ?? 1,
        page_size: params.pageSize ?? 20,
      },
    },
  );
  return {
    results: Array.isArray(res.data.results)
      ? res.data.results.map(normalizeCommunityPostDisplay)
      : [],
    count: typeof res.data.count === "number" ? res.data.count : 0,
  };
}

export async function createCommunityPost(
  client: CommunityHttpClient,
  data: CommunityPostCreatePayload,
): Promise<PostEntity> {
  const res = await client.post<PostEntity>(`${COMMUNITY_PREFIX}/posts/`, data);
  return normalizeCommunityPostDisplay(res.data);
}

export async function updateCommunityPostNodes(
  client: CommunityHttpClient,
  postId: number,
  nodeIds: number[],
): Promise<PostEntity> {
  const res = await client.patch<PostEntity>(`${COMMUNITY_PREFIX}/posts/${postId}/nodes/`, {
    node_ids: nodeIds,
  });
  return normalizeCommunityPostDisplay(res.data);
}

export async function updateCommunityPost(
  client: CommunityHttpClient,
  postId: number,
  data: Partial<PostUpdatePayload>,
): Promise<PostEntity> {
  const res = await client.patch<PostEntity>(`${COMMUNITY_PREFIX}/posts/${postId}/`, data);
  return normalizeCommunityPostDisplay(res.data);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function parseStorageCleanupPending(
  error: unknown,
  expected: { posts: number; attachments?: number },
): CommunityDeleteResult | null {
  const response = (error as { response?: { status?: unknown; data?: unknown } } | null)?.response;
  if (response?.status !== 502) return null;

  const data = asRecord(response.data);
  const deleted = asRecord(data?.deleted);
  const storageCleanup = asRecord(data?.storage_cleanup);
  if (
    data?.code !== "community_storage_cleanup_pending"
    || typeof data.detail !== "string"
    || !data.detail.trim()
    || !deleted
    || !storageCleanup
    || deleted.posts !== expected.posts
    || (expected.attachments != null && deleted.attachments !== expected.attachments)
    || !isNonNegativeInteger(deleted.attachments)
    || !isNonNegativeInteger(deleted.r2_objects)
    || !isNonNegativeInteger(storageCleanup.pending)
    || !isNonNegativeInteger(storageCleanup.failed)
    || !isNonNegativeInteger(storageCleanup.cleaned)
    || storageCleanup.pending + storageCleanup.failed <= 0
  ) {
    return null;
  }

  return {
    status: "deleted_with_storage_cleanup_pending",
    detail: richHtmlToPlainText(data.detail),
    deleted: {
      posts: expected.posts,
      attachments: deleted.attachments,
      r2_objects: deleted.r2_objects,
    },
    storage_cleanup: {
      pending: storageCleanup.pending,
      failed: storageCleanup.failed,
      cleaned: storageCleanup.cleaned,
    },
  };
}

export function getCommunityStorageCleanupNotice(result: CommunityDeleteResult): string | null {
  if (result.status === "deleted") return null;
  const { pending, failed } = result.storage_cleanup;
  const incomplete = pending + failed;
  const breakdown = [
    pending > 0 ? `정리 대기 ${pending}개` : null,
    failed > 0 ? `정리 실패 ${failed}개` : null,
  ].filter(Boolean).join(" · ");
  return `${result.detail} 미완료 원본 파일 ${incomplete}개 (${breakdown}). 동일한 삭제를 다시 시도하지 마세요.`;
}

export type QnaTrashItem = components["schemas"]["QnaTrashItem"] & { kind: "question" | "reply" };
type QnaTrashPage = Omit<components["schemas"]["QnaTrashPage"], "results"> & { results: QnaTrashItem[] };

const qnaTrashPath = `${COMMUNITY_PREFIX}/posts/qna-trash/`;
export const QNA_TRASH_PAGE_SIZE = 20;

export async function fetchQnaTrash(client: CommunityHttpClient, page: number) {
  const { data } = await client.get<QnaTrashPage>(qnaTrashPath, {
    params: { page, page_size: QNA_TRASH_PAGE_SIZE },
  });
  if (!Number.isSafeInteger(data?.count) || data.count < 0 || !Array.isArray(data.results)
    || data.results.some(item => !Number.isSafeInteger(item?.id) || item.id < 1
      || !Number.isSafeInteger(item.post_id) || item.post_id < 1
      || !(item.kind === "question" ? item.reply_id === null
        : item.kind === "reply" && Number.isSafeInteger(item.reply_id) && Number(item.reply_id) > 0)
      || typeof item.title !== "string" || typeof item.preview !== "string"
      || !Number.isFinite(Date.parse(item.deleted_at))
      || !Number.isSafeInteger(item.attachment_count) || item.attachment_count < 0
      || !Number.isSafeInteger(item.reply_count) || item.reply_count < 0)) {
    throw new Error("휴지통 목록을 확인할 수 없습니다.");
  }
  return {
    ...data,
    results: data.results.map(item => ({ ...item, preview: richHtmlToPreviewText(item.preview, 120) })),
  };
}

export async function restoreQnaItem(client: CommunityHttpClient, item: QnaTrashItem) {
  const { data } = await client.post<components["schemas"]["QnaRestored"]>(
    `${qnaTrashPath}${item.id}/restore/`, {},
  );
  if (data?.post_id !== item.post_id || data.reply_id !== item.reply_id) {
    throw new Error("복구 결과를 확인할 수 없습니다. 목록을 다시 확인해 주세요.");
  }
}

export async function deleteCommunityPost(
  client: CommunityHttpClient,
  postId: number,
  expectedReplyVersion?: string,
): Promise<CommunityDeleteResult> {
  try {
    await client.delete(`${COMMUNITY_PREFIX}/posts/${postId}/`, expectedReplyVersion
      ? { params: { expected_reply_version: expectedReplyVersion } } : undefined);
    return { status: "deleted" };
  } catch (error) {
    const partial = parseStorageCleanupPending(error, { posts: 1 });
    if (partial) return partial;
    throw error;
  }
}

export async function bulkUpdateCommunityPostStatus(
  client: CommunityHttpClient,
  ids: number[],
  newStatus: BulkStatusValue,
): Promise<BulkStatusResult> {
  const res = await client.post<BulkStatusResult>(`${COMMUNITY_PREFIX}/admin/posts/bulk-status/`, {
    ids,
    status: newStatus,
  });
  return res.data;
}

export async function fetchCommunityPostReplies(
  client: CommunityHttpClient,
  postId: number,
  options?: { fallbackToEmpty?: boolean; emptyOn404?: boolean },
): Promise<Answer[]> {
  try {
    const res = await client.get<Answer[] | { results?: Answer[] }>(
      `${COMMUNITY_PREFIX}/posts/${postId}/replies/`,
    );
    return listFromResponse<Answer>(res.data).map((answer) => ({
      ...answer,
      created_by_display: plainOptional(answer.created_by_display),
    }));
  } catch (error: unknown) {
    if (options?.fallbackToEmpty || (options?.emptyOn404 && isHttpStatus(error, 404))) return [];
    throw error;
  }
}

export async function createCommunityPhotoReply(
  client: CommunityHttpClient,
  postId: number,
  content: string,
  photos: ReplyPhotoBatch,
  review?: ReplyReview,
) {
  const form = new FormData();
  form.append("content", content);
  form.append("idempotency_key", photos.requestKey);
  if (review) form.append("expected_reply_version", review.expected_reply_version);
  for (const file of photos.files) form.append("files", file);
  const { data } = await client.post<Answer & { post: number }>(
    `${COMMUNITY_PREFIX}/posts/${postId}/replies/with-images/`,
    form,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return data;
}

export async function createCommunityAnswer(
  client: CommunityHttpClient,
  questionId: number,
  content: string,
  photos?: ReplyPhotoBatch,
  review?: ReplyReview,
): Promise<Answer> {
  if (photos) return createCommunityPhotoReply(client, questionId, content, photos, review);
  const res = await client.post<{
    id: number;
    post?: number;
    question?: number;
    content: string;
    created_at: string;
    created_by_display?: string | null;
  }>(`${COMMUNITY_PREFIX}/posts/${questionId}/replies/`, { content, ...review });
  return {
    id: res.data.id,
    question: res.data.question ?? res.data.post ?? questionId,
    content: res.data.content,
    created_at: res.data.created_at,
    created_by_display: plainOptional(res.data.created_by_display) ?? null,
  };
}

export async function updateCommunityReply(
  client: CommunityHttpClient,
  postId: number,
  replyId: number,
  content: string,
): Promise<Answer> {
  const res = await client.patch<Answer>(
    `${COMMUNITY_PREFIX}/posts/${postId}/replies/${replyId}/`,
    { content },
  );
  return {
    ...res.data,
    created_by_display: plainOptional(res.data.created_by_display),
  };
}

export async function deleteCommunityReply(
  client: CommunityHttpClient,
  postId: number,
  replyId: number,
): Promise<CommunityDeleteResult> {
  try {
    await client.delete(`${COMMUNITY_PREFIX}/posts/${postId}/replies/${replyId}/`);
    return { status: "deleted" };
  } catch (error) {
    const partial = parseStorageCleanupPending(error, { posts: 0 });
    if (partial) return partial;
    throw error;
  }
}

export async function uploadCommunityPostAttachments(
  client: CommunityHttpClient,
  postId: number,
  files: File[],
  idempotencyKey?: string,
): Promise<PostAttachment[]> {
  const formData = new FormData();
  for (const file of files) formData.append("files", file);
  if (idempotencyKey) formData.append("idempotency_key", idempotencyKey);
  const res = await client.post<PostAttachment[]>(
    `${COMMUNITY_PREFIX}/posts/${postId}/attachments/`,
    formData,
    { headers: { "Content-Type": "multipart/form-data" } },
  );
  return Array.isArray(res.data)
    ? res.data.map((attachment) => ({
        ...attachment,
        original_name: richHtmlToPlainText(attachment.original_name),
      }))
    : [];
}

export function createClientRequestKey(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  if (typeof webCrypto?.getRandomValues === "function") {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-request`;
}

export async function getCommunityAttachmentDownloadUrl(
  client: CommunityHttpClient,
  postId: number,
  attId: number,
): Promise<{ url: string; original_name: string }> {
  const res = await client.get<{ url: string; original_name: string }>(
    `${COMMUNITY_PREFIX}/posts/${postId}/attachments/${attId}/download/`,
  );
  return {
    ...res.data,
    original_name: richHtmlToPlainText(res.data.original_name),
  };
}

export async function deleteCommunityPostAttachment(
  client: CommunityHttpClient,
  postId: number,
  attId: number,
): Promise<CommunityDeleteResult> {
  try {
    await client.delete(`${COMMUNITY_PREFIX}/posts/${postId}/attachments/${attId}/`);
    return { status: "deleted" };
  } catch (error) {
    const partial = parseStorageCleanupPending(error, { posts: 0, attachments: 1 });
    if (partial) return partial;
    throw error;
  }
}

export async function fetchCommunityPostCounts(
  client: CommunityHttpClient,
  postType: PostType,
): Promise<PostCountsResponse> {
  const res = await client.get<Partial<PostCountsResponse>>(`${COMMUNITY_PREFIX}/posts/counts/`, {
    params: { post_type: postType },
  });
  return {
    total: typeof res.data.total === "number" ? res.data.total : 0,
    global_count: typeof res.data.global_count === "number" ? res.data.global_count : 0,
    by_node_id: res.data.by_node_id ?? {},
    by_lecture_id: res.data.by_lecture_id ?? {},
  };
}
