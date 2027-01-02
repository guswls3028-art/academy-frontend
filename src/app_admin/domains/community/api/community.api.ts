import api from "@/shared/api/axios";
import {
  matchesAssignment,
  type AssignmentFilter,
  bulkUpdateCommunityPostStatus,
  createCommunityAnswer,
  createCommunityPost,
  deleteCommunityPost,
  deleteCommunityPostAttachment,
  deleteCommunityReply,
  fetchCommunityAdminPosts,
  fetchCommunityBoardPosts,
  fetchCommunityMaterialsPosts,
  fetchCommunityNoticePosts,
  fetchCommunityPost,
  fetchCommunityPostCounts,
  fetchCommunityPostReplies,
  fetchCommunityPosts,
  fetchCommunityScopeNodes,
  getCommunityAttachmentDownloadUrl,
  isCommunityPostAnswered,
  postEntityToQuestion,
  resolveNodeIdFromScope,
  resolvePostNodeIdsForCreate,
  updateCommunityPost,
  updateCommunityPostNodes,
  updateCommunityReply,
  uploadCommunityPostAttachments,
  type BulkStatusValue,
  type ReplyPhotoBatch,
  type ReplyReview,
  type CommunityPostCreatePayload,
  communityRowsFromResponse,
  type PostEntity,
  type PostType,
  type PostUpdatePayload,
} from "@/shared/api/contracts/community";

export type {
  Answer,
  BulkStatusValue,
  CommunityScope,
  CommunityScopeParams,
  PostAttachment,
  PostAuthorContext,
  PostCountsResponse,
  PostEntity,
  PostMappingItem,
  PostStatus,
  PostType,
  PostUpdatePayload,
  Question,
  ResolvedPostScope,
  ScopeNodeMinimal,
} from "@/shared/api/contracts/community";

export {
  isCommunityPostAnswered,
  resolveNodeIdFromScope,
  resolvePostNodeIdsForCreate,
};

export function fetchScopeNodes() {
  return fetchCommunityScopeNodes(api);
}

export function fetchPosts(params: {
  nodeId?: number | null;
  pageSize?: number;
  postType?: PostType;
}) {
  return fetchCommunityPosts(api, params);
}

export function fetchPost(id: number) {
  return fetchCommunityPost(api, id);
}

export function fetchNoticePosts(params?: { page?: number; pageSize?: number }) {
  return fetchCommunityNoticePosts(api, params);
}

export function fetchBoardPostsByEndpoint(params?: { page?: number; pageSize?: number }) {
  return fetchCommunityBoardPosts(api, params);
}

export function fetchMaterialsPostsByEndpoint(params?: { page?: number; pageSize?: number }) {
  return fetchCommunityMaterialsPosts(api, params);
}

export function fetchAdminPosts(params: {
  postType?: PostType | null;
  lectureId?: number | null;
  q?: string | null;
  page?: number;
  pageSize?: number;
}) {
  return fetchCommunityAdminPosts(api, params);
}

export function createPost(data: CommunityPostCreatePayload) {
  return createCommunityPost(api, data);
}

export function updatePostNodes(postId: number, nodeIds: number[]) {
  return updateCommunityPostNodes(api, postId, nodeIds);
}

export function updatePost(postId: number, data: Partial<PostUpdatePayload>) {
  return updateCommunityPost(api, postId, data);
}

export type QuestionFilter = "all" | "pending" | "resolved";
export const QUESTIONS_PER_PAGE = 100;

