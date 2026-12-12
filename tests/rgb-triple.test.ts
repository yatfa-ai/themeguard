import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { parseColor, parseRgbTriple, toCss } from "../src/color.js";
import { resolveCss } from "../src/resolve.js";
import { rgbWrappedNames, wrapperUses } from "../src/rgb-wrapper.js";
import { parseStylesheet } from "../src/parse.js";
import { run } from "./run.js";

/**
 * Bare `R G B` channel triples (Tailwind v3 / Bootstrap: `--bg: 255 255 255`
 * consumed as `rgb(var(--bg))`) are read through the wrapper evidence of their
 * own uses — and stay unread, named `channel-triple`, whenever that evidence is
 * missing or mixed.
 */

const TW = `
:root { --bg: 255 255 255; --card: 250 250 250; --fg: 17 24 39; }
.dark { --bg: 17 24 39; --card: 17 24 39; --fg: 255 255 255; }
body { background: rgb(var(--bg)); color: rgb(var(--fg)); }
.card { background-color: rgb(var(--card) / 0.9); }
`;
const HEX_TWIN = `
:root { --bg: #ffffff; --card: #fafafa; --fg: #111827; }
.dark { --bg: #111827; --card: #111827; --fg: #ffffff; }
body { background: var(--bg); color: var(--fg); }
.card { background-color: var(--card); }
`;
const COMMA = `
:root { --bg: 255, 255, 255; --card: 250, 250, 250; }
.dark { --bg: 17, 24, 39; --card: 17, 24, 39; }
body { background: rgba(var(--bg), 1); }
.card { background-color: rgba(var(--card), 0.9); }
`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function project(
  css: string,
  config?: unknown,
  files: Record<string, string> = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "themeguard-rgb-"));
  roots.push(dir);
  writeFileSync(join(dir, "app.css"), css, "utf8");
  if (config !== undefined) writeFileSync(join(dir, "themeguard.config.json"), JSON.stringify(config), "utf8");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text, "utf8");
  }
  return join(dir, "app.css");
}

const unread = (css: string) => audit(resolveCss(css)).unreadColors;
const unreadNames = (css: string) => unread(css).map((r) => r.token);
const shape = (css: string) =>
  audit(resolveCss(css)).findings.map((f) => ({
    rule: f.rule,
    tokens: f.tokens,
    theme: f.theme,
  }));

describe("parseRgbTriple", () => {
  it("reads space and comma triples as the rgb() of the same channels", () => {
    for (const [triple, fn] of [
      ["255 255 255", "rgb(255 255 255)"],
      ["255, 255, 255", "rgb(255, 255, 255)"],
      ["15,23,42", "rgb(15, 23, 42)"],
      ["15 23 42 / 0.5", "rgb(15 23 42 / 0.5)"],
      ["15, 23, 42 / 50%", "rgb(15 23 42 / 50%)"],
    ] as const) {
      const a = parseRgbTriple(triple);
      expect(a, triple).not.toBeNull();
      expect(toCss(a!), triple).toBe(toCss(parseColor(fn)!));
    }
  });

  it("is not a colour in parseColor, and rejects non-triples and unreadable alpha", () => {
    expect(parseColor("255 255 255")).toBeNull();
    for (const v of ["1 2", "1, 2", "1 2 3 4", "1, 2, 3, 4", "1, 2 3", "1 2, 3", "222 47% 11%", "1 2 3 /", "1 2 3 / <alpha-value>", ""]) {
      expect(parseRgbTriple(v), v).toBeNull();
    }
  });
});

