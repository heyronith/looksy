import type { CoordinateSystem, KeyDef, KeyboardLayout } from "./types";

export class ContractValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContractValidationError";
  }
}

function requireFinite(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ContractValidationError(`${name} must be a finite number`);
  }
  return value;
}

function parseCoordinateSystem(raw: unknown): CoordinateSystem {
  if (!raw || typeof raw !== "object") {
    throw new ContractValidationError("coordinate_system is required");
  }
  const obj = raw as Record<string, unknown>;
  const space = obj.space;
  if (space !== "normalized_top_left") {
    throw new ContractValidationError(
      "coordinate_system.space must be 'normalized_top_left' for v1",
    );
  }
  const min = requireFinite("coordinate_system.min", obj.min);
  const max = requireFinite("coordinate_system.max", obj.max);
  if (min >= max) {
    throw new ContractValidationError("coordinate_system min must be < max");
  }
  if (min !== 0 || max !== 1) {
    throw new ContractValidationError(
      "coordinate_system for v1 must be [min=0.0, max=1.0]",
    );
  }
  return { space, min, max };
}

function parseKey(raw: unknown, coord: CoordinateSystem): KeyDef {
  if (!raw || typeof raw !== "object") {
    throw new ContractValidationError("key must be an object");
  }
  const obj = raw as Record<string, unknown>;
  const id = obj.id;
  const label = obj.label;
  if (typeof id !== "string" || id.length === 0) {
    throw new ContractValidationError("key.id must be a non-empty string");
  }
  if (typeof label !== "string") {
    throw new ContractValidationError(`key.label must be a string for ${id}`);
  }
  const x = requireFinite(`key ${id}.x`, obj.x);
  const y = requireFinite(`key ${id}.y`, obj.y);
  const width = requireFinite(`key ${id}.width`, obj.width);
  const height = requireFinite(`key ${id}.height`, obj.height);
  if (width <= 0 || height <= 0) {
    throw new ContractValidationError(`key ${id} width/height must be > 0`);
  }
  const halfW = width / 2;
  const halfH = height / 2;
  if (x - halfW < coord.min || x + halfW > coord.max) {
    throw new ContractValidationError(`key ${id} extends outside x bounds`);
  }
  if (y - halfH < coord.min || y + halfH > coord.max) {
    throw new ContractValidationError(`key ${id} extends outside y bounds`);
  }
  return { id, label, x, y, width, height };
}

/** Parse and validate KeyboardLayoutV1; rejects malformed / incomplete geometry. */
export function parseKeyboardLayoutV1(raw: unknown): KeyboardLayout {
  if (!raw || typeof raw !== "object") {
    throw new ContractValidationError("layout must be an object");
  }
  const obj = raw as Record<string, unknown>;
  const schemaVersion = obj.schema_version;
  if (schemaVersion !== 1) {
    throw new ContractValidationError("schema_version must be 1");
  }
  const layoutId = obj.layout_id;
  if (typeof layoutId !== "string" || layoutId.length === 0) {
    throw new ContractValidationError("layout_id must be a non-empty string");
  }
  const layoutVersion = obj.layout_version;
  if (typeof layoutVersion !== "number" || !Number.isInteger(layoutVersion) || layoutVersion < 1) {
    throw new ContractValidationError("layout_version must be an integer >= 1");
  }
  if (!("coordinate_system" in obj)) {
    throw new ContractValidationError("coordinate_system is required");
  }
  const coordinateSystem = parseCoordinateSystem(obj.coordinate_system);
  if (!Array.isArray(obj.keys) || obj.keys.length === 0) {
    throw new ContractValidationError("keys must be a non-empty array");
  }
  const seen = new Set<string>();
  const keys = obj.keys.map((key) => {
    const parsed = parseKey(key, coordinateSystem);
    if (seen.has(parsed.id)) {
      throw new ContractValidationError(`duplicate key id: ${parsed.id}`);
    }
    seen.add(parsed.id);
    return parsed;
  });

  return {
    schema_version: 1,
    layout_id: layoutId,
    layout_version: layoutVersion,
    coordinate_system: coordinateSystem,
    keys,
  };
}
