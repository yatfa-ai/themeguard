import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT_ERROR } from "../src/cli.js";
import { parseStylesheet, rootStatePaletteSelectors } from "../src/parse.js";
import { run, runSheet } from "./run.js";

/**
 * A full palette written on `:root` under a STATE (the CSS-only dark toggle
 * `:root:has(#dark:checked)`, `:root:focus-within`, `:root:target`,
 * `:root:lang(ar)`) classifies as the base scope and folds last-wins into the
 * base table, erasing the base's collision or reporting a false one. The loader
 * refuses it (exit 2) at the palette-variant bar the unnamed-class and
 * unnamed-attribute refusals use. Nothing is READ differently.
 */

const BASE = `
  :root { --bg: #ffffff; --card: #ffffff; --fg: #111111; --border: #dddddd; }
  .page { background: var(--bg); color: var(--fg); border-color: var(--border); }
  .panel { background: var(--card); color: var(--fg); }
`;
const DARK = "--bg: #111111; --card: #222222; --fg: #eeeeee; --border: #333333;";
// A dark palette whose own --bg == --card, against a distinct light base.
const DARK_SAME = "--bg: #111111; --card: #111111; --fg: #eeeeee; --border: #333333;";
const LIGHT_BASE = `
  :root { --bg: #ffffff; --card: #f0f0f0; --fg: #111111; --border: #dddddd; }
  .page { background: var(--bg); color: var(--fg); border-color: var(--border); }
  .panel { background: var(--card); color: var(--fg); }
`;

describe("a full palette under a :root state is refused", () => {
  it("the CSS-only toggle names its selector and produces no report (exit 2)", () => {
    const { code, out, err } = runSheet(`${BASE}\n:root:has(#dark:checked) { ${DARK} }\n`);
    expect(code).toBe(EXIT_ERROR);
    expect(out).toEqual([]);
    const text = err.join("\n");
    expect(text).toContain(":root:has(#dark:checked)");
    expect(text).toMatch(/folded into the base and was not audited/);
    expect(text).toMatch(/`:root\.dark`, `\[data-theme=dark\]`, or a `prefers-color-scheme` block/);
    expect(text).not.toMatch(/themeguard\.config\.json/);
  });

  for (const selector of [
    ":root:focus-within",
    ":root:lang(ar)",
    ":root:target",
    ":root:has(.dark-toggle:checked)",
    ":root:hover",
    "html:root:has(#dark:checked)",
  ]) {
    it(`${selector} exits 2 instead of a false collision`, () => {
      const { code, out, err } = runSheet(`${LIGHT_BASE}\n${selector} { ${DARK_SAME} }\n`);
      expect(code).toBe(EXIT_ERROR);
      expect(out).toEqual([]);
      expect(err.join("\n")).toContain(selector);
    });
  }

  it("the same palette on a recognised spelling is audited (control)", () => {
    const { code, err } = runSheet(`${BASE}\n[data-theme=dark] { ${DARK} }\n`);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  });

  it("names every offending selector, deduplicated, in scope order", () => {
    const css = `${BASE}\n:root:focus-within { ${DARK} }\n:root:focus-within { ${DARK} }\n:root:target { ${DARK} }\n`;
    expect(rootStatePaletteSelectors(parseStylesheet(css).scopes)).toEqual([":root:focus-within", ":root:target"]);
    const text = runSheet(css).err.join("\n");
    expect(text).toContain(":root:focus-within, :root:target");
  });

  it("a selector-list member is found", () => {
    expect(runSheet(`${BASE}\n.x, :root:has(#dark:checked) { ${DARK} }\n`).code).toBe(EXIT_ERROR);
  });
});

