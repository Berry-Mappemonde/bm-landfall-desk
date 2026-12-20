import { formatGapKm, haversineKm } from "./domain/evaluator";
import { fetch as forgeFetch } from "@forge/api";

/**
 * Blue Intelligence partner API connector (public, keyless, read-only).
 * Egress host: api.blueintelligence.online, declared in manifest.yml.
 * Only rounded coordinates leave the app. Results are evidence context for
 * the panel and assess-port; a failed feed never changes a verdict.
 */
export const BLUE_INTELLIGENCE_HOST = "api.blueintelligence.online";
export const BLUE_INTELLIGENCE_SOURCE = "Blue Intelligence partner API";
export const BLUE_INTELLIGENCE_TIMEOUT_MS = 2500;

export interface NearbyPort {
  name: string;
  lat: number;
  lon: number;
  /** Feed-reported distance, if usable. The panel ranks by coordinates. */
  distanceKm?: number;
  approximateKm: number;
  zoneMatch: "same" | "different" | "unknown";
  countryIso2?: string;
  mrgid?: number;
}

export type BlueIntelligenceContext =
  | {
      status: "AVAILABLE";
      source: typeof BLUE_INTELLIGENCE_SOURCE;
      latitude: number;
      longitude: number;
      zoneName: string | null;
      zoneMrgid: number | null;
      highSeas: boolean;
      nearbyPorts: NearbyPort[];
      excludedRows: number;
      attribution?: string;
      detail: string;
    }
  | { status: "UNAVAILABLE"; source: typeof BLUE_INTELLIGENCE_SOURCE; reason: string };

export type BlueFetch = (
  url: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface BlueIntelligenceDeps {
  fetchFn?: BlueFetch;
  timeoutMs?: number;
}

const unavailable = (reason: string): BlueIntelligenceContext => ({
  status: "UNAVAILABLE",
  source: BLUE_INTELLIGENCE_SOURCE,
  reason: `${reason} The verdict does not depend on this connector.`,
});

export function blueIntelligenceUrls(latitude: number, longitude: number): { ports: string; zone: string } {
  const lat = latitude.toFixed(2);
  const lon = longitude.toFixed(2);
  return {
    ports: `https://${BLUE_INTELLIGENCE_HOST}/api/ports-of-entry/near?lat=${lat}&lon=${lon}&radius_km=100&limit=5`,
    zone: `https://${BLUE_INTELLIGENCE_HOST}/api/zones/at?lat=${lat}&lon=${lon}`,
  };
}

function rec(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function regionId(value: unknown): number | undefined {
  const id = num(value);
  return id && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export function parseBlueIntelligence(
  portsBody: unknown,
  zoneBody: unknown,
  latitude: number,
  longitude: number,
): BlueIntelligenceContext {
  const ports = rec(portsBody);
  const zone = rec(zoneBody);
  if (!ports || !Array.isArray(ports.items) || !zone) {
    return unavailable("Blue Intelligence returned an unexpected shape.");
  }
  const eez = rec(zone.eez);
  const zoneName = str(eez?.name) ?? str(eez?.geoname) ?? null;
  const zoneMrgid = regionId(eez?.mrgid) ?? null;
  const highSeas = zone.highSeas === true;
  // Absence is not a geographic classification. Refuse inconsistent or
  // misplaced responses instead of making a claim about a different stop.
  if ((zone.lat !== undefined && zone.lat !== latitude) ||
      (zone.lon !== undefined && zone.lon !== longitude) ||
      (zone.highSeas !== undefined && typeof zone.highSeas !== "boolean") ||
      (highSeas ? zone.eez != null : !zoneName && !zoneMrgid)) {
    return unavailable("The zone response could not be verified for this position.");
  }

  const candidates: NearbyPort[] = [];
  const seen = new Set<string>();
  for (const item of ports.items) {
    const p = rec(item);
    const name = str(p?.name) ?? str(p?.label) ?? str(p?.port_name);
    const lat = num(p?.lat);
    const lon = num(p?.lon);
    if (!name || lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const distance = haversineKm({ lat: latitude, lon: longitude }, { lat, lon });
    if (!Number.isFinite(distance) || distance > 100) continue;
    const key = JSON.stringify([name.toLowerCase(), lat, lon]);
    if (seen.has(key)) continue;
    seen.add(key);
    const reported = num(p?.distanceFromQueryKm);
    const mrgid = regionId(p?.mrgid);
    candidates.push({
      name,
      lat,
      lon,
      distanceKm: reported !== undefined && reported >= 0 && reported <= 100 ? reported : undefined,
      approximateKm: distance,
      countryIso2: str(p?.country_iso2),
      mrgid,
      zoneMatch: !mrgid || !zoneMrgid ? "unknown" : mrgid === zoneMrgid ? "same" : "different",
    });
  }
  if (ports.items.length && !candidates.length) {
    return unavailable("None of the returned ports had a usable position within 100 km.");
  }
  const nearbyPorts = candidates
    .sort((a, b) => a.approximateKm - b.approximateKm)
    .slice(0, 5)
    .map((port) => ({ ...port, approximateKm: Number(formatGapKm(port.approximateKm)) }));
  const excludedRows = ports.items.length - candidates.length;
  return {
    status: "AVAILABLE",
    source: BLUE_INTELLIGENCE_SOURCE,
    latitude,
    longitude,
    zoneName,
    zoneMrgid,
    highSeas,
    nearbyPorts,
    excludedRows,
    attribution: str(ports.attribution),
    detail:
      `Blue Intelligence partner API at ${latitude}, ${longitude}: ` +
      `${highSeas ? "high seas or coastal simplification" : `EEZ ${zoneName ?? "unnamed"}${zoneMrgid ? ` (MRGID ${zoneMrgid})` : ""}`}; ` +
      `${nearbyPorts.length} nearby port(s) of entry returned. Evidence context only; not for navigation.`,
  };
}

export async function loadBlueIntelligence(
  position: { lat: number; lon: number },
  deps: BlueIntelligenceDeps = {},
): Promise<BlueIntelligenceContext> {
  const { lat, lon } = position;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return unavailable("Blue Intelligence was not requested: the position is unusable.");
  }
  const latitude = Math.round(lat * 100) / 100;
  const longitude = Math.round(lon * 100) / 100;
  const fetchFn: BlueFetch = deps.fetchFn ?? ((url, init) => forgeFetch(url, init));
  const timeoutMs = deps.timeoutMs ?? BLUE_INTELLIGENCE_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const urls = blueIntelligenceUrls(latitude, longitude);
    const read = async (): Promise<BlueIntelligenceContext> => {
      const [portsResponse, zoneResponse] = await Promise.all([
        fetchFn(urls.ports, { method: "GET", signal: controller.signal }),
        fetchFn(urls.zone, { method: "GET", signal: controller.signal }),
      ]);
      if (!portsResponse.ok || !zoneResponse.ok) {
        return unavailable(
          `Blue Intelligence answered ${portsResponse.status}/${zoneResponse.status}.`,
        );
      }
      return parseBlueIntelligence(
        await portsResponse.json(),
        await zoneResponse.json(),
        latitude,
        longitude,
      );
    };
    return await Promise.race([
      read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("timeout"));
        }, timeoutMs);
      }),
    ]);
  } catch {
    return unavailable(
      controller.signal.aborted
        ? `Blue Intelligence did not answer within ${timeoutMs} ms.`
        : "The Blue Intelligence request failed.",
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
