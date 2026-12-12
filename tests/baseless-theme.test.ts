import { describe, expect, it } from "vitest";
import { EXIT_ERROR } from "../src/cli.js";
import { parseStylesheet, unrecognisedAttributeThemes, unrecognisedClassThemes } from "../src/parse.js";
import { run, writeSheet } from "./run.js";

/**
 * A sheet whose whole palette sits in unnamed class/attribute themes with NO
 * `:root` base has no base palette for the unnamed-theme refusal to measure
 * against, so candidates are measured against each other: a subject qualifies
 * when at least three of its colour-valued names are also declared as colours
 * by a different candidate subject.
 */

const USES = `.a { color: var(--fg); background: var(--bg); }\n.b { border-color: var(--brand); background: var(--card); }\n`;
const CLS = `
.theme-light { --bg:#ffffff; --card:#ffffff; --fg:#111111; --brand:#0044ff }
.theme-dark { --bg:#111111; --card:#222222; --fg:#eeeeee; --brand:#3366ff }
${USES}`;
const ATTR = `
[data-skin="warm"] { --bg:#ffffff; --card:#ffffff; --fg:#111111; --brand:#0044ff }
[data-skin="night"] { --bg:#111111; --card:#222222; --fg:#eeeeee; --brand:#3366ff }
${USES}`;

describe("base-less class themes are refused", () => {
  it("exits 2 naming both classes and the themes key", () => {
    const r = run(writeSheet(CLS));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.out).toEqual([]);
    expect(r.stderr).toContain(".theme-light");
    expect(r.stderr).toContain(".theme-dark");
    expect(r.stderr).toContain('"themes"');
    expect(r.stderr).not.toContain("No findings");
  });

  it("with themes configured audits and reports the real collision (exit 1)", () => {
    const r = run(writeSheet(CLS, '{"themes": ["theme-light","theme-dark"]}'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("theme-light");
    expect(r.stdout).toContain("--bg");
    expect(r.stdout).toContain("--card");
  });

  it("the refusal is the same message the :root-based sheet gets", () => {
    const withBase = run(writeSheet(`:root { --bg:#ffffff; --card:#ffffff; --fg:#111111; --brand:#0044ff }\n.theme-dark { --bg:#111111; --card:#222222; --fg:#eeeeee; --brand:#3366ff }\n${USES}`));
    expect(withBase.code).toBe(EXIT_ERROR);
    expect(withBase.stderr).toContain(".theme-dark");
    expect(withBase.stderr).toContain('"themes"');
  });
});

describe("base-less attribute themes are refused", () => {
  it("exits 2 naming the attribute and the themeAttributes key", () => {
    const r = run(writeSheet(ATTR));
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.out).toEqual([]);
    expect(r.stderr).toContain("data-skin");
    expect(r.stderr).toContain('"themeAttributes"');
  });

  it("with themeAttributes configured audits and reports the light collision (exit 1)", () => {
    const r = run(writeSheet(ATTR, '{"themeAttributes": ["data-skin"]}'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("--bg");
    expect(r.stdout).toContain("--card");
  });
});

describe("a non-empty base is unchanged", () => {
  it("the light palette on :root still refuses the dark class", () => {
    const names = unrecognisedClassThemes(
      parseStylesheet(`:root { --bg:#fff; --card:#fff; --fg:#111; --brand:#04f }\n.theme-dark { --bg:#111; --card:#222; --fg:#eee; --brand:#36f }`).scopes,
    );
    expect(names).toEqual(["theme-dark"]);
  });

  it("a lone class beside a base that it does not restate stays quiet", () => {
    const sheet = `:root { --a:#fff; --b:#fff; --c:#fff; --d:#fff }\n.x { --bg:#111; --card:#222; --fg:#eee }\n.y { --bg:#111; --card:#222; --fg:#eee }`;
    expect(unrecognisedClassThemes(parseStylesheet(sheet).scopes)).toEqual([]);
  });
});

describe("components stay quiet without a base", () => {
  it("size classes sharing three non-colour names audit clean (exit 0)", () => {
    const css = `.size-sm { --pad: 4px; --gap: 2px; --radius: 2px }\n.size-lg { --pad: 12px; --gap: 8px; --radius: 6px }\n.a { padding: var(--pad); gap: var(--gap); border-radius: var(--radius); }\n`;
    const r = run(writeSheet(css));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("No findings");
  });

  it("button classes sharing one colour name never exit 2", () => {
    const css = `.btn-primary { --accent: #0044ff }\n.btn-danger { --accent: #cc0000 }\n.a { color: var(--accent); }\n`;
    const r = run(writeSheet(css));
    expect(r.code).not.toBe(EXIT_ERROR);
  });

  it("a lone class with four colour tokens does not refuse", () => {
    const css = `.theme-dark { --bg:#111111; --card:#222222; --fg:#eeeeee; --brand:#3366ff }\n${USES}`;
    const r = run(writeSheet(css));
    expect(r.code).not.toBe(EXIT_ERROR);
    expect(unrecognisedClassThemes(parseStylesheet(css).scopes)).toEqual([]);
  });

  it("a lone attribute value with four colour tokens does not refuse", () => {
    const css = `[data-skin="night"] { --bg:#111111; --card:#222222; --fg:#eeeeee; --brand:#3366ff }\n${USES}`;
    expect(unrecognisedAttributeThemes(parseStylesheet(css).scopes)).toEqual([]);
    expect(run(writeSheet(css)).code).not.toBe(EXIT_ERROR);
  });

  it("two siblings sharing only two colour names do not refuse", () => {
    const css = `.x { --bg:#111111; --fg:#eeeeee }\n.y { --bg:#ffffff; --fg:#000000 }\n${USES}`;
    expect(unrecognisedClassThemes(parseStylesheet(css).scopes)).toEqual([]);
  });

  it("mixed class and attribute candidates are not compared across spellings", () => {
    const css = `.x { --bg:#111; --card:#222; --fg:#eee }\n[data-skin=y] { --bg:#fff; --card:#fff; --fg:#000 }\n`;
    const scopes = parseStylesheet(css).scopes;
    expect(unrecognisedClassThemes(scopes)).toEqual([]);
    expect(unrecognisedAttributeThemes(scopes)).toEqual([]);
  });
});

describe("mdBook shape: a recognised .light plus unnamed .navy/.coal", () => {
  it("the unnamed siblings are now named by the refusal", () => {
    const css = `.light { --bg:#fff; --fg:#000; --links:#00f }\n.navy { --bg:#161923; --fg:#bcbdd0; --links:#2b79a2 }\n.coal { --bg:#141617; --fg:#98a3ad; --links:#2b79a2 }\n`;
    expect(unrecognisedClassThemes(parseStylesheet(css).scopes)).toEqual(["navy", "coal"]);
  });
});
