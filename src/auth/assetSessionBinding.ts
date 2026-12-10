// A late exchange from a previous account cannot authorize the next account's downloads.
function name(support: boolean) {
  const local =
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    location.protocol === "http:";
  return (
    (local ? "" : "__Host-") +
    (support ? "academy-support-id" : "academy-app-id")
  );
}
function write(support: boolean, value: string) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    name(support) +
    "=" +
    value +
    "; Path=/; SameSite=Strict" +
    secure +
    (value ? "" : "; Max-Age=0");
}
export function bindAssetSession(generation: string, supportId?: string) {
  if (typeof document === "undefined" || import.meta.env.DEV) return;
  write(false, generation);
  if (supportId) write(true, supportId);
}
export function forgetAssetSession(supportOnly = false) {
  if (typeof document === "undefined" || import.meta.env.DEV) return;
  if (!supportOnly) write(false, "");
  write(true, "");
}
