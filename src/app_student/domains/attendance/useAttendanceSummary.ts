import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import api from "@student/shared/api/student.api";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import { useAuthContext } from "@/auth/context/AuthContext";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";

export type AttendanceSummary = {
  summary: {
    total: number;
    present: number;
    absent: number;
    late: number;
    early_leave: number;
    runaway: number;
  };
  recent: Array<{
    session_id: number;
    lecture_title: string;
    session_title: string;
    date: string | null;
    status: string;
    qr_checked_in_at?: string | null;
    can_view_session?: boolean;
  }>;
};

export function isTransientAttendanceError(error: unknown): boolean {
  if (!isAxiosError(error)) return false;
  if (error.response) return error.response.status >= 500 && error.response.status < 600;
  return ["ERR_NETWORK", "ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? "");
}

async function fetchAttendanceSummary(childId: number | null, signal: AbortSignal): Promise<AttendanceSummary> {
  const res = await api.get<AttendanceSummary>("/student/attendance/summary/", {
    signal,
    headers: childId === null ? undefined : { "X-Student-Id": String(childId) },
  });
  return {
    ...res.data,
    recent: Array.isArray(res.data.recent)
      ? res.data.recent.map((row) => ({
          ...row,
          lecture_title: richHtmlToPlainText(row.lecture_title),
          session_title: richHtmlToPlainText(row.session_title),
        }))
      : [],
  };
}

export function useAttendanceSummary() {
  const { user } = useAuthContext();
  const queryClient = useQueryClient();
  const tenantCode = getTenantCodeForApiRequest();
  const isParent = user?.tenantRole === "parent";
  const childId = isParent ? getParentStudentId() : null;
  const queryKey = [...studentQueryKeys.attendanceSummary, tenantCode, user?.id, user?.tenantRole, childId] as const;
  return useQuery<AttendanceSummary | null>({
    queryKey,
    queryFn: async ({ signal }) => {
      try {
        return await fetchAttendanceSummary(childId, signal);
      } catch (cause) {
        // A later connection failure must not resurrect rows rejected by a
        // previous read. Leave a different learner's query untouched.
        if (!signal.aborted && !isTransientAttendanceError(cause) && queryClient.getQueryData(queryKey)) {
          queryClient.setQueryData(queryKey, null);
        }
        throw cause;
      }
    },
    enabled: Boolean(tenantCode && user && (!isParent || childId !== null)),
    staleTime: 30_000,
  });
}
