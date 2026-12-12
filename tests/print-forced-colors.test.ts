import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { parseStylesheet } from "../src/parse.js";
import { resolveCss } from "../src/resolve.js";
import { run, writeSheet } from "./run.js";
import { summariseFindings } from "./audit-summary.js";

/**
 * A single-feature `@media print { :root { … } }` and
 * `@media (forced-colors: active) { :root { … } }` are palettes of their own,
 * selected by the medium / user agent — themes beside the base named `print`
 * and `forced-colors`, exactly like `prefers-contrast` — not a cascade over
 * the base. Folding them in let a print block's light values overwrite the
 * screen palette's collision, and left system-colour values "unread" under
 * `root`.
 */

const BASE = ":root{--bg:#0b0b0b;--surface:#0b0b0b;--text:#eeeeee;--muted:#999999}";
const PRINT = "--bg:#ffffff;--surface:#f4f4f4;--text:#000000;--muted:#444444";
const FORCED = "--bg:Canvas;--surface:Canvas;--text:CanvasText;--muted:GrayText";

const result = (css: string) => audit(resolveCss(css));
const themesOf = (css: string) => result(css).coverage.map((c) => c.theme);
const collisions = (css: string) => result(css).findings.filter((f) => f.rule === "collision");

describe("@media print is its own theme", () => {
  const css = `${BASE}\n@media print{:root{${PRINT}}}\n`;

  it("keeps the screen palette's collision visible, in theme root", () => {
    const found = collisions(css);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("root");
    expect(themesOf(css)).toEqual(["root", "print"]);
  });

  it("control: the same base without the block collides and covers one theme", () => {
    expect(collisions(BASE)).toHaveLength(1);
    expect(themesOf(BASE)).toEqual(["root"]);
  });

  it("reports a collision inside the print block once, in theme print", () => {
    const healthy = ":root{--bg:#0b0b0b;--surface:#1b1b1b;--text:#eeeeee;--muted:#999999}";
    const found = collisions(`${healthy}\n@media print{:root{--bg:#ffffff;--surface:#ffffff}}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("print");
  });

  it("nested :root { @media print { … } } equals the flat spelling", () => {
    const flat = summariseFindings(css);
    const nested = (c: string) => {
      const r = summariseFindings(c);
      return { themes: r.themes, findings: r.findings.filter((f) => !f.startsWith("dead-token")) };
    };
    const want = nested(css);
    expect(nested(`${BASE}\n:root{@media print{${PRINT}}}\n`)).toEqual(want);
    expect(nested(`${BASE}\n@media PRINT{html{${PRINT}}}\n`)).toEqual(want);
    expect(nested(`${BASE}\n@media   print{:where(html){${PRINT}}}\n`)).toEqual(want);
    const scopes = parseStylesheet(`${BASE}\n:root{@media print{${PRINT}}}\n`).scopes;
    expect(scopes.filter((s) => s.kind === "root").map((s) => s.colorScheme)).toEqual([undefined, "print"]);
    expect(parseStylesheet(css).themes).toContain("print");
  });
});

describe("@media (forced-colors: active) is its own theme", () => {
  const css = `${BASE}\n@media (forced-colors:active){:root{${FORCED}}}\n`;

  it("keeps the root collision (system colours are no lockstep witness)", () => {
    const found = collisions(css);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("root");
    expect(themesOf(css)).toEqual(["root", "forced-colors"]);
  });

  it("names the forced-colors theme, not root, in unread-colors", () => {
    const unread = result(css).unreadColors;
    expect(unread.length).toBeGreaterThan(0);
    expect(unread.every((u) => u.theme === "forced-colors")).toBe(true);
    expect(unread).toHaveLength(4);
  });

  it("spellings: only/screen/all, case, nested, html", () => {
    const want = themesOf(css);
    for (const c of [
      `${BASE}\n@media only screen and (forced-colors: ACTIVE){:root{${FORCED}}}\n`,
      `${BASE}\n@media all and ( forced-colors : active ){html{${FORCED}}}\n`,
      `${BASE}\n:root{@media (forced-colors: active){${FORCED}}}\n`,
    ]) {
      expect(themesOf(c)).toEqual(want);
    }
  });
});

describe("not-taken preludes keep the folded reading", () => {
  const folded = (prelude: string) => themesOf(`${BASE}\n${prelude}{:root{${PRINT}}}\n`);
  it.each([
    ["print with a feature", "@media print and (min-width: 40rem)"],
    ["print in an OR list", "@media print, (prefers-color-scheme: dark)"],
    ["forced-colors none", "@media (forced-colors: none)"],
    ["forced-colors with contrast", "@media (forced-colors: active) and (prefers-contrast: more)"],
    ["forced-colors in an OR list", "@media (forced-colors: active), print"],
    ["print with a colour-scheme feature", "@media print and (prefers-color-scheme: dark)"],
  ])("%s", (_name, prelude) => {
    expect(folded(prelude)).toEqual(["root"]);
  });

  it("families never combine: print inside dark, forced-colors inside contrast", () => {
    for (const [outer, inner] of [
      ["(prefers-color-scheme: dark)", "print"],
      ["print", "(prefers-color-scheme: dark)"],
      ["(prefers-contrast: more)", "(forced-colors: active)"],
      ["(forced-colors: active)", "print"],
    ]) {
      const css = `${BASE}\n@media ${outer}{@media ${inner}{:root{${PRINT}}}}\n`;
      expect(themesOf(css), `${outer} / ${inner}`).toEqual(["root"]);
    }
  });
});

describe("family-consistency exempts print and forced-colors themes", () => {
  // `--surface-raised` shares the `--surface` family; a print block that restates
  // `--surface` and not its sibling is the normal shape of a print block.
  const wide =
    ":root{--bg:#0b0b0b;--surface:#1b1b1b;--surface-raised:#2a2a2a;--text:#eeeeee;--muted:#999999}";
  const familyIn = (css: string) => result(css).findings.filter((f) => f.rule === "family-consistency");

  it("print and forced-colors partial blocks raise no family-consistency finding", () => {
    expect(familyIn(`${wide}\n@media print{:root{--bg:#fff;--surface:#f4f4f4;--text:#000}}\n`)).toEqual([]);
    expect(familyIn(`${wide}\n@media (forced-colors:active){:root{--surface:Canvas;--text:CanvasText}}\n`)).toEqual([]);
  });

  it("control: contrast-more keeps the family treatment", () => {
    const found = familyIn(`${wide}\n@media (prefers-contrast:more){:root{--bg:#fff;--surface:#f4f4f4;--text:#000}}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("contrast-more");
  });
});

describe("--json and config suppress see the new theme names", () => {
  // The collision sits inside the print block itself, so its theme is `print`.
  const healthy = ":root{--bg:#0b0b0b;--surface:#1b1b1b;--text:#eeeeee;--muted:#999999}";
  const css = `${healthy}\n@media print{:root{--bg:#ffffff;--surface:#ffffff}}\n`;

  it("generates a suppress entry naming theme print, which then silences it", () => {
    const sheet = writeSheet(css);
    const generated = run("--suppress-entries", "--reason", "test", sheet);
    const entries = (JSON.parse(generated.stdout) as { suppress: { rule: string; theme?: string }[] }).suppress;
    expect(entries.filter((e) => e.rule === "collision").map((e) => e.theme)).toEqual(["print"]);
    const withConfig = writeSheet(css, generated.stdout);
    const after = run(withConfig);
    expect(after.stdout).toContain("collision (0)");
    expect(after.stdout).toContain("unmatched (0)");
  });

  it("lists print among the themes in --json", () => {
    expect(run("--json", writeSheet(css)).stdout).toContain('"print"');
  });
});
