import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_ERROR, runCli, type CliIo } from "../src/cli.js";
import { descendantPaletteThemes, parseStylesheet } from "../src/parse.js";

/**
 * A palette restated on `body` BENEATH a recognised theme (`.dark body`,
 * `[data-theme=dark] > body`) is read as a component, so it reaches no theme
 * table while the audit would report success. The loader refuses it (exit 2) at
 * the palette-variant bar the unnamed-class / unnamed-attribute refusals use.
 * Only `body` is refused: `.dark main` / `.dark #app` / `.dark .card` stay
 * components, and nothing is READ differently — the refusal only stops an
 * unread palette being reported as a pass.
 */

const BASE_NAMES = ["--bg", "--fg", "--accent", "--accent-fg", "--card"];
const ROOT = `
  :root {
    --bg: #ffffff;
    --fg: #101010;
    --accent: #2255cc;
    --accent-fg: #fafafa;
    --card: #f0f0f0;
  }
`;
const VALUES = ["#0a0a0a", "#f5f5f5", "#88aaff", "#050505", "#1c1c1c"];
const palette = (count: number) =>
  BASE_NAMES.slice(0, count)
    .map((n, i) => `${n}: ${VALUES[i]};`)
    .join(" ");
const sheet = (selector: string, count: number) => `${ROOT}\n${selector} { ${palette(count)} }\n`;

let dir: string;
let n = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "themeguard-descendant-"));
  mkdirSync(dir, { recursive: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (css: string, config?: string) => {
  n += 1;
  const sub = join(dir, `case${n}`);
  mkdirSync(sub);
  const path = join(sub, "file.css");
  writeFileSync(path, css, "utf8");
  if (config !== undefined) writeFileSync(join(sub, "themeguard.config.json"), config, "utf8");
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l) };
  return { code: runCli([path], io), out, err };
};

const REFUSED: [string, string | undefined][] = [
  [".dark body", undefined],
  ["html.dark body", undefined],
  ["[data-theme=dark] body", undefined],
  ["[data-bs-theme=dark] > body", undefined],
  ['html[data-theme="dark"] body', undefined],
  [".theme-dark body", '{"themes": ["theme-dark"]}'],
  ["[data-md-color-scheme=slate] body", '{"themeAttributes": ["data-md-color-scheme"]}'],
];

describe("a full palette on body beneath a recognised theme is refused", () => {
  for (const [selector, config] of REFUSED) {
    for (const count of [5, 3]) {
      it(`${selector} carrying ${count} of 5 base names: exit 2, selector named, no report`, () => {
        const { code, out, err } = run(sheet(selector, count), config);
        expect(code).toBe(EXIT_ERROR);
        expect(out).toEqual([]);
        const text = err.join("\n");
        expect(text).toContain(selector);
        expect(text).toMatch(/descendant of a theme as a component/);
        expect(text).toMatch(/write it on the theme itself/);
      });
    }
  }

  it("names every offending selector", () => {
    const css = `${sheet(".dark body", 5)}\n[data-theme=dark] > body { ${palette(5)} }\n`;
    const { code, err } = run(css);
    expect(code).toBe(EXIT_ERROR);
    expect(err.join("\n")).toContain(".dark body");
    expect(err.join("\n")).toContain("[data-theme=dark] > body");
  });

  it("a selector list member is found, and a nested spelling too", () => {
    expect(run(sheet(".x, .dark body", 5)).code).toBe(EXIT_ERROR);
    expect(run(`${ROOT}\n.dark { & body { ${palette(5)} } }\n`).code).toBe(EXIT_ERROR);
  });
});

describe("below the palette-variant bar the output is untouched", () => {
  const plain = (css: string) => run(css);
  for (const count of [2, 1]) {
    it(`.dark body restating ${count} of 5 base names is not refused`, () => {
      const { code, err } = plain(sheet(".dark body", count));
      expect(code).not.toBe(EXIT_ERROR);
      expect(err).toEqual([]);
    });
  }

  it("fresh names only are not refused", () => {
    const css = `${ROOT}\n.dark body { --x1: #000000; --x2: #111111; --x3: #222222; --x4: #333333; }\n`;
    expect(run(css).code).not.toBe(EXIT_ERROR);
  });

  it("the pinned html.dark > body one-token override reads as before", () => {
    const { code, err } = run(`${ROOT}\nhtml.dark > body { --card: #262626; }\n`);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  });
});

describe("other subjects and ancestors keep today's reading", () => {
  for (const selector of [".dark .card", ".dark #app", ".dark main", "[data-theme=dark] .navbar"]) {
    it(`${selector} with a full palette is not refused`, () => {
      expect(run(sheet(selector, 5)).code).not.toBe(EXIT_ERROR);
    });
  }

  for (const selector of [".high-contrast body", "[data-mode=dark] body", ".theme-dark body"]) {
    it(`${selector} (unrecognised ancestor) is not refused`, () => {
      expect(run(sheet(selector, 5)).code).not.toBe(EXIT_ERROR);
    });
  }

  it("sibling combinators and deeper chains are not refused", () => {
    for (const selector of [".dark + body", ".dark ~ body", ".dark main body", ".dark body .x"]) {
      expect(run(sheet(selector, 5)).code, selector).not.toBe(EXIT_ERROR);
    }
  });
});

describe("a palette on the theme itself is unchanged", () => {
  for (const selector of [".dark", "html.dark", "body.dark", ":root.dark", "[data-theme=dark]"]) {
    it(`${selector} is read as the dark theme and not refused`, () => {
      const { code, err } = run(sheet(selector, 5));
      expect(code).not.toBe(EXIT_ERROR);
      expect(err).toEqual([]);
    });
  }

  it("@media (prefers-color-scheme: dark) { :root { … } } is not refused", () => {
    const css = `${ROOT}\n@media (prefers-color-scheme: dark) { :root { ${palette(5)} } }\n`;
    expect(run(css).code).not.toBe(EXIT_ERROR);
  });

  it("the theme palette plus a small body override is not refused", () => {
    const css = `${sheet("[data-theme=dark]", 5)}\n[data-theme=dark] body { ${palette(2)} }\n`;
    const { code, err } = run(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  });
});

describe("descendantPaletteThemes", () => {
  it("does not count descendant scopes into the base palette", () => {
    // Only a descendant restates the names; with no root palette there is no bar.
    const scopes = parseStylesheet(`.dark body { ${palette(5)} }`).scopes;
    expect(descendantPaletteThemes(scopes)).toEqual([]);
  });

  it("returns the selectors, deduplicated, in scope order", () => {
    const css = `${ROOT}\n.dark body { ${palette(5)} }\n.dark body { ${palette(4)} }\n`;
    expect(descendantPaletteThemes(parseStylesheet(css).scopes)).toEqual([".dark body"]);
  });

  it("a configured class is recognised only when passed", () => {
    const css = sheet(".theme-dark body", 5);
    const scopes = parseStylesheet(css, { themes: ["theme-dark"] }).scopes;
    expect(descendantPaletteThemes(scopes)).toEqual([]);
    expect(descendantPaletteThemes(scopes, { themes: ["theme-dark"] })).toEqual([".theme-dark body"]);
  });
});
