import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { EXIT_FINDINGS, EXIT_OK, runCli, type CliIo } from "../src/cli.js";
import { resolveCss } from "../src/resolve.js";
import { scaleCollapseRule } from "../src/rules/scale-collapse.js";
import { TokenNames } from "../src/rules/tokens.js";
import { fixtureWriter, scratchDir } from "./fixture.js";

/**
 * THE TEXT-TIER PAIR CLASS (rule 3's second pairing).
 *
 * The README's own example for rule 3 is `--text-muted` / `--text-faint`, and
 * a text ramp has no state suffix, so the state pairing never measured it: a
 * collapsed hierarchy audited "No findings." and exited 0. The closed tier
 * vocabulary (`TEXT_TIER_HEADS`, `TIER_CHAINS`) pairs each declared tier with
 * the NEXT DECLARED member of its own chain, under a text head only.
 */

const tmp = scratchDir("text-tier");
const fixture = fixtureWriter(tmp);

function tiers(css: string): string[] {
  return new TokenNames(resolveCss(css)).tierPairs().map((p) => `${p.upper}>${p.lower}`);
}

/** A theme with a dark block where muted/faint are `dark` apart. */
function sheet(darkMuted: string, darkFaint: string, extra = ""): string {
  return `:root { --text:#111; --text-muted:#555; --text-faint:#999; ${extra} }
[data-theme="dark"] { --text:#eee; --text-muted:${darkMuted}; --text-faint:${darkFaint}; }
body{color:var(--text)} .a{color:var(--text-muted)} .b{color:var(--text-faint)}`;
}

describe("TokenNames#tierPairs — the closed derivation", () => {
  it("pairs adjacent declared members of one chain under a text head", () => {
    expect(tiers(":root{--text-muted:#111;--text-subtle:#222;--text-faint:#333}")).toEqual([
      "--text-muted>--text-subtle",
      "--text-subtle>--text-faint",
    ]);
  });

  it("pairs a member with the NEXT DECLARED one when a middle tier is undeclared", () => {
    expect(tiers(":root{--text-secondary:#111;--text-quaternary:#333}")).toEqual([
      "--text-secondary>--text-quaternary",
    ]);
  });

  it("reads the head's LAST segment, so a prefixed family pairs too", () => {
    expect(tiers(":root{--app-text-muted:#111;--app-text-faint:#333;--ink-muted:#1;--ink-faint:#2}")).toEqual([
      "--app-text-muted>--app-text-faint",
      "--ink-muted>--ink-faint",
    ]);
  });

  it("never crosses chains and never pairs different heads", () => {
    expect(tiers(":root{--text-muted:#111;--text-secondary:#112;--fg-faint:#113;--text-tertiary:#114}")).toEqual([
      "--text-secondary>--text-tertiary",
    ]);
  });

  it("is closed: other heads are not paired", () => {
    expect(
      tiers(
        ":root{--border-muted:#111;--border-faint:#112;--primary-muted:#1;--primary-faint:#2;--gray-100:#1;--gray-200:#2}",
      ),
    ).toEqual([]);
  });

  it("leaves statePairs() untouched", () => {
    const names = new TokenNames(resolveCss(":root{--text-muted:#111;--text-faint:#222;--btn:#1;--btn-hover:#2}"));
    expect(names.statePairs()).toEqual([{ base: "--btn", state: "--btn-hover", suffix: "hover" }]);
  });
});

