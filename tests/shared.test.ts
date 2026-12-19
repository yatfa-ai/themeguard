import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseConfigDocument } from "../src/config.js";
import { expectReportKeyOrder } from "./report-keys.js";
import { run } from "./run.js";

/**
 * The `shared` config key: sheets a layout co-loads beside the audited one
 * (no `@import` between them) are read-only context — their declarations
 * resolve the entry's references, and no finding whose every site lies in them
 * is reported in the entry's run. `consumers` directories also read `.css`.
 */

const Y = `:root {
  --ink: #111111;
  --ink2: #333333;
  --ink3: #555555;
  --paper: #ffffff;
}
[data-theme="dark"] {
  --ink: #eeeeee;
  --ink2: #cccccc;
  --ink3: #aaaaaa;
  --paper: #000000;
  --dark-only: #123456;
}
`;
const UI = `:root { --accent: #3366ff; --unused-ui: #ff00ff; }\n`;
const TRUST = `.hero { color: var(--ink); background: var(--paper); border-color: var(--accent); }
.note { color: var(--ink2); }
`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function site(config: string | undefined, extra: Record<string, string> = {}): { dir: string; page: string } {
  const dir = mkdtempSync(join(tmpdir(), "themeguard-shared-"));
  roots.push(dir);
  const files: Record<string, string> = {
    "public_site/y.css": Y,
    "public_site/ui.css": UI,
    "public_site/pages/trust.css": TRUST,
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text, "utf8");
  }
  if (config !== undefined) writeFileSync(join(dir, "themeguard.config.json"), config, "utf8");
  return { dir, page: join(dir, "public_site/pages/trust.css") };
}

const cfg = (value: Record<string, unknown>): string => JSON.stringify(value);
const SHARED = cfg({ shared: ["public_site/y.css", "public_site/ui.css"] });

const json = (path: string) => JSON.parse(run(path, "--json").out[0] as string);
type F = { rule: string; tokens: string[]; sites?: { origin?: string }[] };

