import type { SensorEvidence, SensorStatus } from "./types";
import { readingTimeMs } from "./reading-time";

/**
 * The AIS or live position attached to a landfall. This measurement never
 * changes the verdict: the PICO rules judge the official record only. What
 * it changes is how the verdict may be read. When the AIS or live position
 * is muted — declared muted, or declared live but silent for more than
 * {@link SENSOR_STALE_HOURS} hours — the assessment carries the
 * {@link MUTED_SENSOR_BADGE} badge, in the panel, the Rovo agent and the
 * MCP tool alike, so nobody mistakes a prediction from record evidence for
 * a live-confirmed arrival.
 */

export const MUTED_SENSOR_BADGE = "Muted AIS or live position / Prediction Only";

/** A sensor declared live with no reading for longer than this counts as muted. */
export const SENSOR_STALE_HOURS = 24;

export const SENSOR_FIELD_LABELS = {
  sensor_name: "AIS or live position name",
  sensor_state: "AIS or live position state",
  sensor_last_reading_at: "AIS or live position last reading at",
} as const;

const LIVE_WORDS = new Set(["live", "online", "active", "en ligne", "actif"]);
const MUTED_WORDS = new Set(["muted", "muet", "silent", "silencieux", "offline", "hors ligne"]);

/** `live` or `muted` from the words an issue may carry, undefined when unusable. */
export function parseSensorState(text: string): "live" | "muted" | undefined {
  const word = text.trim().toLowerCase();
  if (LIVE_WORDS.has(word)) {
    return "live";
  }
  if (MUTED_WORDS.has(word)) {
    return "muted";
  }
  return undefined;
}

/**
 * The sensor status of one assessment, judged against the assessment instant
 * `now` (the server clock; the examples pin it to the bundle clock).
 * No AIS or live position is `unknown` and carries no badge: the badge means a
 * measurement exists and is not speaking, not that none was ever declared.
 */
export function assessSensor(sensor: SensorEvidence | undefined, now: Date): SensorStatus {
  if (!sensor) {
    return {
      name: null,
      declaredState: null,
      state: "unknown",
      muted: false,
      badge: null,
      stale: false,
      lastReadingAt: null,
      lastReadingAgeHours: null,
      detail: "No AIS or live position on this issue; the verdict rests on the record evidence alone.",
    };
  }

  const name = sensor.name?.trim() ? sensor.name.trim() : null;
  const label = name ? `AIS or live position ${name}` : "The AIS or live position";
  const lastReadingAt = sensor.lastReadingAt ?? null;
  const lastReadingMs = lastReadingAt === null ? null : readingTimeMs(lastReadingAt);
  const rawAgeHours =
    lastReadingMs === null || !Number.isFinite(lastReadingMs)
      ? null
      : (now.getTime() - lastReadingMs) / 3_600_000;
  const future = rawAgeHours !== null && rawAgeHours < 0;
  const ageHours = rawAgeHours === null || future ? null : Math.round(rawAgeHours * 10) / 10;
  const lastReadingText =
    lastReadingAt === null
      ? "no last reading is recorded"
      : future
        ? `its last reading ${lastReadingAt} is after the assessment clock`
        : ageHours === null
          ? `its last reading time "${lastReadingAt}" is not a usable instant`
          : `its last reading was ${lastReadingAt} (${ageHours} hours before the assessment clock)`;

  const unusableReading = lastReadingAt !== null && ageHours === null;
  const stale =
    sensor.state === "live" && rawAgeHours !== null && rawAgeHours > SENSOR_STALE_HOURS;
  const muted = sensor.state === "muted" || stale || unusableReading;

  let detail: string;
  if (sensor.state === "muted") {
    detail = `${label} is muted and ${lastReadingText}. Prediction only: the verdict is computed from the record evidence and is not confirmed by a live AIS or live position reading.`;
  } else if (unusableReading) {
    detail = `${label} is declared live but ${lastReadingText}, so its freshness cannot be verified. Prediction only: the verdict is not confirmed by a live AIS or live position reading.`;
  } else if (stale) {
    detail = `${label} is declared live but ${lastReadingText}, more than ${SENSOR_STALE_HOURS} hours ago, so it counts as muted. Prediction only: the verdict is computed from the record evidence and is not confirmed by a live AIS or live position reading.`;
  } else if (lastReadingAt === null) {
    detail = `${label} is declared live but ${lastReadingText}, so its freshness cannot be verified from the issue.`;
  } else {
    detail = `${label} is live and ${lastReadingText}.`;
  }

  return {
    name,
    declaredState: sensor.state,
    state: muted ? "muted" : "live",
    muted,
    badge: muted ? MUTED_SENSOR_BADGE : null,
    stale,
    lastReadingAt,
    lastReadingAgeHours: ageHours,
    detail,
  };
}
