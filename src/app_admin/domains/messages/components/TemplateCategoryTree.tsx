// PATH: src/app_admin/domains/messages/components/TemplateCategoryTree.tsx
// 좌측 카테고리 트리 — AutoSendSectionTree SSOT 동일 스타일

import { useState } from "react";
import {
  UserPlus,
  ClipboardCheck,
  BookOpen,
  FileQuestion,
  ListTodo,
  BarChart2,
  Stethoscope,
  CreditCard,
  Megaphone,
  MessageCircle,
  Users,
  LayoutGrid,
} from "lucide-react";
import type { MessageTemplateCategory } from "../api/messages.api";
import { TEMPLATE_CATEGORY_LABELS } from "../constants/templateBlocks";
import type { TemplateCategory } from "../constants/templateBlocks";
import panelStyles from "@/shared/ui/domain/PanelWithTreeLayout.module.css";
import { TreeBranch, TreeNav, TreeRow, TreeSearch, TreeStaticRow, treeMatches } from "@/shared/ui/domain";
import styles from "./AutoSendSectionTree.module.css";

const CATEGORY_DEFS: { id: TemplateCategory; icon: React.ReactNode }[] = [
  { id: "default", icon: <LayoutGrid size={16} aria-hidden /> },
  { id: "signup", icon: <UserPlus size={16} aria-hidden /> },
  { id: "attendance", icon: <ClipboardCheck size={16} aria-hidden /> },
  { id: "lecture", icon: <BookOpen size={16} aria-hidden /> },
  { id: "exam", icon: <FileQuestion size={16} aria-hidden /> },
  { id: "assignment", icon: <ListTodo size={16} aria-hidden /> },
  { id: "grades", icon: <BarChart2 size={16} aria-hidden /> },
  { id: "clinic", icon: <Stethoscope size={16} aria-hidden /> },
  { id: "payment", icon: <CreditCard size={16} aria-hidden /> },
  { id: "notice", icon: <Megaphone size={16} aria-hidden /> },
  { id: "community", icon: <MessageCircle size={16} aria-hidden /> },
  { id: "staff", icon: <Users size={16} aria-hidden /> },
];

type TemplateCategoryTreeProps = {
  currentCategory: MessageTemplateCategory;
  onSelect: (category: MessageTemplateCategory) => void;
  templateCounts?: Record<string, number>;
};

export default function TemplateCategoryTree({
  currentCategory,
  onSelect,
  templateCounts,
}: TemplateCategoryTreeProps) {
  const [query, setQuery] = useState("");
  const categories = CATEGORY_DEFS.filter(({ id }) => treeMatches(query, TEMPLATE_CATEGORY_LABELS[id]));
  return (
    <div className={styles.root}>
      <div className={panelStyles.treeNavHeader}>
        <span className={panelStyles.treeNavTitle}>카테고리</span>
      </div>
      <div className={panelStyles.treeScroll}>
        <TreeNav ariaLabel="문구 카테고리">
          <TreeSearch value={query} onChange={setQuery} placeholder="카테고리 검색" />
          {!categories.length && <TreeStaticRow label="검색 결과가 없습니다" tone="muted" />}
          {categories.map((cat) => {
            const isActive = currentCategory === cat.id;
            const count = templateCounts?.[cat.id];
            return (
              <TreeBranch key={cat.id}>
                <TreeRow
                  label={TEMPLATE_CATEGORY_LABELS[cat.id]}
                  icon={cat.icon}
                  count={count !== undefined && count > 0 ? count : undefined}
                  active={isActive}
                  selected={isActive}
                  onClick={() => onSelect(cat.id as MessageTemplateCategory)}
                  aria-current={isActive ? "true" : undefined}
                />
              </TreeBranch>
            );
          })}
        </TreeNav>
      </div>
    </div>
  );
}
