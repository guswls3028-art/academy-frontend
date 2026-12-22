/* eslint-disable react-refresh/only-export-components */
// PATH: src/app_admin/domains/messages/components/AutoSendSectionTree.tsx
// 자동발송 — 좌측 구간 폴더 트리 (9구간). SSOT: backend/docs/AUTO-SEND-EVENT-SPEC.md
// (file 내 default export + named const/type 혼재 → fast-refresh warning disable)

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
  Bell,
  CalendarPlus,
  CalendarSync,
  LayoutGrid,
  MessageCircle,
  CheckCircle,
  BookCheck,
} from "lucide-react";
import { AUTO_SEND_TRIGGER_LABELS } from "../api/messages.api";
import { TEMPLATE_CATEGORY_LABELS } from "../constants/templateBlocks";
import panelStyles from "@/shared/ui/domain/PanelWithTreeLayout.module.css";
import {
  TreeBranch,
  TreeChildren,
  TreeNav,
  TreeRow,
  TreeStaticRow,
  TreeSearch,
  treeMatches,
} from "@/shared/ui/domain";
import styles from "./AutoSendSectionTree.module.css";

export type AutoSendSectionId =
  | "default"
  | "signup"
  | "attendance"
  | "lecture"
  | "exam"
  | "assignment"
  | "grades"
  | "clinic"
  | "payment"
  // notice: 제거 (카카오 알림톡 정책 위반)
  | "community";

type SectionDef = {
  id: AutoSendSectionId;
  label: string;
  icon: React.ReactNode;
  triggers: string[];
  children?: { trigger: string; label: string; icon: React.ReactNode }[];
};

function triggerChild(trigger: string, icon: React.ReactNode) {
  return {
    trigger,
    label: AUTO_SEND_TRIGGER_LABELS[trigger] ?? trigger,
    icon,
  };
}

