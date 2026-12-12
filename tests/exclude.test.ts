import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { parseConfigDocument } from "../src/config.js";
import { run } from "./run.js";

const CLEAN = ":root { --a: #fff; }\n.x { color: var(--a); }\n";
/** --bg == --card: one collision. */
const COLLIDING = ":root{--bg:#fff;--card:#fff}.x{color:var(--bg);background:var(--card)}\n";
const VENDOR = ":root{--vendor-a:#abc;--vendor-b:#abc;--dead:red}\n";

let root: string;
let counter = 0;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "themeguard-exclude-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const dir = join(root, `t${counter++}`);
  mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

const config = (exclude: unknown): string => JSON.stringify({ exclude });

/** The issue's fixture: a clean source sheet beside gitignored build output and a vendored library. */
function fixture(cfg?: string): string {
  return tree({
    "src/theme.css": CLEAN,
    "dist/assets/index-9f8e7d.css": COLLIDING,
    "public/vendor/lib.css": VENDOR,
    ...(cfg === undefined ? {} : { "themeguard.config.json": cfg }),
  });
}

const audited = (out: readonly string[]): string[] =>
  out.filter((l) => l.startsWith("themeguard — ")).map((l) => l.slice("themeguard — ".length));

describe("exclude: directory discovery pruning", () => {
  it("without the key a directory run audits all three files and exits 1", () => {
    const dir = fixture();
    const result = run(dir);
    expect(audited(result.out)).toEqual([
      join(dir, "dist", "assets", "index-9f8e7d.css"),
      join(dir, "public", "vendor", "lib.css"),
      join(dir, "src", "theme.css"),
    ]);
    expect(result.code).toBe(EXIT_FINDINGS);
  });

  it("audits only src/theme.css and exits 0 with the exclude in the root config", () => {
    const dir = fixture(config(["dist", "public/vendor"]));
    const result = run(dir);
    expect(audited(result.out)).toEqual([join(dir, "src", "theme.css")]);
    expect(result.code).toBe(EXIT_OK);
  });

  it("still audits a file NAMED on the command line, exit 1", () => {
    const dir = fixture(config(["dist", "public/vendor"]));
    const named = join(dir, "dist", "assets", "index-9f8e7d.css");
    const result = run(named);
    expect(audited(result.out)).toEqual([named]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.err).toEqual([]);
  });

  it("audits a named file once and does not count it as pruned when its directory is also run", () => {
    const dir = fixture(config(["dist"]));
    const named = join(dir, "dist", "assets", "index-9f8e7d.css");
    const result = run(dir, named);
    expect(audited(result.out)).toEqual([join(dir, "public", "vendor", "lib.css"), join(dir, "src", "theme.css"), named]);
    expect(result.err.join("\n")).toMatch(/0 files excluded/);
  });

  it("does not apply an exclude that contains the directory argument itself", () => {
    const dir = fixture(config(["dist"]));
    const result = run(join(dir, "dist"));
    expect(audited(result.out)).toEqual([join(dir, "dist", "assets", "index-9f8e7d.css")]);
    expect(result.code).toBe(EXIT_FINDINGS);
  });

  it("applies an exclude strictly below the directory argument", () => {
    const dir = fixture(config(["dist/assets"]));
    const result = run(join(dir, "dist"));
    expect(result.err.join("\n")).toMatch(/no \*\.css/);
    expect(result.err.join("\n")).toMatch(/1 file excluded/);
    expect(result.code).toBe(EXIT_ERROR);
  });

  it("excludes a single file, and spells `./dir/` the same as `dir`", () => {
    const dir = fixture(config(["./dist/", "public/vendor/lib.css"]));
    const result = run(dir);
    expect(audited(result.out)).toEqual([join(dir, "src", "theme.css")]);
    expect(result.code).toBe(EXIT_OK);
  });

  it("uses the config nearest at or above the directory argument", () => {
    const dir = fixture(config(["dist", "public/vendor"]));
    // A subdirectory run: the root's config governs, and its paths are relative to the ROOT.
    writeFileSync(join(dir, "public", "other.css"), CLEAN);
    const result = run(join(dir, "public"));
    expect(audited(result.out)).toEqual([join(dir, "public", "other.css")]);
    expect(result.err.join("\n")).toMatch(/1 file excluded/);
    expect(result.err.join("\n")).toContain("excluded: public/vendor (1 file)");
    expect(result.code).toBe(EXIT_OK);
  });

  it("keeps an excluded file readable through an importer's closure", () => {
    const dir = tree({
      "src/app.css": `@import "../public/vendor/lib.css";\n.x { color: var(--vendor-a); background: var(--vendor-b); }\n`,
      "public/vendor/lib.css": ":root{--vendor-a:#abc;--vendor-b:#def}\n",
      "themeguard.config.json": config(["public/vendor"]),
    });
    const result = run("--json", dir);
    const reports = result.out.map((l) => JSON.parse(l) as Record<string, unknown>);
    const app = reports.find((r) => typeof r.path === "string") as { path: string; findings: { rule: string; tokens?: string[] }[] };
    expect(app.path).toBe(join(dir, "src", "app.css"));
    // The vendored tokens still count: nothing is dead or unresolved.
    expect(app.findings).toEqual([]);
    expect(result.code).toBe(EXIT_OK);
  });
});

