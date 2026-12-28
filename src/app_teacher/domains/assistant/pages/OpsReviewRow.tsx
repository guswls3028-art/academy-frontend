import { useJeongseongwonProgram } from "@/shared/program";
import { useEffect, useState } from "react";
import { ICON } from "@/shared/ui/ds";
import { AlertCircle } from "@teacher/shared/ui/Icons";
import type { LectureOption, OpsPreviewRow } from "../api";
import styles from "./OpsAssistantPage.module.css";

const evidenceLabels: Record<string, string> = {
  name: "이름", phone: "전화번호", student_phone: "학생 전화", parent_phone: "학부모 전화", school: "학교",
};
const profileLabels: Record<string, string> = {
  "student.phone": "학생 전화번호",
  "student.ps_number": "학생 로그인 아이디",
  "user.phone": "계정 전화번호",
  "student.parent_phone": "학부모 전화번호",
  "parent.link": "학부모 계정 연결",
};

function studentMatch(match: OpsPreviewRow["student_match"]) {
  const basis = match.basis.map((field) => evidenceLabels[field]).filter(Boolean).join(" · ");
  switch (match.status) {
    case "existing": return { title: "기존 학생", account: "기존 연결", basis };
    case "restore": return { title: "퇴원 학생 복구 예정", account: "기존 계정 복구", basis };
    case "new": return { title: "신규 학생 후보", account: "신규 생성", basis: "기존 일치 없음" };
    case "ambiguous": return { title: "일치하는 학생이 여러 명입니다", account: "대상 확인 필요", basis: "" };
    default: return { title: "학생 정보 확인 필요", account: "대상 확인 필요", basis: "" };
  }
}

function SourcePhoto({ file, number }: { file: File; number: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);
  return <details className={styles.photo} open>
    <summary>사진 {number} 원본 대조</summary>
    {url && <img src={url} alt={`학생 정보 원본 사진 ${number}`} loading="lazy" />}
  </details>;
}

type Props = {
  number: number;
  row: OpsPreviewRow;
  file: File;
  lectures: LectureOption[];
  edited: boolean;
  included: boolean;
  verified: boolean;
  onVerify: (value: boolean) => void;
  onInclude?: (include: boolean) => void;
  onChange: (patch: Partial<OpsPreviewRow>) => void;
};

