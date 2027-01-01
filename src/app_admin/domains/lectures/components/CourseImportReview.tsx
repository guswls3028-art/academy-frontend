import { useState } from "react";
import type { CoursePreview, FirstNotices } from "@/shared/api/contracts/courseImport";
import { Badge, type BadgeTone, Button } from "@/shared/ui/ds";
import styles from "./CourseImport.module.css";

type Category = CoursePreview["rows"][number]["status"];
const categories = {
  new: { label: "신규 학생", tone: "success" },
  existing: { label: "기존 학생", tone: "primary" },
  already: { label: "이미 수강", tone: "neutral" },
  excluded: { label: "제외", tone: "warning" },
} as const satisfies Record<Category, { label: string; tone: BadgeTone }>;

function ReviewRows({ plan }: { plan: CoursePreview }) {
  const [filter, setFilter] = useState<Category>();
  const [page, setPage] = useState(0);
  const counts = { new: plan.new_count, existing: plan.existing_count, already: plan.already_count, excluded: plan.excluded_count };
  const rows = filter ? plan.rows.filter(row => row.status === filter) : plan.rows;
  const count = 50;
  return <>
    <div className={styles.counts} role="group" aria-label="처리 구분별 보기">
      {(Object.keys(categories) as Category[]).map(key => (
        <button key={key} type="button" aria-pressed={filter === key} disabled={!counts[key]}
          onClick={() => { setFilter(key === filter ? undefined : key); setPage(0); }}>
          <span>{categories[key].label}</span><strong>{counts[key]}명</strong>
        </button>
      ))}
    </div>
    <div className={styles.line}>
      <strong>{filter ? categories[filter].label : "전체"} {rows.length}행</strong>
      {filter && <Button size="sm" intent="ghost" onClick={() => { setFilter(undefined); setPage(0); }}>전체 보기</Button>}
    </div>
    <div key={String(filter) + page} role="region" aria-label="행별 검토 결과" tabIndex={0} className={styles.list}>
      {rows.slice(page * count, (page + 1) * count).map(row => (
        <div className={styles.row} key={row.row}>
          <span>{row.row}행</span>
          <b>{row.name || "이름 없음"}</b>
          <Badge tone={categories[row.status].tone}>{categories[row.status].label}</Badge>
          <span>{row.reason}</span>
        </div>
      ))}
    </div>
    {rows.length > count && <div className={styles.line}>
      <Button intent="secondary" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>이전</Button>
      <span aria-live="polite">{page + 1} / {Math.ceil(rows.length / count)}</span>
      <Button intent="secondary" size="sm" disabled={(page + 1) * count >= rows.length} onClick={() => setPage(page + 1)}>다음</Button>
    </div>}
  </>;
}

type Props = {
  plan: CoursePreview;
  studentNoticeOnly: boolean;
  mismatch: boolean;
  accepted: boolean;
  onAccept: (value: boolean) => void;
  notices: FirstNotices;
  onChange: (value: FirstNotices) => void;
  locked: boolean;
};

export default function CourseImportReview({ plan, studentNoticeOnly, mismatch, accepted, onAccept, notices, onChange, locked }: Props) {
  const count = plan.new_count + plan.existing_count;
  return <>
    {mismatch && <div role="alert" className={styles.warning}>
      <strong>파일의 강의명과 등록할 강의가 다릅니다.</strong>
      <p>엑셀에는 ‘{plan.file_lecture_title}’로 적혀 있습니다. 다른 강의라면 창을 닫고 해당 강의에서 다시 시작하세요.</p>
      {!!count && <label><input type="checkbox" checked={accepted} onChange={e => onAccept(e.target.checked)} disabled={locked} />
        현재 강의 ‘{plan.lecture_title}’에 등록합니다</label>}
    </div>}
    <div className={styles.columns}>
      <section className={styles.group}>
        <ReviewRows plan={plan} />
        {plan.excluded_count > 0 && <p>제외된 행은 처리하지 않습니다. 명부와 입력값을 확인하고 해당 행만 수정해 다시 올릴 수 있습니다.</p>}
      </section>
      {count > 0 ? <section className={styles.settings}>
        <h3>강의에 {count}명 추가</h3>
        <p>{plan.new_count > 0 && <>신규 {plan.new_count}명은 학생 명부에도 등록합니다. </>}기존 학생 정보와 차시·출결은 그대로 유지합니다.</p>
        <p>{plan.fee_count ? <strong>강의에 설정된 수강료 {plan.fee_count}개 항목이 자동 배정됩니다.</strong> : "자동 배정되는 수강료가 없습니다."}</p>
        <h3>첫 수강 안내 알림톡 · 대상 {plan.first_count}명</h3>
        {plan.first_count ? <>
          {(["student_notice", "parent_notice"] as const).map(field => {
            if (studentNoticeOnly && field === "parent_notice") return null;
            const label = field === "student_notice" ? "학생" : "학부모";
            return <label className={styles.line} key={field}>{label}
              <select aria-label={label + " 첫 수강 안내"} className="ds-input" disabled={locked} value={notices[field]}
                onChange={event => onChange({ ...notices, [field]: event.target.value })}>
                <option value="auto">첫 수강만 발송</option>
                <option value="skip">보내지 않음</option>
              </select>
            </label>;
          })}
          <p>{studentNoticeOnly
            ? "학생 로그인 정보만 안내합니다. 학생 휴대폰이 없으면 학부모가 대신 받습니다. 학부모 계정 안내는 별도로 자동 발송하지 않습니다."
            : "학부모 안내에는 학생 로그인 정보가 포함됩니다. 연락처와 발송 설정에 따라 실제 발송 인원이 달라질 수 있습니다."}</p>
          {(notices.student_notice === "skip" || notices.parent_notice === "skip") &&
            <p role="status">‘보내지 않음’을 선택한 대상은 다음 수강 때도 첫 수강 안내가 자동 발송되지 않습니다.</p>}
        </> : <p>첫 수강자가 없어 안내를 발송하지 않습니다.</p>}
      </section> : <p className={styles.settings} role="status">추가할 학생이 없습니다. 이미 수강 중인 학생과 제외 사유를 확인해 주세요.</p>}
    </div>
  </>;
}