describe("exclude: the discovery note and the --json record", () => {
  it("names each element with its file count on stderr and carries the files under --json", () => {
    const dir = fixture(config(["dist", "public/vendor", "dists"]));
    const result = run("--json", dir);
    expect(result.err).toEqual([
      'themeguard: 2 files excluded by "exclude" in themeguard.config.json',
      "  excluded: dist (1 file)",
      "  excluded: public/vendor (1 file)",
      "  excluded: dists (0 files)",
    ]);
    const last = JSON.parse(result.out.at(-1) as string) as unknown;
    expect(last).toEqual({
      excluded: [
        { path: join(dir, "dist", "assets", "index-9f8e7d.css"), by: "dist" },
        { path: join(dir, "public", "vendor", "lib.css"), by: "public/vendor" },
      ],
    });
  });

  it("lists a typo'd path with 0 files, is not an error, and prints no JSON record", () => {
    const dir = tree({ "src/theme.css": CLEAN, "themeguard.config.json": config(["dists"]) });
    const result = run("--json", dir);
    expect(result.code).toBe(EXIT_OK);
    expect(result.err).toEqual(['themeguard: 0 files excluded by "exclude" in themeguard.config.json', "  excluded: dists (0 files)"]);
    expect(result.out.join("\n")).not.toMatch(/"excluded"/);
  });

  it("is silent without the key or with an empty array, and byte-identical to no config", () => {
    const bare = tree({ "src/theme.css": CLEAN, "b.css": COLLIDING });
    const empty = tree({ "src/theme.css": CLEAN, "b.css": COLLIDING, "themeguard.config.json": config([]) });
    const strip = (s: string, dir: string): string => s.split(dir).join("<dir>");
    for (const flag of ["--json", "--github", ""]) {
      const args = (d: string): string[] => (flag === "" ? [d] : [flag, d]);
      const a = run(...args(bare));
      const b = run(...args(empty));
      expect(strip(b.stdout, empty)).toBe(strip(a.stdout, bare));
      expect(b.err.map((l) => strip(l, empty))).toEqual(a.err.map((l) => strip(l, bare)));
      expect(b.code).toBe(a.code);
    }
  });

  it("states a fully excluded directory before the no-files usage error", () => {
    const dir = tree({ "dist/a.css": CLEAN, "themeguard.config.json": config(["dist"]) });
    const result = run(dir);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err[0]).toBe('themeguard: 1 file excluded by "exclude" in themeguard.config.json');
    expect(result.err.at(-1)).toMatch(/no \*\.css/);
  });

  it("prunes components under an excluded path without listing them as skipped", () => {
    const dir = tree({
      "src/a.css": CLEAN,
      "dist/Plain.vue": "<template><p>hi</p></template>\n",
      "dist/Styled.vue": `<template><p>hi</p></template>\n<style>${CLEAN}</style>\n`,
      "themeguard.config.json": config(["dist"]),
    });
    const result = run("--json", dir);
    expect(result.err.join("\n")).not.toMatch(/skipped/);
    expect(result.err).toContain("  excluded: dist (1 file)");
  });
});

describe("exclude: validation matches consumers", () => {
  const bad: [string, unknown, RegExp][] = [
    ["a string", "dist", /"exclude" must be an array of file or directory paths, got "dist"/],
    ["a blank element", [""], /element 1 of "exclude": must be a non-blank path/],
    ["a non-string element", [3], /element 1 of "exclude": must be a non-blank path.*got 3/],
    ["a whitespace element", ["dist", "  "], /element 2 of "exclude"/],
  ];
  for (const [name, value, message] of bad) {
    it(`parseConfigDocument refuses ${name}`, () => {
      expect(() => parseConfigDocument(JSON.stringify({ exclude: value }), "c.json")).toThrow(message);
    });
    it(`a directory run exits 2 on ${name}, with no report`, () => {
      const dir = tree({ "a.css": CLEAN, "themeguard.config.json": config(value) });
      const result = run(dir);
      expect(result.code).toBe(EXIT_ERROR);
      expect(result.out).toEqual([]);
      expect(result.stderr).toMatch(/"exclude"/);
    });
    it(`a named file exits 2 on ${name}`, () => {
      const dir = tree({ "a.css": CLEAN, "themeguard.config.json": config(value) });
      expect(run(join(dir, "a.css")).code).toBe(EXIT_ERROR);
    });
  }

  it("accepts a valid array and an absent key", () => {
    expect(parseConfigDocument('{"exclude":["dist"]}', "c.json").exclude).toEqual(["dist"]);
    expect(parseConfigDocument("{}", "c.json")).not.toHaveProperty("exclude");
  });
});

