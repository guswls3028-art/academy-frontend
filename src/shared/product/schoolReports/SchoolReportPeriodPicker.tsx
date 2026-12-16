import type { SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import { currentSchoolReportPeriod, SCHOOL_REPORT_PERIODS, schoolReportPeriodLabel } from "./period";
import styles from "./SchoolReports.module.css";

export default function SchoolReportPeriodPicker({ period, onChange, disabled, available = [], action }: {
  period: SchoolReportPeriod;
  onChange: (period: SchoolReportPeriod) => void;
  disabled?: boolean;
  available?: readonly { academic_year: number; source?: string; exam_month?: number; semester?: number; exam_round?: string }[];
  action?: React.ReactNode;
}) {
  const current = currentSchoolReportPeriod();
  const year = period.academic_year;
  const latestYear = Math.max(current.academic_year, year, ...available.map(item => item.academic_year));
  const years = Array.from({ length: latestYear - 1999 }, (_, index) => latestYear - index);
  const sameYear = available.filter(item => item.academic_year === year);
  const mock = sameYear.find(item => item.source && item.exam_month);
  const changeSource = (source: "national_mock" | "kice_mock") => {
    const match = sameYear.find(item => item.source === source && item.exam_month);
    onChange({ academic_year: year, source, exam_month: match?.exam_month ?? period.exam_month ?? new Date().getMonth() + 1 });
  };
  return (
    <div className={styles.periodPicker}>
      <div className={styles.choose}>
        <select aria-label="학년도" value={year} disabled={disabled}
          onChange={(event) => onChange({ ...period, academic_year: Number(event.target.value) })}>
          {years.map(item => <option key={item} value={item}>{item}학년도{available.some(row => row.academic_year === item) ? " · 제출" : ""}</option>)}
        </select>
        <div className={styles.segment} role="group" aria-label="시험 종류">
          <button type="button" aria-pressed={!period.source} disabled={disabled}
            onClick={() => { if (period.source) onChange({ ...current, academic_year: year }); }}>내신</button>
          <button type="button" aria-pressed={!!period.source} disabled={disabled}
            onClick={() => { if (!period.source) changeSource(mock?.source === "kice_mock" ? "kice_mock" : "national_mock"); }}>모의고사</button>
        </div>
      </div>
      {period.source ? (
        <div className={styles.choose}>
          <select aria-label="모의고사 종류" disabled={disabled} value={period.source}
            onChange={e => changeSource(e.target.value === "kice_mock" ? "kice_mock" : "national_mock")}>
            <option value="national_mock">전국연합학력평가</option>
            <option value="kice_mock">평가원 모의평가</option>
          </select>
          <select aria-label="시행 월" disabled={disabled} value={period.exam_month}
            onChange={e => onChange({ ...period, exam_month: Number(e.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map(month => <option key={month} value={month}>
              {month}월{sameYear.some(row => row.source === period.source && row.exam_month === month) ? " · 제출" : ""}
            </option>)}
          </select>
        </div>
      ) : (
        <div className={`${styles.segment} ${styles.periods}`} role="group" aria-label="시험 구분">
          {SCHOOL_REPORT_PERIODS.map((item) => (
            <button type="button" key={item.semester + item.exam_round}
              aria-pressed={period.semester === item.semester && period.exam_round === item.exam_round}
              disabled={disabled} onClick={() => onChange({ academic_year: year, ...item })}>
              {schoolReportPeriodLabel(item)}
              {sameYear.some(row => row.semester === item.semester && row.exam_round === item.exam_round) &&
                <span className={styles.dot} title="제출한 성적 있음" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
      {action}
    </div>
  );
}
