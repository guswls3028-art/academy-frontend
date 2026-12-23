import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";

type Window = { start: string; end: string };
export type CommandRow = {
  date: string;
  title: string;
  location: string;
  capacity: number;
  booking_mode: string;
  before: Window | null;
  after: Window | null;
  notification_teacher: string | null;
  participants: { name: string; status: string }[];
  blocked: string[];
};

export type SchedulePreview = {
  operation: "create" | "move" | "delete" | "inspect";
  rows: CommandRow[];
  proof: string | null;
  valid_seconds: number;
};

type Outcome = {
  operation: Exclude<SchedulePreview["operation"], "inspect">;
  count: number;
  replayed: boolean;
  first_date: string;
};

function scoped() {
  const session = readAuthTokenEnvelopeSafely();
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant) throw new Error("로그인과 학원을 확인한 뒤 다시 시도해 주세요.");
  return createAuthSessionBoundConfig(session.generation, undefined, tenant);
}

export async function previewSchedule(command: string) {
  const result = await api.post<SchedulePreview>("/clinic/schedule-commands/preview/", { command }, scoped());
  if (!Array.isArray(result.data?.rows)) throw new Error("일정 미리보기를 확인할 수 없습니다.");
  return result.data;
}

export async function confirmSchedule(command: string, preview: SchedulePreview) {
  const result = await api.post<Outcome>("/clinic/schedule-commands/confirm/", {
    command, proof: preview.proof, confirm_operation: preview.operation, confirm_count: preview.rows.length,
  }, scoped());
  if (result.data?.operation !== preview.operation || result.data?.count !== preview.rows.length || !result.data?.first_date) {
    throw new Error("처리 결과를 다시 확인해 주세요.");
  }
  return result.data;
}
