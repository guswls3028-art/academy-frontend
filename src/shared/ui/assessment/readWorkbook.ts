import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { openLocalPdf } from "./manualPdfCrop";

export type PageImage = { picture: Blob; count: number; file: File; marked?: boolean };

export function readWorkbook(file: File, page: number, signal: AbortSignal, detectMarks = false): Promise<PageImage> {
  if (file.name.toLowerCase().endsWith(".pdf")) return readPdf(file, page, signal);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./workbookHangul.worker.ts", import.meta.url), { type: "module" });
    const timeout = window.setTimeout(fail, 30000);
    function stop() {
      window.clearTimeout(timeout);
      worker.terminate();
      signal.removeEventListener("abort", fail);
    }
    function fail() {
      stop();
      reject(new Error("한글 파일을 읽지 못했습니다. 암호를 해제하고 HWPX로 다시 저장해 주세요."));
    }
    if (signal.aborted) return fail();
    signal.addEventListener("abort", fail, { once: true });
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (data.error || !data.svg) return fail();
      stop();
      // The SVG is an isolated image resource. Never mount document markup in the app.
      const picture = new Blob([data.svg], { type: "image/svg+xml" });
      const original = data.output ? new File([data.output], file.name + "x", { type: "application/vnd.hancom.hwpx" }) : file;
      resolve({ picture, count: data.count, file: original, marked: data.marked });
    };
    worker.postMessage({ file, page, wasmUrl, detectMarks, convert: /\.hwp$/i.test(file.name) });
  });
}

async function readPdf(file: File, n: number, signal: AbortSignal): Promise<PageImage> {
  const doc = await openLocalPdf(file);
  const stop = () => { void doc.loadingTask.destroy(); };
  signal.addEventListener("abort", stop, { once: true });
  try {
    if (signal.aborted) throw new Error();
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2.5, 1600 / Math.max(base.width, base.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const picture = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => b ? resolve(b) : reject(new Error()), "image/png"));
    return { picture, count: doc.numPages, file };
  } finally {
    signal.removeEventListener("abort", stop);
    await doc.loadingTask.destroy();
  }
}
