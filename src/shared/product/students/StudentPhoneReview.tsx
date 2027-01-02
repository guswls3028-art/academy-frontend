import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import type { StudentPhoneNote } from "./studentExcel";
import { phoneNoteGroups } from "./studentPhoneNotes";
import styles from "./StudentPhoneReview.module.css";

const pageSize = 50;

function PhoneRows({ rows }: { rows: StudentPhoneNote[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.min(page, pages - 1);
  return (
    <>
      <ul data-modal-local-enter="" className={styles.rows} key={current} aria-label="엑셀 행과 학생 이름">
        {rows.slice(current * pageSize, (current + 1) * pageSize).map(({ row, name }) => (
          <li key={row}><span>{row}행</span> {name}</li>
        ))}
      </ul>
      {pages > 1 && (
        <div className={styles.paging}>
          <Button type="button" intent="ghost" size="sm" disabled={!current} onClick={() => setPage(current - 1)}>이전 학생</Button>
          <span aria-live="polite">{current + 1} / {pages}쪽</span>
          <Button type="button" intent="ghost" size="sm" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>다음 학생</Button>
        </div>
      )}
    </>
  );
}

export function StudentPhoneReview({ notes }: { notes: StudentPhoneNote[] }) {
  if (!notes.length) return null;
  return (
    <section className={styles.review} aria-label="별도 아이디 대상 학생">
      {phoneNoteGroups(notes).map(({ reason, label, hint, rows }) => (
        <details key={reason} open={notes.length <= 10}>
          <summary data-modal-local-enter="">{label} {rows.length}명<span> · 명단 보기</span></summary>
          <div className={styles.body}>
            <PhoneRows rows={rows} />
            <p>{hint}</p>
          </div>
        </details>
      ))}
      <p>{notes.some(note => note.reason !== "identifier")
        ? "신규 학생은 입력한 식별번호가 없으면 자동 아이디를 받습니다. "
        : ""}기존 계정은 유지됩니다.</p>
    </section>
  );
}
