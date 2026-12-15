import type { CitationAuthority, CitationRank, PortCitation, SensorStatus } from "./types";

/**
 * Ranked port citations and the muted-sensor badge.
 *
 * Authority is decided from the URL only. Nothing is fetched, and a citation
 * has no separate known official site (`official_site` in the modules below).
 * Rank 1 is a port or public authority (from the web address only). The host
 * patterns are copied from Blue-Intelligence-V3
 * `backend/app/services/capitaineries_v3/authority.py` (`_PORT_AUTHORITY`,
 * `gov` / `mil` suffixes, `_GOVERNMENT_LABELS`) and
 * `backend/app/services/marinas_v3/authority.py` (`_AUTHORITY_LABEL`,
 * `_GOVERNMENT`, `_under(host, "gouv.qc.ca")`).
 * Rank 2 is a national hydrographic service those modules already name
 * (SHOM, NOAA). A NOAA host stays rank 2 even though it is also a `.gov` host.
 * Directories and blogs use the exclusion lists from both modules and stay
 * rank 3. Rank 3 is every other http(s) source.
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

/** Words the README and this module both accept as a live reading, with no number. */
const LIVE_READING = new Set(["live", "measured", "observed"]);

/**
 * A number counts only with a unit, a UTC time, and a source.
 * Shape: `<number> <unit> at <ISO-8601 instant> from <source>`.
 */
const READING_WITH_UNIT_TIME_SOURCE =
  /^[+-]?\d+(?:[.,]\d+)?\s+[A-Za-z][A-Za-z0-9/%.-]*\s+at\s+\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})\s+from\s+\S(?:.*\S)?$/i;

/**
 * Directory labels from `_DIRECTORIES` (`capitaineries_v3/authority.py`) and
 * `_DIRECTORY_LABELS` (`marinas_v3/authority.py`).
 */
const DIRECTORY_LABELS = new Set([
  "activecaptain",
  "blog",
  "blogs",
  "blogspot",
  "bsky",
  "cruiserswiki",
  "dockwa",
  "facebook",
  "instagram",
  "linkedin",
  "marinas",
  "mastodon",
  "medium",
  "navily",
  "noonsite",
  "openstreetmap",
  "osm",
  "pinterest",
  "portbooker",
  "reddit",
  "substack",
  "threads",
  "tiktok",
  "tripadvisor",
  "twitter",
  "waterwayguide",
  "wikipedia",
  "wordpress",
  "x",
  "youtu",
  "youtube",
]);

/** `gov`, `gouv`, `gob`, `govt`, as in `_GOVERNMENT_LABELS`. */
const GOVERNMENT_LABELS = new Set(["gov", "gouv", "gob", "govt"]);

/** Marina `_BLOG_PATH`: a `/blog` or `/blogs` path segment. */
const BLOG_PATH = /\/blogs?(?:\/|$)/i;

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

function underHost(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Directories and blogs are not rank 1. Same exclusion order as the two classifiers. */
function isDirectoryOrBlog(host: string, path: string): boolean {
  const labels = host.split(".").filter(Boolean);
  const exceptTld = labels.slice(0, -1);
  if (exceptTld.some((label) => DIRECTORY_LABELS.has(label) || label.endsWith("blog") || label.endsWith("blogs"))) {
    return true;
  }
  return underHost(host, "marinas.com") || BLOG_PATH.test(path);
}

/**
 * Public-authority hosts: `.gov` and `.mil`, `gouv.<cc>` (and gov, gob, govt),
 * the marina `_GOVERNMENT` suffix, and `gouv.qc.ca`.
 */
function isGovernmentHost(host: string): boolean {
  const labels = host.split(".").filter(Boolean);
  if (labels.length < 2) {
    return false;
  }
  const tld = labels[labels.length - 1];
  if (tld === "gov" || tld === "mil") {
    return true;
  }
  if (tld.length === 2 && GOVERNMENT_LABELS.has(labels[labels.length - 2])) {
    return true;
  }
  return /(?:^|\.)(?:gov|gouv|gob)(?:\.[a-z]{2})?$/.test(host) || underHost(host, "gouv.qc.ca");
}

export function citationAuthority(url: string): CitationAuthority | undefined {
  const host = publisherHost(url);
  if (!host) {
    return undefined;
  }
  let path = "";
  try {
    path = new URL(url.trim()).pathname;
  } catch {
    return undefined;
  }
  if (isDirectoryOrBlog(host, path)) {
    return "other";
  }
  if (isHydrographicHost(host)) {
    return "hydrographic_service";
  }
  if (isGovernmentHost(host) || isPortAuthorityLabel(registrableLabel(host))) {
    return "port_authority";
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
  const text = reading.trim();
  if (LIVE_READING.has(text.toLowerCase())) {
    return true;
  }
  return READING_WITH_UNIT_TIME_SOURCE.test(text);
}

/**
 * The badge is shown when no live sensor reading was provided.
 * Accepted values are `live`, `measured`, `observed`, or a number with a unit,
 * a UTC time, and a source. A bare number is muted. The badge name is unchanged.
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
