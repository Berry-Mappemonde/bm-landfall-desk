import { describe, expect, it } from "vitest";
import { compareMeaeSecurity, inspectSecurityCapture, parseMeaePage } from "../src/meae-parser";
import { security } from "../src/data/meae-colombia-2026-12-22.json";

const url = "https://www.diplomatie.gouv.fr/fr/information-par-pays/colombie/dernieres-minutes-et-alertes";
const sheet = (cards: string) =>
  `<link rel="canonical" href="${url}"><h1 class="diplomatie--pays--title-taxo">Colombie</h1>${cards}`;

// Synthetic markup exercises the import contract. No risk level is inferred.
const date = '<span class="diplomatie--hdp-date--created">Date de mise en ligne le&nbsp;: 1 août 2026</span>';
const inline = `<article class="node--type-dernieres-minutes" id="dernieres_minutes-1">
  <h3 class="fr-card__title"><span>Test &amp; format</span></h3>
  <div class="fr-card__desc"><p>Texte de test</p></div>
  <div class="fr-card__start">Badge</div>${date}</article>`;
const path = "/fr/information-par-pays/alertes/test";
const regional = `<article class="node--type-alertes">
  <h3 class="fr-card__title"><a href="${path}">Test</a></h3>${date}</article>`;

describe("MEAE security sheet import", () => {
  // The section text below is synthetic. Only the heading, date and sector use the captured metadata.
  const html = sheet(`<span class="diplomatie--hdp-date--changed">Date de mise à jour le : 21 septembre 2026</span>
    <span class="diplomatie--hdp-date--changed">Badge</span>
    <div class="fr-prose"><h4>${security.heading}</h4><p>Other sector</p>
    <p><strong>${security.zone}</strong></p><p>Test paragraph</p><p>Second paragraph</p>
    <h4>Next heading</h4><p>Other text</p></div>`).replace(url, security.url);
  const now = "2026-12-22T16:30:00Z";
  const capture = (markup: string, fetchedAt = now) =>
    inspectSecurityCapture({ ...security, fetchedAt, bytes: new TextEncoder().encode(markup) }, security.zone);
  const first = capture(html, security.fetchedAt);

  it("retains the exact named heading and date without copying body text", () => {
    expect(first).toMatchObject({ date: security.date, zone: security.zone, heading: security.heading });
    expect(JSON.stringify(first)).not.toContain("paragraph");
    expect(compareMeaeSecurity(null, first, now)).toBe("BASELINE");
    expect(compareMeaeSecurity(first, capture(html), now)).toBe("DUPLICATE");
  });

  it("ignores layout and text outside the selected sector", () => {
    const revised = capture(html.replace("Test paragraph", "<span>Test</span>  paragraph")
      .replace("Other sector", "Edit").replace("Other text", "Edit").replace("Badge", "Label"));
    expect(first.sha256).not.toBe(revised.sha256);
    expect(compareMeaeSecurity(first, revised, now)).toBe("UNCHANGED");
  });

  it("sends a change of heading or body for review and flags simultaneous conflicts", () => {
    for (const revised of [html.replace(security.heading, "Changed heading"), html.replace("Second", "Changed")]) {
      expect(capture(revised).materialSha256).not.toBe(first.materialSha256);
      expect(compareMeaeSecurity(first, capture(revised), now)).toBe("REVIEW_CHANGE");
      expect(compareMeaeSecurity(first, capture(revised, first.fetchedAt), now)).toBe("CONFLICT");
    }
  });

  it("rejects stale, future, out-of-order and ambiguous observations", () => {
    expect(compareMeaeSecurity(null, first, "2026-12-23T16:19:25Z")).toBe("STALE");
    expect(compareMeaeSecurity(null, capture(html), first.fetchedAt)).toBe("INVALID");
    expect(compareMeaeSecurity(capture(html), first, now)).toBe("OUT_OF_ORDER");
    for (const invalid of [html.replace(security.zone, "Missing"), html.replace("Other sector", `<strong>${security.zone}</strong>`),
      html.replace(security.heading, ""), html.replace("21 septembre", "31 septembre"), html.replace(security.url, url)]) {
      expect(() => capture(invalid)).toThrow();
    }
  });
});

describe("MEAE country page import", () => {
  it("retains both article formats, source anchors and publication days", () => {
    const items = parseMeaePage(sheet(inline + regional + inline), url);
    expect(items).toEqual([
      { title: "Test & format", link: url + "#dernieres_minutes-1", date: "2026-08-01",
        country: "Colombie", materialSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
      { title: "Test", link: "https://www.diplomatie.gouv.fr" + path, date: "2026-08-01",
        country: "Colombie", materialSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    ]);
  });

  it("hashes changes to the normalized heading or text, excluding layout and date changes", () => {
    const hash = (card: string) => parseMeaePage(sheet(card), url)[0].materialSha256;
    const first = hash(inline);
    expect(hash(inline.replace("Texte de", "Texte\n <span>de</span>").replace("Badge", "Other")
      .replace("1 août", "02 février"))).toBe(first);
    expect(hash(inline.replace("Texte de test", "Test"))).not.toBe(first);
    expect(hash(inline.replace("format", "contenu"))).not.toBe(first);
  });

  it("rejects the home page, other hosts, wrong sheets and a mismatched country", () => {
    expect(() => parseMeaePage("<title>Accueil</title>", url)).toThrow();
    for (const other of [url.replace("www.", "other."), url + "?page=2", url.replace("colombie", "panama")]) {
      expect(() => parseMeaePage(sheet(inline).replace(url, other), other)).toThrow();
    }
    expect(() => parseMeaePage(sheet(inline).replace(url, url + "/"), url)).toThrow();
  });

  it("rejects incomplete or ambiguous cards instead of presenting a partial snapshot", () => {
    const invalid = [
      "", inline.replace("Texte de test", ""), inline.replace("dernieres_minutes-1", "unknown"),
      inline.replace("1 août", "30 février"), inline.replace("août", "xyz"), inline.replace(date, ""),
      regional.replace(path, "//example.org" + path), regional.replace(path, path + "?query"),
      inline + inline.replace("1 août", "2 août"), inline + inline.replace("Texte", "Correction"),
      inline + "<article></article>",
    ];
    for (const cards of invalid) expect(() => parseMeaePage(sheet(cards), url)).toThrow();
  });
});
