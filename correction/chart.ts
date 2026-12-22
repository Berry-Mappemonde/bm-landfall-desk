import { FRAME, MARINA, project, type Correction, type Position } from "../src/domain/correction";

type Pen = CanvasRenderingContext2D;
type View = "both" | "before" | "after";
const ink = "#102f47";
const orange = "#c54b23";
const blue = "#075da7";

function line(c: Pen, path: string, stroke: string, width: number) {
  c.strokeStyle = stroke;
  c.lineWidth = width;
  c.stroke(new Path2D(path));
}

function box(c: Pen, x: number, y: number, w: number, h: number, color: string, radius = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  c.fill();
}

function text(c: Pen, label: string, x: number, y: number, size: number, color = ink, weight = 600) {
  c.font = `${weight} ${size}px -apple-system, "Segoe UI", sans-serif`;
  c.fillStyle = color;
  c.fillText(label, x, y);
}

// A synthetic harbour plan. All editor and proof views share the same vector drawing.
// No tiles, remote fonts, geographic services or user-provided markup.
function harbour(c: Pen) {
  const shore = "M-10 -10H730V91L651 133H603V185H579V105H318V139H259V222H286V309H153L106 350H-10Z";
  const breakwater = "M730 188L687 228L665 277L537 357L543 370L683 291L730 294Z";
  const island = "M-10 412Q56 384 104 404T179 446L195 467H-10Z";
  box(c, 0, 0, 720, 450, "#a9dbe1");
  c.lineJoin = "round";
  for (const path of [shore, breakwater, island]) {
    for (const [colour, width] of [["#b8e4e7", 140], ["#c8eceb", 75], ["#dbf0e7", 26], ["#9ab6a8", 2]] as const) {
      line(c, path, colour, width);
    }
    c.fillStyle = "#f2eddc";
    c.fill(new Path2D(path));
  }
  // Green spaces, blocks and service roads on the quays.
  c.fillStyle = "#c8dfbe";
  c.fill(new Path2D("M0 0H111V72H0Z M0 256H107V326L85 345H0Z M527 0H720V61H527Z M0 430Q68 400 118 431L151 450H0Z M720 219L681 266L720 266Z"));
  const roads = "M0 86H306L340 72H720 M119 0V182L138 215V310L93 350 M218 0V229L240 249H286 M0 177H240 M0 239H230 M336 0V76 M518 0V74";
  line(c, roads, "#dfd9ca", 13);
  line(c, roads, "#fffefa", 10);
  for (const [x,y,w,h] of [
    [132,10,39,22], [184,10,21,22], [132,42,73,28], [235,4,41,66], [285,22,34,48],
    [350,5,65,49], [428,5,32,35], [466,5,35,55], [326,83,52,15], [389,83,95,15],
    [13,103,63,29], [83,103,22,55], [13,140,59,18], [137,100,69,23], [138,129,45,35],
    [234,99,51,25], [14,193,92,24], [145,190,60,32], [153,256,49,38], [215,285,55,13],
    [612,85,31,35], [652,84,23,20],
  ]) {
    box(c, x+2, y+3, w, h, "#dbd5c5", 2);
    box(c, x, y, w, h, "#d1cabb", 2);
    box(c, x+1, y+1, w-2, h-3, "#e4decd", 2);
  }
  for (const [x,y] of [[18,40],[42,36],[75,50],[53,59],[30,290],[62,274],[78,309],[563,40],[593,24],[681,41],[46,428]]) {
    box(c, x, y, 20, 20, "#b0d2a7", 10);
    box(c, x-5, y+3, 13, 13, "#a4c89c", 7);
  }

  // Pontoons and slips, in local metres.
  const docks = "M312 105H576 M352 105V244 M421 105V182 M484 105V235 M550 105V211 M259 163H315 M259 205H315 M286 288H371";
  line(c, docks, "#819da2", 7);
  line(c, docks, "#fffcf1", 4);
  for (const [x,count] of [[352,8],[421,4],[484,8],[550,6]]) {
    for (let i = 0; i < count; i++) {
      for (const side of [-1, 1]) {
        if ((i + x + side) % 4 === 0) continue;
        const y = 119 + i * 15;
        const length = 15 + (i + x) % 4 * 3;
        c.save();
        c.translate(x + 6 * side, y);
        c.scale(side, 1);
        c.fillStyle = "#ffffff";
        const hull = new Path2D(`M0 -4H${length-6}L${length} 0L${length-6} 4H0Z`);
        c.fill(hull);
        c.lineWidth = 0.8;
        c.strokeStyle = "#99b9bf";
        c.stroke(hull);
        box(c, 4, -2, 6, 4, "#b6ced5");
        c.restore();
      }
    }
  }
  c.save();
  c.setLineDash([5, 7]);
  line(c, "M225 456Q396 398 441 284T687 187", "#82bfc7", 1.5);
  c.restore();
  for (const [x, y] of [[502, 333], [582, 281], [650, 239], [366, 361], [283, 394]]) {
    box(c, x, y, 7, 7, "#fff", 4);
    box(c, x+1, y+1, 5, 5, "#488c99", 3);
  }
  text(c, "P O I N T E - À - P I T R E", 38, 151, 12, "#696455");
  text(c, "M A R I N A", 451, 280, 13, "#387885");
  for (let x = 40; x < 720; x += 100) line(c, `M${x} 0V450`, "#256d7a20", 1);
  for (let y = 70; y < 450; y += 100) line(c, `M0 ${y}H720`, "#256d7a20", 1);
  // North and a 100 m scale.
  box(c, 652, 14, 48, 66, "#ffffffef", 7);
  text(c, "N", 671, 34, 14);
  c.fillStyle = ink;
  c.fill(new Path2D("M676 39L665 69L676 63L687 69Z"));
  box(c, 16, 397, 124, 39, "#ffffffef", 6);
  text(c, "100 m", 60, 415, 13);
  line(c, "M28 419V425H128V419 M78 419V425", ink, 2);
}

