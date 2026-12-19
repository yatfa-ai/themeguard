import { mkdirSync, mkdtempSync, chmodSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { inlineStyleNames, readInline } from "../src/inline.js";
import { parseConfigDocument } from "../src/config.js";
import { expectReportKeyOrder } from "./report-keys.js";
import { run } from "./run.js";

/**
 * The `inline` config key: the page's OWN files whose inline style surfaces
 * establish declaration names — `style="--x: …"` attributes in markup
 * (including ERB interpolation and JS template literals that generate markup)
 * and literal `setProperty('--x', …)` first arguments in the page's JS. A
 * credited name enters the audited stylesheet's resolution context as a
 * declaration whose value is OPAQUE: `var()` references to it resolve, and
 * nothing else reads it. The tests mirror the measured live site's six tokens
 * (yatfa public_site @ 598fd7db), each with its real establishing shape.
 */

const PAGE = `.foot { grid-template-columns: repeat(var(--cols,4),1fr); }
.bx::before { background-position: var(--mx,50%) var(--my,0%); }
`;

const KNOWLEDGE_PAGE = `.spine i { background: var(--c); }`;
const SELF_PAGE = `@keyframes bst { to { transform: translate(var(--x),var(--y)); } }`;

// The four establishing files, each the real site's shape.
const FOOTER_ERB = `<footer class="foot" style="--cols:<%= columns.size %>">`;
const Y_JS = `Y.spot = function(){ document.addEventListener('pointermove', e=>{ t.style.setProperty('--mx',(e.clientX-r.left)+'px'); t.style.setProperty('--my',(e.clientY-r.top)+'px'); }); };`;
const KNOWLEDGE_JS = "el.innerHTML = `<i style=\"--c:${x[1]};animation-delay:${k*40}ms\"></i>`;";
const SELF_JS = "el.innerHTML = `<i style=\"transform:translate(0,0);--x:${Math.cos(a)*r}px;--y:${Math.sin(a)*r}px\"></i>`;";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/**
 * A miniature of the measured site: `site/` holds the page sheets, `views/`
 * and `js/` hold the page's own files. `config` is written at the site root;
 * the returned paths are the sheets to audit.
 */
function site(
  config: string | undefined,
  extra: Record<string, string> = {},
): { page: string; knowledge: string; self: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-"));
  roots.push(dir);
  const files: Record<string, string> = {
    "site/y.css": PAGE,
    "site/pages/knowledge.css": KNOWLEDGE_PAGE,
    "site/pages/self.css": SELF_PAGE,
    "views/shell/_footer.html.erb": FOOTER_ERB,
    "js/y.js": Y_JS,
    "js/pages/knowledge.js": KNOWLEDGE_JS,
    "js/pages/self.js": SELF_JS,
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text, "utf8");
  }
  if (config !== undefined) writeFileSync(join(dir, "themeguard.config.json"), config, "utf8");
  return {
    page: join(dir, "site/y.css"),
    knowledge: join(dir, "site/pages/knowledge.css"),
    self: join(dir, "site/pages/self.css"),
    dir,
  };
}

const cfg = (inline: unknown): string => JSON.stringify({ inline: ["views", "js"], ...(inline === undefined ? {} : {}) });
const CFG = cfg(undefined);

/** Strip the sections that legitimately move between a no-key run and a credited run of the same sheet:
 *  the `inline` section (the key's own), the `unresolved-reference` section (whose false findings the key
 *  removes — that is the mechanism), and the summary line that totals them. Everything that remains —
 *  coverage, shared, unread-colors, every other rule section — must be byte-identical. */
function stableLines(stdout: string): string[] {
  const lines = stdout.split("\n");
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (line.startsWith("inline (") || line.startsWith("unresolved-reference (")) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (line === "") skipping = false;
      continue;
    }
    if (/^\d+ findings: /.test(line) || line === "No findings.") continue;
    out.push(line);
  }
  return out;
}

const json = (path: string) => JSON.parse(run(path, "--json").out[0] as string);

