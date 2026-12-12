import { describe, expect, it } from "vitest";
import { EXIT_ERROR } from "../src/cli.js";
import { parseStylesheet, unrecognisedAttributeThemes } from "../src/parse.js";
import { run, writeSheet } from "./run.js";

/**
 * A palette written under SEVERAL attributes none of which the parser
 * recognises (Primer's `[data-color-mode][data-dark-theme]`) is refused like
 * its one-attribute twin, at the same bars.
 */

const BASE = `:root { --bg:#fff; --card:#f6f8fa; --fg:#1f2328; --muted:#656d76 }
body { background: var(--bg); color: var(--fg) } .c { background: var(--card); color: var(--muted) }
`;
const DARK = `--bg:#0d1117; --card:#0d1117; --fg:#e6edf3; --muted:#8b949e`;
const names = (css: string): string[] => unrecognisedAttributeThemes(parseStylesheet(css).scopes);

describe("compound unnamed attributes are refused", () => {
  const q2 = `${BASE}[data-color-mode="dark"][data-dark-theme="dark"] { ${DARK} }\n`;

  it("exits 2 naming both attributes and the themeAttributes key", () => {
    const r = run(writeSheet(q2));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.out).toEqual([]);
    expect(r.stderr).toContain("data-color-mode");
    expect(r.stderr).toContain("data-dark-theme");
    expect(r.stderr).toContain('"themeAttributes"');
  });

  it("with the mode attribute configured it audits the dark collision exactly as the single-attribute spelling", () => {
    const compound = run(writeSheet(q2, '{"themeAttributes": ["data-color-mode"]}'));
    const single = run(
      writeSheet(`${BASE}[data-color-mode="dark"] { ${DARK} }\n`, '{"themeAttributes": ["data-color-mode"]}'),
    );
    expect(compound.code).toBe(1);
    expect(compound.stdout).toContain("2 themes");
    expect(compound.stdout.split("\n").slice(1)).toEqual(single.stdout.split("\n").slice(1));
  });

  it("controls: the recognised spelling collides (exit 1), the single unnamed attribute refuses", () => {
    expect(run(writeSheet(`${BASE}[data-theme="dark"] { ${DARK} }\n`)).code).toBe(1);
    expect(run(writeSheet(`${BASE}[data-color-mode="dark"] { ${DARK} }\n`)).code).toBe(EXIT_ERROR);
  });

  it("reads the i/s flag, the html element and a trailing pseudo-class", () => {
    expect(names(`${BASE}html[data-a="x" i][data-b=y s]:hover { ${DARK} }`)).toEqual(["data-a", "data-b"]);
  });

  it("reads the auto spelling inside prefers-color-scheme", () => {
    const css = `${BASE}@media (prefers-color-scheme: dark) { [data-color-mode="auto"][data-light-theme="light"] { ${DARK} } }`;
    expect(run(writeSheet(css)).code).toBe(EXIT_ERROR);
  });
});

describe(":root-prefixed compound", () => {
  it("restating at least half the base refuses instead of folding into root", () => {
    const r = run(writeSheet(`${BASE}:root[data-color-mode=dark][data-dark-theme=dark] { ${DARK} }\n`));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stdout).not.toContain("collision");
  });

  it("restating fewer than half keeps today's fold", () => {
    const r = run(writeSheet(`${BASE}:root[data-color-mode=dark][data-dark-theme=dark] { --bg:#000 }\n`));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("No findings");
  });
});

describe("components stay quiet", () => {
  it("a two-attribute override of fresh names never refuses", () => {
    const css = `${BASE}[data-size=lg][data-density=compact] { --pad: 2rem; --gap: 1rem }`;
    expect(names(css)).toEqual([]);
    expect(run(writeSheet(css)).code).not.toBe(EXIT_ERROR);
  });

  it("a two-attribute bare block restating 2 of 4 base names is below the absolute floor", () => {
    const css = `${BASE}[data-size=lg][data-density=compact] { --bg:#000; --fg:#fff }`;
    expect(names(css)).toEqual([]);
    expect(run(writeSheet(css)).code).not.toBe(EXIT_ERROR);
  });

  it("a presence-only attribute in the compound is not a candidate", () => {
    expect(names(`${BASE}[data-a=x][data-b] { ${DARK} }`)).toEqual([]);
  });
});

describe("compounds naming a recognised attribute keep today's reading", () => {
  for (const sel of ['[data-theme="dark"][data-contrast="high"]', "[data-bs-theme=dark][data-x=y]"]) {
    it(`${sel} is theme "dark", never a refusal`, () => {
      expect(names(`${BASE}${sel} { ${DARK} }`)).toEqual([]);
      const r = run(writeSheet(`${BASE}${sel} { ${DARK} }`));
      expect(r.code).toBe(1);
      expect(r.stdout).toContain("dark");
    });
  }
});

describe("base-less compound variants", () => {
  const USES = `.a { color: var(--fg); background: var(--bg); }\n.b { border-color: var(--brand); background: var(--card); }\n`;
  const sib = (v: string, bg: string): string =>
    `[data-a=${v}][data-b=1] { --bg:${bg}; --card:${bg}; --fg:#777777; --brand:#0044ff }\n`;

  it("two sibling compound variants sharing three colour names refuse", () => {
    const css = sib("x", "#ffffff") + sib("y", "#111111") + USES;
    expect(names(css)).toEqual(["data-a", "data-b"]);
    expect(run(writeSheet(css)).code).toBe(EXIT_ERROR);
  });

  it("a lone compound variant never refuses", () => {
    const css = sib("x", "#ffffff") + USES;
    expect(names(css)).toEqual([]);
    expect(run(writeSheet(css)).code).not.toBe(EXIT_ERROR);
  });
});
