// Match the API's normalize_login_identifier without stripping punctuation from custom IDs.
export function normalizeLoginIdentifier(value: string): string {
  const raw = value.normalize("NFKC").trim();
  const compact = raw.replace(/[\s\-().]+/g, "");
  return /^010\d{8}$/.test(compact) ? compact : raw;
}
