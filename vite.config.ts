import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import tailwindcss from "@tailwindcss/vite";
import legacy from "@vitejs/plugin-legacy";
import { legacyCssPlugin } from "./scripts/legacy-css.mjs";
import { legacyModuleSemanticsPlugin } from "./scripts/legacy-module-semantics.mjs";
import path from "path";
import { assetAccessPlugin, startupChunk } from "./scripts/asset-access.mjs";

function versionJsonPlugin(buildVersion: string) {
  return {
    name: "version-json",
    apply: "build" as const,
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ version: buildVersion }),
      });
    },
  };
}

function resolveBuildVersion(): string {
  // GitHub Actions and Cloudflare Pages can both build the same main commit.
  // A wall-clock version makes those otherwise identical builds produce
  // different entry/lazy chunk hashes, so whichever deployment finishes last
  // can invalidate the other one's assets. Platform commit identifiers take
  // precedence so a stale dashboard override cannot break this invariant.
  for (const candidate of [
    process.env.CF_PAGES_COMMIT_SHA,
    process.env.GITHUB_SHA,
    process.env.VITE_BUILD_VERSION,
  ]) {
    const value = candidate?.trim();
    if (value) return value;
  }
  return Date.now().toString();
}

const buildVersion = resolveBuildVersion();

export default defineConfig(({ mode }) => {
  const runtimeEnv = loadEnv(mode, process.cwd(), "");
  const devProxyTarget = (
    process.env.VITE_DEV_PROXY_TARGET ||
    runtimeEnv.VITE_DEV_PROXY_TARGET ||
    "http://localhost:8000"
  ).trim();
  const devHost = (
    process.env.VITE_DEV_HOST ||
    runtimeEnv.VITE_DEV_HOST ||
    "127.0.0.1"
  ).trim();

  return {
  define: {
    // Keep the historical global name while using a deterministic build ID.
    __BUILD_TIMESTAMP__: JSON.stringify(buildVersion),
  },

  plugins: [
    react(),
    tailwindcss(),
    legacyCssPlugin(buildVersion),
    legacy({
      targets: ["ios >= 10.3", "chrome >= 64", "firefox >= 60", "samsung >= 8"],
      modernPolyfills: ["es.array.at", "es.array.find-last", "es.object.has-own", "es.promise.with-resolvers"],
      additionalLegacyPolyfills: [path.resolve(process.cwd(), "src/shared/browser/legacyPolyfills.ts")],
    }),
    legacyModuleSemanticsPlugin(),
    versionJsonPlugin(buildVersion),
    assetAccessPlugin(),
  ],

  server: {
    // Loopback is the safe default. A deliberate VITE_DEV_HOST override is
    // required for LAN binding; Cloudflare Tunnel can connect to loopback.
    host: devHost,
    port: 5174, // run-dev-single.ps1 / Academy Local Dev 와 동일 포트
    strictPort: true, // 5174 사용 중이면 다른 포트로 넘어가지 않고 에러 (중복 실행 방지)
    allowedHosts: [
      "dev-web.hakwonplus.com", // 🔥 Cloudflare 고정 도메인
    ],
    // 로컬 개발 시 API를 백엔드(academy)로 프록시. 백엔드가 먼저 localhost:8000 에서 기동되어 있어야 함.
    proxy: {
      "/api": {
        target: devProxyTarget,
        changeOrigin: true,
      },
    },
  },

  build: {
    // plugin-legacy owns modern/legacy syntax targets and conditionally loads
    // the SystemJS bundle on older Safari, Chrome and Samsung Internet.
    rolldownOptions: {
      output: {
        assetFileNames: "assets/[name]-a1[hash][extname]",
        entryFileNames: "assets/[name]-a1[hash].js",
        chunkFileNames: "assets/[name]-a1[hash].js",
        codeSplitting: {
          groups: [
            {
              name: startupChunk,
              debugName: "role-startup",
              includeDependenciesRecursively: false,
              priority: 30,
            },
            {
              name: "vendor-core",
              test: (id) => {
                const normalized = id.replace(/\\/g, "/");
                return (
                  normalized.includes("/node_modules/react/") ||
                  normalized.includes("/node_modules/react-dom/") ||
                  normalized.includes("/node_modules/react-router/") ||
                  normalized.includes("/node_modules/scheduler/") ||
                  normalized.includes("react/jsx") ||
                  // Keep the shared dynamic import helper out of lazy jsPDF chunks.
                  normalized === "\0vite/preload-helper.js" ||
                  // Shared transform helpers must not make Query load PDF.js.
                  normalized.startsWith("\0@oxc-project+runtime@")
                );
              },
              priority: 50,
            },
            {
              name: "vendor-icons",
              test: (id) => {
                const normalized = id.replace(/\\/g, "/");
                return (
                  normalized.includes("@ant-design/icons") ||
                  normalized.includes("lucide-react") ||
                  normalized.includes("react-icons")
                );
              },
              priority: 45,
            },
            {
              name: "vendor-heic-csp",
              test: (id) => id.replace(/\\/g, "/").includes("/heic-to/"),
              priority: 40,
            },
            {
              name: "vendor-heic",
              test: (id) => id.replace(/\\/g, "/").includes("heic2any"),
              priority: 40,
            },
            {
              name: "vendor-excel",
              test: (id) => id.replace(/\\/g, "/").includes("/exceljs/"),
              priority: 40,
            },
            {
              name(id) {
                const normalized = id.replace(/\\/g, "/");
                if (normalized.endsWith(".css")) return null;
                if (normalized.includes("node_modules")) {
                  // Keep the modal controls and score table independent of their library chunks.
                  if (normalized.includes("/resize-observer-polyfill/")) return "vendor-resize-observer";
                  if (/\/@rc-component\/(form|async-validator|trigger)\//.test(normalized)) return "vendor-rc-controls";
                  if (normalized.includes("@tanstack/react-query")) return "vendor-query";
                  if (normalized.includes("recharts") || normalized.includes("/d3-")) return "vendor-charts";
                  if (normalized.includes("pdfjs-dist")) return "vendor-pdfjs";
                  if (normalized.includes("pdf-lib")) return "vendor-pdf-lib";
                  if (normalized.includes("/html2canvas/")) return "vendor-html-canvas";
                  if (normalized.includes("/jspdf/")) return "vendor-pdf-generate";
                  if (normalized.includes("hls.js")) return "vendor-hls";
                  if (
                    normalized.includes("@tiptap/") ||
                    normalized.includes("/prosemirror-") ||
                    normalized.includes("dompurify")
                  ) return "vendor-editor";
                  if (normalized.includes("@sentry/")) return "vendor-observability";
                  if (normalized.includes("axios") || normalized.includes("dayjs")) return "vendor-utils";
                }
                // 테넌트 레지스트리: 앱 초기화 시 hostname→tenant 매핑 필수 — 메인 entry와 동일 청크
                if (normalized.includes("/src/shared/tenant/")) return "index";
                return null;
              },
              priority: 20,
            },
          ],
        },
      },
    },
    // HEIC conversion is a lazy, user-triggered vendor chunk; keep warnings focused on unexpected route bundles.
    chunkSizeWarningLimit: 1400,
  },

  worker: {
    // Worker bundles bypass the main page's legacy plugin. Set the bundler target
    // so its final minifier cannot reintroduce optional chaining either.
    rolldownOptions: {
      transform: { target: "safari10.1" },
      // Match the main graph so a worker's default WASM URL and the caller's
      // explicit URL share the same content-addressed file and access policy.
      output: {
        entryFileNames: "assets/[name]-a1[hash].js",
        assetFileNames: "assets/[name]-a1[hash][extname]",
      },
    },
  },

  resolve: {
    alias: {
      // The pinned CSP decoder lets our own worker be terminated on cancellation.
      // heic-to's public converter hides a shared worker and cannot cancel it.
      "@homework-heic-decoder": path.resolve(process.cwd(), "node_modules/heic-to/src/lib/libheif-without-unsafe-eval.js"),
      "@": path.resolve(process.cwd(), "src"),
      "@admin": path.resolve(process.cwd(), "src/app_admin"),
      "@student": path.resolve(process.cwd(), "src/app_student"),
      "@dev": path.resolve(process.cwd(), "src/app_dev"),
      "@promo": path.resolve(process.cwd(), "src/app_promo"),
      "@teacher": path.resolve(process.cwd(), "src/app_teacher"),
    },
    dedupe: ["react", "react-dom"],
  },

  optimizeDeps: {
    // Scan lazy route modules up front so cold E2E runs cannot trigger a
    // mid-test dependency re-bundle and full-page reload.
    entries: ["index.html", "e2e-*-harness.html", "src/**/*.{ts,tsx}"],
    include: ["react", "react-dom"],
  },
  };
});
