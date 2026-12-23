import { Link, useLocation, useNavigate } from "react-router";
import { ChevronLeft } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import SchoolReportRoster from "@/shared/product/schoolReports/SchoolReportRoster";
import { schoolReportParams } from "@/shared/product/schoolReports/period";
import styles from "@/shared/product/schoolReports/Roster.module.css";

export default function SchoolReportCollectionPage() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <section className={styles.workspace} aria-label="성적표 취합">
      <header className={styles.heading}>
        <h2>성적표 취합</h2>
        <Link to="/workspace/students/surveys"><ChevronLeft size={ICON.sm} aria-hidden />설문 목록</Link>
      </header>
      <SchoolReportRoster onOpenStudent={({ id, period }) => {
        const search = new URLSearchParams({ tab: "school-report", ...schoolReportParams(period) });
        navigate(`/workspace/students/${id}?${search}`, { state: { backgroundLocation: location, modalStudentId: id } });
      }} />
    </section>
  );
}