describe("scale-collapse — text-tier pairs measured", () => {
  it("reports a collapsed hierarchy in the theme it collapses in, and only there", () => {
    const { findings, skipped } = scaleCollapseRule(resolveCss(sheet("#999999", "#9a9a9a")));
    expect(skipped).toEqual([]);
    expect(findings).toHaveLength(1);
    const f = findings[0]!;
    expect(f.rule).toBe("scale-collapse");
    expect(f.theme).toBe("dark");
    expect(f.tokens).toEqual(["--text-muted", "--text-faint"]);
    expect(f.message).toContain("hierarchy step");
    expect(f.message).toContain("text tier");
    expect(f.message).not.toContain("hover");
    expect(f.evidence).toMatchObject({ pairing: "text-tier", tier: "faint", threshold: 4 });
  });

  it("is quiet when every theme keeps the tiers a visible step apart, with no skipped row", () => {
    const { findings, skipped } = scaleCollapseRule(resolveCss(sheet("#bbbbbb", "#777777")));
    expect(findings).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it("does not pair --border-muted/--border-faint or --primary-muted/--primary-faint", () => {
    const css = `:root { --border-muted:#777777; --border-faint:#787878; --primary-muted:#777777; --primary-faint:#787878; }
.a{color:var(--border-muted)} .b{color:var(--border-faint)} .c{color:var(--primary-muted)} .d{color:var(--primary-faint)}`;
    const { findings, skipped } = scaleCollapseRule(resolveCss(css));
    expect(findings).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it("does not pair across chains (muted vs secondary)", () => {
    const css = `:root { --text-muted:#777777; --text-secondary:#787878; }
.a{color:var(--text-muted)} .b{color:var(--text-secondary)}`;
    expect(scaleCollapseRule(resolveCss(css)).findings).toEqual([]);
  });

  it("pairs secondary with quaternary when tertiary is undeclared", () => {
    const css = `:root { --text-secondary:#777777; --text-quaternary:#787878; }
.a{color:var(--text-secondary)} .b{color:var(--text-quaternary)}`;
    const { findings } = scaleCollapseRule(resolveCss(css));
    expect(findings.map((f) => f.tokens)).toEqual([["--text-secondary", "--text-quaternary"]]);
    expect(findings[0]?.evidence).toMatchObject({ tier: "quaternary" });
  });

  it("does not pair secondary with quaternary once tertiary is declared (adjacent only)", () => {
    const css = `:root { --text-secondary:#777777; --text-tertiary:#bbbbbb; --text-quaternary:#787878; }
.a{color:var(--text-secondary)} .b{color:var(--text-tertiary)} .c{color:var(--text-quaternary)}`;
    expect(scaleCollapseRule(resolveCss(css)).findings).toEqual([]);
  });

  it("skips a translucent member with the existing translucent reason, flagged as a tier pair", () => {
    const css = `:root { --text-muted:#777777; --text-faint:rgba(119,119,119,.5); }
.a{color:var(--text-muted)} .b{color:var(--text-faint)}`;
    const { findings, skipped } = scaleCollapseRule(resolveCss(css));
    expect(findings).toEqual([]);
    expect(skipped).toEqual([
      { theme: "root", base: "--text-muted", state: "--text-faint", reason: "translucent", pairing: "text-tier" },
    ]);
  });

  it("leaves the pairing key off every interaction-state row", () => {
    const css = `:root { --btn:#777777; --btn-hover:rgba(0,0,0,.5); }
.a{color:var(--btn)} .b{color:var(--btn-hover)}`;
    const { skipped } = scaleCollapseRule(resolveCss(css));
    expect(skipped).toEqual([{ theme: "root", base: "--btn", state: "--btn-hover", reason: "translucent" }]);
    expect("pairing" in (skipped[0] as object)).toBe(false);
  });

  it("ignores a tier pair living in the @theme inline alias layer", () => {
    const css = `:root { --p1:#777777; --p2:#787878; }
@theme inline { --text-muted: var(--p1); --text-faint: var(--p2); }
.a{color:var(--text-muted)} .b{color:var(--text-faint)}`;
    const { findings, skipped } = scaleCollapseRule(resolveCss(css));
    expect(findings).toEqual([]);
    expect(skipped).toEqual([]);
  });
});

describe("scale-collapse text tier — suppression identity", () => {
  const css = sheet("#999999", "#9a9a9a");

  it("moves the finding to suppressed (not unmatched) for the pair's rule, theme and two names", () => {
    const report = audit(resolveCss(css), {
      suppressions: [
        { rule: "scale-collapse", theme: "dark", tokens: ["--text-muted", "--text-faint"], reason: "deliberate" },
      ],
    });
    expect(report.countsByRule["scale-collapse"]).toBe(0);
    expect(report.suppressed).toHaveLength(1);
    expect(report.unmatchedSuppressions).toEqual([]);
  });

  it("does not match the root theme, which holds no finding", () => {
    const report = audit(resolveCss(css), {
      suppressions: [
        { rule: "scale-collapse", theme: "root", tokens: ["--text-muted", "--text-faint"], reason: "x" },
      ],
    });
    expect(report.countsByRule["scale-collapse"]).toBe(1);
    expect(report.unmatchedSuppressions).toHaveLength(1);
  });
});

describe("themeguard CLI — the collapsed hierarchy from the ticket", () => {
  const repro = `:root { --text:#111; --text-muted:#555; --text-faint:#666; }
[data-theme="dark"] { --text:#eee; --text-muted:#999; --text-faint:#9a9a9a; }
body{color:var(--text)} .a{color:var(--text-muted)} .b{color:var(--text-faint)}`;

  function cli(...args: string[]): { code: number; out: string } {
    const out: string[] = [];
    const io: CliIo = { out: (l) => out.push(l), err: () => undefined };
    return { code: runCli(args, io), out: out.join("\n") };
  }

  it("exits 1 with exactly one scale-collapse finding, in dark, none for root", () => {
    const path = fixture("repro/s.css", repro);
    const { code, out } = cli(path);
    expect(code).toBe(EXIT_FINDINGS);
    const rows = out.split("\n").filter((l) => l.startsWith("  [scale-collapse]"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('--text-faint is ΔL* ');
    expect(rows[0]).toContain("--text-muted");
    expect(rows[0]).toContain('theme "dark"');
    expect(out).toContain("1 finding: 0 collision, 0 dead-token, 1 scale-collapse");
  });

  it("exits 0 when the same sheet keeps the tiers apart in every theme", () => {
    const path = fixture(
      "ok/s.css",
      repro.replace("--text-faint:#666", "--text-faint:#888").replace("#9a9a9a", "#666666"),
    );
    expect(cli(path).code).toBe(EXIT_OK);
  });
});

