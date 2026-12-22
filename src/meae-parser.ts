import { createHash } from "node:crypto";
import { load } from "cheerio";
import { isMeaePageUrl, isSha256, MAX_FETCH_AGE_MS, MEAE_ATTRIBUTION, torontoTime, type MeaeItem } from "./domain/meae";
import { readingTimeMs } from "./domain/reading-time";

const months = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];
const clean = (text: string) => text.normalize("NFC").replace(/\s+/gu, " ").trim();

function publicationDay(text: string, prefix = "Date de mise en ligne le"): string {
  const parts = text.startsWith(prefix) && /^\s*:\s*(\d{1,2}) ([a-zéû]+) (\d{4})$/u.exec(text.slice(prefix.length));
  if (!parts) throw new Error("Missing MEAE publication date.");
  const month = months.indexOf(parts[2]) + 1;
  const day = [parts[3], String(month).padStart(2, "0"), parts[1].padStart(2, "0")].join("-");
  if (!Number.isFinite(readingTimeMs(day + "T00:00:00Z"))) throw new Error("Invalid MEAE publication date.");
  return day;
}

function countrySheet(html: string, url: string) {
  if (!html || html.length > 2_000_000) throw new Error("Unexpected MEAE sheet.");
  const $ = load(html);
  const canonical = $('link[rel="canonical"]');
  const heading = $("h1.diplomatie--pays--title-taxo");
  const country = clean(heading.text());
  const slug = country.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (canonical.length !== 1 || canonical.attr("href") !== url || heading.length !== 1
      || slug !== new URL(url).pathname.split("/").at(-2)) {
    throw new Error("MEAE sheet identity mismatch.");
  }

  return { $, country };
}

/**
 * Offline importer only. Country identifies the monitored page, not the geographic extent of an alert.
 * Regional cards link out, so only their visible title is available for material comparison.
 */
export function parseMeaePage(html: string, url: string): MeaeItem[] {
  if (!isMeaePageUrl(url)) throw new Error("Unexpected MEAE sheet.");
  const { $, country } = countrySheet(html, url);
  const items = new Map<string, MeaeItem>();
  $("article").each((_, node) => {
    const card = $(node);
    const inline = card.hasClass("node--type-dernieres-minutes");
    const headings = card.find("h3.fr-card__title");
    const dates = card.find(".diplomatie--hdp-date--created");
    const descriptions = card.find(".fr-card__desc");
    const title = clean(headings.text());
    const body = clean(descriptions.text());
    const links = headings.find("a");
    if (inline === card.hasClass("node--type-alertes") || headings.length !== 1 || !title ||
        dates.length !== 1 || descriptions.length > 1 || links.length !== (inline ? 0 : 1)) {
      throw new Error("Malformed MEAE card.");
    }

    let link: string;
    if (inline) {
      const id = card.attr("id");
      if (!id || !/^dernieres_minutes-\d+$/.test(id) || !body) throw new Error("Incomplete MEAE notice.");
      link = url + "#" + id;
    } else {
      const href = links.attr("href");
      if (!href || !/^\/fr\/information-par-pays\/alertes\/[a-z0-9-]+$/.test(href)) {
        throw new Error("Unexpected MEAE regional link.");
      }
      link = new URL(href, url).href;
    }
    const date = publicationDay(clean(dates.text()));
    const materialSha256 = createHash("sha256").update(JSON.stringify([title, body])).digest("hex");
    const prior = items.get(link);
    if (prior && (prior.date !== date || prior.materialSha256 !== materialSha256)) {
      throw new Error("Conflicting MEAE notices.");
    }
    items.set(link, { title, link, date, country, materialSha256 });
  });
  if (!items.size) throw new Error("No MEAE notices found.");
  return [...items.values()];
}

interface SecurityCapture {
  url: string;
  fetchedAt: string;
  httpStatus: number;
  bytes: Uint8Array;
}

/** A named sector on a security sheet. Keep the quoted heading, never derive a port's level from it. */
export function inspectSecurityCapture(capture: SecurityCapture, zone: string) {
  const { url, httpStatus, fetchedAt, bytes } = capture;
  if (!/^https:\/\/www\.diplomatie\.gouv\.fr\/fr\/information-par-pays\/[a-z0-9-]+\/conseils-aux-voyageurs-securite$/.test(url)
    || httpStatus !== 200 || bytes.length > 2_000_000 || !Number.isFinite(readingTimeMs(fetchedAt))
    || !fetchedAt.endsWith("Z") || !clean(zone)) throw new Error("Unexpected MEAE security capture.");
  const { $ } = countrySheet(new TextDecoder("utf-8", { fatal: true }).decode(bytes), url);
  const prefix = "Date de mise à jour le";
  const dates = $(".diplomatie--hdp-date--changed").filter((_, el) => clean($(el).text()).startsWith(prefix));
  const markers = $(".fr-prose > p > strong").filter((_, el) => clean($(el).text()) === zone);
  const marker = markers.parent();
  if (dates.length !== 1 || markers.length !== 1 || clean(marker.text()) !== zone) {
    throw new Error("Ambiguous MEAE security sector.");
  }
  const date = publicationDay(clean(dates.text()), prefix);
  const heading = clean(marker.prevAll("h1,h2,h3,h4,h5,h6").first().filter("h4").text());
  const paragraphs: string[] = [];
  for (const el of marker.nextAll().toArray()) {
    const block = $(el);
    const text = clean(block.text());
    if (block.is("h4") || (text && block.children("strong").length && clean(block.children("strong").text()) === text)) break;
    if (!block.is("p")) throw new Error("Unexpected MEAE sector layout.");
    if (text) paragraphs.push(text);
  }
  if (!heading || !paragraphs.length || date > new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date(fetchedAt))) {
    throw new Error("Incomplete MEAE security sector or future date.");
  }
  const material = JSON.stringify([heading, zone, paragraphs.join(" ")]);
  return {
    url, httpStatus, fetchedAt, fetchedAtToronto: torontoTime(fetchedAt), attribution: MEAE_ATTRIBUTION,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    date, zone, heading, materialSha256: createHash("sha256").update(material).digest("hex"),
  };
}

type SecuritySection = ReturnType<typeof inspectSecurityCapture>;

export function compareMeaeSecurity(previous: SecuritySection | null, next: SecuritySection, clock: string) {
  const observed = readingTimeMs(next.fetchedAt);
  const age = readingTimeMs(clock) - observed;
  if (!Number.isFinite(age) || age < 0 || !isSha256(next.materialSha256) || !isSha256(next.sha256)
    || next.httpStatus !== 200 || !next.heading || !next.zone) return "INVALID";
  if (age >= MAX_FETCH_AGE_MS) return "STALE";
  if (!previous) return "BASELINE";
  const delta = observed - readingTimeMs(previous.fetchedAt);
  if (!Number.isFinite(delta) || previous.url !== next.url || previous.zone !== next.zone) return "INVALID";
  if (delta < 0) return "OUT_OF_ORDER";
  const changed = previous.heading !== next.heading || previous.materialSha256 !== next.materialSha256;
  if (previous.sha256 === next.sha256) return changed ? "CONFLICT" : "DUPLICATE";
  if (changed && delta === 0) return "CONFLICT";
  return changed ? "REVIEW_CHANGE" : "UNCHANGED";
}
