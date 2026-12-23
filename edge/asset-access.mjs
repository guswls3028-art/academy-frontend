// Pages and the isolated release server use the same file and session policy.
export const SESSION_PATH = "/__app-session";
const staff = new Set(["owner", "admin", "teacher", "staff"]);
const students = new Set(["student", "parent"]);
const ttl = 90;
const enc = new TextEncoder();
const sensitive = {
  "Cache-Control": "private, no-store",
  "CDN-Cache-Control": "no-store",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
};

function status(code) {
  return new Response(null, { status: code, headers: sensitive });
}
function cookieNames(local, support) {
  const prefix = (local ? "" : "__Host-") + "academy-";
  return {
    grant: prefix + (support ? "support-grant" : "app-grant"),
    bind: prefix + (support ? "support-id" : "app-id"),
    root: prefix + "app-id",
  };
}
function readCookie(request, name) {
  const pairs = (request.headers.get("Cookie") || "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(name + "="));
  return pairs.length === 1 ? pairs[0].slice(name.length + 1) : "";
}
function encode(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function decode(value) {
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}
function claimsOf(token) {
  try {
    return JSON.parse(new TextDecoder().decode(decode(token.split(".")[1])));
  } catch {
    return {};
  }
}
async function signingKey(secret) {
  if (typeof secret !== "string" || secret.length < 40)
    throw new Error("Asset signing binding unavailable");
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
function binding(request, names) {
  const root = readCookie(request, names.root),
    id = readCookie(request, names.bind);
  return /^[A-Za-z0-9:._-]{1,180}$/.test(root) &&
    /^[A-Za-z0-9:._-]{1,180}$/.test(id)
    ? [root, id]
    : null;
}
function sessionCookie(name, value, seconds, local) {
  return (
    name +
    "=" +
    value +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    seconds +
    (local ? "" : "; Secure")
  );
}
async function issue(request, options) {
  const url = new URL(request.url);
  if (request.headers.get("Origin") !== url.origin) return status(403);
  if (request.method !== "POST") return status(405);
  const token = (request.headers.get("Authorization") || "").match(
    /^Bearer ([A-Za-z0-9_.-]{1,8192})$/,
  )?.[1];
  const tenant = request.headers.get("X-Tenant-Code") || "";
  if (!token || !/^[a-zA-Z0-9_-]{1,64}$/.test(tenant)) return status(401);
  // Identity, role and the validity of this exact token come exclusively from the API.
  if (!(await options.tenantAllowed(url.hostname, tenant))) return status(403);
  const me = await options.identity(token, tenant);
  if (!me.ok) return status([401, 403].includes(me.status) ? me.status : 503);
  const { tenantRole: role } = await me.json();
  const claims = claimsOf(token);
  const support = Boolean(claims.support_session_id);
  let mask = staff.has(role) ? 2 : students.has(role) ? 4 : 0;
  if (!mask || (support && mask !== 4)) return status(403);
  if (role === "owner" && ["hakwonplus", "9999"].includes(tenant)) mask |= 8;
  if (
    request.headers.get("X-App-Publisher") === "1" &&
    (await options.publisher(token, tenant))
  )
    mask |= 16;
  const names = cookieNames(options.local, support),
    bind = binding(request, names);
  if (!bind) return status(401);
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(now + ttl, Number(claims.exp));
  if (!Number.isSafeInteger(exp) || exp <= now) return status(401);
  const body = encode(
    enc.encode(JSON.stringify([url.host, ...bind, mask, exp])),
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    await signingKey(options.secret),
    enc.encode(body),
  );
  const response = Response.json(
    { role, expiresAt: exp * 1000, publisher: Boolean(mask & 16) },
    { headers: sensitive },
  );
  response.headers.append(
    "Set-Cookie",
    sessionCookie(
      names.grant,
      body + "." + encode(new Uint8Array(signature)),
      exp - now,
      options.local,
    ),
  );
  return response;
}
async function allowed(request, mask, options) {
  const url = new URL(request.url);
  for (const support of [false, true]) {
    const names = cookieNames(options.local, support),
      bind = binding(request, names);
    const value = readCookie(request, names.grant);
    if (!bind || !value || value.length > 2000) continue;
    try {
      const [data, sig, ...rest] = value.split(".");
      if (
        rest.length ||
        !(await crypto.subtle.verify(
          "HMAC",
          await signingKey(options.secret),
          decode(sig),
          enc.encode(data),
        ))
      )
        continue;
      const [host, root, id, roles, expires] = JSON.parse(
        new TextDecoder().decode(decode(data)),
      );
      if (
        host === url.host &&
        root === bind[0] &&
        id === bind[1] &&
        expires > Date.now() / 1000 &&
        roles & mask
      )
        return true;
    } catch {
      /* An invalid or expired grant cannot authorize an asset. */
    }
  }
  return false;
}
// Return null only when ordinary Pages routing owns the request.
export async function assetAccess(request, manifest, options) {
  const url = new URL(request.url);
  if (/%(?:25|2f|5c|00)/i.test(url.pathname)) return status(400);
  let decoded;
  try {
    decoded = decodeURIComponent(url.pathname)
      .replaceAll("\\", "/")
      .replace(/\/{2,}/g, "/");
  } catch {
    return status(400);
  }
  if (decoded === SESSION_PATH) {
    try {
      return await issue(request, options);
    } catch {
      return status(503);
    }
  }
  if (!/^\/assets(?:\/|$)/i.test(decoded)) return null;
  if (url.pathname !== decoded || !["GET", "HEAD"].includes(request.method))
    return status(404);
  const mask = Object.hasOwn(manifest, decoded) ? manifest[decoded] : 0;
  if (!Number.isInteger(mask) || mask <= 0 || mask > 31) return status(404);
  if (mask & 1) return null;
  if (!(await allowed(request, mask, options))) return status(403);
  // Never forward credential cookies, validators or Range to static storage.
  const upstream = await options.asset(
    new Request(url.origin + decoded, { method: request.method }),
  );
  if (
    !upstream.ok ||
    /text\/html/i.test(upstream.headers.get("Content-Type") || "")
  )
    return status(404);
  const headers = new Headers(upstream.headers);
  for (const [key, value] of Object.entries(sensitive)) headers.set(key, value);
  // Only the two document readers need WASM. Keep their role checks separate.
  if (
    ((mask === 2 && /^\/assets\/workbookHangul\.worker-a1[\w-]+\.js$/.test(decoded)) ||
      (mask === 4 && /^\/assets\/schoolReportOcr\.worker-a1[\w-]+\.js$/.test(decoded))) &&
    /javascript/i.test(headers.get("Content-Type") || "")
  ) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
    );
  }
  for (const key of [
    "ETag",
    "Last-Modified",
    "Set-Cookie",
    "Cloudflare-CDN-Cache-Control",
  ])
    headers.delete(key);
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers,
  });
}
