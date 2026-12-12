import { describe, expect, it } from "vitest";
import { audit } from "../src/audit.js";
import { parseStylesheet } from "../src/parse.js";
import { resolveCss } from "../src/resolve.js";
import { run, writeSheet } from "./run.js";

/**
 * daisyUI v5 defines a theme as `@plugin "daisyui/theme" { name: "dark";
 * --color-…: … }` (arbiter: daisyui@5.8.3 `theme/index.js`). The block's
 * `--*` declarations are the palette of the `[data-theme="<name>"]` scope daisyUI
 * generates; before this reading the whole body was dropped, so a dark palette
 * collapsing base-100 into base-content audited "No findings." with exit 0.
 */

const LIGHT = "--color-base-100:#fafafa;--color-base-content:#1f2937;--color-primary:#3b82f6;";
const DARK = "--color-base-100:#1d232a;--color-base-content:#1d232a;--color-primary:#3b82f6;";

const plugin = (body: string, spec = '"daisyui/theme"') => `@plugin ${spec} { ${body} }\n`;
const TWIN_PLUGIN =
  plugin(`name:"light";default:true;${LIGHT}`) + plugin(`name:"dark";${DARK}`);
const TWIN_PLAIN = `:root,[data-theme="light"]{${LIGHT}}\n[data-theme="dark"]{${DARK}}\n`;

const result = (css: string) => audit(resolveCss(css));
const themesOf = (css: string) => result(css).coverage.map((c) => c.theme);
const collisions = (css: string) => result(css).findings.filter((f) => f.rule === "collision");
const key = (css: string) => {
  const r = result(css);
  return {
    themes: r.coverage.map((c) => c.theme),
    findings: r.findings.map((f) => `${f.rule}|${f.theme}|${f.tokens.join(",")}`).sort(),
  };
};
// Parity is judged without `dead-token`: plugin-theme tokens are exempt from
// it by design (their consumers are daisyUI's generated utilities), the one
// finding the plain twin legitimately still carries.
const keyLive = (css: string) => {
  const k = key(css);
  return { ...k, findings: k.findings.filter((f) => !f.startsWith("dead-token|")) };
};

describe("the d1 reproduction", () => {
  it("reports the dark collision, lists dark, and exits 1", () => {
    const found = collisions(TWIN_PLUGIN);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("dark");
    expect(themesOf(TWIN_PLUGIN)).toContain("dark");
    const r = run(writeSheet(TWIN_PLUGIN));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("collision (1)");
    expect(r.stdout).toContain('in theme "dark"');
    expect(r.stdout).toMatch(/coverage \(3 themes, 3 base tokens\)/);
  });
});

describe("twin parity with the hand-written spelling", () => {
  it("yields the same finding rules, tokens, themes and theme labels", () => {
    const plain = keyLive(TWIN_PLAIN);
    expect(plain.findings).toEqual(["collision|dark|--color-base-100,--color-base-content"]);
    expect(keyLive(TWIN_PLUGIN)).toEqual(plain);
    expect(key(TWIN_PLAIN).findings.filter((f) => f.startsWith("dead-token|"))).toHaveLength(3);
    expect(key(TWIN_PLUGIN).findings.filter((f) => f.startsWith("dead-token|"))).toHaveLength(0);
  });

  it("a block named light never lands its collision in theme dark (wrong-label falsifier)", () => {
    const swapped =
      plugin(`name:"dark";default:true;${LIGHT}`) + plugin(`name:"light";${DARK}`);
    const found = collisions(swapped);
    expect(found).toHaveLength(1);
    expect(found[0]?.theme).toBe("light");
  });
});

describe("the name option", () => {
  const sheetOf = (nameDecl: string) =>
    `:root{${LIGHT}}\n` + plugin(`${nameDecl}${DARK}`);

  it("reads double-quoted, single-quoted and bare names alike", () => {
    for (const decl of ['name:"dark";', "name:'dark';", "name:dark;"]) {
      const css = sheetOf(decl);
      expect(themesOf(css), decl).toEqual(["root", "dark"]);
      expect(collisions(css)[0]?.theme, decl).toBe("dark");
    }
  });

  it("an absent name is the theme custom-theme", () => {
    expect(themesOf(sheetOf(""))).toEqual(["root", "custom-theme"]);
  });

  it("a block with no --* declaration produces no scope", () => {
    const css = `:root{${LIGHT}}\n` + plugin('name:"dark";default:true;color-scheme:dark;');
    expect(parseStylesheet(css).scopes.map((s) => s.kind)).toEqual(["root"]);
    expect(themesOf(css)).toEqual(["root"]);
  });

  it("pins the casing: a name keeps its case, and takes the dark view case-insensitively", () => {
    const css = sheetOf('name:"Dark";');
    expect(themesOf(css)).toEqual(["root", "Dark"]);
    // the dark-view rule is case-insensitive on the theme name (lightDarkArm)
    const lightDark = `:root{--a:light-dark(#ffffff,#112233);--b:light-dark(#ffffff,#112233);--c:#445566}\n`;
    const dark = result(lightDark + plugin('name:"Dark";--c:#445566;'));
    expect(dark.findings.some((f) => f.rule === "collision" && f.theme === "Dark")).toBe(false);
    const named = parseStylesheet(plugin('name:dark;--x:#111111;')).scopes;
    expect(named.map((s) => s.theme)).toEqual(["dark"]);
  });
});