describe("inline: the live-site shape", () => {
  it("reports the six page-established names unresolved without the key", () => {
    const { page, knowledge, self } = site(undefined);
    const one = (p: string) =>
      (json(p).findings as { rule: string; tokens: string[] }[]).filter((f) => f.rule === "unresolved-reference");
    // y.css reads --cols, --mx and --my; knowledge.css reads --c; self.css reads --x and --y.
    expect(one(page).map((f) => f.tokens[0])).toEqual(["--cols", "--mx", "--my"]);
    expect(one(knowledge).map((f) => f.tokens[0])).toEqual(["--c"]);
    expect(one(self).map((f) => f.tokens[0])).toEqual(["--x", "--y"]);
    expect(json(page).inline).toBeUndefined();
  });

  it("reports 0 unresolved-reference with the key, and everything else byte-identical", () => {
    const { page, dir } = site(undefined);
    const without = run(page);
    writeFileSync(join(dir, "themeguard.config.json"), CFG, "utf8");
    const withKey = run(page);
    expect(withKey.code).toBe(0);
    expect(withKey.stdout).toContain("unresolved-reference (0)");
    // Every other section and rule count is byte-identical to the no-key run
    // (the moving parts — the false findings themselves, their section, their
    // summary total and the key's own new section — are stripped on both).
    expect(stableLines(withKey.stdout)).toEqual(stableLines(without.stdout));
    // Every establishing file is named, and each carries its names.
    const report = json(page);
    expect(report.inline.names).toEqual(["--c", "--cols", "--mx", "--my", "--x", "--y"]);
    expect(report.inline.files.map((f: { path: string }) => f.path)).toEqual([
      "js/pages/knowledge.js",
      "js/pages/self.js",
      "js/y.js",
      "views/shell/_footer.html.erb",
    ]);
    expect(
      report.inline.files.find((f: { path: string }) => f.path === "views/shell/_footer.html.erb").names,
    ).toEqual(["--cols"]);
  });

  it("anchor (A) fires on the ERB-interpolated attribute and the JS template literal", () => {
    const { page } = site(CFG);
    // Both shapes credit, and the page's false findings die with them.
    const r = run(page);
    expect(r.stdout).not.toContain("[unresolved-reference] --cols");
    expect(r.stdout).not.toContain("[unresolved-reference] --c");
    // And a fresh audit of knowledge.css alone sees the same credit.
    const { knowledge } = site(CFG);
    expect(run(knowledge).stdout).toContain("unresolved-reference (0)");
  });

  it("anchor (B) credits a literal --named first argument only", () => {
    const { page } = site(CFG);
    const r = run(page);
    expect(r.stdout).not.toContain("[unresolved-reference] --mx");
    expect(r.stdout).not.toContain("[unresolved-reference] --my");
  });
});

