export type AppInfo = {
  name: string;
  version: string;
  core_version: string;
  mode: string;
  offline_runtime: boolean;
};

export type KeyDef = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type KeyboardLayout = {
  schema_version: number;
  layout_id: string;
  layout_version: number;
  keys: KeyDef[];
};

export type SubsystemState = "unavailable" | "idle" | "ready" | "error";

export type StatusSnapshot = {
  camera: SubsystemState;
  calibration: SubsystemState;
  decoder: SubsystemState;
};
