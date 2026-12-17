import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import raw from "../src/data/landfall_cases.json";
import { landfallCases } from "../src/domain/cases";
import {
  MUTED_SENSOR_BADGE,
  citationAuthority,
  needsHumanVerification,
  publisherHost,
  rankPortCitations,
  sensorStatus,
} from "../src/domain/citations";
import { assessEvidence, assessmentDate, evaluateLandfall } from "../src/domain/evaluator";
import { evidenceFromCase, evidenceToFields, parseEvidence } from "../src/domain/evidence";
import { handler as rovoHandler } from "../src/rovo";

const NOW = assessmentDate("2026-12-06");
const AJACCIO_CCI = "https://ajaccio-port.cci.corsica/acteurs-portuaires/";
const AJACCIO_PROCEDURE = "https://ajaccio-port.cci.corsica/procedure/";
const SHOM = "https://www.shom.fr/";
const NOAA = "https://charts.noaa.gov/ENCs/ENCs.shtml";
const DOUANE =
  "https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de";
const ANGUILLA = "https://www.gov.uk/foreign-travel-advice/anguilla/entry-requirements";
const WIKIPEDIA = "https://en.wikipedia.org/wiki/Ajaccio";
const BLOG = "https://ajaccio-port.cci.corsica/blog/note";
const LIVE_READING = "1.2 kn at 2026-08-26T11:14:21Z from AIS";

describe("port citation authority", () => {
  it("ranks a port or public authority, then a hydrographic service, then any other source", () => {
    const ranked = rankPortCitations([
      { url: NOAA, title: "NOAA ENC" },
      { url: ANGUILLA, title: "UK entry advice" },
      { url: AJACCIO_PROCEDURE, title: "Procédures" },
      { url: DOUANE },
      { url: AJACCIO_CCI, title: "Acteurs portuaires" },
      { url: SHOM, title: "SHOM" },
      { url: WIKIPEDIA, title: "Wikipedia" },
      { url: BLOG, title: "Blog" },
    ]);
    expect(ranked.map((citation) => [citation.rank, citation.authority, citation.url])).toEqual([
      [1, "public_authority", ANGUILLA],
      [1, "public_authority", DOUANE],
      [2, "hydrographic_service", NOAA],
      [2, "hydrographic_service", SHOM],
      [3, "other", AJACCIO_PROCEDURE],
      [3, "other", AJACCIO_CCI],
      [3, "other", WIKIPEDIA],
      [3, "other", BLOG],
    ]);
    expect(ranked.find((citation) => citation.url === AJACCIO_PROCEDURE)?.title).toBe("Procédures");
    expect(ranked.find((citation) => citation.url === DOUANE)?.title).toContain("douane.gouv.fr");
  });

  it("keeps the first title of a repeated URL and drops pages that are not http(s)", () => {
    const ranked = rankPortCitations([
      { url: ` ${AJACCIO_CCI} `, title: "Kept" },
      { url: AJACCIO_CCI, title: "Ignored" },
      { url: "not a url" },
      { url: "javascript:alert(1)" },
      { url: "https://user:pass@shom.fr/secret" },
      { url: "" },
    ]);
    expect(ranked).toEqual([
      {
        url: AJACCIO_CCI,
        title: "Kept",
        rank: 3,
        authority: "other",
      },
    ]);
    expect(publisherHost("https://user:pass@shom.fr/secret")).toBe("");
    expect(citationAuthority("https://www.shom.fr/")).toBe("hydrographic_service");
    expect(citationAuthority(NOAA)).toBe("hydrographic_service");
    expect(citationAuthority(ANGUILLA)).toBe("public_authority");
    expect(citationAuthority("https://premar-mediterranee.gouv.fr/arretes/a.pdf")).toBe("public_authority");
    expect(citationAuthority("https://www.navy.mil/")).toBe("public_authority");
    expect(citationAuthority("https://www.gouv.qc.ca/")).toBe("public_authority");
    expect(citationAuthority("https://www.port-of-spam.com")).toBe("other");
    expect(citationAuthority("https://www.mairie-paris.fr")).toBe("other");
    expect(citationAuthority("https://port-de-plaisance-example.com")).toBe("other");
    expect(citationAuthority(AJACCIO_CCI)).toBe("other");
    expect(citationAuthority("https://www.navily.com/port")).toBe("other");
    expect(citationAuthority("https://example.com/blogs/note")).toBe("other");
  });
});

