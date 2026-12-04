export type AppInfo = {
  name: string;
  version: string;
  core_version: string;
  mode: string;
  offline_runtime: boolean;
};

/** Must match Rust/Python CoordinateSystemV1. */
export type CoordinateSystem = {
  space: string;
  min: number;
  max: number;
};

/** Key center + normalized extents (KeyboardLayoutV1 / KeyDefV1). */
export type KeyDef = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Must match Rust/Python KeyboardLayoutV1, including coordinate_system. */
export type KeyboardLayout = {
  schema_version: number;
  layout_id: string;
  layout_version: number;
  coordinate_system: CoordinateSystem;
  keys: KeyDef[];
};

export type SubsystemState = "unavailable" | "idle" | "ready" | "error";

export type StatusSnapshot = {
  camera: SubsystemState;
  calibration: SubsystemState;
  decoder: SubsystemState;
};
