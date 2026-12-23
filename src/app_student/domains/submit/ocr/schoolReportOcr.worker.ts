// Each read has its own isolated, short-lived memory filesystem. Nothing is persisted.
type Engine = {
  FS: { writeFile(path: string, bytes: Uint8Array): void };
  TessBaseAPI: new () => {
    Init(path: null, languages: string, engine: number, config: string): number;
    SetImageFile(orientation: number, angle: number): number;
    SetPageSegMode(mode: number): void;
    SetSourceResolution(dpi: number): void;
    Recognize(monitor: null): number;
    GetTSVText(): string;
    End(): void;
  };
};
type Input = { image: ArrayBuffer; core: string; wasm: string; kor: string; eng: string };
const scope = self as unknown as {
  importScripts(url: string): void;
  TesseractCore(opts: { wasmBinary: Uint8Array }): Promise<Engine>;
  onmessage: (event: MessageEvent<Input>) => void;
  postMessage(data: { result?: string; failed?: boolean }): void;
};

function local(url: string) {
  const asset = new URL(url, self.location.href);
  if (asset.origin !== self.location.origin) throw new Error("Invalid asset");
  return asset;
}

async function bytes(url: string) {
  const response = await fetch(local(url), { redirect: "error" });
  if (!response.ok) throw new Error("Resource unavailable");
  const data = new Uint8Array(await response.arrayBuffer());
  if (data[0] !== 31 || data[1] !== 139) return data;
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

scope.onmessage = async ({ data }) => {
  try {
    const core = local(data.core);
    if (!/\/tesseract-core-lstm(?:-a1[\w-]+)?\.js$/.test(core.pathname)) throw new Error("Invalid engine");
    scope.importScripts(core.href);
    const [wasmBinary, kor, eng] = await Promise.all([bytes(data.wasm), bytes(data.kor), bytes(data.eng)]);
    const engine = await scope.TesseractCore({ wasmBinary });
    engine.FS.writeFile("/kor.traineddata", kor);
    engine.FS.writeFile("/eng.traineddata", eng);
    engine.FS.writeFile("/input", new Uint8Array(data.image));
    engine.FS.writeFile("/config", new TextEncoder().encode("user_defined_dpi 300\n"));
    const api = new engine.TessBaseAPI();
    try {
      if (api.Init(null, "kor+eng", 1, "/config") !== 0) throw new Error("Language unavailable");
      api.SetPageSegMode(6);
      if (api.SetImageFile(1, 0) !== 0) throw new Error("Invalid image");
      api.SetSourceResolution(300);
      if (api.Recognize(null) !== 0) throw new Error("Recognition failed");
      scope.postMessage({ result: api.GetTSVText() });
    } finally {
      api.End();
    }
  } catch {
    scope.postMessage({ failed: true });
  }
};
