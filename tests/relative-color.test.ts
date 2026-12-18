import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { EXIT_FINDINGS } from "../src/cli.js";
import { evaluateRelativeColor, parseColor, relativeColorParts, toCss } from "../src/color.js";
import { ROOT_THEME, resolveCss } from "../src/resolve.js";
import { numberedSheetWriter, scratchDir } from "./fixture.js";
import { run } from "./run.js";

/**
 * A WHOLE-value relative colour in rgb / hsl / oklab / oklch —
 * `oklch(from var(--brand) calc(l - 0.1) c h)`, `rgb(from var(--brand) r g b /
 * 0.4)` — is evaluated against its origin in each theme view, so a derived
 * palette is judged like the same tokens written as literals. hwb / lab / lch /
 * color() relative forms stay declined (named `relative-color` in unread-colors).
 */

const dir = scratchDir("relative-color");
const sheet = numberedSheetWriter(dir);

interface Json {
  findings: { rule: string; theme: string | null; tokens: string[] }[];
  unreadColors: { theme: string; token: string; syntax: string; line: number }[];
}
const json = (css: string): { code: number; report: Json } => {
  const r = run("--json", sheet(css));
  return { code: r.code, report: JSON.parse(r.out[0] as string) as Json };
};
const tok = (css: string, name: string, theme: string = ROOT_THEME) =>
  resolveCss(css).token(name, theme)!;
const unread = (css: string) => audit(resolveCss(css)).unreadColors.map((u) => [u.token, u.syntax]);

describe("evaluation (acceptance 1)", () => {
  const CSS = ":root{--brand:#3b82f6;--hover:oklch(from var(--brand) calc(l - 0.1) c h)}";

  it("reads --hover as a colour darker than the brand, declaredValue as written", () => {
    const t = tok(CSS, "--hover");
    expect(t.kind).toBe("color");
    expect(t.declaredValue).toBe("oklch(from var(--brand) calc(l - 0.1) c h)");
    expect(t.resolvedValue).toMatch(/^oklch\(0\.52308\d* 0\.18801\d* 259\.81\d*\)$/);
    expect(toCss(t.color!)).toBe(toCss(parseColor("oklch(0.5230830326 0.188014734508 259.814528525)")!));
  });

  it("no longer lists it in unread-colors", () => {
    expect(unread(CSS)).toEqual([]);
  });
});

describe("twin equivalence (acceptance 2)", () => {
  it.each([
    ["oklch(from #3b82f6 l c h)", "#3b82f6"],
    ["oklab(from #3b82f6 l a b)", "#3b82f6"],
    ["rgb(from #3b82f6 r g b)", "#3b82f6"],
    ["rgba(from #3b82f6 r g b)", "#3b82f6"],
    ["hsl(from #3b82f6 h s l)", "#3b82f6"],
    ["hsla(from #3b82f6 h s l)", "#3b82f6"],
    ["oklch(from #3b82f6 l c 120)", "oklch(0.623083 0.188015 120)"],
    ["rgb(from rebeccapurple r g b)", "rebeccapurple"],
    ["hsl(from #777 h s l)", "#777"],
    ["oklch(from #fff l c h)", "#fff"],
    ["oklch(from #000 l c h)", "#000"],
  ])("%s resolves like %s", (rel, twin) => {
    const r = resolveCss(`:root{--a:${rel};--b:${twin}}`);
    expect(r.token("--a", ROOT_THEME)!.kind).toBe("color");
    expect(toCss(r.token("--a", ROOT_THEME)!.color!)).toBe(toCss(r.token("--b", ROOT_THEME)!.color!));
  });

  it("a collision between the relative form and its hex twin is reported and exits 1", () => {
    const css = ":root{--a:oklch(from #3b82f6 l c h);--b:#3b82f6}\n.x{color:var(--a);background:var(--b)}";
    const { code, report } = json(css);
    expect(report.findings.filter((f) => f.rule === "collision").map((f) => f.tokens)).toEqual([
      ["--a", "--b"],
    ]);
    expect(code).toBe(EXIT_FINDINGS);
    expect(report.unreadColors).toEqual([]);
  });

  it("origin may itself be a relative colour, a color-mix() or a function literal", () => {
    const css = `:root{--base:#3b82f6;--m:color-mix(in srgb, #fff, #000);--lit:rgb(10 20 30);
      --a:rgb(from var(--m) r g b);--c:rgb(from rgb(from var(--base) r g b) r g b);--d:rgb(from var(--lit) r g b)}`;
    expect(toCss(tok(css, "--a").color!)).toBe(toCss(tok(css, "--m").color!));
    expect(toCss(tok(css, "--c").color!)).toBe("#3B82F6");
  });
});