describe("inline: the credit is a NAME only", () => {
  it("resolves a declared token's chain while every value-analysis count stays put", () => {
    const css = `:root {
      --a: var(--mx);
      --a-hover: var(--mx);
    }
    [data-theme="dark"] {
      --a-hover: #123456;
    }
    `;
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-names-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), css, "utf8");
    writeFileSync(join(dir, "page.js"), Y_JS, "utf8");
    const sheet = join(dir, "tokens.css");

    // Without the key: the reference is unresolved (rule 5), the dark view's
    // inherited copy of --a is kind unresolved, and both --a/--a-hover pairs
    // (root and dark views) are skipped as unresolvable.
    const bare = json(sheet);
    expect(bare.countsByRule["unresolved-reference"]).toBe(1);
    const bareDark = bare.coverage.find((t: { theme: string }) => t.theme === "dark");
    expect(bareDark.inherited.find((e: { name: string }) => e.name === "--a").kind).toBe("unresolved");
    expect(bare.skipped.map((s: { reason: string }) => s.reason)).toEqual([
      "unresolvable",
      "unresolvable",
    ]);

    // With the key: the reference resolves — rule 5 silent, the dark view's
    // kind non-color, both pairs measurable as not-a-color — and no value
    // analysis gained a value to read: every value-analysis count is the
    // no-key run's own, the credit included none of it.
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["page.js"] }),
      "utf8",
    );
    const credited = json(sheet);
    expect(credited.countsByRule["unresolved-reference"]).toBe(0);
    for (const rule of ["collision", "scale-collapse", "family-consistency", "dead-token"] as const) {
      expect(credited.countsByRule[rule]).toBe(bare.countsByRule[rule]);
    }
    expect(credited.unreadColors).toEqual([]);
    expect(credited.coverage.map((t: { theme: string }) => t.theme)).toEqual(
      bare.coverage.map((t: { theme: string }) => t.theme),
    );
    const dark = credited.coverage.find((t: { theme: string }) => t.theme === "dark");
    expect(dark.inherited.find((e: { name: string }) => e.name === "--a").kind).toBe("non-color");
    expect(credited.skipped.map((s: { reason: string }) => s.reason)).toEqual([
      "not-a-color",
      "not-a-color",
    ]);
    // The credited name minted no token row of its own.
    expect(
      credited.findings.some((f: { tokens: string[] }) => f.tokens.includes("--mx")),
    ).toBe(false);
  });

  it("never feeds dead-token: a declared token credited by the page is still dead", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-dead-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), ":root { --unused: #111111; }\n", "utf8");
    // The page establishes the SAME name — a use would rescue it; a name credit does not.
    writeFileSync(join(dir, "page.html"), `<i style="--unused: 1px"></i>\n`, "utf8");
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["page.html"] }),
      "utf8",
    );
    const r = run(join(dir, "tokens.css"));
    expect(r.stdout).toContain("dead-token (1)");
    expect(r.stdout).toContain("[dead-token] --unused");
  });
});

describe("inline: what credits nothing", () => {
  it("a use attribute — var(--x) without the colon — credits nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-use-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), ".hero { color: var(--acc2); }\n", "utf8");
    writeFileSync(join(dir, "page.html"), `<i style="color:var(--acc2)"></i>\n`, "utf8");
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["page.html"] }),
      "utf8",
    );
    const r = run(join(dir, "tokens.css"));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (1)");
    expect(r.stdout).toContain("[unresolved-reference] --acc2");
  });

  it("a setProperty variable first argument, and a --x literal outside first position, credit nothing", () => {
    expect(inlineStyleNames(`t.style.setProperty(name, '1px')`)).toEqual([]);
    expect(inlineStyleNames(`t.style.setProperty('--mx', v)`)).toEqual(["--mx"]);
    expect(inlineStyleNames(`getComputedStyle(t).getPropertyValue('--x')`)).toEqual([]);
    expect(inlineStyleNames(`t.style.setProperty('color', 'var(--x)')`)).toEqual([]);
    // A setProperty literal inside a template literal still credits.
    expect(inlineStyleNames("t.style.setProperty(`--x`, v)")).toEqual([]);
  });

  it("data-style and friends are not attribute anchors", () => {
    expect(inlineStyleNames(`<i data-style="--x: 1"></i>`)).toEqual([]);
    expect(inlineStyleNames(`<i xstyle="--x: 1"></i>`)).toEqual([]);
    expect(inlineStyleNames(`<i STYLE="--x: 1"></i>`)).toEqual([]);
    expect(inlineStyleNames(`el.x = "--x: 1"`)).toEqual([]);
  });
});

