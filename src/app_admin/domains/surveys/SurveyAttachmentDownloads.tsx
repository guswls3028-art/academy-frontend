import type { SurveyRecipientRow } from "@/shared/api/surveys";
import AttachmentDownloads from "@/shared/ui/surveys/AttachmentDownloads";

export default function SurveyAttachmentDownloads({ surveyId, rows }: { surveyId: number; rows: SurveyRecipientRow[] }) {
  const files = rows.flatMap(row => (row.response?.attachments ?? []).map(file => ({
    ...file, studentName: row.student_name, studentId: row.student_id,
  })));
  return <AttachmentDownloads files={files} title="현재 목록의 첨부 묶음 받기"
    filename={`설문-${surveyId}-첨부-${rows[0]?.student_id}`} />;
}