export const AUTO_SEND_SECTIONS: SectionDef[] = [
  {
    id: "default",
    label: TEMPLATE_CATEGORY_LABELS.default,
    icon: <LayoutGrid size={16} aria-hidden />,
    triggers: [],
    children: [],
  },
  {
    id: "signup",
    label: TEMPLATE_CATEGORY_LABELS.signup,
    icon: <UserPlus size={16} aria-hidden />,
    triggers: [
      "registration_approved_student",
      "registration_approved_parent",
      "withdrawal_complete",
    ],
    children: [
      triggerChild("registration_approved_student", <Bell size={16} aria-hidden />),
      triggerChild("registration_approved_parent", <Bell size={16} aria-hidden />),
      triggerChild("withdrawal_complete", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "attendance",
    label: TEMPLATE_CATEGORY_LABELS.attendance,
    icon: <ClipboardCheck size={16} aria-hidden />,
    triggers: ["lecture_session_reminder", "check_in_complete", "absent_occurred"],
    children: [
      triggerChild("lecture_session_reminder", <Bell size={16} aria-hidden />),
      triggerChild("check_in_complete", <Bell size={16} aria-hidden />),
      triggerChild("absent_occurred", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "lecture",
    label: TEMPLATE_CATEGORY_LABELS.lecture,
    icon: <BookOpen size={16} aria-hidden />,
    triggers: ["video_encoding_complete", "matchup_report_submitted"],
    children: [
      triggerChild("video_encoding_complete", <Bell size={16} aria-hidden />),
      triggerChild("matchup_report_submitted", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "exam",
    label: TEMPLATE_CATEGORY_LABELS.exam,
    icon: <FileQuestion size={16} aria-hidden />,
    triggers: [
      "exam_scheduled_days_before",
      "exam_start_minutes_before",
      "exam_not_taken",
      "exam_score_published",
      "retake_assigned",
    ],
    children: [
      triggerChild("exam_scheduled_days_before", <Bell size={16} aria-hidden />),
      triggerChild("exam_start_minutes_before", <Bell size={16} aria-hidden />),
      triggerChild("exam_not_taken", <Bell size={16} aria-hidden />),
      triggerChild("exam_score_published", <Bell size={16} aria-hidden />),
      triggerChild("retake_assigned", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "assignment",
    label: TEMPLATE_CATEGORY_LABELS.assignment,
    icon: <ListTodo size={16} aria-hidden />,
    triggers: [
      "assignment_registered",
      "assignment_due_hours_before",
      "assignment_not_submitted",
    ],
    children: [
      triggerChild("assignment_registered", <Bell size={16} aria-hidden />),
      triggerChild("assignment_due_hours_before", <Bell size={16} aria-hidden />),
      triggerChild("assignment_not_submitted", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "grades",
    label: TEMPLATE_CATEGORY_LABELS.grades,
    icon: <BarChart2 size={16} aria-hidden />,
    triggers: ["monthly_report_generated"],
    children: [
      triggerChild("monthly_report_generated", <Bell size={16} aria-hidden />),
    ],
  },
  {
    id: "clinic",
    label: TEMPLATE_CATEGORY_LABELS.clinic,
    icon: <Stethoscope size={16} aria-hidden />,
    triggers: [
      "clinic_reservation_created",
      "clinic_check_in",
      "clinic_check_out",
      "clinic_absent",
      "clinic_self_study_completed",
      "clinic_cancelled",
      "clinic_reservation_changed",
      "clinic_result_notification",
      "clinic_reminder",
      "counseling_reservation_created",
    ],
    children: [
      triggerChild("clinic_reservation_created", <CalendarPlus size={16} aria-hidden />),
      triggerChild("clinic_check_in", <Bell size={16} aria-hidden />),
      triggerChild("clinic_check_out", <Bell size={16} aria-hidden />),
      triggerChild("clinic_absent", <Bell size={16} aria-hidden />),
      triggerChild("clinic_self_study_completed", <BookCheck size={16} aria-hidden />),
      triggerChild("clinic_cancelled", <Bell size={16} aria-hidden />),
      triggerChild("clinic_reservation_changed", <CalendarSync size={16} aria-hidden />),
      triggerChild("clinic_result_notification", <CheckCircle size={16} aria-hidden />),
      triggerChild("clinic_reminder", <Bell size={16} aria-hidden />),
      triggerChild("counseling_reservation_created", <CalendarPlus size={16} aria-hidden />),
    ],
  },
  {
    id: "payment",
    label: TEMPLATE_CATEGORY_LABELS.payment,
    icon: <CreditCard size={16} aria-hidden />,
    triggers: ["payment_complete", "payment_due_days_before"],
    children: [
      triggerChild("payment_complete", <Bell size={16} aria-hidden />),
      triggerChild("payment_due_days_before", <Bell size={16} aria-hidden />),
    ],
  },
  // notice 구간: urgent_notice 제거 (카카오 알림톡 정책 위반)
  {
    id: "community",
    label: TEMPLATE_CATEGORY_LABELS.community,
    icon: <MessageCircle size={16} aria-hidden />,
    triggers: ["qna_answered", "counsel_answered"],
    children: [
      triggerChild("qna_answered", <Bell size={16} aria-hidden />),
      triggerChild("counsel_answered", <Bell size={16} aria-hidden />),
    ],
  },
];

type AutoSendSectionTreeProps = {
  selectedSection: AutoSendSectionId;
  onSelectSection: (section: AutoSendSectionId) => void;
};

export default function AutoSendSectionTree({
  selectedSection,
  onSelectSection,
}: AutoSendSectionTreeProps) {
  const [expandedSection, setExpandedSection] = useState<AutoSendSectionId | null>(null);
  const [query, setQuery] = useState("");
  const [searchSection, setSearchSection] = useState<AutoSendSectionId | null | undefined>();
  const sections = AUTO_SEND_SECTIONS.filter((section) => treeMatches(query, section.label)
    || section.children?.some((child) => treeMatches(query, section.label, child.label)));

  return (
    <div className={styles.root}>
      <div className={panelStyles.treeNavHeader}>
        <span className={panelStyles.treeNavTitle}>구간</span>
      </div>
      <div className={panelStyles.treeScroll}>
        <TreeNav ariaLabel="자동발송 구간">
          <TreeSearch value={query} placeholder="구간 또는 발송 항목 검색" onChange={(value) => {
            setQuery(value);
            setSearchSection(undefined);
          }} />
          {!sections.length && <TreeStaticRow label="검색 결과가 없습니다" tone="muted" />}
          {sections.map((section) => {
            const isActive = selectedSection === section.id;
            const isExpanded = query.trim()
              ? searchSection === undefined ? !treeMatches(query, section.label) : searchSection === section.id
              : expandedSection === section.id;
            const hasChildren = section.children && section.children.length > 0;

            return (
              <TreeBranch key={section.id}>
                <TreeRow
                  label={section.label}
                  icon={section.icon}
                  expandable={hasChildren}
                  expanded={isExpanded}
                  active={isActive}
                  selected={isActive}
                  onClick={() => {
                    onSelectSection(section.id);
                    if (hasChildren) {
                      const next = isExpanded ? null : section.id;
                      if (query.trim()) setSearchSection(next);
                      else setExpandedSection(next);
                    }
                  }}
                  aria-expanded={hasChildren ? isExpanded : undefined}
                  aria-current={isActive ? "true" : undefined}
                />
                {hasChildren && isExpanded && (
                  <TreeChildren>
                    {section.children!.filter((child) => treeMatches(query, section.label, child.label)).map((child) => (
                      <TreeStaticRow
                        key={child.trigger}
                        label={child.label}
                        icon={child.icon}
                        density="compact"
                        tone="muted"
                      />
                    ))}
                  </TreeChildren>
                )}
              </TreeBranch>
            );
          })}
        </TreeNav>
      </div>
    </div>
  );
}
