import { describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { operatorAttributePalettes, parseStylesheet } from "../src/parse.js";
import { runSheet } from "./run.js";

/**
 * A full palette written on the host under an attribute OPERATOR other than
 * `=` — `:host([data-theme^=dark])`, `$=`, `~=`, `|=`, `*=` — over a `:host`
 * base reaches the same operator-attribute refusal its `:root[…]` and
 * `:host-context(…)` twins take (exit 2, the selector, the operator and the
 * attribute named). Before this, `operatorAttributeSubject` unwrapped
 * `:host-context(<arg>)` but not `:host(<arg>)`, so the operator block went
 * through `stripFunctionalArgs` like every other functional pseudo, lost its
 * attribute, and the sheet audited a silent pass — while the same palette on
 * `:root[data-theme^=dark]` or `:host-context([data-theme^=dark])` was
 * refused. Nothing is READ differently: the operators stay not-a-theme, the
 * palette-variant bar, the refusal text and the exit code are the twins' own.
 */

const BASE = "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --accent:#0066cc";
const DARK = "--bg:#111111; --card:#1a1a1a; --fg:#eeeeee; --accent:#3b82f6";
/** The consumer rule every criterion sheet carries: the base tokens are used, so the only open question is the operator block. */
const CONSUMER =
  ".a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--accent); }";
const sheet = (dark: string, base = `:host {\n  ${BASE}\n}`) =>
  `${base}\n${dark}\n${CONSUMER}\n`;
const OPERATORS = ["^=", "~=", "*=", "|=", "$="] as const;
/** The refusal text from stderr, cut past the selectors it names so twins compare (the operator, attribute, advice and key are the shared sentence). */
const refusal = (stderr: string) =>
  stderr.replace(
    /^themeguard: a palette written under an attribute operator other than =: .*?(?= \()/,
    "<selectors>",
  );

describe("criterion 1 — a full palette on :host() under a non-= operator is refused like its twins", () => {
  for (const op of OPERATORS) {
    it(`:host([data-theme${op}dark]) over a :host base exits 2, naming the selector, operator and attribute`, () => {
      const r = runSheet(sheet(`:host([data-theme${op}dark]) { ${DARK} }`));
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.out).toEqual([]);
      expect(r.stderr).toContain(`:host([data-theme${op}dark])`);
      expect(r.stderr).toContain(`${op} on data-theme`);
      expect(r.stderr).toMatch(/one block per value with =/);
      expect(r.stderr).toMatch(/themeAttributes/);
    });
  }

  it("the quoted spelling refuses like the bare one", () => {
    const r = runSheet(sheet(`:host([data-theme^="dark"]) { ${DARK} }`));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(':host([data-theme^="dark"])');
    expect(r.stderr).toContain("^= on data-theme");
  });

  it("several attributes on :host() refuse every operator/name pair they carry", () => {
    const r = runSheet(sheet(`:host([data-skin^=night][data-mode*=x]) { ${DARK} }`));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain("^= on data-skin");
    expect(r.stderr).toContain("*= on data-mode");
  });

  it("the refusal sentence is the twins' own, byte for byte", () => {
    for (const twin of [":root[data-theme^=dark]", ":host-context([data-theme^=dark])"] as const) {
      expect(refusal(runSheet(sheet(`:host([data-theme^=dark]) { ${DARK} }`)).stderr)).toBe(
        refusal(runSheet(sheet(`${twin} { ${DARK} }`)).stderr),
      );
    }
  });

  it("the operator reader reads :host(<compound>) through its argument", () => {
    const scopes = parseStylesheet(`:host { ${BASE} }\n:host([data-theme^=dark]) { ${DARK} }`).scopes;
    expect(operatorAttributePalettes(scopes)).toEqual([
      { selector: ":host([data-theme^=dark])", attributes: [{ name: "data-theme", operator: "^=" }] },
    ]);
  });
});

describe("criterion 2 — the :root / :host-context twins keep their exit 2 and their sentence", () => {
  for (const twin of [":root[data-theme^=dark]", ":host-context([data-theme^=dark])"] as const) {
    it(`${twin} still exits 2 with the twins' sentence`, () => {
      const r = runSheet(sheet(`${twin} { ${DARK} }`));
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.out).toEqual([]);
      expect(r.stderr).toContain(twin);
      expect(r.stderr).toContain("^= on data-theme");
    });
  }
});

