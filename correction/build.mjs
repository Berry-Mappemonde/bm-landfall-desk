import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "vite";

// Deliver a single file that works over file://, without a server or a Forge resource.
const result = await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    lib: { entry: "correction/app.ts", formats: ["iife"], name: "CorrectionSandbox" },
    write: false,
  },
});
const [{ output }] = result;
const code = output[0].code;
if (!code || output.length !== 1 || /<\/script/i.test(code)) throw new Error("Expected one script");

const html = await readFile("correction/index.html", "utf8");
const css = await readFile("correction/style.css", "utf8");
const icon = await readFile("static/assets/icons/landfall-desk.svg", "base64");
await mkdir("dist", { recursive: true });
await writeFile("dist/map-correction.html", html
  .replace("__ICON__", "data:image/svg+xml;base64," + icon)
  .replace("/* styles */", () => css)
  .replace("/* application */", () => code));
console.log("Open dist/map-correction.html");