export default function OpsReviewRow({ number, row, file, lectures, edited, included, verified, onVerify, onInclude, onChange }: Props) {
  const jsw = useJeongseongwonProgram();
  const match = studentMatch(row.student_match);
  const { correct_enrollment: correcting, open_video: video, enroll_lecture: enrolling } = row.actions;
  const lecture = lectures.find((item) => item.id === row.selected_lecture_id);
  const correction = row.correction_options.find((item) => item.enrollment_id === row.remove_enrollment_id);
  const notice = row.actions.send_account_notice
    ? (jsw ? "학생 계정 안내 요청" : "학생·학부모 초기 안내 요청")
    : row.initial_password_required
      ? row.student_match.status === "new" ? "첫 수강 시 초기 안내" : "학부모 계정 안내"
      : "요청 없음";
  const title = edited ? "수정 내용 확인 필요" : [match.title, match.basis].filter(Boolean).join(" · ");
  return (
    <article className={styles.receipt} aria-label={`사진 ${number} 실행표`}>
      <div className={styles.receiptHead}>
        <span>{String(number).padStart(2, "0")}</span>
        <div>
          <strong>{row.name || "이름 확인 필요"}</strong>
          <small>{included ? title : "이번 실행에서 제외"}</small>
        </div>
        {onInclude && <label className={styles.include}>
          <input type="checkbox" aria-label={`사진 ${number} 포함`} checked={included}
            onChange={(event) => onInclude(event.target.checked)} />
          포함
        </label>}
      </div>
      {included && <>
        <SourcePhoto file={file} number={number} />
        <div className={styles.fields}>
          <label>학생 이름<input value={row.name} maxLength={100} autoComplete="off"
            onChange={(e) => onChange({ name: e.target.value, remove_enrollment_id: null })} /></label>
          {jsw && <label><input type="checkbox" checked={!!row.no_phone} onChange={e => onChange({
            no_phone: e.currentTarget.checked, student_phone: "", remove_enrollment_id: null,
          })} />학생 휴대폰 없음 · 학부모 번호로 연락</label>}
          {!row.no_phone && <label>학생 전화 {jsw ? "(필수)" : "(선택)"}<input type="tel" value={row.student_phone} autoComplete="off" maxLength={32}
            onChange={(e) => onChange({ student_phone: e.target.value.replace(/[\s-]/g, ""), remove_enrollment_id: null })} /></label>
          }
          <label>학부모 전화{jsw && !row.no_phone && " (선택)"}<input type="tel" value={row.parent_phone} autoComplete="off" maxLength={32}
            onChange={(e) => onChange({ parent_phone: e.target.value.replace(/[\s-]/g, ""), remove_enrollment_id: null })} /></label>
          <label>학교<input value={row.school} autoComplete="off" maxLength={255}
            onChange={(e) => onChange({ school: e.target.value })} /></label>
          <label>학교급<select value={row.school_type}
            onChange={(e) => onChange({ school_type: e.target.value as OpsPreviewRow["school_type"] })}>
            <option value="ELEMENTARY">초등</option><option value="MIDDLE">중등</option><option value="HIGH">고등</option>
          </select></label>
          <label>학년<input value={row.grade} autoComplete="off" maxLength={20}
            onChange={(e) => onChange({ grade: e.target.value })} /></label>
          {(enrolling || video || correcting) && <label>강의<select value={row.selected_lecture_id ?? ""}
            onChange={(e) => onChange({ selected_lecture_id: Number(e.target.value) || null, remove_enrollment_id: null })}>
            <option value="">강의 선택</option>
            {lectures.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>}
          {(video || row.session_order != null) && <label>회차<input type="number" min={1} max={500}
            value={row.session_order ?? ""}
            onChange={(e) => onChange({ session_order: e.target.value ? Number(e.target.value) : null })} /></label>}
          {correcting && <label className={styles.correction}>교정할 잘못된 수강<select value={row.remove_enrollment_id ?? ""}
            onChange={(e) => onChange({ remove_enrollment_id: Number(e.target.value) || null })}>
            <option value="">선택 필요</option>
            {row.correction_options.map(({ enrollment_id, lecture_title, impact }) =>
              <option key={enrollment_id} value={enrollment_id} disabled={!impact.can_remove}>
                {lecture_title} · 차시 {impact.session_enrollments} / 출결 {impact.removable_unset_attendances}
                {impact.can_remove ? "" : " · 자동 교정 불가"}
              </option>)}
          </select></label>}
        </div>
        {edited ? <p className={styles.note}>수정 내용을 다시 확인하면 현재 학생과 수강 정보를 대조합니다.</p> : <>
          <div className={styles.evidence}>
            <span>계정<strong>{match.account}</strong></span>
            <span>영상 출결<strong>{video ? "온라인 출석 · 모니터링" : "요청 없음"}</strong></span>
            <span>알림톡<strong>{notice}</strong></span>
          </div>
          {(enrolling || video) && <p className={styles.note}>
            수강 등록 · {lecture?.title || "강의 선택 필요"}
            {video && row.session_target && ` · ${row.session_target.label}`}
          </p>}
          {video && Boolean(row.video_targets?.length) && <p className={styles.note}>
            영상 권한 · {row.video_targets?.map((target) => target.title).join(" · ")}
          </p>}
          {row.profile_changes.length > 0 && <p className={styles.note}>
            변경 예정 · {row.profile_changes.map((field) => profileLabels[field] || "계정 정보").join(" · ")}
          </p>}
          {row.initial_password_required && <p className={styles.note}>비밀번호 방식은 확정 마지막 확인창에서 선택합니다.</p>}
          {correcting && correction?.impact.can_remove && <p className={styles.issue}>
            {correction.lecture_title} 수강과 차시 {correction.impact.session_enrollments}건, 미입력 출결 {correction.impact.removable_unset_attendances}건을 삭제합니다.
          </p>}
          {row.issues.map((issue, i) => <p className={issue.blocking ? styles.issue : styles.note} key={`${issue.code}-${i}`}>
            <AlertCircle size={ICON.sm} aria-hidden="true" />{issue.message}
          </p>)}
          {row.can_confirm && !row.issues.some((issue) => issue.blocking) && (
            <label className={styles.verify}>
              <input type="checkbox" checked={verified} onChange={(event) => onVerify(event.target.checked)} />
              사진 {number}의 이름과 학생·학부모 연락처를 대조했습니다
            </label>
          )}
        </>}
      </>}
    </article>
  );
}
