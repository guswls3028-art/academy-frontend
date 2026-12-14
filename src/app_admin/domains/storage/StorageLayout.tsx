// PATH: src/app_admin/domains/storage/StorageLayout.tsx
// 자료실 — DomainLayout 탭 SSOT (매치업 + 저장소)

import { Outlet } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { storagePermissions } from "@/shared/storage/storagePermissions";
import { DomainLayout } from "@/shared/ui/layout";
import type { DomainTab } from "@/shared/ui/domain";

const STORAGE_TABS: DomainTab[] = [
  {
    key: "matchup",
    label: "매치업",
    badge: "BETA",
    badgeTitle: "매치업은 현재 베타 기능입니다.",
    path: "/workspace/storage/matchup",
  },
  {
    key: "files",
    label: "저장소",
    path: "/workspace/storage/files",
    activePaths: ["/workspace/storage/files", "/workspace/storage/students"],
  },
  { key: "hit-reports", label: "적중 보고서", path: "/workspace/storage/hit-reports" },
  { key: "proposals", label: "분리 검수", path: "/workspace/storage/proposals" },
];

export default function StorageLayout() {
  const { user } = useAuth();
  const { isAdmin, canUseMatchup } = storagePermissions(user?.tenantRole);
  const tabs = STORAGE_TABS.filter((tab) => (
    tab.key === "files" || (tab.key === "proposals" ? isAdmin : canUseMatchup)
  ));
  return (
    <DomainLayout
      title="자료 저장소"
      description="시험지·자료 업로드, AI 유사 문제 매치업까지 한 곳에서."
      tabs={tabs}
    >
      <Outlet />
    </DomainLayout>
  );
}
