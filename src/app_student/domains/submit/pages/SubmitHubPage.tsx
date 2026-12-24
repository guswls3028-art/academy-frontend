/**
 * 제출 허브 — 성적표 제출 / 과제 제출(동영상·사진) 선택
 */
import { Link } from "react-router";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import useAuth from "@/auth/hooks/useAuth";
import { studentSchoolReportPath } from "@/shared/product/schoolReports/period";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import { IconGrade, IconBoard, IconFolder, IconChevronRight } from "@student/shared/ui/icons/Icons";
import styles from "./SubmitHubPage.module.css";

const schoolReportLink = {
  topic: "submit-score",
  to: studentSchoolReportPath,
  title: "학교 성적표 직접 입력",
  description: "내신 점수를 입력하고 모의고사 성적표도 확인합니다.",
  badge: "점수 입력",
  tone: "score",
  Icon: IconGrade,
};

const homeworkLink = {
  topic: "submit-assignment",
  to: "/student/submit/assignment",
  title: "과제 제출",
  description: "풀이 사진·동영상이나 허용된 PDF를 올리고 제출한 파일을 봅니다.",
  badge: "동영상 / 사진",
  tone: "assignment",
  Icon: IconBoard,
};

const submitLinks = [
  {
    to: "/student/submit/wrong-notes",
    topic: "wrong-notes",
    title: "틀린 번호 제출",
    description: "시험이나 과제에서 틀린 번호를 골라 선생님께 보냅니다.",
    badge: "오답노트",
    tone: "assignment",
    Icon: IconBoard,
  },
  {
    to: "/student/surveys",
    topic: "surveys",
    title: "설문과 성적 취합",
    description: "선생님이 요청한 성적·시험 범위·설문에 답합니다.",
    badge: "응답 확인",
    tone: "score",
    Icon: IconBoard,
  },
  {
    to: "/student/submit/score",
    topic: "submit-score",
    title: "성적표 파일 제출",
    description: "이미지·PDF로 성적표를 제출합니다.",
    badge: "PDF / 이미지",
    tone: "score",
    Icon: IconGrade,
  },
  {
    to: "/student/inventory",
    topic: "inventory",
    title: "내 인벤토리",
    description: "제출한 파일을 확인하고 관리합니다.",
    badge: "자료함",
    tone: "inventory",
    Icon: IconFolder,
  },
];

export default function SubmitHubPage() {
  const { user } = useAuth();
  const links = [homeworkLink, ...(user?.tenantRole === "parent" ? [] : [schoolReportLink]), ...submitLinks];
  return (
    <StudentPageShell
      title="제출"
      description="성적표나 과제 파일을 제출하고 학습 현황에서 결과를 확인하세요."
      descriptionMode="help"
      actions={<Link className="stu-btn stu-btn--secondary" to="/student/grades?view=homework&homework_status=all">과제 확인 결과</Link>}
    >
      <div className={styles.stack}>
        {links.map(({ to, title, description, badge, tone, Icon, topic }) => (
          <div key={to} className={styles.row}>
            <Link
              to={to}
              className={`stu-panel stu-panel--pressable stu-panel--accent stu-panel--nav ${styles.card}`}
              data-tone={tone}
            >
              <div className={styles.iconWrap}>
                <Icon className={styles.icon} />
              </div>
              <div className={styles.content}>
                <div className={styles.topline}>
                  <div className={styles.title}>{title}</div>
                  <span className={styles.badge}>{badge}</span>
                </div>
                <div className={`stu-muted ${styles.description}`}>{description}</div>
              </div>
              <IconChevronRight className={`stu-chevron ${styles.chevron}`} />
            </Link>
            <FeatureHelp tone="student" topic={topic} title={`${title} 안내`} ariaLabel={`${title} 도움말`} />
          </div>
        ))}
      </div>
    </StudentPageShell>
  );
}
