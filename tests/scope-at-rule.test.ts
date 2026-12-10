import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK, runCli, type CliIo } from "../src/cli.js";
import { parseStylesheet } from "../src/parse.js";
import { resolveCss } from "../src/resolve.js";
import { summariseFindings } from "./audit-summary.js";

/**
 * `@scope (<root>) { :scope { … } }` is the scope root's own palette: inside the
 * at-rule `:scope` and `&` denote the root, and declarations written directly in
 * the body are declarations on it. So the palette reads exactly as the flat
 * `<root> { … }` twin does — recognised when the twin is, refused when the twin
 * is — instead of falling into a silent `other` scope. `to (<limit>)`, list and
 * combinator roots keep today's reading; proximity is never modelled.
 */

const ROOT = `
  :root {
    --bg: #ffffff;
    --surface: #f5f5f5;
    --fg: #111111;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
  }
  body { background: var(--bg); color: var(--fg); }
  .panel { background: var(--surface); }
  a { color: var(--accent); }
  a:hover { color: var(--accent-hover); }
`;
const DARK = `
  --bg: #111111;
  --surface: #111111;
  --fg: #eeeeee;
  --accent: #60a5fa;
  --accent-hover: #60a5fa;
`;
const flat = (selector: string) => `${ROOT}\n${selector} { ${DARK} }\n`;
const scoped = (selector: string) => `${ROOT}\n@scope (${selector}) { :scope { ${DARK} } }\n`;

let dir: string;
let n = 0;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "themeguard-scope-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const cli = (css: string, config?: string) => {
  n += 1;
  const sub = join(dir, `case${n}`);
  mkdirSync(sub);
  const path = join(sub, "file.css");
  writeFileSync(path, css, "utf8");
  if (config !== undefined) writeFileSync(join(sub, "themeguard.config.json"), config, "utf8");
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l) };
  return { code: runCli([path], io), out: out.join("\n"), err: err.join("\n") };
};

describe("criterion 1 — @scope (.dark) reads as .dark", () => {
  const twin = summariseFindings(flat(".dark"));

  it("the flat twin reports collision and scale-collapse over two themes", () => {
    expect(twin.themes).toEqual(["root", "dark"]);
    expect(twin.findings).toHaveLength(2);
  });

  it("the @scope spelling reports the same findings and coverage", () => {
    expect(summariseFindings(scoped(".dark"))).toEqual(twin);
  });

  it("exits 1 through the CLI like the twin", () => {
    expect(cli(flat(".dark")).code).toBe(EXIT_FINDINGS);
    const r = cli(scoped(".dark"));
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.out).not.toContain("No findings.");
  });

  it("`&` denotes the root as `:scope` does, and so do direct body declarations", () => {
    expect(summariseFindings(`${ROOT}\n@scope (.dark) { & { ${DARK} } }\n`)).toEqual(twin);
    expect(summariseFindings(`${ROOT}\n@scope (.dark) { ${DARK} }\n`)).toEqual(twin);
    expect(summariseFindings(`${ROOT}\n@SCOPE(.dark){ :SCOPE { ${DARK} } }\n`)).toEqual(twin);
  });

  it("a colour-scheme @media wrapping the @scope still names its condition", () => {
    const wrapped = `${ROOT}\n@media (prefers-color-scheme: dark) { @scope (:root) { :scope { ${DARK} } } }\n`;
    const twinMedia = `${ROOT}\n@media (prefers-color-scheme: dark) { :root { ${DARK} } }\n`;
    expect(summariseFindings(wrapped)).toEqual(summariseFindings(twinMedia));
  });
});

describe("criterion 2 — an unnamed class palette is refused, a configured one audited", () => {
  it("@scope (.hc) with no config exits 2 naming .hc and the themes key, like the flat twin", () => {
    const twin = cli(flat(".hc"));
    expect(twin.code).toBe(EXIT_ERROR);
    const r = cli(scoped(".hc"));
    expect(r.code).toBe(EXIT_ERROR);
    const strip = (e: string) => e.replace(/\/case\d+\//g, "/");
    expect(strip(r.err)).toBe(strip(twin.err));
    expect(r.err).toContain(".hc");
    expect(r.err).toContain("themes");
  });

  it('with {"themes":["hc"]} it audits as theme hc, finding for finding like the twin', () => {
    const config = JSON.stringify({ themes: ["hc"] });
    const twin = cli(flat(".hc"), config);
    const r = cli(scoped(".hc"), config);
    expect(r.code).toBe(EXIT_FINDINGS);
    expect(r.out.split("\n").slice(1)).toEqual(twin.out.split("\n").slice(1));
    expect(r.out).toContain("hc");
  });
});

describe("criterion 3 — attribute and :root.dark roots", () => {
  for (const selector of ["[data-theme=dark]", '[data-theme="dark"]', "[data-bs-theme=dark]", ":root.dark", "html.dark"]) {
    it(`@scope (${selector}) equals its flat twin`, () => {
      expect(summariseFindings(scoped(selector))).toEqual(summariseFindings(flat(selector)));
    });
  }
});

describe("criterion 4 — a component scope stays other, with no refusal", () => {
  const css = `${ROOT}
@scope (.card) { :scope { --card-bg: #ffffff; } }
.card { background: var(--card-bg); }
`;

  it("yields no finding, no refusal, and the token stays declared", () => {
    const r = cli(css);
    expect(r.code).toBe(EXIT_OK);
    expect(r.err).toBe("");
    expect(r.out).toContain("unresolved-reference (0)");
    const sheet = parseStylesheet(css);
    const scope = sheet.scopes.find((s) => s.declarations.some((d) => d.name === "--card-bg"));
    expect(scope?.kind).toBe("other");
  });
});

describe("criterion 5 — descendants of the root stay other", () => {
  const css = `${ROOT}\n@scope (.dark) { :scope .child { --x: #123456; } }\n`;

  it("keeps --x out of every theme table", () => {
    const sheet = parseStylesheet(css);
    const scope = sheet.scopes.find((s) => s.declarations.some((d) => d.name === "--x"));
    expect(scope?.kind).toBe("other");
    expect(sheet.themes).toBeUndefined();
    const r = audit(resolveCss(css));
    expect(r.coverage.map((c) => c.theme)).toEqual(["root"]);
  });

  it("a bare nested rule is an implicit descendant of the root", () => {
    const sheet = parseStylesheet(`${ROOT}\n@scope (.dark) { .child { --x: #123456; } }\n`);
    expect(sheet.scopes.find((s) => s.declarations.some((d) => d.name === "--x"))?.kind).toBe("other");
  });
});

describe("limits — kept at today's reading", () => {
  const dark = (prelude: string) => `${ROOT}\n@scope ${prelude} { :scope { ${DARK} } }\n`;

  for (const prelude of ["(.dark) to (.inner)", "(.dark, .hc)", "(.dark .x)", ""]) {
    it(`@scope ${prelude} is not read as the theme`, () => {
      const sheet = parseStylesheet(dark(prelude));
      expect(sheet.themes).toBeUndefined();
      const scope = sheet.scopes.find((s) => s.declarations.some((d) => d.name === "--surface" && s.kind !== "root"));
      expect(scope?.kind).toBe("other");
      expect(scope?.selector).toBe(":scope");
    });
  }

  it("a sheet without @scope is untouched by `:scope` written outside one", () => {
    const css = `${ROOT}\n:scope { --x: #123456; }\n`;
    expect(parseStylesheet(css).scopes.find((s) => s.declarations.some((d) => d.name === "--x"))?.kind).toBe(
      "other",
    );
  });
});
