/** First-party static resources. No API token or tenant headers. */
export function getLocalAsset(path: string, options: { signal?: AbortSignal; cache?: RequestCache } = {}) {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) {
    throw new Error("Invalid asset origin");
  }
  return fetch(url, {
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    signal: options.signal,
    cache: options.cache,
  });
}
