import { readingTimeMs } from "./reading-time";

export interface MeaeItem {
  title: string;
  link: string;
  date: string;
  /** Country of the monitored sheet. Linked alerts may have a wider scope. */
  country: string;
  materialSha256: string;
}

export interface MeaePage {
  url: string;
  httpStatus: number;
  fetchedAt: string;
  fetchedAtToronto: string;
  sha256: string;
  attribution: string;
  items: MeaeItem[];
}

export const MEAE_ATTRIBUTION = "MEAE · Conseils aux voyageurs · www.diplomatie.gouv.fr";
export const isSha256 = (hash: unknown): hash is string =>
  typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);

export function isMeaePageUrl(url: string): boolean {
  return typeof url === "string" &&
    /^https:\/\/www\.diplomatie\.gouv\.fr\/fr\/information-par-pays\/[a-z0-9-]+\/dernieres-minutes-et-alertes$/.test(url);
}

export function torontoTime(utc: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
    hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "longOffset",
  }).formatToParts(new Date(utc));
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${p.timeZoneName.slice(3)}`;
}

export function isMeaePage(value: unknown): value is MeaePage {
  const page = value as MeaePage | null;
  if (!page || !isMeaePageUrl(page.url) || page.httpStatus !== 200 || !isSha256(page.sha256)
    || page.attribution !== MEAE_ATTRIBUTION || typeof page.fetchedAt !== "string"
    || !page.fetchedAt.endsWith("Z") || !Number.isFinite(readingTimeMs(page.fetchedAt))
    || page.fetchedAtToronto !== torontoTime(page.fetchedAt)
    || !Array.isArray(page.items) || !page.items.length || page.items.length > 100) return false;
  const seen = new Set<string>();
  const parisDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date(page.fetchedAt));
  return page.items.every(item => {
    if (!item || typeof item.link !== "string" || seen.has(item.link)) return false;
    seen.add(item.link);
    const inline = item.link.startsWith(page.url) && /^#dernieres_minutes-\d+$/.test(item.link.slice(page.url.length));
    const linked = /^https:\/\/www\.diplomatie\.gouv\.fr\/fr\/information-par-pays\/alertes\/[a-z0-9-]+$/.test(item.link);
    return (inline || linked) && isSha256(item.materialSha256)
      && [item.title, item.country].every(t => typeof t === "string" && !!t.trim() && t.length <= 360)
      && item.country === page.items[0].country && typeof item.date === "string" && item.date <= parisDate
      && Number.isFinite(readingTimeMs(item.date + "T00:00:00Z"));
  });
}

export const MAX_FETCH_AGE_MS = 24 * 60 * 60 * 1000;

// One observation sets a baseline. Only a human can qualify affected zones and validity.
export function compareMeae(previous: MeaePage | null, next: MeaePage, clock: string) {
  if (!isMeaePage(next) || (previous !== null && (!isMeaePage(previous) || previous.url !== next.url))
    || !Number.isFinite(readingTimeMs(clock))) return "INVALID";
  const observed = readingTimeMs(next.fetchedAt);
  const elapsed = readingTimeMs(clock) - observed;
  if (elapsed < 0) return "INVALID";
  if (elapsed >= MAX_FETCH_AGE_MS) return "STALE";
  if (!previous) return "BASELINE";
  const delta = observed - readingTimeMs(previous.fetchedAt);
  if (delta < 0) return "OUT_OF_ORDER";
  const prior = new Map(previous.items.map(item => [item.link, item]));
  const same = previous.items.length === next.items.length && next.items.every(item => {
    const old = prior.get(item.link);
    return old?.materialSha256 === item.materialSha256 && old.title === item.title && old.country === item.country;
  });
  if (previous.sha256 === next.sha256) return same ? "DUPLICATE" : "CONFLICT";
  if (!same && delta === 0) return "CONFLICT";
  return same ? "UNCHANGED" : "REVIEW_CHANGE";
}
