import {
  FRAME, MARINA, parseCorrection, problem, project, propose, shift, unproject,
  type Correction, type Edit, type Position, type Problem,
} from "../src/domain/correction";
import { drawChart, renderProof } from "./chart";
import { coordinate, jiraDraft } from "./ticket";

const element = (id: string) => document.getElementById(id)!;
const field = (id: string) => element(id) as HTMLInputElement | HTMLTextAreaElement;
const map = element("map") as HTMLCanvasElement;
const pen = map.getContext("2d");
const editor = element("editor");
const review = element("review");
const error = element("error");
let fr = true;
let prepared: Correction | null = null;
let reopened: Correction | null = null;

const messages: Record<Problem | "capture" | "file", [string, string]> = {
  position: ["Saisissez deux coordonnées décimales (6 décimales maximum).", "Enter two coordinates with up to six decimal places."],
  range: ["Placez le repère à l’intérieur du plan, à distance des bords.", "Place the pin inside the chart, away from the edges."],
  vhf: ["Laissez le canal vide ou entrez un entier de 1 à 99.", "Leave VHF blank or enter an integer from 1 to 99."],
  unchanged: ["Modifiez la position ou ajoutez un canal VHF.", "Change the position or add a VHF channel."],
  justification: ["Ajoutez un motif sur une ligne (300 caractères maximum).", "Enter a reason on one line (up to 300 characters)."],
  source: ["Ajoutez une source sur une ligne (180 caractères maximum).", "Enter a source on one line (up to 180 characters)."],
  capture: ["Échec de la création de la preuve. Aucun fichier préparé.", "Could not generate proof. No files prepared."],
  file: ["GeoJSON invalide. Sélectionnez un export complet de cette version du bac à sable.", "Invalid GeoJSON. Choose a complete export from this sandbox version."],
};
const example = {
  reason: ["Aligner la fiche de la marina sur le plan de la capitainerie.", "Align the marina record with the harbour office plan."],
  source: ["Plan fictif de la capitainerie, 21 déc. 2026", "Fictional harbour plan, 21 Dec 2026"],
};

function decimal(value: string) {
  const text = value.trim().replace(",", ".");
  return /^-?\d+(\.\d{1,6})?$/.test(text) ? Number(text) : NaN;
}

function read(): Edit {
  const vhf = field("vhf").value.trim();
  return {
    lat: decimal(field("lat").value),
    lon: decimal(field("lon").value),
    vhf: !vhf ? null : /^\d{1,2}$/.test(vhf) ? Number(vhf) : NaN,
    justification: field("reason").value.replace(/\r?\n/g, " "),
    source: field("source").value,
  };
}

function showError(reason: keyof typeof messages | null) {
  error.textContent = reason ? messages[reason][fr ? 0 : 1] : "";
  error.hidden = !reason;
}

function redraw() {
  const edit = read();
  const issue = problem(edit);
  const point = issue === "range" || issue === "position" ? null : edit;
  const movement = point && shift(point);
  const format = (n: number) => n.toLocaleString(fr ? "fr" : "en", { maximumFractionDigits: 1 });
  element("distance").textContent = movement ? format(movement.geometry_shift_m) + " m" : "—";
  element("bearing").textContent = movement?.bearing_deg == null ? "—" : format(movement.bearing_deg) + "°";
  element("channel").textContent = edit.vhf && Number.isInteger(edit.vhf) ? "— → " + edit.vhf : "—";
  showError(issue);
  if (!pen) return showError("capture");
  pen.setTransform(map.width / FRAME.width, 0, 0, map.height / FRAME.height, 0, 0);
  drawChart(pen, point, "both", fr);
}

function setPoint(p: Position) {
  field("lat").value = String(p.lat);
  field("lon").value = String(p.lon);
  prepared = null;
  redraw();
}

function reset() {
  field("reason").value = example.reason[fr ? 0 : 1];
  field("source").value = example.source[fr ? 0 : 1];
  field("vhf").value = "9";
  setPoint({ lat: 16.242, lon: -61.5314 });
}

function cursor(event: PointerEvent) {
  const rect = map.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FRAME.width / rect.width,
    y: (event.clientY - rect.top) * FRAME.height / rect.height,
  };
}

