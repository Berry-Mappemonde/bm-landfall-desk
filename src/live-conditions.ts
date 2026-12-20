import { fetch as forgeFetch } from "@forge/api";
import { readingTimeMs } from "./domain/reading-time";

/**
 * Live conditions at the route stop, from the public Open-Meteo forecast API
 * (no key). This is the app's one external connector, and it is context
 * only, exactly like the Teamwork Graph comments: the landfall verdict is
 * computed from the issue evidence alone and never reads this result. A
 * failed, slow, malformed or absent feed yields UNAVAILABLE with a reason,
 * never a guessed value and never a changed verdict.
 *
 * Egress: the backend fetch goes through `@forge/api`, and `manifest.yml`
 * declares the single host below under `permissions.external.fetch.backend`.
 * Only the stop coordinates, rounded to 2 decimals (about 1 km), leave the
 * app; no issue key, summary or user data is sent.
 */

export const LIVE_CONDITIONS_HOST = "api.open-meteo.com";
export const LIVE_CONDITIONS_SOURCE = "Open-Meteo";
export const LIVE_CONDITIONS_TIMEOUT_MS = 2500;

export type LiveConditions =
  | {
      status: "AVAILABLE";
      source: typeof LIVE_CONDITIONS_SOURCE;
      /** Stop coordinates as sent, rounded to 2 decimals. */
      latitude: number;
      longitude: number;
      /** Instant the feed reports for, ISO UTC. */
      observedAt: string;
      checkedAt: string;
      ageMinutesAtCheck: number;
      temperatureC: number;
      windSpeedKmh: number;
      windDirectionDeg: number;
      windGustsKmh: number;
      detail: string;
    }
  | { status: "UNAVAILABLE"; source: typeof LIVE_CONDITIONS_SOURCE; reason: string };

/** The fetch shape the connector needs, so tests inject a fake and never touch the network. */
export type LiveFetch = (
  url: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface LiveConditionsDeps {
  fetchFn?: LiveFetch;
  timeoutMs?: number;
  /** Wall clock at receipt, independent of the verdict's assessment date. */
  now?: () => Date;
}

const UNAVAILABLE = (reason: string): LiveConditions => ({
  status: "UNAVAILABLE",
  source: LIVE_CONDITIONS_SOURCE,
  reason: `${reason} The landfall verdict does not depend on live conditions.`,
});

export function liveConditionsUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    timezone: "GMT",
  });
  return `https://${LIVE_CONDITIONS_HOST}/v1/forecast?${params.toString()}`;
}

/**
 * Current wind and temperature at the stop. Never throws: every failure is
 * UNAVAILABLE, so callers can attach the result beside an assessment whose
 * verdict was computed without it.
 */
export async function loadLiveConditions(
  stop: { lat: number; lon: number },
  deps: LiveConditionsDeps = {},
): Promise<LiveConditions> {
  const { lat, lon } = stop;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return UNAVAILABLE("Live conditions were not requested: the stop position is unusable.");
  }
  const latitude = Math.round(lat * 100) / 100;
  const longitude = Math.round(lon * 100) / 100;
  const fetchFn: LiveFetch = deps.fetchFn ?? ((url, init) => forgeFetch(url, init));
  const timeoutMs = deps.timeoutMs ?? LIVE_CONDITIONS_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The response may deliver headers and then stall. Keep the body inside
    // the same deadline even if the transport ignores AbortSignal.
    const read = async (): Promise<LiveConditions> => {
      const response = await fetchFn(liveConditionsUrl(latitude, longitude), {
        method: "GET",
        signal: controller.signal,
      });
      if (!response.ok) {
        return UNAVAILABLE(`Live conditions are unavailable: ${LIVE_CONDITIONS_SOURCE} answered ${response.status}.`);
      }
      const body = await response.json();
      return parseLiveConditions(body, latitude, longitude, deps.now?.() ?? new Date());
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
    const timedOut = controller.signal.aborted;
    return UNAVAILABLE(
      timedOut
        ? `Live conditions are unavailable: ${LIVE_CONDITIONS_SOURCE} did not answer within ${timeoutMs} ms.`
        : `Live conditions are unavailable: the ${LIVE_CONDITIONS_SOURCE} request failed.`,
    );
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

/** Strict shape check of an Open-Meteo `current` block; anything off is UNAVAILABLE. */
export function parseLiveConditions(
  body: unknown,
  latitude: number,
  longitude: number,
  now: Date = new Date(),
): LiveConditions {
  const current =
    body && typeof body === "object" ? (body as { current?: unknown }).current : undefined;
  if (!current || typeof current !== "object") {
    return UNAVAILABLE(`Live conditions are unavailable: ${LIVE_CONDITIONS_SOURCE} returned no current block.`);
  }
  const block = current as Record<string, unknown>;
  const temperatureC = usableNumber(block.temperature_2m, -90, 60);
  const windSpeedKmh = usableNumber(block.wind_speed_10m, 0, 400);
  const windDirectionDeg = usableNumber(block.wind_direction_10m, 0, 360);
  const windGustsKmh = usableNumber(block.wind_gusts_10m, 0, 500);
  const time = typeof block.time === "string" ? block.time : "";
  // timezone=GMT is requested, so a naive time is UTC; an offset is kept as sent.
  const observedAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(time)
    ? `${time.length === 16 ? `${time}:00` : time}Z`
    : time;
  const observedMs = readingTimeMs(observedAt);
  if (
    temperatureC === undefined ||
    windSpeedKmh === undefined ||
    windDirectionDeg === undefined ||
    windGustsKmh === undefined ||
    !Number.isFinite(observedMs) ||
    !Number.isFinite(now.getTime())
  ) {
    return UNAVAILABLE(`Live conditions are unavailable: the ${LIVE_CONDITIONS_SOURCE} current block is incomplete or out of range.`);
  }
  if (observedMs > now.getTime()) {
    return UNAVAILABLE("The forecast time is ahead of the server clock. Try again later.");
  }
  const checkedAt = now.toISOString();
  const ageMinutesAtCheck = Math.floor((now.getTime() - observedMs) / 60_000);
  return {
    status: "AVAILABLE",
    source: LIVE_CONDITIONS_SOURCE,
    latitude,
    longitude,
    observedAt,
    checkedAt,
    ageMinutesAtCheck,
    temperatureC,
    windSpeedKmh,
    windDirectionDeg,
    windGustsKmh,
    detail:
      `${LIVE_CONDITIONS_SOURCE} model forecast at ${latitude}, ${longitude} for ${observedAt} ` +
      `(${ageMinutesAtCheck} min old when checked at ${checkedAt}): ` +
      `wind ${windSpeedKmh} km/h from ${windDirectionDeg}°, gusts ${windGustsKmh} km/h, ` +
      `${temperatureC} °C. Context only: the landfall verdict does not depend on live conditions.`,
  };
}
