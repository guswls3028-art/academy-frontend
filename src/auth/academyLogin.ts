import { HOSTNAME_TO_TENANT_CODE, TENANTS } from "@/shared/tenant";

// Only the shared public entry can move to another tenant. Never construct a host
// from the user's search, route parameter, query string or stored tenant code.
export function isSharedLoginHost() {
  return ["hakwonplus.com", "www.hakwonplus.com"].includes(window.location.hostname.toLowerCase());
}

export function normalizeSchoolInput(input: string) {
  return input.normalize("NFC").trim().toLowerCase().replace(/\s/g, "");
}

export const schools = TENANTS.filter(({ id }) => id !== 1 && id !== 9999).flatMap((tenant) => {
  const domain = tenant.hostnames.find((host) =>
    !host.startsWith("www.") && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)
    && HOSTNAME_TO_TENANT_CODE[host] === tenant.code,
  );
  if (!domain) return [];
  return [{
    code: tenant.code, name: tenant.branding.loginTitle || tenant.name, domain,
    url: "https://" + domain + "/login",
    terms: [tenant.name, tenant.branding.loginTitle, tenant.branding.loginSubtitle || "", tenant.code, domain]
      .map(normalizeSchoolInput),
  }];
});
