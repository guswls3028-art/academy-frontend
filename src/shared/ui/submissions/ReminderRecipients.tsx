import { useMemo, useState } from "react";

import { Button } from "@/shared/ui/ds";

import styles from "./StudentPushSchedule.module.css";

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

type Props = {
  chosen: number[] | null;
  options?: Recipient[];
  disabled: boolean;
  onRead: () => void;
  onChange: (ids: number[] | null) => void;
};

const pageSize = 40;

export function ReminderRecipients({ chosen, options, disabled, onRead, onChange }: Props) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const selected = useMemo(() => new Set(chosen ?? []), [chosen]);
  const filtered = useMemo(() => options?.filter((row) =>
    row.student_name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())) ?? [], [options, filter]);
  const remaining = options?.filter((row) => selected.has(row.student_id)).length;
  const stale = remaining == null ? 0 : selected.size - remaining;
  return (
    <fieldset className={styles.recipients} disabled={disabled}>
      <legend>알림 대상</legend>
      <div className={styles.tools}>
        <strong>{chosen == null ? "발송 시점의 미제출자 전체" : "선택한 학생 " + selected.size + "명"}</strong>
        <Button size="sm" disabled={disabled} onClick={onRead}>
          {options ? "명단 새로고침" : chosen == null ? "학생 직접 선택" : "선택 명단 확인"}
        </Button>
        {chosen != null && <Button intent="ghost" size="sm" disabled={disabled} onClick={() => onChange(null)}>
          미제출자 전체로 변경
        </Button>}
      </div>
      {chosen != null && options && <>
        <p>현재 미제출 {options.length}명 중 최대 500명을 선택합니다. 발송 전 제출했거나 수신에 동의하지 않은 학생은 제외합니다.</p>
        {stale > 0 && <div className={styles.tools}>
          <p>선택한 학생 중 {stale}명은 더 이상 대상이 아닙니다.</p>
          <Button size="sm" onClick={() => onChange(options.filter((row) => selected.has(row.student_id)).map((row) => row.student_id))}>
            대상에서 빠진 학생 제외
          </Button>
        </div>}
        {!!options.length && <>
          <div className={styles.tools}>
            <input type="search" value={filter} placeholder="이름 검색" aria-label="알림 대상 이름 검색"
              data-modal-local-enter onChange={(e) => { setFilter(e.target.value); setLimit(pageSize); }} />
            <Button size="sm" disabled={!filtered.length || new Set([...chosen, ...filtered.map((row) => row.student_id)]).size > 500}
              onClick={() => onChange([...new Set([...chosen, ...filtered.map((row) => row.student_id)])])}>
              검색 결과 {filtered.length}명 선택
            </Button>
            <Button intent="ghost" size="sm" disabled={!chosen.length} onClick={() => onChange([])}>선택 해제</Button>
          </div>
          <div className={styles.people}>
            {!filtered.length && <p>일치하는 이름이 없습니다.</p>}
            {filtered.slice(0, limit).map(({ student_id: id, student_name: name, school, grade }) => (
              <label key={id}>
                <input type="checkbox" checked={selected.has(id)} disabled={!selected.has(id) && chosen.length >= 500}
                  onChange={(e) => onChange(e.target.checked ? [...chosen, id] : chosen.filter((value) => value !== id))} />
                <span>{name}{school && " · " + school}{grade != null && " · " + grade + "학년"}</span>
              </label>
            ))}
          </div>
          {limit < filtered.length && <Button size="sm" onClick={() => setLimit(limit + pageSize)}>더 보기</Button>}
        </>}
      </>}
    </fieldset>
  );
}
