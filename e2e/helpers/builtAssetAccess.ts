import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import { assetAccess, SESSION_PATH } from "../../edge/asset-access.mjs";

type PreviewAccount = { token: string; tenant: string; role: "owner" | "admin" | "teacher" | "student" | "parent"; publisher?: boolean };

/** Vite preview serves files directly. Apply the candidate's actual Pages policy,
 * with only the identity API replaced by this browser test's synthetic account. */
export async function installBuiltAssetAccess(page: Page, base: string, account?: PreviewAccount) {
  const url = new URL(base);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    // A remote deployment always uses its own authenticated edge.
    return;
  }
  const policy = JSON.parse(readFileSync("generated/asset-access.json", "utf8"));
  const options = {
    local: true,
    secret: randomBytes(32).toString("hex"),
    tenantAllowed: (host: string, tenant: string) => host === url.hostname && tenant === account?.tenant,
    identity: (token: string) => account && token === account.token
      ? Response.json({ tenantRole: account.role }) : new Response(null, { status: 401 }),
    publisher: () => account?.publisher === true,
    asset: (request: Request) => fetch(request),
  };
  async function handle(route: Route) {
    const incoming = route.request();
    const response = await assetAccess(new Request(incoming.url(), {
      method: incoming.method(), headers: await incoming.allHeaders(),
    }), policy, options);
    if (!response) return route.fallback();
    await route.fulfill({
      status: response.status, headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  }
  await page.route(url.origin + SESSION_PATH, handle);
  await page.route(url.origin + "/assets/**", handle);
}
