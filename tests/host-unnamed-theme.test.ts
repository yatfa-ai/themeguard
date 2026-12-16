import { describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS } from "../src/cli.js";
import {
  parseStylesheet,
  unrecognisedAttributeTheme,
  unrecognisedAttributeThemes,
  unrecognisedClassTheme,
} from "../src/parse.js";
import { runSheet } from "./run.js";

/**
 * An unnamed class or attribute palette written on the host — `:host(.dark-theme)`,
 * `:host(.theme-dark)`, `:host([data-skin=night])` — over a `:host` base reaches
 * the same unnamed-theme refusal its `:root`-prefixed and `:host-context()`
 * twins take (exit 2, the config key spelled out). Before this, the two
 * unnamed-theme subject readers stripped the `:host()` argument away with every
 * other functional pseudo's (`stripFunctionalArgs`), so the palette reduced to
 * bare `:host`, never became a refusal candidate, and the sheet audited a
 * silent `collision (0)` pass — while the same palette on `:root.dark-theme` or
 * `:host-context(.dark-theme)` was refused, and a CONFIGURED name on `:host()`
 * was already read correctly (`classifyOne` reads `:host(<compound>)` through
 * its argument; only the refusal side was left behind).
 */

const BASE = "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --muted:#666666";
const DARK = "--bg:#111111; --card:#111111; --fg:#eeeeee; --muted:#999999";
const sheet = (dark: string, darkBody = DARK) =>
  `:host {\n  ${BASE}\n}\n${dark} {\n  ${darkBody}\n}\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
/** The refusal detail from stderr, cut past the sheet path and the file-to-create tail so twins compare. */
const refusal = (stderr: string) =>
  stderr
    .slice(stderr.indexOf("theme block themeguard cannot recognise"))
    .replace(/; create .*$/, "");

describe("criterion 1 — an unnamed palette on :host() is refused like its :root / :host-context() twins", () => {
  it(":host(.dark-theme) exits 2 naming the class and the themes key", () => {
    const r = runSheet(sheet(":host(.dark-theme)"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(".dark-theme");
    expect(r.stderr).toContain('"themes"');
    expect(r.out).toEqual([]);
  });

  it(":host(.theme-dark) exits 2 naming the class and the themes key", () => {
    const r = runSheet(sheet(":host(.theme-dark)"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(".theme-dark");
    expect(r.stderr).toContain('"themes"');
    expect(r.out).toEqual([]);
  });

  it(":host([data-skin=night]) exits 2 naming the attribute and the themeAttributes key", () => {
    const r = runSheet(sheet(":host([data-skin=night])"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain("data-skin");
    expect(r.stderr).toContain('"themeAttributes"');
    expect(r.out).toEqual([]);
  });

  it("several attributes on :host() refuse all their names, as :root carries them", () => {
    const r = runSheet(sheet(":host([data-skin=night][data-mode=x])"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain("data-skin");
    expect(r.stderr).toContain("data-mode");
  });

  it("the refusal sentence is the twins' own, byte for byte", () => {
    for (const [host, twin] of [
      [":host(.dark-theme)", ":root.dark-theme"],
      [":host(.theme-dark)", ":root.theme-dark"],
      [":host([data-skin=night])", ":root[data-skin=night]"],
    ] as const) {
      expect(refusal(runSheet(sheet(host)).stderr)).toBe(refusal(runSheet(sheet(twin)).stderr));
    }
    expect(refusal(runSheet(sheet(":host(.dark-theme)")).stderr)).toBe(
      refusal(runSheet(sheet(":host-context(.dark-theme)")).stderr),
    );
  });

  it("the class reader reads :host(<compound>) through its argument", () => {
    const scopes = parseStylesheet(`:host { ${BASE} }\n:host(.dark-theme) { ${DARK} }`).scopes;
    expect(unrecognisedClassTheme(scopes)).toBe("dark-theme");
  });

  it("the attribute reader reads :host(<compound>) through its argument", () => {
    const scopes = parseStylesheet(`:host { ${BASE} }\n:host([data-skin=night]) { ${DARK} }`).scopes;
    expect(unrecognisedAttributeTheme(scopes)).toBe("data-skin");
    expect(unrecognisedAttributeThemes(scopes)).toEqual(["data-skin"]);
  });
});

describe("criterion 2 — a configured name on :host() is read as that theme", () => {
  it('with {"themes":["dark-theme"]} the dark collision is reported in theme "dark-theme"', () => {
    const r = runSheet(sheet(":host(.dark-theme)"), '{"themes":["dark-theme"]}');
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toContain('in theme "dark-theme"');
    expect(r.stdout).toContain("2 themes, 4 base tokens");
  });

  it('with {"themeAttributes":["data-skin"]} the dark collision is reported in theme "night"', () => {
    const r = runSheet(sheet(":host([data-skin=night])"), '{"themeAttributes":["data-skin"]}');
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.stdout).toContain('in theme "night"');
    expect(r.stdout).toContain("2 themes, 4 base tokens");
  });
});

describe("criterion 3 — recognised names keep their reading", () => {
  const kinds = (sel: string) =>
    parseStylesheet(`${sel} { ${BASE} }`).scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`);
  for (const [sel, want] of [
    [":host(.dark)", "theme/dark"],
    [":host([data-theme=dark])", "theme/dark"],
    [":host-context(.dark)", "theme/dark"],
    [":host", "root/-"],
  ] as const) {
    it(`${sel} stays ${want}`, () => {
      expect(kinds(sel)).toEqual([want]);
    });
  }
  for (const sel of [":host(.a) .b", "::slotted(.dark)"]) {
    it(`${sel} is no refusal candidate`, () => {
      expect(
        unrecognisedClassTheme(parseStylesheet(`:host { ${BASE} }\n${sel} { ${DARK} }`).scopes),
      ).toBeNull();
    });
  }
});

