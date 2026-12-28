import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "./fixtures/strictTest";
import { onRequestGet } from "../functions/[[path]].ts";
import {
  getTenantCodeFromHostname,
  getTenantDefByHostname,
  getTenantHeaderCssVars,
} from "../src/shared/tenant";

function manifestRequest(host: string, pathname: string) {
  return onRequestGet({
    request: new Request(`https://${host}${pathname}`),
    env: {
      ASSETS: {
        fetch: async () => new Response("not used", { status: 404 }),
      },
    },
  } as never);
}

function documentRequest(host: string, pathname: string) {
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  return onRequestGet({
    request: new Request(`https://${host}${pathname}`),
    env: {
      ASSETS: {
        fetch: async () => new Response(html, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
      },
    },
  } as never);
}

test("AI training preferences keep app paths excluded and tenant search sitemaps intact", async () => {
  const fallback = readFileSync(resolve(process.cwd(), "public/robots.txt"), "utf8").replaceAll("\r\n", "\n");
  const [training, search] = fallback.split("\n\n");
  expect(training.split("\n").filter(line => line.startsWith("User-agent:"))).toEqual([
    "User-agent: GPTBot", "User-agent: ClaudeBot", "User-agent: Google-Extended",
  ]);
  const common = search.split("\n").filter(line => line.startsWith("Disallow:"));
  expect(common).toEqual(expect.arrayContaining(["Disallow: /workspace", "Disallow: /student", "Disallow: /api"]));
  expect(training.split("\n")).toEqual(expect.arrayContaining(common));
  for (const path of ["/assets/", "/guide-media/", "/feature-guides/", "/promo/features/tour"]) {
    expect(training.split("\n")).toContain("Disallow: " + path);
    expect(search).not.toContain("Disallow: " + path);
  }
  expect(search).toContain("User-agent: *\nAllow: /login");
  expect(search).toContain("Allow: /promo");

  for (const host of ["hakwonplus.com", "ymath.co.kr"]) {
    const response = await manifestRequest(host, "/robots.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/plain");
    expect(await response.text()).toBe(`${training}\n\n${search}\n\nSitemap: https://${host}/sitemap.xml\n`);
  }
});

test("HakwonPlus browser defaults and crawler HTML use the published logo before JavaScript", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  const root = "/tenants/hakwonplus/";
  const version = "?v=20261119";
  try {
    for (const host of ["hakwonplus.com", "www.hakwonplus.com"]) {
      for (const [alias, file] of [
        ["/favicon.ico", "favicon.png"],
        ["/apple-touch-icon.png", "apple-touch-icon.png"],
        ["/apple-touch-icon-precomposed.png", "apple-touch-icon.png"],
      ]) {
        const response = await manifestRequest(host, alias);
        expect(response.status).toBe(307);
        expect(response.headers.get("Location")).toBe(`https://${host}${root}${file}${version}`);
      }
      for (const path of ["/", "/promo", "/login", "/workspace/dashboard"]) {
        const html = await (await documentRequest(host, path)).text();
        expect(html).toContain(`rel="icon" href="${root}favicon.png${version}"`);
        expect(html.match(/<link rel="apple-touch-icon"[^>]*>/g)).toEqual([
          `<link rel="apple-touch-icon" href="${root}apple-touch-icon.png${version}" sizes="180x180" />`,
        ]);
        expect(html).toContain(`property="og:image" content="https://${host}${root}og-image.png${version}"`);
        if (path === "/" || path === "/promo") {
          const schema = html.match(/<script[^>]*id="platform-organization"[^>]*>([^<]+)<\/script>/);
          expect(JSON.parse(schema![1])).toMatchObject({
            "@type": "Organization", logo: `https://hakwonplus.com${root}pwa-512.png${version}`,
          });
        }
      }
    }
    expect((await manifestRequest("tchul.com", "/favicon.ico")).headers.has("Location")).toBe(false);
    expect(await (await documentRequest("tchul.com", "/")).text()).not.toContain('<link rel="apple-touch-icon"');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// The fixture serves a www document directly. Worker installation would bypass page.route.
const isolatedPageTest = test.extend({ serviceWorkers: "block" });
isolatedPageTest("HakwonPlus keeps uploaded search icons through public page boot", async ({ page }) => {
  const originalFetch = globalThis.fetch;
  const custom = "https://cdn.example/academy/logo.png?v=4&size=large";
  globalThis.fetch = async (input) => Response.json({
    title: "학원플러스",
    tenant_code: "hakwonplus",
    favicon: custom,
    // Older metadata may contain only the uploaded favicon.
    apple_touch_icon: new URL(String(input)).searchParams.get("hostname") === "www.hakwonplus.com"
      ? custom + "&touch=1"
      : undefined,
  });
  try {
    for (const host of ["hakwonplus.com", "www.hakwonplus.com"]) {
      const expected = host.startsWith("www.") ? custom + "&touch=1" : custom;
      for (const path of ["/login", "/promo"]) {
        const html = await (await documentRequest(host, path)).text();
        expect(html.match(/<link rel="apple-touch-icon"[^>]*>/g)).toEqual([
          `<link rel="apple-touch-icon" href="${expected.replaceAll("&", "&amp;")}" />`,
        ]);
      }
    }
    const html = await (await documentRequest("www.hakwonplus.com", "/login")).text();
    const origin = "https://www.hakwonplus.com";
    await page.route("**/*", route => {
      const request = route.request();
      if (new URL(request.url()).origin !== origin) return route.abort();
      return request.isNavigationRequest()
        ? route.fulfill({ contentType: "text/html", body: html })
        : route.fulfill({ contentType: "application/javascript", body: "" });
    });
    await page.goto(origin + "/login");
    await expect(page).toHaveTitle("학원플러스 | 학원의 수업과 운영을 한 흐름으로");
    const icon = page.locator('head link[rel="apple-touch-icon"]');
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveAttribute("href", custom + "&touch=1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("student shell requests branding while the fallback index is loading", async () => {
  const originalFetch = globalThis.fetch;
  const host = "qa-shell-branding.example";
  let brandingHost: string | null = null;
  let indexRequested!: () => void;
  let completeIndex!: (response: Response) => void;
  const indexStarted = new Promise<void>((resolve) => { indexRequested = resolve; });
  const pendingIndex = new Promise<Response>((resolve) => { completeIndex = resolve; });
  const headers = { "Content-Type": "text/html; charset=utf-8" };
  globalThis.fetch = async (input) => {
    brandingHost = new URL(String(input)).searchParams.get("hostname");
    return Response.json({ title: "QA Student Academy", tenant_code: "qa-shell-branding" });
  };
  const response = onRequestGet({
    request: new Request(`https://${host}/student/dashboard`),
    env: {
      ASSETS: {
        fetch: async (request: Request) => {
          if (new URL(request.url).pathname === "/index.html") {
            indexRequested();
            return pendingIndex;
          }
          return new Response("first asset lookup", { headers });
        },
      },
    },
  } as never);
  try {
    await indexStarted;
    const calledWhileIndexPending = brandingHost;
    completeIndex(new Response(readFileSync(resolve(process.cwd(), "index.html"), "utf8"), { headers }));
    const document = await response;
    expect(calledWhileIndexPending).toBe(host);
    expect(document.status).toBe(200);
    expect(await document.text()).toContain("<title>QA Student Academy</title>");
    expect(document.headers.get("Content-Security-Policy")).toContain("script-src 'self' 'nonce-");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("tenant metadata preserves special characters as text without injecting tags or replacement patterns", async () => {
  const originalFetch = globalThis.fetch;
  const title = 'QA </title><script id="qa-meta-injection">alert(1)</script> $&';
  globalThis.fetch = async () => new Response(JSON.stringify({
    title, description: 'QA " /><img id="qa-meta-image" src=x> & $&',
    image: 'https://cdn.example/image.png?x=" onerror="alert(1)',
    favicon: 'https://cdn.example/icon.png?x=" onerror="alert(1)',
  }), { headers: { "Content-Type": "application/json" } });
  try {
    const response = await documentRequest("qa-meta-escape.example", "/landing");
    const html = await response.text();
    expect(html).toContain('QA &lt;/title&gt;&lt;script id=&quot;qa-meta-injection&quot;&gt;alert(1)&lt;/script&gt; $&amp;');
    expect(html).not.toContain('<script id="qa-meta-injection"');
    expect(html).not.toMatch(/<script[^>]+id="qa-meta-injection"/);
    expect(html).not.toContain('<img id="qa-meta-image"');
    expect(html).not.toContain(' onerror="');
    expect(html).toContain('x=&quot; onerror=&quot;');
  } finally { globalThis.fetch = originalFetch; }
});

test("limglish public home is indexable without changing login metadata", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  try {
    for (const host of ["limglish.kr", "www.limglish.kr"]) {
      for (const path of ["/", "/landing", "/landing/"]) {
        const html = await (await documentRequest(host, path)).text();
        expect(html).toContain("<title>임근혁 영어연구소 | 단대부고·언남고 영어 내신</title>");
        expect(html).toContain('property="og:site_name" content="임근혁 영어연구소"');
        expect(html).toContain(`rel="canonical" href="https://limglish.kr${path === "/" ? "/" : "/landing"}"`);
      }
      const xml = await (await manifestRequest(host, "/sitemap.xml")).text();
      expect(xml).toContain("<loc>https://limglish.kr/landing</loc>");
      expect(xml).not.toContain("/login/limglish");
      expect(await (await documentRequest(host, "/login")).text()).toContain("<title>임근혁 영어</title>");
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("godmin public search metadata survives API failure and browser boot", async ({ page }) => {
  const originalFetch = globalThis.fetch;
  const siteName = "신민 과학 연구소";
  const title = "신민 과학 연구소 | 신민T 통합과학";
  globalThis.fetch = async (input) => {
    const host = new URL(String(input)).searchParams.get("hostname");
    return host === "godmin.kr"
      ? Response.json({ title: "신과함께", tenant_code: "godmin", description: "신과함께 학습 플랫폼" })
      : new Response(null, { status: 503 });
  };
  try {
    for (const host of ["godmin.kr", "www.godmin.kr"]) {
      for (const path of ["/", "/landing"]) {
        const response = await documentRequest(host, path);
        const html = await response.text();
        const canonical = `https://godmin.kr${path}`;
        expect(response.status).toBe(200);
        expect(response.headers.has("X-Robots-Tag")).toBe(false);
        expect(html).toContain(`<title>${title}</title>`);
        expect(html).toContain(`property="og:site_name" content="${siteName}"`);
        expect(html).toContain(`rel="canonical" href="${canonical}"`);
        expect(html).toContain(`property="og:url" content="${canonical}"`);
        const schemas = [...html.matchAll(/<script[^>]+type="application\/ld\+json">([^<]+)<\/script>/g)];
        expect(schemas).toHaveLength(1);
        expect(JSON.parse(schemas[0][1])).toEqual({
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: siteName,
          url: "https://godmin.kr/",
        });
      }
      const sitemap = await manifestRequest(host, "/sitemap.xml");
      const xml = await sitemap.text();
      expect(xml).toContain("<loc>https://godmin.kr/landing</loc>");
      expect(xml).not.toContain("/login/godmin");
    }
    const otherTenant = await documentRequest("tchul.com", "/landing");
    const otherHtml = await otherTenant.text();
    expect(otherHtml).toContain('property="og:site_name" content="박철 과학"');
    expect(otherHtml).not.toContain(siteName);

    const wwwLanding = await documentRequest("www.godmin.kr", "/landing/?source=search");
    const html = await wwwLanding.text();
    await page.route("https://www.godmin.kr/**", async (route) => {
      if (route.request().resourceType() === "document") {
        await route.fulfill({ body: html, headers: Object.fromEntries(wwwLanding.headers) });
      } else {
        await route.fulfill({ body: "", contentType: "application/javascript" });
      }
    });
    await page.goto("https://www.godmin.kr/landing/?source=search");
    await expect(page).toHaveTitle(title);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", siteName);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://godmin.kr/landing");
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("public article SEO uses the host-resolved tenant and removes deleted article metadata", async () => {
  const originalFetch = globalThis.fetch;
  let status = 200;
  const requests: string[] = [];
  globalThis.fetch = async (input, init) => {
    // Unlike Node's fetch, workerd rejects this mode before any network I/O.
    if (init?.redirect === "error") throw new TypeError("Invalid redirect value, must be follow or manual");
    const url = new URL(String(input));
    requests.push(url.pathname);
    if (url.pathname === "/api/v1/core/og-meta/") {
      expect(url.searchParams.get("hostname")).toBe("qa-resource-seo.example");
      return Response.json({ title: "QA 학원", tenant_code: "qa-resource-seo", description: "학원 설명" });
    }
    expect(url.pathname).toBe("/api/v1/landing-public/resources/17/");
    expect(new Headers(init?.headers).get("X-Tenant-Code")).toBe("qa-resource-seo");
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    return Response.json(status === 200 ? { title: '분석 <보고서> "A"', content: "원본을 보존한\n공개 설명입니다." } : { detail: "Not found" }, { status });
  };
  try {
    const response = await documentRequest("qa-resource-seo.example", "/landing/resources/17");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(html).toContain('<title>분석 &lt;보고서&gt; &quot;A&quot; | QA 학원</title>');
    expect(html).toContain('property="og:description" content="원본을 보존한 공개 설명입니다."');
    expect(html).toContain('rel="canonical" href="https://qa-resource-seo.example/landing/resources/17"');
    status = 404;
    const deleted = await documentRequest("qa-resource-seo.example", "/landing/resources/17");
    expect(deleted.status).toBe(404);
    expect(deleted.headers.get("X-Robots-Tag")).toContain("noindex");
    expect(await deleted.text()).not.toContain("분석 &lt;보고서&gt;");
    expect(requests.filter((path) => path.includes("resources/17"))).toHaveLength(2);
  } finally { globalThis.fetch = originalFetch; }
});

test("public article SEO refuses upstream redirects and preserves recovery without indexing", async () => {
  const originalFetch = globalThis.fetch;
  let status = 302;
  const resourceRequests: Array<{ origin: string; redirect: RequestRedirect | undefined; authorization: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/v1/core/og-meta/") {
      return Response.json({ title: "QA redirect", tenant_code: "qa-resource-redirect" });
    }
    resourceRequests.push({ origin: url.origin, redirect: init?.redirect,
      authorization: new Headers(init?.headers).get("Authorization") });
    return new Response("", { status, headers: { Location: "https://unrelated.example/private" } });
  };
  try {
    for (status of [301, 302, 303, 307, 308, 503]) {
      const response = await documentRequest("qa-resource-redirect.example", "/landing/resources/18");
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
      expect(response.headers.has("Location")).toBe(false);
      expect(await response.text()).toContain('<title>QA redirect</title>');
    }
    expect(resourceRequests).toEqual(Array.from({ length: 6 }, () => ({
      origin: "https://api.hakwonplus.com", redirect: "manual", authorization: null,
    })));
  } finally { globalThis.fetch = originalFetch; }
});

test("known tenant teacher and student manifests use only that tenant's icons", async () => {
  const teacher = await manifestRequest("tchul.com", "/teacher-manifest.json");
  const student = await manifestRequest("tchul.com", "/student-manifest.json");
  const teacherManifest = await teacher.json() as {
    name: string;
    id: string;
    start_url: string;
    scope: string;
    icons: Array<{ src: string; sizes: string }>;
  };
  const studentManifest = await student.json() as {
    name: string;
    start_url: string;
    icons: Array<{ src: string; sizes: string }>;
  };

  expect(teacherManifest.name).toBe("박철 과학 모바일 업무");
  expect(teacherManifest.id).toBe("/teacher");
  expect(teacherManifest.start_url).toBe("/workspace");
  expect(teacherManifest.scope).toBe("/workspace");
  expect(teacherManifest.icons).toEqual([
    expect.objectContaining({ src: "/tenants/tchul/pwa-192.png", sizes: "192x192" }),
    expect.objectContaining({ src: "/tenants/tchul/pwa-512.png", sizes: "512x512" }),
  ]);
  expect(studentManifest.name).toBe("박철 과학 학생");
  expect(studentManifest.start_url).toBe("/student");
  expect(JSON.stringify(studentManifest)).not.toContain("hakwonplus");
});

test("박홍단과학원 두 주소는 학원플러스와 별도인 상단바·공유 카드·설치 아이콘을 쓴다", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  try {
    for (const host of ["parkhong.hakwonplus.com", "www.parkhong.hakwonplus.com"]) {
      expect(getTenantCodeFromHostname(host)).toMatchObject({ code: "parkhong" });
      const tenant = getTenantDefByHostname(host);
      expect(tenant).toMatchObject({ id: 13, name: "박홍단과학원", loginPath: "/login/parkhong" });
      expect(tenant?.branding.headerLogoUrl).toBe("/tenants/parkhong/icon.png");
      expect(getTenantHeaderCssVars(tenant?.branding)).toMatchObject({
        "--tenant-header-surface": "#f6efdf", "--tenant-header-foreground": "#243828",
      });
      const html = await (await documentRequest(host, "/login")).text();
      expect(html).toContain("<title>박홍단과학원</title>");
      expect(html).toContain('rel="icon" href="/tenants/parkhong/favicon.png"');
      expect(html).toContain(`property="og:image" content="https://${host}/tenants/parkhong/og-image.png"`);
      for (const role of ["teacher", "student"]) {
        const manifest = await manifestRequest(host, `/${role}-manifest.json`);
        expect(await manifest.json()).toMatchObject({
          short_name: "박홍단과학원", theme_color: "#385039", background_color: "#f6efdf",
          icons: [
            { src: "/tenants/parkhong/pwa-192.png", sizes: "192x192" },
            { src: "/tenants/parkhong/pwa-512.png", sizes: "512x512" },
          ],
        });
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("godmin host resolves its registry, PWA metadata, and committed icons", async ({ page }) => {
  const entryHtml = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  const teacher = await manifestRequest("godmin.kr", "/teacher-manifest.json");
  const student = await manifestRequest("www.godmin.kr", "/student-manifest.json");
  const teacherManifest = await teacher.json() as {
    name: string;
    short_name: string;
    theme_color: string;
    background_color: string;
    icons: Array<{ src: string; sizes: string }>;
  };
  const studentManifest = await student.json() as {
    name: string;
    icons: Array<{ src: string; sizes: string }>;
  };

  expect(getTenantCodeFromHostname("godmin.kr")).toEqual({
    ok: true,
    code: "godmin",
    source: "hostname",
  });
  const godmin = getTenantDefByHostname("www.godmin.kr");
  expect(godmin?.branding.headerLogoUrl).toBe("/tenants/godmin/icon.png");
  expect(getTenantHeaderCssVars(godmin?.branding)).toEqual({
    "--tenant-header-surface": "#e4f7ef",
    "--tenant-header-surface-soft": "#d2f0e2",
    "--tenant-header-foreground": "#24483d",
    "--tenant-header-accent": "#147a62",
  });
  expect(teacherManifest.name).toBe("신과함께 모바일 업무");
  expect(teacherManifest.short_name).toBe("신과함께");
  expect(teacherManifest.theme_color).toBe("#147a62");
  expect(teacherManifest.background_color).toBe("#e4f7ef");
  expect(teacherManifest.icons).toEqual([
    expect.objectContaining({ src: "/tenants/godmin/pwa-192.png", sizes: "192x192" }),
    expect.objectContaining({ src: "/tenants/godmin/pwa-512.png", sizes: "512x512" }),
  ]);
  expect(studentManifest.name).toBe("신과함께 학생");
  expect(JSON.stringify(studentManifest)).not.toContain("hakwonplus");
  expect(entryHtml).toContain('"godmin.kr":       { t: "신민T 통합과학 | 신과함께"');
  expect(entryHtml).toContain('"www.godmin.kr":   { t: "신민T 통합과학 | 신과함께"');
  expect(entryHtml).toContain('tc: "#147a62"');
  await page.route("https://godmin.kr/**", async (route) => {
    if (route.request().resourceType() === "document") {
      await route.fulfill({
        body: entryHtml,
        contentType: "text/html; charset=utf-8",
        status: 200,
      });
      return;
    }
    const contentType = route.request().resourceType() === "script"
      ? "application/javascript"
      : "text/plain";
    await route.fulfill({ body: "", contentType, status: 200 });
  });
  await page.goto("https://godmin.kr/login", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveTitle("신민T 통합과학 | 신과함께");
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "신민T 통합과학 | 신과함께");
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", "신과함께");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /대치동 통합과학 강사 신민T/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#147a62");
  for (const filename of [
    "logo.png",
    "icon.png",
    "favicon.png",
    "og-image.png",
    "apple-touch-icon.png",
    "pwa-192.png",
    "pwa-512.png",
  ]) {
    expect(readFileSync(resolve(process.cwd(), "public", "tenants", "godmin", filename)).length)
      .toBeGreaterThan(0);
  }
});

test("godmin student and parent light theme uses white surfaces with clean blue accents", async ({ page }) => {
  await page.setContent(`
    <div data-app="student" data-student-theme="godmin">
      <header>
        <a data-tenant-header-brand style="
          --tenant-header-surface: #e4f7ef;
          --tenant-header-surface-soft: #d2f0e2;
          --tenant-header-foreground: #24483d;
          --tenant-header-accent: #147a62;
        ">신과함께</a>
      </header>
      <main class="stu-panel">학생·학부모 홈</main>
      <nav class="stu-tabbar"></nav>
    </div>
  `);
  // brand.css(공통 규칙) 뒤에 godmin 토큰을 적용해 실제 로드 순서와 같게 검증한다.
  for (const file of ["brand.css", "godmin.css"]) {
    await page.addStyleTag({
      path: resolve(process.cwd(), "src/app_student/shared/ui/theme/tenants", file),
    });
  }

  const theme = await page.locator('[data-app="student"]').evaluate((root) => {
    const style = getComputedStyle(root);
    const header = getComputedStyle(root.querySelector("header")!);
    const panel = getComputedStyle(root.querySelector("main")!);
    const tabbar = getComputedStyle(root.querySelector("nav")!);
    const brand = getComputedStyle(root.querySelector("[data-tenant-header-brand]")!);
    return {
      background: style.getPropertyValue("--stu-bg").trim(),
      surface: style.getPropertyValue("--stu-surface").trim(),
      text: style.getPropertyValue("--stu-text").trim(),
      primary: style.getPropertyValue("--stu-primary").trim(),
      // 공통 레이어는 워시·패턴 두 겹이므로 모든 레이어가 none인지 확인한다.
      rootBackgroundImage: style.backgroundImage.split(",").every((layer) => layer.trim() === "none")
        ? "none"
        : style.backgroundImage,
      headerBackgroundImage: header.backgroundImage,
      panelBackgroundImage: panel.backgroundImage,
      tabbarBackgroundImage: tabbar.backgroundImage,
      brandSurface: brand.getPropertyValue("--tenant-header-surface").trim(),
      brandAccent: brand.getPropertyValue("--tenant-header-accent").trim(),
    };
  });

  expect(theme).toEqual({
    background: "#eef2f7",
    surface: "#ffffff",
    text: "#162233",
    primary: "#2f6fe4",
    rootBackgroundImage: "none",
    headerBackgroundImage: "none",
    panelBackgroundImage: "none",
    tabbarBackgroundImage: "none",
    brandSurface: "#ffffff",
    brandAccent: "#2f6fe4",
  });

  const darkTheme = await page.locator('[data-app="student"]').evaluate((root) => {
    root.setAttribute("data-student-dark", "true");
    const style = getComputedStyle(root);
    const brand = getComputedStyle(root.querySelector("[data-tenant-header-brand]")!);
    return {
      primary: style.getPropertyValue("--stu-primary").trim(),
      contrast: style.getPropertyValue("--stu-primary-contrast").trim(),
      brandSurface: brand.getPropertyValue("--tenant-header-surface").trim(),
      brandAccent: brand.getPropertyValue("--tenant-header-accent").trim(),
    };
  });
  expect(darkTheme).toEqual({
    primary: "#6ea1f4",
    // 밝은 다크 primary(#6ea1f4) 위 흰 글자는 2.6:1이라 짙은 잉크를 쓴다.
    contrast: "#0b1b36",
    brandSurface: "#121827",
    brandAccent: "#6ea1f4",
  });
});

test("custom tenant manifest consumes uploaded branding without HakwonPlus fallback", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    title: "새봄학원",
    pwa_icon_192: "https://cdn.example.com/tenant/new/logo.png",
    pwa_icon_512: "https://cdn.example.com/tenant/new/logo.png",
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
  try {
    const response = await manifestRequest("new-academy.example", "/teacher-manifest.json");
    const manifest = await response.json() as {
      name: string;
      short_name: string;
      icons: Array<{ src: string; sizes: string }>;
    };
    expect(manifest.name).toBe("새봄학원 모바일 업무");
    expect(manifest.short_name).toBe("새봄학원");
    expect(manifest.icons[0]).toEqual(expect.objectContaining({
      src: "https://cdn.example.com/tenant/new/logo.png",
      sizes: "any",
    }));
    expect(JSON.stringify(manifest)).not.toContain("학원플러스");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("developer service worker preserves other app caches and focuses only dev clients", () => {
  const source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");

  expect(source).toContain('key.startsWith("hakwonplus-shell-")');
  expect(source).toContain('url.pathname.startsWith("/dev")');
  expect(source).toContain('self.location.hostname === "dev.hakwonplus.com"');
  expect(source).toContain('IS_DEV_CONSOLE_ORIGIN ? "/dev/inbox" : "/landing"');
  expect(source).not.toContain("keys.filter((k) => k !== CACHE_NAME)");
});

test("developer manifest is an isolated installable app with HakwonPlus icons", () => {
  const manifest = JSON.parse(
    readFileSync(resolve(process.cwd(), "public/dev-manifest.json"), "utf8"),
  ) as {
    name: string;
    id: string;
    start_url: string;
    scope: string;
    display: string;
    icons: Array<{ src: string; sizes: string }>;
  };

  expect(manifest.name).toContain("학원플러스");
  expect(manifest.id).toBe("/dev/inbox");
  expect(manifest.start_url).toBe("/dev/inbox");
  expect(manifest.scope).toBe("/");
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons).toEqual([
    expect.objectContaining({
      src: "/tenants/hakwonplus/pwa-192.png?v=20261119",
      sizes: "192x192",
    }),
    expect.objectContaining({
      src: "/tenants/hakwonplus/pwa-512.png?v=20261119",
      sizes: "512x512",
    }),
  ]);
});

test("developer custom domain is canonical, non-indexable, and tenant-bound", async () => {
  const root = await manifestRequest("dev.hakwonplus.com", "/");
  expect(root.status).toBe(308);
  expect(root.headers.get("Location")).toBe("https://dev.hakwonplus.com/dev/inbox");

  const legacy = await manifestRequest("hakwonplus.com", "/dev/inbox?from=legacy");
  expect(legacy.status).toBe(308);
  expect(legacy.headers.get("Location")).toBe(
    "https://dev.hakwonplus.com/dev/inbox?from=legacy",
  );

  const robots = await manifestRequest("dev.hakwonplus.com", "/robots.txt");
  expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");

  const document = await documentRequest("dev.hakwonplus.com", "/dev/inbox");
  const html = await document.text();
  expect(document.headers.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
  expect(html).toContain("<title>학원플러스 콘솔</title>");
  expect(html).toContain('<link rel="manifest" href="/dev-manifest.json" />');
  expect(html).toContain('apple-mobile-web-app-title" content="학원플러스 콘솔"');
  expect(html).toContain(
    '<link rel="apple-touch-icon" href="/tenants/hakwonplus/apple-touch-icon.png?v=20261119" />',
  );

  expect(getTenantCodeFromHostname("dev.hakwonplus.com")).toEqual({
    ok: true,
    code: "hakwonplus",
    source: "hostname",
  });
});

test("public product updates route is edge-allowlisted and indexable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  try {
    const document = await documentRequest("hakwonplus.com", "/promo/updates");
    const html = await document.text();

    expect(document.status).toBe(200);
    expect(html).toContain("<title>업데이트 소식 | 학원플러스</title>");
    expect(html).toContain(
      '<link rel="canonical" href="https://hakwonplus.com/promo/updates" />',
    );

    const sitemap = await manifestRequest("hakwonplus.com", "/sitemap.xml");
    expect(await sitemap.text()).toContain(
      "<loc>https://hakwonplus.com/promo/updates</loc>",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("security headers allow the exact API host used by public Matchup PDF frames", async () => {
  const document = await documentRequest("tchul.com", "/landing/matchup-board/16");
  const csp = document.headers.get("Content-Security-Policy") || "";
  const staticHeaders = readFileSync(resolve(process.cwd(), "public/_headers"), "utf8");

  expect(document.headers.get("Permissions-Policy")).toBe("camera=(self), microphone=(), geolocation=()");
  expect(staticHeaders).toContain("Permissions-Policy: camera=(self), microphone=(), geolocation=()");

  expect(csp).toContain(
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://api.hakwonplus.com",
  );
  expect(staticHeaders).toContain(
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://api.hakwonplus.com",
  );
  const frameDirective = csp.split(";").map((part) => part.trim())
    .find((part) => part.startsWith("frame-src ")) || "";
  expect(frameDirective.split(/\s+/)).not.toContain("https:");
});

test("deployment gate owns the developer custom domain lifecycle", () => {
  const workflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/quality-gate.yml"),
    "utf8",
  );

  expect(workflow).toContain('DOMAIN="dev.hakwonplus.com"');
  expect(workflow).toContain("/pages/projects/${CLOUDFLARE_PROJECT_NAME}/domains");
  expect(workflow).toContain("/zones/${ZONE_ID}/dns_records");
  expect(workflow).toContain("DNS_TARGET=$(jq -r '.result.subdomain // empty'");
  expect(workflow).toContain('proxied: false');
  expect(workflow).toContain('DOMAIN_AGE_SECONDS');
  expect(workflow).toContain('Recreated stale pending ${DOMAIN} association.');
  expect(workflow).toContain('https://${DOMAIN}/');
  expect(workflow).toContain("Verify developer console domain isolation");
});

test("public and signed-in apps retain independent same-origin identities", async () => {
  for (const [path, id, start] of [
    ["/manifest.json", "/landing", "/"],
    ["/student-manifest.json", "/student", "/student"],
    ["/teacher-manifest.json", "/teacher", "/workspace"],
  ]) {
    const response = await manifestRequest("tchul.com", path);
    expect(response.headers.get("Content-Type")).toContain("application/manifest+json");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(await response.json()).toMatchObject({
      short_name: "박철 과학", id, start_url: start, scope: start, display: "standalone",
      icons: [
        expect.objectContaining({ src: "/tenants/tchul/pwa-192.png", sizes: "192x192" }),
        expect.objectContaining({ src: "/tenants/tchul/pwa-512.png", sizes: "512x512" }),
      ],
    });
  }
});

test("real workers avoid private caches and retry only the original navigation", async ({ browser }) => {
  const server = createServer((req, res) => {
    if (req.url === "/sw.js" || req.url === "/teacher-sw.js" || req.url === "/student-sw.js" || req.url === "/pwa-navigation.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(readFileSync(resolve(process.cwd(), "public", req.url.slice(1))));
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><title>Online</title><h1>Online</h1>");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test origin");
  const origin = `http://127.0.0.1:${address.port}`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(async () => {
      for (const name of ["teacher-api-v3", "teacher-app-shell-v3", "teacher-images-v3", "hakwonplus-shell-v4", "unrelated"]) {
        await caches.open(name);
      }
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(["unrelated"]);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/teacher-sw.js", { scope: "/workspace/mobile" });
    });
    await expect.poll(() => page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration("/workspace/mobile"))?.active?.scriptURL,
    )).toBe(origin + "/teacher-sw.js");
    for (const [path, script] of [
      ["/student/settings?test=private", "/sw.js"],
      ["/workspace/mobile/profile?test=private", "/teacher-sw.js"],
      ["/student/dashboard?assistant=pending&test=private", "/student-sw.js"],
    ]) {
      if (script === "/student-sw.js") {
        await page.evaluate(async () => {
          await navigator.serviceWorker.register("/student-sw.js", { scope: "/student/", updateViaCache: "none" });
        });
        await expect.poll(() => page.evaluate(async () =>
          (await navigator.serviceWorker.getRegistration("/student/"))?.active?.scriptURL,
        )).toBe(origin + script);
      }
      const url = origin + path;
      await page.goto(url);
      expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
        .toBe(origin + script);
      await page.evaluate(async () => {
        await fetch("/api/v1/test/");
        await fetch("/__app-session", { method: "POST" });
        await fetch("/assets/chunk.js");
      });
      await context.setOffline(true);
      const response = await page.reload();
      expect(response?.status()).toBe(503);
      await expect(page.getByRole("heading")).toHaveText("인터넷 연결을 확인해 주세요");
      expect(await page.content()).not.toContain("private");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => fetch("/api/v1/test/").then(() => true, () => false))).toBe(false);
      await context.setOffline(false);
      await page.getByRole("button", { name: "다시 시도" }).click();
      await expect(page.getByRole("heading")).toHaveText("Online");
      await expect(page).toHaveURL(url);
      expect(await page.evaluate(() => caches.keys())).toEqual(["unrelated"]);
    }
  } finally {
    await context.close();
    server.closeAllConnections();
    server.close();
  }
});
