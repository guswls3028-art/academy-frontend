import api from "@/shared/api/axios";
import { resourceApiBase as base, type ResourceFile, type ResourcePost, type ResourceReader, type ResourceWrite } from "./publicResources";

export async function prepareResourceReader(id: string): Promise<ResourceReader> {
  return (await api.post<ResourceReader>(`/landing-public/resource-files/${id}/reader/`)).data;
}

export async function uploadResource(file: File, onProgress?: (percent: number) => void): Promise<ResourceFile> {
  const form = new FormData(); form.append("file", file);
  return (await api.post<ResourceFile>("/landing-public/uploads/resource/", form, { timeout: 120_000, onUploadProgress: (event) => { if (event.total) onProgress?.(Math.round(event.loaded * 100 / event.total)); } })).data;
}
export async function discardResourceFile(id: string): Promise<void> {
  try { await api.delete(`/landing-public/resource-files/${id}/`); }
  catch (error) {
    // A lost delete response, or an already-published upload, leaves no pending
    // object available for cleanup. Never attempt to remove an attached original.
    if ((error as { response?: { status?: number } })?.response?.status !== 404) throw error;
  }
}

export async function saveResource(data: ResourceWrite, id?: string): Promise<ResourcePost> {
  return (id ? await api.patch<ResourcePost>(`${base}${id}/`, data) : await api.post<ResourcePost>(base, data)).data;
}
export async function deleteResource(id: number): Promise<void> {
  try { await api.delete(`${base}${id}/`); }
  catch (error) {
    // The original DELETE may have completed before its response was lost.
    if ((error as { response?: { status?: number } })?.response?.status !== 404) throw error;
  }
}
