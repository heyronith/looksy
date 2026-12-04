import { invoke } from "@tauri-apps/api/core";
import { parseKeyboardLayoutV1 } from "./contracts";
import { loadCanonicalQwertyLayout } from "./keyboardLayout";
import type { AppInfo, KeyboardLayout } from "./types";

const isTauri = () =>
  typeof window !== "undefined" &&
  ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);

const FALLBACK_INFO: AppInfo = {
  name: "Looksy",
  version: "0.1.0",
  core_version: "0.1.0",
  mode: "development/demo",
  offline_runtime: true,
};

export async function getAppInfo(): Promise<AppInfo> {
  if (!isTauri()) return FALLBACK_INFO;
  return invoke<AppInfo>("get_app_info");
}

export async function getDefaultLayout(): Promise<KeyboardLayout> {
  if (!isTauri()) {
    return loadCanonicalQwertyLayout();
  }
  const raw = await invoke<unknown>("get_default_layout");
  return parseKeyboardLayoutV1(raw);
}

export async function showKeyboardWindow(): Promise<void> {
  if (!isTauri()) return;
  await invoke("show_keyboard_window");
}

export async function hideKeyboardWindow(): Promise<void> {
  if (!isTauri()) return;
  await invoke("hide_keyboard_window");
}

export async function toggleKeyboardWindow(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("toggle_keyboard_window");
}

export async function keyboardWindowVisible(): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke<boolean>("keyboard_window_visible");
}
