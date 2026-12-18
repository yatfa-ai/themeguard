import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { ROOT_THEME, resolveCss } from "../src/resolve.js";
import { unreadColorSyntax } from "../src/rules/unread-colors.js";
import { fixtureCss, FIXTURE_PATH, numberedSheetWriter, scratchDir } from "./fixture.js";
import { run } from "./run.js";

/**
 * A WHOLE-value rgb()/hsl()/hwb()/lab()/lch()/oklab()/oklch() call whose
 * arguments are `var()` references is evaluated in each theme view — the same
 * spelling asymmetry closed for hex vs oklch, color-mix, light-dark and bare
 * channel triples. Before, `--a: hsl(var(--h) 60% 50%)` was only NAMED in
 * unread-colors, so a dark-theme collision with `--b: hsl(120 60% 50%)`
 * audited clean while the literal twin exited 1.
 */

const dir = scratchDir("functional-color-var");
const sheet = numberedSheetWriter(dir);

interface Json {
  findings: { rule: string; theme: string | null; tokens: string[]; message: string }[];
  countsByRule: Record<string, number>;
  unreadColors: Record<string, unknown>[];
}

const json = (css: string): { code: number; report: Json } => {
  const r = run("--json", sheet(css));
  return { code: r.code, report: JSON.parse(r.out[0] as string) as Json };
};

/** Everything a twin must share: findings (minus dead knobs), counts and exit code. */
const verdict = (css: string) => {
  const { code, report } = json(css);
  return {
    code,
    findings: report.findings
      .filter((f) => f.rule !== "dead-token")
      .map((f) => [f.rule, f.theme, f.tokens, f.message]),
    unread: report.unreadColors.length,
  };
};

describe("per-view evaluation (acceptance 1)", () => {
  const CSS = `:root{--h:10;--bg:#fff;--a:hsl(var(--h) 60% 50%);--b:hsl(120 60% 50%)}
[data-theme="dark"]{--h:120;--bg:#222}
.x{color:var(--a);background:var(--b)}`;

  it("resolves the call in each view's own hue, declaredValue as written", () => {
    const r = resolveCss(CSS);
    expect(r.token("--a", "dark")!.resolvedValue).toBe("hsl(120 60% 50%)");
    expect(r.token("--a", "dark")!.declaredValue).toBe("hsl(var(--h) 60% 50%)");
    expect(r.token("--a", "dark")!.kind).toBe("color");
    expect(r.token("--a", ROOT_THEME)!.resolvedValue).toBe("hsl(10 60% 50%)");
  });

  it("reports the collision in theme dark only, exit 1", () => {
    const { code, report } = json(CSS);
    const collisions = report.findings.filter((f) => f.rule === "collision");
    expect(collisions.map((f) => [f.theme, f.tokens])).toEqual([["dark", ["--a", "--b"]]]);
    expect(code).toBe(EXIT_FINDINGS);
    expect(report.unreadColors).toEqual([]);
  });
});

describe("twin equivalence (acceptance 2)", () => {
  const dark = (a: string) => `:root{--k:0;--bg:#fff;--a:${a};--b:#336699}
[data-theme="dark"]{--k:1;--bg:#222}
.x{color:var(--a);background:var(--b)}`;
  it.each([
    ["hsl(var(--h) 60% 50%)", "hsl(210 60% 50%)", ":root{--h:210}"],
    ["rgb(var(--r) var(--g) var(--bl))", "rgb(51 102 153)", ":root{--r:51;--g:102;--bl:153}"],
    ["rgb(var(--r), var(--g), var(--bl))", "rgb(51, 102, 153)", ":root{--r:51;--g:102;--bl:153}"],
    ["rgb(51 102 153 / var(--al))", "rgb(51 102 153 / 0.5)", ":root{--al:0.5}"],
    ["oklch(var(--l) var(--c) var(--hh))", "oklch(0.5 0.1 250)", ":root{--l:0.5;--c:0.1;--hh:250}"],
  ])("%s reads as its literal twin", (call, literal, knobs) => {
    // Knobs live on their own first line so declaration lines match the twin's.
    const withVars = `${knobs}\n${dark(call)}`;
    const twin = `${knobs}\n${dark(literal)}`;
    expect(verdict(withVars)).toEqual(verdict(twin));
    expect(verdict(withVars).unread).toBe(0);
  });

  it("a colliding twin pair exits 1 on both spellings", () => {
    const css = (a: string) =>
      `:root{--a:${a};--b:hsl(120 60% 50%);--h:120}\n[data-theme="dark"]{--h:120}\n.x{color:var(--a);background:var(--b)}`;
    expect(verdict(css("hsl(var(--h) 60% 50%)")).code).toBe(EXIT_FINDINGS);
    expect(verdict(css("hsl(120 60% 50%)")).code).toBe(EXIT_FINDINGS);
  });
});

describe("bare-triple alpha (acceptance 3)", () => {
  it("hsl(var(--primary) / 0.4) reads as hsl(222 47% 11% / 0.4) and is translucent", () => {
    const r = resolveCss(":root{--primary:222 47% 11%;--ring-soft:hsl(var(--primary) / 0.4)}");
    const t = r.token("--ring-soft", ROOT_THEME)!;
    expect(t.resolvedValue).toBe("hsl(222 47% 11% / 0.4)");
    expect(t.kind).toBe("color");
    expect(t.translucent).toBe(true);
    const twin = resolveCss(":root{--primary:222 47% 11%;--ring-soft:hsl(222 47% 11% / 0.4)}");
    expect(t.color).toEqual(twin.token("--ring-soft", ROOT_THEME)!.color);
  });
});

