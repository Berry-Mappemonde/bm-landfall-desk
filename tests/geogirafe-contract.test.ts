import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStub, geometryProblem, HOST, listen, PORT } from "../spike/geogirafe/stub-server.mjs";

// Runs the real stub on a random local port. GeoGirafe is not needed and nothing leaves this machine.
const CRS84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
const GEOJSON = "application/geo+json";
const spike = join(__dirname, "..", "spike", "geogirafe");
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

let dir: string;
let sandboxFile: string;
let server: Server;
let base: string;
let port: number;

async function start() {
  server = createStub({ sandboxFile, viewerDir: join(dir, "viewer") });
  const address = await listen(server, 0);
  expect(address.address).toBe("127.0.0.1");
  port = address.port;
  base = `http://${HOST}:${port}`;
}
const stop = () => new Promise(done => { server.close(done); server.closeAllConnections(); });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "geogirafe-stub-"));
  sandboxFile = join(dir, "sandbox", "proposals.geojson");
  mkdirSync(join(dir, "viewer"));
  writeFileSync(join(dir, "viewer", "index.html"), "viewer");
  writeFileSync(join(dir, "secret.txt"), "secret");
  await start();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

const get = async (path: string) => (await fetch(base + path)).json();
const point = "/ogc/collections/stopovers/items/stop-a";
const line = "/ogc/collections/route_legs/items/leg-a";
const feature = (geometry: unknown, base_version: unknown = 1) =>
  ({ type: "Feature", geometry, properties: { name: "changed", data_label: "live", base_version } });
