import api from "@/shared/api/axios";
import type { paths } from "./generated/schema";
import type { DocumentOptions, PrintBoxes, WorkbookForm } from "./contracts/wrongNoteDocument";

const root = "/results/wrong-notes/forms/";
export const fetchWorkbookForms = async () => (await api.get<WorkbookForm[]>(root)).data;
export const archiveWorkbookForm = (id: number) => api.delete(root + id + "/");
type SampleQuery = paths["/api/v1/results/wrong-notes/forms/sample/"]["get"]["parameters"]["query"];
export async function downloadWorkbookSample() {
  const params = { variant: "blank" } satisfies SampleQuery;
  return (await api.get<Blob>(root + "sample/", { params, responseType: "blob" })).data;
}
export async function previewWorkbookFile(params: { batch_id: number } | { job_id: number }, signal: AbortSignal) {
  return (await api.get<Blob>(root + "preview/", { params, responseType: "blob", signal, timeout: 25000 })).data;
}
export async function saveWorkbookForm(name: string, settings: DocumentOptions | { boxes?: PrintBoxes }, file?: File) {
  if (!file) return (await api.post<WorkbookForm>(root, { name, settings })).data;
  const body = new FormData();
  body.set("name", name);
  body.set("settings", JSON.stringify(settings));
  body.set("file", file);
  return (await api.post<WorkbookForm>(root, body, { timeout: 30000 })).data;
}
