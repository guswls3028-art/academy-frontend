import api, { type ApiRequestConfig } from "@/shared/api/axios";
import type { components } from "@/shared/api/generated/schema";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import type { TeacherLecture, TeacherSession } from "@teacher/domains/lectures/public/agent";
import type { TeacherClinicParticipant } from "@teacher/domains/clinic/public/agent";
import { sortSessionsByDisplayOrder } from "@/shared/product/sessions/sessionOrdering";

const jobs = "/tools/teacher-drafts/jobs/";
const notices = "/teacher-app/assistant/notices/";
const tasks = ["notice", "video", "omr", "clinic_roster", "today", "student", "help", "manage"] as const;
const destinations = ["notices", "videos", "attendance", "scores", "clinic", "students"] as const;
export type Destination = typeof destinations[number];
export type Intent = typeof tasks[number];
export type Plan = { intent: Intent; text: string; title?: string; content?: string; date?: string; destination?: Destination };
export type Notice = components["schemas"]["NoticeInputRequest"];
export type Target = Pick<Notice, "lecture_id" | "session_id">;
export type Preview = Notice & {
  token: string; lecture_title: string; session_title: string | null; order?: number | null; date?: string | null;
};

export async function startPlan(instruction: string, config: ApiRequestConfig) {
  const body = new FormData();
  body.set("task", "assistant");
  body.set("instruction", instruction);
  body.set("privacy_confirmed", "true");
  const { data } = await api.post<{ job_id: string }>(jobs, body, config);
  if (typeof data?.job_id !== "string" || !/^[\w-]{1,128}$/.test(data.job_id)) throw new Error("요청을 확인하지 못했습니다.");
  return data.job_id;
}

export async function readPlan(id: string, config: ApiRequestConfig, signal: AbortSignal) {
  const { data } = await api.get<{
    job_id: string; status: string; result?: Plan & { task: string; review_status: string };
  }>(jobs + encodeURIComponent(id) + "/", { ...config, signal });
  if (data?.job_id !== id) return "failed";
  if (["PENDING", "QUEUED", "VALIDATING", "RUNNING", "RETRYING"].includes(data.status)) return "waiting";
  const result = data.result;
  if (data.status !== "DONE" || result?.task !== "assistant" || result.review_status !== "teacher_review_required"
      || !tasks.includes(result.intent) || typeof result.text !== "string" || !result.text.trim()) return "failed";
  if (result.intent === "manage" && (!result.destination || !destinations.includes(result.destination))) return "failed";
  return {
    intent: result.intent, text: result.text,
    destination: result.intent === "manage" ? result.destination : undefined,
    date: typeof result.date === "string" ? result.date : undefined,
    title: typeof result.title === "string" ? result.title : undefined,
    content: typeof result.content === "string" ? result.content : undefined,
  } satisfies Plan;
}

// Never follow a server-supplied next URL. A partial list cannot represent a roster or a set of targets.
async function pages<T extends { id: number }>(
  path: string, scope: TeacherTaskScope, params: Record<string, unknown>, signal: AbortSignal,
): Promise<T[]> {
  const rows = new Map<number, T>();
  let expected: number | undefined;
  for (let page = 1; page <= 100; page++) {
    const { data } = await api.get<T[] | { count?: number; results: T[]; next?: string | null }>(path, {
      ...scope.config, signal, params: { ...params, page, page_size: 200, ordering: "id" },
    });
    const list = Array.isArray(data) ? data : data?.results;
    const count = Array.isArray(data) ? undefined : data?.count;
    const next = Array.isArray(data) ? null : data?.next;
    if (!scope.current() || !Array.isArray(list) || (page > 1 && Array.isArray(data))
      || (next != null && (typeof next !== "string" || !next || !list.length))
      || (page > 1 && expected !== count)) break;
    expected = count;
    for (const row of list) {
      if (!Number.isSafeInteger(row?.id) || row.id < 1 || rows.has(row.id)) throw new Error("목록이 변경되었습니다.");
      rows.set(row.id, row);
    }
    if (!next) {
      if (expected != null && rows.size !== expected) break;
      return [...rows.values()];
    }
  }
  throw new Error("목록을 끝까지 확인하지 못했습니다.");
}

export const agentKey = (scope: TeacherTaskScope, ...parts: (string | number)[]) => ["teacher-agent", scope.key, ...parts];

export async function lectures(scope: TeacherTaskScope, signal: AbortSignal) {
  const list = await pages<TeacherLecture & { is_system: boolean }>("/lectures/lectures/", scope, { is_active: true }, signal);
  return list.filter(row => row.is_system === false && row.is_active === true &&
    ![row.title, row.name].some(value => value?.replace(/\s+/g, "") === "전체공개영상"));
}

export async function sessions(scope: TeacherTaskScope, lecture: number, signal: AbortSignal) {
  const list = await pages<TeacherSession>("/lectures/sessions/", scope, { lecture }, signal);
  if (list.some(row => row.lecture !== lecture)) throw new Error("강의의 차시를 확인하지 못했습니다.");
  return sortSessionsByDisplayOrder(list);
}

export async function roster(scope: TeacherTaskScope, date: string, signal: AbortSignal) {
  const list = await pages<TeacherClinicParticipant>("/clinic/participants/", scope, { session_date: date, status: "booked" }, signal);
  if (list.some(row => row.session_date !== date || row.status !== "booked")) throw new Error("예약 상태가 변경되었습니다.");
  const time = (row: TeacherClinicParticipant) => (row.booking_start_date || date) + (row.booking_start_time || row.session_start_time || "99:99");
  return list.sort((a, b) => time(a).localeCompare(time(b)) || a.id - b.id);
}

export async function previewNotice(input: Notice, config: ApiRequestConfig) {
  const { data } = await api.post<Preview>(notices + "preview/", input, config);
  if (!data?.token || !data.lecture_title || data.lecture_id !== input.lecture_id || data.session_id !== input.session_id
      || (input.session_id !== null && !data.session_title && !data.order)
      || data.title !== input.title || data.content !== input.content) {
    throw new Error("공지 대상 또는 내용이 일치하지 않습니다. 다시 확인해 주세요.");
  }
  return data;
}

export async function confirmNotice(token: string, config: ApiRequestConfig) {
  const body: components["schemas"]["ConfirmationRequest"] = { token };
  const { data } = await api.post<{ post_id: number; replayed: boolean }>(notices + "confirm/", body, config);
  if (!Number.isSafeInteger(data?.post_id) || data.post_id <= 0) throw new Error("게시 여부를 확인하지 못했습니다.");
  return data.post_id;
}
