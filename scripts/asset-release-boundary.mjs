import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Load policy and enforcement from the exact artifact being promoted.
export async function developmentAssetBoundary(directory, boundary) {
  const root = path.resolve(directory, "..");
  const { assetAccess } = await import(
    pathToFileURL(path.join(root, "edge/asset-access.mjs")).href
  );
  const { assetAuthority } = await import(
    pathToFileURL(path.join(root, "edge/asset-authority.mjs")).href
  );
  const manifest = JSON.parse(
    readFileSync(path.join(root, "generated/asset-access.json"), "utf8"),
  );
  const options = assetAuthority({
    secret: randomBytes(32).toString("hex"),
    development: { api: boundary.apiOrigin, tenants: boundary.tenantCodes },
    asset(request) {
      const key = new URL(request.url).pathname;
      if (!Object.hasOwn(manifest, key))
        return new Response(null, { status: 404 });
      const file = path.resolve(directory, "." + key);
      if (!file.startsWith(directory + path.sep))
        return new Response(null, { status: 404 });
      const ext = path.extname(file);
      const types = {
        ".js": "application/javascript",
        ".mjs": "application/javascript",
        ".css": "text/css",
        ".wasm": "application/wasm",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
        ".png": "image/png",
        ".webp": "image/webp",
      };
      return new Response(
        request.method === "HEAD" ? null : readFileSync(file),
        {
          headers: {
            "Content-Type": types[ext] || "application/octet-stream",
            "Content-Length": String(statSync(file).size),
          },
        },
      );
    },
  });
  return async (incoming, outgoing) => {
    const request = new Request(new URL(incoming.url, boundary.webOrigin), {
      method: incoming.method,
      headers: incoming.headers,
    });
    const response = await assetAccess(request, manifest, options);
    if (!response) return false;
    for (const [name, value] of response.headers)
      if (name !== "set-cookie") outgoing.setHeader(name, value);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) outgoing.setHeader("Set-Cookie", cookies);
    outgoing.writeHead(response.status);
    outgoing.end(
      response.body ? Buffer.from(await response.arrayBuffer()) : undefined,
    );
    return true;
  };
}
