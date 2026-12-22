import { type ReactNode, type RefObject, useEffect, useId, useState } from "react";
import { ArrowLeft, ArrowRight, Search, Settings2, X } from "lucide-react";
import { Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import AccountPasswordSettings from "@/shared/product/students/AccountPasswordSettings";
import type { StudentFilters } from "../api/students.api";
import styles from "./AcademyRoster.module.css";

const fields: Record<string, string> = {
  name: "이름", ps_number: "아이디", student_phone: "학생 전화", parent_phone: "학부모 전화",
  elementary_school: "초등학교", middle_school: "중학교", high_school: "고등학교", major: "전공",
};

function describe(key: string, value: unknown) {
  if (key === "is_managed") return value ? "관리 중" : "관리 제외";
  if (key === "gender") return value === "M" ? "남학생" : "여학생";
  if (key === "grade") return `${value}학년`;
  if (key === "school_type") {
    return ({ ELEMENTARY: "초등학교", MIDDLE: "중학교", HIGH: "고등학교" } as Record<string, string>)[String(value)] ?? String(value);
  }
  return [fields[key], String(value)].filter(Boolean).join(" ");
}

type RosterRef = RefObject<HTMLDivElement | null>;

function OtherColumns({ scrollRef }: { scrollRef: RosterRef }) {
  const [direction, setDirection] = useState<"start" | "end" | null>(null);
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const update = () => {
      const range = node.scrollWidth - node.clientWidth;
      setDirection(range < 2 ? null : node.scrollLeft > range / 2 ? "start" : "end");
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    node.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [scrollRef]);

  if (!direction) return null;
  const end = direction === "end";
  return <button type="button" className={styles.moreColumns} onClick={() => {
    const node = scrollRef.current;
    if (node) node.scrollTo({ left: end ? node.scrollWidth : 0 });
  }}>
    {!end && <ArrowLeft size={ICON.sm} aria-hidden />}
    {end ? "표 오른쪽 보기" : "표 처음으로"}
    {end && <ArrowRight size={ICON.sm} aria-hidden />}
  </button>;
}

type Props = {
  scrollRef?: RosterRef;
  totalLabel: ReactNode;
  searchSlot: ReactNode;
  filterSlot: ReactNode;
  primaryAction: ReactNode;
  belowSlot?: ReactNode;
  fields: ReactNode;
  deleted: boolean;
  filters: StudentFilters;
  onFilterChange: (filters: StudentFilters) => void;
};

export default function AcademyRosterToolbar({
  totalLabel, searchSlot, filterSlot, primaryAction, belowSlot, fields: columnTools, deleted, filters, onFilterChange, scrollRef,
}: Props) {
  const settingsId = useId();
  const [expanded, setExpanded] = useState(false);
  const applied = Object.entries(filters);
  return <div className={styles.controls}>
    <div className={styles.actions}>
      <label className={styles.search}><Search size={ICON.sm} aria-hidden />{searchSlot}</label>
      <div className={styles.filter}>{filterSlot}</div>
      <div className={styles.options}>
        <Button intent="secondary" aria-controls={settingsId} aria-expanded={expanded}
          leftIcon={<Settings2 size={ICON_FOR_BUTTON.sm} aria-hidden />}
          onClick={() => setExpanded(value => !value)}>명단 설정</Button>
        {primaryAction}
      </div>
    </div>
    <div id={settingsId} hidden={!expanded} className={styles.settings}>
      {columnTools}
      {!deleted && <AccountPasswordSettings />}
    </div>
    {applied.length > 0 && <div className={styles.chips} aria-label="적용한 필터">
      {applied.map(([key, value]) => {
        const text = describe(key, value);
        return <button type="button" key={key} aria-label={text + " 필터 해제"} onClick={() => {
          const next = { ...filters };
          delete next[key];
          onFilterChange(next);
        }}>{text}<X size={ICON.sm} aria-hidden /></button>;
      })}
      {applied.length > 1 && <button type="button" onClick={() => onFilterChange({})}>필터 초기화</button>}
    </div>}
    <div className={styles.summary}>
      <div className={styles.totals}>
        <span aria-live="polite">{totalLabel}</span>
        {scrollRef && <OtherColumns scrollRef={scrollRef} />}
      </div>
      <span>{deleted ? "복원하면 다시 로그인할 수 있습니다." : "관리 제외는 로그인에 영향을 주지 않습니다. 퇴원은 학생을 선택한 뒤 처리하세요."}</span>
    </div>
    {belowSlot && <div className={styles.selection}>{belowSlot}</div>}
  </div>;
}
