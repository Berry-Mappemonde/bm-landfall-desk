import { describe, expect, it } from "vitest";
import {
  handleReportForm,
  signReportFormLink,
  verifyReportFormSignature,
} from "../src/report-form-webtrigger";
import {
  DEFAULT_REPORT_TYPE_ID,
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
