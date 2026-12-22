/**
 * 하단 탭바 - 5개: 홈 | 영상 | 일정 | 알림 | 커뮤니티
 * 유튜브 모바일형, 아이콘 + 라벨
 */
import type { ComponentType, SVGProps } from "react";
import { Book, ClipboardList, House, MessageCircle, SquarePlay } from "lucide-react";
import { Link, matchPath, useLocation } from "react-router";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";

import type { NotificationCounts } from "@student/domains/notifications/api/notifications.api";
import { useNotificationCounts } from "@student/domains/notifications/hooks/useNotificationCounts";
import { cx } from "@/shared/utils/cx";
import { IconBell, IconBoard, IconCalendar, IconClipboard, IconFolder, IconHome, IconPlay } from "../shared/ui/icons/Icons";
import NotificationBadge from "../shared/ui/components/NotificationBadge";
import styles from "./StudentTabBar.module.css";

type TabIcon = ComponentType<SVGProps<SVGSVGElement>>;

type StudentTabItem = {
  to: string;
  label: string;
  Icon: TabIcon;
  badgeKey?: keyof NotificationCounts;
};

const tabs: StudentTabItem[] = [
  { to: "/student/dashboard", label: "홈", Icon: IconHome },
  { to: "/student/video", label: "영상", Icon: IconPlay },
  { to: "/student/sessions", label: "일정", Icon: IconCalendar },
  { to: "/student/notifications", label: "알림", Icon: IconBell, badgeKey: "total" },
  { to: "/student/community", label: "커뮤니티", Icon: IconBoard },
];

const studentIcons = [House, SquarePlay, Book, ClipboardList, MessageCircle];
const reviewTabs: StudentTabItem[] = [
  tabs[0], tabs[1],
  { to: "/student/community?tab=materials", label: "자료", Icon: IconFolder },
  { to: "/student/submit/assignment", label: "숙제", Icon: IconClipboard },
  { to: "/student/messages", label: "메시지", Icon: IconBell },
];

export default function StudentTabBar() {
  const { program } = useProgram();
  const { user } = useAuthContext();
  const location = useLocation();
  const review = (user?.tenantRole === "student" || user?.tenantRole === "parent") && hasLearningFeatures(program);
  const { data: counts, isLoading, isError } = useNotificationCounts();

  return (
    <nav
      aria-label="하단 메뉴"
      className={cx("stu-tabbar", styles.root)}
      data-analytics-placement="student.bottom-tab"
    >
      <div className={styles.inner}>
        {(review ? reviewTabs : tabs).map(({ to, label, Icon, badgeKey }, index) => {
          const TabIcon = review && user?.tenantRole === "student" ? studentIcons[index] ?? Icon : Icon;
          const badgeCount = !isLoading && !isError && badgeKey && counts ? counts[badgeKey] : 0;
          const [path, search] = to.split("?");
          const active = Boolean(matchPath({ path, end: false }, location.pathname)) && (!search ||
            new URLSearchParams(location.search).get("tab") === new URLSearchParams(search).get("tab"));
          const accessibleLabel = badgeKey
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
                {badgeKey && isError && <span className={styles.badgeError}>!</span>}
              </span>
              <span className={styles.label}>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
