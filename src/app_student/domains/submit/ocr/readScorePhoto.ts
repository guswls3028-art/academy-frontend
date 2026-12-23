import core from "tesseract.js-core/tesseract-core-lstm.js?url";
import wasm from "tesseract.js-core/tesseract-core-lstm.wasm?url";
import kor from "@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz?url";
import eng from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import { getLocalAsset } from "@/shared/api/getLocalAsset";
import { scoreProposals } from "./scoreProposals";

async function assetBytes(path: string, signal: AbortSignal) {
  const response = await getLocalAsset(path, { signal });
  if (!response.ok) throw new Error("Resource unavailable");
  return response.arrayBuffer();
}

function scale(width: number, height: number) {
  return Math.min(2, 2200 / Math.max(width, height), Math.sqrt(3_200_000 / (width * height)));
}

async function pageImage(file: File, pageNumber: number, signal: AbortSignal) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Drawing unavailable");
  try {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      const { openLocalPdf } = await import("@/shared/ui/assessment/manualPdfCrop");
      const doc = await openLocalPdf(file);
      try {
        if (pageNumber > doc.numPages) throw new RangeError("Page missing");
        const page = await doc.getPage(pageNumber);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: scale(size.width, size.height) });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        if (signal.aborted) throw new Error("Stopped");
        const task = page.render({ canvas, canvasContext: context, viewport });
        const cancel = () => task.cancel();
        signal.addEventListener("abort", cancel, { once: true });
        try { await task.promise; } finally { signal.removeEventListener("abort", cancel); }
      } finally { await doc.loadingTask.destroy(); }
    } else {
      const image = new Image();
      const url = URL.createObjectURL(file);
      try {
        image.src = url;
        await image.decode();
        if (signal.aborted) throw new Error("Stopped");
        const factor = scale(image.naturalWidth, image.naturalHeight);
        canvas.width = Math.ceil(image.naturalWidth * factor);
        canvas.height = Math.ceil(image.naturalHeight * factor);
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      } finally { URL.revokeObjectURL(url); }
    }
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error("Empty page")), "image/png"));
    return await png.arrayBuffer();
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function readScorePhoto(file: File, pageNumber: number, signal: AbortSignal) {
  const image = await pageImage(file, pageNumber, signal);
  if (signal.aborted) throw new Error("Stopped");
  const [binary, korean, english] = await Promise.all([
    assetBytes(wasm, signal), assetBytes(kor, signal), assetBytes(eng, signal),
  ]);
  if (signal.aborted) throw new Error("Stopped");
  const worker = new Worker(new URL("./schoolReportOcr.worker.ts", import.meta.url));
  const stop = () => worker.terminate();
  try {
    const result = await new Promise<string>((resolve, reject) => {
      signal.addEventListener("abort", () => { stop(); reject(new Error("Stopped")); }, { once: true });
      worker.onerror = () => reject(new Error("Recognition unavailable"));
      worker.onmessage = ({ data }) => typeof data?.result === "string" ? resolve(data.result) : reject(new Error("Recognition failed"));
      worker.postMessage({ image, core, wasm: binary, kor: korean, eng: english }, [image, binary, korean, english]);
    });
    return scoreProposals(result);
  } finally { stop(); }
}
