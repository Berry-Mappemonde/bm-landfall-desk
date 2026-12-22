/**
 * Self-contained bilingual HTML for the public BMLT report form.
 * No Forge imports. CSS and form logic are inlined. When a Turnstile site
 * key is configured, the page loads the Cloudflare widget script from
 * https://challenges.cloudflare.com/turnstile/v0/api.js.
 */

export type ReportLang = "en" | "fr";

export interface ReportFormSignatureFields {
  sig: string;
  exp: string;
  boundLang: string;
  boundReportType: string;
  boundTab: string;
}

export interface ReportFormPrefill {
  lang: ReportLang;
  email: string;
  summary: string;
  description: string;
  reportTypeId: string;
  tabId: string;
  query: Record<string, string>;
  signature?: ReportFormSignatureFields;
  turnstileSiteKey?: string;
  langHrefs?: { fr: string; en: string };
}

export interface ReportTypeOption {
  id: string;
  slug: string;
  en: string;
  fr: string;
}

export interface TabOption {
  id: string;
  slug: string;
  en: string;
  fr: string;
}

export const REPORT_TYPES: readonly ReportTypeOption[] = [
  { id: "10020", slug: "missing", en: "Missing information", fr: "Information manquante" },
  { id: "10021", slug: "misplaced", en: "Misplaced information", fr: "Information mal placée" },
  { id: "10022", slug: "closed", en: "Closed or outdated", fr: "Fermé ou obsolète" },
  { id: "10023", slug: "bug", en: "Bug", fr: "Anomalie" },
  { id: "10024", slug: "support", en: "Support", fr: "Assistance" },
  { id: "10025", slug: "other", en: "Other", fr: "Autre" },
];

export const BI_TABS: readonly TabOption[] = [
  { id: "10026", slug: "projects", en: "Projects", fr: "Projets" },
  { id: "10027", slug: "marinas", en: "Marinas", fr: "Marinas" },
  { id: "10028", slug: "capitaineries", en: "Capitaineries", fr: "Capitaineries" },
  { id: "10029", slug: "formalities", en: "Formalities", fr: "Formalités" },
  { id: "10030", slug: "amp", en: "AMP", fr: "AMP" },
  { id: "10031", slug: "science", en: "Science", fr: "Science" },
  { id: "10032", slug: "climatology", en: "Climatology", fr: "Climatologie" },
  { id: "10033", slug: "other", en: "Other", fr: "Autre" },
];

export const DEFAULT_REPORT_TYPE_ID = "10024";
export const PUBLIC_CONTACT = "contact@berrymappemonde.org";