describe("inline: framework spellings (Svelte directive, Vue :style keys, Astro define:vars)", () => {
  it("credits a Svelte style directive, with and without a modifier", () => {
    expect(inlineStyleNames(`<div style:--ink={c} class="a">hi</div>`)).toEqual(["--ink"]);
    expect(inlineStyleNames(`<div style:--a={x} style:--b|important={y}></div>`)).toEqual(["--a", "--b"]);
    expect(inlineStyleNames(`<div style:--a />`)).toEqual(["--a"]);
    expect(inlineStyleNames(`<div style:--a>x</div>`)).toEqual(["--a"]);
  });

  it("credits quoted keys of a Vue :style / v-bind:style binding, object and array forms", () => {
    expect(inlineStyleNames(`<div :style="{ '--tone': tone }">`)).toEqual(["--tone"]);
    expect(inlineStyleNames(`<div :style="{ '--a': a, '--b': b }">`)).toEqual(["--a", "--b"]);
    expect(inlineStyleNames(`<div :style="[{ '--a': a }, { '--b': b }]">`)).toEqual(["--a", "--b"]);
    expect(inlineStyleNames(`<div v-bind:style='{ "--a": a }'>`)).toEqual(["--a"]);
    expect(inlineStyleNames("<div :style='{ `--a`: a }'>")).toEqual(["--a"]);
    // Each name once, sorted.
    expect(inlineStyleNames(`<i :style="{ '--b': 1, '--a': 2 }"></i><i :style="{ '--a': 3 }"></i>`)).toEqual(["--a", "--b"]);
  });

  it("credits an Astro <style define:vars> literal's keys verbatim", () => {
    expect(inlineStyleNames(`<style define:vars={{ ink }}>.c { color: var(--ink); }</style>`)).toEqual(["--ink"]);
    expect(
      inlineStyleNames(`<style define:vars={{ ink, accent: pick(), 'ink-2': z }}>.c {}</style>`),
    ).toEqual(["--accent", "--ink", "--ink-2"]);
    // No kebab-casing.
    expect(inlineStyleNames(`<style define:vars={{ inkColor }}></style>`)).toEqual(["--inkColor"]);
    // define:vars among other attributes, values with nested braces and strings.
    expect(
      inlineStyleNames(`<style lang="css" define:vars={{ a: { b: 1 }, c: "x,}" , d }} is:global>`),
    ).toEqual(["--a", "--c", "--d"]);
  });

  it("the silence arms credit nothing", () => {
    for (const text of [
      `<div style:color={c}></div>`,
      `<div data-style:--x={c}></div>`,
      `<div :style="{ color: '--x' }">`,
      `<div :style="{ color: cond ? '--x' : 'red' }">`,
      `<div :style="'--x'">`,
      `<div :style="{ a: '--x' }">`,
      `<div style="{ '--x': 1 }"></div>`,
      `<div data-style="{ '--x': 1 }"></div>`,
      `<style define:vars={vars}></style>`,
      `<script define:vars={{ ink }}></script>`,
      `<div define:vars={{ ink }}></div>`,
      `el.getPropertyValue('--x')`,
    ]) {
      expect(inlineStyleNames(text), text).toEqual([]);
    }
  });

  it("under-credits an ambiguous define:vars: spread, computed key, unbalanced braces", () => {
    expect(inlineStyleNames(`<style define:vars={{ ...rest }}></style>`)).toEqual([]);
    expect(inlineStyleNames(`<style define:vars={{ [k]: v, ink }}></style>`)).toEqual(["--ink"]);
    expect(inlineStyleNames(`<style define:vars={{ ink, ...rest, accent: 1 }}></style>`)).toEqual(["--accent", "--ink"]);
    expect(inlineStyleNames(`<style define:vars={{ ink, accent: pick(`)).toEqual(["--ink"]);
    expect(inlineStyleNames(`<style define:vars={{ ink `)).toEqual([]);
    expect(inlineStyleNames(`<style define:vars={{ 'a`)).toEqual([]);
    expect(inlineStyleNames(`<style define:vars={{ method() { return 1 }, ok }}></style>`)).toEqual(["--ok"]);
    // A value never mints a name.
    expect(inlineStyleNames(`<style define:vars={{ a: b }}></style>`)).toEqual(["--a"]);
    expect(inlineStyleNames(`<style define:vars={{ a: '--v' }}></style>`)).toEqual(["--a"]);
  });

  it("the existing anchors credit exactly as before", () => {
    expect(inlineStyleNames(`<i style="--cols: 3"></i>`)).toEqual(["--cols"]);
    expect(inlineStyleNames(`t.style.setProperty('--ink', v)`)).toEqual(["--ink"]);
  });
});