const put = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
  method: "PUT", headers: { "Content-Type": GEOJSON, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

describe("what GeoGirafe 1.3.0 reads before it allows an edit", () => {
  it("declares the conformance classes, links and CRS the client looks up", async () => {
    const landing = await get("/ogc?f=json");
    expect(landing.links.map((l: { rel: string }) => l.rel)).toEqual(expect.arrayContaining(["conformance", "data"]));
    const { conformsTo } = await get("/ogc/conformance");
    for (const name of ["1/1.0/conf/core", "1/1.0/conf/geojson", "4/1.0/conf/create-replace-delete", "5/1.0/conf/schemas"]) {
      expect(conformsTo).toContain(`http://www.opengis.net/spec/ogcapi-features-${name}`);
    }
    const { collections } = await get("/ogc/collections");
    expect(collections.map((c: { id: string }) => c.id)).toEqual(["stopovers", "route_legs"]);
    for (const c of collections) {
      expect(c).toMatchObject({ crs: [CRS84], storageCrs: CRS84 });
      expect(c.links).toEqual(expect.arrayContaining([
        expect.objectContaining({ rel: "items", type: GEOJSON }),
        expect.objectContaining({ rel: "http://www.opengis.net/def/rel/ogc/1.0/schema", type: "application/schema+json" }),
      ]));
    }
  });

  it("describes geometry types and returns base_version as a read-only form value", async () => {
    for (const [name, format] of [["stopovers", "geometry-point"], ["route_legs", "geometry-linestring"]]) {
      const { properties } = await get(`/ogc/collections/${name}/schema`);
      expect(properties.geometry).toEqual({ format, "x-ogc-role": "primary-geometry" });
      expect(properties.id["x-ogc-role"]).toBe("id");
      expect(properties.base_version).toMatchObject({ type: "integer", readOnly: true });
    }
  });

  it("offers replace on features only, never create or delete", async () => {
    const allow = async (path: string) => (await fetch(base + path, { method: "OPTIONS" })).headers.get("allow");
    expect(await allow("/ogc/collections/stopovers/items")).toBe("GET, OPTIONS");
    expect(await allow(point)).toBe("GET, PUT, OPTIONS");
    expect((await fetch(base + "/ogc/collections/stopovers/items", { method: "POST" })).status).toBe(405);
    expect((await fetch(base + point, { method: "DELETE" })).status).toBe(405);
  });

  it("points themes.json and config.json at this stub and at collections that exist", async () => {
    const themes = await get("/themes.json");
    expect(themes).toEqual(readJson(join(spike, "themes.json")));
    expect(themes.ogcServers.stub.uses.edit).toEqual({ protocol: "OGC API - Features", url: `http://${HOST}:${PORT}/ogc` });
    const layers = themes.themes[0].children[0].children;
    // GeoGirafe 1.3.0 only edits WMS layers whose `layers` value matches a collection id.
    expect(layers.map((l: { type: string; layers: string }) => [l.type, l.layers])).toEqual([["WMS", "stopovers"], ["WMS", "route_legs"]]);
    const config = await get("/config.json");
    expect(config).toMatchObject({ map: { srid: "EPSG:4326" }, crs: [], basemaps: { OSM: false } });
    expect(await get("/config.desktop.json")).toEqual({});
  });
});

describe("saving to the sandbox", () => {
  it("returns a moved point and a redrawn line unchanged, including after a restart", async () => {
    const moved = { type: "Point", coordinates: [-31.508154565568706, 1.9683993998573848] };
    const redrawn = { type: "LineString", coordinates: [[-32, 0], [-31.002370861114628, 1.1238530048171684], [-29.996753848729455, 0.761054905539329], [-30, 0]] };
    expect((await put(point, feature(moved))).status).toBe(204);
    expect((await put(line, feature(redrawn))).status).toBe(204);
    await stop();
    await start();
    expect((await get(point)).geometry).toEqual(moved);
    const leg = await get(line);
    expect(leg.geometry).toEqual(redrawn);
    // Read-only properties sent by a client are ignored.
    expect(leg.properties).toEqual({ name: "Fictional leg", data_label: "illustrative", base_version: 2 });
  });

  it("refuses an outdated or missing base version and keeps the first save", async () => {
    const first = { type: "Point", coordinates: [-31, 1] };
    expect((await put(point, feature(first))).status).toBe(204);
    const saved = readFileSync(sandboxFile, "utf8");
    const late = { type: "Point", coordinates: [-20, 5] };
    expect((await put(point, feature(late, 1))).status).toBe(409);
    expect((await put(point, feature(late, 3))).status).toBe(409);
    expect((await put(point, feature(late, "2"))).status).toBe(428);
    expect((await put(point, { type: "Feature", geometry: late })).status).toBe(428);
    expect(readFileSync(sandboxFile, "utf8")).toBe(saved);
  });

  it("refuses a slow save when another one lands while its body is arriving", async () => {
    const text = JSON.stringify(feature({ type: "Point", coordinates: [-20, 5] }));
    let slow!: ReturnType<typeof request>;
    const status = new Promise<number | undefined>((done, fail) => {
      slow = request({ host: HOST, port, path: point, method: "PUT", headers: { "Content-Type": GEOJSON, "Content-Length": text.length } },
        r => { r.resume(); done(r.statusCode); }).on("error", fail);
    });
    const received = new Promise(done => server.once("request", done));
    slow.write(text.slice(0, 10));
    await received;
    expect((await put(point, feature({ type: "Point", coordinates: [-31, 1] }))).status).toBe(204);
    slow.end(text.slice(10));
    expect(await status).toBe(409);
    expect((await get(point)).geometry.coordinates).toEqual([-31, 1]);
  });

  it.each([
    ["wrong type", point, { type: "LineString", coordinates: [[0, 0], [1, 1]] }],
    ["missing geometry", point, null],
    ["latitude out of range", point, { type: "Point", coordinates: [0, 91] }],
    ["longitude out of range", point, { type: "Point", coordinates: [181, 0] }],
    ["text coordinate", point, { type: "Point", coordinates: ["1", 2] }],
    ["null coordinate", point, { type: "Point", coordinates: [null, 2] }],
    ["third dimension", point, { type: "Point", coordinates: [1, 2, 3] }],
    ["one-point line", line, { type: "LineString", coordinates: [[0, 0]] }],
    ["repeated position", line, { type: "LineString", coordinates: [[0, 0], [0, 0], [1, 1]] }],
    ["too many positions", line, { type: "LineString", coordinates: Array.from({ length: 501 }, (_, i) => [i / 10, 0]) }],
  ])("rejects invalid geometry without writing: %s", async (_name, path, geometry) => {
    const before = readFileSync(sandboxFile, "utf8");
    expect((await put(path, feature(geometry))).status).toBe(422);
    expect(readFileSync(sandboxFile, "utf8")).toBe(before);
  });

  it("rejects malformed bodies, another feature's id, other CRS and unknown features", async () => {
    const good = feature({ type: "Point", coordinates: [1, 1] });
    expect((await put(point, "{")).status).toBe(400);
    expect((await put(point, "null")).status).toBe(400);
    expect((await put(point, { ...good, id: "leg-a" })).status).toBe(400);
    expect((await put(`${point}?crs=http://www.opengis.net/def/crs/EPSG/0/3857`, good)).status).toBe(400);
    expect((await put(point, good, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await put(point, "x".repeat(65 * 1024))).status).toBe(413);
    expect((await put("/ogc/collections/stopovers/items/leg-a", good)).status).toBe(404);
    expect((await get(point)).properties.base_version).toBe(1);
  });

  it("writes only the sandbox file and leaves the illustrative fixture alone", async () => {
    const fixture = readFileSync(join(spike, "fixture.geojson"), "utf8");
    expect(JSON.parse(fixture)).toMatchObject({ label: "illustrative", date: "2026-12-22" });
    await put(point, feature({ type: "Point", coordinates: [1, 1] }));
    // A fixed list, because every test here starts the stub. vendor/ and sandbox/ are the gitignored folders.
    expect(readdirSync(spike).filter(name => !name.startsWith(".") && name !== "vendor" && name !== "sandbox").sort()).toEqual([
      "config.json", "fetch-viewer.sh", "fixture.geojson", "stub-server.d.mts", "stub-server.mjs", "themes.json",
    ]);
    expect(readdirSync(dir).sort()).toEqual(["sandbox", "secret.txt", "viewer"]);
    expect(readdirSync(join(dir, "sandbox"))).toEqual(["proposals.geojson"]);
    expect(readFileSync(join(spike, "fixture.geojson"), "utf8")).toBe(fixture);
    expect(readJson(sandboxFile).label).toBe("illustrative");
  });

  it("refuses to start on a damaged or unlabelled sandbox", () => {
    const bad = join(dir, "bad.geojson");
    const good = readJson(sandboxFile);
    for (const text of ["{", JSON.stringify({ ...good, label: "live" }), JSON.stringify({ ...good, features: [good.features[0], good.features[0]] })]) {
      writeFileSync(bad, text);
      expect(() => createStub({ sandboxFile: bad })).toThrow();
      expect(readFileSync(bad, "utf8")).toBe(text);
    }
  });
});

describe("local only", () => {
  const raw = (headers: Record<string, string>, path = "/ogc") => new Promise<number | undefined>((done, fail) => {
    request({ host: HOST, port, path, headers }, r => { r.resume(); done(r.statusCode); }).on("error", fail).end();
  });

  it("refuses other host names and other sites", async () => {
    const own = `${HOST}:${port}`;
    expect(await raw({ Host: own })).toBe(200);
    expect(await raw({ Host: "evil.example" })).toBe(403);
    expect(await raw({ Host: own, Origin: "https://evil.example" })).toBe(403);
    const r = await put(point, feature({ type: "Point", coordinates: [1, 1] }), { Origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers a malformed address with 400", async () => {
    expect(await raw({ Host: `${HOST}:${port}` }, "//")).toBe(400);
  });

  it("serves the viewer folder only and blocks its outside requests", async () => {
    const page = await fetch(base + "/");
    expect(await page.text()).toBe("viewer");
    expect(page.headers.get("content-security-policy")).toContain("connect-src 'self'");
    for (const path of ["/../secret.txt", "/%2e%2e%2fsecret.txt", "/..%2Fsecret.txt", "/missing.js"]) {
      expect(await raw({ Host: `${HOST}:${port}` }, path)).toBe(404);
    }
  });
});

describe("map image and filters", () => {
  it("draws saved geometry and honours the WMS 1.3.0 axis order", async () => {
    const map = async (query: string) => (await fetch(`${base}/wms?SERVICE=WMS&REQUEST=GetMap&WIDTH=100&HEIGHT=100&LAYERS=stopovers&${query}`)).text();
    await put(point, feature({ type: "Point", coordinates: [-31, 1] }));
    const latFirst = await map("VERSION=1.3.0&CRS=EPSG:4326&BBOX=0,-32,4,-28");
    expect(latFirst).toContain('cx="25" cy="75"');
    expect(await map("VERSION=1.3.0&CRS=CRS:84&BBOX=-32,0,-28,4")).toBe(latFirst);
    expect(latFirst).not.toContain("polyline");
    expect((await fetch(`${base}/wms?REQUEST=GetMap&CRS=EPSG:3857&BBOX=0,0,1,1&WIDTH=1&HEIGHT=1`)).status).toBe(400);
  });

  it("filters items by extent and limit", async () => {
    const items = async (query: string) => (await get(`/ogc/collections/stopovers/items?${query}`)).features.length;
    expect(await items(`bbox=-33,0,-28,3&bbox-crs=${CRS84}&crs=${CRS84}&limit=9999`)).toBe(1);
    expect(await items("bbox=10,10,20,20")).toBe(0);
    expect((await fetch(`${base}/ogc/collections/stopovers/items?bbox=1,2`)).status).toBe(400);
  });

  it("explains a refusal", () => {
    expect(geometryProblem({ type: "Point", coordinates: [1, 2] }, "Point")).toBeNull();
    expect(geometryProblem({ type: "Point", coordinates: [1, 200] }, "Point")).toBe("Invalid lon/lat position.");
  });
});
