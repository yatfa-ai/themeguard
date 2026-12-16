import { describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { classAttributeCompoundPaletteSelectors, parseStylesheet } from "../src/parse.js";
import { runSheet } from "./run.js";

/**
 * A full palette written on a compound carrying BOTH a class and an attribute
 * nothing recognises — `[data-skin="night"].compact`, `:root[data-skin=night].compact`
 * — is read by neither the class reader (one class, no attribute) nor the
 * attribute readers (a leftover class), so it was dropped from every theme
 * table or folded last-wins into the base and the sheet passed. The loader
 * refuses it (exit 2) at the palette-variant bar its siblings use; nothing is
 * read differently, and naming the attribute in `themeAttributes` is the cure.
 */

const BASE = "--bg:#ffffff; --card:#f5f5f5; --fg:#111111; --muted:#666666";
const DARK = "--bg:#111111; --card:#111111; --fg:#eeeeee; --muted:#999999";
const USE =
  ".a { color: var(--fg); background: var(--bg); border-color: var(--card); outline-color: var(--muted); }";
const sheet = (selector: string, body = DARK) => `:root {\n  ${BASE}\n}\n${selector} {\n  ${body}\n}\n${USE}\n`;

const refused = (css: string, config?: string) => {
  const { code, out, err } = runSheet(css, config);
  expect(code).toBe(EXIT_ERROR);
  expect(out).toEqual([]);
  const text = err.join("\n");
  expect(text).toContain("class-and-attribute compound");
  expect(text).toContain('"themeAttributes"');
  return text;
};

describe("criterion 1 — the class+attribute spellings are refused, naming the selector", () => {
  const selectors = [
    '[data-skin="night"].compact',
    ".compact[data-skin=night]",
    'html[data-skin="night"].compact',
    "body[data-skin=night].compact",
    ':root[data-skin="night"].compact',
    '[data-skin="night"].dark.compact',
    '[data-theme^="dark"].compact',
    '.compact[data-theme^="dark"]',
    ':root[data-theme^="dark"].compact',
    '[data-skin^="night"].compact',
    '[data-skin$="night"].compact',
    '[data-skin*="night"].compact',
    '[data-skin~="night"].compact',
    '[data-skin|="night"].compact',
    ':host([data-skin="night"].compact)',
    ':host-context([data-skin="night"].compact)',
    '[data-skin="night"].compact:hover',
  ];
  for (const selector of selectors) {
    it(`${selector} exits 2 naming the selector`, () => {
      const text = refused(sheet(selector));
      expect(text).toContain(selector);
    });
  }

  it("the refusal names the palette-variant bar and the cure", () => {
    const text = refused(sheet('[data-skin="night"].compact'));
    expect(text).toContain("variant bar");
    expect(text).toContain("themeAttributes");
  });

  it("names every offending selector, deduplicated, in scope order", () => {
    const css = `${sheet('[data-skin="night"].compact')}\n.x[data-mode=a] { ${DARK} }\n:root[data-skin=night].compact { ${DARK} }\n`;
    expect(classAttributeCompoundPaletteSelectors(parseStylesheet(css).scopes)).toEqual([
      '[data-skin="night"].compact',
      ".x[data-mode=a]",
      ":root[data-skin=night].compact",
    ]);
    expect(refused(css)).toContain(
      '[data-skin="night"].compact, .x[data-mode=a], :root[data-skin=night].compact',
    );
  });

  it("a selector list names each of its qualifying members", () => {
    expect(refused(sheet('[data-skin="night"].compact, .x[data-mode=a]'))).toContain(
      '[data-skin="night"].compact, .x[data-mode=a]',
    );
  });
});

describe("criterion 2 — the :root compound exits 2 instead of folding into the base", () => {
  it(":root[data-skin=night].compact with equal --bg/--card exits 2, not 1 under theme root", () => {
    const text = refused(sheet(':root[data-skin="night"].compact'));
    expect(text).not.toContain('theme "root"');
  });
});

describe("criterion 3 — recognised attributes and configured names keep their reading", () => {
  const notRefused = (css: string, config?: string) => {
    const { code, err } = runSheet(css, config);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err.join("\n")).not.toContain("class-and-attribute");
    return code;
  };

  for (const selector of ['[data-theme="dark"].compact', "[data-bs-theme=dark].x", ".dark[data-theme=dark]"]) {
    it(`${selector} audits as theme dark (exit by content, never 2)`, () => {
      const { code, stdout } = runSheet(sheet(selector));
      expect(code).toBe(EXIT_FINDINGS);
      expect(stdout).toContain('"dark"');
    });
  }

  it("a configured themeAttributes name reads the family as theme night, with no refusal", () => {
    const config = '{"themeAttributes":["data-skin"]}';
    for (const selector of [
      '[data-skin="night"].compact',
      ".compact[data-skin=night]",
      ':root[data-skin="night"].compact',
    ]) {
      const { code, stdout } = runSheet(sheet(selector), config);
      expect(code).toBe(EXIT_FINDINGS);
      expect(stdout).toContain('"night"');
    }
    notRefused(sheet('html[data-skin="night"].compact'), config);
  });
});

