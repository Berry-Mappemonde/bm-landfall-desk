/** Same radius as bm-harbor-spatial (`earth_radius_km` in the bundle). */
export const EARTH_RADIUS_KM = 6371.0;

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const la1 = a.lat * rad;
  const la2 = b.lat * rad;
  const dla = la2 - la1;
  const dlo = (b.lon - a.lon) * rad;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Initial great-circle bearing, clockwise from true north. */
export function initialBearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const from = a.lat * rad;
  const to = b.lat * rad;
  const delta = (b.lon - a.lon) * rad;
  const east = Math.sin(delta) * Math.cos(to);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(delta);
  return (Math.atan2(east, north) / rad + 360) % 360;
}
