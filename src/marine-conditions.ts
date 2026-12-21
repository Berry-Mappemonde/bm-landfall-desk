import { fetch as forgeFetch } from "@forge/api";
import { readingTimeMs } from "./domain/reading-time";

/**
 * Marine context at the route stop: Open-Meteo wave forecast, Blue Intelligence
 * approach depth, and nearby marine protected areas. Context only, like the
 * live wind feed: the landfall verdict is computed from the issue evidence
 * alone and never reads these results. A failed, slow, malformed, absent or
 * 404 feed yields UNAVAILABLE with a reason, never a guessed value and never
 * a changed verdict.
 *
 * Egress: backend fetch goes through `@forge/api`. `manifest.yml` declares
 * `https://marine-api.open-meteo.com` and `https://blueintelligence.online`.
 * Depth and AMP are read through Blue Intelligence; this connector does not
 * call Marine Regions or EMODnet directly. Only the stop coordinates, rounded
 * to 2 decimals (about 1 km), leave the app.
 *
 * Open-Meteo Marine data: CC BY 4.0, free API for non-commercial use.
 * https://open-meteo.com/en/licence
 */

export const MARINE_WAVES_HOST = "marine-api.open-meteo.com";
export const BLUE_INTELLIGENCE_PUBLIC_HOST = "blueintelligence.online";
export const MARINE_WAVES_SOURCE = "Open-Meteo Marine";
export const MARINE_DEPTH_SOURCE = "Blue Intelligence depth";
export const MARINE_AMP_SOURCE = "Blue Intelligence AMP";
export const MARINE_CONDITIONS_TIMEOUT_MS = 2500;
/**
 * `/api/landfall/assess` waits on V3 marine, then depth, then AMP. A 2.5 s
 * budget can expire while Open-Meteo is still answering upstream.
 */
export const AMP_CONDITIONS_TIMEOUT_MS = 4000;
/** Nearby AMP kept after parse. Extra rows from the feed are dropped. */
export const MARINE_AMP_MAX = 20;

export const MARINE_WAVES_ATTRIBUTION =
  "Open-Meteo Marine API (https://open-meteo.com/). Data: CC BY 4.0 " +
  "(https://creativecommons.org/licenses/by/4.0/). Free API for non-commercial use.";

export const MARINE_DEPTH_ATTRIBUTION =
  "Blue Intelligence approach depth via https://blueintelligence.online/api/depth " +
  "(EMODnet bathymetry cache). Context only.";

export const MARINE_AMP_ATTRIBUTION =
  "Blue Intelligence nearby ProtectedSeas marine protected areas via " +
  "https://blueintelligence.online/api/landfall/assess. Context only.";

const VERDICT_NOTE = "The landfall verdict does not depend on marine conditions.";

export type MarineWaves =
  | {
      status: "AVAILABLE";
      source: typeof MARINE_WAVES_SOURCE;
      attribution: typeof MARINE_WAVES_ATTRIBUTION;
      licence: "CC-BY-4.0";
      commercialUse: "non-commercial";
      latitude: number;
      longitude: number;
      observedAt: string;
      checkedAt: string;
      ageMinutesAtCheck: number;
      waveHeightM: number;
      waveDirectionDeg: number;
      wavePeriodS: number;
      detail: string;
    }
  | {
      status: "UNAVAILABLE";
      source: typeof MARINE_WAVES_SOURCE;
      attribution: typeof MARINE_WAVES_ATTRIBUTION;
      reason: string;
    };

export type MarineDepth =
  | {
      status: "AVAILABLE";
      source: typeof MARINE_DEPTH_SOURCE;
      attribution: typeof MARINE_DEPTH_ATTRIBUTION;
      latitude: number;
      longitude: number;
      depthM: number | null;
      onLand: boolean;
      feedSource: string;
      cached: boolean;
      detail: string;
    }
  | {
      status: "UNAVAILABLE";
      source: typeof MARINE_DEPTH_SOURCE;
      attribution: typeof MARINE_DEPTH_ATTRIBUTION;
      reason: string;
    };

export interface NearbyAmp {
  id: string;
  name: string;
  lat?: number;
  lon?: number;
  distanceKm?: number;
}