const COPY = {
  en: {
    title: "Report an error or send feedback",
    subtitle: "Blue Intelligence / Berry-Mappemonde",
    email: "Email",
    reportType: "Report type",
    tab: "Blue Intelligence tab",
    tabNone: "Not specified",
    attachment: "Attachment (optional)",
    attachmentHint: "Image, PDF or text, max 2 MB",
    summary: "Summary",
    description: "Description",
    send: "Send",
    sending: "Sending…",
    privacy: `We use your email only to follow up on this report. Contact: ${PUBLIC_CONTACT}`,
    required: "Please fill in a valid email and a summary.",
    tooBig: "The attachment must be 2 MB or smaller.",
    badType: "Attachment must be PNG, JPEG, WebP, GIF, PDF or plain text.",
    failed: "The report could not be sent.",
    turnstile: "Please complete the anti-spam check.",
    rate: "Too many reports. Please wait a few minutes.",
    thanks: "Thank you. Ticket",
    another: "Submit another report",
    attachWarn: "The ticket was created, but the attachment could not be uploaded.",
    langFr: "FR",
    langEn: "EN",
  },
  fr: {
    title: "Signaler une erreur ou envoyer un avis",
    subtitle: "Blue Intelligence / Berry-Mappemonde",
    email: "E-mail",
    reportType: "Type de signalement",
    tab: "Onglet Blue Intelligence",
    tabNone: "Non précisé",
    attachment: "Pièce jointe (facultatif)",
    attachmentHint: "Image, PDF ou texte, 2 Mo max",
    summary: "Résumé",
    description: "Description",
    send: "Envoyer",
    sending: "Envoi…",
    privacy: `Nous utilisons votre e-mail uniquement pour le suivi de ce signalement. Contact : ${PUBLIC_CONTACT}`,
    required: "Indiquez un e-mail valide et un résumé.",
    tooBig: "La pièce jointe doit faire 2 Mo au maximum.",
    badType: "Pièce jointe : PNG, JPEG, WebP, GIF, PDF ou texte brut.",
    failed: "Le signalement n'a pas pu être envoyé.",
    turnstile: "Veuillez terminer la vérification anti-spam.",
    rate: "Trop de signalements. Réessayez dans quelques minutes.",
    thanks: "Merci. Ticket",
    another: "Envoyer un autre signalement",
    attachWarn: "Le ticket a été créé, mais la pièce jointe n'a pas pu être envoyée.",
    langFr: "FR",
    langEn: "EN",
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveReportTypeId(raw: string | undefined, fallback = DEFAULT_REPORT_TYPE_ID): string | undefined {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const value = raw.trim();
  const byId = REPORT_TYPES.find((entry) => entry.id === value);
  if (byId) {
    return byId.id;
  }
  const bySlug = REPORT_TYPES.find((entry) => entry.slug === value.toLowerCase());
  return bySlug?.id;
}

export function resolveTabId(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }
  const value = raw.trim();
  const byId = BI_TABS.find((entry) => entry.id === value);
  if (byId) {
    return byId.id;
  }
  const bySlug = BI_TABS.find((entry) => entry.slug === value.toLowerCase());
  return bySlug?.id;
}

export function reportTypeLabel(id: string, lang: ReportLang): string {
  const entry = REPORT_TYPES.find((item) => item.id === id);
  return entry ? entry[lang] : id;
}

export function tabLabel(id: string, lang: ReportLang): string {
  const entry = BI_TABS.find((item) => item.id === id);
  return entry ? entry[lang] : id;
}

/**
 * Default prefill translation for the in-form FR/EN toggle.
 *
 * The FR/EN links are full navigations that keep the original query string, so
 * a default summary such as "Signalement Blue Intelligence" stayed in the
 * language of the signed link. These functions are serialised into the page
 * script with Function.prototype.toString, so they must stay self-contained:
 * no imports, no outer variables, and no TypeScript-only runtime syntax.
 *
 * Defaults produced by the Blue Intelligence report button:
 *   summary:     "<Blue Intelligence report|Signalement Blue Intelligence>[ — <tab label>]"
 *   description: "Tab: <label>" / "Onglet: <label>" and "Page: <url>" lines
 *                (plus "Name"/"ID"/"Coordinates" lines for a selected feature).
 * A value is translated only when it matches a known default exactly; edited
 * text is returned unchanged.
 */
export function reportPrefillDefaults(): {
  summary: Record<"en" | "fr", string>;
  tabs: Record<"en" | "fr", string>[];
  lines: Record<"en" | "fr", string>[];
} {
  return {
    summary: { en: "Blue Intelligence report", fr: "Signalement Blue Intelligence" },
    // Tab labels: Blue Intelligence app prefill labels first, then Forge form labels.
    tabs: [
      { en: "Projects", fr: "Projets" },
      { en: "Marinas", fr: "Marinas" },
      { en: "Offices", fr: "Capitaineries" },
      { en: "Ports of entry", fr: "Ports d\u2019entr\u00e9e" },
      { en: "Ports of entry", fr: "Ports d'entr\u00e9e" },
      { en: "MPA", fr: "AMP" },
      { en: "Science", fr: "Science" },
      { en: "Climatology", fr: "Climatologie" },
      { en: "Other", fr: "Autre" },
      { en: "Capitaineries", fr: "Capitaineries" },
      { en: "Formalities", fr: "Formalit\u00e9s" },
      { en: "AMP", fr: "AMP" },
    ],
    lines: [
      { en: "Tab", fr: "Onglet" },
      { en: "Name", fr: "Nom" },
      { en: "ID", fr: "Identifiant" },
      { en: "Coordinates", fr: "Coordonn\u00e9es" },
      { en: "Page", fr: "Page" },
    ],
  };
}

export function translateDefaultReportSummary(value: string, targetLang: string): string {
  var defaults = reportPrefillDefaults();
  var target: "en" | "fr" = targetLang === "fr" ? "fr" : "en";
  var langs: ("en" | "fr")[] = ["en", "fr"];
  for (var i = 0; i < langs.length; i += 1) {
    var from: "en" | "fr" = langs[i];
    var prefix = defaults.summary[from];
    if (value === prefix) {
      return defaults.summary[target];
    }
    var head = prefix + " \u2014 ";
    if (value.indexOf(head) === 0) {
      var label = value.slice(head.length);
      for (var j = 0; j < defaults.tabs.length; j += 1) {
        if (defaults.tabs[j][from] === label) {
          return defaults.summary[target] + " \u2014 " + defaults.tabs[j][target];
        }
      }
    }
  }
  return value;
}

export function translateDefaultReportDescription(value: string, targetLang: string): string {
  var defaults = reportPrefillDefaults();
  var target: "en" | "fr" = targetLang === "fr" ? "fr" : "en";
  if (value === "") {
    return value;
  }
  var lines = value.split("\n");
  var out: string[] = [];
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    var translated: string | null = null;
    for (var k = 0; k < defaults.lines.length && translated === null; k += 1) {
      var entry = defaults.lines[k];
      var prefixes: ("en" | "fr")[] = ["en", "fr"];
      for (var p = 0; p < prefixes.length && translated === null; p += 1) {
        var from: "en" | "fr" = prefixes[p];
        var head = entry[from] + ": ";
        if (line.indexOf(head) !== 0) {
          continue;
        }
        var rest = line.slice(head.length);
        if (entry.en !== "Tab") {
          translated = entry[target] + ": " + rest;
          continue;
        }
        for (var j = 0; j < defaults.tabs.length; j += 1) {
          if (defaults.tabs[j][from] === rest) {
            translated = entry[target] + ": " + defaults.tabs[j][target];
            break;
          }
        }
      }
    }
    if (translated === null) {
      return value;
    }
    out.push(translated);
  }
  return out.join("\n");
}