describe("muted sensor badge", () => {
  it("shows no badge and asks for no verification when the issue has no sensor field", () => {
    for (const reading of [undefined, "", "   "]) {
      const sensor = sensorStatus(reading);
      expect(sensor, String(reading)).toEqual({ muted: false, badge: null });
      expect(needsHumanVerification(sensor)).toBe(false);
    }
  });

  it("shows Muted Sensor / Prediction Only when a sensor field holds no usable reading", () => {
    for (const reading of [
      "muted",
      "prediction only",
      "prediction-only",
      "no",
      "unavailable",
      "0",
      "1.2",
      "1,25",
      "-0.4",
      "-999",
      "yes",
      "true",
      "observation",
      "1.2 kn",
      "1.2 kn at 2026-08-26T11:14:21Z",
      "live",
      " live ",
      "Live",
      "measured",
      "observed",
    ]) {
      const sensor = sensorStatus(reading);
      expect(sensor, String(reading)).toEqual({ muted: true, badge: MUTED_SENSOR_BADGE });
      expect(needsHumanVerification(sensor)).toBe(true);
    }
  });

  it("hides the badge when a live reading is present", () => {
    for (const reading of [LIVE_READING, ` ${LIVE_READING} `, "1,25 m/s at 2026-08-26T11:14:21Z from tide gauge"]) {
      const sensor = sensorStatus(reading);
      expect(sensor, reading).toEqual({ muted: false, badge: null });
      expect(needsHumanVerification(sensor)).toBe(false);
    }
  });

  it("does not change the verdict when the sensor is muted or live", () => {
    const fields = {
      stop_lat: "41.9192",
      stop_lon: "8.7386",
      stop_zone_mrgid: "5677",
      record_lat: "41.9263991",
      record_lon: "8.7376029",
      record_zone_mrgid: "5677",
      record_extracted_at: "2026-08-26T11:14:21Z",
      record_validated: "yes",
    };
    const muted = parseEvidence({ ...fields, sensor_reading: "muted" });
    const live = parseEvidence({ ...fields, sensor_reading: LIVE_READING });
    expect(muted.ok && live.ok).toBe(true);
    if (!muted.ok || !live.ok) {
      return;
    }
    const without = assessEvidence(muted.evidence, NOW, { id: "x" });
    const withReading = assessEvidence(live.evidence, NOW, { id: "x" });
    expect(without.verdict).toBe("READY");
    expect(withReading.verdict).toBe("READY");
    expect(withReading.reasons).toEqual(without.reasons);
    expect(without.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    expect(withReading.sensor.badge).toBeNull();
  });
});

describe("built-in cases and assess-landfall", () => {
  it("shows the Ajaccio record before background pages, and does not show the geocoding endpoint", () => {
    const ajaccio = landfallCases.find((item) => item.id === "ajaccio");
    expect(ajaccio).toBeDefined();
    expect(ajaccio).not.toHaveProperty("port_citations");
    expect(raw.supplementaryContext.caseId).toBe("ajaccio");
    const geocode = "https://data.geopf.fr/geocodage/search";
    expect(raw.supplementaryContext.items.some((item) => item.url === geocode && item.cite === false)).toBe(true);
    const shown = raw.supplementaryContext.items.filter((item) => item.cite !== false);
    expect(shown.some((item) => item.url === geocode)).toBe(false);
    const result = evaluateLandfall(ajaccio!, NOW);
    expect(result.verdict).toBe("READY");
    expect(result.verdictSource).toEqual({ url: DOUANE, title: "Ajaccio", host: "douane.gouv.fr" });
    expect(result.citations.map((citation) => citation.url).sort()).toEqual(shown.map((item) => item.url).sort());
    expect(result.citations.map((citation) => [citation.rank, citation.authority])).toEqual([
      [1, "public_authority"],
      [1, "public_authority"],
      [3, "other"],
      [3, "other"],
      [3, "other"],
    ]);
    expect(result.citations[0]?.url).toContain("premar-mediterranee.gouv.fr");
    expect(result.citations[1]?.url).toBe("https://www.data.gouv.fr/datasets/base-adresse-nationale");
    expect(result.citations.map((citation) => citation.url)).not.toContain(DOUANE);
    expect(result.citations.map((citation) => citation.url)).not.toContain(geocode);
    expect(result.citations.find((citation) => citation.url.includes("premar-mediterranee"))).toMatchObject({
      title: "Arrêté préfectoral n° 286/2026",
      rank: 1,
      authority: "public_authority",
    });
    expect(result.sensor).toEqual({ muted: false, badge: null });

    const fields = evidenceToFields(evidenceFromCase(ajaccio!));
    const parsed = parseEvidence(fields);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const again = assessEvidence(parsed.evidence, NOW, { id: "ajaccio", name: "Ajaccio" });
    expect(again.citations.find((citation) => citation.url.includes("premar-mediterranee"))?.title).toBe(
      "Arrêté préfectoral n° 286/2026",
    );
  });

  it("shows the Marigot record as the verdict source and keeps BLOCKED", () => {
    const marigot = evaluateLandfall(landfallCases.find((item) => item.id === "marigot")!, NOW);
    expect(marigot.verdict).toBe("BLOCKED");
    expect(marigot.verdictSource).toEqual({ url: ANGUILLA, title: "Road Bay", host: "gov.uk" });
    expect(marigot.citations).toEqual([]);
    expect(marigot.sensor.badge).toBeNull();
  });

  it("returns the ranked citations and the badge from assess-landfall", async () => {
    const ajaccio = (await rovoHandler({ caseId: "ajaccio" })) as {
      readOnly: boolean;
      assessment: {
        verdict: string;
        verdictSource: { url: string } | null;
        citations: Array<{ rank: number; url: string }>;
        sensor: { badge: string | null };
      };
    };
    const marigot = (await rovoHandler({ caseId: "marigot" })) as {
      readOnly: boolean;
      assessment: {
        verdict: string;
        verdictSource: { url: string } | null;
        citations: Array<{ rank: number; url: string }>;
        sensor: { badge: string | null };
      };
    };
    expect(ajaccio.readOnly).toBe(true);
    expect(ajaccio.assessment.verdict).toBe("READY");
    expect(ajaccio.assessment.verdictSource).toMatchObject({ url: DOUANE });
    expect(ajaccio.assessment.citations[0]).toMatchObject({
      rank: 1,
      url: "https://premar-mediterranee.gouv.fr/uploads/mediterranee/arretes/a3004b33544c479c5308b9c47ed93121.pdf",
    });
    expect(ajaccio.assessment.citations.find((citation) => citation.url === AJACCIO_CCI)).toMatchObject({ rank: 3 });
    expect(ajaccio.assessment.citations.some((citation) => citation.url === DOUANE)).toBe(false);
    expect(ajaccio.assessment.sensor.badge).toBeNull();
    expect(marigot.readOnly).toBe(true);
    expect(marigot.assessment.verdict).toBe("BLOCKED");
    expect(marigot.assessment.verdictSource).toMatchObject({ url: ANGUILLA });
    expect(marigot.assessment.citations).toEqual([]);
    expect(marigot.assessment.sensor.badge).toBeNull();
  });
});

describe("assess-landfall authority value", () => {
  it("calls a gov, mil or gouv host a public authority, never a port authority", async () => {
    const ajaccio = (await rovoHandler({ caseId: "ajaccio" })) as {
      assessment: { citations: Array<{ url: string; authority: string }> };
    };
    const ban = ajaccio.assessment.citations.find(
      (citation) => citation.url === "https://www.data.gouv.fr/datasets/base-adresse-nationale",
    );
    expect(ban).toMatchObject({ authority: "public_authority" });
    expect(JSON.stringify(ajaccio)).not.toContain("port_authority");
    expect(citationAuthority("https://www.data.gouv.fr/datasets/base-adresse-nationale")).toBe("public_authority");
  });
});

describe("the issue panel renders both", () => {
  it("renders each citation as a link and the sensor badge as a lozenge", () => {
    const ui = readFileSync("src/frontend/index.tsx", "utf8");
    expect(ui).toContain("Source used for this verdict");
    expect(ui).toContain("Background pages (not used for this verdict)");
    expect(ui).toContain("public-authority host (gov, mil, gouv)");
    expect(ui).toContain("assessment.verdictSource.url");
    expect(ui).toContain("assessment.citations.map((citation) => (");
    expect(ui).toContain("<Link key={citation.url} href={citation.url}>");
    expect(ui).toContain("response.verdictCreated");
    expect(ui).toContain("response.verificationCreated");
    expect(ui).toContain("{assessment.sensor.badge ? (");
    expect(ui).toContain("<Lozenge appearance=\"moved\" isBold>");
    expect(ui).toContain("{assessment.sensor.badge}");
    expect(ui).toContain("Create the human verification subtask");
  });
});

describe("the panel shows the rank class in words", () => {
  it("prefixes each background page with its class, not a list number", () => {
    const ui = readFileSync("src/frontend/index.tsx", "utf8");
    expect(ui).toContain("{`${AUTHORITY_LABEL[citation.authority]} · ${citation.title}`}");
    expect(ui).not.toContain("${citation.rank}.");
    expect(ui).toContain('public_authority: "Public authority"');
    expect(ui).toContain('hydrographic_service: "Hydrographic service"');
    expect(ui).toContain('other: "Other source"');
  });
});

describe("the verdict source link names its host", () => {
  it("labels the record link with its host and does not list the same URL again", () => {
    const ui = readFileSync("src/frontend/index.tsx", "utf8");
    expect(ui).toContain("{`${assessment.verdictSource.title}, official record (${assessment.verdictSource.host})`}");
    expect(ui).toContain("source.url && source.url !== assessment.verdictSource?.url ? (");
  });
});

describe("src/domain stays copyable", () => {
  it("does not import Forge or call fetch, and only reaches domain or data", () => {
    const files = readdirSync("src/domain").filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const text = readFileSync(`src/domain/${name}`, "utf8");
      expect(text, name).not.toMatch(/@forge\//);
      expect(text, name).not.toMatch(/\bfetch\s*\(/);
      for (const match of text.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = match[1];
        expect(spec.startsWith("./") || spec.startsWith("../data/"), `${name} imports ${spec}`).toBe(true);
      }
    }
  });
});
