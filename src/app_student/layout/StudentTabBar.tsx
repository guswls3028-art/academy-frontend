/**
 * 공통 학습 메뉴와 정성원영어 학생의 전용 아이콘은 독립적으로 선택한다.
 * 유튜브 모바일형, 아이콘 + 라벨
 */
import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listRooms, roomsKey } from "@/shared/ui/reviewChat/api";
import { capturePlaybackEventScope, isPlaybackEventScopeCurrent } from "@/shared/api/axios";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { isStudentSupportWindow } from "@/shared/auth/supportPreviewSession";
import { Book, ClipboardList, House, MessageCircle, SquarePlay } from "lucide-react";
import { Link, matchPath, useLocation } from "react-router";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";

import type { NotificationCounts } from "@student/domains/notifications/api/notifications.api";
import { useNotificationCounts } from "@student/domains/notifications/hooks/useNotificationCounts";
import { cx } from "@/shared/utils/cx";
import { IconBell, IconBoard, IconCalendar, IconClipboard, IconFolder, IconHome, IconMessage, IconPlay } from "../shared/ui/icons/Icons";
import NotificationBadge from "../shared/ui/components/NotificationBadge";
import styles from "./StudentTabBar.module.css";

type TabIcon = ComponentType<SVGProps<SVGSVGElement>>;

type StudentTabItem = {
  to: string;
  label: string;
  Icon: TabIcon;
  JswIcon?: TabIcon;
  badgeKey?: keyof NotificationCounts;
};

const tabs: StudentTabItem[] = [
  { to: "/student/dashboard", label: "홈", Icon: IconHome },
  { to: "/student/video", label: "영상", Icon: IconPlay },
  { to: "/student/sessions", label: "일정", Icon: IconCalendar },
  { to: "/student/notifications", label: "알림", Icon: IconBell, badgeKey: "total" },
  { to: "/student/community", label: "커뮤니티", Icon: IconBoard },
];

const learningTabs: StudentTabItem[] = [
  { ...tabs[0], JswIcon: House },
  { ...tabs[1], JswIcon: SquarePlay },
  { to: "/student/community?tab=materials", label: "자료", Icon: IconFolder, JswIcon: Book },
  { to: "/student/submit/assignment", label: "숙제", Icon: IconClipboard, JswIcon: ClipboardList },
  { to: "/student/messages", label: "메시지", Icon: IconMessage, JswIcon: MessageCircle },
];

export default function StudentTabBar({ jswStudent }: { jswStudent: boolean }) {
  const { program, isLoading: programLoading } = useProgram();
  const { user } = useAuthContext();
  if (programLoading) return <TabLinks items={tabs} isLoading />;
  const learning = (user?.tenantRole === "student" || user?.tenantRole === "parent") && hasLearningFeatures(program);
  if (learning && user && isJeongseongwon(program) && !isStudentSupportWindow()) {
    return <MessageTabs key={user.id} userId={user.id} jswStudent={jswStudent} />;
  }
  return learning ? <TabLinks items={learningTabs} jswStudent={jswStudent} /> : <DefaultTabs />;
}

function MessageTabs({ userId, jswStudent }: { userId: number; jswStudent: boolean }) {
  const cache = useQueryClient();
  const [scope] = useState(capturePlaybackEventScope);
  const inChat = useLocation().pathname === "/student/messages";
  const rooms = useQuery({
    queryKey: roomsKey(userId), queryFn: listRooms,
    refetchInterval: inChat ? false : 30000,
    refetchOnWindowFocus: "always",
    select: data => data.reduce((sum, room) => sum + room.unread_count, 0),
  });
  useEffect(() => () => {
    // Never carry a signed-out account's count into the next session.
    if (!isPlaybackEventScopeCurrent(scope)) void navigator.clearAppBadge?.().catch(() => undefined);
  }, [scope]);
  useEffect(() => {
    const refresh = (event: MessageEvent) => {
      if (event.data?.type === "chat-message" && isPlaybackEventScopeCurrent(scope)) {
        void cache.invalidateQueries({ queryKey: roomsKey(userId) });
      }
    };
    navigator.serviceWorker?.addEventListener("message", refresh);
    return () => navigator.serviceWorker?.removeEventListener("message", refresh);
  }, [cache, userId, scope]);
  useEffect(() => {
    if (!rooms.isSuccess || !isPlaybackEventScopeCurrent(scope)) return;
    const count = rooms.data;
    if (count > 0) void navigator.setAppBadge?.(count).catch(() => undefined);
    else {
      void navigator.clearAppBadge?.().catch(() => undefined);
      void navigator.serviceWorker?.getRegistration?.("/student/").then(async registration => {
        if (registration?.scope !== new URL("/student/", location.origin).href) return;
        const notices = await registration.getNotifications({ tag: "academy-chat" });
        if (isPlaybackEventScopeCurrent(scope)) notices.forEach(notice => notice.close());
      }).catch(() => undefined);
    }
  }, [rooms.data, rooms.dataUpdatedAt, rooms.isSuccess, scope]);
  return <TabLinks items={learningTabs} jswStudent={jswStudent}
    messageCount={rooms.data} messageError={rooms.isError} />;
}

function DefaultTabs() {
  const { data: counts, isLoading, isError } = useNotificationCounts();
  return <TabLinks items={tabs} counts={counts} isLoading={isLoading} isError={isError} />;
}

function TabLinks({ items, jswStudent, counts, isLoading, isError, messageCount, messageError }: {
  messageCount?: number;
  messageError?: boolean;
  items: StudentTabItem[];
  jswStudent?: boolean;
  counts?: NotificationCounts;
  isLoading?: boolean;
  isError?: boolean;
}) {
  const location = useLocation();

  return (
    <nav
      aria-label="하단 메뉴"
      className={cx("stu-tabbar", styles.root)}
      data-analytics-placement="student.bottom-tab"
    >
      <div className={styles.inner}>
        {items.map(({ to, label, Icon, JswIcon, badgeKey }) => {
          const TabIcon = jswStudent && JswIcon ? JswIcon : Icon;
          const message = to === "/student/messages";
          const badgeCount = message ? messageCount ?? 0 : !isLoading && !isError && badgeKey && counts ? counts[badgeKey] : 0;
          const [path, search] = to.split("?");
          const active = Boolean(matchPath({ path, end: false }, location.pathname)) && (!search ||
            new URLSearchParams(location.search).get("tab") === new URLSearchParams(search).get("tab"));
          const accessibleLabel = message && messageError ? "메시지, 새 메시지 수 확인 실패"
            : message && badgeCount > 0 ? "메시지, 안 읽은 메시지 " + badgeCount + "개"
            : badgeKey
            ? isLoading
              ? "알림 수 확인 중"
              : isError
                ? "알림 수 확인 실패"
                : badgeCount > 0
                  ? `알림, ${badgeCount}개`
                  : "알림"
            : undefined;

          return (
            <Link
              key={to}
              to={to}
              aria-label={accessibleLabel}
              aria-current={active ? "page" : undefined}
              className={cx("stu-tabbar__link", styles.link, active && styles.linkActive)}
            >
              <span className={styles.iconSlot} aria-hidden="true">
                <TabIcon className={styles.icon} />
                {badgeCount > 0 && <NotificationBadge count={badgeCount} />}
                {badgeKey && isLoading && <span className={styles.badgeLoading} />}
                {((badgeKey && isError) || (message && messageError && !badgeCount)) && <span className={styles.badgeError}>!</span>}
              </span>
              <span className={styles.label}>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
