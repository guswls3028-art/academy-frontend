// Validate both the editor preview and saved data before assigning an external href.
export function articleSource(value?: string | null): URL | null {
  if (!value || value.length > 2048 || !/^https:\/\/[^/?#]/i.test(value)
    || /[\s\\]/.test(value) || /^https:\/\/[^/?#]*@/i.test(value)
    || Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)
      || url.username || url.password || url.port === "0") return null;
    return url;
  } catch {
    return null;
  }
}
