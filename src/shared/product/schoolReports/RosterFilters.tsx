import type { SchoolReportRoster, SchoolReportRosterFilters } from "@/shared/api/contracts/schoolReports";
import { Search } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import styles from "./Roster.module.css";

export type Criteria = Pick<SchoolReportRosterFilters, "lecture_id" | "school" | "grade" | "school_class" | "tag_id">;
type Field = keyof Criteria;
type Choice = { id: number | string; label: string };

export default function RosterFilters({ options, value, change, search, onSearch, disabled }: {
  options?: SchoolReportRoster["filter_options"];
  value: Criteria;
  change: (value: Criteria) => void;
  search: string;
  onSearch: (search: string) => void;
  disabled: boolean;
}) {
  const fields: { key: Field; title: string; choices: Choice[] }[] = [
    { key: "lecture_id", title: "강의", choices: options?.lectures.map(row => ({ id: row.id, label: row.title })) ?? [] },
    { key: "school", title: "학교", choices: options?.schools.map(id => ({ id, label: id || "학교 미등록" })) ?? [] },
    { key: "grade", title: "학년", choices: options?.grades.map(id => ({ id, label: id ? id + "학년" : "학년 미등록" })) ?? [] },
    { key: "school_class", title: "반", choices: options?.classes.map(id => ({ id, label: id ? (/반$/.test(id) ? id : id + "반") : "반 미등록" })) ?? [] },
    { key: "tag_id", title: "태그", choices: options?.tags.map(row => ({ id: row.id, label: row.name })) ?? [] },
  ];
  function toggle(key: Field, id: number | string) {
    const current: (string | number)[] = value[key] ?? [];
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
    change({ ...value, [key]: next.length ? next : undefined });
  }
  const applied = fields.flatMap(({ key, title, choices }) => (value[key] ?? []).map(id => ({
    key, title, id, label: choices.find(option => option.id === id)?.label ?? String(id),
  })));
  return (
    <>
      <div className={styles.filters}>
        <label className={styles.search}>
          <Search size={ICON.sm} aria-hidden />
          <input type="search" aria-label="학생 검색" placeholder="학생 이름 또는 학교 검색"
            value={search} maxLength={100} disabled={disabled} onChange={e => onSearch(e.target.value)} />
        </label>
        {fields.map(({ key, title, choices }) => (
          <select key={key} aria-label={title} value="__all" disabled={disabled || !choices.length}
            onChange={event => {
              const option = choices.find(item => String(item.id) === event.target.value);
              if (option) toggle(key, option.id);
            }}>
            <option value="__all" disabled>{value[key]?.length ? title + " 추가" : "전체 " + title}</option>
            {choices.map(item => <option key={item.id} value={item.id}>{applied.some(entry => entry.key === key && entry.id === item.id) ? "✓ " : ""}{item.label}</option>)}
          </select>
        ))}
      </div>
      {applied.length > 0 && (
        <div className={styles.chips}>
          {applied.map(item => <button key={item.key + "-" + item.id} type="button" disabled={disabled}
            aria-label={item.label + " 조건 삭제"} onClick={() => toggle(item.key, item.id)}>{item.title} · {item.label} ×</button>)}
          <button type="button" disabled={disabled} onClick={() => { change({}); onSearch(""); }}>조건 초기화</button>
          {applied.length > 1 && <small>같은 항목은 하나라도, 다른 항목은 모두 일치하는 학생입니다.</small>}
        </div>
      )}
    </>
  );
}
