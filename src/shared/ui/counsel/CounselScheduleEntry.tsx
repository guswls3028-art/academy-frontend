import { lazy, Suspense, useRef, useState } from "react";

import styles from "./CounselSchedule.module.css";

const Schedule = lazy(() => import("./CounselSchedule"));

export function CounselScheduleEntry({ staff = false, studentId }: { staff?: boolean; studentId?: number }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={trigger} type="button" className={styles.launch} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {staff ? "상담 시간표 관리" : "상담 시간 예약"}
      </button>
      {open && <Suspense fallback={<span role="status">시간표 여는 중…</span>}>
        <Schedule key={studentId} staff={staff} studentId={studentId} onClose={() => {
          setOpen(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }} />
      </Suspense>}
    </>
  );
}
