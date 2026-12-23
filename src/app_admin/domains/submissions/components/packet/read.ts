import QrScanner from "qr-scanner";
import { PDFDocument, PageSizes } from "pdf-lib";
import { openLocalPdf } from "@/shared/ui/assessment/manualPdfCrop";
import { parseMarker, registerPacket, type Part } from "./group";

const width = 2339;
const height = 1654;

async function readQr(canvas: HTMLCanvasElement) {
  try {
    const result = await QrScanner.scanImage(canvas, {
      scanRegion: { x: 12, y: 82, width: 370, height: 395, downScaledWidth: 370, downScaledHeight: 395 },
      returnDetailedScanResult: true,
    });
    return parseMarker(result.data);
  } catch { return null; }
}

async function readPage(page: HTMLCanvasElement, name: string, key: string): Promise<Part> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("스캔을 그릴 메모리가 부족합니다. 파일을 나눠 주세요.");
  const landscape = page.width > page.height;
  let marker = null;
  for (const angle of landscape ? [0, 180] : [90, -90]) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(angle * Math.PI / 180);
    const [w, h] = landscape ? [width, height] : [height, width];
    ctx.drawImage(page, -w / 2, -h / 2, w, h);
    ctx.restore();
    marker = await readQr(canvas);
    if (marker) break;
  }
  const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("스캔을 읽지 못했습니다.")), "image/jpeg", 0.94,
  ));
  canvas.width = canvas.height = 0;
  return { name, key, marker, jpeg };
}

export async function readPacketScan(file: File, remaining: number, prefix: string, signal: AbortSignal,
  progress: (page: number, count: number) => void) {
  if (file.size > 80 * 1024 * 1024) throw new Error("한 번에 80MB 이하의 스캔 PDF를 선택해 주세요.");
  const pdf = await openLocalPdf(file);
  const parts: Part[] = [];
  try {
    if (pdf.numPages > remaining) throw new Error("한 번에 최대 60쪽입니다. 먼저 완성된 묶음을 등록 목록에 추가하세요.");
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted();
      progress(i, pdf.numPages);
      const page = await pdf.getPage(i);
      const view = page.getViewport({ scale: 1 });
      const ratio = Math.max(view.width, view.height) / Math.min(view.width, view.height);
      if (!Number.isFinite(ratio) || ratio < 1.25 || ratio > 1.58) {
        throw new Error(i + "쪽이 A4 비율이 아닙니다. 가장자리를 포함해 다시 스캔해 주세요.");
      }
      const viewport = page.getViewport({ scale: width / Math.max(view.width, view.height) });
      const source = document.createElement("canvas");
      source.width = Math.floor(viewport.width);
      source.height = Math.floor(viewport.height);
      const context = source.getContext("2d");
      if (!context) throw new Error("스캔 화면을 만들 수 없습니다.");
      await page.render({ canvas: source, canvasContext: context, viewport }).promise;
      parts.push(await readPage(source, file.name + " · " + i + "쪽", prefix + "-" + i));
      source.width = source.height = 0;
      page.cleanup();
      if (parts.reduce((bytes, part) => bytes + part.jpeg.size, 0) > 100 * 1024 * 1024) {
        throw new Error("이미지 용량이 큽니다. 스캔 PDF를 나눠서 선택하세요.");
      }
    }
    return parts;
  } finally { await pdf.loadingTask.destroy(); }
}

export async function assemblePacket(pages: Part[]) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const item of pages) {
    const [h, w] = PageSizes.A4;
    const image = await pdf.embedJpg(await item.jpeg.arrayBuffer());
    pdf.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  const first = pages[0].marker!;
  const bytes = await pdf.save({ useObjectStreams: false });
  if (bytes.length > 10 * 1024 * 1024) throw new Error("묶음이 10MB를 초과했습니다. 스캔 품질을 조절해 다시 선택하세요.");
  return registerPacket(new File([new Uint8Array(bytes)], "묶음-" + first.id + ".pdf", { type: "application/pdf" }), first);
}
