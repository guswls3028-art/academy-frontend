import api from "./axios";
import { getParentStudentId } from "./parentStudentSelection";
import { getTenantCodeForApiRequest } from "@/shared/tenant";

export type CounselSlot = {
  id: number;
  teacher_id?: number | null;
  teacher_name: string;
  starts_at: string;
  ends_at: string;
  location: string;
  status: "open" | "booked" | "closed";
  version: string;
  booking: { id: number; student_id: number; student_name: string } | null;
};

export type Schedule = { items: CounselSlot[]; teachers?: { id: number; name: string }[] };
export type Draft = { teacher_id: number; starts_at: string; ends_at: string; location: string };
export type Change =
  | { action: "create"; draft: Draft }
  | { action: "book" | "close" | "cancel"; slot: CounselSlot }
  | { action: "move"; slot: CounselSlot; target: CounselSlot };

const path = "/community/counsel-slots/";

export function counselScope(staff: boolean, studentId?: number) {
  const child = staff ? null : getParentStudentId();
  const tenant = getTenantCodeForApiRequest();
  const current = () => tenant === getTenantCodeForApiRequest() &&
    (staff || (studentId != null && getParentStudentId() === child && (child == null || child === studentId)));
  const config = () => {
    if (!current()) throw new Error("계정이 변경되었습니다. 시간표를 다시 열어 주세요.");
    return child == null ? {} : { headers: { "X-Student-Id": String(child) } };
  };
  return {
    current,
    key: [staff ? "community" : "student", "counsel-slots", tenant, studentId, child] as const,
    async load(from: string, through: string, signal: AbortSignal) {
      const { data } = await api.get<Schedule>(path, {
        ...config(), signal, params: { date_from: from, date_to: through },
      });
      if (!current() || !Array.isArray(data?.items)) throw new Error("예약 목록을 다시 확인해 주세요.");
      return data;
    },
    async change(change: Change) {
      const request = change.action === "create"
        ? api.post<CounselSlot>(path, change.draft, config())
        : api.post<CounselSlot>(path + change.slot.id + "/" + change.action + "/", {
            expected_version: change.slot.version,
            ...(change.action === "move" && {
              target_slot_id: change.target.id, target_version: change.target.version,
            }),
          }, config());
      const { data } = await request;
      if (!current() || !data?.version) throw new Error("시간표를 다시 열어 저장 결과를 확인해 주세요.");
      return data;
    },
  };
}
