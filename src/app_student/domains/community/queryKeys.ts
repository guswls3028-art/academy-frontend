// PATH: src/app_student/domains/community/queryKeys.ts

import { studentQueryKeys } from "@student/shared/api/queryKeys";

export const studentCommunityQueryKeys = {
  myActivity: (limit: number) => ["student", "community", "my-activity", limit] as const,
  me: studentQueryKeys.me,
  questionLectures: (scope: unknown) => ["student", "community", "question-lectures", scope] as const,
  notificationCounts: studentQueryKeys.notificationCounts,

  library: (scope: string, filter: unknown, page: number) => ["student", "library", scope, filter, page] as const,
  libraryPost: (scope: string, id: number) => ["student", "library-detail", scope, id] as const,
  noticePosts: ["student", "notice", "posts"] as const,
  noticePost: (postId: number) => ["student", "notice", "post", postId] as const,
  boardPosts: ["student", "board", "posts"] as const,
  boardPost: (postId: number) => ["student", "board", "post", postId] as const,
  materialsPosts: ["student", "materials", "posts"] as const,
  materialsPost: (postId: number) => ["student", "materials", "post", postId] as const,

  qnaQuestions: studentQueryKeys.qnaQuestions,
  qnaQuestion: (questionId: number) => ["student", "qna", "question", questionId] as const,
  qnaReplies: (questionId: number) => ["student", "qna", "replies", questionId] as const,

  counselRequests: studentQueryKeys.counselRequests,
  counselRequest: (requestId: number) => ["student", "counsel", "request", requestId] as const,
  counselReplies: (requestId: number) => ["student", "counsel", "replies", requestId] as const,
};
