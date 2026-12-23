import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXIT_ERROR, EXIT_FINDINGS, EXIT_OK } from "../src/cli.js";
import { loadStylesheet, StyleBlockError } from "../src/load.js";
import {
  NON_CSS_LANG_FILES,
  NON_CSS_LANGS,
  PREPROCESSOR_FILE_EXTENSIONS,
  preprocessorSource,
} from "../src/styleblocks.js";
import { run } from "./run.js";

// `//` is a valid SCSS comment and, read as CSS, swallows the next declaration.
const SCSS = ":root {\n  --bg: #fff; // page\n  --surface: #fafafa; // card\n  --text: #111;\n}\n.x { color: var(--text); background: var(--bg); }\n";
const CLEAN_CSS = ":root{--a:#123456}\n.x{color:var(--a)}\n";
const COLLIDING_CSS = ":root{--a:#fff;--b:#fff}\n.x{color:var(--a);background:var(--b)}\n";

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "themeguard-preproc-"));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function file(name: string, text: string): string {
  const path = join(root, name);
  writeFileSync(path, text);
  return path;
}

describe("a named preprocessor source file is refused, not audited as CSS", () => {
  it.each([
    ["t4.scss", ".scss"],
    ["t4.sass", ".sass"],
    ["t4.less", ".less"],
    ["t4.styl", ".styl"],
    ["t4.stylus", ".stylus"],
    ["T4.SCSS", ".scss"],
  ])("exits 2 for %s with an empty stdout and one stderr line naming the file and extension", (name, ext) => {
    const path = file(name, SCSS);
    const result = run(path);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stdout).toBe("");
    expect(result.err).toHaveLength(1);
    expect(result.stderr).toContain(path);
    expect(result.stderr).toContain(`(${ext})`);
    expect(result.stderr).toMatch(/not CSS/);
    expect(result.stderr).toMatch(/compiled CSS/);
  });

  it("emits no stdout object under --json or --github", () => {
    const path = file("json.scss", SCSS);
    for (const flag of ["--json", "--github"]) {
      const result = run(flag, path);
      expect(result.code, flag).toBe(EXIT_ERROR);
      expect(result.stdout, flag).toBe("");
      expect(result.stderr, flag).toMatch(/json\.scss is SCSS source/);
    }
  });

  it("audits files before the refused one, then stops: a.css printed, c.css never run", () => {
    const a = file("a.css", COLLIDING_CSS);
    const b = file("b.scss", SCSS);
    const c = file("c.css", COLLIDING_CSS);
    const result = run(a, b, c);
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stdout).toMatch(/collision \(1\)/);
    expect(result.stdout).toContain("a.css");
    expect(result.stdout).not.toContain("c.css");
    expect(result.stderr).toMatch(/b\.scss is SCSS source/);
  });

  it("does not refuse a .scss reached through @import from a CSS entry", () => {
    file("partial.scss", ":root{--p:#abcdef}\n");
    const entry = file("entry.css", '@import "./partial.scss";\n.x{color:var(--p)}\n');
    const result = run(entry);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stderr).toBe("");
  });

  it("leaves CSS and host files byte-identical in behaviour", () => {
    expect(run(file("ok.css", CLEAN_CSS)).code).toBe(EXIT_OK);
    expect(run(file("ok.pcss", COLLIDING_CSS)).code).toBe(EXIT_FINDINGS);
    expect(run(file("ok.vue", `<style>\n${COLLIDING_CSS}</style>\n`)).code).toBe(EXIT_FINDINGS);
  });

  it("keeps the <style lang> arm's own notice, with no second message", () => {
    const result = run(file("only.vue", '<style lang="scss">$a: 1;\n:root{--a:#fff}</style>\n'));
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.stderr).toMatch(/skipped a <style lang="scss"> block/);
    expect(result.stderr).not.toMatch(/SCSS source/);
  });

  it("gives library callers of loadStylesheet the same refusal", () => {
    expect(() => loadStylesheet(file("lib.scss", SCSS))).toThrow(StyleBlockError);
  });
});

describe("the file-extension set is derived from NON_CSS_LANGS", () => {
  it("has a file entry for every language, and no entry for a language the host arm does not skip", () => {
    expect([...NON_CSS_LANGS].sort()).toEqual(Object.keys(NON_CSS_LANG_FILES).sort());
  });

  it("refuses exactly the extensions the languages in NON_CSS_LANGS map to", () => {
    const expected = [...NON_CSS_LANGS].flatMap((lang) => NON_CSS_LANG_FILES[lang]?.extensions ?? []);
    expect([...PREPROCESSOR_FILE_EXTENSIONS].sort()).toEqual([...new Set(expected)].sort());
    for (const ext of expected) expect(preprocessorSource(`x${ext}`)).toBeDefined();
    expect(preprocessorSource("x.css")).toBeUndefined();
    expect(preprocessorSource("x.vue")).toBeUndefined();
  });
});
