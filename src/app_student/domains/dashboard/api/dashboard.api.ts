// PATH: src/app_student/domains/dashboard/api/dashboard.ts

import api from "@student/shared/api/student.api";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";

/**
 * ✅ Student Dashboard API (HOME 전용)
 *
 * - notices: 최신 공지 최대 5건 (Community post_type=notice)
 * - today_sessions: 오늘 수업 일정 (SessionEnrollment 기준)
 * - 공지/일정 상세는 각 도메인(/student/notices, /student/sessions)에서 노출
 */

export type DashboardNotice = {
  id: number;
  title: string;
  created_at: string | null;
  is_urgent?: boolean;
};

export type DashboardSession = {
  id: number;
  title: string;
  date: string | null;
  schedule_label?: string | null;
  schedule_configured?: boolean;
  status: string | null;
  type?: "session" | "clinic";
  start_time?: string | null;
};

export type StudentDashboardBadges = {
  clinic_upcoming?: boolean;
  clinic_upcoming_count?: number;
  clinic_booking_prompt?: { id: number; date: string; start: string; title: string };
  counseling_upcoming?: boolean;
  [key: string]: unknown;
};

export type StudentDashboardResponse = {
  notices: DashboardNotice[];
  today_sessions: DashboardSession[];
  badges: StudentDashboardBadges;
  tenant_info?: {
    name: string;
    phone: string;
    headquarters_phone: string;
    academies?: { name: string; phone: string }[];
  } | null;
};

export async function fetchStudentDashboard(): Promise<StudentDashboardResponse> {
  const res = await api.get<Partial<StudentDashboardResponse>>("/student/dashboard/");
  const data = res.data ?? {};

  const notices = Array.isArray(data.notices)
    ? (data.notices as DashboardNotice[]).map((n) => ({
        id: Number(n.id),
        title: richHtmlToPlainText(String(n.title ?? "")),
        created_at: n.created_at != null ? String(n.created_at) : null,
        is_urgent: Boolean(n.is_urgent),
      }))
    : [];
  const today_sessions = Array.isArray(data.today_sessions)
    ? (data.today_sessions as DashboardSession[]).map((s): DashboardSession => {
        const type: DashboardSession["type"] = s.type === "clinic" ? "clinic" : "session";
        return {
          id: Number(s.id),
          title: richHtmlToPlainText(String(s.title ?? "")),
          date: s.date != null ? String(s.date) : null,
          schedule_label: s.schedule_label ?? null,
          schedule_configured: s.schedule_configured === true,
          status: s.status != null ? String(s.status) : null,
          type,
          start_time: s.start_time != null ? String(s.start_time) : null,
        };
      })
    : [];

  return {
    notices,
    today_sessions,
    badges:
      typeof data.badges === "object" && data.badges != null
        ? data.badges as StudentDashboardBadges
        : {},
    tenant_info:
      data.tenant_info && typeof data.tenant_info === "object"
        ? {
            name: richHtmlToPlainText(String(data.tenant_info.name ?? "")),
            phone: String(data.tenant_info.phone ?? ""),
            headquarters_phone: String(data.tenant_info.headquarters_phone ?? ""),
            academies: Array.isArray(data.tenant_info.academies)
              ? (data.tenant_info.academies as { name?: string; phone?: string }[]).map((a) => ({
                  name: richHtmlToPlainText(String(a.name ?? "")),
                  phone: String(a.phone ?? ""),
                }))
              : undefined,
          }
        : null,
  };
}
