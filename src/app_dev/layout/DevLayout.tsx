import { hakwonplus } from "@/shared/tenant/tenants/hakwonplus";
import { useEffect, useState, type ComponentType } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import {
  Activity,
  BarChart3,
  Building2,
  ChevronRight,
  CreditCard,
  ExternalLink,
  GitBranch,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Search,
  ShieldCheck,
  Workflow,
  X,
} from "lucide-react";
import { logout } from "@/auth/api/auth.api";
import { useProgram } from "@/shared/program";
import {
  PRIMARY_APP_ORIGIN,
  isDeveloperConsoleHost,
} from "@/shared/constants/origins";
import { CommandPalette } from "@dev/shared/components/CommandPalette";
import { useCommandPaletteHotkey } from "@dev/shared/components/useCommandPaletteHotkey";
import { InstallAppButton } from "@/shared/pwa/InstallAppButton";
import { useDevPwa } from "@dev/shared/hooks/useDevPwa";
import useAuth from "@/auth/hooks/useAuth";
import { canViewAgentSessions } from "@dev/domains/agentSessions/access";
import { useInboxDraftStore } from "@dev/domains/inbox/hooks/useInboxDrafts";
import s from "./DevLayout.module.css";

type NavItem = {
  to: string;
  label: string;
  description: string;
  agentViewerOnly?: boolean;
  icon: ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
};

const NAV_SECTIONS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "오늘",
    items: [
      { to: "/dev/inbox", label: "문의함", description: "문의와 오늘의 운영 현황", icon: Inbox },
      { to: "/dev/dashboard", label: "운영 대시보드", description: "핵심 상태와 우선 조치", icon: LayoutDashboard },
    ],
  },
  {
    label: "학원 관리",
    items: [
      { to: "/dev/tenants", label: "테넌트", description: "계정·도메인·사용량", icon: Building2 },
      { to: "/dev/billing", label: "결제", description: "구독·인보이스·입금", icon: CreditCard },
    ],
  },
  {
    label: "분석 · 시스템",
    items: [
      { to: "/dev/product-analytics", label: "기능 사용 신호", description: "방문·참여·완료", icon: BarChart3 },
      { to: "/dev/automation", label: "자동화", description: "감사 로그·크론", icon: Workflow },
      { to: "/dev/agent-sessions", label: "AI 작업 상황판", description: "세션·에이전트 조직도", icon: GitBranch, agentViewerOnly: true },
    ],
  },
];