// Preserve the grab offset so picking up the head of the marker never moves its tip.
let grab: { x: number; y: number } | null = null;
map.onpointerdown = (event) => {
  if (event.button !== 0 || !event.isPrimary) return;
  const p = cursor(event);
  const pin = project(read());
  map.setPointerCapture(event.pointerId);
  const hit = Math.abs(p.x - pin.x) < 21 && pin.y - p.y >= 0 && pin.y - p.y < 48;
  grab = hit ? { x: pin.x - p.x, y: pin.y - p.y } : { x: 0, y: 0 };
  if (!hit) setPoint(unproject(p.x, p.y));
};
map.onpointermove = (event) => {
  if (!grab || !map.hasPointerCapture(event.pointerId)) return;
  const p = cursor(event);
  setPoint(unproject(p.x + grab.x, p.y + grab.y));
};
map.onlostpointercapture = () => { grab = null; };
map.onkeydown = (event) => {
  const delta = { ArrowRight: [1,0], ArrowLeft: [-1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[event.key];
  if (!delta) return;
  event.preventDefault();
  const current = read();
  const { x, y } = project(["position", "range"].includes(problem(current) ?? "") ? MARINA : current);
  const step = event.shiftKey ? 10 : 1;
  setPoint(unproject(x + step * delta[0], y + step * delta[1]));
};

function clearFiles() {
  for (const id of ["png", "geo", "jira"]) {
    const link = element(id) as HTMLAnchorElement;
    if (link.href.startsWith("blob:")) URL.revokeObjectURL(link.href);
    link.removeAttribute("href");
  }
  element("proof").replaceChildren();
  element("ticket").textContent = "";
  field("json").value = "";
}

function editing() {
  clearFiles();
  reopened = null;
  review.hidden = true;
  editor.hidden = element("tools").hidden = false;
  redraw();
}

function preview() {
  clearFiles();
  try {
    if (!reopened && !prepared) {
      const edit = read();
      const issue = problem(edit);
      if (issue) return showError(issue);
      prepared = propose(edit, crypto.randomUUID(), new Date().toISOString());
    }
    const proposal = reopened ?? prepared;
    const json = JSON.stringify(proposal, null, 2);
    if (!proposal || !parseCorrection(json)) throw new Error("Invalid draft");
    const proof = renderProof(proposal, fr);
    const png = proof.toDataURL("image/png");
    if (!png.startsWith("data:image/png;base64,") || proof.getContext("2d")?.isContextLost?.()) {
      throw new Error("PNG unavailable");
    }
    const draft = jiraDraft(proposal, fr);
    proof.setAttribute("aria-label", fr ? "Comparatif avant et après" : "Before and after comparison");
    element("proof").replaceChildren(proof);
    element("before").textContent = coordinate(proposal.features[0]);
    element("after").textContent = coordinate(proposal.features[1]);
    const { geometry_shift_m, bearing_deg } = proposal.metadata;
    element("movement").textContent = geometry_shift_m + " m" + (bearing_deg === null ? "" : " · " + bearing_deg + "°");
    element("why").textContent = proposal.metadata.justification;
    element("evidence").textContent = proposal.metadata.source_note;
    element("reopened").hidden = !reopened;
    element("ticket").textContent = draft;
    field("json").value = json;
    element("png").setAttribute("href", png);
    element("geo").setAttribute("href", URL.createObjectURL(new Blob([json], { type: "application/geo+json" })));
    element("jira").setAttribute("href", URL.createObjectURL(new Blob([draft], { type: "text/plain;charset=utf-8" })));
    editor.hidden = element("tools").hidden = true;
    review.hidden = false;
    element("ready").focus();
  } catch {
    editing();
    showError("capture");
  }
}

function language(french: boolean) {
  if (fr === french) return;
  const previous = fr ? 0 : 1;
  fr = french;
  document.documentElement.lang = fr ? "fr" : "en";
  for (const item of Array.from(document.querySelectorAll<HTMLElement>("[data-en]"))) {
    item.dataset.fr ??= item.textContent!;
    item.textContent = fr ? item.dataset.fr : item.dataset.en!;
  }
  document.title = document.querySelector("h1")!.textContent + " · BM Landfall Desk";
  map.setAttribute("aria-label", fr ? "Position proposée" : "Proposed position");
  element("fr").setAttribute("aria-pressed", String(fr));
  element("en").setAttribute("aria-pressed", String(!fr));
  if (!review.hidden) return preview();
  // Never translate or replace user-entered evidence.
  if (!prepared) {
    for (const key of ["reason", "source"] as const) {
      if (field(key).value === example[key][previous]) field(key).value = example[key][fr ? 0 : 1];
    }
  }
  redraw();
}

element("edit").oninput = () => { prepared = null; redraw(); };
element("edit").onsubmit = event => { event.preventDefault(); preview(); };
const fileInput = element("file") as HTMLInputElement;
element("load").onclick = () => fileInput.click();
fileInput.onchange = async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  try {
    reopened = file.size <= 8192 ? parseCorrection(await file.text()) : null;
  } catch {
    reopened = null;
  }
  if (!reopened) return showError("file");
  preview();
};
element("example").onclick = reset;
element("original").onclick = () => setPoint(MARINA);
element("back").onclick = () => { editing(); element("prepare").focus(); };
element("fr").onclick = () => language(true);
element("en").onclick = () => language(false);
field("json").onclick = () => field("json").select();
map.setAttribute("aria-label", "Position proposée");
reset();
