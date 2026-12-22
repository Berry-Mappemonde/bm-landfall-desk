import { describe, expect, it } from "vitest";
import {
  handleReportForm,
  signReportFormLink,
  verifyReportFormSignature,
} from "../src/report-form-webtrigger";
import {
  DEFAULT_REPORT_TYPE_ID,
  capTogglePrefillText,
  renderReportFormHtml,
  reportToggleHrefWithPrefill,
  resolveReportTypeId,
  resolveTabId,
  translateDefaultReportDescription,
  translateDefaultReportSummary,
} from "../src/report-form-html";

const SECRET = "test-report-form-hmac-secret";
const PAGE = "https://app.blueintelligence.online/";

function queryOf(href: string): URLSearchParams {
  const decoded = href.replace(/&amp;/g, "&");
  return new URLSearchParams(decoded.slice(decoded.indexOf("?") + 1));
}

function toggleHrefs(html: string): { fr: string; en: string } {
  const nav = html.slice(html.indexOf('<nav class="lang"'), html.indexOf("</nav>"));
  const hrefs = [...nav.matchAll(/<a href="([^"]*)"/g)].map((match) => match[1]);
  expect(hrefs).toHaveLength(2);
  return { fr: hrefs[0], en: hrefs[1] };
}

function pageScript(html: string): string {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  expect(scripts).toHaveLength(1);
  return scripts[0];
}

function signedQuery(extra: Record<string, string>): Record<string, string> {
  const lang = extra.lang === "fr" ? "fr" : "en";
  const reportType =
    resolveReportTypeId(extra.customfield_10049 ?? extra.reportType, DEFAULT_REPORT_TYPE_ID) ?? DEFAULT_REPORT_TYPE_ID;
  const tab = resolveTabId(extra.customfield_10050 ?? extra.tab) ?? "";
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const signed = signReportFormLink({ secret: SECRET, exp, lang, reportType, tab });
  return { ...extra, lang, sig: signed.sig, exp: String(signed.exp) };
}

async function getForm(query: Record<string, string>) {
  return handleReportForm(
    { method: "GET", queryParameters: signedQuery(query) },
    {
      hmacSecret: () => SECRET,
      turnstileSiteKey: () => "test-turnstile-site-key",
      turnstileSecretKey: () => "test-turnstile-secret-key",
    },
  );
}