describe("alpha (acceptance 3)", () => {
  const CSS = ":root{--brand:#3b82f6;--half:rgba(59,130,246,0.5);--ring:rgb(from var(--brand) r g b / 0.4);--halved:rgb(from var(--half) r g b / calc(alpha * 0.5));--keep:rgb(from var(--half) r g b);--pct:rgb(from var(--brand) r g b / 25%)}";

  it("sets a literal alpha, translucent like the rgba literal", () => {
    const t = tok(CSS, "--ring");
    expect(t.kind).toBe("color");
    expect(t.translucent).toBe(true);
    expect(toCss(t.color!)).toBe("rgba(59, 130, 246, 0.4)");
    expect(toCss(tok(CSS, "--pct").color!)).toBe("rgba(59, 130, 246, 0.25)");
  });

  it("calc(alpha * 0.5) halves the origin's alpha; an omitted alpha keeps it", () => {
    expect(toCss(tok(CSS, "--halved").color!)).toBe("rgba(59, 130, 246, 0.25)");
    expect(toCss(tok(CSS, "--keep").color!)).toBe("rgba(59, 130, 246, 0.5)");
  });
});

describe("per theme view (acceptance 4)", () => {
  const CSS = `:root{--brand:#3b82f6;--hover:oklch(from var(--brand) calc(l - 0.1) c h);--twin:#1a62d3;--bg:#fff}
.dark{--brand:#ef4444;--twin:#aa1111;--bg:#111}
.x{color:var(--hover);background:var(--twin)}`;

  it("resolves the derived token from each view's own origin", () => {
    const root = tok(CSS, "--hover", ROOT_THEME);
    const dark = tok(CSS, "--hover", "dark");
    expect(root.kind).toBe("color");
    expect(dark.kind).toBe("color");
    expect(toCss(root.color!)).not.toBe(toCss(dark.color!));
    expect(toCss(root.color!)).toBe("#1A62D3");
  });

  it("reports a collision reachable only in dark with theme dark", () => {
    const css = `:root{--brand:#3b82f6;--hover:rgb(from var(--brand) b g r);--twin:#ff0000}
.dark{--brand:#0000ff}
.x{color:var(--hover);background:var(--twin)}`;
    const { report } = json(css);
    expect(report.findings.filter((f) => f.rule === "collision").map((f) => [f.theme, f.tokens])).toEqual([
      ["dark", ["--hover", "--twin"]],
    ]);
  });
});

describe("hsl channel binding", () => {
  it("rotates the hue and keeps s / l (numbers 0-100)", () => {
    const css = ":root{--a:hsl(from hsl(0 100% 50%) calc(h + 120) s l);--b:hsl(120 100% 50%);--c:hsl(from #ff0000 h 50% 25%);--d:hsl(50 50% 25%)}";
    expect(toCss(tok(css, "--a").color!)).toBe(toCss(tok(css, "--b").color!));
    expect(toCss(tok(css, "--c").color!)).toBe(toCss(parseColor("hsl(0 50% 25%)")!));
  });
});

describe("the wrong-space-keyword decision", () => {
  it("oklch(from #fff h c l) is EVALUATED as written: every oklch keyword is valid in every slot", () => {
    // White is achromatic, so its hue keyword is 0 (powerless): lightness slot = 0, chroma ~ 0, hue slot = 1.
    const t = tok(":root{--x:oklch(from #fff h c l)}", "--x");
    expect(t.kind).toBe("color");
    expect(toCss(t.color!)).toBe("#000000");
    expect(unread(":root{--x:oklch(from #fff h c l)}")).toEqual([]);
  });

  it("rgb(from #fff l c h) is a genuine wrong-space keyword and declines", () => {
    const css = ":root{--x:rgb(from #fff l c h)}";
    expect(tok(css, "--x").kind).toBe("non-color");
    expect(unread(css)).toEqual([["--x", "relative-color"]]);
  });
});

