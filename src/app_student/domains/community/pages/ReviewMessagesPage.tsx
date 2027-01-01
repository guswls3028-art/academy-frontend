import { Link, Navigate } from "react-router";
import { useReviewChatAccess } from "@/shared/tenant/useReviewChatAccess";
import ReviewChat from "@/shared/ui/reviewChat/ReviewChat";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import styles from "./ReviewMessagesPage.module.css";

export default function ReviewMessagesPage() {
  const access = useReviewChatAccess();
  if (access.isLoading) return <p role="status">학원 정보를 확인하고 있습니다.</p>;
  if (access.error) return <p role="alert">학원 정보를 불러오지 못했습니다. <button onClick={() => void access.refetch()}>다시 시도</button></p>;
  if (!access.student || !access.user) {
    return <Navigate to="/student/dashboard" replace />;
  }
  return (
    <StudentPageShell title="메시지">
      <ReviewChat key={access.user.id} userId={access.user.id} staff={false} studentPolicy={access.studentPolicy} />
      <div className={styles.choices}>
        <section>
          <h2>상담</h2>
          <Link to="/student/community?tab=counsel" state={{ openCounselForm: true }}>상담 신청</Link>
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
