import api from "@/shared/api/axios";
import { defaultVideoPresentation, videoApiBase as base, type ManagedVideo, type VideoContent, type VideoPage, type VideoPresentation, type VideoShowcase, type VideoSource } from "./publicVideos";

export const videoStatuses = { draft: "임시저장", published: "공개 중", unpublished: "비공개" };

export async function resolveVideo(url: string) { return (await api.post<VideoSource & { format: VideoContent["format"] }>(`${base}resolve/`, { url })).data; }
export async function listManagedVideos(page = 1) { return (await api.get<VideoPage<ManagedVideo>>(`${base}manage/`, { params: { page } })).data; }
export async function getManagedVideo(id: string) { return (await api.get<ManagedVideo>(`${base}manage/${id}/`)).data; }
export async function getManagedShowcase() { return { ...defaultVideoPresentation, ...(await api.get<VideoShowcase>(`${base}manage/showcase/`)).data }; }
export async function saveVideoPresentation(showcase: VideoShowcase, content: VideoPresentation) {
  return (await api.patch<VideoShowcase>(`${base}manage/showcase/`, { expected_revision: showcase.revision, ...content })).data;
}
export async function deleteVideo(row: ManagedVideo, showcase: VideoShowcase) {
  await api.delete(`${base}manage/${row.id}/`, { params: { expected_revision: row.revision, expected_showcase_revision: showcase.revision } });
}
export async function createVideo(url: string, request_id: string, draft_content: VideoContent) { return (await api.post<ManagedVideo>(`${base}manage/`, { url, request_id, draft_content })).data; }
export async function saveVideo(row: ManagedVideo, draft_content: VideoContent) { return (await api.patch<ManagedVideo>(`${base}manage/${row.id}/`, { expected_revision: row.revision, draft_content })).data; }
export async function publishVideo(row: ManagedVideo, showcase: VideoShowcase, set_as_hero: boolean, action: "publish" | "unpublish" = "publish") {
  return (await api.post<{ video: ManagedVideo; showcase_revision: number }>(`${base}manage/${row.id}/${action}/`, {
    expected_revision: row.revision, expected_showcase_revision: showcase.revision, set_as_hero,
  }, action === "publish" ? { timeout: 45_000 } : undefined)).data;
}
