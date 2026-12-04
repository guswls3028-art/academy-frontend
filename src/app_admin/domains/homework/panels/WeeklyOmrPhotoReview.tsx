import { useState } from "react";
import api from "@/shared/api/axios";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import type { WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import WeeklyOmrPhoto, { type WeeklyOmrPhotoSource } from "@/shared/ui/assessment/WeeklyOmrPhoto";
import { extractApiError } from "@/shared/utils/extractApiError";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";

type Props = {
  day: NonNullable<WeeklyOmrStaffState["day"]>;
  row: WeeklyOmrStaffState["rows"][number];
  confirm: (data: Record<string, unknown>) => Promise<unknown>;
  pending: boolean;
};

export default function WeeklyOmrPhotoReview({ day, row, confirm, pending }: Props) {
  const submitted = row.response!;
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [choices, setChoices] = useState(() => Array.from({ length: day.count }, (_, i) => submitted.choices[i] ?? ""));
  const [group, setGroup] = useState(0);
  const [error, setError] = useState("");
  const [pasted, setPasted] = useState("");
  const groups = Array.from({ length: Math.ceil(day.count / 20) }, (_, i) => ({
    offset: i * 20,
    label: `${day.first_number + i * 20}–${day.first_number + Math.min(day.count, i * 20 + 20) - 1}번`,
  }));
  const filled = choices.filter(Boolean).length;
  const pastedChoices = pasted.replace(/\s/g, "");
  async function save() {
    setError("");
    try {
      await confirm({ enrollment_id: row.enrollment_id, choices: choices.join(""), revision: submitted.revision, day_revision: day.revision });
      setOpen(false);
    } catch (e) {
      setError(extractApiError(e, "저장하지 못했습니다. 선택한 답을 확인하고 다시 시도해 주세요."));
    }
  }
  return <div className={styles.day}>
    <div><Button onClick={() => { setReady(false); setOpen(true); }}>OMR 사진 대조·채점</Button></div>
    {open && <AdminModal open type="action" size="answerKey" trapFocus noMinimize closeDisabled={pending} onClose={() => setOpen(false)}>
      <ModalHeader title="OMR 사진 대조·채점" description={`${row.student_name} · WEEK ${day.week} · DAY ${day.day} · ${day.count}문항`} />
      <ModalBody>
        <div className={styles.compare}>
          <WeeklyOmrPhoto openInitially onReady={setReady} load={async () =>
            (await api.get<WeeklyOmrPhotoSource>(`/submissions/submissions/homework/${day.homework_id}/media/${submitted.photo_id}/preview/`)).data} />
          <div className={styles.answerPane}>
            {groups.length > 1 && <div className={styles.rangeTabs} aria-label="문항 범위">
              {groups.map(({ offset, label }, i) => <Button key={offset} size="sm" aria-pressed={group === i} intent={group === i ? "primary" : "secondary"}
                onClick={() => setGroup(i)}>{label}</Button>)}
            </div>}
            <div className={styles.answerScroll}>
              {groups.map(({ offset, label }, index) => <section key={offset} className={styles.answerColumn} data-active={group === index} aria-label={`${label} 선택지`}>
                <h3>{label}</h3>
                {choices.slice(offset, offset + 20).map((choice, i) => {
                  const question = offset + i;
                  const number = day.first_number + question;
                  return <div className={styles.reviewRow} role="group" aria-label={`${number}번 문항`} key={number}>
                    <span>{number}</span>
                    {[1,2,3,4,5].map((v) => <label key={v}>
                      <input type="radio" name={`omr-review-${number}`} value={v} checked={choice === String(v)} disabled={pending}
                        aria-label={`${number}번 선택지 ${v}`} onChange={() => setChoices((old) => old.map((a, j) => question === j ? String(v) : a))} />
                      <span>{v}</span>
                    </label>)}
                  </div>;
                })}
              </section>)}
            </div>
            <details className={styles.paste}><summary>답안 일괄 입력</summary>
              <label>문항 순서대로 1–5 입력 <input className={styles.key} value={pasted} onChange={(e) => setPasted(e.currentTarget.value)} /></label>{" "}
              <Button size="sm" disabled={pending || pastedChoices.length !== day.count || !/^[1-5]+$/.test(pastedChoices)}
                onClick={() => { setChoices(pastedChoices.split("")); setPasted(""); }}>선택지에 적용</Button>
            </details>
          </div>
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
      </ModalBody>
      <ModalFooter left={<span aria-live="polite">{filled} / {day.count}문항 선택</span>} right={<>
        <Button disabled={pending} onClick={() => setOpen(false)}>닫기</Button>
        <Button intent="primary" disabled={!ready || filled !== day.count || pending} loading={pending} onClick={() => void save()}>답안 확인·채점</Button>
      </>} />
    </AdminModal>}
  </div>;
}
