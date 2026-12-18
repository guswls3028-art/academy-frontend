import api, { type ApiRequestConfig } from "@/shared/api/axios";

export type ResourceCategory = "matchup" | "analysis" | "press";
export const resourceLabels = { matchup: "매치업", analysis: "분석자료", press: "언론보도" } as const;
export type ReaderStatus = "unprepared" | "pending" | "ready" | "failed" | "unsupported";
export interface ResourceFile { id: string; filename: string; extension: string; size: number; reader_status: ReaderStatus }
export type ReaderBlock = { kind: "paragraph"; text: string } | { kind: "image"; url: string; width: number; height: number; text?: string };
export function hasPageImages(blocks?: ReaderBlock[], pages?: number): blocks is Extract<ReaderBlock, { kind: "image" }>[] {
  return typeof pages === "number" && !!blocks?.length && blocks.length === pages && pages <= 100 && blocks.every((block) =>
    block.kind === "image" && !!block.url && Number.isFinite(block.width) && block.width > 0
    && Number.isFinite(block.height) && block.height > 0 && Number.isFinite(block.height / block.width));
}
export interface ResourceReader { status: ReaderStatus; message?: string; mode?: "article" | "pages"; blocks?: ReaderBlock[]; pdf_url?: string; pages?: number }
export async function readResourceFile(id: string, preview = false): Promise<ResourceReader> {
  return (await api.get<ResourceReader>(`/landing-public/resource-files/${id}/reader/`, { skipAuth: !preview } as ApiRequestConfig)).data;
}
export interface ResourcePost {
  article_url?: string | null;
  id: number; category: ResourceCategory; title: string; content: string;
  author_display_name: string; created_at: string; updated_at: string; files: ResourceFile[];
}
export interface ResourceWrite {
  article_url?: string;
  request_id?: string; expected_updated_at?: string; title: string; category: ResourceCategory; content: string; file_ids: string[];
}
export interface ResourcePage { count: number; results: ResourcePost[]; next: string | null }
export const resourceApiBase = "/landing-public/resources/";

export async function listResources(category?: ResourceCategory, page = 1): Promise<ResourcePage> {
  const { data } = await api.get<ResourcePage | ResourcePost[]>(resourceApiBase, { params: { category, page }, skipAuth: true } as ApiRequestConfig);
  return Array.isArray(data) ? { count: data.length, results: data, next: null } : data;
}
export async function getResource(id: string): Promise<ResourcePost> {
  return (await api.get<ResourcePost>(`${resourceApiBase}${id}/`, { skipAuth: true } as ApiRequestConfig)).data;
}
export async function resourceCapability(): Promise<boolean> {
  return (await api.get<{ can_publish: boolean }>(`${resourceApiBase}capabilities/`)).data.can_publish;
}
export async function resourceFileLink(id: string): Promise<string> {
  return (await api.get<{ url: string }>(`/landing-public/resource-files/${id}/`, { skipAuth: true } as ApiRequestConfig)).data.url;
}
export function resourceError(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (typeof data === "object" && data !== null) {
    if ("detail" in data && typeof data.detail === "string") return data.detail;
    const values = Object.values(data).flat().filter((value): value is string => typeof value === "string");
    if (values.length) return values.slice(0, 3).join(" ");
  }
  return fallback;
}
export function resourceSize(size: number): string {
  return size < 1024 * 1024 ? `${Math.max(1, Math.ceil(size / 1024))}KB` : `${(size / (1024 * 1024)).toFixed(1)}MB`;
}