describe("shared: context for an entry's references", () => {
  it("reports the entry's references unresolved without the key (the false findings)", () => {
    const { page } = site(undefined);
    const report = json(page);
    // --ink, --paper, --accent and --ink2 are all declared in the sheets the layout links beside it.
    expect(report.countsByRule["unresolved-reference"]).toBe(4);
    expect(report.shared).toBeUndefined();
  });

  it("resolves them through the shared sheets and prints no finding sited in them", () => {
    const { page } = site(SHARED);
    const r = run(page);
    expect(r.stdout).toContain("unresolved-reference (0)");
    expect(r.code).toBe(0);
    const report = json(page);
    expect(report.findings).toEqual([]);
    // y.css's and ui.css's own dead tokens (--dark-only, --unused-ui, --ink3) are not findings here.
    expect(r.stdout).toContain("dead-token (0)");
    expect(r.stdout).not.toContain("is declared at");
  });

  it("still reports a genuine typo in the entry — exactly that one", () => {
    const { page } = site(SHARED, {
      "public_site/pages/trust.css": TRUST + ".x { color: var(--typo); }\n",
    });
    const report = json(page);
    expect(report.countsByRule["unresolved-reference"]).toBe(1);
    const findings = report.findings as F[];
    expect(findings.map((f) => f.tokens)).toEqual([["--typo"]]);
  });

  it("keeps a finding with a site in the entry even when another site lies in a shared sheet", () => {
    // --ink4 (entry) repeats --ink3's (shared) colour: one collision, one site in each file.
    const { page } = site(SHARED, {
      "public_site/pages/trust.css": TRUST + ":root { --ink4: #555555; }\n.y { color: var(--ink4); }\n",
    });
    const findings = json(page).findings as F[];
    const collision = findings.filter((f) => f.rule === "collision");
    expect(collision).toHaveLength(1);
    expect(collision[0]?.tokens.sort()).toEqual(["--ink3", "--ink4"]);
    const origins = (collision[0]?.sites ?? []).map((s) => s.origin);
    expect(origins).toContain(undefined);
    expect(origins.some((o) => o !== undefined)).toBe(true);
    // Nothing else leaks: every kept finding has at least one site in the entry.
    for (const f of findings) expect((f.sites ?? []).some((s) => s.origin === undefined)).toBe(true);
  });

  it("resolves a shared dark-only token in the dark view and leaves the base view unresolved", () => {
    const entry = ":root { --mine: var(--dark-only); }\n.x { color: var(--mine); }\n";
    const { page } = site(SHARED, { "public_site/pages/trust.css": entry });
    type Partial = F & { evidence: { unresolvedInThemes: string[]; declaredInThemes: string[] } };
    const partial = (json(page).findings as Partial[]).filter((f) => f.rule === "theme-partial-token");
    // The control: the same dark block written in the entry file itself.
    const control = site(undefined, {
      "public_site/pages/trust.css": `[data-theme="dark"] { --dark-only: #123456; }\n${entry}`,
    });
    const controlPartial = (json(control.page).findings as Partial[]).filter((f) => f.rule === "theme-partial-token");
    expect(controlPartial).toHaveLength(1);
    expect(partial).toHaveLength(1);
    expect(partial[0]?.tokens).toEqual(["--dark-only"]);
    // Same facts as the control, bar the declaring line (a per-file number).
    expect({ ...partial[0]?.evidence, declaredLines: [] }).toEqual({ ...controlPartial[0]?.evidence, declaredLines: [] });
    expect(partial[0]?.evidence.declaredInThemes).toEqual(["dark"]);
    // Not flattened into the base: the base view still lacks it, and it is not "unresolved anywhere".
    expect(partial[0]?.evidence.unresolvedInThemes).not.toContain("dark");
    expect((json(page).findings as F[]).some((f) => f.rule === "unresolved-reference")).toBe(false);
  });

  it("is byte-identical to no key when the only shared file is the audited one", () => {
    const y = join(site(undefined).dir, "public_site/y.css");
    const a = site(undefined);
    const b = site(cfg({ shared: ["public_site/y.css"] }));
    const plain = run(join(a.dir, "public_site/y.css"));
    const self = run(join(b.dir, "public_site/y.css"));
    expect(self.stdout.split(b.dir).join("")).toBe(plain.stdout.split(a.dir).join(""));
    expect(self.code).toBe(plain.code);
    expect(JSON.parse(run(join(b.dir, "public_site/y.css"), "--json").out[0] as string).shared).toBeUndefined();
    void y;
  });

  it("reads a shared directory's *.css, honouring exclude, and skips the audited file", () => {
    const { page } = site(cfg({ shared: ["public_site"], exclude: ["public_site/pages", "public_site/ui.css"] }));
    // ui.css is excluded: --accent is no longer declared, the other shared sheet is read.
    const report = json(page);
    expect(report.shared.files.map((f: { path: string }) => f.path)).toEqual(["public_site/y.css"]);
    expect((report.findings as F[]).map((f) => f.tokens)).toEqual([["--accent"]]);
  });
});

describe("shared: composition", () => {
  it("follows a shared sheet's own @import and cites nothing from it", () => {
    const { page } = site(cfg({ shared: ["public_site/y.css"] }), {
      "public_site/y.css": `@import "./base.css";\n${Y}`,
      "public_site/base.css": ":root { --accent: #3366ff; --base-unused: #0f0f0f; }\n",
    });
    const report = json(page);
    expect(report.countsByRule["unresolved-reference"]).toBe(0);
    expect(report.findings).toEqual([]);
    expect(report.shared.files).toEqual([{ path: "public_site/y.css", names: 7 }]);
  });

  it("treats a file the entry itself @imports as its own content, not context", () => {
    const { page } = site(cfg({ shared: ["public_site/y.css", "public_site/ui.css"] }), {
      "public_site/pages/trust.css": `@import "../ui.css";\n${TRUST}`,
    });
    const report = json(page);
    expect(report.shared.files.map((f: { path: string }) => f.path)).toEqual(["public_site/y.css"]);
    // ui.css is read through the entry's own closure: its unused token is the entry's finding.
    expect((report.findings as F[]).map((f) => f.tokens)).toEqual([["--unused-ui"]]);
  });
});

