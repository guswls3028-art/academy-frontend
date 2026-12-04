import { Link, Navigate } from "react-router";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwonLayoutPreview } from "@/shared/tenant/jeongseongwonLayoutPreview";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import styles from "./ReviewMessagesPage.module.css";

export default function ReviewMessagesPage() {
  const { program } = useProgram();
  const { user } = useAuthContext();
  if (user?.tenantRole !== "student" || !isJeongseongwonLayoutPreview(window.location.hostname, program?.tenantCode)) {
    return <Navigate to="/student/dashboard" replace />;
  }
  return (
    <StudentPageShell title="메시지">
      <div className={styles.choices}>
        <section>
          <h2>선생님께 문의</h2>
          <p>교직원에게 수업이나 숙제에 대해 문의하고, 내 상담 내역에서 답변을 확인하세요.</p>
          <Link to="/student/community?tab=counsel" state={{ openCounselForm: true }}>메시지 작성</Link>
          <Link to="/student/community?tab=counsel">내 상담 내역</Link>
        </section>
        <section>
          <h2>학원 소식</h2>
          <Link to="/student/notices">공지사항</Link>
          <Link to="/student/community?tab=board">게시판</Link>
          <Link to="/student/notifications">내 알림</Link>
        </section>
      </div>
    </StudentPageShell>
  );
}