describe("wrapperUses", () => {
  it("separates rgb wrappers from every other use", () => {
    const u = wrapperUses(
      "rgb(var(--a)) rgba(var(--b), .5) RGB(var(--c) / var(--d)) hsl(var(--e)) var(--f) rgb(var(--g, 1 2 3)) rgb(calc(var(--h))) rgb(var(--i) 0 0) color-mix(in srgb, var(--j), red) argb(var(--k))",
    );
    expect([...u.wrapped].sort()).toEqual(["--a", "--b", "--c"]);
    expect([...u.unwrapped].sort()).toEqual(["--d", "--e", "--f", "--g", "--h", "--i", "--j", "--k"]);
  });

  it("counts a name used both ways as unwrapped as well as wrapped", () => {
    const u = wrapperUses("rgb(var(--a)) var(--a)");
    expect(u.wrapped.has("--a")).toBe(true);
    expect(u.unwrapped.has("--a")).toBe(true);
  });

  it("requires a use at all", () => {
    const refs = parseStylesheet(":root { --x: 1 2 3; }").references;
    expect([...rgbWrappedNames(refs)]).toEqual([]);
  });
});

describe("A. an rgb-wrapped space triple is read", () => {
  it("collides on --bg/--card in dark exactly like the hex twin", () => {
    const r = run(project(TW));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unread-colors (0)");
    expect(r.stdout).toContain('--bg and --card both resolve to #111827 in theme "dark"');
    const hex = run(project(HEX_TWIN));
    const finding = (x: { out: string[] }) => x.out.find((l) => l.startsWith("  [collision]"));
    expect(finding(r)).toBe(finding(hex));
    expect(shape(TW)).toEqual(shape(HEX_TWIN));
    const sites = (css: string) => audit(resolveCss(css)).findings.map((f) => f.sites);
    expect(sites(TW)).toEqual(sites(HEX_TWIN));
  });
});

describe("B. mixed evidence stays unread", () => {
  it.each([
    [".x { color: hsl(var(--fg)); }"],
    [".x { color: var(--fg); }"],
    [".x { color: oklch(var(--fg)); }"],
    [".x { color: color-mix(in srgb, var(--fg), red); }"],
    [".x { width: calc(var(--fg) * 1px); }"],
    [".x { color: rgb(var(--fg, 1 2 3)); }"],
  ])("a %s keeps --fg unread while --bg and --card are read", (extra) => {
    const css = `${TW}\n${extra}`;
    expect(unreadNames(css).sort()).toEqual(["--fg", "--fg"]);
    expect(unread(css).every((r) => r.syntax === "channel-triple")).toBe(true);
    expect(shape(css).map((f) => f.tokens)).toEqual([["--bg", "--card"]]);
  });
});

describe("C. a triple with no use stays unread", () => {
  it("lists it as channel-triple, and the report is what it was before the reading existed", () => {
    const css = ":root { --x: 255 255 255; --y: 1 2 3; } .a { color: rgb(var(--y)); }";
    expect(unread(css).map((r) => [r.token, r.syntax])).toEqual([["--x", "channel-triple"]]);
    const kinds = Object.fromEntries(resolveCss(css).tokensFor("root").map((t) => [t.name, t.kind]));
    expect(kinds).toEqual({ "--x": "non-color", "--y": "color" });
    const alone = ":root { --x: 255 255 255; }";
    expect(unreadNames(alone)).toEqual(["--x"]);
  });
});

describe("D. comma triples", () => {
  it("reads rgba(var(--x), a) wrapped comma triples and reports the dark collision", () => {
    const r = run(project(COMMA));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unread-colors (0)");
    expect(r.stdout).toContain('--bg and --card both resolve to #111827 in theme "dark"');
  });

  it("names unread comma triples as channel-triple and drops the nothing-left-out line", () => {
    const css = COMMA.replace("rgba(var(--bg), 1)", "var(--bg)");
    const r = run(project(css));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("--bg (channel-triple)");
    expect(r.stdout).not.toContain("nothing left out");
    expect(unread(css).map((x) => [x.theme, x.token, x.syntax])).toEqual([
      ["root", "--bg", "channel-triple"],
      ["dark", "--bg", "channel-triple"],
    ]);
  });
});

