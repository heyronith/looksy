import { invoke } from "@tauri-apps/api/core";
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

const FALLBACK_LAYOUT: KeyboardLayout = {
  schema_version: 1,
  layout_id: "qwerty_us",
  layout_version: 1,
  keys: [],
};

export async function getAppInfo(): Promise<AppInfo> {
  if (!isTauri()) return FALLBACK_INFO;
  return invoke<AppInfo>("get_app_info");
}

export async function getDefaultLayout(): Promise<KeyboardLayout> {
  if (!isTauri()) return FALLBACK_LAYOUT;
  return invoke<KeyboardLayout>("get_default_layout");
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
