import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { parseStylesheet } from "../src/parse.js";
import { resolveCss } from "../src/resolve.js";
import { summariseFindings } from "./audit-summary.js";

/**
 * A single-feature `@media (prefers-contrast: more|less) { :root { … } }` is a
 * palette of its own, selected by the OS setting — a theme beside the base
 * named `contrast-more` / `contrast-less`, exactly as `prefers-color-scheme`
 * names `dark` / `light` — not a cascade over the base. Folding it in (the old
 * reading) let the high-contrast values overwrite the base palette's defects
 * and left the high-contrast palette itself unaudited. Compound conditions,
 * comma lists, non-screen media types and `no-preference` keep the folded
 * reading.
 */

const BASE = ":root{--text-muted:#888888;--text-faint:#888888;--bg:#ffffff}";
const GOOD = "--text-muted:#222222;--text-faint:#555555;--bg:#ffffff";
const COLLAPSED = "--text-muted:#222222;--text-faint:#222222;--bg:#ffffff";
const HEALTHY_BASE = ":root{--text-muted:#222222;--text-faint:#777777;--bg:#ffffff}";

const collisions = (css: string) =>
  audit(resolveCss(css)).findings.filter((f) => f.rule === "collision");
const themesOf = (css: string) => audit(resolveCss(css)).coverage.map((c) => c.theme);

describe("prefers-contrast: more is its own theme", () => {
  const css = `${BASE}\n@media (prefers-contrast: more){:root{${GOOD}}}\n`;

  it("keeps the base palette's collision and scale-collapse visible", () => {
    const r = audit(resolveCss(css));
    expect(r.findings.filter((f) => f.rule === "collision")).toHaveLength(1);
    expect(r.findings.filter((f) => f.rule === "scale-collapse")).toHaveLength(1);
    expect(r.findings.filter((f) => f.rule === "collision")[0]?.theme).toBe("root");
  });

  it("covers two themes, and the good high-contrast palette has no finding of its own", () => {
    const r = audit(resolveCss(css));
    expect(r.coverage.map((c) => c.theme)).toEqual(["root", "contrast-more"]);
    expect(r.findings.filter((f) => f.theme === "contrast-more")).toEqual([]);
  });

  it("control: the same base without the block collides too", () => {
    expect(collisions(BASE)).toHaveLength(1);
    expect(themesOf(BASE)).toEqual(["root"]);
  });

  it("blames a collapsing high-contrast block on contrast-more, not root", () => {
    const found = collisions(`${HEALTHY_BASE}\n@media (prefers-contrast: more){:root{${COLLAPSED}}}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("contrast-more");
    expect(found[0]?.message).toContain('theme "root" declares them apart');
    expect(found[0]?.message).not.toContain("no other theme declares them apart");
  });
});

describe("the spellings read the same", () => {
  const flat = `${BASE}\n@media (prefers-contrast: more){:root{${GOOD}}}\n`;
  // Dead-token messages cite the declaring selector (`html:2` vs `:root:2`),
  // which legitimately differs by spelling; every other finding must not.
  const read = (css: string) => {
    const r = summariseFindings(css);
    return { themes: r.themes, findings: r.findings.filter((f) => !f.startsWith("dead-token")) };
  };
  const want = read(flat);

  it("nested :root { @media … }", () => {
    expect(read(`${BASE}\n:root{@media (prefers-contrast: more){${GOOD}}}\n`)).toEqual(want);
  });
  it("html { … } flat and nested", () => {
    expect(read(`${BASE}\n@media (prefers-contrast: more){html{${GOOD}}}\n`)).toEqual(want);
    expect(read(`${BASE}\nhtml{@media (prefers-contrast: more){${GOOD}}}\n`)).toEqual(want);
  });
  it(":where(html), screen and only-screen preludes", () => {
    expect(read(`${BASE}\n@media (prefers-contrast: more){:where(html){${GOOD}}}\n`)).toEqual(want);
    expect(read(`${BASE}\n@media only screen and (prefers-contrast: more){:root{${GOOD}}}\n`)).toEqual(want);
  });
  it("prefers-contrast: less is contrast-less", () => {
    const less = `${BASE}\n@media (prefers-contrast: less){:root{${GOOD}}}\n`;
    expect(themesOf(less)).toEqual(["root", "contrast-less"]);
    expect(parseStylesheet(less).themes).toContain("contrast-less");
  });
  it("more and less are separate themes beside a dark one", () => {
    const css = `${BASE}\n@media (prefers-contrast: more){:root{${GOOD}}}\n@media (prefers-contrast: less){:root{${GOOD}}}\n@media (prefers-color-scheme: dark){:root{--text-muted:#eeeeee;--text-faint:#aaaaaa;--bg:#000000}}\n`;
    expect(themesOf(css)).toEqual(["root", "contrast-more", "contrast-less", "dark"]);
  });
});

describe("unchanged boundaries keep the folded-into-base reading", () => {
  const folded = (prelude: string) => themesOf(`${BASE}\n${prelude}{:root{${GOOD}}}\n`);
  it.each([
    ["a second feature", "@media (prefers-contrast: more) and (min-width: 40rem)"],
    ["a comma list", "@media (prefers-contrast: more), print"],
    ["print", "@media print and (prefers-contrast: more)"],
    ["no-preference", "@media (prefers-contrast: no-preference)"],
    ["a compound with colour scheme", "@media (prefers-color-scheme: dark) and (prefers-contrast: more)"],
    ["reduced motion", "@media (prefers-reduced-motion: reduce)"],
  ])("%s", (_name, prelude) => {
    expect(folded(prelude)).toEqual(["root"]);
  });

  it("a colour-scheme query nested in a contrast one is a compound and folds", () => {
    const css = `${BASE}\n@media (prefers-contrast: more){@media (prefers-color-scheme: dark){:root{${GOOD}}}}\n`;
    expect(themesOf(css)).toEqual(["root"]);
  });

  it("html:not(.light) under a contrast block is not read as a scheme palette", () => {
    const css = `${BASE}\n@media (prefers-contrast: more){html:not(.light){${GOOD}}}\n`;
    expect(themesOf(css)).toEqual(["root"]);
  });
});