describe("below the bar, or negation-only, the output is untouched", () => {
  const stays = (css: string) => {
    const { code, err } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  };

  it("a one-token conditional override is quiet", () => {
    stays(`${BASE}\n:root:has(#dark:checked) { --accent: red; }\n`);
  });

  it("a two-token override and a restatement of 2 of 4 base names are quiet", () => {
    stays(`${BASE}\n:root:has(#dark:checked) { --bg: #111111; --fg: #eeeeee; }\n`);
  });

  it("a block naming fresh names only is quiet", () => {
    stays(`${BASE}\n:root:focus-within { --x1: #010101; --x2: #020202; --x3: #030303; --x4: #040404; }\n`);
  });

  it("the census example stays root-kind and quiet", () => {
    const css = `${BASE}\n:root:has([data-theme="winter"]) { --x: 1px }\n`;
    const scope = parseStylesheet(css).scopes.find((s) => s.matchedSelector.includes("winter"));
    expect(scope?.kind).toBe("root");
    stays(css);
  });

  for (const selector of [":root:not(.dark)", ":root:not(.dark):not(.light)", ":root"]) {
    it(`${selector} restating the base is quiet`, () => {
      stays(`${BASE}\n${selector} { ${DARK} }\n`);
    });
  }

  it("an empty base never refuses", () => {
    const { code } = runSheet(`:root:has(#dark:checked) { ${DARK} }\n.page { color: var(--fg); }\n`);
    expect(code).not.toBe(EXIT_ERROR);
  });

  it("a state palette inside a colour-scheme media query is not refused", () => {
    const css = `${BASE}\n@media (prefers-color-scheme: dark) { :root:has(#dark:checked) { ${DARK} } }\n`;
    expect(runSheet(css).code).not.toBe(EXIT_ERROR);
  });
});

describe("recognised spellings and the other refusals are unaffected", () => {
  for (const selector of [":root.dark", "[data-theme=dark]", "html.dark"]) {
    it(`${selector} is read as the dark theme and not refused`, () => {
      const { code, err } = runSheet(`${BASE}\n${selector} { ${DARK} }\n`);
      expect(code).not.toBe(EXIT_ERROR);
      expect(err).toEqual([]);
    });
  }

  it("@media (prefers-color-scheme: dark) { :root { … } } is not refused", () => {
    const css = `${BASE}\n@media (prefers-color-scheme: dark) { :root { ${DARK} } }\n`;
    expect(runSheet(css).code).not.toBe(EXIT_ERROR);
  });

  it(":root.theme-dark still names the themes key, not the state refusal", () => {
    const text = runSheet(`${BASE}\n:root.theme-dark { ${DARK} }\n`).err.join("\n");
    expect(text).toContain('"themes"');
    expect(text).not.toMatch(/under a state/);
  });

  it("an unnamed attribute keeps its own refusal", () => {
    const text = runSheet(`${BASE}\n:root[data-skin=night] { ${DARK} }\n`).err.join("\n");
    expect(text).toContain("themeAttributes");
    expect(text).not.toMatch(/under a state/);
  });

  it("a class theme under a state keeps the class refusal", () => {
    const text = runSheet(`${BASE}\n:root.theme-dark:has(#x:checked) { ${DARK} }\n`).err.join("\n");
    expect(text).toContain('"themes"');
    expect(text).not.toMatch(/under a state/);
  });
});

describe("the refusal reads the whole import closure", () => {
  let root: string | undefined;
  afterAll(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  });

  it("a state palette in an @import-ed file exits 2", () => {
    root = mkdtempSync(join(tmpdir(), "themeguard-state-"));
    const dir = join(root, "closure");
    mkdirSync(dir);
    writeFileSync(join(dir, "dark.css"), `:root:has(#dark:checked) { ${DARK} }\n`, "utf8");
    writeFileSync(join(dir, "entry.css"), `@import "./dark.css";\n${BASE}\n`, "utf8");
    const { code, out, err } = run(join(dir, "entry.css"));
    expect(code).toBe(EXIT_ERROR);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain(":root:has(#dark:checked)");
  });
});