describe("shared: validation", () => {
  const bad: [string, unknown, string][] = [
    ["a string", "public_site/y.css", `"shared" must be an array`],
    ["a non-string element", [1], `element 1 of "shared"`],
    ["a blank element", [""], `element 1 of "shared"`],
    ["a missing path", ["missing.css"], `element 1 of "shared": "missing.css" does not exist`],
    ["a directory with no *.css", ["empty"], `element 1 of "shared": "empty" holds no *.css file`],
  ];
  for (const [name, value, message] of bad) {
    it(`exits 2 naming the problem for ${name}, with no report`, () => {
      const { page } = site(cfg({ shared: value }), { "empty/readme.txt": "x" });
      const r = run(page);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(message);
      expect(r.stdout).toBe("");
    });
  }

  it("wraps a nested config's own refusal in the element clause when a directory walk meets one", () => {
    const { dir, page } = site(cfg({ shared: ["sheets"] }), {
      "sheets/a.css": ":root { --ink: #111111; }\n",
      "sheets/sub/themeguard.config.json": "{",
    });
    const r = run(page);
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    // The walk is stylesheet discovery, which reads each nested config a
    // walked directory holds; the ConfigError that read throws is wrapped
    // with the element clause and the outer config's path like any other
    // walk failure, never re-thrown bare.
    expect(r.stderr).toContain(
      `invalid themeguard.config.json at ${join(dir, "themeguard.config.json")} — element 1 of "shared": "sheets" could not be read — invalid themeguard.config.json at ${join(dir, "sheets", "sub", "themeguard.config.json")} — not valid JSON`,
    );
  });

  it("parses an absent key as undefined and an empty array as present", () => {
    expect(parseConfigDocument("{}", "c.json").shared).toBeUndefined();
    expect(parseConfigDocument(`{"shared": []}`, "c.json").shared).toEqual([]);
  });
});

describe("shared: the report", () => {
  it("prints a counted section after coverage, sheets sorted, and --json carries the same facts", () => {
    const { page } = site(cfg({ shared: ["public_site/ui.css", "public_site/y.css"] }));
    const r = run(page);
    const at = (needle: string) => r.stdout.indexOf(needle);
    expect(at("shared (2 sheets, 7 distinct names declared)")).toBeGreaterThan(at("coverage ("));
    expect(at("shared (")).toBeLessThan(at("unread-colors ("));
    expect(at("  public_site/ui.css: contributed 2 declared names")).toBeLessThan(
      at("  public_site/y.css: contributed 5 declared names"),
    );
    const report = json(page);
    expect(report.shared).toEqual({
      files: [
        { path: "public_site/ui.css", names: 2 },
        { path: "public_site/y.css", names: 5 },
      ],
      names: 7,
    });
  });

  it("has no shared section or key without the config key — key order unchanged", () => {
    const { page } = site(undefined);
    const r = run(page);
    expect(r.stdout).not.toContain("shared (");
    expectReportKeyOrder(JSON.parse(run(page, "--json").out[0] as string));
  });
});

describe("consumers: a directory walk reads .css", () => {
  it("credits a shared sheet's dead tokens from a directory of page sheets without naming them", () => {
    const y = (config: string | undefined) => {
      const { dir } = site(config);
      return join(dir, "public_site/y.css");
    };
    const before = json(y(undefined));
    const after = json(y(cfg({ consumers: ["public_site/pages"] })));
    const dead = (r: { findings: F[] }) => r.findings.filter((f) => f.rule === "dead-token").length;
    expect(dead(before)).toBeGreaterThan(dead(after));
    expect(after.consumers.files.map((f: { path: string }) => f.path)).toEqual(["public_site/pages/trust.css"]);
  });
});
