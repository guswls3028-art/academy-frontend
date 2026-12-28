import { FiMessageSquare } from "react-icons/fi";
import { useJeongseongwonProgram } from "@/shared/program";
import styles from "./StudentCreateModal.module.css";

/* ── 첫 수강 계정 안내 알림톡 고정 안내 ── */

export default function WelcomeMessageNotice() {
  const jsw = useJeongseongwonProgram();
  return (
    <div className={styles.welcomeToggle} data-checked="true">
      <div className={styles.welcomeIcon} data-checked="true">
        <FiMessageSquare size={15} aria-hidden />
      </div>
      <div className={styles.welcomeContent}>
        <span className={styles.welcomeTitle} data-checked="true">
          첫 수강 확정 시 계정 안내 발송
        </span>
        <div className={styles.welcomeDescription}>
          {jsw ? "처음 수강할 때 학생에게 계정 안내를 보냅니다. 휴대폰이 없는 학생은 학부모 번호로 받습니다." : "학생 명부 등록만으로는 발송되지 않으며, 실제 강의의 수강생으로 처음 확정될 때 학생·학부모에게 알림톡이 발송됩니다."}
        </div>
      </div>
    </div>
  );
}