function marker(c: Pen, x: number, y: number, proposed: boolean) {
  c.save();
  c.translate(x, y);
  const shape = new Path2D(proposed
    ? "M0 0C-4 -8 -17 -18 -17 -29A17 17 0 1 1 17 -29C17 -18 4 -8 0 0Z"
    : "M-11 -11H11V11H-11Z");
  c.shadowColor = "#072d4d55";
  c.shadowBlur = 5;
  c.shadowOffsetY = 2;
  c.fillStyle = proposed ? blue : orange;
  c.strokeStyle = "#fff";
  c.lineWidth = 3;
  c.fill(shape);
  c.stroke(shape);
  c.shadowColor = "transparent";
  box(c, -6, proposed ? -35 : -6, 12, 12, "#ffffff", proposed ? 6 : 0);
  c.restore();
}

export function drawChart(c: Pen, point: Position | null, view: View, fr: boolean) {
  c.save();
  c.beginPath();
  c.rect(0, 0, FRAME.width, FRAME.height);
  c.clip();
  harbour(c);
  const before = project(MARINA);
  const after = point && project(point);
  if (after && view === "both") {
    const path = `M${before.x} ${before.y}L${after.x} ${after.y}`;
    line(c, path, "#ffffffcc", 5);
    c.setLineDash([7, 6]);
    line(c, path, ink, 2.5);
    c.setLineDash([]);
  }
  if (view !== "after") marker(c, before.x, before.y, false);
  if (after && view !== "before") marker(c, after.x, after.y, true);
  if (view === "both") {
    box(c, 16, 16, 208, 36, "#fffffff5", 7);
    box(c, 30, 29, 10, 10, orange);
    text(c, fr ? "Actuel" : "Current", 48, 39, 14);
    box(c, 117, 28, 12, 12, blue, 6);
    text(c, fr ? "Proposé" : "Proposed", 136, 39, 14);
  }
  c.restore();
}

export function renderProof(proposal: Correction, fr: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1488;
  canvas.height = 668;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Canvas unavailable");
  box(c, 0, 0, canvas.width, canvas.height, "#fff");
  const { metadata: meta, features } = proposal;
  text(c, "BM Landfall Desk     /     Marinas     /     Pointe-à-Pitre", 20, 36, 24);
  text(c, fr ? "SIMULATION   ·   Ne pas utiliser pour naviguer" : "SAMPLE   ·   Do not use for navigation", 920, 36, 20, orange);
  features.forEach((f, i) => {
    const [lon, lat] = f.geometry.coordinates;
    const x = 16 + i * (FRAME.width + 16);
    const role = i ? (fr ? "APRÈS" : "AFTER") : (fr ? "AVANT" : "BEFORE");
    text(c, role, x, 80, 20, i ? blue : orange);
    text(c, `Lat ${lat}°     Lon ${lon}°      VHF ${f.properties.vhf ?? "—"}`, x + 120, 80, 20);
    c.save();
    c.translate(x, 95);
    drawChart(c, { lat, lon }, i ? "after" : "before", fr);
    c.restore();
  });
  const bearing = meta.bearing_deg === null ? "—" : meta.bearing_deg + "°";
  text(c, `${meta.geometry_shift_m} m   /   ${bearing}     ·     ${meta.feature_id}     ·     ${meta.base_version}     ·     ${meta.created_at}`, 18, 588, 22);
  text(c, `NEEDS_REVIEW    /    ${meta.proposal_id}`, 18, 633, 18, "#375770");
  text(c, fr ? "Fond fictif © Berry-Mappemonde" : "Fictional chart © Berry-Mappemonde", 1100, 633, 18, "#375770");
  return canvas;
}