describe("default: true", () => {
  it("feeds the base at the lowest rank, whatever the source order", () => {
    const plug = plugin('name:"light";default:true;--color-primary:blue;--only-plugin:#123456;');
    const rootLater = `${plug}:root{--color-primary:red}\n`;
    const rootEarlier = `:root{--color-primary:red}\n${plug}`;
    for (const css of [rootLater, rootEarlier]) {
      const r = resolveCss(css);
      expect(r.token("--color-primary", "root")?.declaredValue).toBe("red");
      expect(r.token("--only-plugin", "root")?.declaredValue).toBe("#123456");
    }
  });

  it("without default: true the block does not touch the base", () => {
    const r = resolveCss(plugin('name:"dark";--only-plugin:#123456;'));
    expect(r.token("--only-plugin", "root")).toBeUndefined();
    expect(r.token("--only-plugin", "dark")?.declaredValue).toBe("#123456");
  });
});

describe("prefersdark: true", () => {
  it("is not read as a second scope: one palette, audited under its name", () => {
    const css = `:root{${LIGHT}}\n` + plugin(`name:"dark";prefersdark:true;${DARK}`);
    expect(themesOf(css)).toEqual(["root", "dark"]);
    expect(collisions(css)).toHaveLength(1);
    const named = `:root{${LIGHT}}\n` + plugin(`name:"midnight";prefersdark:true;${DARK}`);
    // never double-counted as a second (media-dark) theme beside its own name
    expect(themesOf(named)).toEqual(["root", "midnight"]);
  });
});

describe("other @plugin forms stay unread", () => {
  it("produce no scope and no refusal", () => {
    const css = [
      '@plugin "daisyui" { themes: light --default, dark --prefersdark; }',
      '@plugin "./x.js" { --color-a: #111111; --color-b: #111111; }',
      '@plugin "daisyui/theme/extra" { name: "dark"; --color-a: #111111; }',
      "@plugin 'daisyui/themes' { name: dark; --color-a: #111111; }",
      '@plugin "daisyui/theme";',
      `:root{${LIGHT}}`,
    ].join("\n");
    expect(parseStylesheet(css).scopes.map((s) => s.kind)).toEqual(["root"]);
    expect(themesOf(css)).toEqual(["root"]);
    expect(run(writeSheet(css)).stderr).toBe("");
  });

  it("the vendored application.tailwind.css report is unchanged (22 findings)", () => {
    const r = run("tests/fixtures/application.tailwind.css");
    expect(r.stdout).toContain("22 findings:");
  });
});

describe("dead-token", () => {
  it("never reports a plugin-theme token, still reports a plain :root one", () => {
    const css =
      `:root{--plain-dead:#112233}\n` +
      plugin('name:"dark";default:true;--plugin-token:#445566;') +
      plugin('name:"night";--other-plugin-token:#778899;');
    const dead = result(css).findings.filter((f) => f.rule === "dead-token");
    expect(dead.flatMap((f) => f.tokens)).toEqual(["--plain-dead"]);
  });
});

describe("a block named after a built-in theme may write only some tokens", () => {
  const css =
    `:root{${LIGHT}--color-secondary:#8b5cf6;--color-accent:#14b8a6;--color-accent-content:#042f2e}\n` +
    plugin('name:"dark";--color-primary:#ff0000;--color-accent:#00ff00;');

  it("asserts no inheritance from :root: coverage lists nothing inherited", () => {
    const dark = result(css).coverage.find((c) => c.theme === "dark");
    expect(dark?.inherited).toEqual([]);
    expect(dark?.plugin).toBe(true);
    const cov = run(writeSheet(css)).stdout;
    expect(cov).toContain("dark: daisyUI plugin theme");
    expect(cov).toContain("not inherited from :root");
    expect(cov).not.toContain("[inherited]");
  });

  it("raises no family-consistency finding for the unwritten family members", () => {
    expect(result(css).findings.filter((f) => f.rule === "family-consistency")).toEqual([]);
  });

  it("control: the same partial block hand-written as [data-theme=dark] is still judged", () => {
    const plain =
      `:root{${LIGHT}--color-secondary:#8b5cf6;--color-accent:#14b8a6;--color-accent-content:#042f2e}\n` +
      `[data-theme="dark"]{--color-primary:#ff0000;--color-accent:#00ff00;}\n`;
    const dark = result(plain).coverage.find((c) => c.theme === "dark");
    expect(dark?.inherited.length).toBeGreaterThan(0);
    expect(dark?.plugin).toBeUndefined();
    expect(result(plain).findings.some((f) => f.rule === "family-consistency")).toBe(true);
  });

  it("a same-named hand-written block makes the theme the sheet's own reading again", () => {
    const mixed = `${css}[data-theme="dark"]{--color-secondary:#abcdef}\n`;
    expect(result(mixed).coverage.find((c) => c.theme === "dark")?.plugin).toBeUndefined();
  });
});
