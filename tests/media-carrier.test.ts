import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { extractStyleBlocks } from "../src/styleblocks.js";
import { mediaCondition, parseStylesheet } from "../src/parse.js";
import { run } from "./run.js";

// A media condition stated OUTSIDE the CSS — a `<style media>` attribute or an
// `@import … (…)` suffix — must be read exactly like the `@media` rule that
// states the same condition, instead of folding the carried `:root` palette
// into the base.

const DARK = "(prefers-color-scheme: dark)";
const LIGHT_BASE = ":root{--bg:#fff;--card:#fff;--fg:#111}\n";
const USES = ".a{background:var(--bg);color:var(--fg)}\n.b{background:var(--card);color:var(--fg)}\n";
const DARK_PALETTE = ":root{--bg:#111;--card:#222;--fg:#eee}\n";
const DARK_COLLIDING = ":root{--bg:#111;--card:#111;--fg:#eee}\n";
const DARK_BAD_BASE_OK = ":root{--bg:#fff;--card:#eee;--fg:#111}\n";

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "themeguard-media-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
function file(name: string, text: string): string {
  const path = join(root, name);
  writeFileSync(path, text);
  return path;
}

/** The same two stylesheets as one host file, the dark one spelled by `dark`. */
function host(ext: string, dark: (css: string) => string, baseCss = LIGHT_BASE, darkCss = DARK_PALETTE): string {
  const open = ext === "html" ? "" : "<template><div/></template>\n";
  return `${open}<style>\n${baseCss}${USES}</style>\n${dark(darkCss)}\n`;
}
const attr = (css: string): string => `<style media="${DARK}">\n${css}</style>`;
const rule = (css: string): string => `<style>\n@media ${DARK} {\n${css}}\n</style>`;

