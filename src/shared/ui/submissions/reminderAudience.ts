export type Recipient = { student_id: number; student_name: string; school?: string; grade?: number | null };
export type ReminderAudience = {
  selected_count?: number | null;
  selected_student_ids?: number[] | null;
  candidates?: Recipient[];
  exam_ready?: boolean;
};

export function selectedIds(row: ReminderAudience & { state: string }) {
  if (row.state !== "scheduled") return null;
  const ids = row.selected_student_ids;
  if (ids == null && row.selected_count == null) return null;
  if (!Array.isArray(ids) || ids.length > 500 || new Set(ids).size !== ids.length
      || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
    throw new Error("예약 대상이 맞는지 확인할 수 없습니다. 목록을 다시 불러와 주세요.");
  }
  return ids;
}

export function sameRecipients(left: number[] | null, right: number[] | null) {
  if (!left || !right) return left === right;
  const wanted = new Set(left);
  return left.length === right.length && right.every((id) => wanted.has(id));
}

export function validRoster(rows: unknown): rows is Recipient[] {
  return Array.isArray(rows) && rows.every((row) =>
    Number.isSafeInteger(row?.student_id) && row.student_id > 0 && typeof row.student_name === "string")
    && new Set(rows.map((row) => row.student_id)).size === rows.length;
}
