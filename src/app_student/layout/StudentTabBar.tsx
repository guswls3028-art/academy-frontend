/**
 * 공통 학습 메뉴와 정성원영어 학생의 전용 아이콘은 독립적으로 선택한다.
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
  return learning ? <TabLinks items={learningTabs} jswStudent={jswStudent} /> : <DefaultTabs />;
}

// Only the default menu displays an activity badge. Home and notifications own their own queries.
function DefaultTabs() {
  const { data: counts, isLoading, isError } = useNotificationCounts();
  return <TabLinks items={tabs} counts={counts} isLoading={isLoading} isError={isError} />;
}

function TabLinks({ items, jswStudent, counts, isLoading, isError }: {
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
