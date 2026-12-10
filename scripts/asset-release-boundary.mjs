import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Load policy and enforcement from the exact artifact being promoted.
export async function developmentAssetBoundary(directory, boundary) {
  const { assetAuthority } = await import(
    pathToFileURL(path.resolve(directory, "../edge/asset-authority.mjs")).href
  );
  return artifactAssetBoundary(directory, () => boundary.webOrigin, (base) =>
    assetAuthority({
      ...base,
      development: { api: boundary.apiOrigin, tenants: boundary.tenantCodes },
    }),
  );
}

// The billing fixture uses a disposable Django LiveServer on an ephemeral loopback port.
export async function settlementAssetBoundary(directory, apiOrigin, verifiedActors) {
  const api = new URL(apiOrigin);
  if (
    api.origin !== apiOrigin || api.protocol !== "http:" ||
    api.hostname !== "127.0.0.1" || !api.port
  ) throw new Error("Invalid settlement fixture API");

  const webOrigin = (req) => "http://127.0.0.1:" + req.socket.localPort;
  return artifactAssetBoundary(directory, webOrigin, (base) => ({
    ...base,
    local: true,
    tenantAllowed: (host, tenant) => host === "127.0.0.1" && verifiedActors.has(tenant),
    async identity(token, tenant) {
      const response = await fetch(api.origin + "/api/v1/core/me/", {
        headers: {
          Authorization: "Bearer " + token,
          "X-Tenant-Code": tenant,
          Accept: "application/json",
        },
        redirect: "error",
        cache: "no-store",
      });
      if (!response.ok) return response;
      const me = await response.json();
      if (
        me.id !== verifiedActors.get(tenant) ||
        me.tenantRole !== "owner" || me.is_superuser !== false
      ) return new Response(null, { status: 403 });
      return Response.json({ tenantRole: me.tenantRole });
    },
    publisher: () => false,
  }));
}

async function artifactAssetBoundary(directory, webOrigin, authority) {
  const root = path.resolve(directory, "..");
  const { assetAccess } = await import(
    pathToFileURL(path.join(root, "edge/asset-access.mjs")).href
  );
  const manifest = JSON.parse(
    readFileSync(path.join(root, "generated/asset-access.json"), "utf8"),
  );
  const options = authority({
    secret: randomBytes(32).toString("hex"),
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
    const request = new Request(new URL(incoming.url, webOrigin(incoming)), {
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