export type MarineAmp =
  | {
      status: "AVAILABLE";
      source: typeof MARINE_AMP_SOURCE;
      attribution: typeof MARINE_AMP_ATTRIBUTION;
      latitude: number;
      longitude: number;
      areas: NearbyAmp[];
      detail: string;
    }
  | {
      status: "UNAVAILABLE";
      source: typeof MARINE_AMP_SOURCE;
      attribution: typeof MARINE_AMP_ATTRIBUTION;
      reason: string;
    };

export interface MarineConditions {
  waves: MarineWaves;
  depth: MarineDepth;
  amp: MarineAmp;
}

/** The fetch shape the connector needs, so tests inject a fake and never touch the network. */
export type MarineFetch = (
  url: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface MarineConditionsDeps {
  fetchFn?: MarineFetch;
  timeoutMs?: number;
  now?: () => Date;
}

const WAVES_UNAVAILABLE = (reason: string): MarineWaves => ({
  status: "UNAVAILABLE",
  source: MARINE_WAVES_SOURCE,
  attribution: MARINE_WAVES_ATTRIBUTION,
  reason: `${reason} ${VERDICT_NOTE}`,
});

const DEPTH_UNAVAILABLE = (reason: string): MarineDepth => ({
  status: "UNAVAILABLE",
  source: MARINE_DEPTH_SOURCE,
  attribution: MARINE_DEPTH_ATTRIBUTION,
  reason: `${reason} ${VERDICT_NOTE}`,
});

const AMP_UNAVAILABLE = (reason: string): MarineAmp => ({
  status: "UNAVAILABLE",
  source: MARINE_AMP_SOURCE,
  attribution: MARINE_AMP_ATTRIBUTION,
  reason: `${reason} ${VERDICT_NOTE}`,
});

export function marineWavesUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: "wave_height,wave_direction,wave_period",
    timezone: "GMT",
  });
  return `https://${MARINE_WAVES_HOST}/v1/marine?${params.toString()}`;
}

export function marineDepthUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    lat: latitude.toFixed(2),
    lon: longitude.toFixed(2),
  });
  return `https://${BLUE_INTELLIGENCE_PUBLIC_HOST}/api/depth?${params.toString()}`;
}

export function marineAmpNearUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    lat: latitude.toFixed(2),
    lon: longitude.toFixed(2),
  });
  return `https://${BLUE_INTELLIGENCE_PUBLIC_HOST}/api/landfall/assess?${params.toString()}`;
}

/** Combined UNAVAILABLE snapshot when the panel did not request marine context. */
export function marineConditionsUnavailable(reason: string): MarineConditions {
  return {
    waves: WAVES_UNAVAILABLE(reason),
    depth: DEPTH_UNAVAILABLE(reason),
    amp: AMP_UNAVAILABLE(reason),
  };
}

function usableStop(lat: number, lon: number): { latitude: number; longitude: number } | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return undefined;
  }
  return {
    latitude: Math.round(lat * 100) / 100,
    longitude: Math.round(lon * 100) / 100,
  };
}

function defaultFetch(): MarineFetch {
  return (url, init) => forgeFetch(url, init);
}

