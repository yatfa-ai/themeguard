import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseConfigDocument } from "../src/config.js";
import { expectReportKeyOrder } from "./report-keys.js";
import { run } from "./run.js";

/**
 * The `consumers` config key (YATFA-21361): files outside the stylesheet whose
 * `var(--name` uses count as uses for `dead-token` — and for no other rule.
 */

const TOKENS = [
  "background",
  "foreground",
  "card",
  "primary",
  "secondary",
  "muted",
  "accent",
  "border",
  "ring",
];

// Stock shadcn globals: every token declared, only @apply consumers.
const GLOBALS = `@tailwind base;
@layer base {
  :root {
${TOKENS.map((t, i) => `    --${t}: ${i * 20} 10% ${30 + i}%;`).join("\n")}
  }
  * { @apply border-border; }
  body { @apply bg-background text-foreground; }
}
`;

const TAILWIND_CONFIG = `module.exports = {
  theme: { extend: { colors: {
${TOKENS.map((t) => `    ${t}: "hsl(var(--${t}))",`).join("\n")}
  } } },
};
`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A project dir with globals.css, a config and any extra files; returns the css path. */
function project(
  config: string | undefined,
  files: Record<string, string> = {},
  css = GLOBALS,
): { css: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "themeguard-consumers-"));
  roots.push(dir);
  writeFileSync(join(dir, "globals.css"), css, "utf8");
  if (config !== undefined) writeFileSync(join(dir, "themeguard.config.json"), config, "utf8");
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text, "utf8");
  }
  return { css: join(dir, "globals.css"), dir };
}

const cfg = (consumers: unknown): string => JSON.stringify({ consumers });

describe("consumers: crediting dead-token", () => {
  it("is dead-token (9) without the key and dead-token (0) with the config file named", () => {
    const without = project(undefined, { "tailwind.config.js": TAILWIND_CONFIG });
    const a = run(without.css);
    expect(a.stdout).toContain("dead-token (9)");
    expect(a.code).toBe(1);
    expect(a.stdout).not.toContain("consumers (");

    const withKey = project(cfg(["tailwind.config.js"]), { "tailwind.config.js": TAILWIND_CONFIG });
    const b = run(withKey.css);
    expect(b.stdout).toContain("dead-token (0)");
    expect(b.code).toBe(0);
  });

  it("does not special-case the filename", () => {
    const p = project(cfg(["theme-colors.cjs"]), { "theme-colors.cjs": TAILWIND_CONFIG });
    expect(run(p.css).stdout).toContain("dead-token (0)");
  });

  it("still reports a declared token no consumer names", () => {
    const css = GLOBALS.replace("--ring:", "--unused: 1 2% 3%;\n    --ring:");
    const p = project(cfg(["tailwind.config.js"]), { "tailwind.config.js": TAILWIND_CONFIG }, css);
    const r = run(p.css);
    expect(r.stdout).toContain("dead-token (1)");
    expect(r.stdout).toContain("--unused is declared");
  });

  it("credits only var(--x uses: a bare string, a comment and a declaration do not", () => {
    const consumer = [
      `const a = "--background";`,
      `/* --card */`,
      `const b = { "--muted": "1 2% 3%" }; /* --muted: 4 5% 6%; */`,
      `const css = ".x { --accent: red }";`,
      `const ok = "hsl(var( --primary , var(--secondary)))";`,
    ].join("\n");
    const p = project(cfg(["c.js"]), { "c.js": consumer });
    const r = run(p.css, "--json");
    const report = JSON.parse(r.out[0] as string);
    expect(report.consumers.creditedTokens).toEqual(["--primary", "--secondary"]);
    const dead = report.findings.filter((f: { rule: string }) => f.rule === "dead-token");
    expect(dead.map((f: { tokens: string[] }) => f.tokens[0]).sort()).toEqual(
      TOKENS.filter((t) => !["primary", "secondary"].includes(t)).map((t) => `--${t}`).sort(),
    );
  });

  it("feeds dead-token only: a consumer naming --typo moves no other rule's count", () => {
    const css = `:root { --a: #123456; --b: var(--missing); --c: var(--d); --d: var(--c); }
.x { color: var(--a); background: var(--b); }`;
    const base = run(project(undefined, {}, css).css, "--json");
    const withTypo = run(
      project(cfg(["c.js"]), { "c.js": 'x = "var(--typo)"; y = "var(--a)"' }, css).css,
      "--json",
    );
    const a = JSON.parse(base.out[0] as string);
    const b = JSON.parse(withTypo.out[0] as string);
    for (const rule of ["unresolved-reference", "theme-partial-token", "cycle-reference"]) {
      expect(b.countsByRule[rule]).toBe(a.countsByRule[rule]);
    }
    expect(b.countsByRule["unresolved-reference"]).toBe(1);
  });
});

