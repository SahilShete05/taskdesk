import { type ClientOs, clientOs } from "./device.ts";

/** Whether the chat composer offers Take a photo: only on mobile touch browsers (never in the desktop app or on a computer). */
export function showCamera(opts?: {
  os?: ClientOs;
  desktopApp?: boolean;
  coarse?: boolean;
  capture?: boolean;
}): boolean {
  const desktopApp = opts?.desktopApp ?? (typeof window !== "undefined" && !!(window as Window & { taskdeskApp?: unknown }).taskdeskApp);
  if (desktopApp) return false;
  const os = opts?.os ?? clientOs();
  if (os !== "ios" && os !== "android") return false;
  const coarse = opts?.coarse ?? (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
  const capture = opts?.capture ?? (typeof document !== "undefined" && "capture" in document.createElement("input"));
  return coarse && capture;
}
