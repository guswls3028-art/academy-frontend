const productionApi = "https://api.hakwonplus.com";
export function assetAuthority({ secret, asset, development }) {
  if (development && development.api !== "http://127.0.0.1:18000")
    throw new Error("Invalid development API");
  const api = development?.api || productionApi;
  // Pages rejects redirect: "error" before sending the request on our
  // compatibility date. Manual keeps credentials on the original host;
  // every caller checks response.ok before accepting a result.
  function read(path, token, tenant) {
    return fetch(api + "/api/v1/" + path, {
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + token,
        "X-Tenant-Code": tenant,
      },
      redirect: "manual",
      cache: "no-store",
    });
  }
  return {
    secret,
    asset,
    local: Boolean(development),
    async tenantAllowed(host, tenant) {
      if (development)
        return host === "localhost" && development.tenants.includes(tenant);
      if (host === "dev.hakwonplus.com") return tenant === "hakwonplus";
      const res = await fetch(
        productionApi +
          "/api/v1/core/og-meta/?hostname=" +
          encodeURIComponent(host),
        {
          redirect: "manual",
          headers: { Accept: "application/json" },
          cf: { cacheTtl: 60 },
        },
      );
      return res.ok && (await res.json()).tenant_code === tenant;
    },
    identity: (token, tenant) => read("core/me/", token, tenant),
    async publisher(token, tenant) {
      const res = await read(
        "landing-public/videos/capabilities/",
        token,
        tenant,
      );
      if (!res.ok && ![401, 403, 404].includes(res.status))
        throw new Error("Publisher check unavailable");
      return res.ok && (await res.json()).can_publish === true;
    },
  };
}
