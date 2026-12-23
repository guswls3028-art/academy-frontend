import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import { blank, type InputCue } from "./editor";
import styles from "./LessonCaptions.module.css";

export default function CueTable({ rows, onChange, duration, disabled }: {
  rows: InputCue[]; onChange: (rows: InputCue[]) => void; duration: number; disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const term = search.trim().toLowerCase();
  const indexes = rows.flatMap((row, index) => !term || index === editing || [String(index + 1), row.chapter, row.text, row.question + "번"]
    .some(value => value.toLowerCase().includes(term)) ? [index] : []);
  const last = Math.max(0, Math.ceil(indexes.length / 18) - 1);
  const current = Math.min(page, last);
  const change = (index: number, key: keyof InputCue, value: string) => {
    setEditing(index);
    const next = [...rows];
    next[index] = { ...rows[index], [key]: value };
    onChange(next);
  };
  const add = (at: number) => {
    const cue = blank(rows[at - 1], duration);
    if (rows[at]) cue.end = rows[at].start;
    onChange([...rows.slice(0, at), cue, ...rows.slice(at)]);
    setSearch("");
    setPage(Math.floor(at / 18));
  };
  return <>
    <div className={styles.actions}>
      <input type="search" placeholder="순번, 자막, 목차, 문제" aria-label="편집할 구간 검색" value={search}
        onChange={event => { setPage(0); setEditing(null); setSearch(event.target.value); }} />
      <Button size="sm" intent="secondary" disabled={disabled || rows.length >= 6000} onClick={() => add(rows.length)}>끝에 자막 추가</Button>
      {indexes.length > 0 && <>
        <Button size="sm" intent="ghost" disabled={current === 0} onClick={() => setPage(current - 1)}>이전</Button>
        <span>{current + 1} / {last + 1}</span>
        <Button size="sm" intent="ghost" disabled={current === last} onClick={() => setPage(current + 1)}>다음</Button>
      </>}
    </div>
    <div className={styles.rows} key={current}>
      {!indexes.length && <p>{rows.length ? "검색 결과가 없습니다." : "자동 생성본을 가져오거나 직접 자막을 추가해 주세요."}</p>}
      {indexes.slice(current * 18, current * 18 + 18).map(index => {
        const row = rows[index];
        const field = (key: keyof InputCue, label: string, max: number) => (
          <label>{label}<input value={row[key]} maxLength={max} inputMode={key === "chapter" ? "text" : "decimal"}
            onChange={event => change(index, key, event.target.value)} /></label>
        );
        return <fieldset key={index} className={styles.row} disabled={disabled}>
          <legend>{index + 1}번째 자막</legend>
          {field("start", "시작(초)", 10)}
          {field("end", "끝(초)", 10)}
          <label className={styles.text}>자막<textarea value={row.text} maxLength={500} rows={2}
            onChange={event => change(index, "text", event.target.value)} /></label>
          {field("chapter", "목차", 80)}
          {field("question", "문제 번호", 3)}
          <div className={styles.actions}>
            <Button size="sm" intent="ghost" disabled={disabled || rows.length >= 6000} onClick={() => add(index)}>앞에 추가</Button>
            <Button size="sm" intent="ghost" disabled={disabled} onClick={() => { setEditing(null); onChange(rows.filter((_, i) => i !== index)); }}>삭제</Button>
          </div>
        </fieldset>;
      })}
    </div>
  </>;
}