export default function DevLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { program, isLoading, error, tenantMismatch, refetch } = useProgram();
  const { user } = useAuth();
  const agentViewer = canViewAgentSessions(user, program);
  const navSections = NAV_SECTIONS.map(section => ({ ...section, items: section.items.filter(item => !item.agentViewerOnly || agentViewer) }));
  const navItems = navSections.flatMap(section => section.items);
  const mobilePrimary = navItems.filter(item => ["/dev/dashboard", "/dev/tenants", "/dev/inbox"].includes(item.to));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  useCommandPaletteHotkey(setPaletteOpen);
  useDevPwa();

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [mobileMenuOpen]);

  const productionConsole = isDeveloperConsoleHost();
  const operationsConsoleHref = productionConsole
    ? `${PRIMARY_APP_ORIGIN}/workspace`
    : "/workspace";

  if (error || tenantMismatch || !program) {
    if (isLoading) return <div className={s.empty} role="status">운영 권한 확인 중…</div>;
    return (
      <div className={s.empty} role="alert">
        <p>운영 권한을 확인하지 못했습니다.</p>
        <button className={`${s.btn} ${s.btnPrimary}`} type="button" onClick={() => void refetch()}>다시 시도</button>
      </div>
    );
  }

  // 백엔드 OWNER_TENANT_ID(SSOT). isPlatformAdmin 미지원 백엔드는 tenantCode로 폴백.
  if (program) {
    const allowed = program.isPlatformAdmin !== undefined
      ? program.isPlatformAdmin
      : program.tenantCode === "hakwonplus" || program.tenantCode === "9999";
    if (!allowed) {
      return <Navigate to="/workspace" replace />;
    }
  }

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(`${path}/`);
  const currentItem = navItems.find((item) => isActive(item.to)) ?? navItems[0];
  const secondaryRouteActive = navItems.some(
    (item) => !mobilePrimary.includes(item) && isActive(item.to),
  );

  function handleLogout() {
    logout();
    navigate("/login");
  }

  return (
    <div className={s.shell}>
      <aside className={s.sidebar} aria-label="개발자 콘솔 주 메뉴">
        <div className={s.sidebarBrand}>
          <img className={s.brandMark} src={hakwonplus.branding.headerLogoUrl} alt="" />
          <div className={s.brandCopy}>
            <strong>학원플러스</strong>
            <span>개발자 운영실</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="테넌트·사용자 검색"
          className={s.paletteButton}
          title="글로벌 검색 (Cmd/Ctrl+K)"
        >
          <Search size={16} strokeWidth={1.8} />
          <span className={s.paletteLabel}>통합 검색</span>
          <kbd className={s.paletteShortcut}>Ctrl K</kbd>
        </button>

        <nav className={s.sidebarNav}>
          {navSections.map((section) => (
            <div className={s.navSection} key={section.label}>
              <div className={s.navSectionLabel}>{section.label}</div>
              {section.items.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`${s.navItem} ${isActive(item.to) ? s.navItemActive : ""}`}
                  aria-current={isActive(item.to) ? "page" : undefined}
                >
                  <item.icon className={s.navIcon} strokeWidth={1.8} />
                  <span className={s.navCopy}>
                    <strong>{item.label}</strong>
                  </span>
                  {isActive(item.to) && <ChevronRight className={s.navChevron} aria-hidden />}
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <div className={s.sidebarFooter}>
          <InstallAppButton className={s.utilityLink} onSelect={() => setMobileMenuOpen(false)} />
          <a href={operationsConsoleHref} className={s.utilityLink}>
            <ExternalLink size={16} strokeWidth={1.8} />
            운영 콘솔 열기
          </a>
          <button type="button" className={s.utilityLink} onClick={handleLogout}>
            <LogOut size={16} strokeWidth={1.8} />
            로그아웃
          </button>
        </div>
      </aside>

      <header className={s.mobileTopBar}>
        <div className={s.mobileTopLeft}>
          <img className={s.brandMark} src={hakwonplus.branding.headerLogoUrl} alt="" />
          <div className={s.mobileTitle}>
            <strong>{currentItem.label}</strong>
            <span>학원플러스 운영실</span>
          </div>
        </div>
        <div className={s.mobileTopActions}>
          <button
            type="button"
            className={s.mobileIconButton}
            onClick={() => { setMobileMenuOpen(false); setPaletteOpen(true); }}
            aria-label="테넌트·사용자 검색"
          >
            <Search size={19} />
          </button>
          <button
            type="button"
            className={s.mobileIconButton}
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-label={mobileMenuOpen ? "전체 메뉴 닫기" : "전체 메뉴 열기"}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className={s.mobileMenuOverlay} onClick={() => setMobileMenuOpen(false)}>
          <nav className={s.mobileMenu} onClick={(event) => event.stopPropagation()} aria-label="전체 개발자 메뉴">
            <div className={s.mobileMenuHeader}>
              <span>전체 메뉴</span>
              <small>플랫폼 운영 도구</small>
            </div>
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={s.mobileMenuItem}
                data-active={isActive(item.to) ? "true" : undefined}
                onClick={() => setMobileMenuOpen(false)}
              >
                <item.icon className={s.navIcon} strokeWidth={1.8} />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </Link>
            ))}
            <div className={s.mobileUtilityLinks}>
              <InstallAppButton className={s.mobileMenuItem} onSelect={() => setMobileMenuOpen(false)} />
              <a href={operationsConsoleHref} className={s.mobileMenuItem}>
                <ExternalLink className={s.navIcon} />
                <span><strong>운영 콘솔</strong><small>업무 화면으로 이동</small></span>
              </a>
              <button type="button" className={s.mobileMenuItem} onClick={handleLogout}>
                <LogOut className={s.navIcon} />
                <span><strong>로그아웃</strong><small>현재 세션 종료</small></span>
              </button>
            </div>
          </nav>
        </div>
      )}

      <div className={s.main}>
        <section className={s.statusLedger} aria-label="운영 환경 상태">
          <div className={s.ledgerItem} data-tone={productionConsole ? "live" : "local"}>
            <Activity size={13} aria-hidden />
            <span>{productionConsole ? "PRODUCTION" : "LOCAL PREVIEW"}</span>
          </div>
          <div className={s.ledgerItem}>
            <ShieldCheck size={13} aria-hidden />
            <span>플랫폼 관리자</span>
          </div>
          <div className={s.ledgerItem}>
            <span className={s.ledgerLabel}>인증 테넌트</span>
            <code>{program?.tenantCode || "확인 중"}</code>
          </div>
          <div className={s.ledgerContext}>
            <span>{currentItem.description}</span>
          </div>
        </section>
        <SessionOutlet key={`${program?.tenantCode}:${user?.id}`} />
      </div>

      <nav className={s.mobileTabBar} aria-label="핵심 개발자 메뉴">
        {mobilePrimary.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={`${s.mobileTab} ${isActive(item.to) ? s.mobileTabActive : ""}`}
            aria-current={isActive(item.to) ? "page" : undefined}
            onClick={() => setMobileMenuOpen(false)}
          >
            <item.icon className={s.mobileTabIcon} strokeWidth={1.8} />
            <span className={s.mobileTabLabel}>{item.to === "/dev/inbox" ? "문의함" : item.label.replace("운영 ", "")}</span>
          </Link>
        ))}
        <button
          type="button"
          className={`${s.mobileTab} ${secondaryRouteActive || mobileMenuOpen ? s.mobileTabActive : ""}`}
          onClick={() => setMobileMenuOpen((open) => !open)}
          aria-label="전체 메뉴"
          aria-expanded={mobileMenuOpen}
        >
          <MoreHorizontal className={s.mobileTabIcon} />
          <span className={s.mobileTabLabel}>전체</span>
        </button>
      </nav>

      <CommandPalette destinations={navItems} open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

function SessionOutlet() {
  const drafts = useInboxDraftStore();
  return <Outlet context={drafts} />;
}
