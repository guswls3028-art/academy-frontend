// PATH: src/app_teacher/domains/comms/queryKeys.ts
import { teacherMessageAutoSendQueryKey, teacherMessageTemplatesQueryKey } from "@/shared/notifications/messageTemplateQueryKey";

export const teacherCommsQueryKeys = {
  withViewerScope: (key: readonly unknown[], viewerScope: readonly unknown[]) => [...key, ...viewerScope] as const,
  posts: ["teacher-comms"] as const,
  postsList: (tab: string, searchQuery: string, assignment = "all", page = 1) => ["teacher-comms", tab, searchQuery, assignment, page] as const,
  registrationRequests: ["teacher-registration-requests"] as const,
  postReplies: (postId: number) => ["post-replies", postId] as const,
  notificationCounts: ["admin", "notification-counts"] as const,
  scopeNodes: ["community-scope-nodes"] as const,
  messageLog: ["teacher-message-log"] as const,
  messageLogPage: (page: number) => ["teacher-message-log", "page", page] as const,
  messageLogDelivery: (id: number) => ["teacher-message-log", "provider-delivery", id] as const,
  templates: teacherMessageTemplatesQueryKey,
  messagingInfo: ["teacher-messaging-info"] as const,
  autoSendConfigs: teacherMessageAutoSendQueryKey,
  autoSendPreview: (trigger: string) => ["teacher-auto-send-preview", trigger] as const,
};
