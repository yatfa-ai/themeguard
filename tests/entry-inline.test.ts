import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { run } from "./run.js";
import { expectReportKeyOrder } from "./report-keys.js";

/**
 * The named host entry's OWN inline surfaces, credited zero-config: `themeguard
 * page.html` audits the CSS inside the page's `<style>` blocks, and the page's
 * `style="--x: …"` attributes and `setProperty` calls sit outside those bodies
 * — so a page that establishes its own tokens reported false
 * `unresolved-reference` findings unless the user added a config `inline` key
 * naming the very file they had just passed. The loader keeps the entry's raw
 * text aside before the extraction blanks it and credits it with the same two
 * anchors the `inline` key credits (`src/load.ts`, via `inlineStyleNames`).
 * Entry frame only: a host reached by `@import` is context, never the subject,
 * so its setters stay invisible exactly as they always were.
 */

const SETTER_PAGE = `<!doctype html>
<html>
<head>
<style>
  .panel { color: var(--ink); }
  .grid { grid-template-columns: repeat(var(--cols), 1fr); }
</style>
<script>
  document.documentElement.style.setProperty('--ink', 'oklch(0.2 0 0)');
</script>
</head>
<body>
<footer class="grid" style="--cols: 3">x</footer>
</body>
</html>
`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A fresh directory holding `name` (and `config` beside it when given). */
function host(name: string, text: string, config?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "themeguard-entry-inline-"));
  roots.push(dir);
  writeFileSync(join(dir, name), text, "utf8");
  if (config !== undefined) writeFileSync(join(dir, "themeguard.config.json"), config, "utf8");
  return join(dir, name);
}

const json = (path: string) => JSON.parse(run(path, "--json").out[0] as string);

describe("entry inline: the planted no-config page", () => {
  it("credits its own tokens: 0 unresolved-reference and exit 0", () => {
    const page = host("page.html", SETTER_PAGE);
    const r = run(page);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("unresolved-reference (0)");
    expect(r.stdout).toContain("No findings.");
    // The false findings are gone — the credit is the mechanism.
    expect(r.stdout).not.toContain("[unresolved-reference] --cols");
    expect(r.stdout).not.toContain("[unresolved-reference] --ink");
  });

  it("prints the counted inline section, listing the entry path exactly the way the header names it", () => {
    const page = host("page.html", SETTER_PAGE);
    const r = run(page);
    const at = (needle: string) => r.stdout.indexOf(needle);
    expect(at("inline (1 file, 2 distinct names credited)")).toBeGreaterThan(at("coverage ("));
    expect(at("inline (")).toBeLessThan(at("unread-colors ("));
    // The row spells the entry the way the header spells it, so a reader who
    // sees --cols dropped from the findings can see why.
    expect(r.stdout).toContain(`  ${page}: credited 2 names`);
  });

  it("carries the additive --json inline key, shaped like the config key's own", () => {
    const page = host("page.html", SETTER_PAGE);
    const report = json(page);
    expect(report.inline).toEqual({
      files: [{ path: page, names: ["--cols", "--ink"] }],
      names: ["--cols", "--ink"],
    });
    // The key is appended last; no existing key moved.
    expect(Object.keys(report).at(-1)).toBe("inline");
  });
});

describe("entry inline: what prints no section and what stays byte-identical", () => {
  it("a CSS entry prints no inline section (a stylesheet's own text is its own surface)", () => {
    const css = host("plain.css", ".x { color: var(--ghost); }\n");
    const r = run(css);
    expect(r.stdout).not.toContain("\ninline (");
    expect(json(css).inline).toBeUndefined();
    expectReportKeyOrder(json(css));
  });

  it("a host entry whose markup carries no setters prints no section, byte-identical", () => {
    const page = host("noset.html", "<style>\n.x { color: var(--ghost); }\n</style>\n<p>hi</p>\n");
    const r = run(page);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (1)");
    expect(r.stdout).toContain("[unresolved-reference] --ghost");
    expect(r.stdout).not.toContain("\ninline (");
    const report = json(page);
    expect(report.inline).toBeUndefined();
    expectReportKeyOrder(report);
  });

  it("a host run whose unset variable the markup does not establish still reports it", () => {
    const page = host(
      "unset.html",
      SETTER_PAGE.replace('<footer class="grid" style="--cols: 3">x</footer>', ""),
    );
    const r = run(page);
    // --ink is credited (the setter survives), the stylesheet's var(--cols) is
    // established nowhere, so it stays a finding — the audit is byte-identical
    // to what it was before the credit existed.
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (1)");
    expect(r.stdout).toContain("[unresolved-reference] --cols");
    expect(r.stdout).not.toContain("[unresolved-reference] --ink");
  });
});

describe("entry inline: the anchor contract holds on the entry path", () => {
  it("a use attribute — var(--x) without the colon — credits nothing", () => {
    const page = host(
      "use.html",
      "<style>.x { color: var(--acc2); }</style>\n<i style=\"border-color: var(--acc2)\"></i>\n",
    );
    const r = run(page);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (1)");
    expect(r.stdout).toContain("[unresolved-reference] --acc2");
    expect(r.stdout).not.toContain("\ninline (");
  });

  it("data-style and a setProperty variable first argument credit nothing", () => {
    const page = host(
      "anchors.html",
      "<style>.x { color: var(--acc2); color: var(--acc3); }</style>\n" +
        "<i data-style=\"--acc2: 1\"></i>\n" +
        "<script>t.style.setProperty(name, '1px');</script>\n",
    );
    const r = run(page);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (2)");
    expect(r.stdout).not.toContain("\ninline (");
  });

  it("a literal --named first argument and a style attribute declaration credit", () => {
    const page = host(
      "anchors-yes.html",
      "<style>.x { color: var(--acc2); color: var(--acc3); }</style>\n" +
        "<i style=\"--acc2: 1\"></i>\n" +
        "<script>t.style.setProperty('--acc3', '1px');</script>\n",
    );
    const r = run(page);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("unresolved-reference (0)");
    expect(json(page).inline.names).toEqual(["--acc2", "--acc3"]);
  });
});