describe("criterion 4 — a component-sized override on :host() is never refused", () => {
  it(":host(.compact) { --accent: … } audits as it always has", () => {
    const css = `:host {\n  ${BASE}\n}\n:host(.compact) {\n  --accent: #06c;\n}\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
    const r = runSheet(css);
    expect(r.code).toBe(EXIT_FINDINGS); // the dead --accent, as before — never exit 2
    expect(r.stderr).not.toContain("cannot recognise");
    expect(
      unrecognisedClassTheme(
        parseStylesheet(`:host { ${BASE} }\n:host(.compact) { --accent: #06c; }`).scopes,
      ),
    ).toBeNull();
  });
});

describe("criterion 5 — a shape :host() cannot read declines without refusing", () => {
  const kinds = (sel: string) =>
    parseStylesheet(`${sel} { ${BASE} }`).scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`);
  it(":host(.dark-theme):hover stays other and names no candidate", () => {
    expect(kinds(":host(.dark-theme):hover")).toEqual(["other/-"]);
    expect(
      unrecognisedClassTheme(parseStylesheet(`:host { ${BASE} }\n:host(.dark-theme):hover { ${DARK} }`).scopes),
    ).toBeNull();
  });

  it("an unclosed :host(.dark-theme stays other and names no candidate", () => {
    expect(kinds(":host(.dark-theme")).toEqual(["other/-"]);
    expect(
      unrecognisedClassTheme(parseStylesheet(`:host { ${BASE} }\n:host(.dark-theme { ${DARK} }`).scopes),
    ).toBeNull();
  });

  it(":host(:not(.dark-theme)) declines like its :host-context() twin — negations are stripped", () => {
    expect(kinds(":host(:not(.dark-theme))")).toEqual(["other/-"]);
    expect(
      unrecognisedClassTheme(
        parseStylesheet(`:host { ${BASE} }\n:host(:not(.dark-theme)) { ${DARK} }`).scopes,
      ),
    ).toBeNull();
    const r = runSheet(sheet(":host(:not(.dark-theme))"));
    expect(r.code).not.toBe(EXIT_ERROR);
  });
});

describe("residual — a MULTI-class compound is now refused beside the single-class one", () => {
  // The multi-class slice (see tests/multi-class-compound-palette.test.ts)
  // widened the refusal, not the readers: the subject readers stay
  // single-class (`classThemeSubject` still answers null here), so the scope
  // shape below is unchanged — the `other` scope is simply refused at the
  // palette-variant bar instead of passing silently, and the `:root` twin no
  // longer folds its dark palette into the base. This pin FLIPPED with that
  // slice: it used to assert the silent pass.
  it(":host(.dark-theme.compact) is refused with its scope still unread", () => {
    const scopes = parseStylesheet(`:host { ${BASE} }\n:host(.dark-theme.compact) { ${DARK} }`).scopes;
    expect(scopes.map((s) => `${s.kind}/${s.theme ?? "-"}`)).toEqual(["root/-", "other/-"]);
    expect(unrecognisedClassTheme(scopes)).toBeNull();
    const r = runSheet(sheet(":host(.dark-theme.compact)"));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain("multi-class compound");
    expect(r.stderr).toContain(":host(.dark-theme.compact)");
  });
});
