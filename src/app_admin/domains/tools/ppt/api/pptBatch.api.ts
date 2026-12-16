import api, { type ApiRequestConfig } from "@/shared/api/axios";
import type { PptSettings } from "./ppt.api";

export interface BatchFile {
  key: string;
  file: File;
  overrides: Partial<PptSettings>;
  token?: string;
}

export interface PptBatchItem {
  id: string;
  filename: string;
  status: "WAITING" | "RUNNING" | "DONE" | "FAILED" | "CANCELLED";
  slide_count?: number;
  mode?: string;
  attempt: number;
  can_retry: boolean;
}

export interface PptBatch {
  id: string;
  created_at: string;
  items: PptBatchItem[];
}

const base = "/tools/ppt/batches/";
const transferTimeout = 10 * 60 * 1000;

export async function uploadBatchFile(file: File, progress: (pct: number) => void, config: ApiRequestConfig) {
  const form = new FormData();
  form.append("pdf", file);
  const { data } = await api.post<{ token: string }>(base + "uploads/", form, {
    ...config,
    headers: { "Content-Type": "multipart/form-data" },
    timeout: transferTimeout,
    onUploadProgress: ({ loaded, total }) => { if (total) progress(Math.round(loaded * 100 / total)); },
  });
  if (!data.token) throw new Error("PDF 업로드를 확인하지 못했습니다.");
  return data.token;
}

export async function submitBatch(requestId: string, rows: BatchFile[], common: PptSettings, config: ApiRequestConfig) {
  const { data } = await api.post<PptBatch>(base, {
    request_id: requestId,
    items: rows.map(({ token, overrides }) => ({ token, settings: { ...common, ...overrides } })),
  }, config);
  if (!data.id || data.items?.length !== rows.length) throw new Error("일괄 작업 접수를 확인하지 못했습니다.");
  return data;
}

export async function listBatches(config: ApiRequestConfig, signal: AbortSignal) {
  const { data } = await api.get<{ batches: PptBatch[] }>(base, { ...config, signal });
  if (!Array.isArray(data.batches)) throw new Error("일괄 작업을 확인하지 못했습니다.");
  return data.batches;
}

function itemPath(batchId: string, item: PptBatchItem) {
  return base + encodeURIComponent(batchId) + "/items/" + encodeURIComponent(item.id) + "/";
}

export async function updateBatchItem(batchId: string, item: PptBatchItem, action: "cancel" | "retry", config: ApiRequestConfig) {
  const { data } = await api.post<PptBatch>(itemPath(batchId, item) + action + "/",
    action === "retry" ? { attempt: item.attempt } : {}, config);
  if (data.id !== batchId) throw new Error("일괄 작업을 확인하지 못했습니다.");
  return data;
}

export async function downloadBatchItem(batchId: string, item: PptBatchItem, config: ApiRequestConfig) {
  const { data } = await api.get<{ download_url: string; filename: string }>(
    itemPath(batchId, item) + "download/", config);
  if (!data.download_url || !data.filename) throw new Error("파일을 확인하지 못했습니다.");
  return data;
}

export async function downloadBatchZip(batchId: string, config: ApiRequestConfig) {
  const { data } = await api.get<Blob>(base + encodeURIComponent(batchId) + "/download/", {
    ...config, responseType: "blob", timeout: transferTimeout,
  });
  if (!data.size || data.type.includes("json")) throw new Error("ZIP 파일을 확인하지 못했습니다.");
  return data;
}
