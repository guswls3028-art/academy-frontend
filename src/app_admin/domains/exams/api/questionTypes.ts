import api from "@/shared/api/axios";
import { downloadBlob } from "@/shared/utils/safeDownload";

export type TypeFields = { subject: string; unit: string; name: string };
export type Definition = TypeFields & { id: number; usage_count: number };
export type Catalog = { version: string; items: Definition[] };
export type Link = { question_id: number; question_number: number; type_id: number | null };
export type Assignments = { version: string; questions: Link[] };
export type Preview = { version: string; can_apply: boolean; rows: (TypeFields & {
  row: number; status: "new" | "existing" | "duplicate" | "invalid"; reason: string;
})[] };
export type Tally = { correct: number; wrong: number; graded: number; rate: number | null };
type Report = {
  lecture_id: number; enrollment_id: number | null; unclassified_count: number;
  items: (TypeFields & { type_id: number; question_numbers: number[]; group: Tally; student: Tally | null })[];
};
const base = "/results/admin/question-types/";
const examPath = (examId: number) => `/results/admin/exams/${examId}/question-types/`;
export const definitionName = (row: TypeFields) => [row.subject, row.unit, row.name].filter(Boolean).join(" · ");

export async function readCatalog() {
  return (await api.get<Catalog>(base)).data;
}
export async function saveDefinition(values: TypeFields, version: string, id?: number) {
  return (id
    ? await api.patch<Catalog>(base + id + "/", { ...values, expected_version: version })
    : await api.post<Catalog>(base, values)).data;
}
export async function removeDefinition(id: number, version: string) {
  return (await api.delete<Catalog>(base + id + "/", { params: { expected_version: version } })).data;
}
export async function template() {
  const { data } = await api.get<Blob>(base + "template/", { responseType: "blob" });
  downloadBlob(data, "문항유형_등록.xlsx");
}
function upload(file: File) {
  const data = new FormData();
  data.append("file", file);
  return data;
}
export async function inspectTypes(file: File) {
  return (await api.post<Preview>(base + "preview/", upload(file))).data;
}
export async function importTypes(file: File, version: string) {
  const data = upload(file);
  data.append("version", version);
  return (await api.post<Catalog>(base + "import/", data)).data;
}
export async function readLinks(examId: number) {
  return (await api.get<Assignments>(examPath(examId))).data;
}
export async function saveLinks(examId: number, draft: Assignments) {
  return (await api.put<Assignments>(examPath(examId), {
    expected_version: draft.version,
    questions: draft.questions.map(({ question_id, type_id }) => ({ question_id, type_id })),
  })).data;
}
export async function typeReport(examId: number, lecture: number, enrollment: number | null) {
  const { data } = await api.get<Report>(examPath(examId) + "report/", {
    params: { lecture_id: lecture, enrollment_id: enrollment ?? undefined },
  });
  if (data.lecture_id !== lecture || data.enrollment_id !== enrollment) {
    throw new Error("조회한 강의 또는 학생이 바뀌었습니다. 다시 확인해 주세요.");
  }
  return data;
}
