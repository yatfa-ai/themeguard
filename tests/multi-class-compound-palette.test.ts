import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import {
  multiClassPaletteSelectors,
  parseStylesheet,
  unrecognisedClassTheme,
} from "../src/parse.js";
import { run, runSheet } from "./run.js";

/**
 * A full palette written on a MULTI-class compound — `html.dark.compact`,
 * `.dark.compact`, `body.theme-dark.compact`, `:root.dark-theme.compact`,
 * `:host(.dark.compact)` — is unread: the class-theme reader sees ONE class,
 * so the bare/html/body spelling is dropped from every theme table (a silent
 * `No findings.` pass) and the `:root`-prefixed one folds last-wins into the
 * base (the dark palette overwrites the light one, reporting or erasing the
 * base's collision under `root`). The loader refuses it (exit 2) at the
 * palette-variant bar the unnamed-class and unnamed-attribute refusals use.
 * Nothing is READ differently: the single-class readers, `themes` semantics,
 * attribute-compound handling and the exit-code contract are untouched.
 */

const BASE = "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --muted:#666666";
const DARK = "--bg:#111111; --card:#111111; --fg:#eeeeee; --muted:#999999";
const sheet = (compound: string, darkBody = DARK) =>
  `:root {\n  ${BASE}\n}\n${compound} {\n  ${darkBody}\n}\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
const refused = (css: string) => {
  const { code, out, err } = runSheet(css);
  expect(code).toBe(EXIT_ERROR);
  expect(out).toEqual([]);
  const text = err.join("\n");
  expect(text).toContain("multi-class compound");
  expect(text).toContain('"themes"');
  expect(text).not.toContain("cannot recognise");
  return text;
};

let importRoot: string | undefined;
afterAll(() => {
  if (importRoot !== undefined) rmSync(importRoot, { recursive: true, force: true });
  importRoot = undefined;
});

describe("criterion 1 — the compound spellings are refused, naming the selector", () => {
  for (const selector of [
    "html.dark.compact",
    ".dark.compact",
    ".compact.dark",
    "body.dark.compact",
    ":host(.dark.compact)",
    ".compact.foo",
    "html.compact.foo",
    "html.dark.compact:hover",
  ]) {
    it(`${selector} exits 2 naming the selector`, () => {
      expect(refused(sheet(selector))).toContain(selector);
    });
  }

  it("the refusal names the palette-variant bar and the way out", () => {
    const text = refused(sheet("html.dark.compact"));
    expect(text).toContain("variant bar");
    expect(text).toContain("one block per class");
  });

  it(":host-context(.dark.compact) is refused like its :host() twin", () => {
    expect(refused(sheet(":host-context(.dark.compact)"))).toContain(":host-context(.dark.compact)");
  });

  it("names every offending selector, deduplicated, in scope order", () => {
    const css = `${sheet("html.dark.compact")}\n.dark.compact { ${DARK} }\n:root.dark-theme.compact { ${DARK} }\n`;
    expect(multiClassPaletteSelectors(parseStylesheet(css).scopes)).toEqual([
      "html.dark.compact",
      ".dark.compact",
      ":root.dark-theme.compact",
    ]);
    const text = refused(css);
    expect(text).toContain("html.dark.compact, .dark.compact, :root.dark-theme.compact");
  });

  it("a selector list names each of its qualifying members", () => {
    // `.other.x` is itself a two-class compound sharing the block's palette,
    // so both members of the prelude are named.
    const text = refused(sheet("html.dark.compact, .other.x"));
    expect(text).toContain("html.dark.compact, .other.x");
  });
});

describe("criterion 2 — the :root-prefixed compounds exit 2 instead of folding into the base", () => {
  for (const selector of [
    ":root.dark.compact",
    ":root.compact.dark",
    ":root.dark-theme.compact",
    ":root.compact.foo",
  ]) {
    it(`${selector} exits 2 instead of the exit-1 fold under theme "root"`, () => {
      const text = refused(sheet(selector));
      // The old reading reported the dark collision under theme "root"; the
      // refusal replaces it, so the fold's report is gone.
      expect(text).not.toContain('theme "root"');
    });
  }
});

describe("criterion 3 — a recognised name inside the compound is still refused", () => {
  it("html.dark.high-contrast beside a .dark block exits 2", () => {
    const css = `:root {\n  ${BASE}\n}\n.dark { --bg:#111111; --card:#222222; --fg:#eeeeee; --muted:#999999 }\nhtml.dark.high-contrast { ${DARK} }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
    expect(refused(css)).toContain("html.dark.high-contrast");
  });
});

