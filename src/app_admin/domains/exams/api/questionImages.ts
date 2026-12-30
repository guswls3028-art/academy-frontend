import api from "@/shared/api/axios";

export type ImageKind = "problem" | "explanation";
export type ImageRow = {
  id: number;
  number: number;
  page_index: number;
  explanation_page_index?: number | null;
  image_version: string;
  problem_image_url: string;
  explanation_image_url: string;
};
type Images = {
  status: string;
  sources: ImageKind[];
  explanation_uses_problem_source?: boolean;
  can_add?: boolean;
  items: ImageRow[];
};

const path = (examId: number) => `/exams/${examId}/question-images/`;

export async function getQuestionImages(examId: number) {
  return (await api.get<Images>(path(examId))).data;
}

export async function getImageFile(
  examId: number, row: ImageRow | undefined, kind: ImageKind, source: "current" | "original" | "attachment",
) {
  const response = await api.get<Blob>(path(examId), {
    params: { id: row?.id, image_version: row?.image_version, kind, source },
    responseType: "blob",
  });
  const pdf = response.data.type.includes("pdf") || (await response.data.slice(0, 5).text()) === "%PDF-";
  return new File([response.data], pdf ? "원본.pdf" : "이미지", { type: pdf ? "application/pdf" : response.data.type });
}

export async function saveQuestionImage(
  examId: number, row: ImageRow | undefined, number: number, kind: ImageKind, file: File,
) {
  const form = new FormData();
  form.set("kind", kind);
  form.set("file", file);
  form.set("number", String(number));
  if (row) {
    form.set("id", String(row.id));
    form.set("image_version", row.image_version);
  }
  const response = await api.post<{ id: number; number: number; status: string }>(
    path(examId), form, { headers: { "Content-Type": "multipart/form-data" } },
  );
  return response.data;
}