/**
 * Caps a Summary or Description carried in a FR/EN toggle URL.
 *
 * The cap is measured on the URL-encoded length, because accented letters,
 * newlines and emoji expand 3x to 12x once percent-encoded. Truncation walks
 * Unicode code points (Array.from), so a surrogate pair is never split, and
 * the value is encoded only after truncation, so percent-encoding is never
 * cut. Unpaired surrogates, which encodeURIComponent rejects, are dropped.
 * A maxCodePoints of 0 means no code point limit.
 */
export function capTogglePrefillText(value: string, maxCodePoints: number, maxEncoded: number): string {
  var chars = Array.from(String(value || ""));
  var safe: string[] = [];
  for (var i = 0; i < chars.length; i += 1) {
    try {
      encodeURIComponent(chars[i]);
      safe.push(chars[i]);
    } catch (error) {
      // drop unpaired surrogates
    }
  }
  if (maxCodePoints > 0 && safe.length > maxCodePoints) {
    safe = safe.slice(0, maxCodePoints);
  }
  while (safe.length > 0 && encodeURIComponent(safe.join("")).length > maxEncoded) {
    safe.pop();
  }
  return safe.join("");
}

export function reportToggleHrefWithPrefill(href: string, summary: string, description: string): string {
  var hashIndex = href.indexOf("#");
  var hash = hashIndex >= 0 ? href.slice(hashIndex) : "";
  var base = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
  var qIndex = base.indexOf("?");
  var path = qIndex >= 0 ? base.slice(0, qIndex) : base;
  var query = qIndex >= 0 ? base.slice(qIndex + 1) : "";
  var kept = query.split("&").filter(function (part) {
    if (part === "") {
      return false;
    }
    var key = part.split("=")[0];
    try {
      key = decodeURIComponent(key.replace(/\+/g, " "));
    } catch (error) {
      // keep the raw key
    }
    return key !== "summary" && key !== "description";
  });
  // Length caps, measured on the encoded values (see capTogglePrefillText):
  // - summary: at most 200 code points (the input maxlength) and 1800 encoded
  //   characters (200 three-byte characters encode to 9 x 200 = 1800, so a
  //   summary that fits the input is never shortened);
  // - description: at most 1800 encoded characters;
  // - the whole relative toggle href: at most 3000 characters. With the live
  //   webtrigger origin and path (104 characters) the absolute URL stays
  //   around 3100 characters, well under common 4-8 KB request-line limits.
  // Only the description is shortened further to meet the href budget, then
  // the summary if the href is still too long. Other parameters are untouched.
  var cappedSummary = capTogglePrefillText(summary, 200, 1800);
  var cappedDescription = capTogglePrefillText(description, 0, 1800);
  function buildToggleHref(nextSummary: string, nextDescription: string): string {
    var parts = kept.slice();
    if (nextSummary !== "") {
      parts.push("summary=" + encodeURIComponent(nextSummary));
    }
    if (nextDescription !== "") {
      parts.push("description=" + encodeURIComponent(nextDescription));
    }
    return path + (parts.length ? "?" + parts.join("&") : "") + hash;
  }
  var hrefMax = 3000;
  var next = buildToggleHref(cappedSummary, cappedDescription);
  if (next.length > hrefMax && cappedDescription !== "") {
    var descriptionChars = Array.from(cappedDescription);
    while (descriptionChars.length > 0 && next.length > hrefMax) {
      descriptionChars.pop();
      next = buildToggleHref(cappedSummary, descriptionChars.join(""));
    }
  }
  if (next.length > hrefMax && cappedSummary !== "") {
    var summaryChars = Array.from(cappedSummary);
    while (summaryChars.length > 0 && next.length > hrefMax) {
      summaryChars.pop();
      next = buildToggleHref(summaryChars.join(""), "");
    }
  }
  return next;
}