describe("criterion 4 — below the bar, the audit is byte-identical", () => {
  const quiet = (css: string) => {
    const { code, err } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  };

  it("a component-sized override on the compound stays a dead-token finding", () => {
    const css = `:root {\n  ${BASE}\n}\n.btn.primary { --pad: 2rem }\nhtml.dark.compact { --x: 1px }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
    const { code, stdout } = runSheet(css);
    expect(code).toBe(EXIT_FINDINGS);
    expect(stdout).toContain("dead-token (2)");
    expect(stdout).not.toContain("multi-class");
  });

  it("three of eight base names is below half and never refuses", () => {
    const wide =
      "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --muted:#666666; --border:#dddddd; --accent:#0066cc; --ring:#3366ff; --shadow:#00000020";
    quiet(
      `:root {\n  ${wide}\n}\nhtml.dark.compact { --bg:#111111; --card:#111111; --fg:#eeeeee }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
  });

  it("two of four base names is at half but below the floor of three", () => {
    quiet(
      `:root {\n  ${BASE}\n}\n.dark.compact { --bg:#111111; --fg:#eeeeee }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
  });

  it("a compound naming fresh names only is quiet", () => {
    quiet(
      `:root {\n  ${BASE}\n}\n.dark.compact { --x1:#010101; --x2:#020202; --x3:#030303; --x4:#040404 }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
  });

  it("an empty base never refuses", () => {
    const { code } = runSheet(
      `html.dark.compact { ${DARK} }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
    expect(code).not.toBe(EXIT_ERROR);
  });
});

describe("criterion 4, again — a :root compound's own names never join the base it is measured against", () => {
  // `:root.compact.x` classifies `root` (the class reader sees one class), so
  // its declarations would otherwise join the base set and let it clear the
  // variant bar against itself: four fresh names would read as "half of an
  // eight-name base" and refuse a sheet that audits as a dead-token finding.
  const quietRoot = (compound: string, body: string) => {
    const { code, stdout, err } = runSheet(
      `:root {\n  ${BASE}\n}\n${compound} { ${body} }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
    expect(code).toBe(EXIT_FINDINGS);
    expect(err).toEqual([]);
    expect(stdout).toContain("dead-token (4)");
    expect(stdout).not.toContain("multi-class");
  };

  it(":root.compact.x naming four fresh names stays quiet", () => {
    quietRoot(":root.compact.x", "--x1:#010101; --x2:#020202; --x3:#030303; --x4:#040404");
  });

  it(":root.compact.x restating one base name beside fresh names stays quiet", () => {
    quietRoot(":root.compact.x", "--s1:#010101; --s2:#020202; --s3:#030303; --s4:#040404; --bg:#ffffff");
  });

  it(":root.btn.primary with four fresh names beside the base stays quiet", () => {
    quietRoot(":root.btn.primary", "--x1:#010101; --x2:#020202; --x3:#030303; --x4:#040404");
  });

  it("a :root compound with no base palette at all stays quiet", () => {
    // The compound-free base measure is empty, so the variant bar never fires
    // — the block audits as today (dead tokens, and the consumer's
    // unresolved references to the absent base).
    const { code, stdout, err } = runSheet(
      `:root.a.b { --x1:#010101; --x2:#020202; --x3:#030303; --x4:#040404 }\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`,
    );
    expect(code).toBe(EXIT_FINDINGS);
    expect(err).toEqual([]);
    expect(stdout).toContain("dead-token (4)");
    expect(stdout).toContain("unresolved-reference (4)");
    expect(stdout).not.toContain("multi-class");
  });
});

describe("criterion 5 — the single-class spellings keep their readings", () => {
  it("html.dark and .dark still audit the dark collision (exit 1)", () => {
    for (const selector of ["html.dark", ".dark"]) {
      const { code, err, stdout } = runSheet(sheet(selector));
      expect(code).toBe(EXIT_FINDINGS);
      expect(err).toEqual([]);
      expect(stdout).toContain("collision (1)");
      expect(stdout).not.toContain("multi-class");
    }
  });

  for (const selector of [".compact", "html.compact", ":root.compact"]) {
    it(`${selector} keeps the unnamed-theme refusal, not the compound one`, () => {
      const { code, err } = runSheet(sheet(selector));
      expect(code).toBe(EXIT_ERROR);
      const text = err.join("\n");
      expect(text).toContain("cannot recognise");
      expect(text).toContain('"themes"');
      expect(text).not.toContain("multi-class compound");
    });
  }
});

describe("criterion 6 — a themes entry naming one class does not silence the compound", () => {
  it("themes: [dark] and even both classes keep the refusal", () => {
    for (const config of ['{"themes": ["dark"]}', '{"themes": ["dark", "compact"]}']) {
      const { code, err } = runSheet(sheet("html.dark.compact"), config);
      expect(code).toBe(EXIT_ERROR);
      expect(err.join("\n")).toContain("multi-class compound");
    }
  });
});

describe("criterion 7 — combinators are not compounds", () => {
  it("html.dark .compact.x keeps today's reading", () => {
    const { code, stdout, err } = runSheet(sheet("html.dark .compact.x"));
    expect(code).toBe(EXIT_OK);
    expect(err).toEqual([]);
    expect(stdout).toContain("No findings.");
  });

  it(".dark > .a.b keeps today's reading", () => {
    const { code, stdout, err } = runSheet(sheet(".dark > .a.b"));
    expect(code).toBe(EXIT_OK);
    expect(err).toEqual([]);
    expect(stdout).toContain("No findings.");
  });
});

describe("the fences — attribute compounds and conditioned blocks keep their readings", () => {
  it("a compound reading a recognised attribute theme is audited, not refused", () => {
    for (const selector of ["[data-theme=dark].compact", ":root[data-theme=dark].compact"]) {
      const { code, err, stdout } = runSheet(sheet(selector));
      expect(code).toBe(EXIT_FINDINGS);
      expect(err).toEqual([]);
      expect(stdout).toContain("collision (1)");
      expect(stdout).not.toContain("multi-class");
    }
  });

  it("a :root compound inside a colour-scheme media query is already read", () => {
    const css = `:root {\n  ${BASE}\n}\n@media (prefers-color-scheme: dark) {\n  :root.dark.compact { ${DARK} }\n}\n.a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }\n`;
    const { code, err } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
  });

  it("an unnamed attribute keeps its own refusal, not the compound one", () => {
    const text = refused(sheet(":root.dark.compact"));
    expect(text).not.toContain("themeAttributes");
  });

  it("a negation does not make the compound invisible", () => {
    expect(refused(sheet(":root:not(.light).dark.compact"))).toContain(":root:not(.light).dark.compact");
  });

  it("the refusal reads the whole import closure", () => {
    importRoot = mkdtempSync(join(tmpdir(), "themeguard-multiclass-"));
    const dir = join(importRoot, "closure");
    mkdirSync(dir);
    writeFileSync(join(dir, "dark.css"), `html.dark.compact { ${DARK} }\n`, "utf8");
    writeFileSync(join(dir, "entry.css"), `@import "./dark.css";\n:root { ${BASE} }\n`, "utf8");
    const { code, out, err } = run(join(dir, "entry.css"));
    expect(code).toBe(EXIT_ERROR);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain("html.dark.compact");
  });
});

describe("the boundary pins — shapes outside this slice keep today's reading", () => {
  it("the subject set is the class reader's: an id or other element stays unread", () => {
    for (const selector of ["#app.dark.compact", "div.dark.compact"]) {
      const scopes = parseStylesheet(`${`:root { ${BASE} }`}\n${selector} { ${DARK} }`).scopes;
      expect(scopes.map((s) => s.kind)).toEqual(["root", "other"]);
      expect(unrecognisedClassTheme(scopes)).toBeNull();
      expect(multiClassPaletteSelectors(scopes)).toEqual([]);
    }
  });

  it("a compound carrying an attribute is the attribute readers' domain, still today's reading", () => {
    // The attribute readers decline any compound carrying a class beside the
    // attribute, and this slice takes class-only compounds, so the
    // operator-carried spelling stays a silent pass and the unnamed
    // attribute-carried one keeps its base fold — pinned so widening either
    // reader later flips these deliberately.
    const operatorSheet = sheet("[data-theme^=dark].compact.foo");
    const { code, stdout } = runSheet(operatorSheet);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toContain("No findings.");
    const attributeSheet = sheet(":root[data-skin=night].compact.foo");
    const attr = runSheet(attributeSheet);
    expect(attr.code).toBe(EXIT_FINDINGS);
    expect(attr.stdout).toContain('theme "root"');
    expect(attr.stdout).not.toContain("multi-class");
  });
});
