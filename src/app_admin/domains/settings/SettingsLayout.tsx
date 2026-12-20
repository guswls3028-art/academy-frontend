// PATH: src/app_admin/domains/settings/SettingsLayout.tsx
// Premium SaaS 설정 레이아웃 — 사이드바 네비게이션 + 콘텐츠 영역

import { useLayoutEffect, useRef } from "react";
import { NavLink, Outlet, Link, useLocation } from "react-router";
import { FiUser, FiHome, FiMonitor, FiCreditCard, FiGlobe, FiInbox } from "react-icons/fi";
import styles from "./SettingsLayout.module.css";
import useAuth from "@/auth/hooks/useAuth";

type NavItem = {
  key: string;
  label: string;
  icon: React.ElementType;
  path: string;
  roles?: string[]; // 지정 시 해당 역할만 표시
};

const NAV: NavItem[] = [
  { key: "profile", label: "프로필", icon: FiUser, path: "/workspace/settings/profile" },
  { key: "organization", label: "학원 정보", icon: FiHome, path: "/workspace/settings/organization" },
  { key: "appearance", label: "테마", icon: FiMonitor, path: "/workspace/settings/appearance" },
  { key: "landing", label: "홈페이지", icon: FiGlobe, path: "/workspace/settings/landing", roles: ["owner", "admin"] },
  { key: "consult", label: "상담 수신함", icon: FiInbox, path: "/workspace/settings/consult", roles: ["owner", "admin"] },
  { key: "billing", label: "결제 / 구독", icon: FiCreditCard, path: "/workspace/settings/billing", roles: ["owner"] },
];

export default function SettingsLayout() {
  const { user } = useAuth();
  const role = user?.tenantRole;
  const { pathname } = useLocation();
  const sidebar = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const nav = sidebar.current;
    const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !link || nav.scrollWidth <= nav.clientWidth) return;
    const { left, right } = link.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    if (left < bounds.left || right > bounds.right) nav.scrollLeft += (left + right - bounds.left - bounds.right) / 2;
  }, [pathname, role]);

  return (
    <div className={styles.root}>
      {/* ── Sidebar ── */}
      <nav ref={sidebar} className={styles.sidebar} aria-label="설정 메뉴">
        <p className={styles.sidebarLabel}>Settings</p>
        {NAV.filter(
          (item) =>
            !item.roles ||
            (role && item.roles.includes(role)),
        ).map(({ key, label, icon: Icon, path }) => (
          <NavLink
            key={key}
            to={path}
            className={({ isActive }) =>
              `${styles.navItem}${isActive ? ` ${styles.navItemActive}` : ""}`
            }
          >
            <Icon size={15} className={styles.navIcon} aria-hidden />
            <span>{label}</span>
          </NavLink>
        ))}

        <div className={styles.sidebarLegal}>
          <Link to="/terms" target="_blank" className={styles.legalLink}>이용약관</Link>
          <span className={styles.legalSep}>·</span>
          <Link to="/privacy" target="_blank" className={styles.legalLink}>개인정보처리방침</Link>
        </div>
      </nav>

      {/* ── Main content ── */}
      <main className={styles.content}>
        <Outlet />
      </main>
    </div>
  );
}
