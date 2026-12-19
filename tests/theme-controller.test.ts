import { describe, expect, it } from "vitest";
import { EXIT_ERROR } from "../src/cli.js";
import { parseStylesheet, rootStatePaletteSelectors } from "../src/parse.js";
import { runSheet } from "./run.js";

/**
 * daisyUI selects a theme by a `theme-controller` radio/checkbox:
 * `:root:has(input.theme-controller[value=dark]:checked)`. The controller's
 * `value` IS the theme name — the fact `[data-theme=dark]` states — so that ONE
 * spelling is read as theme `dark` (v5 writes it as a selector-list sibling of
 * `[data-theme=dark]`, v4 as a twin block). Every other `:root` state spelling
 * keeps the exit-2 refusal.
 */

const BASE = `
  :root { --bg: #ffffff; --card: #f0f0f0; --fg: #111111; --border: #dddddd; }
  .page { background: var(--bg); color: var(--fg); border-color: var(--border); }
  .panel { background: var(--card); color: var(--fg); }
`;
const DARK = "--bg: #111111; --card: #222222; --fg: #eeeeee; --border: #333333;";
// A dark palette whose own --bg == --card: a collision only a read theme reports.
const DARK_SAME = "--bg: #111111; --card: #111111; --fg: #eeeeee; --border: #333333;";

const themeNames = (css: string): (string | null)[] =>
  parseStylesheet(css)
    .scopes.filter((s) => s.kind === "theme")
    .map((s) => s.theme);

describe("the daisyUI theme-controller spelling is read as the theme its value names", () => {
  const V5 = `${BASE}\n:root:has(input.theme-controller[value=dark]:checked),[data-theme=dark]{ ${DARK_SAME} }\n`;

  it("a v5 list over a base-restating palette audits with theme dark populated and the base untouched", () => {
    const { code, err, stdout } = runSheet(V5);
    expect(code).not.toBe(EXIT_ERROR);
    expect(err).toEqual([]);
    const scopes = parseStylesheet(V5).scopes;
    const dark = scopes.filter((s) => s.kind === "theme" && s.theme === "dark");
    expect(dark).toHaveLength(1);
    expect(dark[0]?.declarations.map((d) => d.name).sort()).toEqual(["--bg", "--border", "--card", "--fg"]);
    const base = scopes.filter((s) => s.kind === "root");
    expect(base).toHaveLength(1);
    expect(base[0]?.declarations.find((d) => d.name === "--bg")?.value).toBe("#ffffff");
    expect(stdout).toMatch(/theme "dark"/);
    expect(rootStatePaletteSelectors(scopes)).toEqual([]);
  });

  it("deleting the list's [data-theme=dark] member still yields theme dark (control)", () => {
    const css = `${BASE}\n:root:has(input.theme-controller[value=dark]:checked){ ${DARK_SAME} }\n`;
    const { code, stdout } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(themeNames(css)).toEqual(["dark"]);
    expect(stdout).toMatch(/theme "dark"/);
  });

  it("the report equals the one for the same sheet without the controller member", () => {
    const without = `${BASE}\n[data-theme=dark]{ ${DARK_SAME} }\n`;
    const strip = (s: string) => s.replace(/^themeguard — .*$/m, "");
    expect(strip(runSheet(V5).stdout)).toBe(strip(runSheet(without).stdout));
  });

  it("a v4 twin block lands in the same theme table as its [data-theme] sibling, with no duplicate-declaration", () => {
    const css = `${BASE}
:root:has(input.theme-controller[value=dark]:checked){ ${DARK_SAME} }
[data-theme=dark]{ ${DARK_SAME} }
`;
    const { code, stdout } = runSheet(css);
    expect(code).not.toBe(EXIT_ERROR);
    expect(stdout).toMatch(/duplicate-declaration \(0\)/);
    const dark = parseStylesheet(css).scopes.filter((s) => s.kind === "theme" && s.theme === "dark");
    expect(dark).toHaveLength(2);
  });

  it("any tag name or none, and a quoted value, are read", () => {
    for (const compound of [
      ".theme-controller[value=dark]:checked",
      '.theme-controller[value="dark"]:checked',
      "input.theme-controller[value='dark']:checked",
      "input[value=dark].theme-controller:checked",
      "select.theme-controller[value=dark]:checked",
    ]) {
      expect(themeNames(`${BASE}\n:root:has(${compound}){ ${DARK} }\n`), compound).toEqual(["dark"]);
    }
  });
});

describe("the theme-controller spelling reads each variation as [data-theme=…] does", () => {
  const pairs: [string, string][] = [
    ["bare value", "input.theme-controller[value=dark]:checked|[data-theme=dark]"],
    ["quoted value", 'input.theme-controller[value="dark"]:checked|[data-theme="dark"]'],
    ["single-quoted value", "input.theme-controller[value='dark']:checked|[data-theme='dark']"],
    ["mixed-case value", "input.theme-controller[value=Dark]:checked|[data-theme=Dark]"],
    ["uppercase :CHECKED", "input.theme-controller[value=dark]:CHECKED|[data-theme=dark]"],
    ["whitespace inside :has()", "input.theme-controller[value=dark]:checked|[data-theme=dark]"],
  ];
  for (const [label, pair] of pairs) {
    it(`${label}: the same theme name`, () => {
      const [controller, attribute] = pair.split("|") as [string, string];
      const spaced = label.startsWith("whitespace") ? `:root:has(  ${controller}  )` : `:root:has(${controller})`;
      const viaController = themeNames(`${BASE}\n${spaced}{ ${DARK} }\n`);
      const viaAttribute = themeNames(`${BASE}\n${attribute}{ ${DARK} }\n`);
      expect(viaController).toHaveLength(1);
      expect(viaController).toEqual(viaAttribute);
    });
  }
});

describe("every other :root state spelling keeps the exit-2 refusal", () => {
  for (const selector of [
    ":root:has(#dark:checked)",
    ":root:focus-within",
    ":root:target",
    ":root:lang(ar)",
    ":root:has(input.theme-controller:checked)",
    ":root:has(.toggle[value=dark]:checked)",
    ":root:has(input.toggle[value=dark]:checked)",
    ":root:has(input.theme-controller[value=dark])",
    ":root:has(input.theme-controller[value=dark]:hover)",
    ":root:has(input.theme-controller[value=dark][name=t]:checked)",
    ":root:has(input.theme-controller[name=dark]:checked)",
    ":root:has(input.theme-controller[value=dark]:checked, input.theme-controller[value=light]:checked)",
    ":root:has(div input.theme-controller[value=dark]:checked)",
    ":root:has(input.theme-controller.other[value=dark]:checked)",
  ]) {
    it(`${selector} exits 2`, () => {
      const { code, out, err } = runSheet(`${BASE}\n${selector} { ${DARK} }\n`);
      expect(code).toBe(EXIT_ERROR);
      expect(out).toEqual([]);
      expect(err.join("\n")).toContain(selector);
    });
  }

  it("a state selector sitting beside a controller member in one list still refuses", () => {
    const css = `${BASE}\n:root:has(input.theme-controller[value=dark]:checked),:root:has(#x:checked){ ${DARK} }\n`;
    expect(runSheet(css).code).toBe(EXIT_ERROR);
  });
});
