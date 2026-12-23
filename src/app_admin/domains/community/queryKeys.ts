// PATH: src/app_admin/domains/community/queryKeys.ts

export const adminCommunityQueryKeys = {
  resources: (id: number) => ["community-resource-settings", id] as const,
  readers: (id: number, fileId: number) => ["community-resource-activity", id, fileId] as const,
  scopeNodes: ["community-scope-nodes"] as const,
  lectureScopeNodes: (tenant: string | null) => ["community-scope-nodes", tenant] as const,
  lectureBoardPosts: (type: "notice" | "materials", tenant: string | null, lectureId: number, page: number) =>
    [type === "notice" ? "community-notice-posts" : "community-materials-posts-all", "lecture", tenant, lectureId, page] as const,
  lectureBoardPost: (type: "notice" | "materials", tenant: string | null, lectureId: number, postId: number | null) =>
    ["community-post", postId, "lecture", tenant, lectureId, type] as const,
  lecturesList: ["lectures-list"] as const,
  lectureSessions: (lectureId: number | null | undefined) => ["lecture-sessions", lectureId] as const,

  boardPosts: ["community-board-posts-all"] as const,
  boardPostsList: (query: string) => ["community-board-posts-all", query] as const,
  noticePosts: ["community-notice-posts"] as const,
  noticePostsList: (query: string) => ["community-notice-posts", query] as const,
  materialsPosts: ["community-materials-posts-all"] as const,
  materialsPostsList: (query: string) => ["community-materials-posts-all", query] as const,
  counselPosts: ["community-counsel-posts"] as const,
  questions: ["community-questions"] as const,
  questionPage: (tenant: string, filter: string, query: string, page: number, assignment = "all", viewer?: number | string) =>
    ["community-questions", tenant, filter, query, page, assignment, viewer] as const,
  questionRouting: (tenant: string, viewer?: number | string) => ["question-routing", tenant, viewer] as const,

  postsRoot: ["community-post"] as const,
  post: (postId: number | null | undefined) => ["community-post", postId] as const,
  postReplies: (postId: number | null | undefined) => ["post-replies", postId] as const,
  counts: (postType: string) => ["community", postType, "counts"] as const,
  adminNotificationCounts: ["admin", "notification-counts"] as const,
};