export async function fetchCommunityQuestions(
  page: number, filter: QuestionFilter, query: string, signal: AbortSignal, assignment: AssignmentFilter = "all",
) {
  const { data } = await api.get<{
    results: PostEntity[];
    count: number;
    qna_counts?: Record<QuestionFilter, number>;
  }>("/community/admin/posts/", {
    params: { post_type: "qna", page, page_size: QUESTIONS_PER_PAGE, qna_filter: filter, q: query || undefined, qna_assignment: assignment === "all" ? undefined : assignment },
    signal,
  });
  if (!Array.isArray(data.results) || !Number.isSafeInteger(data.count) || data.count < 0) {
    throw new Error("질문 목록을 확인할 수 없습니다.");
  }
  const results = communityRowsFromResponse(data).map((post) => ({
    ...postEntityToQuestion(post),
    is_answered: isCommunityPostAnswered(post),
  }));
  if (results.some((item) => !matchesAssignment(item.qna_assignment, assignment))) {
    throw new Error("질문 담당자 정보를 확인할 수 없습니다.");
  }
  const counts = data.qna_counts;
  if (counts) {
    if (![counts.all, counts.pending, counts.resolved].every((n) => Number.isSafeInteger(n) && n >= 0)
      || counts.all !== counts.pending + counts.resolved) throw new Error("질문 통계를 확인할 수 없습니다.");
    return { results, count: data.count, counts };
  }

  // Older APIs ignore qna_filter. Only derive status totals from a complete response.
  const complete = !query && page === 1 && data.count === results.length;
  const resolved = complete ? results.filter((question) => question.is_answered).length : null;
  const legacyCounts = {
    all: query ? null : data.count,
    pending: resolved == null ? null : data.count - resolved,
    resolved,
  };
  if (filter === "all") return { results, count: data.count, counts: legacyCounts };
  if (data.count !== results.length || page !== 1) throw new Error("질문 상태를 확인할 수 없습니다.");
  const matching = results.filter((question) => question.is_answered === (filter === "resolved"));
  return { results: matching, count: matching.length, counts: legacyCounts };
}

export function fetchPostReplies(postId: number, strict = false) {
  return fetchCommunityPostReplies(api, postId, { fallbackToEmpty: !strict });
}

export async function fetchQuestionAnswer(questionId: number) {
  const replies = await fetchPostReplies(questionId);
  return replies.length > 0 ? replies[0] : null;
}

export function createAnswer(questionId: number, content: string, photos?: ReplyPhotoBatch, review?: ReplyReview) {
  return createCommunityAnswer(api, questionId, content, photos, review);
}

export function deletePost(postId: number, expectedReplyVersion?: string) {
  return deleteCommunityPost(api, postId, expectedReplyVersion);
}

export function bulkUpdatePostStatus(ids: number[], newStatus: BulkStatusValue) {
  return bulkUpdateCommunityPostStatus(api, ids, newStatus);
}

export function updateReply(postId: number, replyId: number, content: string) {
  return updateCommunityReply(api, postId, replyId, content);
}

export function deleteReply(postId: number, replyId: number) {
  return deleteCommunityReply(api, postId, replyId);
}

export function uploadPostAttachments(
  postId: number,
  files: File[],
  idempotencyKey?: string,
) {
  return uploadCommunityPostAttachments(api, postId, files, idempotencyKey);
}

export function getAttachmentDownloadUrl(postId: number, attId: number) {
  return getCommunityAttachmentDownloadUrl(api, postId, attId);
}

export function deletePostAttachment(postId: number, attId: number) {
  return deleteCommunityPostAttachment(api, postId, attId);
}

export async function fetchPostAuthorContext(studentId: number) {
  const { getStudentDetail } = await import("@admin/domains/students/api/students.api");
  const student = await getStudentDetail(studentId);
  return {
    id: student.id,
    name: student.name,
    displayName: student.displayName,
    school: student.school,
    schoolClass: student.schoolClass,
    grade: student.grade,
    studentPhone: student.studentPhone,
    parentPhone: student.parentPhone,
    enrollments: student.enrollments.map((enrollment) => ({
      id: enrollment.id,
      lectureId: enrollment.lectureId,
      lectureName: enrollment.lectureName,
      lectureColor: enrollment.lectureColor,
      lectureChipLabel: enrollment.lectureChipLabel,
    })),
  };
}

export function fetchPostCounts(postType: PostType) {
  return fetchCommunityPostCounts(api, postType);
}
