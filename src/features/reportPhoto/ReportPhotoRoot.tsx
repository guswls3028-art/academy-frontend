import { lazy, Suspense } from "react";

const ReportPhotoPage = lazy(() => import("./ReportPhotoPage"));

export default function ReportPhotoRoot() {
  return <Suspense fallback={<p role="status">성적표 제출 화면을 여는 중…</p>}>
    <ReportPhotoPage />
  </Suspense>;
}