describe("report form FR/EN toggle keeps default Summary and Description in the displayed language", () => {
  it("translates the bare default summary both ways", () => {
    expect(translateDefaultReportSummary("Signalement Blue Intelligence", "en")).toBe("Blue Intelligence report");
    expect(translateDefaultReportSummary("Blue Intelligence report", "fr")).toBe("Signalement Blue Intelligence");
    expect(translateDefaultReportSummary("Signalement Blue Intelligence", "fr")).toBe("Signalement Blue Intelligence");
    expect(translateDefaultReportSummary("Blue Intelligence report", "en")).toBe("Blue Intelligence report");
  });

  it("translates a default summary with its tab label, keeping the tab in the new language", () => {
    expect(translateDefaultReportSummary("Signalement Blue Intelligence — Projets", "en")).toBe(
      "Blue Intelligence report — Projects",
    );
    expect(translateDefaultReportSummary("Blue Intelligence report — Projects", "fr")).toBe(
      "Signalement Blue Intelligence — Projets",
    );
    expect(translateDefaultReportSummary("Signalement Blue Intelligence — Capitaineries", "en")).toBe(
      "Blue Intelligence report — Offices",
    );
    expect(translateDefaultReportSummary("Blue Intelligence report — Offices", "fr")).toBe(
      "Signalement Blue Intelligence — Capitaineries",
    );
    expect(translateDefaultReportSummary("Signalement Blue Intelligence — Ports d’entrée", "en")).toBe(
      "Blue Intelligence report — Ports of entry",
    );
    expect(translateDefaultReportSummary("Blue Intelligence report — MPA", "fr")).toBe("Signalement Blue Intelligence — AMP");
    expect(translateDefaultReportSummary("Blue Intelligence report — Formalities", "fr")).toBe(
      "Signalement Blue Intelligence — Formalités",
    );
  });

  it("never changes a summary edited by the user", () => {
    for (const custom of [
      "Le téléphone de la marina est faux",
      "Signalement Blue Intelligence urgent",
      "Signalement Blue Intelligence — Mon onglet",
      "Blue Intelligence report — Projects (please check)",
      " Signalement Blue Intelligence",
      "",
    ]) {
      expect(translateDefaultReportSummary(custom, "en")).toBe(custom);
      expect(translateDefaultReportSummary(custom, "fr")).toBe(custom);
    }
  });

  it("translates an untouched default description (Tab/Onglet and Page lines) both ways", () => {
    const fr = `Onglet: Projets\nPage: ${PAGE}`;
    const en = `Tab: Projects\nPage: ${PAGE}`;
    expect(translateDefaultReportDescription(fr, "en")).toBe(en);
    expect(translateDefaultReportDescription(en, "fr")).toBe(fr);
    expect(translateDefaultReportDescription(`Onglet: Marinas\nPage: ${PAGE}`, "en")).toBe(`Tab: Marinas\nPage: ${PAGE}`);
    expect(translateDefaultReportDescription(`Page: ${PAGE}`, "fr")).toBe(`Page: ${PAGE}`);
    const featureFr = `Onglet: Marinas\nNom: Marina One\nIdentifiant: m1\nCoordonnées: 14.60000, -61.07000\nPage: ${PAGE}`;
    const featureEn = `Tab: Marinas\nName: Marina One\nID: m1\nCoordinates: 14.60000, -61.07000\nPage: ${PAGE}`;
    expect(translateDefaultReportDescription(featureFr, "en")).toBe(featureEn);
    expect(translateDefaultReportDescription(featureEn, "fr")).toBe(featureFr);
  });

  it("never changes a description edited by the user", () => {
    for (const custom of [
      `Onglet: Projets\nPage: ${PAGE}\nLe lien est cassé.`,
      "Ma description",
      "Onglet: quelque chose",
      `Tab: Projects\n\nPage: ${PAGE}`,
    ]) {
      expect(translateDefaultReportDescription(custom, "en")).toBe(custom);
      expect(translateDefaultReportDescription(custom, "fr")).toBe(custom);
    }
    expect(translateDefaultReportDescription("", "en")).toBe("");
  });

  it("rewrites only summary and description in the toggle link, keeping lang, sig, exp and the bound fields byte for byte", () => {
    const href = "?customfield_10049=10024&customfield_10050=10026&lang=en&sig=" + "b".repeat(64) + "&exp=1798000000";
    const next = reportToggleHrefWithPrefill(href, "Blue Intelligence report — Projects", "Tab: Projects\nPage: " + PAGE);
    const before = queryOf(href);
    const after = queryOf(next);
    for (const key of ["lang", "sig", "exp", "customfield_10049", "customfield_10050"]) {
      expect(after.get(key)).toBe(before.get(key));
    }
    expect(next.startsWith("?customfield_10049=10024&customfield_10050=10026&lang=en&sig=" + "b".repeat(64) + "&exp=1798000000&")).toBe(
      true,
    );
    expect(after.get("summary")).toBe("Blue Intelligence report — Projects");
    expect(after.get("description")).toBe("Tab: Projects\nPage: " + PAGE);
    const again = reportToggleHrefWithPrefill(next, "", "");
    expect(again).toBe(href);
  });

  it("renders the toggle helpers in the inline page script without eval, under the existing CSP", async () => {
    const response = await getForm({ lang: "fr", summary: "Signalement Blue Intelligence" });
    expect(response.statusCode).toBe(200);
    const script = pageScript(response.body);
    expect(script).toContain("function translateDefaultReportSummary(");
    expect(script).toContain("function translateDefaultReportDescription(");
    expect(script).toContain("function reportToggleHrefWithPrefill(");
    expect(script).toContain('document.querySelectorAll("nav.lang a")');
    expect(script).not.toMatch(/\beval\(|new Function\(/);
    expect(script.indexOf("function reportToggleHrefWithPrefill(")).toBeLessThan(script.lastIndexOf("})();"));
    expect(() => new Function(script)).not.toThrow();
    const csp = response.headers?.["Content-Security-Policy"]?.[0] ?? "";
    expect(csp).toContain("script-src 'unsafe-inline'");
  });

  it("serves signed toggle links whose HMAC stays valid for the new language, with the FR default summary in the query", async () => {
    const response = await getForm({
      lang: "fr",
      customfield_10049: "10024",
      customfield_10050: "10026",
      summary: "Signalement Blue Intelligence — Projets",
      description: `Onglet: Projets\nPage: ${PAGE}`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('value="Signalement Blue Intelligence — Projets"');
    const hrefs = toggleHrefs(response.body);
    const en = queryOf(hrefs.en);
    expect(en.get("lang")).toBe("en");
    expect(en.get("summary")).toBe("Signalement Blue Intelligence — Projets");
    expect(
      verifyReportFormSignature({
        secret: SECRET,
        sig: en.get("sig") ?? "",
        exp: en.get("exp") ?? "",
        lang: "en",
        reportType: "10024",
        tab: "10026",
      }).ok,
    ).toBe(true);

    // The browser rewrites only summary/description on the EN link; following it still verifies.
    const rewritten = reportToggleHrefWithPrefill(
      hrefs.en.replace(/&amp;/g, "&"),
      translateDefaultReportSummary("Signalement Blue Intelligence — Projets", "en"),
      translateDefaultReportDescription(`Onglet: Projets\nPage: ${PAGE}`, "en"),
    );
    const params = queryOf(rewritten);
    expect(params.get("sig")).toBe(en.get("sig"));
    expect(params.get("exp")).toBe(en.get("exp"));
    const followed = await handleReportForm(
      { method: "GET", queryParameters: Object.fromEntries(params.entries()) },
      {
        hmacSecret: () => SECRET,
        turnstileSiteKey: () => "test-turnstile-site-key",
        turnstileSecretKey: () => "test-turnstile-secret-key",
      },
    );
    expect(followed.statusCode).toBe(200);
    expect(followed.body).toContain('lang="en"');
    expect(followed.body).toContain('value="Blue Intelligence report — Projects"');
    expect(followed.body).toContain("Tab: Projects\nPage: " + PAGE);
  });

  it("keeps POST HMAC verification bound to the hidden signed fields after a toggle", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const signed = signReportFormLink({ secret: SECRET, exp, lang: "en", reportType: "10024", tab: "10026" });
    const post = (sig: string) =>
      handleReportForm(
        {
          method: "POST",
          headers: { "content-type": ["application/json"] },
          body: JSON.stringify({
            email: "sailor@example.com",
            summary: "Blue Intelligence report — Projects",
            description: "Tab: Projects",
            reportType: "10024",
            tab: "10026",
            lang: "en",
            company: "filled-so-no-jira-call",
            boundLang: "en",
            boundReportType: signed.reportType,
            boundTab: signed.tab,
            sig,
            exp: String(exp),
            "cf-turnstile-response": "unused",
          }),
        },
        {
          hmacSecret: () => SECRET,
          turnstileSiteKey: () => "test-turnstile-site-key",
          turnstileSecretKey: () => "test-turnstile-secret-key",
          verifyTurnstile: async () => true,
        },
      );
    const ok = await post(signed.sig);
    expect(ok.statusCode).toBe(200);
    const badSig = signed.sig.slice(0, 63) + (signed.sig.endsWith("0") ? "1" : "0");
    const bad = await post(badSig);
    expect(bad.statusCode).toBe(403);
  });

  it("renders the form with the signature hidden fields unchanged", () => {
    const html = renderReportFormHtml({
      lang: "fr",
      email: "",
      summary: "Signalement Blue Intelligence",
      description: "",
      reportTypeId: "10024",
      tabId: "",
      query: { lang: "fr" },
      signature: { sig: "c".repeat(64), exp: "1798000000", boundLang: "fr", boundReportType: "10024", boundTab: "" },
    });
    expect(html).toContain(`<input type="hidden" name="boundLang" value="fr">`);
    expect(html).toContain(`<input type="hidden" name="sig" value="${"c".repeat(64)}">`);
  });
});

describe("report form FR/EN toggle caps the URL length of carried Summary and Description", () => {
  const SIGNED =
    "?customfield_10049=10024&customfield_10050=10026&lang=en&sig=" + "b".repeat(64) + "&exp=1798000000";
  const LIVE_BASE = "https://ed7c1c2b-ce8a-4765-9361-771c44ff64ed.webtrigger.atlassian.app/public/Qup-WzcacOflIXmCcahA-3DPvJc";
  const BOUND = ["lang", "sig", "exp", "customfield_10049", "customfield_10050"];

  function rawParam(href: string, name: string): string | null {
    const query = href.slice(href.indexOf("?") + 1);
    for (const part of query.split("&")) {
      const eq = part.indexOf("=");
      if (eq > 0 && part.slice(0, eq) === name) {
        return part.slice(eq + 1);
      }
    }
    return null;
  }

  function expectWellFormed(text: string) {
    // No unpaired surrogate, and the string survives a UTF-8 round trip.
    for (const ch of Array.from(text)) {
      const code = ch.codePointAt(0) ?? 0;
      expect(code >= 0xd800 && code <= 0xdfff).toBe(false);
    }
    expect(Buffer.from(text, "utf8").toString("utf8")).toBe(text);
  }

  async function renderedToggleHrefs(lang: "fr" | "en") {
    const response = await getForm({
      lang,
      customfield_10049: "10024",
      customfield_10050: "10026",
      summary: lang === "fr" ? "Signalement Blue Intelligence — Projets" : "Blue Intelligence report — Projects",
      description: (lang === "fr" ? "Onglet: Projets" : "Tab: Projects") + "\nPage: " + PAGE,
    });
    expect(response.statusCode).toBe(200);
    const hrefs = toggleHrefs(response.body);
    return { fr: hrefs.fr.replace(/&amp;/g, "&"), en: hrefs.en.replace(/&amp;/g, "&") };
  }

  function carry(href: string, target: "fr" | "en", summary: string, description: string) {
    return reportToggleHrefWithPrefill(
      href,
      translateDefaultReportSummary(summary, target),
      translateDefaultReportDescription(description, target),
    );
  }

  it("caps an oversized 4000-character ASCII description in both FR and EN toggle URLs", async () => {
    const long = "a".repeat(4000);
    const frPage = await renderedToggleHrefs("fr");
    const enPage = await renderedToggleHrefs("en");
    const cases: [string, "fr" | "en"][] = [
      [frPage.en, "en"],
      [enPage.fr, "fr"],
    ];
    for (const [href, target] of cases) {
      const next = carry(href, target, "Le téléphone est faux", long);
      const encoded = rawParam(next, "description") ?? "";
      expect(encoded.length).toBe(1800);
      expect(decodeURIComponent(encoded)).toBe("a".repeat(1800));
      expect(next.length).toBeLessThanOrEqual(3000);
      expect((LIVE_BASE + next).length).toBeLessThan(3500);
      expect(queryOf(next).get("summary")).toBe("Le téléphone est faux");
    }
  });

  it("caps an oversized accented and emoji description within the encoded budget, without broken surrogates", async () => {
    const unit = "éàç€\n😀🌊";
    const long = unit.repeat(Math.ceil(4000 / unit.length)).slice(0, 4000);
    expect(long.length).toBe(4000);
    expect(encodeURIComponent(long).length).toBeGreaterThan(8000);
    const frPage = await renderedToggleHrefs("fr");
    const enPage = await renderedToggleHrefs("en");
    const cases: [string, "fr" | "en"][] = [
      [frPage.en, "en"],
      [enPage.fr, "fr"],
    ];
    for (const [href, target] of cases) {
      const next = carry(href, target, "Résumé modifié", long);
      const encoded = rawParam(next, "description") ?? "";
      expect(encoded.length).toBeLessThanOrEqual(1800);
      expect(encoded.length).toBeGreaterThan(1800 - 12);
      expect(() => decodeURIComponent(encoded)).not.toThrow();
      const decoded = decodeURIComponent(encoded);
      expectWellFormed(decoded);
      expect(Array.from(long).slice(0, Array.from(decoded).length).join("")).toBe(decoded);
      expect(next.length).toBeLessThanOrEqual(3000);
      expect((LIVE_BASE + next).length).toBeLessThan(3500);
      expect(new URL(LIVE_BASE + next).searchParams.get("description")).toBe(decoded);
    }
  });

  it("caps an emoji-only description on a code point boundary", () => {
    const long = "😀".repeat(2000);
    const next = reportToggleHrefWithPrefill(SIGNED, "Résumé", long);
    const decoded = decodeURIComponent(rawParam(next, "description") ?? "");
    expect(encodeURIComponent(decoded).length).toBeLessThanOrEqual(1800);
    expect(decoded).toBe("😀".repeat(150));
    expectWellFormed(decoded);
  });

  it("caps an oversized summary (> 200 characters) by code points and encoded length", () => {
    const ascii = reportToggleHrefWithPrefill(SIGNED, "s".repeat(300), "Courte");
    expect(queryOf(ascii).get("summary")).toBe("s".repeat(200));

    const accented = reportToggleHrefWithPrefill(SIGNED, "é".repeat(300), "Courte");
    expect(queryOf(accented).get("summary")).toBe("é".repeat(200));
    expect((rawParam(accented, "summary") ?? "").length).toBe(1200);

    const symbols = reportToggleHrefWithPrefill(SIGNED, "€".repeat(300), "Courte");
    const encodedSymbols = rawParam(symbols, "summary") ?? "";
    expect(encodedSymbols.length).toBeLessThanOrEqual(1800);
    expect(decodeURIComponent(encodedSymbols)).toBe("€".repeat(200));

    const emoji = reportToggleHrefWithPrefill(SIGNED, "😀".repeat(300), "Courte");
    const decodedEmoji = decodeURIComponent(rawParam(emoji, "summary") ?? "");
    expect(Array.from(decodedEmoji).length).toBeLessThanOrEqual(200);
    expect((rawParam(emoji, "summary") ?? "").length).toBeLessThanOrEqual(1800);
    expectWellFormed(decodedEmoji);

    expect(capTogglePrefillText("abc", 200, 1800)).toBe("abc");
    expect(capTogglePrefillText("a\uD83Db", 0, 1800)).toBe("ab");
  });

  it("keeps the relative href within 3000 characters even when both fields are oversized and the query is long", () => {
    const longQuery = SIGNED + "&page=" + encodeURIComponent("https://app.blueintelligence.online/" + "p".repeat(1500));
    const next = reportToggleHrefWithPrefill(longQuery, "€".repeat(200), "€\n".repeat(2000));
    expect(next.length).toBeLessThanOrEqual(3000);
    for (const key of BOUND) {
      expect(rawParam(next, key)).toBe(rawParam(SIGNED, key));
    }
    expect(() => decodeURIComponent(rawParam(next, "description") ?? "")).not.toThrow();
  });

  it("leaves short default and custom texts completely intact", async () => {
    const frPage = await renderedToggleHrefs("fr");
    const defaults = carry(frPage.en, "en", "Signalement Blue Intelligence — Projets", "Onglet: Projets\nPage: " + PAGE);
    expect(queryOf(defaults).get("summary")).toBe("Blue Intelligence report — Projects");
    expect(queryOf(defaults).get("description")).toBe("Tab: Projects\nPage: " + PAGE);
    const bare = carry(frPage.en, "en", "Signalement Blue Intelligence", "");
    expect(queryOf(bare).get("summary")).toBe("Blue Intelligence report");

    const customSummary = "Le téléphone de la marina est faux — à vérifier";
    const customDescription = "Onglet: Projets\nPage: " + PAGE + "\nLe numéro affiché n'est plus attribué.\nMerci ! 😀";
    const targets: ("en" | "fr")[] = ["en", "fr"];
    for (const target of targets) {
      const next = carry(frPage[target], target, customSummary, customDescription);
      expect(queryOf(next).get("summary")).toBe(customSummary);
      expect(queryOf(next).get("description")).toBe(customDescription);
    }

    // A 200-character accented summary and a description just under the encoded budget stay whole.
    const fullSummary = "é".repeat(200);
    const fitting = "ligne accentuée éàç\n".repeat(8);
    expect(encodeURIComponent(fitting).length).toBeLessThanOrEqual(1800);
    const kept = reportToggleHrefWithPrefill(SIGNED, fullSummary, fitting);
    expect(queryOf(kept).get("summary")).toBe(fullSummary);
    expect(queryOf(kept).get("description")).toBe(fitting);
  });

  it("keeps the HMAC-bound parameters byte for byte identical when summary and description are truncated", async () => {
    const frPage = await renderedToggleHrefs("fr");
    const before = frPage.en;
    const next = carry(before, "en", "S".repeat(400), "Dé".repeat(2000));
    for (const key of BOUND) {
      expect(rawParam(next, key)).toBe(rawParam(before, key));
    }
    const stripPrefill = (href: string) =>
      href
        .slice(href.indexOf("?") + 1)
        .split("&")
        .filter((part) => !part.startsWith("summary=") && !part.startsWith("description="))
        .join("&");
    expect(stripPrefill(next)).toBe(stripPrefill(before));
    expect((rawParam(next, "description") ?? "").length).toBeLessThanOrEqual(1800);
    const params = queryOf(next);
    expect(
      verifyReportFormSignature({
        secret: SECRET,
        sig: params.get("sig") ?? "",
        exp: params.get("exp") ?? "",
        lang: "en",
        reportType: "10024",
        tab: "10026",
      }).ok,
    ).toBe(true);
    const followed = await handleReportForm(
      { method: "GET", queryParameters: Object.fromEntries(params.entries()) },
      {
        hmacSecret: () => SECRET,
        turnstileSiteKey: () => "test-turnstile-site-key",
        turnstileSecretKey: () => "test-turnstile-secret-key",
      },
    );
    expect(followed.statusCode).toBe(200);
    expect(followed.body).toContain('lang="en"');
  });

  it("serialises the cap helper into the inline page script without eval", async () => {
    const response = await getForm({ lang: "fr" });
    const script = pageScript(response.body);
    expect(script).toContain("function capTogglePrefillText(");
    expect(script).not.toMatch(/\beval\(|new Function\(/);
    expect(() => new Function(script)).not.toThrow();
  });
});
