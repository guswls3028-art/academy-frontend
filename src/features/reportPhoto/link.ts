import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";

// The fragment grants upload access. Remove it before app instrumentation starts.
// A bare URL can recover only its own history entry's link, never a previous student's.
const storageKey = "academy:report-photo";
export const isReportPhotoPage = /^\/report-photo\/?$/.test(location.pathname);

export function takePhotoLink(): string {
  if (!isReportPhotoPage) return "";
  const fragment = location.hash.slice(1);
  const entry = history.state?.reportPhoto;
  const saved = getSessionItem(storageKey);
  if (!fragment && entry && saved?.startsWith(entry + "/")) return saved.slice(entry.length + 1);
  if (!fragment) return "";
  removeSessionItem(storageKey);
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  try {
    history.replaceState({ reportPhoto: id }, "", location.pathname);
  } catch {
    return "";
  }
  if (!/^[A-Za-z0-9._:-]{1,2048}$/.test(fragment)) return "";
  setSessionItem(storageKey, id + "/" + fragment);
  return fragment;
}

export const initialPhotoLink = takePhotoLink();
