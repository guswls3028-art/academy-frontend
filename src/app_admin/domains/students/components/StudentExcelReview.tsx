import { FiCheckCircle, FiInfo, FiSmartphone, FiUsers } from "react-icons/fi";
import ExcelRowIssues from "@/shared/ui/excel/ExcelRowIssues";
import type { ParseStudentExcelResult } from "../excel/studentExcel";
import styles from "./StudentCreateModal.module.css";

export function StudentExcelReview({ parsedExcel }: { parsedExcel: ParseStudentExcelResult }) {
  const excelRowCount = parsedExcel.rows.length;
  const excelIssues = parsedExcel.issues ?? [];
  const excelStudentPhoneCount = parsedExcel.rows.filter(row => !row.usesIdentifier && /^010[0-9]{8}$/.test(row.studentPhone)).length;
  const identifierCount = excelRowCount - excelStudentPhoneCount;

  return (
    <div
      className={styles.fileReview}
      data-tone={excelIssues.length ? "warning" : "ready"}
      role="region"
      aria-label="엑셀 파일 확인 결과"
      aria-live="polite"
    >
      <div className={styles.fileReviewHeading}>
        {excelIssues.length ? <FiInfo aria-hidden /> : <FiCheckCircle aria-hidden />}
        <strong>{excelIssues.length ? "확인 필요한 행이 있습니다" : "파일을 읽었습니다"}</strong>
        <span>{excelIssues.length ? `정상 ${excelRowCount}명 · 입력 확인 ${excelIssues.length}명` : "등록 전에 아래 인원을 확인해 주세요."}</span>
      </div>
      <p className="break-all text-sm">명단 시트 · {parsedExcel.worksheetName}</p>
      <div className={styles.fileMetrics}>
        <div className={styles.fileMetric}>
          <FiUsers aria-hidden />
          <span>읽은 학생</span>
          <strong>{excelRowCount + excelIssues.length}명</strong>
        </div>
        <div className={styles.fileMetric}>
          <FiSmartphone aria-hidden />
          <span>학생 전화번호 있음</span>
          <strong>{excelStudentPhoneCount}명</strong>
        </div>
        <div
          className={styles.fileMetric}
          data-tone={identifierCount > 0 ? "notice" : "neutral"}
        >
          <FiInfo aria-hidden />
          <span>없음·식별번호 사용</span>
          <strong>{identifierCount}명</strong>
        </div>
      </div>
      {excelIssues.length > 0 ? (
        <div className={styles.phoneCoverageNotice} data-tone="warning" role="alert">
          <strong>입력 확인 필요 {excelIssues.length}명</strong>
          <p>{excelRowCount > 0
            ? `아래 행은 등록되지 않습니다. 파일을 수정해 다시 선택하거나 정상 ${excelRowCount}명만 먼저 등록할 수 있습니다.`
            : "등록 가능한 행이 없습니다. 아래 오류를 수정한 뒤 파일을 다시 선택해 주세요."}</p>
          <ExcelRowIssues issues={excelIssues} />
        </div>
      ) : null}
      {identifierCount > 0 ? (
        <div
          className={styles.phoneCoverageNotice}
          data-tone="ready"
        >
          {identifierCount}명도 자동 아이디를 받아 함께 등록됩니다.
        </div>
      ) : null}
    </div>
  );
}
