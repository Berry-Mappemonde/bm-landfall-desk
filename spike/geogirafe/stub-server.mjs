// Spike only. Local stand-in for the services GeoGirafe 1.3.0 needs to edit a layer:
// OGC API Features (read, replace), a WMS that draws SVG, and the static viewer files.
// Listens on 127.0.0.1 and writes one file, sandbox/proposals.geojson. Fictional data only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const HOST = "127.0.0.1";
export const PORT = 8123;
const CRS84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
const GEOJSON = "application/geo+json";
const SCHEMA_REL = "http://www.opengis.net/def/rel/ogc/1.0/schema";
const MAX_BODY = 64 * 1024;
const MAX_POINTS = 500;
const COLLECTIONS = { stopovers: "Point", route_legs: "LineString" };
const CONFORMANCE = [
  "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core",
  "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson",
  // GeoGirafe refuses every write unless this class is declared. The stub only implements replace.
  "http://www.opengis.net/spec/ogcapi-features-4/1.0/conf/create-replace-delete",
  "http://www.opengis.net/spec/ogcapi-features-5/1.0/conf/schemas",
];
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".wasm": "application/wasm",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
};
// Blocks every outside request the viewer might make (news, basemaps, street view).
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; worker-src 'self' blob:; "
  + "style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:";

class HttpError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

function isPosition(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
    && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
}

/** Returns why a geometry is unacceptable, or null. Nothing is repaired. */
export function geometryProblem(geometry, type) {
  if (!geometry || geometry.type !== type) return `Expected a ${type}.`;
  const { coordinates } = geometry;
  if (type === "Point") return isPosition(coordinates) ? null : "Invalid lon/lat position.";
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_POINTS) {
    return `A line needs 2 to ${MAX_POINTS} positions.`;
  }
  if (!coordinates.every(isPosition)) return "Invalid lon/lat position.";
  if (coordinates.some((p, i) => i && p[0] === coordinates[i - 1][0] && p[1] === coordinates[i - 1][1])) {
    return "Consecutive positions are identical.";
  }
  return null;
}

/** Fails on a damaged sandbox instead of silently falling back to the fixture. */
function load(file) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const ids = new Set();
  const valid = data?.type === "FeatureCollection" && data.label === "illustrative" && Array.isArray(data.features)
    && data.features.every(f => {
      const fresh = typeof f?.id === "string" && !ids.has(f.id);
      ids.add(f?.id);
      return fresh && Object.hasOwn(COLLECTIONS, f.collection) && !geometryProblem(f.geometry, COLLECTIONS[f.collection])
        && f.properties?.data_label === "illustrative" && Number.isSafeInteger(f.properties.base_version);
    });
  if (!valid) throw new Error(`Refusing to serve an invalid sandbox: ${file}`);
  return data;
}