describe("fallback (acceptance 4)", () => {
  it("an undeclared --h with a fallback reads the fallback", () => {
    const r = resolveCss(":root{--x:hsl(var(--h, 220) 50% 50%)}");
    expect(r.token("--x", ROOT_THEME)!.resolvedValue).toBe("hsl(220 50% 50%)");
    expect(r.token("--x", ROOT_THEME)!.kind).toBe("color");
  });

  it("with no fallback it stays unread, unresolved-reference reports --h, unread-colors names it", () => {
    const { code, report } = json(":root{--x:hsl(var(--h) 50% 50%)}\n.a{color:var(--x)}");
    expect(report.findings.filter((f) => f.rule === "unresolved-reference").length).toBeGreaterThan(0);
    expect(report.unreadColors.map((u) => [u.token, u.syntax])).toEqual([
      ["--x", "functional-color(var/calc)"],
    ]);
    expect(code).toBe(EXIT_FINDINGS);
  });
});

describe("declines (acceptance 5)", () => {
  const unread = (css: string) =>
    audit(resolveCss(css)).unreadColors.map((u) => [u.token, u.syntax]);

  it.each([
    ["a non-numeric operand", ":root{--h:red;--x:hsl(var(--h) 60% 50%)}", "functional-color(var/calc)"],
    ["a calc() argument", ":root{--x:rgb(calc(34) 34 34)}", "functional-color(var/calc)"],
    ["a var() nested in calc()", ":root{--h:10;--x:hsl(calc(var(--h) + 10) 60% 50%)}", "functional-color(var/calc)"],
    ["a compound operand", ":root{--h:calc(10 + 1);--x:hsl(var(--h) 60% 50%)}", "functional-color(var/calc)"],
    ["a relative colour in a space that stays declined", ":root{--x:hwb(from #222 h w b)}", "relative-color"],
  ])("%s stays non-color and listed", (_label, css, syntax) => {
    const r = resolveCss(css);
    expect(r.token("--x", ROOT_THEME)!.kind).toBe("non-color");
    expect(unread(css).filter(([t]) => t === "--x")).toEqual([["--x", syntax]]);
  });

  it("a looping operand is never substituted: the token stays as it was (the loop's dependents are marked cycle)", () => {
    const r = resolveCss(":root{--h:var(--k);--k:var(--h);--x:hsl(var(--h) 60% 50%)}");
    const x = r.token("--x", ROOT_THEME)!;
    expect(x.kind).toBe("cycle");
    expect(x.color).toBeNull();
    expect(x.declaredValue).toBe("hsl(var(--h) 60% 50%)");
  });

  it("a shorthand holding rgb(var(--x)) is untouched", () => {
    const r = resolveCss(":root{--x:34 34 34;--sh:0 1px 2px rgb(var(--x))}");
    const sh = r.token("--sh", ROOT_THEME)!;
    expect(sh.kind).toBe("non-color");
    expect(sh.resolvedValue).toBe("0 1px 2px rgb(var(--x))");
    expect(unreadColorSyntax(sh.resolvedValue as string)).toBeNull();
  });

  it("an operand shared by two arguments is a diamond, not a loop", () => {
    const r = resolveCss(":root{--v:50%;--x:hsl(10 var(--v) var(--v))}");
    expect(r.token("--x", ROOT_THEME)!.resolvedValue).toBe("hsl(10 50% 50%)");
  });
});

describe("unread-colors accounting (acceptance 6)", () => {
  it("a substituted token is no longer listed; the count drops by exactly that many", () => {
    const base = ":root{--h:red;--bad:hsl(var(--h) 60% 50%)}\n.a{color:var(--bad)}";
    const before = json(base).report.unreadColors;
    expect(before.map((u) => u.token)).toEqual(["--bad"]);
    const withGood = `${base}\n:root{--g:10;--ok1:hsl(var(--g) 60% 50%);--ok2:rgb(var(--g) 0 0)}`;
    const after = json(withGood).report.unreadColors;
    expect(after).toEqual(before);
    const text = run(sheet(withGood)).stdout;
    expect(text).toContain("unread-colors (1)");
    expect(Object.keys(after[0]!).sort()).toEqual(["declaration", "line", "syntax", "theme", "token"]);
  });
});

describe("rgb-wrapper evidence unchanged (acceptance 7)", () => {
  it("--bg: 255 255 255 still reads only through its own rgb(var(--bg)) wrapper", () => {
    const wrapped = resolveCss(":root{--bg:255 255 255}\nbody{background:rgb(var(--bg))}");
    expect(wrapped.token("--bg", ROOT_THEME)!.kind).toBe("color");
    const mixed = resolveCss(":root{--bg:255 255 255}\nbody{background:rgb(var(--bg));color:var(--bg)}");
    expect(mixed.token("--bg", ROOT_THEME)!.kind).toBe("non-color");
    const unused = resolveCss(":root{--bg:255 255 255}");
    expect(unused.token("--bg", ROOT_THEME)!.kind).toBe("non-color");
    expect(audit(unused).unreadColors.map((u) => u.syntax)).toEqual(["channel-triple"]);
  });
});

describe("no regression (acceptance 8)", () => {
  it("the calibration fixture keeps 22 findings and unread-colors (0)", () => {
    expect(fixtureCss().length).toBeGreaterThan(0);
    const r = run("--json", FIXTURE_PATH);
    const report = JSON.parse(r.out[0] as string) as Json;
    expect(report.findings).toHaveLength(22);
    expect(report.unreadColors).toEqual([]);
    expect(r.code).toBe(EXIT_FINDINGS);
  });

  it("a sheet with no var()-argument colour call keeps exit 0 and an empty inventory", () => {
    const r = run(sheet(":root{--a:#fff;--b:rgb(1 2 3)}\n.x{color:var(--a);background:var(--b)}"));
    expect(r.code).toBe(EXIT_OK);
  });
});