describe("criterion 4 — below the bar, the audit is as before", () => {
  const quiet = (css: string) => {
    const { code, err } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
    return code;
  };

  it("a component-sized override on the compound stays unrefused", () => {
    const css = `:root {\n  ${BASE}\n}\n[data-size=lg].compact { --pad: 2rem }\n${USE}\n`;
    expect(quiet(css)).toBe(EXIT_FINDINGS);
  });

  it("two of four base names is at half but below the floor of three", () => {
    quiet(sheet('[data-skin="night"].compact', "--bg:#111111; --fg:#eeeeee"));
  });

  it("one of four base names is below half", () => {
    quiet(sheet('[data-skin="night"].compact', "--bg:#111111"));
  });

  it("a compound naming fresh names only is quiet, even on :root", () => {
    const body = "--x1:#010101; --x2:#020202; --x3:#030303; --x4:#040404";
    quiet(sheet('[data-skin="night"].compact', body));
    quiet(sheet(':root[data-skin="night"].compact', body));
  });

  it("an empty base never refuses", () => {
    quiet(`[data-skin="night"].compact { ${DARK} }\n${USE}\n`);
  });
});

describe("criterion 5 — existing refusals are reported by themselves", () => {
  it("a pure-attribute subject keeps the unnamed-attribute refusal", () => {
    const { code, err } = runSheet(sheet('[data-skin="night"]'));
    expect(code).toBe(EXIT_ERROR);
    expect(err.join("\n")).not.toContain("class-and-attribute");
  });

  it("a pure multi-class subject keeps the multi-class refusal", () => {
    const { code, err } = runSheet(sheet("html.dark.compact"));
    expect(code).toBe(EXIT_ERROR);
    expect(err.join("\n")).toContain("multi-class compound");
    expect(err.join("\n")).not.toContain("class-and-attribute");
  });

  it("a pure operator-attribute subject keeps the operator refusal", () => {
    const { code, err } = runSheet(sheet('[data-theme^="dark"]'));
    expect(code).toBe(EXIT_ERROR);
    expect(err.join("\n")).not.toContain("class-and-attribute");
  });

  it("the new reader never returns a selector the sibling readers own", () => {
    const css = sheet("html.dark.compact") + `\n[data-skin=night] { ${DARK} }\n[data-theme^=dark] { ${DARK} }\n`;
    expect(classAttributeCompoundPaletteSelectors(parseStylesheet(css).scopes)).toEqual([]);
  });
});

describe("criterion 6 — combinators are not compounds", () => {
  for (const selector of ["[data-skin=night] .compact", ".compact [data-skin=night]", "[data-skin=night] > .compact"]) {
    it(`${selector} stays a component`, () => {
      const { code, err } = runSheet(sheet(selector));
      expect(code).not.toBe(EXIT_ERROR);
      expect(err).toEqual([]);
      expect([EXIT_OK, EXIT_FINDINGS]).toContain(code);
    });
  }
});