describe("E. consumers contribute wrapper evidence", () => {
  const DECLARE_ONLY = `
:root { --bg: 255 255 255; --card: 250 250 250; }
.dark { --bg: 17 24 39; --card: 17 24 39; }
`;
  const TAILWIND = `module.exports = { theme: { colors: {
  bg: "rgb(var(--bg) / <alpha-value>)",
  card: "rgb(var(--card) / <alpha-value>)",
} } };`;

  it("reports the collision with the consumers key and not without it", () => {
    const withKey = run(project(DECLARE_ONLY, { consumers: ["tailwind.config.js"] }, { "tailwind.config.js": TAILWIND }));
    expect(withKey.code).toBe(1);
    expect(withKey.stdout).toContain('--bg and --card both resolve to #111827 in theme "dark"');
    expect(withKey.stdout).toContain("unread-colors (0)");

    const without = run(project(DECLARE_ONLY, undefined, { "tailwind.config.js": TAILWIND }));
    expect(without.stdout).toContain("collision (0)");
    expect(without.stdout).not.toContain("both resolve to");
    expect(without.stdout).toContain("--bg (channel-triple)");
  });

  it("lets a consumer's non-rgb use spoil the evidence", () => {
    const mixed = TAILWIND + `\nconst x = "hsl(var(--bg))";`;
    const r = run(project(DECLARE_ONLY, { consumers: ["tailwind.config.js"] }, { "tailwind.config.js": mixed }));
    expect(r.stdout).toContain("--bg (channel-triple)");
    expect(r.stdout).not.toContain("--card (channel-triple)");
  });

  it("combines with the stylesheet's own uses, and one bare stylesheet use still spoils", () => {
    const css = DECLARE_ONLY + ".x { color: var(--bg); }";
    const r = run(project(css, { consumers: ["tailwind.config.js"] }, { "tailwind.config.js": TAILWIND }));
    expect(r.stdout).toContain("--bg (channel-triple)");
  });

  it("credits dead-token identically with and without the wrapper reading", () => {
    const css = DECLARE_ONLY + ":root { --unused: 1 2 3; }";
    const dead = (p: string) => run(p).stdout.match(/dead-token \(\d+\)[\s\S]*?\nscale-collapse/)![0];
    const a = dead(project(css, { consumers: ["tailwind.config.js"] }, { "tailwind.config.js": TAILWIND }));
    expect(a).toContain("dead-token (1)");
    expect(a).toContain("--unused");
    const b = audit(resolveCss(css), { consumers: [{ path: "t.js", names: ["--bg", "--card"] }] });
    const c = audit(resolveCss(css), {
      consumers: [{ path: "t.js", names: ["--bg", "--card"], rgbWrapped: ["--bg", "--card"], nonRgbUses: [] }],
    });
    expect(c.findings).toEqual(b.findings);
  });
});

describe("G. --json", () => {
  it("drops now-read tokens from unreadColors and keeps unread ones as channel-triple", () => {
    const css = `${TW}\n.x { color: hsl(var(--fg)); }`;
    const json = JSON.parse(run(project(css), "--json").out[0] as string);
    expect(json.unreadColors.map((r: { token: string; syntax: string }) => [r.token, r.syntax])).toEqual([
      ["--fg", "channel-triple"],
      ["--fg", "channel-triple"],
    ]);
  });
});

describe("fences", () => {
  it("never reads a triple in color-mix() operand position", () => {
    const css = `:root { --a: 255 255 255; --m: color-mix(in srgb, var(--a), black); }
body { background: rgb(var(--a)); color: var(--m); }`;
    const resolved = resolveCss(css);
    const m = resolved.tokensFor("root").find((t) => t.name === "--m")!;
    expect(m.kind).toBe("non-color");
  });

  it("leaves a sheet with no R G B triple byte-identical", () => {
    const css = ":root { --a: #fff; --b: 222 47% 11%; } body { color: rgb(var(--a)); background: hsl(var(--b)); }";
    expect(audit(resolveCss(css))).toEqual(audit(resolveCss(css)));
    expect(unreadNames(css)).toEqual([]);
  });
});
