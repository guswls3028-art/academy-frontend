// PATH: src/app_admin/domains/messages/MessagesRoutes.tsx

import { Routes, Route, Navigate } from "react-router";
import { lazyWithRetry as lazy } from "@/shared/utils/lazyWithRetry";
import { renderLazyRoute } from "@/core/router/renderLazyRoute";
import { useReviewChatAccess } from "@/shared/tenant/useReviewChatAccess";

const MessageLayout = lazy(() => import("./MessageLayout"));
const MessageTemplatesPage = lazy(() => import("./pages/MessageTemplatesPage"));
const MessageAutoSendPage = lazy(() => import("./pages/MessageAutoSendPage"));
const MessageLogPage = lazy(() => import("./pages/MessageLogPage"));
const MessageSettingsPage = lazy(() => import("./pages/MessageSettingsPage"));
const ReviewChatPage = lazy(() => import("@/shared/ui/reviewChat/StaffReviewChatPage"));

export function MessageRoutes() {
  const access = useReviewChatAccess();
  return (
    <Routes>
      <Route element={renderLazyRoute(MessageLayout)}>
        <Route index element={access.isLoading ? <p role="status">불러오는 중…</p> : <Navigate to={access.staff ? "chat" : "templates"} replace />} />
        <Route path="chat" element={renderLazyRoute(ReviewChatPage)} />
        <Route path="templates" element={renderLazyRoute(MessageTemplatesPage)} />
        <Route path="auto-send" element={renderLazyRoute(MessageAutoSendPage)} />
        <Route path="log" element={renderLazyRoute(MessageLogPage)} />
        <Route path="settings" element={renderLazyRoute(MessageSettingsPage)} />
      </Route>
    </Routes>
  );
}