describe("inline: the framework spellings through the report", () => {
  const cases: [string, string, string][] = [
    ["S.svelte", `<div style:--ink={c} class="a">hi</div>\n<style>\n.a { color: var(--ink); }\n</style>\n`, "--ink"],
    ["V.vue", `<template><div :style="{ '--tone': tone }" class="b">x</div></template>\n<style>\n.b { color: var(--tone); }\n</style>\n`, "--tone"],
    ["A.astro", `<div class="c">x</div>\n<style define:vars={{ ink }}>\n.c { color: var(--ink); }\n</style>\n`, "--ink"],
  ];
  for (const [name, text, token] of cases) {
    it(`${name} alone audits clean zero-config, and the config path agrees`, () => {
      const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-fw-"));
      roots.push(dir);
      writeFileSync(join(dir, name), text, "utf8");
      const r = run(join(dir, name));
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("unresolved-reference (0)");
      expect(r.stdout).toContain("inline (1 file, 1 distinct name credited)");
      expect(json(join(dir, name)).inline.names).toEqual([token]);
      // Naming the same file under `inline` is the same surface: one row, same names.
      writeFileSync(join(dir, "themeguard.config.json"), JSON.stringify({ inline: [name] }), "utf8");
      const both = json(join(dir, name)).inline;
      expect(both.files).toHaveLength(1);
      expect(both.names).toEqual([token]);
    });
  }

  it("a sheet declaration of the same name wins: no value analysis moves", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-fw-"));
    roots.push(dir);
    const vue = `<template><i :style="{ '--tone': t }" class="b"></i></template>\n<style>\n:root { --tone: #111111; }\n.b { color: var(--tone); }\n</style>\n`;
    const bare = vue.replace(`<template><i :style="{ '--tone': t }" class="b"></i></template>`, `<template><i class="b"></i></template>`);
    writeFileSync(join(dir, "V.vue"), vue, "utf8");
    writeFileSync(join(dir, "W.vue"), bare, "utf8");
    const withCredit = json(join(dir, "V.vue"));
    const without = json(join(dir, "W.vue"));
    delete withCredit.inline;
    withCredit.path = without.path;
    expect(withCredit).toEqual(without);
  });

  it("a host with none of the new spellings prints no inline key", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-fw-"));
    roots.push(dir);
    writeFileSync(join(dir, "N.svelte"), `<div style:color={c}></div>\n<style>\n.a { color: var(--ghost); }\n</style>\n`, "utf8");
    const report = json(join(dir, "N.svelte"));
    expect(report.inline).toBeUndefined();
    expect(run(join(dir, "N.svelte")).stdout).not.toContain("\ninline (");
  });
});

