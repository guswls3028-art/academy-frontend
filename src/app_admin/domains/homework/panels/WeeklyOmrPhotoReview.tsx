import { useState } from "react";
import api from "@/shared/api/axios";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import type { WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import WeeklyOmrPhoto, { type WeeklyOmrPhotoSource } from "@/shared/ui/assessment/WeeklyOmrPhoto";
import { photoMarks } from "@/shared/ui/assessment/weeklyOmrChoices";
import { extractApiError } from "@/shared/utils/extractApiError";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";

const reviewChoices = [
  ...["1", "2", "3", "4", "5"].map((value) => ({ value, label: value })),
  ...photoMarks,
];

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
  const [dayRevision, setDayRevision] = useState(day.revision);
  const [checked, setChecked] = useState(false);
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
  const special = photoMarks.map(({ value, label }) => {
    const count = choices.filter((choice) => choice === value).length;
    return count ? `${label} ${count}개` : "";
  }).filter(Boolean).join(" · ");
  const stale = dayRevision !== day.revision;
  const canSave = ready && filled === day.count && (!special || checked) && !stale && !pending && !pastedChoices;
  function update(next: string[]) {
    setChoices(next);
    setChecked(false);
    setError("");
  }
  async function save() {
    if (!canSave) return;
    setError("");
    try {
      await confirm({ enrollment_id: row.enrollment_id, choices: choices.join(""), revision: submitted.revision, day_revision: dayRevision });
      setOpen(false);
    } catch (e) {
      setError(extractApiError(e, "저장하지 못했습니다. 선택한 답을 확인하고 다시 시도해 주세요."));
    }
  }
  return <div className={styles.day}>
    <div><Button onClick={() => {
      setReady(false); setChecked(false); setDayRevision(day.revision); setError(""); setOpen(true);
    }}>OMR 사진 대조·채점</Button></div>
    {open && <AdminModal open type="action" size="answerKey" trapFocus noMinimize closeDisabled={pending} onClose={() => setOpen(false)}>
      <ModalHeader title="OMR 사진 대조·채점" description={`${row.student_name} · WEEK ${day.week} · DAY ${day.day} · ${day.count}문항`} />
      <ModalBody>
        <div className={styles.compare}>
          <WeeklyOmrPhoto openInitially onReady={setReady} load={async () =>
            (await api.get<WeeklyOmrPhotoSource>(`/submissions/submissions/homework/${day.homework_id}/media/${submitted.photo_id}/preview/`)).data} />
          <div className={styles.answerPane}>
            <p className={styles.markHint}>무응답과 복수표시는 오답입니다. 흐리면 원본을 확대해 확인하세요.</p>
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
                    {reviewChoices.map(({ value, label }) => <label key={value}
                      className={label === value ? undefined : styles.specialMark}>
                      <input type="radio" name={`omr-review-${number}`} value={value} checked={choice === value} disabled={pending}
                        aria-label={`${number}번 ${label === value ? "선택지 " : ""}${label}`}
                        onChange={() => update(choices.map((a, j) => question === j ? value : a))} />
                      <span>{label}</span>
                    </label>)}
                  </div>;
                })}
              </section>)}
            </div>
            <details className={styles.paste}><summary>답안 일괄 입력</summary>
              <label>문항 순서대로 1–5 입력 <input className={styles.key} disabled={pending} value={pasted} onChange={(e) => setPasted(e.currentTarget.value)} /></label>{" "}
              <Button size="sm" disabled={pending || pastedChoices.length !== day.count || !/^[1-5]+$/.test(pastedChoices)}
                onClick={() => { update(pastedChoices.split("")); setPasted(""); }}>선택지에 적용</Button>
            </details>
            {pastedChoices && <p role="status" className={styles.markHint}>일괄 입력을 적용하거나 입력란을 비워 주세요.</p>}
            {special && <label className={styles.markCheck}>
              <input type="checkbox" checked={checked} disabled={!ready || pending || stale || filled !== day.count}
                onChange={(e) => setChecked(e.currentTarget.checked)} />
              {special} 오답 처리를 확인했습니다.
            </label>}
          </div>
        </div>
        {stale ? <p role="alert" className={styles.error}>과제 설정이 바뀌었습니다. 창을 닫고 최신 설정을 확인한 뒤 다시 열어 주세요.</p>
          : error && <p role="alert" className={styles.error}>{error}</p>}
      </ModalBody>
      <ModalFooter left={<span aria-live="polite">{filled} / {day.count}문항 선택</span>} right={<>
        <Button disabled={pending} onClick={() => setOpen(false)}>닫기</Button>
        <Button intent="primary" disabled={!canSave} loading={pending} onClick={() => void save()}>답안 확인·채점</Button>
      </>} />
    </AdminModal>}
  </div>;
}