async function readWithTimeout<T>(
  timeoutMs: number,
  read: (signal: AbortSignal) => Promise<T>,
  onTimeout: () => T,
  onFailure: () => T,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(controller.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("timeout"));
        }, timeoutMs);
      }),
    ]);
  } catch {
    return controller.signal.aborted ? onTimeout() : onFailure();
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function usableNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Strict shape check of an Open-Meteo Marine `current` block; anything off is UNAVAILABLE. */
export function parseMarineWaves(
  body: unknown,
  latitude: number,
  longitude: number,
  now: Date = new Date(),
): MarineWaves {
  const current = asRecord(body)?.current;
  const block = asRecord(current);
  if (!block) {
    return WAVES_UNAVAILABLE(`Marine waves are unavailable: ${MARINE_WAVES_SOURCE} returned no current block.`);
  }
  const waveHeightM = usableNumber(block.wave_height, 0, 40);
  const waveDirectionDeg = usableNumber(block.wave_direction, 0, 360);
  const wavePeriodS = usableNumber(block.wave_period, 0, 40);
  const time = typeof block.time === "string" ? block.time : "";
  const observedAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(time)
    ? `${time.length === 16 ? `${time}:00` : time}Z`
    : time;
  const observedMs = readingTimeMs(observedAt);
  if (
    waveHeightM === undefined ||
    waveDirectionDeg === undefined ||
    wavePeriodS === undefined ||
    !Number.isFinite(observedMs) ||
    !Number.isFinite(now.getTime())
  ) {
    return WAVES_UNAVAILABLE(
      `Marine waves are unavailable: the ${MARINE_WAVES_SOURCE} current block is incomplete or out of range.`,
    );
  }
  if (observedMs > now.getTime()) {
    return WAVES_UNAVAILABLE("The marine forecast time is ahead of the server clock. Try again later.");
  }
  const checkedAt = now.toISOString();
  const ageMinutesAtCheck = Math.floor((now.getTime() - observedMs) / 60_000);
  return {
    status: "AVAILABLE",
    source: MARINE_WAVES_SOURCE,
    attribution: MARINE_WAVES_ATTRIBUTION,
    licence: "CC-BY-4.0",
    commercialUse: "non-commercial",
    latitude,
    longitude,
    observedAt,
    checkedAt,
    ageMinutesAtCheck,
    waveHeightM,
    waveDirectionDeg,
    wavePeriodS,
    detail:
      `${MARINE_WAVES_SOURCE} forecast at ${latitude}, ${longitude} for ${observedAt} ` +
      `(${ageMinutesAtCheck} min old when checked at ${checkedAt}): ` +
      `waves ${waveHeightM} m from ${waveDirectionDeg}°, period ${wavePeriodS} s. ` +
      `${MARINE_WAVES_ATTRIBUTION} Context only: ${VERDICT_NOTE}`,
  };
}

export function parseMarineDepth(body: unknown, latitude: number, longitude: number): MarineDepth {
  const block = asRecord(body);
  if (!block) {
    return DEPTH_UNAVAILABLE(`Approach depth is unavailable: ${MARINE_DEPTH_SOURCE} returned no object.`);
  }
  if (typeof block.on_land !== "boolean") {
    return DEPTH_UNAVAILABLE(`Approach depth is unavailable: the ${MARINE_DEPTH_SOURCE} body is incomplete.`);
  }
  const onLand = block.on_land;
  const depthM =
    block.depth_m === null ? null : usableNumber(block.depth_m, -12000, 9000);
  if (onLand) {
    if (block.depth_m !== null && block.depth_m !== undefined) {
      return DEPTH_UNAVAILABLE(`Approach depth is unavailable: a land sample carried a numeric depth.`);
    }
  } else if (depthM === undefined || depthM === null) {
    return DEPTH_UNAVAILABLE(
      `Approach depth is unavailable: the ${MARINE_DEPTH_SOURCE} body is incomplete or out of range.`,
    );
  }
  const feedSource = text(block.source) ?? "";
  const cached = block.cached === true;
  const depthLabel = onLand || depthM === null ? "on land" : `${depthM} m`;
  return {
    status: "AVAILABLE",
    source: MARINE_DEPTH_SOURCE,
    attribution: MARINE_DEPTH_ATTRIBUTION,
    latitude,
    longitude,
    depthM: onLand ? null : depthM ?? null,
    onLand,
    feedSource,
    cached,
    detail:
      `${MARINE_DEPTH_SOURCE} at ${latitude}, ${longitude}: ${depthLabel}` +
      `${cached ? " (cached)" : ""}. ${MARINE_DEPTH_ATTRIBUTION} ${VERDICT_NOTE}`,
  };
}

function ampFromUnknown(value: unknown): NearbyAmp | undefined {
  const row = asRecord(value);
  if (!row) return undefined;
  const props = asRecord(row.properties) ?? row;
  const id = text(props.id) ?? text(props.site_id) ?? text(row.id);
  const name = text(props.name) ?? text(props.site_name) ?? id;
  if (!id || !name) return undefined;
  const lat = usableNumber(props.lat, -90, 90);
  const lon = usableNumber(props.lon, -180, 180);
  const distanceKm = usableNumber(props.distance_km ?? props.distanceKm, 0, 20000);
  return {
    id,
    name,
    ...(lat !== undefined ? { lat } : {}),
    ...(lon !== undefined ? { lon } : {}),
    ...(distanceKm !== undefined ? { distanceKm } : {}),
  };
}

function ampStatusFailed(value: unknown): boolean {
  if (typeof value !== "string" || value.trim() === "") return false;
  const status = value.trim().toUpperCase();
  return status !== "OK" && status !== "AVAILABLE";
}

function ampNearItems(value: unknown): unknown[] | undefined {
  const ampNear = asRecord(value);
  if (!ampNear) return undefined;
  if (ampNear.ok === false || ampStatusFailed(ampNear.status)) return undefined;
  return Array.isArray(ampNear.items) ? ampNear.items : undefined;
}

function ampRows(body: unknown): unknown[] | undefined {
  if (Array.isArray(body)) return body;
  const block = asRecord(body);
  if (!block) return undefined;
  const nested = asRecord(block.data);
  // A failed assess payload must not look like "no nearby MPAs".
  if (block.ok === false || nested?.ok === false) return undefined;
  if (ampStatusFailed(block.status) || ampStatusFailed(nested?.status)) return undefined;
  // Public assess payload: data.amp_near?.items (or the same keys at the top level).
  if (block.amp_near !== undefined || nested?.amp_near !== undefined) {
    return ampNearItems(block.amp_near) ?? ampNearItems(nested?.amp_near);
  }
  for (const source of nested ? [block, nested] : [block]) {
    for (const key of ["items", "areas", "features", "amps"]) {
      if (Array.isArray(source[key])) return source[key] as unknown[];
    }
  }
  return undefined;
}

export function parseMarineAmp(body: unknown, latitude: number, longitude: number): MarineAmp {
  const rows = ampRows(body);
  if (!rows) {
    return AMP_UNAVAILABLE(`Nearby AMP are unavailable: ${MARINE_AMP_SOURCE} returned an unexpected shape.`);
  }
  const areas: NearbyAmp[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const area = ampFromUnknown(row);
    if (!area || seen.has(area.id)) continue;
    seen.add(area.id);
    areas.push(area);
    if (areas.length >= MARINE_AMP_MAX) break;
  }
  if (rows.length > 0 && areas.length === 0) {
    return AMP_UNAVAILABLE(`Nearby AMP are unavailable: no returned area had a usable id and name.`);
  }
  return {
    status: "AVAILABLE",
    source: MARINE_AMP_SOURCE,
    attribution: MARINE_AMP_ATTRIBUTION,
    latitude,
    longitude,
    areas,
    detail:
      `${MARINE_AMP_SOURCE} at ${latitude}, ${longitude}: ${areas.length} area` +
      `${areas.length === 1 ? "" : "s"}. ${MARINE_AMP_ATTRIBUTION} ${VERDICT_NOTE}`,
  };
}

async function loadFeed<T>(
  stop: { lat: number; lon: number },
  deps: MarineConditionsDeps,
  urlFor: (latitude: number, longitude: number) => string,
  parse: (body: unknown, latitude: number, longitude: number) => T,
  unavailable: (reason: string) => T,
  labels: { unused: string; http: string; timeout: string; failed: string; notFound?: string },
  defaultTimeoutMs: number = MARINE_CONDITIONS_TIMEOUT_MS,
): Promise<T> {
  const rounded = usableStop(stop.lat, stop.lon);
  if (!rounded) {
    return unavailable(labels.unused);
  }
  const fetchFn = deps.fetchFn ?? defaultFetch();
  const timeoutMs = deps.timeoutMs ?? defaultTimeoutMs;
  return readWithTimeout(
    timeoutMs,
    async (signal) => {
      const response = await fetchFn(urlFor(rounded.latitude, rounded.longitude), {
        method: "GET",
        signal,
      });
      if (response.status === 404 && labels.notFound) {
        return unavailable(labels.notFound);
      }
      if (!response.ok) {
        return unavailable(`${labels.http} ${response.status}.`);
      }
      const body = await response.json();
      return parse(body, rounded.latitude, rounded.longitude);
    },
    () => unavailable(`${labels.timeout} ${timeoutMs} ms.`),
    () => unavailable(labels.failed),
  );
}

/** Current waves at the stop. Never throws. Does not compute or change a landfall verdict. */
export async function loadMarineWaves(
  stop: { lat: number; lon: number },
  deps: MarineConditionsDeps = {},
): Promise<MarineWaves> {
  const rounded = usableStop(stop.lat, stop.lon);
  if (!rounded) {
    return WAVES_UNAVAILABLE("Marine waves were not requested: the stop position is unusable.");
  }
  const fetchFn = deps.fetchFn ?? defaultFetch();
  const timeoutMs = deps.timeoutMs ?? MARINE_CONDITIONS_TIMEOUT_MS;
  const now = deps.now ?? (() => new Date());
  return readWithTimeout(
    timeoutMs,
    async (signal) => {
      const response = await fetchFn(marineWavesUrl(rounded.latitude, rounded.longitude), {
        method: "GET",
        signal,
      });
      if (!response.ok) {
        return WAVES_UNAVAILABLE(`Marine waves are unavailable: ${MARINE_WAVES_SOURCE} answered ${response.status}.`);
      }
      const body = await response.json();
      return parseMarineWaves(body, rounded.latitude, rounded.longitude, now());
    },
    () => WAVES_UNAVAILABLE(`Marine waves are unavailable: ${MARINE_WAVES_SOURCE} did not answer within ${timeoutMs} ms.`),
    () => WAVES_UNAVAILABLE(`Marine waves are unavailable: the ${MARINE_WAVES_SOURCE} request failed.`),
  );
}

/** Approach depth at the stop, through Blue Intelligence. 404 is UNAVAILABLE. Never throws. */
export async function loadMarineDepth(
  stop: { lat: number; lon: number },
  deps: MarineConditionsDeps = {},
): Promise<MarineDepth> {
  return loadFeed(
    stop,
    deps,
    marineDepthUrl,
    parseMarineDepth,
    DEPTH_UNAVAILABLE,
    {
      unused: "Approach depth was not requested: the stop position is unusable.",
      http: `Approach depth is unavailable: ${MARINE_DEPTH_SOURCE} answered`,
      timeout: `Approach depth is unavailable: ${MARINE_DEPTH_SOURCE} did not answer within`,
      failed: `Approach depth is unavailable: the ${MARINE_DEPTH_SOURCE} request failed.`,
      notFound: `Approach depth is unavailable: ${MARINE_DEPTH_SOURCE} answered 404.`,
    },
  );
}

/** Nearby AMP at the stop, through Blue Intelligence. 404 is UNAVAILABLE. Never throws. */
export async function loadMarineAmp(
  stop: { lat: number; lon: number },
  deps: MarineConditionsDeps = {},
): Promise<MarineAmp> {
  return loadFeed(
    stop,
    deps,
    marineAmpNearUrl,
    parseMarineAmp,
    AMP_UNAVAILABLE,
    {
      unused: "Nearby AMP were not requested: the stop position is unusable.",
      http: `Nearby AMP are unavailable: ${MARINE_AMP_SOURCE} answered`,
      timeout: `Nearby AMP are unavailable: ${MARINE_AMP_SOURCE} did not answer within`,
      failed: `Nearby AMP are unavailable: the ${MARINE_AMP_SOURCE} request failed.`,
      notFound: `Nearby AMP are unavailable: ${MARINE_AMP_SOURCE} answered 404.`,
    },
    AMP_CONDITIONS_TIMEOUT_MS,
  );
}

/**
 * Waves, depth and nearby AMP beside an assessment. Never throws, never
 * returns a verdict, and never writes one.
 */
export async function loadMarineConditions(
  stop: { lat: number; lon: number },
  deps: MarineConditionsDeps = {},
): Promise<MarineConditions> {
  const [waves, depth, amp] = await Promise.all([
    loadMarineWaves(stop, deps),
    loadMarineDepth(stop, deps),
    loadMarineAmp(stop, deps),
  ]);
  return { waves, depth, amp };
}