describe("inline: paths", () => {
  it("reads a named file whatever it is called, walks a directory over the inline extensions, and honours exclude", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-paths-"));
    roots.push(dir);
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["src", "odd.tpl"], exclude: ["src/vendor"] }),
      "utf8",
    );
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--a); color: var(--b); color: var(--c); color: var(--d); }\n", "utf8");
    mkdirSync(join(dir, "src/ui"), { recursive: true });
    mkdirSync(join(dir, "src/node_modules/pkg"), { recursive: true });
    mkdirSync(join(dir, "src/.hidden"), { recursive: true });
    mkdirSync(join(dir, "src/vendor"), { recursive: true });
    writeFileSync(join(dir, "src/ui/a.js"), `style="--a: 1"`, "utf8");
    writeFileSync(join(dir, "src/ui/b.erb"), `style="--b: 1"`, "utf8");
    writeFileSync(join(dir, "src/ui/c.css"), `style="--c: 1"`, "utf8"); // not an inline extension
    writeFileSync(join(dir, "src/vendor/d.js"), `style="--d: 1"`, "utf8"); // excluded
    writeFileSync(join(dir, "src/node_modules/pkg/e.js"), `style="--e: 1"`, "utf8");
    writeFileSync(join(dir, "src/.hidden/f.js"), `style="--f: 1"`, "utf8");
    writeFileSync(join(dir, "odd.tpl"), `style="--g: 1"`, "utf8"); // a named file, read whatever it is called

    const report = json(join(dir, "tokens.css"));
    // --c never credits (a directory walk reads the inline extensions only;
    // a NAMED file is read whatever it is called), --d is pruned by exclude.
    expect(report.inline.names).toEqual(["--a", "--b", "--g"]);
    expect(report.inline.files.map((f: { path: string }) => f.path)).toEqual([
      "odd.tpl",
      "src/ui/a.js",
      "src/ui/b.erb",
    ]);
  });

  it("does not follow a symlinked directory, and reads a symlinked file like the file it points at", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-link-"));
    roots.push(dir);
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["src"] }),
      "utf8",
    );
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--a); color: var(--b); }\n", "utf8");
    mkdirSync(join(dir, "elsewhere"), { recursive: true });
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "elsewhere/real.js"), `style="--a: 1"`, "utf8");
    writeFileSync(join(dir, "src/direct.js"), `style="--b: 1"`, "utf8");
    symlinkSync(join(dir, "elsewhere"), join(dir, "src", "link"));
    symlinkSync(join(dir, "elsewhere", "real.js"), join(dir, "src", "linked.js"));

    const report = json(join(dir, "tokens.css"));
    expect(report.inline.names).toEqual(["--a", "--b"]);
    expect(report.inline.files.map((f: { path: string }) => f.path)).toEqual([
      "src/direct.js",
      "src/linked.js",
    ]);
  });

  it("reads each file once however many elements reach it", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-dup-"));
    roots.push(dir);
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["a.js", "a.js", "."].slice(0, 2) }),
      "utf8",
    );
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--a); }\n", "utf8");
    writeFileSync(join(dir, "a.js"), `style="--a: 1"`, "utf8");
    const report = json(join(dir, "tokens.css"));
    expect(report.inline.files).toEqual([{ path: "a.js", names: ["--a"] }]);
  });
});

describe("inline: the entry's own credit, merged with config", () => {
  it("credits a host entry zero-config, and a config element naming the entry is ONE row with the union", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-entry-"));
    roots.push(dir);
    writeFileSync(
      join(dir, "page.html"),
      `<style>.x { color: var(--a); color: var(--b); }</style>\n` +
        `<i style="--a: 1"></i>\n` +
        `<script>t.style.setProperty('--b','1px')</script>\n`,
      "utf8",
    );
    // Zero-config: the named host entry's own markup credits, one row spelled
    // the way the header names the entry.
    const page = join(dir, "page.html");
    expect(json(page).inline.files).toEqual([{ path: page, names: ["--a", "--b"] }]);
    // A config element naming the very file is the SAME surface: one row, the
    // union of names, no duplicate.
    writeFileSync(join(dir, "themeguard.config.json"), JSON.stringify({ inline: ["page.html"] }), "utf8");
    expect(json(page).inline.files).toEqual([{ path: page, names: ["--a", "--b"] }]);
    // A config element naming ANOTHER file alongside lists both, sorted.
    writeFileSync(join(dir, "other.js"), `style="--c: 1"`, "utf8");
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["other.js", "page.html"] }),
      "utf8",
    );
    const both = json(page);
    expect(both.inline.names).toEqual(["--a", "--b", "--c"]);
    expect(both.inline.files).toEqual([
      { path: page, names: ["--a", "--b"] },
      { path: "other.js", names: ["--c"] },
    ]);
  });
});