describe("declines (acceptance 5)", () => {
  it.each([
    ["an unresolved origin", ":root{--x:hsl(from var(--missing) h s l)}"],
    ["a loop through the origin", ":root{--x:hsl(from var(--y) h s l);--y:rgb(from var(--x) r g b)}"],
    ["a var() in a slot", ":root{--x:oklch(from red l c var(--x2));--x2:10}"],
    ["a wrong-space keyword", ":root{--x:rgb(from #fff l c h)}"],
    ["division by zero", ":root{--x:oklch(from #3b82f6 calc(l / 0) c h)}"],
    ["a lab() relative colour", ":root{--x:lab(from #3b82f6 l a b)}"],
    ["an lch() relative colour", ":root{--x:lch(from #3b82f6 l c h)}"],
    ["an hwb() relative colour", ":root{--x:hwb(from #3b82f6 h w b)}"],
    ["a color() relative colour", ":root{--x:color(from #3b82f6 srgb r g b)}"],
    ["a nested var() in calc", ":root{--k:0.1;--x:oklch(from #3b82f6 calc(l - var(--k)) c h)}"],
    ["`none` in a slot", ":root{--x:rgb(from #3b82f6 none g b)}"],
    ["`none` as alpha", ":root{--x:rgb(from #3b82f6 r g b / none)}"],
    ["another function in a slot", ":root{--x:rgb(from #3b82f6 min(r, 1) g b)}"],
    ["an unspaced minus", ":root{--x:oklch(from #3b82f6 calc(l -0.1) c h)}"],
    ["a percentage in a hue slot", ":root{--x:hsl(from #3b82f6 50% s l)}"],
    ["a currentColor origin", ":root{--x:rgb(from currentColor r g b)}"],
    ["a system-colour origin", ":root{--x:rgb(from Canvas r g b)}"],
    ["a non-colour origin", ":root{--o:12px;--x:rgb(from var(--o) r g b)}"],
    ["a legacy comma form", ":root{--x:rgb(from #3b82f6, r, g, b)}"],
    ["a channel triple origin", ":root{--t:222 47% 11%;--x:rgb(from var(--t) r g b)}"],
    ["an unreadable light-dark() origin", ":root{--x:rgb(from light-dark(var(--m), #000) r g b)}"],
    ["a missing slot", ":root{--x:rgb(from #3b82f6 r g)}"],
    ["an extra slot", ":root{--x:rgb(from #3b82f6 r g b b)}"],
  ])("%s stays non-color, listed as relative-color, no throw", (_label, css) => {
    const r = resolveCss(css);
    expect(r.token("--x", ROOT_THEME)!.kind).not.toBe("color");
    if (!css.includes("--m") && !css.includes("--y")) {
      expect(unread(css).filter(([t]) => t === "--x")).toEqual([["--x", "relative-color"]]);
    }
  });

  it("an out-of-nesting loop is a cycle, not a colour", () => {
    expect(tok(":root{--x:hsl(from var(--y) h s l);--y:rgb(from var(--x) r g b)}", "--x").kind).toBe("cycle");
  });
});

describe("the unread-colors count (acceptance 6)", () => {
  const CSS = `:root{--brand:#3b82f6;
  --e1:oklch(from var(--brand) calc(l - 0.1) c h);
  --e2:rgb(from var(--brand) r g b / 0.4);
  --d1:lab(from var(--brand) l a b);
  --d2:hsl(from var(--missing) h s l);
  --d3:rgb(from #fff l c h)}
.x{color:var(--e1);background:var(--e2);border-color:var(--d1);outline-color:var(--d2);fill:var(--d3)}`;

  it("drops by exactly the evaluated tokens and keeps the declined rows", () => {
    const { report } = json(CSS);
    expect(report.unreadColors.map((u) => [u.theme, u.token, u.syntax])).toEqual([
      ["root", "--d1", "relative-color"],
      ["root", "--d2", "relative-color"],
      ["root", "--d3", "relative-color"],
    ]);
  });
});

describe("unit — relativeColorParts / evaluateRelativeColor", () => {
  const origin = parseColor("#3b82f6")!;

  it("reads the structure without judging it", () => {
    expect(relativeColorParts("RGBA(from var(--b) r g b / 0.4)")).toEqual({
      fn: "rgb",
      origin: "var(--b)",
      slots: ["r", "g", "b"],
      alpha: "0.4",
    });
    expect(relativeColorParts("oklch(from rgb(1 2 3) calc(l - 0.1) c h)")).toMatchObject({
      origin: "rgb(1 2 3)",
      slots: ["calc(l - 0.1)", "c", "h"],
      alpha: null,
    });
  });

  it.each(["rgb(1 2 3)", "hwb(from red h w b)", "lab(from red l a b)", "color(from red srgb r g b)", "rgb(from red r g)", "rgb(from red r g b /)"])(
    "%s is not a supported relative colour",
    (v) => {
      expect(relativeColorParts(v)).toBeNull();
    },
  );

  it("calc follows operator precedence and parentheses", () => {
    const e = (slot: string) =>
      evaluateRelativeColor({ fn: "rgb", origin: "x", slots: [slot, "0", "0"], alpha: null }, origin);
    expect(e("calc(1 + 2 * 3)")).toBe("rgb(7 0 0)");
    expect(e("calc((1 + 2) * 3)")).toBe("rgb(9 0 0)");
    expect(e("calc(r / 2)")).toBe("rgb(29.5 0 0)");
    expect(e("calc(10% + 5)")).toBe("rgb(30.5 0 0)");
    expect(e("calc(1 / 0)")).toBeNull();
    expect(e("calc(1 / 10%)")).toBeNull();
  });
});

describe("no relative colour, no change (acceptance 7)", () => {
  it("a sheet with none audits identically to its pre-feature reading", () => {
    const css = ":root{--a:#fff;--b:oklch(0.5 0.1 250);--c:color-mix(in srgb,#fff,#000)}";
    expect(unread(css)).toEqual([]);
    expect(tok(css, "--b").resolvedValue).toBe("oklch(0.5 0.1 250)");
  });
});
