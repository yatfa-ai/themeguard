import { describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { parseStylesheet } from "../src/parse.js";
import { summariseFindings } from "./audit-summary.js";
import { runSheet } from "./run.js";

/**
 * `:host-context(<compound>)` is read through its argument as the theme the host
 * sits under — exactly the theme `:host(<compound>)` names (ancestor-or-self is
 * not modelled). Before this, a dark palette written `:host-context(.dark)` was
 * dropped from every theme table and audited "No findings." while the same
 * palette on `:host(.dark)` reported the dark collision.
 */

const BASE = "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --muted:#666666";
const DARK = "--bg:#111111; --card:#111111; --fg:#eeeeee; --muted:#999999";
const sheet = (dark: string, darkBody = DARK) =>
  `:host {\n  ${BASE}\n}\n${dark} {\n  ${darkBody}\n}\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
const body = (stdout: string) => stdout.split("\n").slice(1).join("\n");
const coverage = (stdout: string) => stdout.split("\n").filter((l) => l.startsWith("coverage"));

describe("criterion 1 — the :host-context() dark palette reports like its :host() twin", () => {
  for (const arg of [".dark", "[data-theme=dark]", '[data-theme="dark"]', "[data-bs-theme=dark]"]) {
    it(`:host-context(${arg}) reports the dark collision, exit 1`, () => {
      const r = runSheet(sheet(`:host-context(${arg})`));
      expect(r.code).toBe(EXIT_FINDINGS);
      expect(r.stdout).not.toContain("No findings.");
      expect(r.stdout).toContain('both resolve to #111111 in theme "dark"');
      expect(r.stdout).toContain("2 themes, 4 base tokens");
      const twin = runSheet(sheet(`:host(${arg})`));
      expect(twin.code).toBe(EXIT_FINDINGS);
      expect(coverage(r.stdout)).toEqual(coverage(twin.stdout));
      expect(summariseFindings(sheet(`:host-context(${arg})`)).findings.filter((f) => f.startsWith("collision"))).toEqual(
        summariseFindings(sheet(`:host(${arg})`)).findings.filter((f) => f.startsWith("collision")),
      );
    });
  }

  it("the base collision message no longer claims no other theme declares the tokens apart", () => {
    const css = `:host { --bg:#ffffff; --card:#ffffff; --fg:#111111; --muted:#666666 }\n:host-context(.dark) { ${DARK} }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
    const r = runSheet(css);
    expect(r.stdout).not.toContain("no other theme declares them apart");
  });
});

describe("criterion 2 — an unnamed class under :host-context() is refused, a configured one read", () => {
  it(":host-context(.dark-theme) with no config exits 2 naming the class and the themes key", () => {
    const r = runSheet(sheet(":host-context(.dark-theme)"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(".dark-theme");
    expect(r.stderr).toContain('"themes"');
    expect(r.out).toEqual([]);
  });

  it('with {"themes":["dark-theme"]} it is read as that theme', () => {
    const r = runSheet(sheet(":host-context(.dark-theme)"), '{"themes":["dark-theme"]}');
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toContain('in theme "dark-theme"');
    expect(r.stdout).toContain("2 themes, 4 base tokens");
  });
});

describe("criterion 3 — an argument that names no theme stays other", () => {
  for (const arg of ["html", ":root", ".card", ":not(.dark)"]) {
    it(`:host-context(${arg}) opens no theme and no base`, () => {
      expect(parseStylesheet(`:host-context(${arg}) { --x: 1px; }`).scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`)).toEqual([
        "other/-",
      ]);
    });
    it(`:host-context(${arg}) with a component-sized override is never refused and reports nothing new`, () => {
      // A restated palette under an unnamed class is the refusal's own subject
      // (`.card` and `.dark-theme` are the same shape); a component override is not.
      const r = runSheet(sheet(`:host-context(${arg})`, "--card:#eeeeee"));
      expect(r.code).toBe(EXIT_OK);
      expect(r.stdout).toContain("1 theme, 4 base tokens");
    });
  }
});

describe("criterion 4 — the other :host shapes keep their reading", () => {
  const kinds = (sel: string) => parseStylesheet(`${sel} { --x: 1px; }`).scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`);
  for (const sel of ["::slotted(.dark)", ":host .child", ":host(.dark) .child", ":host:hover", ":host-context(.dark) .child", ":host-context(.dark):hover"]) {
    it(`${sel} stays other/-`, () => {
      expect(kinds(sel)).toEqual(["other/-"]);
    });
  }
});

describe("criterion 5 — a partial override reads like the :host() twin", () => {
  const partial = "--bg:#111111; --fg:#eeeeee";
  it("same coverage / inherited readout", () => {
    const hc = runSheet(sheet(":host-context(.dark)", partial));
    const h = runSheet(sheet(":host(.dark)", partial));
    expect(hc.code).toBe(h.code);
    expect(coverage(hc.stdout)).toEqual(coverage(h.stdout));
    expect(coverage(hc.stdout).join("\n")).toContain("2 themes, 4 base tokens");
  });
});

describe("criterion 6 — the declared-at line points at the :host-context() block", () => {
  it("cites the same lines as the :host() twin", () => {
    const at = (r: string) => r.match(/Declared at [^.]*\./)?.[0];
    const hc = runSheet(sheet(":host-context(.dark)"));
    const h = runSheet(sheet(":host(.dark)"));
    expect(at(hc.stdout)).toBeDefined();
    expect(at(hc.stdout)).toBe(at(h.stdout));
    expect(at(hc.stdout)).toBe("Declared at lines 5 and 5.");
  });
});

describe("criterion 7 — a sheet with no :host-context() is untouched", () => {
  it(":host() output is identical apart from the path header between runs", () => {
    const a = runSheet(sheet(":host(.dark)"));
    const b = runSheet(sheet(":host(.dark)"));
    expect(body(a.stdout)).toBe(body(b.stdout));
  });
});
