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
import { parseEvidence } from "../src/domain/evidence";
import { handler as rovoHandler } from "../src/rovo";

const NOW = assessmentDate("2026-12-06");
const AJACCIO_CCI = "https://ajaccio-port.cci.corsica/acteurs-portuaires/";
const AJACCIO_PROCEDURE = "https://ajaccio-port.cci.corsica/procedure/";
const SHOM = "https://www.shom.fr/";
const NOAA = "https://charts.noaa.gov/ENCs/ENCs.shtml";
const DOUANE =
  "https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de";
const ANGUILLA = "https://www.gov.uk/foreign-travel-advice/anguilla/entry-requirements";

describe("port citation authority", () => {
  it("ranks an official port authority, then a hydrographic service, then any other source", () => {
    const ranked = rankPortCitations([
      { url: NOAA, title: "NOAA ENC" },
      { url: ANGUILLA, title: "UK entry advice" },
      { url: AJACCIO_PROCEDURE, title: "Procédures" },
      { url: DOUANE },
      { url: AJACCIO_CCI, title: "Acteurs portuaires" },
      { url: SHOM, title: "SHOM" },
    ]);
    expect(ranked.map((citation) => citation.rank)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(ranked.map((citation) => citation.authority)).toEqual([
      "port_authority",
      "port_authority",
      "hydrographic_service",
      "hydrographic_service",
      "other",
      "other",
    ]);
    expect(ranked.map((citation) => citation.url)).toEqual([
      AJACCIO_PROCEDURE,
      AJACCIO_CCI,
      NOAA,
      SHOM,
      ANGUILLA,
      DOUANE,
    ]);
    expect(ranked[0]?.title).toBe("Procédures");
    expect(ranked[5]?.title).toContain("douane.gouv.fr");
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
        rank: 1,
        authority: "port_authority",
      },
    ]);
    expect(publisherHost("https://user:pass@shom.fr/secret")).toBe("");
    expect(citationAuthority("https://www.shom.fr/")).toBe("hydrographic_service");
    expect(citationAuthority(ANGUILLA)).toBe("other");
  });
});

describe("muted sensor badge", () => {
  it("shows Muted Sensor / Prediction Only when the reading is missing or not live", () => {
    for (const reading of [undefined, "", "   ", "muted", "prediction only", "prediction-only", "no", "unavailable"]) {
      const sensor = sensorStatus(reading);
      expect(sensor, String(reading)).toEqual({ muted: true, badge: MUTED_SENSOR_BADGE });
      expect(needsHumanVerification(sensor)).toBe(true);
    }
  });

  it("hides the badge when a live reading is present", () => {
    for (const reading of ["0", "1.2", "1,25", "-0.4", " live ", "measured", "observed", "yes", "true"]) {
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
    const muted = parseEvidence(fields);
    const live = parseEvidence({ ...fields, sensor_reading: "1.2" });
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
  it("cites Ajaccio port-authority pages before other stored pages, without changing READY", () => {
    const ajaccio = landfallCases.find((item) => item.id === "ajaccio");
    expect(ajaccio).toBeDefined();
    const known = new Set<string>([
      ...(ajaccio?.primary_record.source_urls ?? []),
      ...(ajaccio?.hidden_records.flatMap((record) => record.source_urls) ?? []),
      ...raw.supplementaryContext.items.map((item) => item.url),
    ]);
    for (const page of ajaccio?.port_citations ?? []) {
      expect(known.has(page.url), page.url).toBe(true);
    }
    const result = evaluateLandfall(ajaccio!, NOW);
    expect(result.verdict).toBe("READY");
    expect(result.citations[0]).toMatchObject({ rank: 1, authority: "port_authority", url: AJACCIO_CCI });
    expect(result.citations.map((citation) => citation.rank)).toEqual([1, 1, 1, 3, 3, 3, 3]);
    expect(result.citations.at(-1)?.url).toBe(DOUANE);
    expect(result.sensor).toEqual({ muted: true, badge: MUTED_SENSOR_BADGE });
  });

  it("cites the Marigot record as another source and keeps BLOCKED", () => {
    const marigot = evaluateLandfall(landfallCases.find((item) => item.id === "marigot")!, NOW);
    expect(marigot.verdict).toBe("BLOCKED");
    expect(marigot.citations).toEqual([
      expect.objectContaining({ url: ANGUILLA, rank: 3, authority: "other" }),
    ]);
    expect(marigot.sensor.badge).toBe(MUTED_SENSOR_BADGE);
  });

  it("returns the ranked citations and the badge from assess-landfall", async () => {
    const ajaccio = (await rovoHandler({ caseId: "ajaccio" })) as {
      readOnly: boolean;
      assessment: { verdict: string; citations: Array<{ rank: number; url: string }>; sensor: { badge: string | null } };
    };
    const marigot = (await rovoHandler({ caseId: "marigot" })) as {
      readOnly: boolean;
      assessment: { verdict: string; citations: Array<{ rank: number }>; sensor: { badge: string | null } };
    };
    expect(ajaccio.readOnly).toBe(true);
    expect(ajaccio.assessment.verdict).toBe("READY");
    expect(ajaccio.assessment.citations[0]).toMatchObject({ rank: 1, url: AJACCIO_CCI });
    expect(ajaccio.assessment.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    expect(marigot.readOnly).toBe(true);
    expect(marigot.assessment.verdict).toBe("BLOCKED");
    expect(marigot.assessment.citations.every((citation) => citation.rank === 3)).toBe(true);
    expect(marigot.assessment.sensor.badge).toBe(MUTED_SENSOR_BADGE);
  });
});

describe("the issue panel renders both", () => {
  it("renders each citation as a link and the sensor badge as a lozenge", () => {
    const ui = readFileSync("src/frontend/index.tsx", "utf8");
    expect(ui).toContain("assessment.citations.map((citation) => (");
    expect(ui).toContain("<Link key={citation.url} href={citation.url}>");
    expect(ui).toContain("{`${citation.rank}. ${citation.title}`}");
    expect(ui).toContain("{assessment.sensor.badge ? (");
    expect(ui).toContain("<Lozenge appearance=\"moved\" isBold>");
    expect(ui).toContain("{assessment.sensor.badge}");
    expect(ui).toContain("Create the human verification subtask");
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
