import type { Correction } from "../src/domain/correction";

export function coordinate(f: Correction["features"][number]): string {
  const [lon, lat] = f.geometry.coordinates;
  return `Lat ${lat}° · Lon ${lon}° · VHF ${f.properties.vhf ?? "—"}`;
}

export function jiraDraft({ metadata: m, features }: Correction, fr: boolean): string {
  const [before, after] = features;
  const bearing = m.bearing_deg === null ? "—" : m.bearing_deg + "°";
  return [
    `[${fr ? "EXEMPLE" : "SAMPLE"}] ${fr ? "Correction cartographique" : "Map correction"} — ${m.layer} — ${before.properties.name}`,
    `${fr ? "Brouillon" : "Draft"} · ${m.status} · ${m.proposal_id}`,
    `${m.feature_id} · ${m.base_version} · ${m.created_at}`,
    "",
    `${fr ? "Avant" : "Before"} · ${coordinate(before)}`,
    `${fr ? "Après" : "After"} · ${coordinate(after)}`,
    `${fr ? "Déplacement" : "Shift"} · ${m.geometry_shift_m} m · ${bearing}`,
    "",
    `${fr ? "Motif" : "Reason"} · ${m.justification}`,
    `Source · ${m.source_note}`,
    "",
    `${fr ? "À joindre manuellement" : "Attach manually"} · before-after.png + correction.geojson`,
    fr ? "Vérifier la source, la version et le déplacement. Documenter la décision et son motif."
       : "Check the source, version and shift. Record the decision and its reason.",
    fr ? "Données fictives. Aucun ticket créé. Aucune modification à appliquer."
       : "Fictional data. No issue created. No change to apply.",
  ].join("\n");
}