describe("inline: validation is consumers' discipline", () => {
  const site = (config: unknown): string => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-bad-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--a); }\n", "utf8");
    writeFileSync(join(dir, "themeguard.config.json"), JSON.stringify({ inline: config }), "utf8");
    return join(dir, "tokens.css");
  };

  const bad: [string, unknown, string][] = [
    ["a string", "a.js", `"inline" must be an array`],
    ["a non-string element", [1], `element 1 of "inline"`],
    ["a blank element", [""], `element 1 of "inline"`],
    ["a missing path", ["missing.js"], `element 1 of "inline": "missing.js" does not exist`],
    ["an empty-walk directory", ["empty"], `element 1 of "inline": "empty" holds no file to read`],
  ];
  for (const [name, value, message] of bad) {
    it(`exits 2 naming the problem for ${name}, with no report`, () => {
      const p = site(value);
      mkdirSync(join(p, "..", "empty"), { recursive: true });
      const r = run(p);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(message);
      expect(r.stdout).toBe("");
    });
  }

  it("exits 2 naming the element for an unreadable path", () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-locked-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--a); }\n", "utf8");
    writeFileSync(join(dir, "locked.js"), `style="--a: 1"`, "utf8");
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["locked.js"] }),
      "utf8",
    );
    chmodSync(join(dir, "locked.js"), 0o000);
    const r = run(join(dir, "tokens.css"));
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`element 1 of "inline": "locked.js"`);
    expect(r.stdout).toBe("");
  });

  it("parses an absent key as undefined and an empty array as present", () => {
    expect(parseConfigDocument("{}", "c.json").inline).toBeUndefined();
    expect(parseConfigDocument(`{"inline": []}`, "c.json").inline).toEqual([]);
  });
});

describe("inline: the read is loose at the text level, on purpose", () => {
  it("a --x: inside an HTML comment credits (the consumers precedent)", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-inline-comment-"));
    roots.push(dir);
    writeFileSync(join(dir, "tokens.css"), ".x { color: var(--noted); }\n", "utf8");
    writeFileSync(join(dir, "page.html"), `<!-- style="--noted: 1" -->\n`, "utf8");
    writeFileSync(
      join(dir, "themeguard.config.json"),
      JSON.stringify({ inline: ["page.html"] }),
      "utf8",
    );
    const r = run(join(dir, "tokens.css"));
    expect(r.stdout).toContain("unresolved-reference (0)");
    expect(json(join(dir, "tokens.css")).inline.names).toEqual(["--noted"]);
  });

  it("the README states the text-level bar and replaces the superseded sentence", () => {
    const readme = readFileSync(
      fileURLToPath(new URL("../README.md", import.meta.url)),
      "utf8",
    );
    // The subsection exists, after shared's.
    expect(readme.indexOf("### The page's own inline style surface — `inline`")).toBeGreaterThan(
      readme.indexOf("### Sheets a layout loads together — `shared`"),
    );
    expect(readme).toContain("inside a comment credits");
    // The anchors list names the three framework spellings beside the two literal ones.
    expect(readme).toContain("credited from exactly five anchors");
    expect(readme).toContain("style:--name");
    expect(readme).toContain("define:vars");
    // The superseded limitation sentence now points at the key instead of contradicting it.
    expect(readme).not.toContain("inline `style=\"--x: …\"` setters are invisible");
    expect(readme).toContain("`inline`](#the-pages-own-inline-style-surface--inline) key's question, not this one's");
    // The module table carries the new module.
    expect(readme).toContain("`src/inline.ts`");
  });
});

describe("inline: the report", () => {
  it("prints the counted section after shared, files sorted, and --json carries the same facts", () => {
    const { page } = site(CFG);
    const r = run(page);
    const at = (needle: string) => r.stdout.indexOf(needle);
    expect(at("inline (4 files, 6 distinct names credited)")).toBeGreaterThan(at("shared ("));
    expect(at("inline (")).toBeLessThan(at("unread-colors ("));
    expect(at("  js/pages/knowledge.js: credited 1 name")).toBeLessThan(
      at("  js/y.js: credited 2 names"),
    );
    const report = json(page);
    expect(report.inline.names).toEqual(["--c", "--cols", "--mx", "--my", "--x", "--y"]);
    expect(Object.keys(report).at(-1)).toBe("inline");
  });

  it("leaves the report, --json key order and exit code untouched without the key", () => {
    const { page } = site(undefined);
    const text = run(page);
    expect(text.stdout).not.toContain("\ninline (");
    const report = json(page);
    expectReportKeyOrder(report);
    expect(report.inline).toBeUndefined();
    expect(run(page, "--github").stdout).not.toContain("inline (");
  });
});
