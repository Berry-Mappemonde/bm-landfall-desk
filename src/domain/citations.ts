import type { CitationAuthority, CitationRank, PortCitation, SensorStatus } from "./types";

/**
 * Ranked port citations and the muted-sensor badge.
 *
 * Authority is decided from the URL host only, with the same publisher rules as
 * Blue-Intelligence-V3 `backend/app/services/capitaineries_v3/authority.py`
 * (`_PORT_AUTHORITY`) and `backend/app/services/marinas_v3/authority.py`
 * (`_AUTHORITY_LABEL`, `_under(host, "shom.fr")`, `_under(host, "noaa.gov")`).
 * Rank 1 is an official port authority. Rank 2 is a national hydrographic
 * service those modules already name (SHOM, NOAA). Rank 3 is every other
 * http(s) source. Nothing is fetched.
 */

export const MUTED_SENSOR_BADGE = "Muted Sensor / Prediction Only";

const RANK: Record<CitationAuthority, CitationRank> = {
  port_authority: 1,
  hydrographic_service: 2,
  other: 3,
};

/** Registrable label, same cut as `classify_office_source` (example.co.uk → example). */
const COMPOUND_SUFFIX = new Set(["ac", "co", "com", "net", "org"]);

/**
 * Port-authority registrable domain. Copied from `_PORT_AUTHORITY`
 * (`capitaineries_v3/authority.py`).
 */
const PORT_AUTHORITY =
  /^(?:port-?authority(?:-[a-z-]+)?|port-?(?:autonome|de|of)-?[a-z-]+|[a-z-]+-?(?:port-?authority|harbou?r-?master|capitainerie)|(?:capitainerie|mairie|ville|municipalit[eé]|municipality|cci|harbou?r-?master)(?:-[a-z-]+)?|(?:autoridad-?portuaria|autoridade-?portu[aá]ria)(?:-?[a-z-]+)?)$/;

/**
 * Port-authority registrable domain. Copied from `_AUTHORITY_LABEL`
 * (`marinas_v3/authority.py`).
 */
const AUTHORITY_LABEL =
  /^(?:cci(?:-[a-z0-9-]+)?|capitainerie(?:-[a-z0-9-]+)?|(?:port-?authority|ports?-de|grand-port|mairie|municipalit[ey]|ayuntamiento|autoridad-portuaria)-[a-z0-9-]+|port-?authority|autoridad-portuaria|ports?de[a-z0-9]+)$/;

const LIVE_READING = new Set(["live", "measured", "observed", "observation", "yes", "true"]);

export interface CitationInput {
  url: string;
  title?: string;
}

/** http(s) host, or "" when the URL is not a page we can cite. Credentials are rejected. */
export function publisherHost(url: string): string {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username !== "" || parsed.password !== "") {
      return "";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    return parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return "";
  }
}

function registrableLabel(host: string): string {
  const labels = host.split(".").filter(Boolean);
  const countrySuffix = labels.length >= 2 && labels[labels.length - 1].length === 2;
  const compound = labels.length >= 3 && countrySuffix && COMPOUND_SUFFIX.has(labels[labels.length - 2]);
  if (compound) {
    return labels[labels.length - 3];
  }
  return labels.length >= 2 ? labels[labels.length - 2] : "";
}

function isPortAuthorityLabel(label: string): boolean {
  return PORT_AUTHORITY.test(label) || AUTHORITY_LABEL.test(label);
}

/** SHOM and NOAA, the hydrographic hosts already named in the marina authority classifier. */
export function isHydrographicHost(host: string): boolean {
  return host === "shom.fr" || host.endsWith(".shom.fr") || host === "noaa.gov" || host.endsWith(".noaa.gov");
}

export function citationAuthority(url: string): CitationAuthority | undefined {
  const host = publisherHost(url);
  if (!host) {
    return undefined;
  }
  if (isPortAuthorityLabel(registrableLabel(host))) {
    return "port_authority";
  }
  if (isHydrographicHost(host)) {
    return "hydrographic_service";
  }
  return "other";
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const leaf = decodeURIComponent(parsed.pathname).split("/").filter(Boolean).pop() ?? "";
    const slug = leaf.replace(/\.\w+$/, "").replace(/[-_]+/g, " ").trim();
    return slug ? `${host} · ${slug}` : host;
  } catch {
    return url;
  }
}

/**
 * Clickable citations, rank 1 then 2 then 3. Order inside a rank is the input order.
 * A repeated URL keeps the first title. Pages that are not http(s) are left out.
 */
export function rankPortCitations(pages: readonly CitationInput[]): PortCitation[] {
  const seen = new Set<string>();
  const ranked: PortCitation[] = [];
  for (const page of pages) {
    const url = page.url.trim();
    if (seen.has(url)) {
      continue;
    }
    const authority = citationAuthority(url);
    if (!authority) {
      continue;
    }
    seen.add(url);
    const title = page.title?.trim();
    ranked.push({
      url,
      title: title ? title : titleFromUrl(url),
      rank: RANK[authority],
      authority,
    });
  }
  return ranked.sort((left, right) => left.rank - right.rank);
}

function isLiveReading(reading: string): boolean {
  const text = reading.trim().toLowerCase();
  if (LIVE_READING.has(text)) {
    return true;
  }
  const normalized = /^[+-]?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
  return /^[+-]?\d+(\.\d+)?$/.test(normalized);
}

/**
 * The badge is shown when no live sensor reading was provided.
 * A number, or live / measured / observed, counts as a reading. Anything else,
 * including a missing field, is muted: prediction only.
 */
export function sensorStatus(reading: string | undefined): SensorStatus {
  if (reading !== undefined && isLiveReading(reading)) {
    return { muted: false, badge: null };
  }
  return { muted: true, badge: MUTED_SENSOR_BADGE };
}

/** A muted sensor asks for a human verification subtask. It does not change the verdict. */
export function needsHumanVerification(sensor: SensorStatus): boolean {
  return sensor.muted;
}