describe("exclude: a nested config's exclude applies to its own subtree during directory discovery", () => {
  /** The issue's monorepo: a root with its own dist, and a package whose config excludes `dist`. */
  function monorepo(rootConfig?: string): string {
    return tree({
      "src/theme.css": CLEAN,
      "dist/assets/a.min.css": COLLIDING,
      "packages/app/dist/b.css": COLLIDING,
      "packages/app/src/t.css": CLEAN,
      "packages/app/themeguard.config.json": config(["dist"]),
      ...(rootConfig === undefined ? {} : { "themeguard.config.json": rootConfig }),
    });
  }

  it("a run from the root no longer audits the package's dist (resolved against the nested config's directory)", () => {
    const dir = monorepo();
    const result = run(dir);
    // The root's own dist is NOT pruned: the nested element is relative to packages/app.
    expect(audited(result.out)).toEqual([
      join(dir, "dist", "assets", "a.min.css"),
      join(dir, "packages", "app", "src", "t.css"),
      join(dir, "src", "theme.css"),
    ]);
    expect(result.code).toBe(EXIT_FINDINGS);
    expect(result.err).toEqual([
      'themeguard: 1 file excluded by "exclude" in themeguard.config.json',
      "  excluded: dist (1 file)",
    ]);
  });

  it("carries the pruned file under --json with the element as spelled", () => {
    const dir = monorepo();
    const last = JSON.parse(run("--json", dir).out.at(-1) as string) as unknown;
    expect(last).toEqual({ excluded: [{ path: join(dir, "packages", "app", "dist", "b.css"), by: "dist" }] });
  });

  it("combines with the root's exclude, and attributes each element to its config", () => {
    const dir = monorepo(config(["dist"]));
    const result = run(dir);
    expect(audited(result.out)).toEqual([join(dir, "packages", "app", "src", "t.css"), join(dir, "src", "theme.css")]);
    expect(result.code).toBe(EXIT_OK);
    expect(result.err).toEqual([
      'themeguard: 2 files excluded by "exclude" in 2 themeguard.config.json files',
      `  ${join(dir, "themeguard.config.json")}:`,
      "    excluded: dist (1 file)",
      `  ${join(dir, "packages", "app", "themeguard.config.json")}:`,
      "    excluded: dist (1 file)",
    ]);
  });

  it("counts a file both configs name once", () => {
    const dir = monorepo(config(["packages/app/dist"]));
    const result = run("--json", dir);
    expect(result.err[0]).toBe('themeguard: 1 file excluded by "exclude" in 2 themeguard.config.json files');
    const last = JSON.parse(result.out.at(-1) as string) as { excluded: unknown[] };
    expect(last.excluded).toHaveLength(1);
  });

  it("names a nested element that pruned nothing", () => {
    const dir = tree({
      "src/theme.css": CLEAN,
      "packages/app/src/t.css": CLEAN,
      "packages/app/themeguard.config.json": config(["dists"]),
    });
    const result = run(dir);
    expect(result.code).toBe(EXIT_OK);
    expect(result.err).toEqual(['themeguard: 0 files excluded by "exclude" in themeguard.config.json', "  excluded: dists (0 files)"]);
  });

  it("exits 2 naming the nested config and the element when its exclude is malformed", () => {
    for (const bad of ["dist", [""], [3]]) {
      const dir = monorepo();
      writeFileSync(join(dir, "packages", "app", "themeguard.config.json"), config(bad));
      const result = run(dir);
      expect(result.code).toBe(EXIT_ERROR);
      expect(result.out).toEqual([]);
      expect(result.stderr).toContain(join(dir, "packages", "app", "themeguard.config.json"));
      expect(result.stderr).toMatch(/"exclude"/);
    }
  });

  it("does not read a nested config inside an already-excluded subtree", () => {
    const dir = tree({
      "src/theme.css": CLEAN,
      "vendor/x/y.css": COLLIDING,
      "vendor/x/themeguard.config.json": config(3),
      "themeguard.config.json": config(["vendor"]),
    });
    const result = run(dir);
    expect(result.code).toBe(EXIT_OK);
  });

  it("a directory argument at or below the nested config behaves as before", () => {
    const dir = monorepo();
    const result = run(join(dir, "packages", "app"));
    expect(audited(result.out)).toEqual([join(dir, "packages", "app", "src", "t.css")]);
    expect(result.err).toEqual(['themeguard: 1 file excluded by "exclude" in themeguard.config.json', "  excluded: dist (1 file)"]);
    expect(result.code).toBe(EXIT_OK);
  });

  it("a nested config with no exclude key changes nothing", () => {
    const dir = tree({
      "a.css": COLLIDING,
      "pkg/b.css": COLLIDING,
      "pkg/themeguard.config.json": JSON.stringify({ "suppress-rule": [] }),
    });
    const result = run(dir);
    expect(audited(result.out)).toEqual([join(dir, "a.css"), join(dir, "pkg", "b.css")]);
    expect(result.err).toEqual([]);
  });

  it("still audits a file named on the command line under a nested exclude", () => {
    const dir = monorepo();
    const named = join(dir, "packages", "app", "dist", "b.css");
    expect(audited(run(named).out)).toEqual([named]);
  });
});