describe("entry inline: sheet-wins and the value analyses", () => {
  it("a page whose <style> declares the name too audits byte-identically to the same page without the setters", () => {
    const withSetters = host(
      "declared.html",
      "<style>\n  :root { --cols: #ffffff; --other: #ffffff; }\n  .panel { color: var(--cols); color: var(--other); }\n</style>\n" +
        "<footer style=\"--cols: 3\">x</footer>\n" +
        "<script>t.style.setProperty('--ink','oklch(0.2 0 0)');</script>\n",
    );
    const without = host(
      "declared-plain.html",
      "<style>\n  :root { --cols: #ffffff; --other: #ffffff; }\n  .panel { color: var(--cols); color: var(--other); }\n</style>\n",
    );
    const a = json(withSetters);
    const b = json(without);
    // Findings and every rule count are byte-identical: the declared value is
    // the one the cascade judged — the opaque credit shadowed nothing, and a
    // credited name joined no collision group, no coverage row, no unread row.
    expect(JSON.stringify(a.findings)).toBe(JSON.stringify(b.findings));
    expect(a.countsByRule).toEqual(b.countsByRule);
    expect(a.coverage).toEqual(b.coverage);
    expect(a.unreadColors).toEqual(b.unreadColors);
    // The credit is disclosed, and minted no token row of its own.
    expect(a.inline.names).toEqual(["--cols", "--ink"]);
    expect(
      a.findings.some((f: { tokens: string[] }) => f.tokens.includes("--ink")),
    ).toBe(false);
  });
});

describe("entry inline: the host extensions and overlays", () => {
  it("credits .vue and .htm entries identically", () => {
    for (const ext of ["vue", "htm"] as const) {
      const page = host(
        `page.${ext}`,
        ext === "vue"
          ? "<template>\n  <footer class=\"grid\" style=\"--cols: 3\">x</footer>\n</template>\n<script>\ndocument.documentElement.style.setProperty('--ink', 'oklch(0.2 0 0)');\n</script>\n<style>\n  .panel { color: var(--ink); }\n  .grid { grid-template-columns: repeat(var(--cols), 1fr); }\n</style>\n"
          : "<style>.panel { color: var(--ink); }</style>\n<i style=\"--ink: red\"></i>\n",
      );
      const r = run(page);
      expect(r.code, ext).toBe(0);
      expect(r.stdout, ext).toContain("unresolved-reference (0)");
      expect(r.stdout, ext).toContain("\ninline (");
    }
  });

  it("credits through a media-conditioned block: the read is the raw text, not the blanked one", () => {
    const page = host(
      "media.html",
      "<style media=\"(prefers-color-scheme: dark)\">\n  .panel { color: var(--ink); }\n</style>\n" +
        "<script>document.documentElement.style.setProperty('--ink','oklch(0.2 0 0)');</script>\n",
    );
    const r = run(page);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("unresolved-reference (0)");
    expect(r.stdout).toContain("\ninline (");
    expect(json(page).inline.names).toEqual(["--ink"]);
  });
});

describe("entry inline: the entry-frame fence", () => {
  it("a host reached by @import is not credited — its setter's false finding persists", () => {
    const dir = mkdtempSync(join(tmpdir(), "themeguard-entry-fence-"));
    roots.push(dir);
    writeFileSync(
      join(dir, "host.html"),
      "<template><i/></template>\n<style>\n.g { color: #fff; }\n</style>\n<footer class=\"g\" style=\"--cols: 3\">x</footer>\n",
      "utf8",
    );
    writeFileSync(join(dir, "entry.css"), '@import "./host.html";\n.x { color: var(--cols); }\n', "utf8");
    const r = run(join(dir, "entry.css"));
    // The imported host's own setter stays invisible: the entry frame is the
    // credit's only scope, the same convention the `inline` key holds.
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("unresolved-reference (1)");
    expect(r.stdout).toContain("[unresolved-reference] --cols");
    expect(r.stdout).not.toContain("\ninline (");
  });
});

describe("entry inline: the framework spellings, zero-config and through the config key", () => {
  const FILES: [string, string, string][] = [
    ["S.svelte", `<div style:--ink={c} class="a">hi</div>\n<style>\n.a { color: var(--ink); }\n</style>\n`, "--ink"],
    ["V.vue", `<template><div :style="[{ '--tone': tone }]" class="b">x</div></template>\n<style>\n.b { color: var(--tone); }\n</style>\n`, "--tone"],
    ["A.astro", `<div class="c">x</div>\n<style define:vars={{ ink }}>\n.c { color: var(--ink); }\n</style>\n`, "--ink"],
  ];
  for (const [name, text, token] of FILES) {
    it(`${name}: the entry credit and the config element agree, one row`, () => {
      const zero = host(name, text);
      const r = run(zero);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("unresolved-reference (0)");
      expect(json(zero).inline.names).toEqual([token]);
      const configured = host(name, text, JSON.stringify({ inline: [name] }));
      const report = json(configured);
      expect(report.inline.files).toHaveLength(1);
      expect(report.inline.names).toEqual([token]);
    });
  }

  it("an Astro host whose define:vars is non-literal still reports the reference", () => {
    const page = host("N.astro", `<style define:vars={vars}>\n.c { color: var(--ink); }\n</style>\n`);
    const r = run(page);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("[unresolved-reference] --ink");
    expect(json(page).inline).toBeUndefined();
  });
});