describe("criterion 3 — below the bar stays unrefused, at the bar it refuses", () => {
  it("a :host() operator block restating fewer than three base names stays exit 0", () => {
    const r = runSheet(sheet(`:host([data-theme^=dark]) { --bg:#111111; }`));
    expect(r.code).toBe(EXIT_OK);
    expect(r.err).toEqual([]);
    expect(r.stdout).toContain("No findings.");
  });

  it("two restated names stay below the bar, three cross it — the bar is PALETTE_VARIANT_MIN_OVERLAP", () => {
    // --accent is still consumer-referenced, so the only open question is the bar.
    expect(
      runSheet(sheet(`:host([data-theme^=dark]) { --bg:#111111; --card:#1a1a1a; --fg:#eeeeee; }`)).code,
    ).toBe(EXIT_ERROR);
    expect(
      runSheet(sheet(`:host([data-theme^=dark]) { --bg:#111111; --card:#1a1a1a; }`)).code,
    ).not.toBe(EXIT_ERROR);
  });
});

describe("criterion 4 — pure-= arguments keep their theme reading", () => {
  for (const [sel, want] of [
    [":host([data-theme=dark])", "theme/dark"],
    [":host(.dark)", "theme/dark"],
  ] as const) {
    it(`${sel} still classifies ${want} and its collision still reports`, () => {
      const scopes = parseStylesheet(`:host { ${BASE} }\n${sel} { ${DARK} }`).scopes;
      expect(scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`)).toEqual(["root/-", want]);
      // A within-theme collision proves the palette is READ, not merely unrefused.
      const r = runSheet(sheet(`${sel} { --bg:#111111; --card:#111111; --fg:#eeeeee; --accent:#3b82f6; }`));
      expect(r.code).toBe(EXIT_FINDINGS);
      expect(r.stdout).toContain('in theme "dark"');
      expect(r.err).toEqual([]);
    });
  }
});

describe("criterion 5 — shapes :host() cannot unwrap decline without refusing", () => {
  const noCandidate = (selector: string) =>
    operatorAttributePalettes(parseStylesheet(`:host { ${BASE} }\n${selector} { ${DARK} }`).scopes);

  it(":host([data-theme^=dark]):hover is no candidate and never exits 2", () => {
    expect(parseStylesheet(`:host([data-theme^=dark]):hover { ${DARK} }`).scopes.map((s) => s.kind)).toEqual([
      "other",
    ]);
    expect(noCandidate(":host([data-theme^=dark]):hover")).toEqual([]);
    expect(runSheet(sheet(`:host([data-theme^=dark]):hover { ${DARK} }`)).code).not.toBe(EXIT_ERROR);
  });

  it(":host([data-theme^=dark]) .x is no candidate and never exits 2", () => {
    expect(noCandidate(":host([data-theme^=dark]) .x")).toEqual([]);
    expect(runSheet(sheet(`:host([data-theme^=dark]) .x { ${DARK} }`)).code).not.toBe(EXIT_ERROR);
  });

  it("an unclosed :host([data-theme^=dark] is no candidate and never exits 2", () => {
    expect(parseStylesheet(`:host([data-theme^=dark] { ${DARK} }`).scopes.map((s) => s.kind)).toEqual(["other"]);
    expect(noCandidate(":host([data-theme^=dark]")).toEqual([]);
    expect(runSheet(sheet(`:host([data-theme^=dark] { ${DARK} }`)).code).not.toBe(EXIT_ERROR);
  });
});

describe("criterion 6 — the base measurement is unchanged", () => {
  it("a component-sized :host() operator block beside a real base audits its normal findings", () => {
    // The base is measured from the :host scope (4 names); the override restates
    // none of them, so the audit proceeds and reports the two dead names. Never
    // the refusal, never exit 2.
    const r = runSheet(sheet(`:host([data-theme^=dark]) { --pad: 2rem; --gap: 1rem; }`));
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.err).toEqual([]);
    expect(r.stdout).toContain("dead-token (2)");
    expect(r.stdout).not.toContain("attribute operator");
  });

  it("the base is measured from the :root / :host scopes, never from the :host() candidate", () => {
    for (const base of [":root", ":host"] as const) {
      const scopes = parseStylesheet(sheet(`:host([data-theme^=dark]) { ${DARK} }`, `${base} {\n  ${BASE}\n}`)).scopes;
      // One candidate per sheet, carrying the argument's attributes — the base
      // names come from the 4-name base scope beside it, not from the candidate.
      expect(operatorAttributePalettes(scopes), base).toEqual([
        { selector: ":host([data-theme^=dark])", attributes: [{ name: "data-theme", operator: "^=" }] },
      ]);
      expect(runSheet(sheet(`:host([data-theme^=dark]) { ${DARK} }`, `${base} {\n  ${BASE}\n}`)).code).toBe(
        EXIT_ERROR,
      );
    }
  });

  it("a sheet with no base never qualifies, as before", () => {
    const r = runSheet(`:host([data-theme^=dark]) { ${DARK} }\n${CONSUMER}\n`);
    expect(r.code).toBe(EXIT_OK);
    expect(r.err).toEqual([]);
    expect(r.stdout).toContain("No findings.");
  });
});
