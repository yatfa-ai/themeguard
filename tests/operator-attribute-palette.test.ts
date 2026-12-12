import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT_ERROR } from "../src/cli.js";
import { operatorAttributePalettes, parseStylesheet } from "../src/parse.js";
import { run, runSheet } from "./run.js";

/**
 * A full palette written under an attribute selector spelled with an operator
 * other than `=` is deliberately not read as a theme, but it used to be
 * dropped (bare) or folded last-wins into the base (`:root[…]`) while the
 * audit reported success. The loader now refuses it (exit 2) at the
 * palette-variant bar the unnamed-attribute refusal uses. Nothing is READ
 * differently.
 */

const BASE = `
  :root { --bg: #ffffff; --card: #f0f0f0; --fg: #111111; --border: #dddddd; }
  .page { background: var(--bg); color: var(--fg); border-color: var(--border); }
  .panel { background: var(--card); color: var(--fg); }
`;
// A dark palette whose own --bg == --card.
const DARK_SAME = "--bg: #111111; --card: #111111; --fg: #eeeeee; --border: #333333;";
const OPERATORS = ["^=", "~=", "*=", "|=", "$="];

describe("a full palette under a non-= attribute operator is refused", () => {
  for (const op of OPERATORS) {
    it(`[data-theme${op}"dark"] exits 2, naming the operator and attribute`, () => {
      const { code, out, err } = runSheet(`${BASE}\n[data-theme${op}"dark"] { ${DARK_SAME} }\n`);
      expect(code).toBe(EXIT_ERROR);
      expect(out).toEqual([]);
      const text = err.join("\n");
      expect(text).toContain(`[data-theme${op}"dark"]`);
      expect(text).toContain(`${op} on data-theme`);
      expect(text).toMatch(/one block per value with =/);
      expect(text).toMatch(/themeAttributes/);
    });
  }

  it("the case flag and html/body spellings are candidates too", () => {
    for (const sel of [`[data-theme^="dark" i]`, `html[data-theme*=dark]`, `body[data-theme~="dark"]`]) {
      expect(runSheet(`${BASE}\n${sel} { ${DARK_SAME} }\n`).code, sel).toBe(EXIT_ERROR);
    }
  });

  it(":root[data-theme^=\"dark\"] exits 2 instead of a false root collision", () => {
    const { code, out, err } = runSheet(`${BASE}\n:root[data-theme^="dark"] { ${DARK_SAME} }\n`);
    expect(code).toBe(EXIT_ERROR);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain(':root[data-theme^="dark"]');
  });

  it("an unconfigured [data-mode~=\"dark\"] exits 2 like its = twin", () => {
    expect(runSheet(`${BASE}\n[data-mode="dark"] { ${DARK_SAME} }\n`).code).toBe(EXIT_ERROR);
    expect(runSheet(`${BASE}\n[data-mode~="dark"] { ${DARK_SAME} }\n`).code).toBe(EXIT_ERROR);
  });

  it("a selector-list member and a compound of operator attributes are found", () => {
    expect(runSheet(`${BASE}\n.x, [data-theme^="dark"] { ${DARK_SAME} }\n`).code).toBe(EXIT_ERROR);
    expect(runSheet(`${BASE}\n[data-a^="x"][data-b*="y"] { ${DARK_SAME} }\n`).code).toBe(EXIT_ERROR);
  });

  it("names every offending selector, deduplicated, in scope order", () => {
    const css = `${BASE}\n[data-theme^="dark"] { ${DARK_SAME} }\n[data-theme^="dark"] { ${DARK_SAME} }\n[data-mode~="x"] { ${DARK_SAME} }\n`;
    const found = operatorAttributePalettes(parseStylesheet(css).scopes);
    expect(found.map((f) => f.selector)).toEqual(['[data-theme^="dark"]', '[data-mode~="x"]']);
    expect(found[0]?.attributes).toEqual([{ name: "data-theme", operator: "^=" }]);
  });
});

describe("below the bar, or classified otherwise, the output is untouched", () => {
  const stays = (css: string) => {
    const { code, err } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  };

  it("component overrides stay quiet", () => {
    stays(`${BASE}\n[class*="btn-"] { --pad: 2rem; }\n`);
    stays(`${BASE}\n[data-size^="l"] { --pad: 2rem; --gap: 1rem; }\n`);
    stays(`${BASE}\n:root[data-size^="l"] { --pad: 2rem; }\n`);
    stays(`${BASE}\n[data-size~="l"] { --bg: #000000; --card: #111111; }\n`);
  });

  it("a variant restating fewer than half the base stays quiet", () => {
    stays(`${BASE}\n[data-theme^="dark"] { --bg: #000000; --fg: #ffffff; --card: #111111; }\n`.replace("--card: #111111;", ""));
  });

  it("a sheet using only = themes is unchanged", () => {
    stays(`${BASE}\n[data-theme="dark"] { ${DARK_SAME.replace("--card: #111111", "--card: #222222")} }\n`);
  });

  it("classification is unchanged: kind other, theme null", () => {
    const scopes = parseStylesheet(`${BASE}\n[data-theme^="dark"] { ${DARK_SAME} }\n`).scopes;
    const last = scopes.at(-1);
    expect(last?.kind).toBe("other");
    expect(last?.theme).toBeNull();
  });
});

describe("the refusal reads the whole import closure", () => {
  let root: string | undefined;
  afterAll(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  });

  it("an operator palette in an @import-ed file exits 2, citing that file", () => {
    root = mkdtempSync(join(tmpdir(), "themeguard-operator-"));
    const dir = join(root, "closure");
    mkdirSync(dir);
    writeFileSync(join(dir, "dark.css"), `[data-theme^="dark"] { ${DARK_SAME} }\n`, "utf8");
    writeFileSync(join(dir, "entry.css"), `@import "./dark.css";\n${BASE}\n`, "utf8");
    const { code, out, err } = run(join(dir, "entry.css"));
    expect(code).toBe(EXIT_ERROR);
    expect(out).toEqual([]);
    const text = err.join("\n");
    expect(text).toContain('[data-theme^="dark"]');
    expect(text).toContain("dark.css");
  });
});
