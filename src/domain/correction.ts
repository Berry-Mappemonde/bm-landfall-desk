import { EARTH_RADIUS_KM, haversineKm, initialBearing } from "./geodesy";

// An invented marina, deliberately independent of the port-area stop and of all live records.
export const MARINA = {
  id: "sample-pointe-a-pitre",
  name: "Pointe-à-Pitre",
  version: "sandbox-v1",
  lat: 16.2412,
  lon: -61.5331,
} as const;

export interface Position {
  lat: number;
  lon: number;
}

export interface Edit extends Position {
  vhf: number | null;
  justification: string;
  source: string;
}

export type Problem = "position" | "range" | "vhf" | "unchanged" | "justification" | "source";

// Local tangent plane, north up. One drawing unit is one metre in the sample chart.
// Both screenshots and the editor use this exact frame. Leave room for the pin on all sides.
export const FRAME = { width: 720, height: 450, x: 240, y: 270 } as const;
const metresLat = EARTH_RADIUS_KM * 1000 * Math.PI / 180;
const metresLon = metresLat * Math.cos(MARINA.lat * Math.PI / 180);

export function project({ lat, lon }: Position) {
  return { x: FRAME.x + (lon - MARINA.lon) * metresLon, y: FRAME.y - (lat - MARINA.lat) * metresLat };
}

export function unproject(x: number, y: number): Position {
  return {
    lat: Number((MARINA.lat + (FRAME.y - y) / metresLat).toFixed(6)),
    lon: Number((MARINA.lon + (x - FRAME.x) / metresLon).toFixed(6)),
  };
}

export function shift(point: Position) {
  const metres = haversineKm(MARINA, point) * 1000;
  return {
    geometry_shift_m: Math.round(metres * 10) / 10,
    bearing_deg: metres === 0 ? null : (Math.round(initialBearing(MARINA, point) * 10) % 3600) / 10,
  };
}

function validNote(value: string, limit: number) {
  return typeof value === "string" && value.length <= limit && /[\p{L}\p{N}]/u.test(value)
    && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value);
}

export function problem(edit: Edit): Problem | null {
  const { lat, lon, vhf } = edit;
  if (![lat, lon].every(n => Number.isFinite(n) && Number(n.toFixed(6)) === n)
    || Math.abs(lat) > 90 || Math.abs(lon) > 180) return "position";
  const { x, y } = project(edit);
  if (x < 32 || x > FRAME.width - 32 || y < 60 || y > FRAME.height - 48) return "range";
  // Keep the whole marker clear of the legend, north arrow and scale.
  if ((x < 245 && y < 103) || (x > 632 && y < 130) || (x < 160 && y > 392)) return "range";
  if (vhf !== null && (!Number.isInteger(vhf) || vhf < 1 || vhf > 99)) return "vhf";
  if (lat === MARINA.lat && lon === MARINA.lon && vhf === null) return "unchanged";
  if (!validNote(edit.justification, 300)) return "justification";
  if (!validNote(edit.source, 180)) return "source";
  return null;
}

function feature(role: "before" | "after", point: Position, vhf: number | null) {
  return {
    type: "Feature" as const,
    geometry: { type: "Point" as const, coordinates: [point.lon, point.lat] as [number, number] },
    properties: { role, name: MARINA.name, vhf },
  };
}

export function propose(edit: Edit, id: string, createdAt: string) {
  if (problem(edit) || typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
    || typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))
    || new Date(createdAt).toISOString() !== createdAt) return null;

  return {
    type: "FeatureCollection" as const,
    metadata: {
      sample: true,
      layer: "marinas",
      feature_id: MARINA.id,
      base_version: MARINA.version,
      proposal_id: id,
      created_at: createdAt,
      status: "NEEDS_REVIEW" as const,
      justification: edit.justification.trim(),
      source_note: edit.source.trim(),
      field_diff: edit.vhf === null ? [] : [{ field: "vhf", before: null, after: edit.vhf }],
      ...shift(edit),
      chart: { name: MARINA.version, ...FRAME },
    },
    features: [feature("before", MARINA, null), feature("after", edit, edit.vhf)] as const,
  };
}

export type Correction = NonNullable<ReturnType<typeof propose>>;

// Rebuild the allowed envelope and compare every member, independently of JSON key order.
// Recursion depth is bounded by our own schema, even for untrusted input.
function matches(value: unknown, expected: unknown): boolean {
  if (value === expected) return true;
  if (!value || !expected || typeof value !== "object" || typeof expected !== "object"
    || Array.isArray(value) !== Array.isArray(expected)) return false;
  return Object.keys(value).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, child]) => Object.hasOwn(value, key)
      && matches((value as Record<string, unknown>)[key], child));
}

/** Structural consistency only. A pasted file cannot prove identity or authenticate the PNG. */
export function parseCorrection(raw: string): Correction | null {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  try {
    const value = JSON.parse(raw);
    const { metadata, features } = value;
    const [lon, lat] = features[1].geometry.coordinates;
    const expected = propose({
      lon, lat, vhf: features[1].properties.vhf,
      justification: metadata.justification, source: metadata.source_note,
    }, metadata.proposal_id, metadata.created_at);
    return expected && matches(value, expected) ? expected : null;
  } catch {
    return null;
  }
}
