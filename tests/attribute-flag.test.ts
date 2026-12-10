import { describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS } from "../src/cli.js";
import { parseStylesheet } from "../src/parse.js";
import { runSheet } from "./run.js";

/**
 * The CSS attribute-selector ASCII case-sensitivity flag — `[data-theme="dark" i]`
 * and `[data-theme=dark s]` — is read as the SAME theme as the flagless
 * spelling. The theme NAME is the bare value; the flag never enters it. Only
 * the `=` operator is read (`|=`, `~=`, `^=`, `$=`, `*=` are deliberately not).
 */

const BASE = `:root { --bg: #ffffff; --surface: #f4f4f4; --text: #111111; --text-muted: #555555; --text-faint: #888888; --accent: #336699; }
.x { color: var(--text-muted); background: var(--bg); }
`;
const DARK = `{ --bg: #101010; --surface: #1a1a1a; --text: #eeeeee; --text-muted: #999999; --text-faint: #999999; --accent: #6699cc; }`;
const sheet = (selector: string) => `${BASE}${selector} ${DARK}\n`;

/** A report with the per-case path and the selector's spelling removed: what is left is the findings. */
const body = (out: string): string =>
  out
    .split("\n")
    .slice(1)
    .join("\n")
    .replace(/\[(data-[\w-]+)=(["']?)(\w+)\2(?:\s*[iIsS])?\]/g, "[$1=$3]");

const themesOf = (css: string, themeAttributes?: string[]) =>
  parseStylesheet(css, { themeAttributes }).scopes.map((s) => ({ kind: s.kind, theme: s.theme }));

describe("the case-sensitivity flag is the same theme as the flagless spelling", () => {
  const twin = runSheet(sheet("[data-theme=dark]"));

  it("1: a quoted `i` flag yields the same report as its flagless twin", () => {
    expect(twin.code).toBe(EXIT_FINDINGS);
    expect(twin.stdout).toContain("scale-collapse (1)");
    expect(twin.stdout).toContain("coverage (2 themes, 6 base tokens)");
    const flagged = runSheet(sheet('[data-theme="dark" i]'));
    expect(flagged.code).toBe(twin.code);
    expect(body(flagged.stdout)).toBe(body(twin.stdout));
    expect(themesOf(sheet('[data-theme="dark" i]')).at(-1)).toEqual({ kind: "theme", theme: "dark" });
  });

  it("5: flag `s`, uppercase flags, and an adjacent flag after a closing quote read the same", () => {
    for (const sel of ['[data-theme="dark" s]', '[data-theme="dark" I]', '[data-theme="dark"i]', "[data-theme='dark' S]"]) {
      expect(themesOf(sheet(sel)).at(-1), sel).toEqual({ kind: "theme", theme: "dark" });
      expect(body(runSheet(sheet(sel)).stdout), sel).toBe(body(twin.stdout));
    }
  });

  it("5: an unknown token after a quoted value keeps the non-theme reading", () => {
    expect(themesOf(sheet('[data-theme="dark" x]')).at(-1)).toEqual({ kind: "other", theme: null });
    expect(themesOf(sheet('[data-theme="dark" ii]')).at(-1)).toEqual({ kind: "other", theme: null });
  });

  it("2: :root[data-theme=\"dark\" i] is the dark theme, never folded into root", () => {
    const css = `:root{--a:#fff;--b:#fff;--c:#123}\n:root[data-theme="dark" i]{--a:#000;--b:#111;--c:#123}\n`;
    expect(themesOf(css)).toEqual([
      { kind: "root", theme: null },
      { kind: "theme", theme: "dark" },
    ]);
    const flagged = runSheet(css);
    expect(flagged.stdout).toContain("collision (1)");
    expect(body(flagged.stdout)).toBe(body(runSheet(css.replace('"dark" i', "dark")).stdout));
  });

  it("3: an unquoted `i` flag is not part of the name; flagged and flagless blocks share one table, last wins", () => {
    expect(themesOf(sheet("[data-theme=dark i]")).at(-1)).toEqual({ kind: "theme", theme: "dark" });
    const css = `${BASE}[data-theme=dark] ${DARK}\n[data-theme=dark i] { --text-faint: #777777; }\n`;
    const result = runSheet(css);
    // the later flagged block overrides --text-faint in the same `dark` table, ending the collapse
    expect(result.stdout).toContain("coverage (2 themes, 6 base tokens)");
    expect(result.stdout).not.toContain("scale-collapse (1)");
    const reversed = `${BASE}[data-theme=dark i] { --text-faint: #777777; }\n[data-theme=dark] ${DARK}\n`;
    expect(runSheet(reversed).stdout).toContain("scale-collapse (1)");
  });

  it("6: a sheet with no flag is read as before (unquoted value with trailing space, other values)", () => {
    expect(themesOf(sheet("[data-theme=dark ]")).at(-1)).toEqual({ kind: "theme", theme: "dark" });
    expect(themesOf(sheet("[data-theme=light]")).at(-1)).toEqual({ kind: "theme", theme: "light" });
    expect(themesOf(sheet('[data-theme="dark mode"]')).at(-1)).toEqual({ kind: "theme", theme: "dark mode" });
  });
});

describe("the unnamed-attribute refusal covers the flagged spelling", () => {
  it("4: [data-mode=\"dark\" i] refuses with exit 2 naming the attribute and the key, as the flagless one does", () => {
    for (const sel of ['[data-mode="dark" i]', "[data-mode=dark i]", ':root[data-mode="dark" s]']) {
      const flagged = runSheet(sheet(sel));
      expect(flagged.code, sel).toBe(EXIT_ERROR);
      expect(flagged.stderr, sel).toContain("data-mode");
      expect(flagged.stderr, sel).toContain("themeAttributes");
    }
    expect(runSheet(sheet('[data-mode="dark"]')).code).toBe(EXIT_ERROR);
  });

  it("4: with the attribute configured the flagged spelling is theme dark", () => {
    const css = sheet('[data-mode="dark" i]');
    expect(themesOf(css, ["data-mode"]).at(-1)).toEqual({ kind: "theme", theme: "dark" });
    const configured = runSheet(css, '{"themeAttributes":["data-mode"]}');
    expect(configured.code).toBe(EXIT_FINDINGS);
    expect(body(configured.stdout)).toBe(
      body(runSheet(sheet('[data-mode="dark"]'), '{"themeAttributes":["data-mode"]}').stdout),
    );
  });

  it("an unknown token after the value does not trip the refusal", () => {
    expect(runSheet(sheet('[data-mode="dark" x]')).code).not.toBe(EXIT_ERROR);
  });
});

describe("the other attribute operators stay unread", () => {
  it("|=, ~=, ^=, $=, *= are not themes, flagged or not", () => {
    for (const op of ["|=", "~=", "^=", "$=", "*="]) {
      for (const flag of ["", " i"]) {
        expect(themesOf(sheet(`[data-theme${op}"dark"${flag}]`)).at(-1), `${op}${flag}`).toEqual({
          kind: "other",
          theme: null,
        });
      }
    }
  });
});