function schema(base, name) {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${base}/ogc/collections/${name}/schema`,
    type: "object",
    title: name,
    properties: {
      id: { type: "string", "x-ogc-role": "id", readOnly: true, "x-ogc-propertySeq": 1 },
      name: { type: "string", readOnly: true, "x-ogc-propertySeq": 2 },
      data_label: { type: "string", readOnly: true, "x-ogc-propertySeq": 3 },
      // GeoGirafe sends no If-Match. It does return read-only form values, so the version travels here.
      base_version: { type: "integer", readOnly: true, "x-ogc-propertySeq": 4 },
      geometry: { format: `geometry-${COLLECTIONS[name].toLowerCase()}`, "x-ogc-role": "primary-geometry" },
    },
  };
}

function collection(base, name) {
  const url = `${base}/ogc/collections/${name}`;
  return {
    id: name, title: name, description: "Illustrative, fictional data", itemType: "feature",
    crs: [CRS84], storageCrs: CRS84,
    links: [
      { rel: "self", type: "application/json", href: url },
      { rel: "items", type: GEOJSON, href: `${url}/items` },
      { rel: SCHEMA_REL, type: "application/schema+json", href: `${url}/schema` },
    ],
  };
}

const publicFeature = ({ type, id, geometry, properties }) => ({ type, id, geometry, properties });
const positions = geometry => geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates;

function numbers(text, count) {
  const values = (text ?? "").split(",").map(part => part.trim() ? Number(part) : NaN);
  if (values.length !== count || !values.every(Number.isFinite)) throw new HttpError(400, "Invalid numeric parameter.");
  return values;
}

function selectItems(features, query) {
  for (const key of ["crs", "bbox-crs"]) {
    if (query.has(key) && query.get(key) !== CRS84) throw new HttpError(400, "Only CRS84 is supported.");
  }
  let found = features;
  if (query.has("bbox")) {
    const [west, south, east, north] = numbers(query.get("bbox"), 4);
    found = found.filter(f => {
      const lon = positions(f.geometry).map(p => p[0]);
      const lat = positions(f.geometry).map(p => p[1]);
      return Math.min(...lon) <= east && Math.max(...lon) >= west && Math.min(...lat) <= north && Math.max(...lat) >= south;
    });
  }
  if (query.has("limit")) {
    const limit = Number(query.get("limit"));
    if (!Number.isInteger(limit) || limit < 1) throw new HttpError(400, "Invalid limit.");
    found = found.slice(0, limit);
  }
  return found;
}

/** Minimal GetMap. SVG keeps the stub free of an image library. */
function drawMap(features, query) {
  const q = new Map([...query].map(([key, value]) => [key.toUpperCase(), value]));
  if (q.get("REQUEST") !== "GetMap") throw new HttpError(400, "Only WMS GetMap is supported.");
  const crs = q.get("CRS") ?? q.get("SRS");
  if (crs !== "EPSG:4326" && crs !== "CRS:84") throw new HttpError(400, "Only EPSG:4326 and CRS:84 are supported.");
  let [west, south, east, north] = numbers(q.get("BBOX"), 4);
  // WMS 1.3.0 orders EPSG:4326 as latitude, longitude.
  if (q.get("VERSION") === "1.3.0" && crs === "EPSG:4326") [south, west, north, east] = [west, south, east, north];
  const [width, height] = numbers(`${q.get("WIDTH")},${q.get("HEIGHT")}`, 2);
  if (!(west < east && south < north && width > 0 && height > 0 && width <= 8192 && height <= 8192)) {
    throw new HttpError(400, "Invalid map extent.");
  }
  const layers = (q.get("LAYERS") ?? "").split(",");
  const pixel = ([lon, lat]) => [(lon - west) / (east - west) * width, (north - lat) / (north - south) * height];
  const shapes = features.filter(f => layers.includes(f.collection)).map(f => {
    const points = positions(f.geometry).map(pixel);
    return f.geometry.type === "Point"
      ? `<circle cx="${points[0][0]}" cy="${points[0][1]}" r="7" fill="#d9480f"/>`
      : `<polyline points="${points.map(p => p.join(",")).join(" ")}" fill="none" stroke="#1864ab" stroke-width="4"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes.join("")}</svg>`;
}

async function readJson(request) {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== GEOJSON) {
    throw new HttpError(415, `Send ${GEOJSON}.`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "Body too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON.");
  }
}

export function createStub({
  sandboxFile = join(here, "sandbox", "proposals.geojson"),
  viewerDir = join(here, "vendor", "htdocs"),
} = {}) {
  if (!existsSync(sandboxFile)) {
    mkdirSync(dirname(sandboxFile), { recursive: true });
    writeFileSync(sandboxFile, readFileSync(join(here, "fixture.geojson")));
  }
  let data = load(sandboxFile);

  function replace(feature, body) {
    if (body?.type !== "Feature" || (body.id !== undefined && body.id !== feature.id)) {
      throw new HttpError(400, "Expected this GeoJSON Feature.");
    }
    const problem = geometryProblem(body.geometry, COLLECTIONS[feature.collection]);
    if (problem) throw new HttpError(422, problem);
    const version = body.properties?.base_version;
    if (!Number.isSafeInteger(version)) throw new HttpError(428, "base_version is required.");
    if (version !== feature.properties.base_version) {
      throw new HttpError(409, `Outdated base_version ${version}. Current is ${feature.properties.base_version}. Reload first.`);
    }
    // Only geometry is editable. Every other stored property stays as it was.
    const next = {
      ...feature,
      geometry: { type: body.geometry.type, coordinates: body.geometry.coordinates },
      properties: { ...feature.properties, base_version: version + 1 },
    };
    const updated = { ...data, features: data.features.map(f => f === feature ? next : f) };
    writeFileSync(sandboxFile, JSON.stringify(updated, null, 2) + "\n");
    data = updated;
  }

  async function route(request, response) {
    const { port } = request.socket.address();
    const host = `${HOST}:${port}`;
    const base = `http://${host}`;
    // Refuse DNS rebinding and other sites writing to this local server.
    if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== base)) {
      throw new HttpError(403, `Open ${base} directly.`);
    }
    const send = (status, type, body, headers = {}) => {
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    const json = (body, type = "application/json") => send(200, type, JSON.stringify(body));
    if (!URL.canParse(request.url, base)) throw new HttpError(400, "Invalid URL.");
    const url = new URL(request.url, base);
    const allow = (...methods) => {
      const header = { Allow: [...methods, "OPTIONS"].join(", ") };
      if (request.method === "OPTIONS") {
        response.writeHead(204, header).end();
        return false;
      }
      if (methods.includes(request.method)) return true;
      send(405, "application/json", JSON.stringify({ detail: "Method not allowed." }), header);
      return false;
    };

    const item = /^\/ogc\/collections\/([a-z_]+)(?:\/(schema|items)(?:\/([\w-]+))?)?$/.exec(url.pathname);
    if (item && Object.hasOwn(COLLECTIONS, item[1])) {
      const [, name, part, id] = item;
      const own = data.features.filter(f => f.collection === name);
      if (part === "items" && id) {
        const feature = own.find(f => f.id === id);
        if (!feature) throw new HttpError(404, "Unknown feature.");
        if (!allow("GET", "PUT")) return;
        if (request.method === "GET") return json(publicFeature(feature), GEOJSON);
        if (url.searchParams.has("crs") && url.searchParams.get("crs") !== CRS84) throw new HttpError(400, "Only CRS84 is supported.");
        const body = await readJson(request);
        // Look the feature up again: another save may have landed while this body was arriving.
        replace(data.features.find(f => f.id === id), body);
        response.writeHead(204).end();
        return;
      }
      if (!allow("GET")) return;
      if (part === "schema" && !id) return json(schema(base, name), "application/schema+json");
      if (part === "items") {
        return json({ type: "FeatureCollection", features: selectItems(own, url.searchParams).map(publicFeature) }, GEOJSON);
      }
      if (!part) return json(collection(base, name));
    }
    if (url.pathname.startsWith("/ogc") || url.pathname === "/wms") {
      if (!allow("GET")) return;
      switch (url.pathname) {
        case "/ogc":
          return json({ title: "GeoGirafe spike stub · illustrative data", links: [
            { rel: "self", type: "application/json", href: `${base}/ogc` },
            { rel: "conformance", type: "application/json", href: `${base}/ogc/conformance` },
            { rel: "data", type: "application/json", href: `${base}/ogc/collections` },
          ] });
        case "/ogc/conformance": return json({ conformsTo: CONFORMANCE });
        case "/ogc/collections": return json({
          links: [{ rel: "self", type: "application/json", href: `${base}/ogc/collections` }],
          collections: Object.keys(COLLECTIONS).map(name => collection(base, name)),
        });
        case "/wms": return send(200, "image/svg+xml", drawMap(data.features, url.searchParams));
        default: throw new HttpError(404, "Not found.");
      }
    }

    if (!allow("GET", "HEAD")) return;
    if (url.pathname === "/config.desktop.json") return json({});
    if (url.pathname === "/config.json" || url.pathname === "/themes.json") {
      return send(200, MIME[".json"], readFileSync(join(here, url.pathname)));
    }
    let relative;
    try { relative = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname); } catch { throw new HttpError(400, "Invalid path."); }
    const root = resolve(viewerDir);
    const file = resolve(root, `.${relative}`);
    if (relative.includes("\0") || !file.startsWith(root + sep) || !extname(file) || !existsSync(file)) throw new HttpError(404, "Not found.");
    return send(200, MIME[extname(file)] ?? "application/octet-stream", readFileSync(file), { "Content-Security-Policy": CSP });
  }

  return createServer((request, response) => {
    route(request, response).catch(error => {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      if (response.headersSent) return response.destroy();
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ detail: status === 500 ? "Stub failure. See the terminal." : error.message }));
    });
  });
}

export function listen(server, port = PORT) {
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, HOST, () => done(server.address()));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(here, "vendor", "htdocs", "index.html"))) {
    console.error("GeoGirafe is not downloaded. Run spike/geogirafe/fetch-viewer.sh first.");
    process.exit(1);
  }
  const { address, port } = await listen(createStub());
  console.log(`Illustrative data only. Open http://${address}:${port}/  (Ctrl+C stops it)`);
}
