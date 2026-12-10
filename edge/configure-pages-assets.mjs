// Run only from the environment-scoped Pages deploy job, before its exact deployment.
import { randomBytes } from "node:crypto";

const environment = process.argv[2];
const {
  CLOUDFLARE_PROJECT_NAME: project,
  CLOUDFLARE_ACCOUNT_ID: account,
  CLOUDFLARE_API_TOKEN: token,
} = process.env;
if (
  !["preview", "production"].includes(environment) ||
  project !==
    (environment === "preview"
      ? "academy-frontend-role-preview"
      : "academy-frontend") ||
  !/^[a-f0-9]{32}$/.test(account || "") ||
  !token
) {
  throw new Error("Invalid scoped Pages environment");
}
const url =
  "https://api.cloudflare.com/client/v4/accounts/" +
  account +
  "/pages/projects/" +
  project;
const headers = {
  Authorization: "Bearer " + token,
  "Content-Type": "application/json",
};
async function config(method = "GET", body) {
  const response = await fetch(url, {
    method,
    headers,
    body,
    redirect: "error",
  });
  const data = await response.json();
  if (!response.ok) {
    const code = Number(data.errors?.[0]?.code);
    throw new Error("Pages asset configuration " + method + " failed (HTTP " + response.status
      + (Number.isSafeInteger(code) ? ", provider code " + code : "") + ")");
  }
  if (!data.success || data.result?.name !== project)
    throw new Error("Unexpected Pages project");
  return data.result.deployment_configs[environment];
}
const keyName = "ACADEMY_APP_ASSET_SIGNING_KEY";
const before = await config();
const existing = before.env_vars?.[keyName];
if (existing && existing.type !== "secret_text")
  throw new Error("Asset key must be a Pages secret");
if (before.fail_open !== false || !existing) {
  const patch = { fail_open: false };
  if (!existing)
    patch.env_vars = {
      [keyName]: {
        type: "secret_text",
        value: randomBytes(48).toString("base64url"),
      },
    };
  await config(
    "PATCH",
    // Cloudflare requires the shared fail_open setting in both environment objects in one PATCH.
    JSON.stringify({ deployment_configs: {
      production: { fail_open: false }, preview: { fail_open: false }, [environment]: patch,
    } }),
  );
}
const after = await config();
if (
  after.fail_open !== false ||
  after.env_vars?.[keyName]?.type !== "secret_text"
)
  throw new Error("Asset configuration readback failed");
for (const name of Object.keys(before.env_vars || {})) {
  if (after.env_vars[name]?.type !== before.env_vars[name].type)
    throw new Error("An existing Pages binding changed");
}
console.log(
  "Verified role asset signing and fail-closed delivery for " + environment,
);