describe("consumers: validation", () => {
  const bad: [string, unknown, string][] = [
    ["a string", "a.js", `"consumers" must be an array`],
    ["a non-string element", [1], `element 1 of "consumers"`],
    ["a blank element", [""], `element 1 of "consumers"`],
    ["a missing path", ["missing.js"], `element 1 of "consumers": "missing.js" does not exist`],
  ];
  for (const [name, value, message] of bad) {
    it(`exits 2 naming the problem for ${name}, with no report`, () => {
      const p = project(cfg(value), { "a.js": "" });
      const r = run(p.css);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(message);
      expect(r.stdout).toBe("");
    });
  }

  it("exits 2 naming the element for an unreadable path", () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const p = project(cfg(["ok.js", "locked.js"]), { "ok.js": "", "locked.js": "var(--a)" });
    chmodSync(join(p.dir, "locked.js"), 0o000);
    const r = run(p.css);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`element 2 of "consumers": "locked.js"`);
    expect(r.stdout).toBe("");
  });

  it("names the key in the unknown-key sentence", () => {
    expect(() => parseConfigDocument(`{"nope": 1}`, "c.json")).toThrow(/"themeAttributes", "consumers" or "exclude"/);
  });

  it("parses an absent key as undefined and an empty array as present", () => {
    expect(parseConfigDocument("{}", "c.json").consumers).toBeUndefined();
    expect(parseConfigDocument(`{"consumers": []}`, "c.json").consumers).toEqual([]);
  });
});

describe("consumers: directories", () => {
  it("reads nested .tsx, ignores node_modules, dot-directories and a symlinked directory", () => {
    const p = project(cfg(["src"]), {
      "src/ui/deep/button.tsx": "x = 'var(--primary)'",
      "src/notes.txt": "var(--ring)",
      "src/node_modules/pkg/index.js": "var(--card)",
      "src/.hidden/a.js": "var(--border)",
      "elsewhere/linked.js": "var(--accent)",
    });
    symlinkSync(join(p.dir, "elsewhere"), join(p.dir, "src", "link"));
    const report = JSON.parse(run(p.css, "--json").out[0] as string);
    expect(report.consumers.files.map((f: { path: string }) => f.path)).toEqual([
      "src/ui/deep/button.tsx",
    ]);
    expect(report.consumers.creditedTokens).toEqual(["--primary"]);
  });
});

describe("consumers: the report", () => {
  it("prints the section after coverage, files sorted, and --json carries the same facts", () => {
    const p = project(cfg(["z.js", "a.js"]), {
      "a.js": 'a = "var(--background) var(--nope)"',
      "z.js": 'z = "var(--background) var(--card)"',
    });
    const r = run(p.css);
    const at = (needle: string) => r.stdout.indexOf(needle);
    expect(at("consumers (2 files, 3 distinct names, 2 tokens credited)")).toBeGreaterThan(at("coverage ("));
    expect(at("consumers (")).toBeLessThan(at("unread-colors ("));
    expect(at("  a.js: 2 distinct names, credited 1")).toBeLessThan(at("  z.js: 2 distinct names, credited 2"));

    const json = JSON.parse(run(p.css, "--json").out[0] as string);
    expect(json.consumers).toEqual({
      files: [
        { path: "a.js", names: 2, credited: 1 },
        { path: "z.js", names: 2, credited: 2 },
      ],
      names: 3,
      credited: 2,
      creditedTokens: ["--background", "--card"],
    });
    expect(Object.keys(json).at(-1)).toBe("consumers");
  });

  it("leaves the report, --json key order and exit code untouched without the key", () => {
    const p = project(undefined);
    const text = run(p.css);
    expect(text.stdout).not.toContain("\nconsumers (");
    const json = JSON.parse(run(p.css, "--json").out[0] as string);
    expectReportKeyOrder(json);
    expect(run(p.css, "--github").stdout).not.toContain("consumers (");
  });
});