export function parseLang(raw: string | undefined): ReportLang {
  return raw?.trim().toLowerCase() === "fr" ? "fr" : "en";
}

function optionList(
  options: readonly { id: string; en: string; fr: string }[],
  selected: string,
  lang: ReportLang,
  emptyLabel?: string,
): string {
  const items = emptyLabel
    ? [`<option value="">${escapeHtml(emptyLabel)}</option>`]
    : [];
  for (const option of options) {
    const mark = option.id === selected ? " selected" : "";
    items.push(`<option value="${escapeHtml(option.id)}"${mark}>${escapeHtml(option[lang])}</option>`);
  }
  return items.join("");
}

function toggleHref(query: Record<string, string>, lang: ReportLang): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "lang" || value === "") {
      continue;
    }
    params.set(key, value);
  }
  params.set("lang", lang);
  return `?${params.toString()}`;
}

const TOGGLE_PREFILL_HELPERS = [
  reportPrefillDefaults,
  translateDefaultReportSummary,
  translateDefaultReportDescription,
  capTogglePrefillText,
  reportToggleHrefWithPrefill,
]
  .map((fn) => fn.toString())
  .join("\n");

export function renderReportFormHtml(prefill: ReportFormPrefill): string {
  const lang = prefill.lang;
  const t = COPY[lang];
  const reportTypeId = prefill.reportTypeId || DEFAULT_REPORT_TYPE_ID;
  const htmlLang = lang === "fr" ? "fr" : "en";
  const frHref = escapeHtml(prefill.langHrefs?.fr ?? toggleHref(prefill.query, "fr"));
  const enHref = escapeHtml(prefill.langHrefs?.en ?? toggleHref(prefill.query, "en"));
  const signature = prefill.signature;
  const hiddenSignature = signature
    ? `<input type="hidden" name="sig" value="${escapeHtml(signature.sig)}">
    <input type="hidden" name="exp" value="${escapeHtml(signature.exp)}">
    <input type="hidden" name="boundLang" value="${escapeHtml(signature.boundLang)}">
    <input type="hidden" name="boundReportType" value="${escapeHtml(signature.boundReportType)}">
    <input type="hidden" name="boundTab" value="${escapeHtml(signature.boundTab)}">`
    : "";
  const siteKey = typeof prefill.turnstileSiteKey === "string" ? prefill.turnstileSiteKey.trim() : "";
  const turnstileScript = siteKey
    ? `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
    : "";
  const turnstileWidget = siteKey
    ? `<div class="turnstile"><div class="cf-turnstile" data-sitekey="${escapeHtml(siteKey)}"></div></div>`
    : "";
  const i18nJson = JSON.stringify({
    sending: t.sending,
    send: t.send,
    required: t.required,
    tooBig: t.tooBig,
    badType: t.badType,
    failed: t.failed,
    turnstile: t.turnstile,
    rate: t.rate,
    thanks: t.thanks,
    another: t.another,
    attachWarn: t.attachWarn,
    lang,
  }).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t.title)}</title>
${turnstileScript}
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;background:#fff;color:#0f172a;font:13px/1.35 system-ui,-apple-system,sans-serif}
.page{min-height:100vh;min-height:100dvh;width:100%;display:flex;flex-direction:column}
header{height:52px;max-height:56px;width:100%;background:linear-gradient(90deg,#073B75,#002D62);color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 16px;flex:0 0 52px}
header h1{margin:0;font-size:15px;font-weight:650}
header p{margin:0;font-size:11px;opacity:.85}
.lang a{color:#fff;text-decoration:none;border:1px solid rgba(255,255,255,.45);border-radius:3px;padding:1px 6px;font-size:11px;margin-left:4px}
.lang a[aria-current="true"]{background:#fff;color:#073B75}
.wrap{flex:1;min-height:0;width:100%;display:flex;flex-direction:column;padding:0;margin:0}
.card{flex:1;min-height:0;width:100%;display:flex;flex-direction:column;background:#fff;border-radius:0;padding:12px 16px 10px;box-shadow:none}
.grid{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:minmax(0,1fr) auto auto;gap:8px 20px}
.col{min-width:0;min-height:0;display:flex;flex-direction:column}
.col-main .grow{flex:1;min-height:0;display:flex;flex-direction:column}
.field{margin:0 0 8px}
label{display:block;font-weight:600;margin:0 0 3px;font-size:12px}
input,select,textarea{width:100%;max-width:100%;border:1px solid #cbd5e1;border-radius:4px;padding:6px 8px;font:inherit;background:#fff}
input[type=file]{padding:4px 6px;background:#f8fafc}
textarea{flex:1;min-height:168px;max-height:none;resize:none}
.hint{margin:2px 0 0;color:#64748b;font-size:11px}
.turnstile{grid-column:1/-1;min-height:0;max-width:100%;overflow:hidden}
.cf-turnstile{max-width:100%}
.footer{grid-column:1/-1;display:flex;gap:10px;align-items:center;justify-content:space-between;border-top:1px solid #e2e8f0;padding-top:8px;margin-top:auto}
.privacy{margin:0;color:#475569;font-size:11px;max-width:70%}
button{background:#073B75;color:#fff;border:0;border-radius:4px;padding:7px 14px;font:inherit;font-weight:650;cursor:pointer}
button[disabled]{opacity:.6;cursor:wait}
.msg{margin:6px 0 0;font-size:12px;min-height:16px}
.msg.err{color:#b91c1c}
.msg.ok{color:#166534}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
@media (min-width:768px){
  html,body{overflow:hidden}
}
@media (min-width:768px) and (max-width:1023px){
  .card{padding:10px 12px 8px}
  .grid{gap:8px 12px}
}
@media (max-width:767px){
  html,body{height:auto;overflow-x:hidden}
  .page{min-height:0;height:auto}
  .wrap,.card,.grid,.col,.col-main .grow{flex:none;min-height:0;height:auto}
  .card{padding:10px 12px 4px}
  .msg{margin:4px 0 0}
  .grid{grid-template-columns:1fr;grid-template-rows:auto}
  header{height:auto;max-height:none;min-height:52px;flex:0 0 auto;flex-wrap:wrap;gap:6px;padding:8px 12px}
  input,select,textarea,button{font-size:16px;min-height:40px}
  input[type=file]{padding:8px}
  textarea{min-height:140px;flex:none}
  .footer{flex-direction:column;align-items:stretch;margin-top:8px}
  .privacy{max-width:none}
  button{width:100%}
  .lang{display:flex;gap:6px}
  .lang a{display:inline-flex;align-items:center;justify-content:center;min-height:40px;min-width:40px;font-size:16px;margin-left:0}
}
</style>
</head>
<body>
<div class="page">
<header>
  <div>
    <h1>${escapeHtml(t.title)}</h1>
    <p>${escapeHtml(t.subtitle)}</p>
  </div>
  <nav class="lang" aria-label="Language">
    <a href="${frHref}"${lang === "fr" ? ' aria-current="true"' : ""}>${t.langFr}</a>
    <a href="${enHref}"${lang === "en" ? ' aria-current="true"' : ""}>${t.langEn}</a>
  </nav>
</header>
<main class="wrap">
  <form class="card" id="report-form" action="" method="post" novalidate>
    <div class="hp" aria-hidden="true">
      <label for="company">Company</label>
      <input id="company" name="company" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
    </div>
    ${hiddenSignature}
    <div class="grid">
      <div class="col">
        <div class="field">
          <label for="email">${escapeHtml(t.email)}*</label>
          <input id="email" name="email" type="email" maxlength="254" required value="${escapeHtml(prefill.email)}">
        </div>
        <div class="field">
          <label for="reportType">${escapeHtml(t.reportType)}</label>
          <select id="reportType" name="reportType">${optionList(REPORT_TYPES, reportTypeId, lang)}</select>
        </div>
        <div class="field">
          <label for="tab">${escapeHtml(t.tab)}</label>
          <select id="tab" name="tab">${optionList(BI_TABS, prefill.tabId, lang, t.tabNone)}</select>
        </div>
        <div class="field">
          <label for="attachment">${escapeHtml(t.attachment)}</label>
          <input id="attachment" name="attachment" type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain">
          <p class="hint">${escapeHtml(t.attachmentHint)}</p>
        </div>
      </div>
      <div class="col col-main">
        <div class="field">
          <label for="summary">${escapeHtml(t.summary)}*</label>
          <input id="summary" name="summary" type="text" maxlength="200" required value="${escapeHtml(prefill.summary)}">
        </div>
        <div class="field grow">
          <label for="description">${escapeHtml(t.description)}</label>
          <textarea id="description" name="description" maxlength="4000">${escapeHtml(prefill.description)}</textarea>
        </div>
      </div>
      ${turnstileWidget}
      <div class="footer">
        <p class="privacy">${escapeHtml(t.privacy)}</p>
        <button type="submit" id="send">${escapeHtml(t.send)}</button>
      </div>
    </div>
    <p class="msg" id="status" role="status" aria-live="polite"></p>
  </form>
</main>
</div>
<script>
(function(){
  var I18N=${i18nJson};
  var MAX=2*1024*1024;
  var ALLOWED={ "image/png":1,"image/jpeg":1,"image/webp":1,"image/gif":1,"application/pdf":1,"text/plain":1 };
  var form=document.getElementById("report-form");
  var statusEl=document.getElementById("status");
  var send=document.getElementById("send");
  function show(text, kind){
    statusEl.textContent=text;
    statusEl.className="msg "+(kind||"");
  }
  function validEmail(value){
    return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value) && value.length<=254;
  }
  function readFile(file){
    return new Promise(function(resolve, reject){
      var reader=new FileReader();
      reader.onload=function(){
        var result=String(reader.result||"");
        var comma=result.indexOf(",");
        resolve(comma>=0?result.slice(comma+1):result);
      };
      reader.onerror=function(){ reject(new Error("read")); };
      reader.readAsDataURL(file);
    });
  }

  // FR/EN toggle: carry the current Summary and Description to the other
  // language link, translating untouched default prefills only. Only the
  // summary and description query parameters are rewritten; lang, sig, exp,
  // report type and tab (the HMAC-bound fields) are kept byte for byte.
  var toggleLinks=document.querySelectorAll("nav.lang a");
  function toggleTargetLang(href){
    var m=/[?&]lang=(fr|en)(?:&|$)/.exec(href);
    return m ? m[1] : "en";
  }
  function syncToggleLinks(){
    var summary=String(form.summary.value||"");
    var description=String(form.description.value||"");
    for(var i=0;i<toggleLinks.length;i++){
      var link=toggleLinks[i];
      var href=link.getAttribute("href")||"";
      var target=toggleTargetLang(href);
      link.setAttribute("href", reportToggleHrefWithPrefill(
        href,
        translateDefaultReportSummary(summary, target),
        translateDefaultReportDescription(description, target)
      ));
    }
  }
  if(toggleLinks.length){
    form.summary.addEventListener("input", syncToggleLinks);
    form.description.addEventListener("input", syncToggleLinks);
    for(var t=0;t<toggleLinks.length;t++){
      toggleLinks[t].addEventListener("click", syncToggleLinks);
      toggleLinks[t].addEventListener("auxclick", syncToggleLinks);
    }
    syncToggleLinks();
  }
  form.addEventListener("submit", function(event){
    event.preventDefault();
    var email=String(form.email.value||"").trim();
    var summary=String(form.summary.value||"").trim();
    var description=String(form.description.value||"");
    if(!validEmail(email) || !summary){
      show(I18N.required,"err");
      return;
    }
    var file=form.attachment.files && form.attachment.files[0];
    if(file){
      if(file.size>MAX){ show(I18N.tooBig,"err"); return; }
      if(!ALLOWED[file.type]){ show(I18N.badType,"err"); return; }
    }
    var turnstileEl=form.querySelector('[name="cf-turnstile-response"]');
    var turnstileToken=turnstileEl ? String(turnstileEl.value||"") : "";
    if(!turnstileToken){
      show(I18N.turnstile,"err");
      return;
    }
    send.disabled=true;
    send.textContent=I18N.sending;
    show("","");
    var payload={
      email:email,
      summary:summary,
      description:description,
      reportType:form.reportType.value,
      tab:form.tab.value,
      lang:I18N.lang,
      company:form.company.value,
      sig:form.sig ? String(form.sig.value||"") : "",
      exp:form.exp ? String(form.exp.value||"") : "",
      boundLang:form.boundLang ? String(form.boundLang.value||"") : "",
      boundReportType:form.boundReportType ? String(form.boundReportType.value||"") : "",
      boundTab:form.boundTab ? String(form.boundTab.value||"") : "",
      "cf-turnstile-response":turnstileToken
    };
    var ready=file?readFile(file).then(function(base64){
      payload.attachment={ filename:file.name, contentType:file.type, base64:base64 };
    }):Promise.resolve();
    ready.then(function(){
      return fetch(window.location.href,{
        method:"POST",
        headers:{ "Content-Type":"application/json", "Accept":"application/json" },
        body:JSON.stringify(payload)
      });
    }).then(function(response){
      return response.json().then(function(body){ return { response:response, body:body }; });
    }).then(function(result){
      if(result.response.status===429){
        show(I18N.rate,"err");
        return;
      }
      if(!result.response.ok || !result.body || result.body.ok===false){
        show((result.body && result.body.error) || I18N.failed,"err");
        return;
      }
      var key=result.body.issueKey;
      var text=key ? (I18N.thanks+" "+key) : I18N.thanks;
      if(result.body.attachmentWarning){ text+=" "+I18N.attachWarn; }
      show(text,"ok");
      form.querySelector(".grid").style.display="none";
      var again=document.createElement("button");
      again.type="button";
      again.textContent=I18N.another;
      again.addEventListener("click", function(){ window.location.reload(); });
      statusEl.appendChild(document.createElement("br"));
      statusEl.appendChild(again);
    }).catch(function(){
      show(I18N.failed,"err");
    }).then(function(){
      send.disabled=false;
      send.textContent=I18N.send;
    });
  });
${TOGGLE_PREFILL_HELPERS}
})();
</script>
</body>
</html>`;
}
