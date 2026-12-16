import { useSyncExternalStore } from "react";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __academyManifest?: (path: string) => string;
  }
}

const manifest = () => document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
const listeners = new Set<() => void>();
const installed = new Set<string>();
let current = manifest()?.getAttribute("href") ?? "";
let pending: InstallPrompt | null = null;
let prompting: string | null = null;
const display = window.matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)");

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function snapshot() {
  if (display.matches || (navigator as Navigator & { standalone?: boolean }).standalone || installed.has(current)) {
    return "installed";
  }
  if (prompting) return "prompting";
  return pending ? "ready" : "manual";
}

export function selectManifest(path: string) {
  const link = manifest();
  const next = window.__academyManifest?.(path);
  if (!link || !next) return;
  link.toggleAttribute("data-teacher", next === "/teacher-manifest.json");
  if (next === current) return;
  pending = null;
  current = next;
  link.setAttribute("href", next);
  notify();
}

// Loaded at the app entry, before the lazy role layouts and their menus mount.
window.addEventListener("beforeinstallprompt", (event) => {
  if (typeof (event as InstallPrompt).prompt !== "function") return;
  event.preventDefault();
  pending = event as InstallPrompt;
  installed.delete(current);
  notify();
});
window.addEventListener("appinstalled", () => {
  installed.add(prompting ?? current);
  if (!prompting || prompting === current) pending = null;
  notify();
});
display.addEventListener?.("change", notify);

async function promptInstall() {
  if (!pending || snapshot() !== "ready") return false;
  // One user gesture can consume an event only once, even after dismissal.
  const event = pending;
  const target = current;
  pending = null;
  prompting = target;
  notify();
  try {
    await event.prompt();
    if ((await event.userChoice).outcome !== "accepted") return false;
    installed.add(target);
    return target === current;
  } catch {
    if (target === current) showInstallGuide(true);
    return false;
  } finally {
    prompting = null;
    notify();
  }
}

export function showInstallGuide(failed = false) {
  window.dispatchEvent(new CustomEvent("academy:install-guide", { detail: failed }));
}

export function useA2HS() {
  const state = useSyncExternalStore(subscribe, snapshot);
  return {
    canInstall: state === "ready",
    isInstalled: state === "installed",
    isPrompting: state === "prompting",
    promptInstall,
  };
}