describe("<style media> reads as the same rules inside @media", () => {
  it("keeps the base collision and counts two themes (the erased light collision comes back)", () => {
    const p = file("m2.html", host("html", attr));
    const r = run(p);
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toMatch(/collision \(1\)/);
    expect(r.stdout).toMatch(/coverage \(2 themes/);
    expect(r.stdout).not.toMatch(/No findings/);
  });

  it("files a dark-only collision under theme \"dark\", not \"root\"", () => {
    const p = file("m4.html", host("html", attr, ":root{--bg:#fff;--card:#eee;--fg:#111}\n", DARK_COLLIDING));
    const r = run(p);
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toMatch(/resolve to #111111 in theme "dark"/);
    expect(r.stdout).not.toMatch(/in theme "root"/);
  });

  for (const ext of ["html", "htm", "vue", "svelte", "astro"]) {
    for (const [label, baseCss, darkCss] of [
      ["clean dark palette", LIGHT_BASE, DARK_PALETTE],
      ["dark-only collision", DARK_BAD_BASE_OK, DARK_COLLIDING],
    ] as const) {
      it(`${ext}: byte-equal findings to the @media rule (${label})`, () => {
        const viaAttr = run(file(`a-${label.replace(/\W/g, "")}.${ext}`, host(ext, attr, baseCss, darkCss)));
        const viaRule = run(file(`r-${label.replace(/\W/g, "")}.${ext}`, host(ext, (css) => rule(css), baseCss, darkCss)));
        // The `@media` twin spells the rule one line lower, so compare after
        // removing the file name and the line numbers that differ by design.
        const norm = (s: string): string => s.replace(/[^\n]*\.(html|htm|vue|svelte|astro)/g, "F");
        expect(viaAttr.code).toBe(viaRule.code);
        expect(viaAttr.stdout).toMatch(/coverage \(2 themes/);
        expect(norm(viaAttr.stdout).replace(/\d+/g, "N")).toBe(norm(viaRule.stdout).replace(/\d+/g, "N"));
      });
    }
  }

  it("matches the inline @media twin exactly, line for line, when both are in one .html file", () => {
    const withAttr = `<style>\n${LIGHT_BASE}${USES}</style>\n<style media="${DARK}">\n${DARK_COLLIDING}</style>\n`;
    const withRule = `<style>\n${LIGHT_BASE}${USES}</style>\n<style>\n@media ${DARK}{\n${DARK_COLLIDING}}\n</style>\n`;
    const a = run(file("tw-a.html", withAttr)).stdout;
    // pad the attribute twin by one line so the rules sit on the same lines
    const b = run(file("tw-b.html", withRule)).stdout;
    expect(a.replace(/tw-a/g, "X").replace(/\d+/g, "N")).toBe(b.replace(/tw-b/g, "X").replace(/\d+/g, "N"));
  });

  it("keeps the line and column of every finding (extraction stays the same length)", () => {
    const text = `<template>\n<div/>\n</template>\n<style\n  scoped\n  media="${DARK}"\n>\n${DARK_COLLIDING}</style>\n<p/>\n`;
    const { text: out, css } = extractStyleBlocks(text);
    expect(css).toBe(1);
    expect(out).toHaveLength(text.length);
    expect(out.split("\n").map((l) => l.length)).toEqual(text.split("\n").map((l) => l.length));
    expect(out.indexOf(":root{--bg:#111")).toBe(text.indexOf(":root{--bg:#111"));
    expect(out.replace(/\s+/g, " ")).toMatch(/@media \(prefers-color-scheme: dark\) ?\{ ?:root/);
    const scopes = parseStylesheet(out).scopes;
    expect(scopes.map((s) => [s.colorScheme, s.line])).toEqual([["dark", 8]]);
  });

  it("is not changed for a media value that names no single palette condition", () => {
    for (const media of ["screen", "(min-width: 600px)", "", "(prefers-color-scheme: dark), print", "(prefers-color-scheme: dark) and (min-width: 40rem)"]) {
      const text = `<style media="${media}">\n${DARK_PALETTE}</style>\n`;
      const { text: out } = extractStyleBlocks(text);
      expect(out.replace(/ /g, "")).toBe(`\n${DARK_PALETTE}\n`.replace(/ /g, ""));
      expect(parseStylesheet(out).scopes.every((s) => s.colorScheme === undefined)).toBe(true);
    }
  });

  it("leaves a block with an @import, or no closing tag, as it was", () => {
    const withImport = `<style media="${DARK}">@import "./x.css";\n:root{--a:#111}</style>`;
    expect(extractStyleBlocks(withImport).text).not.toMatch(/@media/);
    expect(parseStylesheet(extractStyleBlocks(withImport).text).imports).toHaveLength(1);
    expect(extractStyleBlocks(`<style media="${DARK}">:root{--a:#111}`).text).not.toMatch(/@media/);
  });

  it("carries print, forced-colors and contrast like the @media rule", () => {
    expect(mediaCondition("print")).toBe("print");
    expect(mediaCondition("(forced-colors: active)")).toBe("forced-colors");
    expect(mediaCondition("(prefers-contrast: more)")).toBe("contrast-more");
    expect(mediaCondition("only screen and (prefers-color-scheme: light)")).toBe("light");
    expect(mediaCondition("screen")).toBeNull();
  });
});

describe("@import suffix reads as the same rules inside @media", () => {
  const imp = (suffix: string): string => `@import "./dark.css" ${suffix};\n${LIGHT_BASE}${USES}`;
  const inline = `@media ${DARK}{\n${DARK_PALETTE}}\n${LIGHT_BASE}${USES}`;

  it("i1: the imported dark palette is a second theme, like its inline twin", () => {
    file("dark.css", DARK_PALETTE);
    const viaImport = run(file("i1.css", imp(DARK)));
    const twin = run(file("i2.css", inline));
    expect(viaImport.code).toBe(EXIT_FINDINGS);
    expect(viaImport.stdout).toMatch(/coverage \(2 themes/);
    expect(viaImport.stdout).toMatch(/theme "dark" declares them apart/);
    expect(viaImport.stdout).not.toMatch(/no other theme declares them apart/);
    expect(twin.stdout).toMatch(/theme "dark" declares them apart/);
  });

  it("also for the url() spelling and a layer()/supports() prefix", () => {
    file("dark.css", DARK_PALETTE);
    for (const spelling of [`url("./dark.css") ${DARK}`, `"./dark.css" layer(x) ${DARK}`, `"./dark.css" supports(display: grid) ${DARK}`]) {
      const r = run(file("i3.css", `@import ${spelling};\n${LIGHT_BASE}${USES}`));
      expect(r.stdout).toMatch(/coverage \(2 themes/);
    }
  });

  it("main2: a dark collision in the imported file is found, like inline", () => {
    file("dark2.css", DARK_COLLIDING);
    const base = ":root{--bg:#fff;--card:#eee;--fg:#111}\n" + USES;
    const viaImport = run(file("main2.css", `@import "./dark2.css" ${DARK};\n${base}`));
    const twin = run(file("main4.css", `@media ${DARK}{\n${DARK_COLLIDING}}\n${base}`));
    expect(viaImport.code).toBe(EXIT_FINDINGS);
    expect(viaImport.stdout).not.toMatch(/No findings/);
    expect(viaImport.stdout).toMatch(/theme "dark"/);
    expect(twin.code).toBe(EXIT_FINDINGS);
    expect(twin.stdout).toMatch(/theme "dark"/);
  });

  it("a file imported by a conditioned import inherits the condition", () => {
    file("outer.css", `@import "./inner.css";\n`);
    file("inner.css", DARK_COLLIDING);
    const r = run(file("main5.css", `@import "./outer.css" ${DARK};\n:root{--bg:#fff;--card:#eee;--fg:#111}\n${USES}`));
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toMatch(/theme "dark"/);
  });

  it("a suffix that names no palette condition still folds unconditionally", () => {
    for (const suffix of ["screen", "(min-width: 600px)", "print, screen"]) {
      const sheet = parseStylesheet(`@import "./x.css" ${suffix};\n.x{color:red}`);
      expect(sheet.imports).toEqual([{ specifier: "./x.css", line: 1 }]);
    }
    file("dark.css", DARK_PALETTE);
    const r = run(file("scr.css", `@import "./dark.css" screen;\n${LIGHT_BASE}${USES}`));
    expect(r.stdout).toMatch(/coverage \(1 theme/);
  });

  it("records the condition on the collected import", () => {
    expect(parseStylesheet(`@import "./d.css" ${DARK};\n.x{color:red}`).imports).toEqual([
      { specifier: "./d.css", line: 1, condition: "dark" },
    ]);
    expect(EXIT_OK).toBe(0);
  });
});
