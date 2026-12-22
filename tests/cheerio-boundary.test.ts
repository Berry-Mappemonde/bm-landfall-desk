import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(".");
const srcRoot = join(root, "src");
const offlineHelpers = new Set(["src/meae-parser.ts", "src/meae-watcher.ts"]);
const cheerioImport = /(?:from|import|require\()\s*["']cheerio(?:\/[^"']*)?["']/;
const relativeImport = /(?:from|import)\s+["'](\.[^"']+)["']|require\(\s*["'](\.[^"']+)["']\s*\)/g;

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(path) : [path];
  });
}

function repoPath(file: string): string {
  return relative(root, file).replaceAll("\\", "/");
}

function resolveLocal(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.json`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function runtimeEntries(): string[] {
  return [
    ...walkFiles(join(srcRoot, "resolvers")),
    ...walkFiles(join(srcRoot, "frontend")),
    join(srcRoot, "panel.ts"),
    join(srcRoot, "rovo.ts"),
    join(srcRoot, "review-rovo.ts"),
    join(srcRoot, "webtrigger.ts"),
    join(srcRoot, "seed.ts"),
  ];
}

function reachableFrom(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...entries];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    if (!file.endsWith(".ts") && !file.endsWith(".tsx")) continue;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(relativeImport)) {
      const next = resolveLocal(file, match[1] ?? match[2]);
      if (next) stack.push(next);
    }
  }
  return seen;
}

describe("cheerio stays outside the Forge runtime graph", () => {
  it("is imported only by the offline MEAE helpers", () => {
    const importers = walkFiles(srcRoot)
      .filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"))
      .filter((file) => cheerioImport.test(readFileSync(file, "utf8")))
      .map(repoPath)
      .sort();
    expect(importers).toEqual(["src/meae-parser.ts"]);
    expect(offlineHelpers.has("src/meae-parser.ts")).toBe(true);
    expect(readFileSync(join(srcRoot, "meae-watcher.ts"), "utf8")).toContain('from "./meae-parser"');
  });

  it("is unreachable from resolvers, the panel, Rovo handlers, the web trigger, seed and the frontend", () => {
    const reached = [...reachableFrom(runtimeEntries())].map(repoPath).sort();
    expect(reached.some((file) => file.startsWith("src/resolvers/"))).toBe(true);
    expect(reached).toContain("src/frontend/watch-review.tsx");
    expect(reached).toContain("src/shore-watch-review.ts");
    expect(reached).toContain("src/webtrigger.ts");
    expect(reached).toContain("src/seed.ts");
    for (const file of reached) {
      expect(offlineHelpers.has(file), file).toBe(false);
      if (file.endsWith(".ts") || file.endsWith(".tsx")) {
        expect(readFileSync(join(root, file), "utf8"), file).not.toMatch(cheerioImport);
      }
    }
  });
});
