import init, { HwpDocument } from "@rhwp/core";

type Request = { wasmUrl: string; file: File; page: number; convert: boolean };

// A one-shot worker keeps uploaded document parsing off the UI thread.
self.onmessage = async ({ data: { file, page, convert, wasmUrl } }: MessageEvent<Request>) => {
  let doc: HwpDocument | undefined;
  try {
    await init({ module_or_path: wasmUrl });
    doc = new HwpDocument(new Uint8Array(await file.arrayBuffer()));
    let output: Uint8Array | undefined;
    if (convert) {
      output = doc.exportHwpx();
      doc.free();
      doc = undefined;
      doc = new HwpDocument(output);
    }
    const count = doc.pageCount();
    if (page < 1 || page > count) throw new Error();
    const svg = doc.renderPageSvg(page - 1);
    if (svg.length > 24 * 1024 * 1024) throw new Error();
    self.postMessage({ count, svg, output });
  } catch {
    self.postMessage({ error: true });
  } finally {
    doc?.free();
  }
};
