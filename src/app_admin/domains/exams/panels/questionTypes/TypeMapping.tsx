import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import { definitionName, type Assignments, type Catalog } from "../../api/questionTypes";
import styles from "./QuestionTypes.module.css";

type Props = { links: Assignments; catalog: Catalog; change: (value: Assignments) => void };

export function TypeMapping({ links, catalog, change }: Props) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [type, setType] = useState("");
  const types = new Map(catalog.items.map((row) => [row.id, definitionName(row)]));
  const visible = [...types].filter(([, name]) => name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const choice = type === "clear" || visible.some(([id]) => String(id) === type) ? type : "";
  const questions = links.questions;
  const missing = questions.filter((q) => q.type_id === null).map((q) => q.question_id);
  if (!questions.length) return <p>먼저 시험에 문항을 등록한 뒤 다시 열어 주세요.</p>;
  if (!types.size) return <p>유형 사전에서 첫 유형을 등록하거나 엑셀을 가져오세요. 문항별로 유형을 연결할 수 있습니다.</p>;
  return <>
    <p>이 시험을 쓰는 모든 강의에 같은 분류를 적용합니다. 문항을 고르고 연결할 유형을 선택하세요.</p>
    <div className={styles.line}>
      <strong>미분류 {missing.length} / {questions.length}문항</strong>
      <Button type="button" intent="ghost" size="sm" onClick={() => setSelected(missing)}>미분류 모두 선택</Button>
      <Button type="button" intent="ghost" size="sm" onClick={() => setSelected([])}>선택 해제</Button>
    </div>
    <div role="group" aria-label="유형을 연결할 문항" className={styles.questions}>
      {questions.map((q) => <button key={q.question_id} type="button" aria-pressed={selected.includes(q.question_id)}
        onClick={() => setSelected((prev) => prev.includes(q.question_id)
          ? prev.filter((id) => id !== q.question_id) : [...prev, q.question_id])}>
        <strong>{q.question_number}번</strong>
        <span>{q.type_id == null ? "미분류" : types.get(q.type_id) ?? "유형 확인 필요"}</span>
      </button>)}
    </div>
    <div className={styles.line}>
      <label className={styles.grow}>유형 검색
        <input className="ds-input" value={filter} placeholder="과목, 단원, 유형" onChange={(e) => setFilter(e.target.value)} />
      </label>
      <label className={styles.grow}>연결할 유형
        <select className="ds-input" value={choice} onChange={(e) => setType(e.target.value)}>
          <option value="">유형 선택</option>
          {visible.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          <option value="clear">미분류로 되돌리기</option>
        </select>
      </label>
      <Button type="button" size="sm" intent="secondary" disabled={!choice || !selected.length}
        onClick={() => {
          const value = choice === "clear" ? null : Number(choice);
          change({ ...links, questions: questions.map((q) => selected.includes(q.question_id) ? { ...q, type_id: value } : q) });
          setSelected([]);
        }}>{selected.length}문항에 적용</Button>
    </div>
  </>;
}
