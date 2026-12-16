import { useState } from "react";
import { Link } from "react-router";
import type { SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import SchoolReportRoster from "@/shared/product/schoolReports/SchoolReportRoster";
import { schoolReportParams } from "@/shared/product/schoolReports/period";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import SchoolReportStudentPanel from "./SchoolReportStudentPanel";
import styles from "./SchoolReportCollection.module.css";

export default function SchoolReportCollection() {
  const [student, setStudent] = useState<{ id: number; name: string; period: SchoolReportPeriod } | null>(null);
  return (
    <>
      <SchoolReportRoster mobile onOpenStudent={setStudent} />
      <BottomSheet open={student != null} onClose={() => setStudent(null)} title={student?.name ?? "학생 성적표"}>
        {student && (
          <div className={styles.sheet}>
            <SchoolReportStudentPanel studentId={student.id} period={student.period} />
            <Link to={`/workspace/mobile/students/${student.id}?${new URLSearchParams({ tab: "school-report", ...schoolReportParams(student.period) })}`}>
              학생 상세에서 보기
            </Link>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
